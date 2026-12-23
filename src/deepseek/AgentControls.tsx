import React from 'react';
import {detectProvider, setAiConfig, type AiConfig} from '../lib/ai';
import {cachedModels} from './client';
import type {Access} from './tools';

export const permissions={
  chat:'仅聊天',
  read:'站内只读',
  confirm:'操作前确认',
  full:'完全权限',
};
export const hints={
  chat:'不调用站内工具。仍会使用当前对话，联网可单独关闭。',
  read:'可查询站内记录，不能修改。敏感资料需单独确认。',
  confirm:'可查询站内记录，修改数据前会请你确认。',
  full:'当前对话可直接读写、删除站内数据，不再逐次确认。',
};

type Props={
  connection:AiConfig; busy:boolean; access:Access; disabledReason:string;
  change:(value:Access)=>void; settings:()=>void; notify:(text:string)=>void;
};
export function AgentControls({connection,busy,access,disabledReason,change,settings,notify}:Props) {
  const models=React.useMemo(()=>{
    const cached=cachedModels(connection.baseUrl);
    return [...new Set([connection.model,...(cached.length?cached:detectProvider(connection.baseUrl).models)])].filter(Boolean);
  },[connection]);
  return <div className="dsx-controls">
    <label title="切换本站模型，下一次发送生效">
      <span>模型</span>
      <select aria-label="切换模型" disabled={busy} value={connection.model} onChange={e=>{
        const model=e.target.value;
        if(!model){settings();return;}
        try { setAiConfig({model});notify('本站模型已切换为 '+model); }
        catch { notify('未保存模型，请检查浏览器存储'); }
      }}>
        {models.map(m=><option key={m} value={m}>{m}</option>)}
        <option value="">切换服务商 / 获取更多模型…</option>
      </select>
    </label>
    <label data-full={!disabledReason && access==='full'} title={disabledReason||hints[access]}>
      <span>权限</span>
      <select aria-label="Agent 权限" disabled={busy||!!disabledReason} value={disabledReason?'chat':access}
        onChange={e=>change(e.target.value as Access)}>
        {Object.entries(permissions).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
    </label>
  </div>;
}
