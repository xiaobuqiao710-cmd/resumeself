import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import assert from 'node:assert/strict';
import {historyWindow,messageText,toHistory} from '../src/deepseek/store';
import {DsMarkdown} from '../src/deepseek/markdown';
const pair = [
  {id:'a',role:'user' as const,text:'问题',apiContent:'问题及附件'},
  {id:'b',role:'assistant' as const,status:'done' as const,blocks:[{type:'text',text:'答案'}]}
];
const history = toHistory(historyWindow(pair).result);
assert.equal(history[0].content,'问题及附件');
assert.deepEqual(history[1].content,pair[1].blocks);
assert.equal(messageText(pair[1]),'答案');
const long = historyWindow(Array(200).fill(pair).flat(),3000);
assert.ok(long.compact && long.result.length<400);
assert.deepEqual(long.result.slice(-2),pair);
const html=renderToStaticMarkup(<DsMarkdown text={'## 对比\n\n| A | B |\n|---|---|\n| **重点** | [链接](javascript:evil) |'}/>);
for(const tag of ['<h2','<table','<strong']) assert.ok(html.includes(tag),html);
assert.ok(!html.includes('href="javascript:'));
console.log('assistant fixtures passed');

import {investigate,cite,publicUrl,redact} from '../src/deepseek/research';
import {digest,insert,recall,pin,loadBook,memoryKey} from '../src/deepseek/memory';
import {saveAll,loadAll} from '../src/deepseek/store';
import {hasNativeSupport} from '../src/deepseek/client';
async function verify(){
 const cache=new Map();
 Object.assign(globalThis,{localStorage:{setItem:(k,v)=>cache.set(k,v),getItem:k=>cache.get(k)}});
 const saved={enabled:true,merge:false,notes:insert([],digest('a','t','秋招待遇如何','以官网为准')!)};
 cache.set(memoryKey('1'),JSON.stringify(saved));
 assert.equal(loadBook('2').notes.length,0);
 assert.equal(recall(loadBook('1'),'招聘工资','b').length,1);
 assert.equal(recall(saved,'其他话题','b').length,0);
 assert.equal(recall({...saved,enabled:false},'秋招','b').length,0);
 assert.equal(recall({...saved,notes:[pin('要点优先')]},'其他话题','b').length,1);
 assert.ok(!digest('a','t','不要记住这句话','好的'));
 assert.equal(saveAll([{id:'s',title:'a',createdAt:2,updatedAt:2,msgs:pair}],'s','1'),true);
 assert.equal(loadAll('1').sessions.length,1);assert.equal(loadAll('2').sessions.length,0);
 assert.ok(!hasNativeSupport('https://api.deepseek.com.example.org'));
 assert.ok(!redact('电话：12345678901').includes('12345678901'));
 assert.equal(publicUrl('http://127.0.0.1/a'),'');
 assert.equal(publicUrl('https://example.com/a?utm_source=web#top'),'https://example.com/a');
 const quote='申请资料应以当年公开发布的文件为准。';
 const controller=new AbortController();
 let queries=0,passes=0;
 const io={ask:async()=>++passes===3?JSON.stringify({checks:[{id:1,quote},{id:2,quote:'完全虚构的引用内容，请勿采用该句'}]}):'{}',
 search:async()=>[{url:'https://a.example.org/'+(++queries),title:'标题',snippet:'新闻'},{url:'https://x.example.org/same',title:'重复',snippet:'摘要'}],
 read:async(url:string)=>{if(url.includes('same'))throw Error();return {content:quote.repeat(9),title:'来源'}}};
 const result=await investigate('示例校招',io,controller.signal,()=>{});
 assert.equal(queries,5);assert.equal(passes,3);
 assert.equal(result.docs.length,6);
 assert.equal(result.docs.filter(d=>d.quote).length,1);
 assert.equal(result.docs.filter(d=>!d.read).length,1);
 assert.ok(cite('[1] [99]',result.docs).includes('来源待核实'));
 const empty=await investigate('空结果',{...io,search:async()=>{throw Error()}},controller.signal,()=>{});
 assert.equal(empty.docs.length,0);
 controller.abort();
 await assert.rejects(()=>investigate('停止',io,controller.signal,()=>{}));
 console.log('research and memory tests passed');
}
verify().catch(e=>{console.error(e);process.exitCode=1});

import { ToolLoop } from '../src/deepseek/toolLoop';
async function verifyToolLoop() {
  const controller = new AbortController();
  const call = (id:number, name='search_jobs', input:Record<string, unknown>={limit:id}) =>
    ({id:String(id), name, input});
  let count = 0;
  const execute = async ({id,name}:ReturnType<typeof call>) => {
    count++;
    return {id,name,ok:true,summary:'成功',content:'成功'};
  };
  const run = (loop:ToolLoop,...calls:ReturnType<typeof call>[]) =>
    loop.run(calls,controller.signal,execute,()=>{});
  const long = new ToolLoop();
  for(let i=1;i<=12;i++){
    assert.equal(long.finishReason,'');
    await run(long,call(i));
  }
  assert.ok(long.finishReason);
  const repeated = new ToolLoop();
  await run(repeated,call(1),call(2,'add_job',{company:'A',title:'B'}));
  await run(repeated,call(1));
  assert.equal(repeated.finishReason,'');
  const [duplicate] = await run(repeated,call(3,'add_job',{title:'B',company:'A'}));
  assert.ok(!duplicate.ok && repeated.finishReason);
  assert.equal(count,15);
  const large = new ToolLoop();
  const skipped = await run(large,...Array.from({length:37},(_,i)=>call(i)));
  assert.ok(large.finishReason && skipped.length===37 && skipped.every(o=>!o.ok));
  const circular = new ToolLoop();
  await run(circular,call(1));
  await run(circular,call(2));
  await run(circular,call(1));
  assert.ok(circular.finishReason);
  controller.abort();
  await assert.rejects(run(new ToolLoop(),call(4)),{name:'AbortError'});
  assert.equal(count,18);
  console.log('tool loop fixtures passed');
}
verifyToolLoop().catch(e=>{console.error(e);process.exitCode=1});

import {budgetFor,extractFacts} from '../src/deepseek/context';
import {checkpoint,confirmedCalls} from '../src/deepseek/task';
import {responsesTools,openAIStream} from '../src/deepseek/openai';
import {isOpenAI} from '../src/lib/ai';
import {clientTools} from '../src/deepseek/tools';
async function checkUpgrade() {
  const summary=historyWindow([
    {...pair[0],apiContent:'铺垫。'.repeat(700)+'必须在周三之前确认岗位。'+'说明。'.repeat(180)},pair[1],...pair
  ],2000,'确认岗位');
  assert.equal(summary.compressed,1);
  assert.match(summary.summary,/必须在周三之前确认岗位/);
  assert.ok(extractFacts('经历。'.repeat(80)+'更正为周一。',80).includes('更正为周一'));
  assert.ok(budgetFor('gpt-5-mini','比较岗位',true,false,true).history>
    budgetFor('gpt-5-mini','你好',false,false,true).history);
  assert.equal(budgetFor('gpt-4o','分析',true,false,true).output,16384);
  assert.equal(budgetFor('moonshot-v1-8k','a'.repeat(7000),false,false,false).history,0);
  assert.ok(!isOpenAI('https://api.openai.com.example.com/v1'));
  const add={type:'tool_use' as const,name:'add_job',id:'one',input:{company:'示例'}};
  const receipt={type:'tool_result',name:'add_job',summary:'已增加示例',content:'成功',tool_use_id:'one'};
  const inFlight={...pair[1],status:'streaming' as const,blocks:[add,receipt,{...add,id:'two'}]};
  saveAll([{id:'t',title:'t',createdAt:1,updatedAt:2,msgs:[pair[0],inFlight]}],'t','mock');
  const restored=loadAll('mock').sessions[0].msgs[1];
  assert.equal(restored.status,'stopped');
  const {saved,prompt}=checkpoint(restored);
  assert.ok(prompt.includes('已增加示例'));
  assert.equal(saved.length,2);
  const loop=new ToolLoop(confirmedCalls(saved));
  const [skip]=await loop.run([add],new AbortController().signal,async()=>{throw Error('重复执行')},()=>{});
  assert.equal(skip.ok,false);
  const prefs=Array.from({length:8},(_,i)=>pin('内容'+i,'个人经历'));
  const decision=pin('先投甲方','投递决策');
  assert.equal(recall({enabled:true,merge:false,notes:[decision,...prefs]},'最近投递计划','s')[0].id,decision.id);
  const tools=responsesTools([...clientTools(),{type:'deepseek_web_search',name:'deepseek_web_search'}]);
  assert.ok(tools.some((t:any)=>t.type==='web_search'));
  assert.ok(tools.some((t:any)=>t.type==='function' && t.name==='add_job' && !t.strict));
  const savedFetch=globalThis.fetch;
  try {
    const cfg={baseUrl:'https://api.openai.com/v1',model:'gpt-5-mini',apiKey:'mock'};
    const stream=openAIStream(()=>{},()=>{});
    const input={model:cfg.model,messages:[{role:'user' as const,content:'示例'}],thinking:{type:'enabled' as const}};
    globalThis.fetch=async (_url,opts)=>{
      const body=JSON.parse(String(opts!.body));
      assert.equal(body.store,false);
      assert.equal(body.reasoning.effort,'high');
      return new Response('data: {"type":"response.output_text.delta","delta":"半段"}\n\n');
    };
    await assert.rejects(async()=>{
      for await (const event of stream(cfg,input,new AbortController().signal)) void event;
    },/连接中断/);
  } finally {globalThis.fetch=savedFetch}
  console.log('context, checkpoint, memory and OpenAI fixtures passed');
}
checkUpgrade().catch(e=>{console.error(e);process.exitCode=1});

import {buildView} from '../src/deepseek/steps';
import {joinReply} from '../src/deepseek/markdown';
import {readTable} from '../src/deepseek/replyTable';
const parts = [
  {type:'text',text:'## 本周岗位\n\n| 单位 | 岗位 | 截止 | 要点 |\n|---|---|---|---|\n\n| 甲 | 风控 | 12/21 | **日期待核实**',
    citations:[{url:'https://example.org/a',title:'公告 A'},{url:'https://example.org/b',title:'公告 B'}]},
  {type:'text',text:'，以公告为准 | | 乙 | 法务 | **12/25** | 硕士 |\n',citations:[{url:'https://example.org/c',title:'公告 C'}]},
  {type:'text',text:'| 丙 | 运营 | 12/27 | https://example.org/apply',citations:[{url:'https://example.org/d',title:'公告 D'}]},
  {type:'text',text:' |\n\n请尽早核实。'}
];
const answer = buildView(parts,false);
const layout = renderToStaticMarkup(<DsMarkdown steps={answer.steps} />);
assert.equal(layout.match(/<td /g)?.length,12);
assert.equal(layout.match(/class="ds-markdown-cite"/g)?.length,4);
assert.match(layout,/href="https:\/\/example.org\/apply"/);
assert.match(layout,/硕士[^<]*<span class="dsx-cites"/);
assert.ok(!layout.includes('|') && !layout.includes('\uE000'));
assert.equal(joinReply(answer.steps,false).text,parts.map(p=>p.text).join(''));
assert.deepEqual(readTable(['A | B',':---|---:', '`x|y` | A\\|B'],0)?.rows,[['`x|y`','A|B']]);
assert.equal(readTable(['| A | B |','|--|--|','|A||','|C|D|'],0)?.rows.length,2);
assert.equal(readTable(['| X | Y |','| - | - |','| 上 | 下 |','段落'],0)?.end,2);
assert.equal(readTable(['| A | B |','| | |'],0),undefined);
console.log('cited table fixtures passed');
const streamingTable=['|公司|截止|说明|','|---|---|---|','|示例单位|12'];
assert.deepEqual(readTable(streamingTable,0,true)?.rows,[['示例单位','12','']]);
assert.equal(readTable(streamingTable,0,false)?.rows.length,0);
assert.equal(renderToStaticMarkup(<DsMarkdown text={'```md\n|A|B|\n|-|-|\n|a|b|\n```'} />).includes('<table'),false);

import {parseLead,extractLead,rankJobs,datesFor,workspace,mergeWorkspace,validDate} from '../src/lib/workspace';
import {runTool,type AgentHost} from '../src/lib/agent';
import {verifyCreation} from '../src/deepseek/tools';
import {todayISO, toISO, fromISO} from '../src/lib/util';

import {recruitingLink} from '../src/lib/recruitingLink';
function workspaceFixtures(){
  const link='https://example.org/campus/#/jobs/123?batch=27';
  assert.equal(recruitingLink(link),link);
  assert.equal(recruitingLink(link+'&access_token=example'),'');
  assert.equal(recruitingLink('http://127.0.0.1/'),'');
  assert.equal(extractLead('2028届招聘','{"deadline":"2028-03-06"}').deadline,'');
  assert.equal(extractLead('接受申请至2028年3月6日','{"deadline":"2028-03-06"}').deadline,'2028-03-06');
  const raw='单位：示例研究院\n岗位：分析师\n工作地点：广州\n申请截止时间：2028年3月5日\nhttps://example.org/roles';
  const lead={...parseLead(raw),source:'公告',saved:'2027-01-03',id:'lead1'};
  assert.equal(lead.deadline,'2028-03-05');
  assert.equal(lead.company,'示例研究院');
  assert.equal(parseLead('截止 6月19日').deadline,'');
  assert.ok(!validDate('2027-02-29'));
  assert.equal(extractLead(raw,'{"company":"虚构公司","title":"示例研究院之外","quote":"未知原文"}').company,lead.company);
  const alt={...lead,id:'lead2',deadline:'2028-03-06'};
  assert.equal(datesFor(lead,[lead,alt,{...alt,city:'深圳',deadline:'2028-03-07'}],[]).length,2);
  const data=workspace({leads:[lead,alt],facts:[{id:'f',kind:'偏好',date:todayISO(),text:'广州、分析师'}]});
  assert.deepEqual(mergeWorkspace(data,JSON.parse(JSON.stringify(data))),data);
  assert.deepEqual(workspace({facts:[null],leads:4,plans:[{}]} as any),workspace());
  const job={...lead,status:'new' as const,createdAt:'',updatedAt:'',deadline:todayISO()};
  const others=[{...job,id:'2',city:'杭州',title:'其他'},{...job,id:'3',status:'applied' as const}];
  const ranks=rankJobs([...others,job],data);
  assert.equal(ranks.length,2);
  assert.equal(ranks[0].keywords.length,2);
  const next=fromISO(todayISO());next.setDate(next.getDate()+7);
  const host={jobs:[job],events:[{type:'test',date:todayISO(),title:'同日笔试',time:'11:00'},
    {type:'interview',date:toISO(next),title:'第八天面试'}],applications:[],offers:[],contacts:[{nextFollowUp:todayISO(),name:'不要显示姓名'}]} as unknown as AgentHost;
  const agenda=runTool(host,'read_agenda',{days:7});
  const result=JSON.stringify(agenda.result);
  assert.match(result,/同日笔试/);
  assert.doesNotMatch(result,/第八天面试|不要显示姓名/);
  const receipt={name:'add_job',content:JSON.stringify({id:job.id}),summary:'已写入',ok:true,id:'call'};
  assert.match(verifyCreation(host,receipt).summary,/已复查/);
  assert.ok(verifyCreation({...host,jobs:[]},receipt).uncertain);
  console.log('workspace extraction, restore, priority, privacy and write checks passed');
}
workspaceFixtures();

import {wantsExpiredArchive,expiryPlan,applyExpiry,ARCHIVE_TOOL} from '../src/lib/expiredJobs';
import {isWrite} from '../src/deepseek/task';

function archiveTests(){
  for(const phrase of ['把目前已经明确截止的归档，不要再显示了','归档已截止岗位','请把岗位库里已经截止的岗位全部归档'])assert.ok(wantsExpiredArchive(phrase),phrase);
  for(const phrase of ['不要归档已截止岗位','如何归档已截止岗位','只归档广州已截止的岗位','归档已截止岗位吗？','归档已截止岗位，保留银行','把明天截止的归档'])assert.ok(!wantsExpiredArchive(phrase),phrase);
  const base={id:'a',company:'示例公司',title:'模拟岗位',status:'new' as const,deadline:'2026-12-20',createdAt:'',updatedAt:''};
  const today='2026-12-21';
  const jobs=[base,{...base,id:'b',status:'applied' as const},{...base,id:'c',deadline:today},
    {...base,id:'d',deadline:'2026-02-30'},{...base,id:'e',deadline:''},{...base,id:'f',status:'archived' as const},
    {...base,id:'g',title:'存疑'},{...base,id:'h',deadline:'2026-12-22'}];
  const leads=[{...parseLead('单位：示例公司\n岗位：存疑\n截止：2026-12-22'),id:'x',source:'样例',saved:today}];
  const preview=expiryPlan(jobs,leads,today);
  assert.equal(preview.disputed,1);
  assert.deepEqual(preview.rows,[base]);
  const changed=applyExpiry(jobs,leads,preview,today);
  assert.equal(changed[0].status,'archived');
  assert.deepEqual(changed.slice(1),jobs.slice(1));
  assert.equal(applyExpiry(changed,leads,preview,today),changed);
  const stale=[{...base,company:'不同单位'},...jobs.slice(1)];
  assert.equal(applyExpiry(stale,leads,preview,today),stale);
  assert.equal(applyExpiry(jobs,leads,preview,'2026-12-22'),jobs);
  assert.equal(clientTools('chat').length,0);
  assert.ok(clientTools('read').every(t=>!isWrite(t.name)));
  assert.ok(clientTools('read').some(t=>t.name==='search_jobs'));
  assert.ok(isWrite(ARCHIVE_TOOL)&&clientTools('confirm').some(t=>t.name===ARCHIVE_TOOL));
  console.log('archive and Agent access fixtures passed');
}
archiveTests();

import {needsApproval, savedAccess} from '../src/deepseek/tools';
assert.deepEqual(clientTools('full').map(t=>t.name),clientTools('confirm').map(t=>t.name));
for(const name of ['profile_read','search_contacts','delete_job','add_job',ARCHIVE_TOOL]) {
  assert.equal(needsApproval('full',name,isWrite(name)),false);
  assert.equal(needsApproval('confirm',name,isWrite(name)),true);
}
assert.notEqual(savedAccess('example'),'full');
import {destructiveIntent} from '../src/deepseek/tools';
assert.ok(!destructiveIntent('delete_job',{},'阅读附件'));
assert.ok(!destructiveIntent('delete_job',{},'不要删除岗位，仅归档'));
assert.ok(!destructiveIntent('dedupe_jobs',{},'阅读网页'));
assert.ok(destructiveIntent('delete_job',{},'请删除示例单位的测试岗'));
assert.ok(destructiveIntent('dedupe_jobs',{},'清理重复岗位'));
