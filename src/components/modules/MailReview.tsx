import React, { useState } from 'react';
import type { AiAppUpdate } from '../../lib/ai';
import { isScheduledStage } from '../../lib/appTimeline';
import { STATUS_META, STATUS_ORDER, todayISO, uid, fromISO, toISO } from '../../lib/util';
import { useStore } from '../../store/store';
import { Button, Modal } from '../ui/Kit';

export function MailReview({ item, remaining, next, close }: {
  item: AiAppUpdate; remaining: number; next: () => void; close: () => void;
}) {
  const { applications, addApp, updateApp, toast } = useStore();
  const matches = applications.filter(a => a.company === item.company && a.position === item.position);
  const [id, setId] = useState(matches.length === 1 ? matches[0].id : '');
  const [company, setCompany] = useState(item.company);
  const [position, setPosition] = useState(item.position || '');
  const [status, setStatus] = useState(item.status);
  const [date, setDate] = useState(item.date && toISO(fromISO(item.date)) === item.date ? item.date : '');
  const target = applications.find(a => a.id === id);
  const scheduled = isScheduledStage(status);
  const note = [item.mailSubject, item.note].filter(Boolean).join(' · ').slice(0, 360);
  const existing = target?.timeline || [];
  const repeated = existing.some(t => t.status === status && t.at === date && (scheduled || t.note === note));
  const valid = id === 'new' ? company.trim() && position.trim() &&
    !applications.some(a => a.company === company.trim() && a.position === position.trim()) : !!target;

  const apply = () => {
    if (!valid || repeated) return;
    const stage = {id: uid('stg'), status, at: date, note, done: !scheduled};
    const fields = {
      status, timeline: [...existing, stage].sort((a, b) => (a.at || '').localeCompare(b.at || '')),
      ...(status === 'submitted' && date ? {submittedAt:date} : {}),
    };
    if (target) updateApp(target.id, fields);
    else addApp({...fields, company: company.trim(), position: position.trim(), channel:'邮件识别'});
    toast('已更新投递记录');
    next();
  };

  return <Modal open title={'核对邮件识别结果 · 剩余 ' + remaining + ' 条'} onClose={close} icon="mail"
    footer={<>
      <Button onClick={close}>结束核对</Button><span className="grow" />
      <Button onClick={next}>跳过</Button>
      <Button variant="primary" disabled={!valid || repeated} onClick={apply}>确认写入</Button>
    </>}>
    <div className="col gap-16" style={{overflowWrap:'anywhere'}}>
      <strong>{item.company} · {item.position || '岗位待确认'}</strong>
      <div>{item.mailSubject || '未识别邮件主题'}</div>
      {item.note && <div className="tx-3">{item.note}</div>}
      <label className="field">写入哪份投递
        <select className="select" value={id} onChange={e=>setId(e.target.value)}>
          <option value="">选择对应岗位</option>
          {applications.map(a=><option key={a.id} value={a.id}>{a.company} · {a.position} · {STATUS_META[a.status]?.label}</option>)}
          <option value="new">新建投递记录</option>
        </select>
      </label>
      {id === 'new' && <>
        <label className="field">单位<input className="input" value={company} onChange={e=>setCompany(e.target.value)}/></label>
        <label className="field">岗位<input className="input" value={position} onChange={e=>setPosition(e.target.value)}/></label>
        {company.trim() && position.trim() && !valid && <small>已存在同名岗位，请选择已有投递。</small>}
      </>}
      <label className="field">{target ? '当前为「'+STATUS_META[target.status]?.label+'」，确认后改为' : '投递状态'}
        <select className="select" value={status} onChange={e=>setStatus(e.target.value as AiAppUpdate['status'])}>
          {STATUS_ORDER.map(s=><option key={s} value={s}>{STATUS_META[s].label}</option>)}
        </select>
      </label>
      <label className="field">{scheduled?'赴约日期（核对后加入日历）':'进度日期'}
        <input type="date" className="input" value={date} onChange={e=>setDate(e.target.value)}/>
      </label>
      <small className="tx-3">{repeated ? '已存在同一阶段的记录，请核对后跳过。' :
        scheduled && date && date < todayISO() ? '这个日期已经过去，请核实是否仍需登记。' :
        '对照原邮件确认。日期不明时留空，不生成日历事件。确认后会保存以上主题和摘要。'}</small>
    </div>
  </Modal>;
}
