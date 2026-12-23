import type { JobPosting } from '../types';
import { daysUntil, fromISO, toISO } from './util';

export type NoteKind = '偏好' | '经历' | '决策';
export type Fact = { id:string; kind:NoteKind; text:string; date:string };
export type Lead = {
  id:string; company:string; title:string; city:string; deadline:string; url:string;
  source:string; quote:string; saved:string; verified?:string; jobId?:string;
};
export type Plan = { id:string; goal:string; steps:string[]; completed:number; created:string };
export type Assessment = { id:string; effort:number; competition:number };
export type Workspace = { facts:Fact[]; leads:Lead[]; plans:Plan[]; scores:Assessment[] };
export type AskAgent = (prompt:string)=>void;

function valid<T extends {id:string}>(rows:T[] | undefined, test:(row:T)=>boolean) {
  return Array.isArray(rows) ? rows.filter(r=>r && typeof r.id==='string' && test(r)) : [];
}

export function workspace(data?:Partial<Workspace>):Workspace {
  return {
    facts:valid(data?.facts,r=>['偏好','经历','决策'].includes(r.kind) && typeof r.text==='string' && typeof r.date==='string'),
    leads:valid(data?.leads,r=>[r.company,r.title,r.city,r.url,r.deadline,r.source,r.quote,r.saved,r.verified??''].every(x=>typeof x==='string')),
    plans:valid(data?.plans,r=>typeof r.goal==='string' && Array.isArray(r.steps) && r.steps.length>0 &&
      r.steps.every(s=>typeof s==='string') && Number.isInteger(r.completed) && r.completed>=0 && r.completed<=r.steps.length),
    scores:valid(data?.scores,r=>[r.effort,r.competition].every(v=>[0,1,2,3].includes(v))),
  };
}

export function mergeWorkspace(a:Workspace, input:Workspace):Workspace {
  function append<T extends {id:string}>(old:T[],next:T[]) {
    const ids=new Set(old.map(r=>r.id));
    return [...old,...next.filter(r=>!ids.has(r.id))];
  }
  const b=workspace(input);
  return {facts:append(a.facts,b.facts),leads:append(a.leads,b.leads),plans:append(a.plans,b.plans),scores:append(a.scores,b.scores)};
}

export const norm = (s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
type Vacancy = { company:string; title:string; city?:string };
export const sameRole = (a:Vacancy,b:Vacancy)=> norm(a.company)===norm(b.company) &&
  norm(a.title)===norm(b.title) && (!a.city || !b.city || norm(a.city)===norm(b.city));

export function datesFor(lead:Lead, all:Lead[], jobs:JobPosting[]) {
  const dates=[...all,...jobs].filter(r=>sameRole(lead,r)).map(r=>r.deadline).filter(Boolean);
  return [...new Set(dates)];
}

export function validDate(s:string) {
  return /^\d{4}-\d\d-\d\d$/.test(s) && toISO(fromISO(s))===s;
}
export function parseLead(raw:string) {
  const read=(re:RegExp)=>re.exec(raw)?.[1]?.trim() || '';
  const company=read(/(?:单位名称|公司名称|招聘单位|单位|公司|企业)\s*[:：]\s*([^，,；;\n]+)/);
  const title=read(/(?:岗位名称|职位名称|招聘岗位|岗位|职位)\s*[:：]\s*([^，,；;\n]+)/);
  const city=read(/(?:工作地点|城市|地点)\s*[:：]\s*([^，,；;\n]+)/);
  const url=read(/(https?:\/\/[^\s，。；、<>）]+)/i);
  const match=/(?:截止|截至|最晚|ddl)[^\d\n]{0,12}(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})/i.exec(raw);
  const day=match ? [match[1],match[2].padStart(2,'0'),match[3].padStart(2,'0')].join('-') : '';
  const start=Math.max(0,(match?.index??0)-100);
  return { company,title,city,url,deadline:validDate(day)?day:'',quote:raw.slice(start,start+500) };
}

export function parseObject(text:string) {
  const obj=JSON.parse(text.slice(text.indexOf('{'),text.lastIndexOf('}')+1));
  if(!obj || typeof obj!=='object') throw Error('未能识别结果，请检查原文。');
  return obj as Record<string,unknown>;
}
export function extractLead(raw:string,result:string) {
  const data=parseObject(result);
  const read=(k:string)=>typeof data[k]==='string' ? data[k].trim() : '';
  const base=parseLead(raw);
  const pick=(k:'company'|'title'|'city'|'quote')=>read(k) && raw.includes(read(k)) ? read(k).slice(0,500) : base[k];
  const deadline=read('deadline');
  const cited=validDate(deadline) && Array.from(raw.matchAll(/(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})(?!\d)/g))
    .some(([,year,month,day])=>[year,month.padStart(2,'0'),day.padStart(2,'0')].join('-')===deadline);
  return {...base,company:pick('company'),title:pick('title'),city:pick('city'),quote:pick('quote'),
    deadline:base.deadline || (cited ? deadline : '')};
}

export function rankJobs(jobs:JobPosting[],desk:Workspace) {
  const terms=[...new Set(desk.facts.filter(f=>f.kind==='偏好').flatMap(f=>f.text.split(/[、，,；;\s]+/)).filter(Boolean))];
  const scores=new Map(desk.scores.map(s=>[s.id,s]));
  return jobs.flatMap(j=>{
    const days=daysUntil(j.deadline);
    if(!['new','interested'].includes(j.status) || (days!=null && days<0)) return [];
    const keywords=terms.filter(t=>norm([j.company,j.title,j.city,j.requirements].join(' ')).includes(norm(t)));
    const assessment=scores.get(j.id) || {id:j.id,effort:0,competition:0};
    const fit=j.match?.score ?? 50;
    const urgency=days==null?0:days<=2?25:days<7?16:days<14?7:0;
    const score=Math.round(.45*fit+urgency+Math.min(10,keywords.length*5)+
      (4-(assessment.effort||2))*4+(4-(assessment.competition||2))*2);
    return [{job:j,days,keywords,assessment,score}];
  }).sort((a,b)=>b.score-a.score || (a.days??Infinity)-(b.days??Infinity));
}
