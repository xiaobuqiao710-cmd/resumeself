import type { AiConfig } from '../lib/ai';
import { DsError } from './client';
import { readServerSentEvents } from './sse';
import type { CreateMessageRequest, MessageStreamEvent, MessageParam } from './types';
import type { Reference } from './research';

export const canReason = (model: string) => /^(gpt-5([.-]|$)|o[134](-|$))/.test(model);

type Annotation = { type:string; url:string; title?:string; end_index:number };
type Output = {
  type:string; arguments?:string; name?:string; call_id?:string;
  content?: {type:string; text?:string; refusal?:string; annotations?:Annotation[]}[];
};
type Event = {
  type:string; delta?:string; message?:string;
  response?: {output?:Output[];error?:{message?:string};incomplete_details?:{reason?:string}};
};

function initialInput(messages: MessageParam[]) {
  return messages.map(m=>({
    role:m.role,
    content:typeof m.content==='string' ? m.content :
      m.content.flatMap(b=>b.type==='text'?[b.text]:[]).join('\n')
  })).filter(m=>m.content.trim());
}

export function responsesTools(tools:CreateMessageRequest['tools']) {
  const out:unknown[]=[];
  for(const tool of tools || []) {
    if ('input_schema' in tool) out.push({type:'function',name:tool.name,
      description:tool.description,parameters:tool.input_schema,strict:false});
    else if(tool.type==='deepseek_web_search') out.push({type:'web_search'});
  }
  return out;
}

function withSources(output:Output[],refs:Reference[]) {
  let result='';
  for(const item of output) {
    if(item.type!=='message') continue;
    for(const part of item.content || []) {
      let text=part.text || part.refusal || '';
      const annotations=[...(part.annotations || [])].sort((a,b)=>b.end_index-a.end_index);
      for(const a of annotations) {
        if(a.type!=='url_citation' || !/^https?:\/\//i.test(a.url)) continue;
        let href:string;
        try {href=new URL(a.url).href;} catch {continue;}
        const url=href.replace(/\(/g,'%28').replace(/\)/g,'%29');
        if(!refs.some(r=>r.url===url)) refs.push({title:a.title || url,url});
        const i=refs.findIndex(r=>r.url===url)+1;
        if(!text.includes(url)) text=text.slice(0,a.end_index)+' [来源 '+i+']('+url+')'+text.slice(a.end_index);
      }
      result+=text;
    }
  }
  return result;
}

// 实例只属于一次发送。无状态 Responses 需要在工具往返时原样携带推理项，
// 加密推理数据只留在本次请求链中，不写入聊天记录。
export function openAIStream(onSources:(refs:Reference[])=>void,onSearch:()=>void) {
  let input:unknown[]=[];
  const refs:Reference[]=[];
  return async function* stream(cfg:AiConfig, body:CreateMessageRequest, signal:AbortSignal):AsyncGenerator<MessageStreamEvent> {
    if (!input.length) input=initialInput(body.messages);
    else {
      const last=body.messages[body.messages.length-1];
      if(last.role!=='user'||typeof last.content==='string') throw Error('缺少工具结果');
      for(const b of last.content) if(b.type==='tool_result') input.push({
        type:'function_call_output',call_id:b.tool_use_id,output:JSON.stringify({ok:!b.is_error,result:b.content})
      });
    }
    const reasoning=canReason(body.model);
    const tools=responsesTools(body.tools);
    const res=await fetch('https://api.openai.com/v1/responses',{
      method:'POST',signal,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+cfg.apiKey},
      body:JSON.stringify({
        model:body.model,input,instructions:body.system,stream:true,store:false,max_output_tokens:body.max_tokens,
        ...(tools.length?{tools}:{}),
        ...(reasoning?{reasoning:{effort:body.thinking.type==='enabled'?'high':'low'},include:['reasoning.encrypted_content']}:{})
      })
    });
    if(!res.ok) {
      const detail=await res.json().catch(()=>null);
      const msg=detail?.error?.code==='insufficient_quota'?'OpenAI API 额度不足，请检查 API 账单。':detail?.error?.message;
      throw Error(res.status===401?'OpenAI API Key 无效，请检查 AI 设置。':String(msg || 'OpenAI HTTP '+res.status).replace(/sk-\S+/g,'***').slice(0,320));
    }
    if(!res.body) throw Error('OpenAI 未返回事件流');
    let index=0;
    const block={type:'text' as const,text:''};
    for await(const frame of readServerSentEvents(res.body,signal)) {
      if(frame.data==='[DONE]') break;
      const ev:Event=JSON.parse(frame.data);
      if(ev.type==='response.web_search_call.in_progress') onSearch();
      if(ev.type==='response.output_text.delta' || ev.type==='response.refusal.delta') {
        if(!index) yield {type:'content_block_start',index:index++,content_block:block};
        yield {type:'content_block_delta',index:0,delta:{type:'text_delta',text:ev.delta || ''}};
      }
      if(ev.type==='error'||ev.type==='response.failed') throw Error(ev.response?.error?.message || ev.message || 'OpenAI 生成失败');
      if(ev.type==='response.incomplete') {
        if(ev.response?.incomplete_details?.reason!=='max_output_tokens') throw Error('OpenAI 未完成本轮回复');
        yield {type:'message_delta',delta:{stop_reason:'max_tokens'}};
        return;
      }
      if(ev.type!=='response.completed') continue;
      const output=ev.response?.output || [];
      input.push(...output);
      const final=withSources(output,refs);
      if(final) {
        block.text=final;
        if(!index) yield {type:'content_block_start',index:index++,content_block:block};
      }
      if(refs.length) onSources([...refs]);
      const calls=output.filter(o=>o.type==='function_call');
      for(const call of calls) {
        if(!call.name || !call.call_id) throw Error('缺少 OpenAI 工具标识');
        yield {type:'content_block_start',index:index++,content_block:{
          type:'tool_use',id:call.call_id,name:call.name,input:JSON.parse(call.arguments || '{}')
        }};
      }
      if(!index) throw Error('OpenAI 未返回正文或可执行操作');
      yield {type:'message_delta',delta:{stop_reason:calls.length?'tool_use':'end_turn'}};
      return;
    }
    throw new DsError('interrupted','OpenAI 连接中断，可从已保存进度继续。');
  };
}
