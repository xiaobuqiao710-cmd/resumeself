import React, {useState} from 'react';
import { Modal, Button } from './Kit';
import { Icon } from './Icon';
import { NAV_GROUPS } from '../layout/nav';
import type { ViewId } from '../../types';
import type { AskAgent } from '../../lib/workspace';

export const GUIDE_SEEN_KEY='qz.guideSeen';
export function guideSeen() {
  try { return localStorage.getItem(GUIDE_SEEN_KEY)==='1'; } catch { return true; }
}
export function markGuideSeen() {
  try { localStorage.setItem(GUIDE_SEEN_KEY,'1'); } catch { /* 隐私模式 */ }
}

const tabs=['快速开始','使用 Agent','功能地图','设置与隐私'] as const;
const steps:[ViewId,string,string][]=[
  ['workspace','收下一条招聘信息','在「行动中心 → 信息收件箱」粘贴公告或邮件。核对公司、岗位、截止日和原文，点「我已核对原文」后加入岗位库。'],
  ['database','准备可复用的网申资料','把教育和实习经历存进资料库。在企业官网填表时逐项复制，用简历版本区分不同方向。'],
  ['applications','记录一次真实投递','在招聘官网提交后，再到「投递记录」登记状态、所用简历和跟进日期。站内登记不会向企业提交申请。'],
  ['dashboard','每天先看「接下来」','切换「今天」或「未来 7 天」查看截止、笔面试、签约及跟进。点事项打开原记录，也可以让 AI 帮你排本周。'],
];
const prompts=[
  ['排本周','读取总览未来 7 天的安排，帮我找出时间冲突、近期截止和今天优先做的三件事。只查询，不修改记录。'],
  ['核实招聘公告','核对下面这条招聘信息的官方原文、适用届次、申请入口和截止时间。列出来源及冲突，没有原文请标明。\n招聘信息：'],
  ['准备面试','根据以下岗位要求设计 5 个面试问题，每次问一题，等我回答后再追问。最后整理复盘建议。\n岗位要求：'],
  ['比较 Offer','先查询我的 Offer，按薪酬结构、签约期限、工作内容和待核实条件比较。不要假定城市偏好。'],
];
const settings=[
  ['ai','AI 助手','选择服务商，填入自己的 API Key。普通记录、筛选和本地提取无需配置。'],
  ['data','数据与备份','批量导入岗位或文件，导出 JSON 备份或 ICS 日历。覆盖导入前先备份。'],
  ['look','外观与提醒','选择提醒类型与提前天数。更换皮肤请点顶栏调色盘。'],
  ['bridge','邮件桥','连接邮箱时才需要在电脑配置。只想整理个别通知，可直接粘贴到收件箱。'],
] as const;
const faq=[
  ['哪些内容会同步？','岗位、投递、行动中心的摘录、知识库和计划随账号数据同步。请检查云端状态。助手对话和记忆按账号保存在当前浏览器，清除网站数据会丢失。演示模式刷新即还原。'],
  ['AI 能看到什么？','使用助手时，问题、对话上下文、站内统计、近期岗位摘要和相关工具结果会发送给所选服务商。除完全权限外，读取个人档案等敏感操作需确认。请先去掉证件号、登录链接及第三方隐私。'],
  ['如何保管 Key？','OpenAI Key 仅保留到刷新页面。DeepSeek 等接口的 Key 保存在本机浏览器，不随账号同步。公用设备请勿保存密钥。切换接口须重新填写。'],
  ['换设备后如何继续？','登录同一账号并检查同步状态。可在行动中心查看保存的任务步骤。原对话的断点、附件和 API Key 不随设备迁移。'],
  ['如何接收提醒？','浏览器通知受设备权限和运行状态影响。重要日程请导出 ICS 并导入系统日历。导出文件是当时的快照，修改日程后需再次核对。'],
  ['忘记密码怎么办？','在登录页点「忘记密码」，按提示联系站长核验。使用临时密码登录后，在「设置 → 云端与同步」修改密码。'],
];

export function Guide({open,onClose,onNavigate,onOpenSettings,ask}:{
  open:boolean; onClose:()=>void; onNavigate:(v:ViewId)=>void;
  onOpenSettings:(tab:typeof settings[number][0])=>void; ask:AskAgent;
}) {
  const [tab,setTab]=useState<typeof tabs[number]>(tabs[0]);
  const go=(v:ViewId)=>{onClose();onNavigate(v);};
  return <Modal open={open} onClose={onClose} wide icon="sparkles" title="求职工作台使用指南"
    footer={<><Button onClick={()=>{onClose();onOpenSettings('ai');}}>配置 AI</Button>
      <Button variant="primary" onClick={()=>go('workspace')}>打开行动中心</Button></>}>
    <div className="guide">
      <div className="guide-switch" role="group" aria-label="指南章节">
        {tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}
      </div>
      {tab===tabs[0] && <>
        <div className="guide-intro">
          <strong>一处看进度，一步步推进求职</strong>
          <p>工作台把岗位、投递和日程放在一起。你可以自己管理，也可以让 Agent 查证公告、准备材料、安排下一步。默认在写入前请你确认。</p>
        </div>
        <ol className="guide__steps">{steps.map(([view,title,desc],i)=><li key={view}>
          <span className="guide__ico">0{i+1}</span>
          <span className="guide__stepbody"><button className="guide__stepTitle" onClick={()=>go(view)}>{title} ↗</button><span className="tx-2">{desc}</span></span>
        </li>)}</ol>
        <p className="guide__foot">用顶栏搜索或 ⌘K / Ctrl K 直达记录。点顶栏 ⓘ 可重新打开本指南。</p>
      </>}
      {tab===tabs[1] && <>
        <h3 className="guide__h">选个任务试试</h3>
        <p>点下面的任务会打开助手并填入草稿。补充信息后由你发送。已有草稿会保留。</p>
        <div className="guide__grid">{prompts.map(([title,prompt])=><button className="guide-prompt" key={title} onClick={()=>{onClose();ask(prompt);}}>
          <strong>{title} ↗</strong><span>{prompt.split('\n')[0]}</span></button>)}</div>
        <h3 className="guide__h">选哪种模式</h3>
        <div className="guide__faq">
          <div><b>模型和权限</b>　输入框上方可以切换本站模型。仅聊天不调用站内工具，站内只读可查询记录，操作前确认允许你逐次授权修改。切换权限不会清空已有对话，想隔离之前的内容请新建对话。</div>
          <div><b>完全权限</b>　开启后，助手可以直接读取敏感资料、修改和删除站内记录，不再逐次询问。工具结果可能发给模型服务商。只在处理可信内容时开启。新建或切换对话、切换模型、关闭助手或刷新后自动退出。文件请用输入框旁的回形针上传。</div>
          <div><b>归档过期岗位</b>　选「操作前确认」，发送「归档已截止岗位」。本地按日期筛选，核对名单后确认。不会删除岗位，已投递、今天截止和日期有分歧的记录会保留。</div>
          <div><b>普通对话</b>　DeepSeek 和 OpenAI 官方接口支持站内工具及联网查询，具体取决于模型权限。无需另配博查。其他兼容接口主要支持文字对话。</div>
          <div><b>深度研究</b>　DeepSeek 可分两轮核对公开来源。这个模式不操作站内记录，研究完成后切回普通对话再录入。图片、文档识别和语音也使用 DeepSeek。</div>
          <div><b>长期记忆</b>　在助手顶部点「记忆」查看、修改或删除。允许 OpenAI 使用记忆需单独开启。行动中心的知识库可挑选内容带入草稿。</div>
          <div><b>上下文用量</b>　点「上下文」查看下一轮预计保留的问答和自动节选的轮数。百分比按历史字符额度估算，实际 token 用量以服务商记录为准。</div>
          <div><b>中断与重试</b>　先核对操作回执，再点最近一条回答下方的「从断点继续」。含附件时需重新添加。任务清单可逐步交给助手，核对后手动确认完成。</div>
          <div><b>费用与权限</b>　AI 调用和联网可能产生费用，OpenAI API 与 ChatGPT 订阅分开计费。助手不能代登录、代投或关页后持续执行。</div>
        </div>
      </>}
      {tab===tabs[2] && <>
        <p>点功能名称进入对应页面。投递记录按类别进入，具体岗位可从搜索直达。</p>
        <div className="guide__grid">{NAV_GROUPS.map(g=><section className="guide__card" key={g.id}>
          <button className="guide__cardhead" onClick={()=>go(g.tabs[0].id)}><span className="guide__ico"><Icon name={g.icon} size={16}/></span><b>{g.label}</b><Icon name="chevronR" size={13}/></button>
          <ul className="guide__tabs">{g.tabs.map(t=><li key={t.id}><button className="guide__tab" onClick={()=>go(t.id)}>{t.label}</button><span className="tx-3"> · {t.desc}</span></li>)}</ul>
        </section>)}</div>
      </>}
      {tab===tabs[3] && <>
        <div className="guide__grid">{settings.map(([id,title,text])=><button className="guide-prompt" key={id} onClick={()=>{onClose();onOpenSettings(id);}}>
          <strong>{title} ↗</strong><span>{text}</span></button>)}</div>
        <h3 className="guide__h">常见问题</h3>
        <div className="guide__faq">{faq.map(([q,a])=><details className="guide__qa" key={q}>
          <summary>{q}</summary><div className="tx-2">{a}</div></details>)}</div>
      </>}
    </div>
  </Modal>;
}
