import type { Application, CalEvent, JobPosting, Offer, Contact, ViewId } from '../types';
import { daysUntil, todayISO } from './util';

type Data = { applications: Application[]; jobs: JobPosting[]; events: CalEvent[]; offers: Offer[]; contacts: Contact[] };
export type Upcoming = { view: ViewId; id: string; date: string; time?: string; title: string; label: string; sub?: string };
const labels = { deadline: '截止', test: '笔试', interview: '面试', offer: 'Offer', other: '事项', todo: '待办' };

export function upcoming(data: Data) {
  const rows: Upcoming[] = [];
  const today = todayISO();
  const matches = new Set<string>();
  const key = (company: string, title: string) => company.trim() + '|' + title.trim();
  for (const a of data.applications) {
    if (a.followUpAt && !['reject', 'offer'].includes(a.status))
      rows.push({ view: 'applications', id: a.id, date: a.followUpAt, label: '跟进投递', title: a.company, sub: a.position });
    if (a.deadline || !['todo', 'filling'].includes(a.status)) matches.add(key(a.company, a.position));
    if (!a.deadline || !['todo', 'filling'].includes(a.status)) continue;
    rows.push({ view: 'applications', id: a.id, date: a.deadline, label: '投递截止', title: a.company, sub: a.position });
  }
  for (const j of data.jobs) {
    if (!j.deadline || ['archived', 'applied'].includes(j.status) || matches.has(key(j.company, j.title))) continue;
    rows.push({ view: 'jobs', id: j.id, date: j.deadline, label: '岗位截止', title: j.company, sub: j.title });
  }
  for (const e of data.events) {
    if (e.done || (e.type === 'deadline' && e.source !== 'manual')) continue;
    rows.push({ view: 'calendar', id: e.id, date: e.date, time: e.time, title: e.title, sub: e.place, label: labels[e.type] });
  }
  for (const o of data.offers) {
    if (o.status === 'declined' || o.status === 'expired') continue;
    const add = (date: string, label: string) => rows.push({ id: o.id, view: 'offers', date, label, title: o.company, sub: o.position });
    if (o.signDeadline && o.status === 'considering') add(o.signDeadline, '签约截止');
    if (o.onboardDate && o.status === 'accepted') add(o.onboardDate, '入职');
  }
  for (const c of data.contacts) if (c.nextFollowUp) {
    rows.push({ view: 'contacts', id: c.id, date: c.nextFollowUp, title: c.name, sub: c.company, label: '跟进' });
  }
  return rows.filter(r => r.date && r.date >= today && Number.isFinite(daysUntil(r.date)))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99')
      || Number(a.label.endsWith('截止')) - Number(b.label.endsWith('截止')));
}
