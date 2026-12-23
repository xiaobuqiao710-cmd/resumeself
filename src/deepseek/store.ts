import { messageText } from './context';
export { messageText } from './context';
import { synopsis } from './context';
/**
 * DeepSeek 对话的本地存储与「界面消息 → 请求 history」的转换。
 *
 * 存储策略：只存这台设备的 localStorage，和站内原有 AI 助手一个规矩 ——
 * 对话里可能有简历、Offer、证件号，不上云、不进任何数据库。
 * 会话数与会话内消息数都设上限，超了按「整轮」丢最旧的（保留 system 之外的完整轮次，
 * 避免出现孤立的工具结果块让下一轮直接 400）。
 */
import type { AssistantBlockParam, MessageParam, ToolResultBlockParam, UserContent } from './types';

export interface UiFile { id: string; name: string; kind: 'image' | 'document' | 'text'; }

export interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  text?: string;
  files?: UiFile[];
  /** 用户消息真正发出去的内容块（含图片/文档文本）：续问「那笔试呢」时模型还能看到附件 */
  apiContent?: unknown;
  /** 助手：协议内容块原样保存，render 时由 steps.ts 折叠 */
  blocks?: unknown[];
  thinking?: boolean;
  search?: boolean;
  references?: import('./research').Reference[];
  research?: Omit<import('./research').Progress,'sources'>;
  recalled?:number;
  provider?: 'openai' | 'deepseek' | 'compat';
  task?: { budget:number; output:number; compressed:number; resumes:number; pause?:string; phase?:string };
  status?: 'streaming' | 'done' | 'stopped' | 'error';
  error?: string;
  elapsedMs?: number;
  model?: string;
}

export interface DsSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  msgs: UiMessage[];
}

const LS = 'qz.ds.v1';
const MAX_SESSIONS = 30;
const MAX_MSGS = 120;

export const uid = () => `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function newSession(): DsSession {
  const now = Date.now();
  return { id: `s_${now.toString(36)}`, title: '', createdAt: now, updatedAt: now, msgs: [] };
}

/**
 * 一次性迁移：把旧「站内操作」助手的会话搬进统一助手。
 *
 * 合并两种模式时，原来那份历史存在 `qz.agent.sessions` 里，直接丢掉等于把用户之前的
 * 对话记录清零。这里只在统一助手还没有任何会话时导一次，之后不再碰旧键（留着可回滚）。
 * 旧格式只有纯文本（没有内容块），转成一条 text 块即可，翻看和接着聊都够用。
 */
function migrateLegacy(): DsSession[] {
  try {
    const raw = localStorage.getItem('qz.agent.sessions');
    if (!raw) return [];
    const old = JSON.parse(raw) as {
      id: string; title?: string; updatedAt?: string;
      msgs?: { role: string; content?: string }[];
    }[];
    if (!Array.isArray(old)) return [];
    return old
      .filter((s) => s && Array.isArray(s.msgs) && s.msgs.some((m) => m.role !== 'error' && (m.content || '').trim()))
      .slice(0, 6)
      .map((s, i) => {
        const at = Date.parse(String(s.updatedAt || '')) || Date.now() - i * 1000;
        return {
          id: `s_mig_${s.id || i}`,
          title: (s.title || '旧对话').slice(0, 30),
          createdAt: at,
          updatedAt: at,
          msgs: s.msgs!
            .filter((m) => m.role !== 'error' && (m.content || '').trim())
            .map((m) => ({
              id: uid(),
              role: m.role === 'user' ? 'user' as const : 'assistant' as const,
              text: String(m.content || ''),
              ...(m.role === 'user' ? {} : { blocks: [{ type: 'text', text: String(m.content || '') }] }),
              status: 'done' as const,
            })),
        };
      });
  } catch {
    return [];
  }
}

export function loadAll(account = ""): { sessions: DsSession[]; activeId: string | null } {
  try {
    const raw = localStorage.getItem(account ? LS+"."+account : LS);
    if (!raw) {
      const migrated = account ? [] : migrateLegacy();
      return { sessions: migrated, activeId: migrated[0]?.id || null };
    }
    const parsed = JSON.parse(raw) as { sessions?: DsSession[]; activeId?: string };
    const sessions = (Array.isArray(parsed.sessions) ? parsed.sessions : []).filter((s) => s && s.id && Array.isArray(s.msgs));
    for (const session of sessions) {
      for (const m of session.msgs) if (m?.status === 'streaming') m.status = 'stopped';
    }
    // '__new__' 是「新对话」这个空状态的哨兵：空串会被 `||` 当成"没存过"而跳回上一个会话
    const activeId = parsed.activeId === '__new__' ? '' : (parsed.activeId || sessions[0]?.id || null);
    return { sessions, activeId };
  } catch {
    return { sessions: [], activeId: null };
  }
}

/**
 * 落盘前把图片 base64 摘掉：一张 1568px 的截图就有几百 KB，
 * 几轮就能把 localStorage 的 5MB 配额吃满，之后**整个网站**的本地数据都写不进去。
 * 摘掉之后当前会话的追问仍然可用（内存里还在），刷新页面后图片不再随历史回传 —— 这是有意的取舍。
 */
function stripHeavyContent(msgs: UiMessage[]): UiMessage[] {
  return msgs.map((m) => {
    if(m.role==='assistant' && m.blocks) {
      // 原始查询数据和签名都不参与历史回放，只保存续接需要的操作回执。
      const blocks=m.blocks.map(raw=>{
        const b=raw as {type:string;name:string;content:string;summary:string};
        if(b.type==='tool_result') return {...b,content:b.summary};
        if(b.type==='thinking') return {type:'thinking',thinking:(raw as {thinking:string}).thinking?.slice(0,3000)};
        return raw;
      });
      return {...m,blocks};
    }
    if (!m.apiContent || typeof m.apiContent === 'string') return m;
    if (!Array.isArray(m.apiContent)) return { ...m, apiContent: undefined };
    const kept = (m.apiContent as Record<string, unknown>[]).filter((b) => b?.type !== 'image');
    return { ...m, apiContent: kept.length ? kept : undefined };
  });
}

export function saveAll(sessions: DsSession[], activeId: string | null, account:string) {
  try {
    const trimmed = [...sessions]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SESSIONS)
      .map((s) => ({ ...s, msgs: stripHeavyContent(trimMsgs(s.msgs)) }));
    localStorage.setItem(LS+"."+account, JSON.stringify({ sessions: trimmed, activeId: activeId === '' ? '__new__' : activeId }));
    return true;
  } catch { return false; }
}

/** 按整轮截断：从某条 user 消息起头往后留，避免把工具块从中间切开 */
function trimMsgs(msgs: UiMessage[]): UiMessage[] {
  if (msgs.length <= MAX_MSGS) return msgs;
  let from = msgs.length - MAX_MSGS;
  for (let i = from; i < msgs.length; i++) {
    if (msgs[i].role === 'user') { from = i; break; }
  }
  return msgs.slice(from);
}

/** 会话标题：取第一条用户消息的开头（与官网一致，不再调模型生成） */
export function deriveTitle(msgs: UiMessage[]): string {
  const first = msgs.find((m) => m.role === 'user' && (m.text || m.files?.length));
  if (!first) return '';
  const t = (first.text || first.files?.map((f) => f.name).join('、') || '').replace(/\s+/g, ' ').trim();
  return t.length > 24 ? `${t.slice(0, 24)}…` : t;
}

/**
 * 把界面消息转成接口 history。
 *
 * 三个约定（都来自官方兼容性文档，破一条就可能 400）：
 *  ① assistant 里带客户端 `tool_use` 时，**紧接着**必须是一条 user 消息，把对应 `tool_result` 全放进去；
 *  ② 同一条 user 里的多个 tool_result 要排在文本块之前；
 *  ③ 思考模式下建议原样回传 thinking（含 signature）—— 缺了服务端要靠工具调用 ID 恢复，
 *     恢复不了就报错。所以这里不再像以前那样把 thinking 丢掉。
 *
 * 另外：一条 UI 消息可能装了好几轮「工具调用 → 结果 → 再回答」，而协议里每段工具往返
 * 都必须切成 assistant + user 两条，所以按 tool_result 的位置切段重建。
 * 服务端搜索结果（web_search_tool_result / 打开的页面）仍然不回传 —— 官方说它们不进下一轮上下文，
 * 留着只会白撑请求体；read_link 例外，它带 signature，原样回传才能恢复网页内容。
 */
export function toHistory(msgs: UiMessage[]): MessageParam[] {
  const out: MessageParam[] = [];
  for (const m of msgs) {
    if (m.status === 'error') continue;
    if (m.role === 'user') {
      if (!m.text && !m.files?.length) continue;
      if (m.apiContent) {
        out.push({ role: 'user', content: m.apiContent as UserContent });
      } else {
        out.push({ role: 'user', content: m.text || '' });
      }
      continue;
    }

    // A local operation has no provider-issued tool id. Only send its visible reply.
    if(m.model==='站内操作') {
      const text=messageText(m);
      if(text)out.push({role:'assistant',content:[{type:'text',text}]});
      continue;
    }
    let seg: AssistantBlockParam[] = [];
    let pending: ToolResultBlockParam[] = [];
    const flushSeg = () => {
      if (seg.length) { out.push({ role: 'assistant', content: seg }); seg = []; }
    };
    const flushResults = () => {
      if (pending.length) { out.push({ role: 'user', content: pending }); pending = []; }
    };

    for (const b of (m.blocks || []) as Record<string, unknown>[]) {
      if (!b || typeof b !== 'object') continue;
      const t = String(b.type || '');

      if (t === 'tool_result') {
        // 工具结果只能跟在 assistant 之后：先把攒着的正文收尾，再挂起等下一段
        flushSeg();
        pending.push({
          type: 'tool_result',
          tool_use_id: String(b.tool_use_id || ''),
          content: String(b.content || ''),
          is_error: !!b.is_error,
        });
        continue;
      }

      flushResults();   // 出现新的 assistant 内容，说明工具往返结束了

      if (t === 'tool_use') {
        seg.push(b as unknown as AssistantBlockParam);
      } else if (t === 'thinking' && b.thinking) {
        seg.push({
          type: 'thinking',
          thinking: String(b.thinking),
          signature: b.signature ? String(b.signature) : undefined,
        });
      } else if (t === 'text' && String(b.text || '').trim()) {
        seg.push({ type: 'text', text: String(b.text) });
      } else if (t === 'server_tool_use' && b.kind === 'read_link') {
        seg.push(b as unknown as AssistantBlockParam);
      } else if (t === 'web_fetch_tool_result' && b.kind === 'read_link') {
        seg.push(b as unknown as AssistantBlockParam);
      }
    }
    flushSeg();
    flushResults();
  }
  return out;
}

// 历史只携带问答与操作回执，避免跨模型重放思考签名或中断的工具协议。
export function historyWindow(msgs: UiMessage[], budget = 96000, query = '') {
  const turns: UiMessage[][] = [];
  for (const m of msgs) {
    if (m.role === 'user') turns.push([m]);
    else if (turns.length && m.status === 'done') {
      const receipts = (m.blocks || []).flatMap(b=>{
        const r=b as {type:string; summary?:string;is_error?:boolean};
        return r.type==='tool_result' ? [(r.is_error?'未完成 · ':'完成 · ')+r.summary] : [];
      });
      const text = [messageText(m),...receipts].filter(Boolean).join('\n');
      if(text) turns[turns.length-1].push({...m,blocks:[{type:'text',text}]});
    }
  }
  const complete = turns.filter(t=>t.length>1);
  const size = complete.map(t=>JSON.stringify(t).length);
  const compact = size.reduce((n,x)=>n+x,0)>budget;
  const reserve = compact ? Math.min(6000, Math.floor(budget*.24)) : 0;
  let start = complete.length;
  let remaining = budget;
  while (start && size[start-1] <= remaining-reserve) remaining -= size[--start];
  const summary = synopsis(complete.slice(0,start),query,Math.min(8000,remaining));
  return {
    result: complete.slice(start).flat(), compact, summary, compressed: start,
    retained: complete.length - start, used: budget - remaining + summary.length,
  };
}
