import React from 'react';
import type { Source, Step } from './steps';
import { columnKind, readTable } from './replyTable';

type Cite = (s: Source) => void;

// 引用只是原文中的位置，不能在引用处结束表格、列表或段落。
// 标记仅用于本次渲染，不写回消息、剪贴板或下一轮请求。
export function joinReply(steps: Step[], withCitations = true) {
  const groups: Source[][] = [];
  let text = '';
  let separate = false;
  for (const step of steps) {
    if (step.type !== 'text') {
      if (text) separate = true;
      continue;
    }
    if (separate) text += '\n\n';
    separate = false;
    text += step.markdown.replace(/[\uE000\uE001]/g, '');
    if (!withCitations || !step.cites.length) continue;
    const unique = [...new Map(step.cites.map(s => [s.url, s])).values()];
    const token = '\uE000' + (groups.push(unique) - 1) + '\uE001';
    // 引用可能落在表格最后一个 | 或换行之后，移回上一个单元格。
    const suffix = text.match(/\|?\s*$/)?.[0] || '';
    text = text.slice(0, text.length - suffix.length) + token + suffix;
  }
  return { text, groups };
}

const INLINE = /(\uE000\d+\uE001|`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s<>"）)\uE000，。；、！？|]+|<br\s*\/?>)/gi;

function inlineRenderer(groups: Source[][], onCite?: Cite) {
  return function renderInline(text: string, keyBase: string, inCell = false): React.ReactNode[] {
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const match of text.matchAll(INLINE)) {
      const t = match[0];
      const pos = match.index!;
      const key = keyBase + '-' + pos;
      if (pos > last) out.push(text.slice(last, pos));
      if (t.startsWith('\uE000')) {
        const group = groups[Number(t.slice(1, -1))];
        if (group) out.push(
          <span key={key} className="dsx-cites">
            {group.map(s => (
              <button key={s.url} type="button" className="ds-markdown-cite" title={s.title}
                aria-label={`来源 ${s.index}，${s.title}`} onClick={() => onCite?.(s)}>{s.index}</button>
            ))}
          </span>
        );
      } else if (t.startsWith('`')) {
        out.push(<code key={key} className="ds-code">{t.slice(1, -1).replace(/\uE000\d+\uE001/g, '')}</code>);
      } else if (t.startsWith('**')) {
        out.push(<strong key={key}>{renderInline(t.slice(2, -2), key, inCell)}</strong>);
      } else if (t.startsWith('*')) {
        out.push(<em key={key}>{renderInline(t.slice(1, -1), key, inCell)}</em>);
      } else if (t.startsWith('<')) {
        out.push(<br key={key} />);
      } else {
        const cut = t.indexOf('](');
        const link = t.startsWith('[');
        const url = link ? t.slice(cut + 2, -1) : t;
        let label = link ? t.slice(1, cut) : url;
        if (!link && inCell) {
          try { label = new URL(url).hostname.replace(/^www\./, '') + ' ↗'; } catch { /* 保留原文 */ }
        }
        const ref = /^(?:来源\s*)?\d+$/.test(label);
        out.push(<a key={key} className={ref ? 'dsx-refnum' : undefined} title={url}
          href={/^https?:\/\//i.test(url) ? url : undefined} target="_blank" rel="noreferrer">{label}</a>);
      }
      last = pos + t.length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  };
}

export function DsMarkdown({ text, steps, streaming, onCite, className }:
  { text?: string; steps?: Step[]; streaming?: boolean; onCite?: Cite; className?: string }) {
  const reply = steps ? joinReply(steps) : { text: text || '', groups: [] };
  const renderInline = inlineRenderer(reply.groups, onCite);
  const lines = reply.text.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let k = 0;

  const flushPara = () => {
    if (!para.length) return;
    blocks.push(<p key={`p${k++}`}>{renderInline(para.join('\n'), `p${k}`)}</p>);
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((t, i) => <li key={i}>{renderInline(t, `l${k}-${i}`)}</li>);
    blocks.push(list.ordered ? <ol key={`ol${k++}`}>{items}</ol> : <ul key={`ul${k++}`}>{items}</ul>);
    list = null;
  };
  const flushAll = () => { flushPara(); flushList(); };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx].replace(/\s+$/, '');

    // 代码块：```lang … ```，内部原样保留
    const fence = /^\s*```(\w*)\s*$/.exec(line);
    if (fence) {
      flushAll();
      const buf: string[] = [];
      idx++;
      while (idx < lines.length && !/^\s*```\s*$/.test(lines[idx])) buf.push(lines[idx++]);
      blocks.push(
        <pre key={`c${k++}`} className="ds-pre">
          {fence[1] ? <span className="ds-pre__lang">{fence[1]}</span> : null}
          <code>{buf.join('\n').replace(/\uE000\d+\uE001/g, '')}</code>
        </pre>,
      );
      continue;
    }

    if (!line.trim()) { flushAll(); continue; }

    const table = readTable(lines, idx, streaming);
    if (table) {
      flushAll();
      const { head, rows, end } = table;
      idx = end;
      const kinds = head.map(columnKind);
      const jobs = kinds.includes('company') && kinds.includes('role');
      const layout = head.length > 4 ? 'wide' : head.length > 2 ? 'multi' : 'pair';
      blocks.push(
        <div key={`tb${k++}`} className={`ds-table__wrap ds-table--${layout}${jobs ? ' ds-table--jobs' : ''}`}>
          <table className="ds-table">
            <thead><tr>{head.map((h, i) => (
              <th key={i} scope="col" data-kind={kinds[i]}>{renderInline(h, `th${k}-${i}`)}</th>
            ))}</tr></thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>{row.map((c, ci) => (
                  <td key={ci} data-kind={kinds[ci]}>
                    <span className="ds-table__label" aria-hidden="true">{head[ci].replace(/\*\*|\uE000\d+\uE001/g, '')}</span>
                    <div>{renderInline(c, `td${k}-${ri}-${ci}`, true)}</div>
                  </td>
                ))}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flushAll();
      const level = Math.min(4, h[1].length);
      blocks.push(React.createElement(`h${level}`, { key: `h${k++}` }, renderInline(h[2], `h${k}`)));
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { flushAll(); blocks.push(<hr key={`hr${k++}`} />); continue; }

    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      flushAll();
      const buf: string[] = [quote[1]];
      while (idx + 1 < lines.length && /^\s*>\s?/.test(lines[idx + 1])) buf.push(lines[++idx].replace(/^\s*>\s?/, ''));
      blocks.push(<blockquote key={`q${k++}`}>{renderInline(buf.join('\n'), `q${k}`)}</blockquote>);
      continue;
    }

    const ul = /^\s*[-*•·]\s+(.*)$/.exec(line);
    const ol = /^\s*(\d+)[.、)）]\s+(.*)$/.exec(line);
    if (ul) { flushPara(); if (!list || list.ordered) { flushList(); list = { ordered: false, items: [] }; } list.items.push(ul[1]); continue; }
    if (ol) { flushPara(); if (!list || !list.ordered) { flushList(); list = { ordered: true, items: [] }; } list.items.push(ol[2]); continue; }

    flushList();
    para.push(line);
  }
  flushAll();

  return <div className={className ? `ds-markdown ${className}` : 'ds-markdown'}>{blocks}</div>;
}
