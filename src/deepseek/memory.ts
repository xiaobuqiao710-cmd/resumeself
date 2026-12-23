import { redact } from './research';
import { uid, messageText, type DsSession } from './store';

export const TOPICS = ['求职偏好','个人经历','投递决策','回答习惯'] as const;
export type Topic = typeof TOPICS[number];
export type Note = {topic?:Topic;id:string; session:string; time:number; text:string; kind:'固定'|'摘要'|'归纳'};
export type Notebook = {enabled:boolean; merge:boolean; openAI?:boolean; notes:Note[]};
export const memoryKey=(id:string)=>'qz.ds.memory.v1.'+id;
export function loadBook(id:string):Notebook {
  try {
    const b=JSON.parse(localStorage.getItem(memoryKey(id)) || 'null');
    if(b && Array.isArray(b.notes)) return {enabled:!!b.enabled,merge:!!b.merge,openAI:!!b.openAI,
      notes:b.notes.filter((n:Note)=>n && typeof n.text==='string' && typeof n.id==='string')};
  }catch{}
  return {enabled:true,merge:false,notes:[]};
}

const aliases=[['报酬','待遇','薪资','收入','年薪','工资'],['求职','招聘','校招','秋招'],['工作地点','城市','地区'],['面试','面谈','面经'],['简历','履历','经历'],['应聘','投递','网申']];
function terms(s:string) {
  const words=new Set<string>();
  for(const word of s.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]+/g)||[]){
    if(/^[a-z0-9]/.test(word)){if(word.length>1)words.add(word);continue;}
    for(let i=1;i<word.length;i++) words.add(word.slice(i-1,i+1));
  }
  aliases.forEach(group=>{if(group.some(w=>s.includes(w))) words.add(group[0]);});
  for(const stop of '我想 我的 我们 请问 怎么 什么 这个 如何 一个 一下 帮我 可以 之前 根据 分析 需要 还有 问题 结论 回答'.split(' ')) words.delete(stop);
  return words;
}

export function recall(book:Notebook,query:string,session:string,present=new Set<string>()) {
  if(!book.enabled)return [];
  const q=terms(query);
  const docs=book.notes.filter(n=>!present.has(n.id)).map(n=>({n,t:terms(n.text)}));
  const weights=new Map<string,number>();
  for(const w of q) weights.set(w,1+Math.log((docs.length+1)/(1+docs.filter(d=>d.t.has(w)).length)));
  const previous=/上次|以前|之前|接着|继续|还记得/.test(query);
  return docs.map(({n,t})=>{
    let score=0;
    for(const [word,value] of weights) if(t.has(word)) score+=value;
    score/=Math.sqrt(1+t.size/100);
    if(n.kind==='固定') score+=5;
    if(n.topic==='回答习惯') score+=8;
    if(n.topic==='求职偏好' && /岗位|职位|工作|选择|比较|对比|投递|推荐|薪资|城市/.test(query)) score+=6;
    if(n.topic==='个人经历' && /面试|经历|介绍|简历|履历|匹配/.test(query)) score+=6;
    if(n.topic==='投递决策' && /投递|网申|进度|选择|决策|offer/i.test(query)) score+=6;
    if(previous && n.session===session)score+=1;
    if(previous && !score && n.kind!=='固定')score=0.2;
    return {n,score:score*(0.65+0.35*Math.exp(-Math.max(0,Date.now()-n.time)/2592000000))};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score || b.n.time-a.n.time)
    .slice(0,6).map(x=>x.n);
}

function extract(text:string,len:number) {
  const sentences=redact(text).replace(/[*#`>|]/g,'').split(/[\n。！？]+/).map(x=>x.trim()).filter(Boolean);
  const key=sentences.map((s,i)=>({s,i,score:Number(i===0)*3+Number(/决定|确认|偏好|希望|不要|建议|结论|待办|下一步|截止|优先|必须|计划|目标|未核实/.test(s))*2+1/(i+1)}));
  return key.sort((a,b)=>b.score-a.score).slice(0,4).sort((a,b)=>a.i-b.i).map(x=>x.s.slice(0,Math.max(100,len/2))).join('。').slice(0,len);
}
export function digest(session:string,id:string,question:string,answer:string,time=Date.now()):Note|undefined {
  if(!question.trim() || !answer.trim() || /不[要用]?记住|不要保存|不存入记忆|别记|临时对话|简历备注：|私钥|密码|身份证|验证码|api.?key|sk-\w{10}/i.test(question)) return;
  const q=extract(question,260);
  if(!q)return;
  return {session,id,time,kind:'摘要',text:'用户提问或说明：'+q+'\n当时回答（未必准确）：'+extract(answer,360)};
}
export function insert(notes:Note[],item:Note){
  const next=[item,...notes.filter(n=>n.id!==item.id && !(n.text===item.text && n.session===item.session && n.kind===item.kind))];
  return [...next.filter(n=>n.kind==='固定'),...next.filter(n=>n.kind!=='固定').slice(0,240)];
}

export function backfill(book:Notebook,sessions:DsSession[]){
  let notes=book.notes;
  for(const s of [...sessions].sort((a,b)=>a.updatedAt-b.updatedAt)){
    s.msgs.forEach((m,i)=>{
      const q=s.msgs[i-1];
      if((!book.openAI && m.provider==='openai') || m.role!=='assistant'||m.status!=='done'||q?.role!=='user'||q.files?.length||notes.some(n=>n.id===m.id))return;
      const note=digest(s.id,m.id,q.text||'',messageText(m),s.updatedAt);
      if(note)notes=insert(notes,note);
    });
  }
  return {...book,notes};
}
export function pin(text:string,topic?:Topic):Note {
  return {topic,session:'',id:uid(),time:Date.now(),kind:'固定',text:text.trim().slice(0,600)};
}
