/**
 * 非 DeepSeek 服务商的兜底通道：标准 OpenAI chat/completions 流式。
 *
 * 为什么保留它：站内设置里允许填任意 OpenAI 兼容接口（OpenAI / Moonshot / 通义 /
 * 自建网关）。DeepSeek 的「深度思考 / 联网搜索 / 引用角标」是它自己的服务端能力，
 * 换个服务商就没有；但**对话本身**不该因此变成不可用 —— 降级成纯文本流式，
 * 界面上把两个开关置灰并说明原因，比整块功能消失更讲道理。
 */
import type { AiConfig } from '../lib/ai';
import { DsError } from './client';

export async function* streamCompatChat(
  cfg: AiConfig,
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
  signal: AbortSignal,
): AsyncGenerator<string> {
  const url = cfg.baseUrl.replace(/\/$/, '') + '/chat/completions';
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: cfg.model, messages, stream: true, temperature: 0.6 }),
    });
  } catch (e) {
    if (signal.aborted) throw new DsError('aborted', '已停止');
    throw new DsError('network', `连不上 ${url}（浏览器报 Failed to fetch）。检查 Base URL 是否填到 /v1、本机网络是否正常。`);
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    let msg = txt.slice(0, 200);
    try {
      const j = JSON.parse(txt) as { error?: { message?: string }; message?: string };
      msg = j.error?.message || j.message || msg;
    } catch { /* 非 JSON 用原文 */ }
    throw new DsError('http', msg || `HTTP ${res.status}`, res.status);
  }
  if (!res.body) throw new DsError('protocol', '接口没有返回响应体');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const s = line.trim();
        if (!s.startsWith('data:')) continue;
        const payload = s.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const j = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
          const piece = j.choices?.[0]?.delta?.content;
          if (piece) yield piece;
        } catch { /* 半截 JSON 跳过 */ }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
