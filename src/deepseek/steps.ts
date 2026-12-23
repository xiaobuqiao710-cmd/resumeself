/**
 * 把协议层的内容块数组，折叠成「官网回答窗口里那种时间线」。
 *
 * 为什么值得单独一层：协议是「一堆平铺的块」（thinking / server_tool_use 调用 /
 * 结果块 / 正文块），而界面要的是「思考 → 搜索 → 打开网页 → 再思考 → 正文」这种
 * 带时序的步骤。直接在渲染时边遍历边画，会让每个分支都重复处理配对关系
 * （调用块与结果块靠 tool_use_id 配对，且结果不一定紧跟其后），错一处整段就乱。
 */
import type { ServerToolBlock, ServerToolKind } from './types';
import { toolLabel } from './tools';

export interface Source {
  index: number;
  title: string;
  url: string;
  snippet?: string;
  siteName?: string | null;
  siteIcon?: string | null;
  publishedAt?: string | null;
}

export interface PageItem { id: string; title: string; url: string; status: 'wip' | 'done' | 'failed'; }

export type Step =
  | { type: 'thinking'; key: string; text: string; active: boolean }
  | { type: 'text'; key: string; markdown: string; cites: Source[] }
  | { type: 'search'; key: string; kind: ServerToolKind; queries: string[]; status: 'wip' | 'done' | 'failed'; results: Source[] }
  | { type: 'open'; key: string; pages: PageItem[] }
  | { type: 'find'; key: string; patterns: { id: string; pattern: string; status: 'wip' | 'done' | 'failed' }[] }
  | { type: 'read_link'; key: string; links: PageItem[] }
  /** 站内工具调用：查岗位库、改投递状态、加日程这些「真的动了网站数据」的步骤 */
  | { type: 'tool'; key: string; name: string; label: string; status: 'wip' | 'done' | 'failed'; summary?: string };

export const isDeep = (k: ServerToolKind) => k === 'deep_search' || k === 'deep_image_search';
export const isImage = (k: ServerToolKind) => k === 'image_search' || k === 'deep_image_search';

/** 引用角标编号与「搜索结果」面板共用一份：按首次出现顺序 1..N */
class SourceBook {
  private byUrl = new Map<string, Source>();
  private list: Source[] = [];

  cite(url: string, title: string | null, snippet?: string): Source {
    const hit = this.byUrl.get(url);
    if (hit) return hit;
    const s: Source = { index: this.list.length + 1, title: title || url, url, snippet };
    this.byUrl.set(url, s);
    this.list.push(s);
    return s;
  }

  /** 搜索结果先入库（拿到站点图标/发布时间），后续被引用时编号不变 */
  put(s: Omit<Source, 'index'>): Source {
    const hit = this.byUrl.get(s.url);
    if (hit) {
      hit.title = s.title || hit.title;
      hit.snippet = hit.snippet || s.snippet;
      hit.siteName = s.siteName ?? hit.siteName;
      hit.siteIcon = s.siteIcon ?? hit.siteIcon;
      hit.publishedAt = s.publishedAt ?? hit.publishedAt;
      return hit;
    }
    const item: Source = { ...s, index: this.list.length + 1 };
    this.byUrl.set(s.url, item);
    this.list.push(item);
    return item;
  }

  get(url: string) { return this.byUrl.get(url); }
  all() { return this.list; }
}

export interface ReplyView { steps: Step[]; sources: Source[]; }

/**
 * @param blocks 本轮消息的全部内容块（顺序即到达顺序）
 * @param streaming 还在生成 → 最后一个思考/搜索步骤显示为进行中
 */
export function buildView(blocks: ServerToolBlock[] | unknown[], streaming: boolean): ReplyView {
  const book = new SourceBook();
  const steps: Step[] = [];
  const byId = new Map<string, Step>();   // tool_use_id → 步骤，用于把结果块并回调用块
  const list = Array.isArray(blocks) ? blocks : [];

  const last = () => steps[steps.length - 1];

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const b = raw as Record<string, unknown>;
    const type = String(b.type || '');

    if (type === 'thinking') {
      const text = String(b.thinking || '');
      const prev = last();
      if (prev?.type === 'thinking') prev.text += text;
      else steps.push({ type: 'thinking', key: `t${steps.length}`, text, active: false });
      continue;
    }

    if (type === 'tool_use') {
      const id = String(b.id || '');
      const name = String(b.name || '');
      const step: Step = { type: 'tool', key: `k-${id}`, name, label: toolLabel(name), status: 'wip' };
      steps.push(step);
      byId.set(id, step);
      continue;
    }

    if (type === 'tool_result') {
      const step = byId.get(String(b.tool_use_id || ''));
      if (step?.type === 'tool') {
        step.status = b.is_error ? 'failed' : 'done';
        step.summary = b.summary ? String(b.summary) : undefined;
      }
      continue;
    }

    if (type === 'server_tool_use') {
      const id = String(b.id || '');
      const kind = String(b.kind || 'search') as ServerToolKind;
      const input = (b.input || {}) as Record<string, unknown>;
      const action = String(input.action || 'search');

      if (action === 'search') {
        const step: Step = {
          type: 'search', key: `s-${id}`, kind,
          queries: Array.isArray(input.queries) ? input.queries.map(String) : [],
          status: 'wip', results: [],
        };
        steps.push(step);
        byId.set(id, step);
      } else if (action === 'open_page') {
        const page: PageItem = { id, title: String(input.url || ''), url: String(input.url || ''), status: 'wip' };
        const prev = last();
        // 连续打开多个页面时合并成一行「浏览 N 个页面」，与官网一致
        if (prev?.type === 'open') prev.pages.push(page);
        else steps.push({ type: 'open', key: `o-${id}`, pages: [page] });
        byId.set(id, last());
      } else if (action === 'find_in_page') {
        const item = { id, pattern: String(input.pattern || ''), status: 'wip' as const };
        const prev = last();
        if (prev?.type === 'find') prev.patterns.push(item);
        else steps.push({ type: 'find', key: `f-${id}`, patterns: [item] });
        byId.set(id, last());
      } else if (action === 'read_link') {
        const page: PageItem = { id, title: String(input.url || ''), url: String(input.url || ''), status: 'wip' };
        const prev = last();
        if (prev?.type === 'read_link') prev.links.push(page);
        else steps.push({ type: 'read_link', key: `r-${id}`, links: [page] });
        byId.set(id, last());
      }
      continue;
    }

    if (type === 'web_search_tool_result') {
      const step = byId.get(String(b.tool_use_id || ''));
      if (step?.type !== 'search') continue;
      const content = Array.isArray(b.content) ? (b.content as Record<string, unknown>[]) : [];
      if (content.some((x) => x.type === 'web_search_tool_result_error')) { step.status = 'failed'; continue; }
      step.results = content
        .filter((x) => x.type === 'web_search_result')
        .map((x) => book.put({
          title: String(x.title || ''),
          url: String(x.url || ''),
          snippet: x.snippet ? String(x.snippet) : undefined,
          siteName: x.site_name ? String(x.site_name) : null,
          siteIcon: x.site_icon ? String(x.site_icon) : null,
          publishedAt: x.page_age ? String(x.page_age) : null,
        }));
      step.status = 'done';
      continue;
    }

    if (type === 'web_fetch_tool_result') {
      const id = String(b.tool_use_id || '');
      const step = byId.get(id);
      const content = (b.content || {}) as Record<string, unknown>;
      const failed = content.type === 'web_fetch_tool_result_error';
      const page = content.type === 'web_fetch_result'
        ? {
            id, url: String(content.url || ''), status: (failed ? 'failed' : 'done') as 'done' | 'failed',
            title: String((content.content as Record<string, unknown> | undefined)?.title || content.url || ''),
          }
        : null;
      const published = content.published_at ? String(content.published_at) : null;
      if (step?.type === 'open') {
        const hit = step.pages.find((p) => p.id === id);
        if (hit) {
          hit.status = failed ? 'failed' : 'done';
          if (page) hit.title = page.title;
        }
        if (!failed && page) book.put({ title: page.title, url: page.url, publishedAt: published });
      } else if (step?.type === 'read_link') {
        const hit = step.links.find((p) => p.id === id);
        if (hit) {
          hit.status = failed ? 'failed' : 'done';
          if (page) hit.title = page.title;
        }
        if (!failed && page) book.put({ title: page.title, url: page.url, publishedAt: published });
      }
      continue;
    }

    if (type === 'text') {
      const cites = (Array.isArray(b.citations) ? b.citations as Record<string, unknown>[] : [])
        .map((c) => book.cite(String(c.url || ''), c.title ? String(c.title) : null));
      const markdown = String(b.text || '');
      const prev = last();
      // 没有引用且紧挨上一段正文时并回去，避免模型每写一句就换段的排版断裂
      if (prev?.type === 'text' && !cites.length && !prev.cites.length) prev.markdown += markdown;
      else steps.push({ type: 'text', key: `x${steps.length}`, markdown, cites });
      continue;
    }
  }

  // 进行中的标记落到最后一个步骤上（思考 / 搜索 / 阅读），与官网「正在思考…」一致
  if (streaming) {
    const tail = last();
    if (tail?.type === 'thinking') tail.active = true;
  }

  return { steps, sources: book.all() };
}

/** 回答区顶部那行标题：正在思考 / 正在搜索 / 正在浏览网页 / 已思考（用时 N 秒）/ 已停止 */
export function areaTitle(view: ReplyView, streaming: boolean, hasResponse: boolean, elapsedMs: number): string | null {
  const hasThinking = view.steps.some((s) => s.type === 'thinking');
  const tail = view.steps[view.steps.length - 1];
  if (streaming && !hasResponse) {
    if (tail?.type === 'tool') return tail.label;
    if (tail?.type === 'search') return '正在搜索';
    if (tail?.type === 'open' || tail?.type === 'read_link') return '正在浏览网页';
    return '正在思考';
  }
  if (!streaming && !hasResponse) return '已停止';
  if (!hasThinking) return null;
  const sec = Math.max(1, Math.round(elapsedMs / 1000));
  return `已思考（用时 ${sec} 秒）`;
}
