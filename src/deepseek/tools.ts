/**
 * 站内工具 ↔ DeepSeek 原生接口的适配层。
 *
 * 为什么要这一层：
 *  - 站内工具原本是给 OpenAI 兼容的 `chat/completions` 写的（`{type:'function', function:{...}}`），
 *    原生 Messages 接口要的是 `{name, description, input_schema}`，且**不能带 type**（带 custom 会 422）。
 *  - 工具名到中文标签的映射原来散在 AgentPanel 里，现在统一助手也要用同一套说法，
 *    放这里两边都能引用，不会再出现「同一个工具在两种模式下叫两个名字」。
 */
import { AGENT_TOOLS, runToolAsync, type AgentHost } from '../lib/agent';
import type { DsTool } from './types';

import {ARCHIVE_TOOL} from '../lib/expiredJobs';
const READ_ONLY=new Set([
  'search_jobs','search_applications','read_agenda','upcoming_deadlines','site_stats',
  'question_banks','search_questions','search_interviews','search_offers','profile_read','materials','search_contacts',
]);
export type Access='chat'|'read'|'confirm'|'full';
export const canWrite=(access:Access)=>access==='full'||access==='confirm';
const sensitive=new Set(['read_agenda','profile_read','search_contacts','search_offers','search_interviews','materials']);
export const needsApproval=(access:Access,name:string,write:boolean)=>
  access!=='full' && ((write && name!=='navigate') || sensitive.has(name));
// Only the user's typed message can authorize destruction, never text extracted from an attachment.
export function destructiveIntent(name:string,input:Record<string,unknown>,text:string) {
  const dedupe=name==='dedupe_jobs';
  if(dedupe && input.dry_run===true) return true;
  if(!dedupe && !name.startsWith('delete_'))return true;
  if(/(?:不要|勿|别|禁止|不许|不能|无需|不用|不可|不想).{0,12}(?:删|移除|清理|去重)|\b(?:do not|don't|never)\b/i.test(text))return false;
  if(dedupe) return /去重|合并重复|清理重复|删.{0,5}重复|\bdedup(?:e|licate)\b/i.test(text);
  return /删除|删掉|移除|清空|删去|删了|\b(?:remove|delete)\b/i.test(text);
}
export const accessKey=(id:string)=>'qz.agent.access.'+id;
export function savedAccess(id:string):Access {
  try {
    const saved=localStorage.getItem(accessKey(id));
    if(saved==='chat'||saved==='read') return saved;
  } catch { /* 本机存储不可用 */ }
  return 'confirm';
}

/** 服务端工具名：由 DeepSeek 自己执行，不需要本地跑，也不该被当成客户端工具去循环 */
const SERVER_TOOLS = new Set(['deepseek_web_search', 'deepseek_read_url']);
export const isServerTool = (name: string) => SERVER_TOOLS.has(name);

/**
 * 站内工具清单（转成原生格式）。
 * 过滤掉 `web_search`：它和服务的 `deepseek_web_search` 功能重叠，留着会让模型在两套搜索里
 * 随机挑一个 —— 走服务端那套更便宜、还自带引用角标。
 */
export function clientTools(access:Access='confirm'): DsTool[] {
  if(access==='chat')return [];
  const tools:DsTool[]=AGENT_TOOLS
    .filter(t=>canWrite(access)||READ_ONLY.has(t.name))
    .filter((t) => t.name !== 'web_search')
    .map((t) => ({
      name: t.name,
      description: access==='full' && t.destructive ? t.description.replace('危险操作，需用户确认','危险操作，仅限用户明确指定的目标') : t.description,
      input_schema: t.parameters as unknown as Record<string, unknown>,
    }));
  if(canWrite(access)) tools.push({name:ARCHIVE_TOOL,
    description:'仅当用户要求归档岗位库全部已截止岗位时使用。本站按日期筛选并按当前权限批量归档。指定单位、范围、例外时不得使用。无需逐条改状态。',
    input_schema:{type:'object',properties:{},additionalProperties:false}});
  return tools;
}

/** 工具名 → 时间线上那句人话。找不到就退回工具名，不至于开天窗。 */
const LABELS: Record<string, string> = {
  [ARCHIVE_TOOL]:'归档已截止岗位',
  search_jobs: '检索岗位库',
  search_applications: '查投递记录',
  read_agenda: '读取总览日程',
  upcoming_deadlines: '看近期截止',
  site_stats: '统计站内数据',
  add_job: '新增岗位',
  update_job: '更新岗位',
  update_job_status: '改岗位状态',
  delete_job: '删除岗位',
  dedupe_jobs: '去重岗位',
  add_application: '新增投递',
  set_application_status: '改投递状态',
  delete_application: '删除投递',
  add_event: '加日程',
  navigate: '切换页面',
  question_banks: '看题库',
  search_questions: '检索题目',
  add_question: '加题目',
  add_bank: '建题库',
  add_bank_category: '建题库分类',
  update_question: '改题目',
  delete_question: '删题目',
  search_interviews: '查面试记录',
  add_interview: '加面试记录',
  search_offers: '查 offer',
  add_offer: '记 offer',
  profile_read: '读个人档案',
  profile_write: '改个人档案',
  materials: '查材料清单',
  update_material: '更新材料',
  search_contacts: '查联系人',
  add_contact: '加联系人',
};
export const toolLabel = (name: string) => LABELS[name] || name;

export interface ToolOutcome {
  id: string;
  name: string;
  ok: boolean;
  uncertain?:boolean;
  /** 回传给模型的文本：一条结果一行，别塞整个对象，会让下一轮上下文爆炸 */
  content: string;
  /** 时间线上的一句话，比 content 更短 */
  summary: string;
}

/**
 * 执行一次站内工具。
 * 工具本身已经是「读写 localStorage / 改 store」的实现，这里只负责：
 * 兜住异常（一个工具抛错不该让整轮对话挂掉）、把结果压成字符串。
 */
export async function runClientTool(
  host: AgentHost,
  call: { id: string; name: string; input: Record<string, unknown> },
): Promise<ToolOutcome> {
  try {
    const r = await runToolAsync(host, call.name, call.input || {});
    const payload = r.result === undefined ? r.summary : r.result;
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return {
      id: call.id,
      name: call.name,
      ok: r.ok,
      content: (text || (r.ok ? '已完成' : '未执行')).slice(0, 4000),
      summary: r.summary || toolLabel(call.name),
    };
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 300);
    return { id: call.id, name: call.name, ok: false, content: `工具执行失败：${msg}`, summary: '执行失败' };
  }
}

/** 创建操作返回真实 id 后复查已提交的 store。读取异常时不得自动重放写入。 */
export function verifyCreation(host:AgentHost, out:ToolOutcome):ToolOutcome {
  if (!out.ok) return out;
  const lists:Record<string,{id:string}[]>={
    add_job:host.jobs, add_application:host.applications, add_event:host.events,
    add_question:host.questions, add_offer:host.offers, add_contact:host.contacts,
    add_interview:host.interviews, add_bank:host.banks, add_bank_category:host.bankCategories
  };
  const list=lists[out.name];
  if(!Array.isArray(list))return out;
  let id='';
  try { id=JSON.parse(out.content)?.id; } catch { /* 不能确认回执 */ }
  if(id && list.some(row=>row.id===id)) return {...out,summary:out.summary+' · 已复查'};
  const summary='已请求写入，但未能在当前记录中复核。请手动核对，禁止重复新增。';
  return {...out,ok:false,uncertain:true,summary,content:summary};
}
