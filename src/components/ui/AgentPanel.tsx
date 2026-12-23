import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store/store';
import { DsChat } from '../../deepseek/Chat';
import type { AgentHost } from '../../lib/agent';
import type { ViewId } from '../../types';

/**
 * 统一助手的外壳：只负责「把它放进哪种容器」和「容器怎么拖」，不含任何对话逻辑。
 *
 * 以前这个文件里有两套 UI —— 「对话」（DeepSeek 同款窗口）和「站内操作」（纯前端 agent），
 * 各有各的历史、各有各的输入框，用户得先判断该点哪个；而且切到对话模式时，
 * 右栏的拖拽条还跟着一起消失了（docked 分支直接 return 了裸容器）。
 *
 * 现在站内工具已经接进同一条链路（见 deepseek/tools.ts + Chat.tsx 的 ToolLoop 循环），
 * 一个助手就能既查岗位库又联网，所以两种模式合并成一种，这里退化成纯布局：
 *   ① docked   右侧常驻列，左边缘拖宽（双击复位）
 *   ② fullPage ?agent=1 的整页形态
 *   ③ floating 窄屏右下角浮窗，右下角拖大小
 */
export function AgentPanel({ request,onConsumed,fullPage = false, docked = false, floating = false, width, onResize, onClose = () => {} }: {
  request?:{text:string};
  onConsumed?:()=>void;
  fullPage?: boolean;
  docked?: boolean;
  floating?: boolean;
  /** 右侧常驻列宽度（受控）；不传则用 CSS 默认值 */
  width?: number;
  /** 拖拽调整宽度后回调（只在 docked 下生效） */
  onResize?: (w: number) => void;
  onOpen?: () => void;
  onClose?: () => void;
} = {}) {
  const store = useStore();

  /* 站内数据 + 写操作入口：统一助手靠这份 host 直接读写网站，不经过中转 */
  const host: AgentHost = {
    /* allEvents：让 AI 也看到从投递进度线派生的笔试/面试日程 */
    jobs: store.jobs, applications: store.applications, events: store.allEvents,
    profile: store.profile, questions: store.questions, banks: store.banks,
    bankCategories: store.bankCategories, interviews: store.interviews, offers: store.offers,
    materials: store.materials, contacts: store.contacts,
    addJob: store.addJob, updateJob: store.updateJob, removeJob: store.removeJob,
    addApp: store.addApp, setStatus: store.setStatus, removeApp: store.removeApp,
    addEvent: store.addEvent, setView: store.setView as (v: ViewId) => void,
    addQuestion: store.addQuestion, updateQuestion: store.updateQuestion, removeQuestion: store.removeQuestion,
    addBank: store.addBank, addCategory: store.addCategory,
    addInterview: store.addInterview, addOffer: store.addOffer,
    setSingle: store.setSingle, updateMulti: store.updateMulti, addMulti: store.addMulti,
    updateMaterial: store.updateMaterial, addContact: store.addContact,
  };

  /* ---- 拖拽调宽（右侧常驻列）---- */
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const onDragStart = (e: React.PointerEvent) => {
    if (!docked || !onResize) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startW: (e.currentTarget.parentElement?.clientWidth || width || 452) };
    e.preventDefault();
  };
  const onDragMove = (e: React.PointerEvent) => {
    if (!dragRef.current || !onResize) return;
    const delta = dragRef.current.startX - e.clientX;
    const max = Math.max(360, Math.min(760, window.innerWidth - 640));
    onResize(Math.round(Math.min(max, Math.max(320, dragRef.current.startW + delta))));
  };
  const onDragEnd = (e: React.PointerEvent) => {
    dragRef.current = null;
    try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  /* 浮窗尺寸（本地态，双击复位） */
  const [float, setFloat] = useState({ w: 452, h: 0 });
  const fDrag = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const onFloatDown = (e: React.PointerEvent) => {
    const el = (e.currentTarget as HTMLElement).parentElement;
    if (!el) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    fDrag.current = { x: e.clientX, y: e.clientY, w: el.offsetWidth, h: el.offsetHeight };
    e.preventDefault();
  };
  const onFloatMove = (e: React.PointerEvent) => {
    const d = fDrag.current;
    if (!d) return;
    const w = Math.min(Math.max(320, d.w - (e.clientX - d.x)), window.innerWidth - 24);
    const h = Math.min(Math.max(320, d.h - (e.clientY - d.y)), window.innerHeight - 24);
    setFloat({ w: Math.round(w), h: Math.round(h) });
  };
  const onFloatUp = (e: React.PointerEvent) => {
    fDrag.current = null;
    try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  if (typeof document === 'undefined') return null;

  const chat = (
    <div className={fullPage ? 'dsx-host dsx-host--full' : 'dsx-host'}>
      <DsChat request={request} onConsumed={onConsumed} key={store.userId} host={host} onClose={onClose} fullPage={fullPage} />
    </div>
  );

  /* ① 右侧常驻列：左边缘拖拽改宽（双击复位到 452） */
  if (docked) return (
    <aside className="agent-col">
      <div className="agent-resizer" title="拖动调整宽度（双击复位）"
        onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd}
        onDoubleClick={() => onResize?.(452)}>
        <span className="agent-resizer__grip" />
      </div>
      {chat}
    </aside>
  );

  // ② 全窗口（?agent=1）
  if (fullPage) {
    return createPortal(
      <div className="glass glass--strong rise"
        style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'flex', flexDirection: 'column' }}>
        {chat}
      </div>, document.body);
  }

  // ③ 窄屏浮窗：右下角拖大小，双击复位
  if (floating) {
    return createPortal(
      <div className="glass glass--strong"
        style={{
          position: 'fixed', right: 20, bottom: 20, zIndex: 60,
          width: float.w, height: float.h || 'min(72vh, 620px)',
          maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 32px)',
          display: 'flex', flexDirection: 'column', borderRadius: 18, overflow: 'hidden',
        }}>
        <div className="agent-resizer agent-resizer--corner" title="拖动调整大小（双击复位）"
          onPointerDown={onFloatDown} onPointerMove={onFloatMove} onPointerUp={onFloatUp}
          onDoubleClick={() => setFloat({ w: 452, h: 0 })} />
        {chat}
      </div>, document.body);
  }

  return null;
}
