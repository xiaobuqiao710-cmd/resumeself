import React,{useState} from 'react';
import {backfill,insert,pin,TOPICS,type Topic,type Notebook} from './memory';
import type {DsSession} from './store';

export function MemoryPanel({book,save,close,sessions}:{book:Notebook;save:(next:Notebook)=>void;close:()=>void;sessions:DsSession[]}) {
  const [draft,setDraft]=useState('');
  const [topic,setTopic]=useState<Topic>('求职偏好');
  const [filter,setFilter]=useState('');
  const [edit,setEdit]=useState('');
  const [clear,setClear]=useState(false);
  const manual=book.notes.filter(n=>n.kind==='固定').length;
  return <>
    <div className="dsx-scrim" onClick={close}/>
    <section className="dsx-history dsx-memory" role="dialog" aria-label="长期记忆" onKeyDown={e=>{if(e.key==='Escape')close();}}>
      <header><strong>长期记忆 · {book.notes.length}</strong><button onClick={close}>关闭</button></header>
      <label><input type="checkbox" checked={book.enabled} onChange={()=>save({...book,enabled:!book.enabled})}/>自动摘要与跨对话召回</label>
      <p>按账号保存在本浏览器。默认仅用于 DeepSeek。相关摘要会随问题发给模型。跳过附件轮次。关闭后停止新增和召回。</p>
      <label><input type="checkbox" disabled={!book.enabled} checked={!!book.openAI} onChange={()=>save({...book,openAI:!book.openAI})}/>允许 OpenAI 读写本机记忆（跨服务商共享）</label>
      <label><input type="checkbox" disabled={!book.enabled} checked={book.merge} onChange={()=>save({...book,merge:!book.merge})}/>DeepSeek 每四条摘要再归纳一次（额外计费）</label>
      {!edit && <div className="dsx-topics" aria-label="记忆类型">
        {TOPICS.map(t=><button key={t} aria-pressed={topic===t} onClick={()=>setTopic(t)}>{t}</button>)}
      </div>}
      <textarea value={draft} maxLength={600} onChange={e=>setDraft(e.target.value)} placeholder="记下长期偏好或重要背景，避免填入敏感信息"/>
      <header><button disabled={!draft.trim() || (!edit && manual>=30)} onClick={()=>{
        const notes=edit?book.notes.map(n=>n.id===edit?{...n,text:draft.trim(),time:Date.now()}:n):insert(book.notes,pin(draft,topic));
        save({...book,notes});setDraft('');setEdit('');
      }}>{edit?'保存修改':'固定记忆 '+manual+'/30'}</button>
      {edit?<button onClick={()=>{setEdit('');setDraft('');}}>取消</button>:
        <button disabled={!book.enabled || !sessions.length} onClick={()=>save(backfill(book,sessions))}>从历史对话补录</button>}</header>
      <input type="search" placeholder="查找记忆" value={filter} onChange={e=>setFilter(e.target.value)}/>
      {book.notes.filter(n=>n.text.toLowerCase().includes(filter.toLowerCase())).map(n=><article key={n.id}>
        <header><small>{n.topic || n.kind} · {new Date(n.time).toLocaleDateString()}</small>
        <button onClick={()=>{setEdit(n.id);setDraft(n.text);document.querySelector<HTMLTextAreaElement>('.dsx-memory textarea')?.focus();}}>编辑</button>
        <button onClick={()=>{save({...book,notes:book.notes.filter(x=>x!==n)});if(edit===n.id){setEdit('');setDraft('');}}}>删除</button></header>
        {n.text}
      </article>)}
      {!!book.notes.length && <button onClick={()=>{if(clear){save({...book,notes:[]});setEdit('');setDraft('');}setClear(!clear);}}>{clear?'确认清空全部记忆':'清空记忆'}</button>}
    </section>
  </>;
}
