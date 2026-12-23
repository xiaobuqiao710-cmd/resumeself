import type {ExpiryPlan} from '../lib/expiredJobs';
import React from 'react';
import type { UiMessage } from './store';
import { planFor, receipts } from './task';
import { toolLabel } from './tools';

export type Approval = {preview?:ExpiryPlan; name:string; input:Record<string,unknown>; decide:(ok:boolean)=>void};

export function TaskPanel({message,blocks,question,live,approval,resume}:{
  message:UiMessage;blocks:unknown[];question:string;live:boolean;approval?:Approval;resume?:()=>void
}) {
  const t=message.task;
  if(!t) return null;
  const results=receipts(blocks);
  const failed=results.filter(r=>r.is_error).length;
  const paused=!live && message.status!=='done';
  const review=!!t.pause && !live;
  const title=approval?'等待确认':live?t.phase || '正在分析':paused?'任务暂停':review?'请核对结果':'任务记录';
  const plan=planFor(question,!!message.search);
  return <section className="dsx-task">
    <details open={live || paused}>
      <summary><strong>{title}</strong><span>{results.length ? '成功 '+(results.length-failed)+' · 跳过或失败 '+failed :
        t.compressed ? '已压缩 '+t.compressed+' 轮' : message.model}</span></summary>
      {message.model==='站内操作'?<small>本地筛选 · 不调用模型</small>:<>
      <div className="dsx-route">{plan.join('　›　')}</div>
      <small>历史预算约 {Math.round(t.budget/1000)}k 字符 · 输出上限 {t.output.toLocaleString()} tokens
        {t.compressed>0 && ' · 压缩 '+t.compressed+' 轮'}{t.resumes>0 && ' · 已续接 '+t.resumes+' 次'}</small></>}
      {results.length>0 && <ol>{results.map((r,i)=><li key={i}>{r.is_error?'未完成':'完成'} · {toolLabel(r.name)}　{r.summary}</li>)}</ol>}
      {(paused || review) && <p>{t.pause || (resume?'已保留操作记录，可继续原任务。':'本轮已中断，含附件的任务需重新添加附件。')}</p>}
    </details>
    {approval && <div className="dsx-review" role="group" aria-label="确认操作">
      <b>{toolLabel(approval.name)}</b>
      {approval.preview ? <>
        <p>共 {approval.preview.rows.length} 条，截止日早于 {approval.preview.today}。保留已投递、日期不明和来源有分歧的岗位。</p>
        <ol className="dsx-archive-list">{approval.preview.rows.map(j=><li key={j.id}>
          {j.company} · {j.title} {j.city}<time>{j.deadline} 截止</time>
        </li>)}</ol>
        <p>仅从默认列表隐藏，可在「已归档」中恢复。</p>
      </> : <>
        <small> · 请核对操作和发送给模型的数据范围</small>
        <pre>{JSON.stringify(approval.input,null,2)}</pre>
      </>}
      <button className="dsx-btn is-primary" onClick={()=>approval.decide(true)}>允许本次操作</button>
      <button className="dsx-btn" onClick={()=>approval.decide(false)}>跳过</button>
    </div>}
    {(paused || review) && resume && <button className="dsx-btn is-primary" onClick={resume}>从断点继续</button>}
  </section>;
}
