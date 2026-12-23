import React,{useState} from 'react';
import { useStore } from '../../store/store';
import { Button } from '../ui/Kit';
import { Icon } from '../ui/Icon';
import { callAi, getAiConfig } from '../../lib/ai';
import { todayISO, uid } from '../../lib/util';
import { datesFor, parseObject, rankJobs, sameRole, type NoteKind, type AskAgent, type Plan } from '../../lib/workspace';
import type { Navigate } from '../layout/record';
import { LeadInbox } from './LeadInbox';
import '../../styles/action-center.css';

type Props={ask:AskAgent;go:Navigate};
const panes=['信息收件箱','岗位优先级','个人知识库','任务清单'] as const;
export function Workspace({ask,go}:Props) {
  const [pane,setPane]=useState<typeof panes[number]>(panes[0]);
  return <div className="work-area rise">
    <div className="work-nav" role="group" aria-label="行动中心">
      {panes.map((p,i)=><button key={p} aria-pressed={pane===p} onClick={()=>setPane(p)}>
        <Icon name={['mail','target','layers','check'][i]} size={15}/>{p}
      </button>)}
    </div>
    <div hidden={pane!==panes[0]}><LeadInbox ask={ask} go={go}/></div>
    {pane===panes[1] && <Priorities ask={ask} go={go}/>}
    <div hidden={pane!==panes[2]}><Knowledge ask={ask} go={go}/></div>
    <div hidden={pane!==panes[3]}><Plans ask={ask}/></div>
  </div>;
}

function Knowledge({ask,go}:Props) {
  const {desk,setDesk,versions,interviews}=useStore();
  const [kind,setKind]=useState<NoteKind>('偏好');
  const [text,setText]=useState('');
  const [query,setQuery]=useState('');
  const [edit,setEdit]=useState('');
  const matches=(s:string)=>s.toLowerCase().includes(query.trim().toLowerCase());
  const clear=()=>{setEdit('');setText('');};
  return <div className="work-grid">
    <section className="glass card work-stack">
      <h3>留下求职依据</h3>
      <p>填写正向偏好关键词，例如「合规、风控」。经历可记录行动和结果，决策可写下取舍原因。</p>
      <select aria-label="记录类型" className="select" value={kind} onChange={e=>setKind(e.target.value as NoteKind)}>
        {['偏好','经历','决策'].map(x=><option key={x}>{x}</option>)}
      </select>
      <textarea className="input" rows={4} maxLength={1500} aria-label="知识库内容" value={text} onChange={e=>setText(e.target.value)}/>
      <small>随求职数据保存。请勿填写证件号码或联系方式。点「带入助手」后仍可编辑，发送前请核对内容。</small>
      <div className="row gap-8"><Button variant="primary" disabled={!text.trim()} onClick={()=>{
        const note={kind,text:text.trim(),id:edit || uid('fact'),date:todayISO()};
        setDesk(d=>({...d,facts:[note,...d.facts.filter(x=>x.id!==note.id)]}));clear();
      }}>{edit?'保存修改':'保存记录'}</Button>{edit && <Button onClick={clear}>取消</Button>}</div>
      <Button onClick={()=>go('database')}>打开网申资料库</Button>
    </section>
    <section className="glass card work-stack">
      <h3>检索个人资料</h3>
      <input type="search" className="input" placeholder="搜索偏好、经历、决策、简历版本和面试复盘" value={query} onChange={e=>setQuery(e.target.value)}/>
      {desk.facts.filter(x=>matches(x.kind+x.text)).map(x=><article className="work-entry" key={x.id}>
        <small>{x.kind} · {x.date}</small><p>{x.text}</p>
        <div className="row wrap gap-8">
          <Button size="sm" icon="sparkles" onClick={()=>ask('结合这条'+x.kind+'，帮我分析适合的岗位方向，不要修改记录。参考资料：'+x.text)}>带入助手</Button>
          <Button size="sm" onClick={()=>{setKind(x.kind);setText(x.text);setEdit(x.id);}}>编辑</Button>
          <button className="work-link" onClick={()=>{if(window.confirm('删除这条知识库记录？')){setDesk(d=>({...d,facts:d.facts.filter(f=>f.id!==x.id)}));if(edit===x.id)clear();}}}>删除</button>
        </div>
      </article>)}
      {versions.filter(v=>matches([v.name,v.focus,v.target,v.highlights].join(' '))).map(v=><article key={v.id} className="work-entry">
        <strong>简历 · {v.name}</strong><p>{[v.target,v.focus,v.highlights].filter(Boolean).join(' · ')}</p>
        <Button size="sm" onClick={()=>ask('请检查这份简历版本的定位与关键经历是否匹配。只给修改建议。版本摘要：'+JSON.stringify([v.name,v.target,v.focus,v.highlights]))}>带入助手</Button>
      </article>)}
      {interviews.filter(i=>matches([i.company,i.round,i.selfReview,i.improvements].join(' '))).map(i=>
        <button className="work-link" key={i.id} onClick={()=>go('interviews',{id:i.id})}>面试复盘 · {i.company} · {i.round} ↗</button>)}
      <Button size="sm" onClick={()=>go('versions')}>管理简历版本</Button>
    </section>
  </div>;
}

function Priorities({ask,go}:Props) {
  const {jobs,desk,setDesk}=useStore();
  const [limit,setLimit]=useState(12);
  const rows=rankJobs(jobs,desk);
  return <section className="glass card work-stack">
    <div className="row-between wrap gap-8"><h3>先投哪一个 · {rows.length} 个可跟进岗位</h3>
      <Button size="sm" onClick={()=>go('jobs')}>打开岗位库</Button></div>
    <details><summary>排序依据与缺失数据</summary><p>优先分取匹配分的 45%，两天内截止加 25 分，七天内加 16 分，两周内加 7 分。每命中一个偏好加 5 分，最多 10 分。申请成本低、中、高分别加 12、8、4 分，竞争压力分别加 6、4、2 分。缺少匹配分按 50 计算，未评估的成本与竞争按中档计算。仅供安排精力，不代表录取概率。</p></details>
    {!rows.length && <p>先在收件箱核对一条岗位并加入岗位库。已过期、已投递和已归档的岗位不会参与排序。</p>}
    {rows.slice(0,limit).map(({job,score,days,keywords,assessment})=>{
      const leads=desk.leads.filter(l=>sameRole(l,job));
      const conflict=leads.some(l=>datesFor(l,leads,[job]).length>1);
      const urgency=days==null?'截止日待查':days===0?'今天截止':days+' 天后截止';
      const action=conflict?'先核对日期':days==null?'补充截止日':days<=2?'优先检查材料':!job.match?'先评估匹配度':'安排准备时间';
      return <article key={job.id} className="work-entry">
        <div className="row-between wrap gap-8"><strong>{job.company} · {job.title}</strong><b className="badge badge--accent">优先分 {score}</b></div>
        <p>{urgency} · {job.match?'匹配分 '+job.match.score:'暂无匹配分'}{keywords.length?' · 命中 '+keywords.join('、'):''}</p>
        <div className="row wrap gap-8">
          {(['effort','competition'] as const).map(k=><label key={k}>{k==='effort'?'申请成本':'竞争压力'}　
            <select className="select" style={{width:'auto'}} value={assessment[k]} onChange={e=>{
              const value=Number(e.target.value);
              setDesk(d=>({...d,scores:[{...assessment,[k]:value},...d.scores.filter(s=>s.id!==job.id)]}));
            }}>{['未评估','低','中','高'].map((x,i)=><option key={x} value={i}>{x}</option>)}</select>
          </label>)}
          <Button size="sm" onClick={()=>go('jobs',{id:job.id})}>{action} ›</Button>
          <Button size="sm" icon="sparkles" onClick={()=>ask('请查询岗位库中这条岗位，结合要求列出准备清单、仍需核实的信息和今天第一步。不要写入。岗位：'+JSON.stringify([job.company,job.title,job.city]))}>准备清单</Button>
        </div>
      </article>;
    })}
    {limit<rows.length && <Button onClick={()=>setLimit(limit+12)}>查看更多</Button>}
  </section>;
}

function Plans({ask}:{ask:AskAgent}) {
  const {desk,setDesk}=useStore();
  const [goal,setGoal]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function create(ai:boolean) {
    setError('');setBusy(true);
    try {
      let steps=[goal.trim()];
      if(ai){
        const cfg=getAiConfig();
        if(!cfg.apiKey) throw Error('请先配置 AI，或直接保存为单项待办。');
        const data=parseObject(await callAi(cfg,'把求职目标拆成 2 到 6 个按顺序执行的具体步骤。每步写明验收依据，不要代投或代发。只输出 JSON 对象 {"steps":["步骤"]}。',goal));
        if(!Array.isArray(data.steps)) throw Error('没有生成有效步骤，请重试。');
        steps=data.steps.filter(s=>typeof s==='string' && s.trim()).slice(0,6).map(s=>s.slice(0,300));
        if(steps.length<2)throw Error('步骤不完整，请重试。');
      }
      const plan:Plan={id:uid('plan'),goal:goal.trim(),steps,completed:0,created:todayISO()};
      setDesk(d=>({...d,plans:[plan,...d.plans]}));setGoal('');
    }catch(e){setError((e as Error).message.slice(0,200));}finally{setBusy(false);}
  }
  function move(p:Plan,completed:number){
    setDesk(d=>({...d,plans:d.plans.map(r=>r.id===p.id?{...r,completed}:r)}));
  }
  return <div className="work-grid">
    <section className="glass card work-stack">
      <h3>拆解求职目标</h3><p>可直接保存待办，或把目标发给当前模型拆成最多 6 步。AI 拆解按接口计费。</p>
      <textarea className="input" aria-label="任务目标" rows={4} value={goal} maxLength={600} disabled={busy} onChange={e=>setGoal(e.target.value)} placeholder="例如，周四面试前，核对岗位要求、准备自我介绍并练习追问"/>
      <div className="row wrap gap-8">
        <Button disabled={busy||!goal.trim()} onClick={()=>create(false)}>保存待办</Button>
        <Button variant="primary" icon="sparkles" disabled={busy||!goal.trim()} onClick={()=>create(true)}>{busy?'拆解中…':'AI 拆解'}</Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
    <section className="glass card work-stack">
      <h3>逐步执行 · {desk.plans.filter(p=>p.completed<p.steps.length).length} 项未完成</h3>
      <p>发送前可以修改草稿。对照助手的操作回执和实际结果，确认后推进。中断时优先从原对话续接。</p>
      {desk.plans.map(p=><article key={p.id} className="work-entry">
        <strong>{p.goal} · {p.completed}/{p.steps.length}</strong>
        <ol>{p.steps.map((step,i)=><li key={i}>{i<p.completed?<s>{step}</s>:i===p.completed?<b>{step}</b>:step}</li>)}</ol>
        <div className="row wrap gap-8">
          {p.completed<p.steps.length && <>
            <Button size="sm" icon="sparkles" onClick={()=>ask('目标：'+p.goal+'\n已确认完成：'+(p.steps.slice(0,p.completed).join('；')||'无')+'\n本次仅执行：'+p.steps[p.completed]+'。先查已有结果，避免重复写入，结束前复查并说明验收依据。')}>交给助手</Button>
            <Button size="sm" onClick={()=>move(p,p.completed+1)}>确认完成此步</Button>
          </>}
          {p.completed>0 && <button className="work-link" onClick={()=>move(p,p.completed-1)}>退回上一步</button>}
          <button className="work-link" onClick={()=>{if(window.confirm('移除这项计划？已执行的站内操作会保留。'))setDesk(d=>({...d,plans:d.plans.filter(x=>x.id!==p.id)}));}}>移除</button>
        </div>
      </article>)}
    </section>
  </div>;
}
