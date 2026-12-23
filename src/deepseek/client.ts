/**
 * DeepSeek 原生能力客户端（纯浏览器直连，无后端）。
 *
 * 跨域：已实测 api.deepseek.com 对预检 OPTIONS 回 `access-control-allow-origin: <本站 origin>`，
 * 所以 /anthropic/v1/messages、/v1/tools/{ocr,asr,tts} 都能在浏览器里直接调 ——
 * 「零后端」这条架构线不用为它破例。
 */
import type { AiConfig } from '../lib/ai';
import { readServerSentEvents } from './sse';
import { readMessageEvent } from './parse';
import type { ApiErrorBody, CreateMessageRequest, MessageStreamEvent } from './types';

/** 只要 Base URL 指向 DeepSeek 官方，就走原生协议（深度思考 / 联网搜索 / 文件 / 语音） */
export function hasNativeSupport(baseUrl: string): boolean {
  try { return new URL(dsOrigin(baseUrl)).origin === 'https://api.deepseek.com' && !!baseUrl; }
  catch { return false; }
}

/**
 * 把用户填的 Base URL 归一成站点根：
 * 允许 `https://api.deepseek.com`、`.../v1`、`.../anthropic`、`.../anthropic/v1` 四种写法。
 * 设置页那些「填官网地址会连不上」的坑，在这里统一吃掉。
 */
export function dsOrigin(baseUrl: string): string {
  return String(baseUrl || 'https://api.deepseek.com')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/anthropic(\/v1)?$/i, '')
    .replace(/\/v1$/i, '');
}

export type DsErrorKind = 'http' | 'network' | 'stream' | 'interrupted' | 'protocol' | 'aborted';

export class DsError extends Error {
  readonly kind: DsErrorKind;
  readonly status?: number;
  constructor(kind: DsErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'DsError';
    this.kind = kind;
    this.status = status;
  }
}

const isErrorBody = (v: unknown): v is ApiErrorBody =>
  typeof v === 'object' && v !== null && 'error' in v &&
  typeof (v as ApiErrorBody).error?.message === 'string';

export const isAbort = (e: unknown) =>
  (e as { name?: string })?.name === 'AbortError' || (e instanceof DsError && e.kind === 'aborted');

async function readError(res: Response): Promise<DsError> {
  const text = await res.text().catch(() => '');
  let message = text.slice(0, 400) || res.statusText;
  try {
    const body: unknown = JSON.parse(text);
    if (isErrorBody(body)) message = body.error.message;
  } catch { /* 非 JSON 就用原文 */ }
  return new DsError('http', message, res.status);
}

/** 统一 fetch：把「Failed to fetch」这种哑错误翻译成人话 */
async function request(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (init.signal?.aborted) throw new DsError('aborted', '已停止');
    const msg = (e as Error)?.message || '';
    throw new DsError('network',
      `连不上 ${url}（${msg || 'Failed to fetch'}）。常见原因：本机网络/代理不通，或该接口不接受浏览器跨域调用。`);
  }
  if (!res.ok) throw await readError(res);
  return res;
}

/** 鉴权头：DeepSeek 的 Messages 端点收 x-api-key，也收 Authorization: Bearer，两个都带上最稳 */
function authHeaders(cfg: AiConfig): Record<string, string> {
  if (/^https:\/\/api\.openai\.com\/v1\/?$/i.test(cfg.baseUrl)) return {Authorization:'Bearer '+cfg.apiKey};
  return { 'x-api-key': cfg.apiKey, Authorization: `Bearer ${cfg.apiKey}` };
}

/* ================= 对话（流式） ================= */

/**
 * POST /anthropic/v1/messages，逐个产出内容块事件，收到 message_stop 结束。
 * 调用方负责把事件累加成「思考 / 搜索 / 正文」三类块。
 */
export async function* streamNativeChat(
  cfg: AiConfig,
  body: CreateMessageRequest,
  signal: AbortSignal,
): AsyncGenerator<MessageStreamEvent> {
  const origin = dsOrigin(cfg.baseUrl);
  const hasImage = body.messages.some(
    (m) => m.role === 'user' && typeof m.content !== 'string' && m.content.some((b) => b.type === 'image'),
  );
  const res = await request(`${origin}/anthropic/v1/messages`, {
    method: 'POST',
    headers: {
      ...authHeaders(cfg),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      // 通过 file_id 引用图片时必须携带；base64 内联图片不需要，但带上无害
      ...(hasImage ? { 'anthropic-beta': 'files-api-2025-04-14' } : {}),
    },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });

  const ctype = res.headers.get('Content-Type') ?? '';
  if (!res.body || !ctype.includes('text/event-stream')) {
    const text = await res.text().catch(() => '');
    throw new DsError('protocol', `接口没返回事件流（Content-Type: ${ctype || '空'}）。返回内容：${text.slice(0, 200)}`);
  }

  for await (const { event: name, data } of readServerSentEvents(res.body, signal)) {
    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      if (name !== 'error') continue;
    }
    // 流中错误帧（等待生成超时等）：服务端把错误放在 data 里，随后关连接
    if (isErrorBody(payload)) throw new DsError('stream', payload.error.message);
    if (name === 'error') throw new DsError('stream', data.slice(0, 300));
    const ev = readMessageEvent(payload);
    if (!ev) continue;
    yield ev;
    if (ev.type === 'message_stop') return;
  }
  throw new DsError('interrupted', '连接中断了，回答没有生成完');
}

/** GET /models 校验 Key（不计费） */
export async function verifyKey(cfg: AiConfig, signal?: AbortSignal): Promise<void> {
  await request(`${dsOrigin(cfg.baseUrl)}/models`, {
    method: 'GET',
    headers: authHeaders(cfg),
    signal,
  });
}

/* ================= 模型列表 ================= */

/**
 * 「列出模型」这个端点的地址。
 *
 * 原生接口用站点根 + /models（与 verifyKey 同一条路径，实测可用）；
 * 第三方兼容接口则**原样保留**用户填的 Base URL —— 它们的 /v1 往往是路径的一部分
 * （如 dashscope 的 /compatible-mode/v1），去掉就必然 404。
 */
export function modelsUrl(baseUrl: string): string {
  if (hasNativeSupport(baseUrl)) return `${dsOrigin(baseUrl)}/models`;
  const u = String(baseUrl || '').trim().replace(/\/+$/, '');
  return u ? `${u}/models` : '';
}

const MODEL_CACHE_LS = 'qz.ds.models';

function readModelCache(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(MODEL_CACHE_LS);
    const o: unknown = raw ? JSON.parse(raw) : null;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string');
    }
    return out;
  } catch { return {}; }
}

/** 上次成功拉到的模型列表（按接口地址分组）。让设置卡一打开就有下拉可选，不必每次等网络。 */
export function cachedModels(baseUrl: string): string[] {
  const url = modelsUrl(baseUrl);
  if (!url) return [];
  return readModelCache()[url] || [];
}

function rememberModels(baseUrl: string, ids: string[]) {
  const url = modelsUrl(baseUrl);
  if (!url || !ids.length) return;
  try {
    const all = readModelCache();
    all[url] = ids;
    localStorage.setItem(MODEL_CACHE_LS, JSON.stringify(all));
  } catch { /* 存不下就算了，不影响本次使用 */ }
}

/** 兼容三种常见返回：{data:[{id}]} / {models:[{name|id}]} / ["a","b"] */
function pickModelIds(json: unknown): string[] {
  const list: unknown[] = Array.isArray(json)
    ? json
    : (() => {
        const o = json as { data?: unknown; models?: unknown } | null;
        if (o && Array.isArray(o.data)) return o.data as unknown[];
        if (o && Array.isArray(o.models)) return o.models as unknown[];
        return [];
      })();
  const ids: string[] = [];
  for (const it of list) {
    if (typeof it === 'string') { ids.push(it); continue; }
    if (it && typeof it === 'object') {
      const o = it as Record<string, unknown>;
      const name = o.id ?? o.name ?? o.model ?? o.slug;
      if (typeof name === 'string') ids.push(name);
    }
  }
  return Array.from(new Set(ids.map((s) => s.trim()).filter(Boolean)));
}

/**
 * GET /models：列出这个 Key 实际能用的模型。
 *
 * 为什么值得单独做：各家模型名改得比文档快（deepseek-v4-pro 这种上个月还不存在），
 * 让用户手打模型名是「配置全对但一发请求就 400」的头号来源。OpenAI 兼容接口的这个
 * 端点格式统一，顺手还能当「测试连接」用 —— 它比 chat/completions 便宜且不计费。
 */
export async function listModels(cfg: AiConfig, signal?: AbortSignal): Promise<string[]> {
  const url = modelsUrl(cfg.baseUrl);
  if (!url) throw new DsError('protocol', '还没填 API Base URL');
  const res = await request(url, { method: 'GET', headers: authHeaders(cfg), signal });
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new DsError('protocol', `接口返回的不是 JSON：${text.slice(0, 160)}`);
  }
  if (isErrorBody(json)) throw new DsError('http', json.error.message);
  const ids = pickModelIds(json);
  if (!ids.length) throw new DsError('protocol', '接口已连通，但返回里没有模型列表（格式不标准，可手动填模型名）');
  rememberModels(cfg.baseUrl, ids);
  return ids;
}

/* ================= 文件：OCR ================= */

export interface OcrResult { pageCount: number; text: string; truncated: boolean; }

/**
 * POST /v1/tools/ocr：把 PDF / Word / PPT / 图片 逐页识别成文本。
 *
 * 为什么不直接用 Files API 把文档塞给模型：声明联网搜索（deepseek_web_search）后
 * 文档块会返回 400 —— 扩展模式只接受图片块。所以「文档进上下文」在这里走 OCR 取文本。
 * 图片不走这里：vision 能直接看像素，比 OCR 只剩文字强得多。
 */
export async function ocrFile(
  cfg: AiConfig,
  file: File,
  purpose: 'text_recognition' | 'rich_layout_recognition' = 'text_recognition',
  signal?: AbortSignal,
): Promise<OcrResult> {
  const form = new FormData();
  form.append('purpose', purpose);
  form.append('file', file, file.name);
  const res = await request(`${dsOrigin(cfg.baseUrl)}/v1/tools/ocr`, {
    method: 'POST',
    headers: authHeaders(cfg),
    body: form,
    signal,
  });
  const raw = await res.text();
  let json: unknown;
  try {
    // 识别期间服务端会先发换行保活，所以整段 body 前面可能有 \n，trim 后仍是合法 JSON
    json = JSON.parse(raw.trim());
  } catch {
    throw new DsError('protocol', `OCR 返回的不是 JSON：${raw.slice(0, 160)}`);
  }
  if (isErrorBody(json)) throw new DsError('stream', json.error.message);
  const o = json as { page_count?: number; pages?: { text?: string; finish_reason?: string }[] };
  const pages = Array.isArray(o.pages) ? o.pages : [];
  const truncated = pages.some((p) => p.finish_reason === 'length');
  return {
    pageCount: Number(o.page_count) || pages.length,
    text: pages.map((p) => String(p.text || '')).join('\n\n').trim(),
    truncated,
  };
}

/** 清掉 OCR 输出里的版面定位标记：`<｜ref｜>标题<｜/ref｜><｜box｜>[[1,2,3,4]]<｜/box｜>` → `标题` */
export function cleanOcrText(text: string): string {
  return text
    .replace(/<\|?\/?ref\|?>/g, '')
    .replace(/<\|?box\|?>\[\[[^\]]*\]\]<\|?\/box\|?>/g, '')
    .replace(/<\|[^|]*\|>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ================= 语音：ASR / TTS ================= */

/** POST /v1/tools/asr：整段音频（16-bit PCM WAV 或 Ogg Opus，≤8MiB、≤120s）→ 文本 */
export async function transcribe(cfg: AiConfig, wav: Blob, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append('file', wav, 'speech.wav');
  const res = await request(`${dsOrigin(cfg.baseUrl)}/v1/tools/asr`, {
    method: 'POST',
    headers: authHeaders(cfg),
    body: form,
    signal,
  });
  const json = await res.json() as { text?: string };
  return String(json.text || '').trim();
}

/**
 * POST /v1/tools/tts：整段文本 → wav Blob。
 * 为什么用整段而不是 WebSocket 边生成边播：回答通常一两千字，等 1~2 秒出声可以接受，
 * 而 WebSocket 版要处理分包、重采样和打断，代码量翻三倍、收益只在长文才体现。
 */
export async function synthesize(
  cfg: AiConfig,
  text: string,
  voice: 'stella' | 'tide' = 'stella',
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await request(`${dsOrigin(cfg.baseUrl)}/v1/tools/tts`, {
    method: 'POST',
    headers: { ...authHeaders(cfg), 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.slice(0, 9000), voice_id: voice, format: 'wav' }),
    signal,
  });
  const blob = await res.blob();
  if (!blob.size) throw new DsError('protocol', '语音合成没有返回音频');
  return blob;
}

/* ================= 工具：Search / Fetch ================= */

export interface SearchHit {
  title: string; url: string; snippet?: string; summary?: string;
  site?: string | null; icon?: string | null; date?: string | null;
}

/**
 * POST /v1/tools/search（按次计费，$0.75/千次）。
 * 只在「模型没有自己搜、但用户想要更多来源」时用得上；常规对话走服务端 web tools，不计费。
 */
export async function searchWeb(cfg: AiConfig, query: string, count = 8, signal?: AbortSignal): Promise<SearchHit[]> {
  const res = await request(`${dsOrigin(cfg.baseUrl)}/v1/tools/search`, {
    method: 'POST',
    headers: { ...authHeaders(cfg), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, count }),
    signal,
  });
  const json = await res.json() as { results?: Record<string, unknown>[] };
  return (json.results || []).map((r) => ({
    title: String(r.title || ''),
    url: String(r.url || ''),
    snippet: r.snippet ? String(r.snippet) : undefined,
    summary: r.summary ? String(r.summary) : undefined,
    site: r.site_name ? String(r.site_name) : null,
    icon: r.site_icon ? String(r.site_icon) : null,
    date: r.date ? String(r.date) : null,
  })).filter((x) => x.url);
}

/** POST /v1/tools/fetch：单独抓一个网页，返回 Markdown 正文 */
export async function fetchPage(cfg: AiConfig, url: string, signal?: AbortSignal): Promise<{ title: string; content: string }> {
  const res = await request(`${dsOrigin(cfg.baseUrl)}/v1/tools/fetch`, {
    method: 'POST',
    headers: { ...authHeaders(cfg), 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal,
  });
  const json = await res.json() as { title?: string; content?: string };
  return { title: String(json.title || ''), content: String(json.content || '') };
}
