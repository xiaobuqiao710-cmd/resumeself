/**
 * 流式事件校验：把服务端 JSON 收窄成本项目会用到的类型。
 * 未识别或结构不全的事件静默丢弃，不影响后续内容与正常结束 ——
 * 官方会持续加新块（例如新的 kind），不认识就崩会让整个回答消失，代价太大。
 *
 * 取自 DeepSeek 官方开源 demo（MIT）的 parseEvent.ts，按本项目类型裁剪。
 */
import type {
  Citation, ContentBlockDelta, MessageStreamEvent, OutputBlockStart, ServerToolBlock,
} from './types';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isOptStr = (v: unknown) => v === undefined || isStr(v);
const isNullableStr = (v: unknown) => v == null || isStr(v);
const isIndex = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;

const KINDS = ['search', 'deep_search', 'read_link', 'image_search', 'deep_image_search'];

const isCitation = (v: unknown): v is Citation =>
  isRecord(v) && v.type === 'web_search_result_location' && isStr(v.url) && isNullableStr(v.title);

const readBlock = (v: unknown): OutputBlockStart | null => {
  if (!isRecord(v)) return null;
  switch (v.type) {
    case 'text':
      if (!isStr(v.text)) return null;
      return {
        type: 'text',
        text: v.text,
        ...(Array.isArray(v.citations)
          ? { citations: v.citations.filter(isCitation) }
          : {}),
      };
    case 'thinking':
      if (!isStr(v.thinking)) return null;
      return { type: 'thinking', thinking: v.thinking, ...(isStr(v.signature) ? { signature: v.signature } : {}) };
    /* 客户端工具调用（站内操作）。input 在 start 里通常是空对象，
       真正的参数靠后面的 input_json_delta 分片拼出来；也允许一次性给全（非流式/短参数）。 */
    case 'tool_use':
      if (!isStr(v.id) || !isStr(v.name)) return null;
      return {
        type: 'tool_use',
        id: v.id,
        name: v.name,
        input: isRecord(v.input) ? (v.input as Record<string, unknown>) : {},
      };
    case 'server_tool_use': {
      const input = v.input;
      if (!isStr(v.id) || !KINDS.includes(v.kind as string)
        || !['deepseek_web_search', 'deepseek_read_url'].includes(v.name as string)
        || !isRecord(input)) return null;
      if (input.action === 'search') {
        if (!Array.isArray(input.queries) || !input.queries.every(isStr)) return null;
      } else if (input.action === 'open_page' || input.action === 'read_link') {
        if (!isStr(input.url)) return null;
      } else if (input.action === 'find_in_page') {
        if (!isStr(input.url) || !isStr(input.pattern)) return null;
      } else return null;
      return { ...v, type: 'server_tool_use' } as unknown as ServerToolBlock;
    }
    case 'web_search_tool_result':
      if (!isStr(v.tool_use_id) || !KINDS.includes(v.kind as string) || !Array.isArray(v.content)) return null;
      return {
        ...v,
        content: v.content.filter((item) => {
          if (!isRecord(item)) return false;
          if (item.type === 'web_search_tool_result_error') return isStr(item.error_code);
          return item.type === 'web_search_result' && isStr(item.url) && isStr(item.title);
        }),
      } as unknown as ServerToolBlock;
    case 'web_fetch_tool_result': {
      const c = v.content;
      if (!isStr(v.tool_use_id) || !['read_link', 'deep_search'].includes(v.kind as string) || !isRecord(c)) return null;
      if (c.type === 'web_fetch_tool_result_error') {
        if (!isStr(c.error_code)) return null;
      } else if (
        c.type !== 'web_fetch_result' || !isStr(c.url) || !isRecord(c.content)
        || !isNullableStr(c.content.title) || !isNullableStr(c.published_at)
      ) return null;
      return { ...v, ...(isStr(v.signature) ? { signature: v.signature } : {}) } as unknown as ServerToolBlock;
    }
    default:
      return null;
  }
};

const readDelta = (v: unknown): ContentBlockDelta | null => {
  if (!isRecord(v)) return null;
  switch (v.type) {
    case 'text_delta': return isStr(v.text) ? { type: 'text_delta', text: v.text } : null;
    case 'thinking_delta': return isStr(v.thinking) ? { type: 'thinking_delta', thinking: v.thinking } : null;
    case 'signature_delta': return isStr(v.signature) ? { type: 'signature_delta', signature: v.signature } : null;
    case 'citations_delta': return isCitation(v.citation) ? { type: 'citations_delta', citation: v.citation } : null;
    case 'input_json_delta': return isStr(v.partial_json) ? { type: 'input_json_delta', partial_json: v.partial_json } : null;
    default: return null;
  }
};

export const readMessageEvent = (value: unknown): MessageStreamEvent | null => {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'message_start':
      return isRecord(value.message)
        ? { type: 'message_start', message: { id: String(value.message.id ?? ''), model: isStr(value.message.model) ? value.message.model : undefined } }
        : null;
    case 'content_block_start': {
      const block = readBlock(value.content_block);
      return isIndex(value.index) && block
        ? { type: 'content_block_start', index: value.index as number, content_block: block }
        : null;
    }
    case 'content_block_delta': {
      const delta = readDelta(value.delta);
      return isIndex(value.index) && delta
        ? { type: 'content_block_delta', index: value.index as number, delta }
        : null;
    }
    case 'content_block_stop':
      return isIndex(value.index) ? { type: 'content_block_stop', index: value.index as number } : null;
    case 'message_delta':
      if (!isRecord(value.delta) || !['end_turn', 'max_tokens', 'tool_use', 'refusal'].includes(value.delta.stop_reason as string)) return null;
      return {
        type: 'message_delta',
        delta: {
          stop_reason: value.delta.stop_reason as 'end_turn',
          ...(isStr(value.delta.title) ? { title: value.delta.title } : {}),
          ...(value.delta.stop_details !== undefined ? { stop_details: value.delta.stop_details } : {}),
        },
      };
    case 'message_stop':
      return { type: 'message_stop' };
    case 'ping':
      return { type: 'ping' };
    default:
      return null;
  }
};

export { isRecord, isStr, isOptStr };
