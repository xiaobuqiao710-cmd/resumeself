/**
 * SSE（text/event-stream）解析，按 WHATWG 规范实现。
 * https://html.spec.whatwg.org/multipage/server-sent-events.html#event-stream-interpretation
 *
 * 为什么不用 EventSource：它只支持 GET，而 Messages API 必须 POST 带 body。
 * 所以只能自己 fetch + 手解事件流。
 *
 * 取自 DeepSeek 官方开源 demo（MIT），保留原实现：注释行（`: keep-alive`）忽略，
 * `retry` 只对 EventSource 自动重连有意义，这里不需要。
 */

export interface ServerSentEvent {
  event: string;
  data: string;
  lastEventId: string;
}

const LINE_BREAK = /\r\n|\r|\n/g;

export class ServerSentEventDecoder {
  private buffer = '';
  private data = '';
  private hasData = false;
  private eventType = '';
  private lastEventId = '';

  push(text: string): ServerSentEvent[] {
    this.buffer += text;
    const events: ServerSentEvent[] = [];
    let lineStart = 0;
    LINE_BREAK.lastIndex = 0;
    for (let match = LINE_BREAK.exec(this.buffer); match; match = LINE_BREAK.exec(this.buffer)) {
      // 结尾的 CR 可能是 CRLF 的前半，等下一段再判断
      if (match[0] === '\r' && LINE_BREAK.lastIndex === this.buffer.length) break;
      const event = this.processLine(this.buffer.slice(lineStart, match.index));
      if (event) events.push(event);
      lineStart = LINE_BREAK.lastIndex;
    }
    this.buffer = this.buffer.slice(lineStart);
    return events;
  }

  end(): ServerSentEvent[] {
    const event = this.buffer.endsWith('\r') ? this.processLine(this.buffer.slice(0, -1)) : null;
    this.buffer = '';
    this.data = '';
    this.hasData = false;
    this.eventType = '';
    return event ? [event] : [];
  }

  private processLine(line: string): ServerSentEvent | null {
    if (line === '') return this.dispatch();
    if (line.startsWith(':')) return null;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'data':
        this.data = this.hasData ? `${this.data}\n${value}` : value;
        this.hasData = true;
        break;
      case 'event':
        this.eventType = value;
        break;
      case 'id':
        if (!value.includes('\0')) this.lastEventId = value;
        break;
      default:
        break;
    }
    return null;
  }

  private dispatch(): ServerSentEvent | null {
    const event: ServerSentEvent | null = this.hasData
      ? { event: this.eventType || 'message', data: this.data, lastEventId: this.lastEventId }
      : null;
    this.data = '';
    this.hasData = false;
    this.eventType = '';
    return event;
  }
}

/**
 * 逐个产出字节流中的 SSE 事件；流读完即结束。
 * 中止时取消读取以释放连接，不依赖底层网络把中止传到响应体。
 */
export async function* readServerSentEvents(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<ServerSentEvent> {
  const reader = stream.getReader();
  const onAbort = () => { reader.cancel(signal?.reason).catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  // TextDecoder 默认去掉 BOM；stream: true 保证多字节字符跨分片时不被截断
  const textDecoder = new TextDecoder();
  const decoder = new ServerSentEventDecoder();
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        yield* decoder.push(textDecoder.decode());
        yield* decoder.end();
        return;
      }
      yield* decoder.push(textDecoder.decode(value, { stream: true }));
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (!finished) reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
