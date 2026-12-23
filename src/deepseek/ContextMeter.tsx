import React, { useEffect, useRef } from 'react';

export type ContextEstimate = {
  budget: number;
  used: number;
  retained: number;
  compressed: number;
};

const number = new Intl.NumberFormat('zh-CN');
const format = (value: number) => number.format(value);

export function ContextMeter({ estimate, busy }: { estimate: ContextEstimate; busy: boolean }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const panel = details.current;
      if (panel?.open && event.target instanceof Node && !panel.contains(event.target)) {
        panel.open = false;
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);

  const { budget, used, retained, compressed } = estimate;
  const remaining = Math.max(0, budget - used);
  const fraction = budget ? Math.min(1, used / budget) : 0;
  const percent = Math.round(fraction * 100);
  const text = budget ? (used && percent === 0 ? '<1%' : percent + '%') : '无余量';

  return <details className="dsx-context" ref={details} onKeyDown={event => {
    if (event.key !== 'Escape') return;
    event.currentTarget.open = false;
    event.currentTarget.querySelector('summary')?.focus();
    event.stopPropagation();
  }}>
    <summary aria-label={'上下文，' + text}>
      <span className="dsx-context__ring" aria-hidden="true" style={{ '--context-fill': fraction * 100 + '%' } as React.CSSProperties} />
      <span>上下文</span>
      <strong>{text}</strong>
    </summary>
    <div className="dsx-context__card">
      <h2>{busy ? '本轮历史用量' : '下一轮预计历史用量'}</h2>
      <div className="dsx-context__track" aria-hidden="true"><span style={{ width: fraction * 100 + '%' }} /></div>
      <dl>
        <div><dt>已用历史额度</dt><dd>{format(used)} / {format(budget)} 字符</dd></div>
        <div><dt>剩余历史额度</dt><dd>{format(remaining)} 字符</dd></div>
        <div><dt>完整保留</dt><dd>{retained} 轮</dd></div>
        <div><dt>自动节选</dt><dd>{compressed} 轮</dd></div>
      </dl>
      <p>额度按模型、对话模式和草稿估算。它只衡量本站挑选历史的字符预算。每轮工具结果、系统提示和实际模型 token 用量另计。</p>
      {!!compressed && <p>较早问答会按相关性摘录，完整对话仍可查看。</p>}
    </div>
  </details>;
}
