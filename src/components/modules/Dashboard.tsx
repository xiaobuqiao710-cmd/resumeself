import {daysUntil} from '../../lib/util';
import type {AskAgent} from '../../lib/workspace';
import {upcoming} from '../../lib/upcoming';
import type {Navigate} from '../layout/record';
import React, { useMemo } from 'react';
import { useStore } from '../../store/store';
import { SECTIONS, FIXED_VALUES } from '../../data/formSchema';
import type { MailAccount } from '../../types';
import { Icon } from '../ui/Icon';
import { Button, Badge, Progress } from '../ui/Kit';
import { cn, todayISO, fmtDate, STATUS_META, STATUS_ORDER, initials } from '../../lib/util';

function Stat({ icon, value, label, onClick }: { icon: string; value: React.ReactNode; label: string; onClick:()=>void }) {
  return (
    <button type="button" className="stat glass" onClick={onClick}>
      <div className="stat__ico"><Icon name={icon} size={18} /></div>
      <div className="stat__v" >{value}</div>
      <div className="stat__l">{label}</div>
    </button>
  );
}

/**
 * 今日总览。
 *
 * 做减法的原则：**先回答「今天要做什么」，其余一切都退到次级**。
 * 原先这里是 8 个统计卡 + 4 个并列板块，信息密度高到看不出重点；
 * 现在只留 5 个真正会驱动行动的指标，并把「即将截止」与「近期日程」合并成一张按时间排的「接下来」——
 * 这两件事本来就是一回事（都是「什么时候该做什么」），拆成两张卡只会让人来回对着看。
 */
export default function Dashboard({ mail, onNav, ask }:
  { mail: { online: boolean; unread: number; account: MailAccount | null }; onNav: Navigate; ask:AskAgent }) {
  const { profile, applications, allEvents, jobs, questions, offers: offerRows, contacts } = useStore();
  const personal = profile.single.personal || {};
  const bgLine = [personal.school, personal.major, personal.highestEdu].filter(Boolean).join(' · ');
  const [today,setToday]=React.useState(todayISO);
  React.useEffect(()=>{const id=setInterval(()=>setToday(todayISO()),60000);return ()=>clearInterval(id);},[]);
  const hour = new Date().getHours();
  const greet = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';

  const completion = useMemo(() => {
    let filled = 0, total = 0;
    SECTIONS.forEach((s) => {
      const usable = s.fields.filter((f) => f.type !== 'file' && f.type !== 'signature');
      if (s.multiple) {
        const recs = profile.multi[s.id] || [];
        total += usable.length;
        if (recs.length) {
          let f = 0; recs.forEach((r) => usable.forEach((fd) => { if ((r[fd.key] || '').trim()) f++; }));
          filled += Math.min(usable.length, Math.round(f / recs.length));
        }
      } else {
        const rec = profile.single[s.id] || {};
        usable.forEach((fd) => { total++; const v = rec[fd.key] || FIXED_VALUES[fd.key] || ''; if (String(v).trim()) filled++; });
      }
    });
    return Math.round((filled / Math.max(total, 1)) * 100);
  }, [profile]);

  const inProgress = applications.filter((a) => !['offer', 'reject'].includes(a.status));
  const offers = applications.filter((a) => a.status === 'offer').length;
  const interviews = applications.filter((a) => a.status === 'interview' || a.status === 'test').length;
  const trackingJobs = jobs.filter((j) => j.status === 'new' || j.status === 'interested').length;
  const unmastered = questions.filter((q) => !q.mastered).length;

  /* 接下来：投递截止 + 日历日程 + 岗位截止，合成一条按日期排的时间线 */
  const agenda=useMemo(()=>upcoming({applications,jobs,events:allEvents,offers:offerRows,contacts}),
    [applications,jobs,allEvents,offerRows,contacts,today]);
  const [range,setRange]=React.useState(0);
  const visible=range ? agenda.filter(r=>Number(daysUntil(r.date))<range) : agenda;
  const [limit,setLimit]=React.useState(7);
  const statusDist = STATUS_ORDER.map((s) => ({ s, n: applications.filter((a) => a.status === s).length }))
    .filter((x) => x.n > 0);
  const maxN = Math.max(1, applications.length);

  return (
    <div className="rise classic">
      {/* hero */}
      <div className="glass card" style={{ marginBottom: 18, overflow: 'hidden', position: 'relative' }}>
        <div style={{ position: 'absolute', right: -40, top: -40, width: 220, height: 220, borderRadius: '50%', background: 'var(--accent-grad)', opacity: .16, filter: 'blur(30px)' }} />
        <div className="row-between wrap gap-16" style={{ position: 'relative' }}>
          <div className="row gap-14">
            <span className="tile tile--lg">{initials(String(personal.name || '秋'))}</span>
            <div>
              <div className="h-display">{greet}，{personal.name || '同学'}</div>
              <div className="tx-2" style={{ fontSize: 13.5, marginTop: 6 }}>
                {bgLine || '先在「网申资料库」补全你的教育与背景信息'}
              </div>
              {mail.online && mail.unread > 0 && (
                <button className="badge badge--accent" style={{ cursor: 'pointer', padding: '3px 9px', marginTop: 8 }}
                  onClick={() => onNav('mail')}>
                  <Icon name="mail" size={11} /> {mail.unread} 封未读邮件
                </button>
              )}
            </div>
          </div>
          <div className="row gap-10 wrap">
            <Button variant="primary" icon="plus" onClick={() => onNav('applications',{create:true})}>记录新投递</Button>
            <Button icon="video" onClick={() => onNav('interviews')}>面试复盘</Button>
            <Button icon="sparkles" onClick={()=>ask('请读取总览未来 7 天的安排，分别列出今天必须处理、需要提前准备和时间冲突的事项。优先列出最紧急的三件事，保留原始日期和时间，不要修改任何记录。')}>AI 排本周</Button>
          </div>
        </div>
      </div>

      {/* stats —— 只留会驱动行动的 5 个 */}
      <div className="grid stagger summary">
        <Stat icon="building" value={inProgress.length} label="进行中投递" onClick={()=>onNav('applications')}/>
        <Stat icon="video" value={interviews} label="笔试 / 面试" onClick={()=>onNav('calendar')}/>
        <Stat icon="trophy" value={offers} label="已获 Offer" onClick={()=>onNav('applications',{status:'offer'})}/>
        <Stat icon="target" value={trackingJobs} label="追踪中岗位" onClick={()=>onNav('jobs')}/>
        <Stat icon="paper" value={unmastered} label="题库待掌握" onClick={()=>onNav('bank')}/>
      </div>
      {/* alignItems:'start'：默认 stretch 会把左栏「接下来」拉到和右栏两张卡一样高，
          数据少的时候卡片里会空出两百多像素的黑洞（截图上非常显眼）。
          让每栏按自己的内容高度收口，空白就留在页面底噪里，而不是被框出来。 */}
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1.35fr) minmax(0,1fr)', gap: 16, alignItems: 'start' }} id="dash-grid">
        {/* 接下来 */}
        <div className="glass card">
          <div className="card__head">
            <div className="card__title"><Icon name="calendar" size={18} /> 接下来</div>
            <Button size="sm" variant="ghost" onClick={() => onNav('calendar')}>全部日程 ›</Button>
          </div>
          <div className="row wrap gap-8" style={{marginBottom:12}}>
            {[0,1,7].map((v,i)=><Button key={v} size="sm" variant={v===range?'primary':'ghost'} aria-pressed={range===v} onClick={()=>{setRange(v);setLimit(7);}}>
              {['全部','今天','未来 7 天'][i]} · {v?agenda.filter(r=>Number(daysUntil(r.date))<v).length:agenda.length}
            </Button>)}
          </div>
          {visible.length === 0 ? (
            <div className="tx-3" style={{ fontSize: 13 }}>当前范围暂无安排，可在日程页粘贴笔面试通知。</div>
          ) : (
            <div className="col gap-6">
              {visible.slice(0,limit).map(r=>(
                <button className="list-row" key={r.view+r.id+r.label} onClick={()=>onNav(r.view,{id:r.id})} style={{padding:'10px 4px'}}>
                  <span className="col" style={{minWidth:44}}>
                    <b style={{fontSize:13}}>{r.date===today?'今天':fmtDate(r.date).slice(5)}</b>
                    <small className="tx-3">{r.time||'全天'}</small>
                  </span>
                  <span className="grow" style={{minWidth:0}}>
                    <span style={{fontSize:13,fontWeight:620,display:'block',overflowWrap:'anywhere'}}>{r.title}</span>
                    <small className="tx-3">{r.sub}</small>
                  </span>
                  <Badge tone="badge--accent">{r.label}</Badge>
                </button>
              ))}
              {visible.length>limit && <Button size="sm" variant="ghost" onClick={()=>setLimit(n=>n+10)}>更多安排 ↓</Button>}
            </div>
          )}
        </div>

        {/* right column */}
        <div className="col gap-16">
          <div className="glass card">
            <div className="card__head" style={{ marginBottom: 12 }}>
              <div className="card__title"><Icon name="layers" size={18} /> 资料库完成度</div>
              <span className="grad-text" style={{ fontSize: 20, fontWeight: 760 }}>{completion}%</span>
            </div>
            <Progress value={completion} />
            <div className="tx-3" style={{ fontSize: 12, marginTop: 10, lineHeight: 1.6 }}>
              按需整理教育、实习和项目经历，网申时可逐项复制。
            </div>
            <Button size="sm" icon="edit" style={{ marginTop: 12 }} onClick={() => onNav('database')}>继续完善</Button>
          </div>

          <div className="glass card">
            <div className="card__head" style={{ marginBottom: 14 }}><div className="card__title"><Icon name="filter" size={18} /> 投递进度分布</div></div>
            {statusDist.length === 0 ? <div className="tx-3" style={{ fontSize: 13 }}>暂无数据</div> : (
              <div className="col gap-10">
                {statusDist.map(({ s, n }) => (
                  <div key={s}>
                    <div className="row-between" style={{ marginBottom: 5, gap: 10 }}>
                      {/* 圆点与文字必须分成两个元素：.badge__dot 是 6px 的圆点，不能当文字容器 */}
                      <span className={cn('row', STATUS_META[s].cls)} style={{ gap: 7, alignItems: 'center' }}>
                        <i className="badge__dot" />
                        <span style={{ fontSize: 12.5, fontWeight: 600 }}>{STATUS_META[s].label}</span>
                      </span>
                      <span className="tx-3 mono" style={{ fontSize: 12 }}>{n}</span>
                    </div>
                    <div className="progress-bar"><div className="progress-bar__fill" style={{ width: `${(n / maxN) * 100}%`, opacity: .85 }} /></div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
