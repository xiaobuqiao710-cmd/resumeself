import type {JobPosting} from '../types';
import {todayISO} from './util';
import {sameRole,validDate,type Lead} from './workspace';

export const ARCHIVE_TOOL = 'archive_expired_jobs';

// Only unconditional commands. Questions, exceptions and scoped requests stay with the model.
export function wantsExpiredArchive(text:string) {
  const command=text.replace(/[\s，,。！!]/g,'').replace(/(?:不要再显示了?|不再显示了?|别再显示了?)$/,'');
  const scope='(?:我的)?(?:岗位库|职位库)?(?:里|中)?(?:的)?(?:所有|全部)?(?:目前|现在|当前)?(?:已经|已)?(?:明确|确认)?(?:已经|已)?(?:过期|截止|到期)(?:了)?(?:的)?(?:岗位|职位|招聘信息)?';
  return new RegExp('^(?:请)?(?:帮我|麻烦你)?(?:把|将)?(?:'+scope+'(?:都|全部|统一|批量)?(?:归档|收起来)|(?:批量)?归档'+scope+')(?:一下|吧|了)?$').test(command);
}

export function expiryPlan(jobs:JobPosting[], leads:Lead[], today=todayISO()) {
  const unique=new Set<string>(), duplicates=new Set<string>();
  for(const j of jobs) {
    if(unique.has(j.id)) duplicates.add(j.id);
    unique.add(j.id);
  }
  const rows:JobPosting[]=[];
  let disputed=0;
  for(const j of jobs) {
    if(!j.id || duplicates.has(j.id) || !['new','interested'].includes(j.status) || j.appliedBy ||
      !j.deadline || !validDate(j.deadline) || j.deadline>=today) continue;
    if(leads.some(l=>l.deadline && l.deadline!==j.deadline && (l.jobId===j.id || sameRole(l,j)))) {
      disputed++;
      continue;
    }
    rows.push(j);
  }
  return {today,rows,disputed};
}
export type ExpiryPlan=ReturnType<typeof expiryPlan>;

// Re-check the exact preview, including changes from another tab while the dialog is open.
export function applyExpiry(jobs:JobPosting[],leads:Lead[],approved:ExpiryPlan,today=todayISO()):JobPosting[] {
  const current=expiryPlan(jobs,leads,today);
  if(today!==approved.today || !approved.rows.length || current.rows.length!==approved.rows.length ||
    current.rows.some((j,i)=>j!==approved.rows[i])) return jobs;
  const targets=new Set(current.rows);
  return jobs.map(j=>targets.has(j)?{...j,status:'archived',updatedAt:today}:j);
}
