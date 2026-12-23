import { MailReview } from './MailReview';
import {useTarget, type TargetProps} from '../layout/record';
import React, { useMemo, useState } from 'react';
import { useStore } from '../../store/store';
import type { Application, AppStatus } from '../../types';
import { Icon } from '../ui/Icon';
import { Button, Badge, Modal, Empty, Segmented } from '../ui/Kit';
import { cn, uid, todayISO, deadlineLabel, fmtDate, STATUS_META, STATUS_ORDER, initials, daysUntil } from '../../lib/util';
import { pingBridge, fetchList } from '../../lib/mail';
import { getAiConfig, hasAiKey, aiSyncStatus, keywordFallback } from '../../lib/ai';
import { stageId, isScheduledStage, nextStageOf } from '../../lib/appTimeline';
import type { AiAppUpdate } from '../../lib/ai';

const emptyForm = (): Partial<Application> => ({
  company: '', position: '', status: 'todo', channel: '官网', location: '', deadline: '', link: '', notes: '', contact: '',
});

/* 排序模型：第二级类别页内按截止日期 / 公司名排序 */
type SortKey = 'company' | 'position' | 'status' | 'deadline' | 'location' | 'channel';
type SortDir = 'asc' | 'desc';

/** 进度线节点日期的人话标签：今天 / 明天 / 还有 N 天 / 已过 N 天（裸日期读不出紧迫感） */
function relDay(d: number | null): string {
  if (d === null) return '未填日期';
  if (d === 0) return '今天';
  if (d === 1) return '明天';
  if (d > 1) return `还有 ${d} 天`;
  return `已过 ${-d} 天`;
}


function AppForm({ data, onChange }: { data: Partial<Application>; onChange: (p: Partial<Application>) => void }) {
  const set = (k: keyof Application, v: string) => onChange({ ...data, [k]: v });
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))' }}>
      <div className="field"><label className="field__label">公司 / 单位 <span className="field__req">*</span></label>
        <input className="input" value={data.company || ''} placeholder="如 中金公司" onChange={(e) => set('company', e.target.value)} /></div>
      <div className="field"><label className="field__label">岗位 <span className="field__req">*</span></label>
        <input className="input" value={data.position || ''} placeholder="如 法务合规岗" onChange={(e) => set('position', e.target.value)} /></div>
      <div className="field"><label className="field__label">当前状态</label>
        <select className="select" value={data.status || 'todo'} onChange={(e) => set('status', e.target.value)}>
          {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
        </select></div>
      <div className="field"><label className="field__label">投递渠道</label>
        <input className="input" value={data.channel || ''} placeholder="官网/内推/BOSS/猎聘…" onChange={(e) => set('channel', e.target.value)} /></div>
      <div className="field"><label className="field__label">工作地点</label>
        <input className="input" value={data.location || ''} placeholder="如 北京" onChange={(e) => set('location', e.target.value)} /></div>
      <div className="field"><label className="field__label">截止日期</label>
        <input className="input" type="date" value={data.deadline || ''} onChange={(e) => set('deadline', e.target.value)} /></div>
      <div className="field"><label className="field__label">投递链接</label>
        <input className="input" value={data.link || ''} placeholder="https://…" onChange={(e) => set('link', e.target.value)} /></div>
      <div className="field"><label className="field__label">联系人 / 内推人</label>
        <input className="input" value={data.contact || ''} placeholder="HR 或内推人" onChange={(e) => set('contact', e.target.value)} /></div>
      <details style={{ gridColumn: '1 / -1' }}>
        <summary>投递版本、回执和下次跟进{data.resumeSent || data.receipt || data.followUpAt ? ' · 已记录' : '（选填）'}</summary>
        <div className="col gap-8" style={{marginTop:12}}>
          <label className="field">投递版本<input className="input" placeholder="简历版本或文件名" value={data.resumeSent || ''} onChange={e=>set('resumeSent',e.target.value)}/></label>
          <label className="field">回执或通知依据<input className="input" placeholder="请勿填写验证码或密码" maxLength={240} value={data.receipt || ''} onChange={e=>set('receipt',e.target.value)}/></label>
          <label className="field">下次跟进日<input className="input" type="date" value={data.followUpAt || ''} onChange={e=>set('followUpAt',e.target.value)}/></label>
        </div>
      </details>
      <div className="field" style={{ gridColumn: '1 / -1' }}><label className="field__label">备注</label>
        <textarea className="textarea" value={data.notes || ''} placeholder="岗位匹配点、需准备材料、注意事项…" onChange={(e) => set('notes', e.target.value)} /></div>
    </div>
  );
}

function StatusPills({ value, onPick }: { value: AppStatus; onPick: (s: AppStatus) => void }) {
  return (
    <div className="row gap-6 wrap">
      {STATUS_ORDER.map((s) => (
        <button key={s} className={cn('badge', value === s ? STATUS_META[s].cls : 'badge--muted')}
          style={{ cursor: 'pointer', padding: '5px 11px', borderColor: value === s ? 'currentColor' : undefined }}
          onClick={() => onPick(s)}>
          {STATUS_META[s].label}
        </button>
      ))}
    </div>
  );
}

function Card({ app, onOpen, onStatus }: { app: Application; onOpen: () => void; onStatus: (s: AppStatus) => void }) {
  const dl = deadlineLabel(app.deadline);
  const [menu, setMenu] = useState(false);
  return (
    <div className="kcard" onClick={onOpen}>
      <div className="row gap-10" style={{ marginBottom: 8 }}>
        <span className="tile" style={{ width: 32, height: 32, borderRadius: 10, fontSize: 12 }}>{initials(app.company)}</span>
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="kcard__co truncate" style={{ display: 'block' }}>{app.company}</span>
          <span className="kcard__pos truncate" style={{ display: 'block' }}>{app.position}</span>
        </span>
      </div>
      <div className="row gap-6 wrap">
        {['todo','filling'].includes(app.status) && app.deadline && <Badge tone={dl.cls}>{dl.text}</Badge>}
        {app.location && <Badge tone="badge--muted">{app.location}</Badge>}
        {app.channel && <Badge tone="badge--muted">{app.channel}</Badge>}
      </div>
      <div className="row gap-6" style={{ marginTop: 10, position: 'relative' }} onClick={(e) => e.stopPropagation()}>
        <button className={cn('badge', STATUS_META[app.status].cls)} title="点击选择切换状态（手动）"
          style={{ cursor: 'pointer', padding: '5px 11px' }}
          onClick={() => setMenu((m) => !m)}>
          {STATUS_META[app.status].label} <Icon name="chevron" size={12} />
        </button>
        <span className="tx-4" style={{ fontSize: 11 }}>手动切换状态</span>
        {menu && (
          <span className="glass glass--strong fade" style={{ position: 'absolute', left: 0, top: 30, zIndex: 40, padding: 6, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 128 }}>
            {STATUS_ORDER.map((s) => (
              <button key={s} className={cn('btn btn--sm btn--ghost', STATUS_META[s].cls)}
                style={{ justifyContent: 'flex-start' }}
                onClick={() => { setMenu(false); onStatus(s); }}>
                {app.status === s && <Icon name="check" size={12} />} {STATUS_META[s].label}
              </button>
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

export default function Applications({target}:TargetProps) {
  const { applications, addApp, updateApp, setStatus, removeApp, userId, toast } = useStore();
  /* 两级结构：viewing === null 时是「类别入口页」，否则是该类别自己的投递库页 */
  const [viewing, setViewing] = useState<AppStatus | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('deadline');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Application | null>(null);
  useTarget(target,applications,setEditing);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<Partial<Application>>(emptyForm());
  const [syncing, setSyncing] = useState(false);

  React.useEffect(()=>{
    if(target && 'create' in target){setForm(emptyForm()); setCreating(true);}
    if(target && 'status' in target){setQ(''); setViewing(target.status);}
  },[target]);

  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    const arr = k ? applications.filter((a) =>
      `${a.company}${a.position}${a.location || ''}${a.notes || ''}${a.channel || ''}`.toLowerCase().includes(k))
      : applications;
    return [...arr].sort((a, b) => (daysUntil(a.deadline) ?? 9999) - (daysUntil(b.deadline) ?? 9999));
  }, [applications, q]);

  const openCreate = () => { setForm(emptyForm()); setCreating(true); };
  const changeStatus = (a: Application, s: AppStatus) => {
    if (a.status === s) return;
    setStatus(a.id, s);
    toast(`「${a.company}」状态更新为「${STATUS_META[s].label}」`);
  };
  const saveCreate = () => {
    if (!form.company?.trim() || !form.position?.trim()) { toast('请填写公司与岗位', 'err'); return; }
    addApp(form);
    setCreating(false); toast(`已添加「${form.company}」`);
  };

  const [review, setReview] = useState<AiAppUpdate[]>([]);
  const [chooseMode, setChooseMode] = useState(false);
  const syncFromMail = () => setChooseMode(true);
  const readInbox = async (useAi: boolean) => {
    setChooseMode(false);
    if (syncing) return;
    if (userId === 'demo') {
      setReview([{company:'某省属国企',position:'综合管理岗',status:'interview',
        mailSubject:'模拟邮件 · 面试邀请',note:'演示数据，未连接邮箱。请核对岗位及面试日期。'}]);
      return;
    }
    setSyncing(true);
    try {
      const online = await pingBridge();
      if (!online) { toast('本地邮件桥未连接，无法读取收件箱', 'err'); return; }
      const mails = await fetchList('inbox', 40);
      if (!mails.length) { toast('收件箱暂无邮件', 'info'); return; }
      const updates: AiAppUpdate[] = useAi
        ? await aiSyncStatus(mails, applications, getAiConfig())
        : keywordFallback(mails);
      if (!updates.length) {
        toast(useAi ? 'AI 未识别到投递状态变化' : '未识别到招聘类邮件（可在设置填入 API Key 提升识别）', 'info');
        return;
      }
      setReview(updates);
    } catch (e) {
      toast('同步失败：' + (e as Error).message, 'err');
    } finally {
      setSyncing(false);
    }
  };

  const grouped = useMemo(() => {
    const g: Record<string, Application[]> = {};
    STATUS_ORDER.forEach((s) => (g[s] = []));
    list.forEach((a) => { (g[a.status] ||= []).push(a); });
    return g;
  }, [list]);

  /* 排序只作用于渲染副本，list 本身（useMemo）不被改动 */
  const sorted = useMemo(() => {
    const arr = [...list];
    arr.sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      const r = typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), 'zh');
      return sortDir === 'asc' ? r : -r;
    });
    return arr;
  }, [list, sortKey, sortDir]);

  const onSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(k); setSortDir('asc'); }
  };

  /* 搜索非空时自动跨类别收敛到结果集（否则"搜了却还停在空分类里"会让人困惑） */
  const searching = q.trim().length > 0;
  /* 当前正在查看的类别（第二级页面）的记录，已带排序 */
  const catList = useMemo(() => {
    if (!viewing) return [];
    const arr = sorted.filter((a) => a.status === viewing);
    /* 「未通过」这类已收尾的类别按截止倒序看更顺：先看最近的；进行中的仍按原顺序 */
    if (viewing === 'reject' || viewing === 'offer') arr.reverse();
    return arr;
  }, [sorted, viewing]);

  return (
    <div className="rise">
      <div className="section-head">
        <div>
          <div className="section-head__t">{viewing ? `${STATUS_META[viewing].label} · 投递库` : '网申记录追踪'}</div>
          <div className="section-head__d">
            {viewing
              ? `${catList.length} 条 · 按截止日期排序${catList.length ? ` · 最近 ${deadlineLabel(catList[0].deadline).text}` : ''}`
              : `共 ${applications.length} 条投递 · 进行中 ${applications.filter(a => !['offer','reject'].includes(a.status)).length}`}
          </div>
        </div>
        <div className="row gap-8 wrap">
          <div className="search"><Icon name="search" size={16} />
            <input className="input input--sm" style={{ width: 180 }} placeholder="搜索公司/岗位…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {!viewing && <Button icon="sparkles" onClick={syncFromMail} disabled={syncing}>{syncing ? '同步中…' : 'AI 同步邮件'}</Button>}
          <Button variant="primary" icon="plus" onClick={openCreate}>新增投递</Button>
        </div>
      </div>

      {/* 搜索时自动跨库收敛到结果集，避免“搜索了却还停在空分类里” */}
      {searching ? (
        <div className="glass card stagger" style={{ padding: 8 }}>
          <div className="catc_back row-between" style={{ padding: '4px 8px 10px' }}>
            <span className="tx-3" style={{ fontSize: 12.5 }}>搜索「{q.trim()}」命中 {list.length} 条（跨全部类别）</span>
            <Button size="sm" icon="x" onClick={() => setQ('')}>清除搜索</Button>
          </div>
          {list.length === 0 && <div className="tx-4" style={{ padding: '26px 0', textAlign: 'center', fontSize: 13 }}>没有匹配的投递记录</div>}
          {list.map((a) => <AppRow key={a.id} app={a} onOpen={() => setEditing(a)} onStatus={(s) => changeStatus(a, s)} />)}
        </div>
      ) : viewing ? (
        /* ---------- 第二级：某个类别自己的页面（像库一样，只放这一类） ---------- */
        <>
          <div className="catc_back">
            <Button size="sm" icon="chevron" onClick={() => setViewing(null)}>返回各类别</Button>
            <span className={cn('badge', STATUS_META[viewing].cls)} style={{ marginLeft: 4 }}>{STATUS_META[viewing].label}</span>
            <span className="tx-4" style={{ fontSize: 12, marginLeft: 'auto' }}>
              {viewing === 'reject' || viewing === 'offer' ? '已结束的投递' : '进行中的投递'}
            </span>
          </div>
          <div className="catc_detail-tools">
            <span className="tx-3" style={{ fontSize: 12.5 }}>排序</span>
            <Segmented size="sm" value={sortKey === 'deadline' ? 'deadline' : 'company'} onChange={(k) => { setSortKey(k as SortKey); setSortDir('asc'); }}
              options={[{ value: 'deadline', label: '截止日期' }, { value: 'company', label: '公司名' }]} />
            <Button size="sm" icon={sortDir === 'asc' ? 'chevron' : 'chevronR'}
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}>{sortDir === 'asc' ? '正序' : '倒序'}</Button>
            <span className="grow" />
            <span className="tx-4" style={{ fontSize: 12 }}>{catList.length} 条</span>
          </div>
          <div className="glass card stagger" style={{ padding: 8 }}>
            {catList.map((a) => <AppRow key={a.id} app={a} onOpen={() => setEditing(a)} onStatus={(s) => changeStatus(a, s)} />)}
            {catList.length === 0 && (
              <Empty icon="inbox" title={`「${STATUS_META[viewing].label}」下还没有记录`}
                desc="投递状态变化会自动归入这里；也可以直接在「新增投递」里指定状态。" />
            )}
          </div>
        </>
      ) : applications.length === 0 ? (
        <div className="glass card"><Empty icon="building" title="还没有网申记录" desc="点「新增投递」手动登记，或用「AI 同步邮件」从收件箱识别后逐条核对。"
          action={<><Button variant="primary" icon="plus" onClick={openCreate}>新增投递</Button><Button icon="sparkles" onClick={syncFromMail} disabled={syncing}>{syncing ? '同步中…' : 'AI 同步邮件'}</Button></>} /></div>
      ) : (
        /* ---------- 第一级：只列类别入口，不展开长列表 ---------- */
        <div className="catc">
          {STATUS_ORDER.map((s) => {
            const items = grouped[s];
            const pending = s === 'todo' || s === 'filling';
            const n = items.length;
            return (
              <button key={s} className={cn('catc__card', n === 0 && 'catc__card--empty')} data-cat={s}
                onClick={() => setViewing(s)} title={`查看「${STATUS_META[s].label}」全部记录`}>
                <div className="catc__top">
                  <span className={cn('badge__dot', STATUS_META[s].cls)} />
                  <span className={cn('catc__name', STATUS_META[s].cls)}>{STATUS_META[s].label}</span>
                  <span className="catc__count">{n}</span>
                </div>
                <div className="catc__hint tx-4">{pending ? '待处理，按截止日期排队' : s === 'reject' ? '已结束' : s === 'offer' ? '已收获' : '进行中'}</div>
                <div className="catc__list">
                  {items.slice(0, 3).map((a) => {
                    const dl = deadlineLabel(a.deadline);
                    const soon = daysUntil(a.deadline) !== null && (daysUntil(a.deadline) as number) <= 3 && (daysUntil(a.deadline) as number) >= 0;
                    return (
                      <div className="catc__row" key={a.id}>
                        <span className="grow truncate" style={{ minWidth: 0 }}>
                          <span className="catc__co truncate">{a.company}</span>
                          <span className="catc__pos tx-3 truncate">{a.position}</span>
                        </span>
                        {pending && a.deadline && <span className={cn('catc__dl tx-4', soon && 'catc__dl--soon')}>{dl.text}</span>}
                      </div>
                    );
                  })}
                  {n === 0 && <div className="catc__none tx-4">暂无记录</div>}
                </div>
                {n > 3 && <div className="catc__more tx-4">还有 {n - 3} 条 →</div>}
                {n > 0 && n <= 3 && <div className="catc__more tx-4">共 {n} 条 →</div>}
              </button>
            );
          })}
        </div>
      )}

      <Modal open={chooseMode} onClose={()=>setChooseMode(false)} icon="mail" title="识别招聘邮件"
        footer={<>
          <Button onClick={()=>setChooseMode(false)}>取消</Button>
          <Button variant="primary" onClick={()=>void readInbox(false)}>本机识别</Button>
          {userId !== 'demo' && hasAiKey() && <Button onClick={()=>void readInbox(true)}>使用 AI 识别</Button>}
        </>}>
        {userId === 'demo' ? '仅展示模拟面试邀请，不读取邮箱。' : <>
          <p>通过本机邮件桥读取收件箱最近 40 封邮件。逐条核对后才会写入投递记录。</p>
          <p>本机识别使用关键词。{hasAiKey() ? '使用 AI 识别会将邮件主题、发件人、日期、摘要和已有投递概况发送给已配置的模型。' : '配置 AI 接口后也可选择模型识别。'}</p>
        </>}
      </Modal>
      {review.length > 0 && <MailReview key={review.length} item={review[0]} remaining={review.length}
        next={() => setReview(xs => xs.slice(1))} close={() => setReview([])} />}
      {/* create modal */}
      <Modal open={creating} onClose={() => setCreating(false)} title="新增网申投递" icon="plus"
        footer={<><Button onClick={() => setCreating(false)}>取消</Button><Button variant="primary" icon="check" onClick={saveCreate}>保存</Button></>}>
        <AppForm data={form} onChange={setForm} />
      </Modal>

      {/* detail / edit modal */}
      {editing && (
        <DetailModal app={editing} onClose={() => setEditing(null)}
          onSave={(p) => {
            /* 进度线是独立写入的（store.addStage/updateStage），而 form 是打开弹窗时的整份快照，
               里面带着旧的 timeline。若原样交给 updateApp，会把刚改好的笔试面试节点覆盖回旧值。
               这里显式摘掉 timeline，让它只由进度线自己管。 */
            if (!p.company?.trim() || !p.position?.trim()) { toast('请填写公司与岗位', 'err'); return; }
            const { timeline, submittedAt, ...rest } = p;
            updateApp(editing.id, rest);
            setEditing(null);
            toast('已保存修改');
          }}
          onStatus={(s, note) => { setStatus(editing.id, s, note); setEditing({ ...editing, status: s }); toast(`状态更新为「${STATUS_META[s].label}」`); }}
          onDelete={() => { removeApp(editing.id); setEditing(null); toast('已删除投递记录', 'info'); }} />
      )}
    </div>
  );
}

/** 类别详情页里的一行：信息舒展、可点开、可就地改状态 */
function AppRow({ app, onOpen, onStatus }: { app: Application; onOpen: () => void; onStatus: (s: AppStatus) => void }) {
  const dl = deadlineLabel(app.deadline);
  const d = daysUntil(app.deadline);
  const soon = d !== null && d <= 3 && d >= 0;
  /* 下一次要赴的约（笔试/面试/Offer）：列表上直接能看到「11/02 14:00 面试」，
     不用点开详情翻进度线 —— 这正是原先日历与投递记录脱节时最缺的那一眼。 */
  const nx = nextStageOf(app, todayISO());
  const upcoming = nx && nx.entry.at >= todayISO() ? nx : null;
  return (
    <div className="approw" role="button" tabIndex={0} onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}>
      <span className="tile approw__tile">{initials(app.company)}</span>
      <span className="grow approw__main" style={{ minWidth: 0 }}>
        <span className="approw__co truncate">{app.company}</span>
        <span className="approw__pos tx-3 truncate">{app.position}</span>
        <span className="approw__meta tx-4">
          {[app.channel, app.location, app.deadline && ['todo','filling'].includes(app.status) ? `截止 ${fmtDate(app.deadline)}` : ''].filter(Boolean).join(' · ') || '未填写渠道 / 地点'}
        </span>
      </span>
      {upcoming && (
        <Badge tone="badge--info">
          {`${fmtDate(upcoming.entry.at)}${upcoming.entry.time ? ' ' + upcoming.entry.time : ''} ${STATUS_META[upcoming.entry.status]?.label || ''}`}
        </Badge>
      )}
      {['todo','filling'].includes(app.status) && app.deadline && <Badge tone={soon ? 'badge--warn' : dl.cls}>{dl.text}</Badge>}
      <select className={cn('select approw__status', STATUS_META[app.status].cls)} value={app.status} title="更改投递状态"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => { e.stopPropagation(); onStatus(e.target.value as AppStatus); }}>
        {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
      </select>
      <Icon name="chevronR" size={16} className="tx-4" />
    </div>
  );
}

/* 排序取值：状态按 STATUS_ORDER 下标，截止按天数（无截止排最后），其余按中文字典序 */
const sortValue = (a: Application, k: SortKey): string | number => {
  if (k === 'status') {
    const i = STATUS_ORDER.indexOf(a.status as typeof STATUS_ORDER[number]);
    return i < 0 ? STATUS_ORDER.length : i;
  }
  if (k === 'deadline') return daysUntil(a.deadline) ?? 9999;
  return String((a[k] as string | undefined) ?? '');
};

function DetailModal({ app, onClose, onSave, onStatus, onDelete }:
  { app: Application; onClose: () => void; onSave: (p: Partial<Application>) => void;
    onStatus: (s: AppStatus, note?: string) => void; onDelete: () => void }) {
  const { applications, addStage, updateStage, removeStage, toast } = useStore();
  /* 进度线要「改完立刻看得见」：直接用 store 里的最新记录，
     否则用的是打开弹窗时那份快照，改完日期界面不动，像没生效。 */
  const live = useMemo(() => applications.find((a) => a.id === app.id) || app, [applications, app]);
  const line = Array.isArray(live.timeline) ? live.timeline : [];
  const [form, setForm] = useState<Partial<Application>>(app);
  const [tab, setTab] = useState<'detail' | 'line'>('detail');
  /* 空时间不再渲染 type=time 的 `--:--`（那个占位符永远让人以为控件坏了）：
     先给一颗「未定」虚线胶囊，点了才长出真正的时间框。key 是节点 id。 */
  const [openTime, setOpenTime] = useState<Record<string, boolean>>({});

  /* 「详情」表单里的「当前状态」下拉也必须走 onStatus（=store.setStatus），
     否则只改投递记录、岗位库与截止提醒不会跟着变（曾出现：提醒停了、岗位卡还写着新岗位） */
  const patchForm = (p: Partial<Application>) => {
    if (p.status && p.status !== app.status) onStatus(p.status as AppStatus);
    setForm(p);
  };

  const addNode = (status: AppStatus) => {
    addStage(live.id, { status, at: todayISO(), done: false });
    toast(`已加一个「${STATUS_META[status]?.label || status}」节点，改日期时间会同步到日历`);
  };

  /* 「下一次要赴的约」：未完成、日期 ≥ 今天、取最早的一条。
     给它加一圈高亮 + 顶部一句话，打开进度线第一眼就知道最近一场是什么，
     不用在几行一模一样的卡片里自己比对日期。 */
  const nextNode = useMemo(() => {
    const cands = line
      .filter((t) => isScheduledStage(t.status) && !t.done && t.at && t.at >= todayISO())
      .sort((a, b) => a.at.localeCompare(b.at));
    return cands[0] || null;
  }, [line]);
  const nextNodeId = nextNode ? stageId(nextNode, line.indexOf(nextNode)) : null;

  return (
    <Modal open onClose={onClose} wide icon="building"
      title={<span>{app.company} · <span className="tx-3" style={{ fontWeight: 500 }}>{app.position}</span></span>}
      footer={<>
        <Button variant="danger" icon="trash" onClick={onDelete}>删除</Button>
        <span className="grow" />
        <Button onClick={onClose}>关闭</Button>
        <Button variant="primary" icon="check" onClick={() => onSave(form)}>保存</Button>
      </>}>
      <div className="row-between" style={{ marginBottom: 16 }}>
        <StatusPills value={(form.status as AppStatus) || app.status} onPick={(s) => { setForm({ ...form, status: s }); onStatus(s); }} />
        <Segmented size="sm" value={tab} onChange={setTab}
          options={[{ value: 'detail', label: '详情' }, { value: 'line', label: `进度线 ${line.length ? `(${line.length})` : ''}` }]} />
      </div>

      {tab === 'detail' ? (
        <>
          <AppForm data={form} onChange={patchForm} />
          <div className="row gap-8 wrap" style={{ marginTop: 16 }}>
            <span className="tx-3" style={{ fontSize: 12 }}>投递链接：</span>
            {app.link && /^https?:\/\//i.test(app.link)
              ? <a href={app.link} target="_blank" rel="noreferrer"><Button size="sm" icon="external">打开投递链接</Button></a>
              : <span className="tx-4" style={{ fontSize: 12 }}>未填写</span>}
            <span className="grow" />
            <Button size="sm" icon="clock" onClick={() => setTab('line')}>去记笔试 / 面试时间</Button>
          </div>
        </>
      ) : (
        <>
          {/*
           * 进度线是这个岗位的**时间主线**：网申 → 笔试 → 面试 → Offer。
           * 每个节点带日期与时间，日历上的笔试/面试就是这条线投影出来的（见 lib/appTimeline.ts），
           * 所以在这里填时间就等于同时排进了日历 —— 不用再去日历里建一条。
           *
           * ⚠️ 2026-10-20 视觉重做：原先把「状态下拉 + 日期 + 时间 + 勾选 + 删除」平铺成一行、
           * 一个标签都不给 —— 下拉框看不出是「阶段」，空的时间框只剩 `--:--` 像坏掉了，
           * 已提交节点还顶着一个根本用不上的时间框与地点框，于是一屏四张一模一样的灰卡。
           * 现在：每个控件都有行内标签；非约定阶段不渲染时间与地点；节点按
           * 待赴约 / 已过未勾 / 已发生 三种状态标色，左侧一条细轨把它们连成一条真「线」。
           */}
          <div className="pline__lead">
            <Icon name="clock" size={15} />
            {nextNode ? (
              <span>
                下一次：<b>{STATUS_META[nextNode.status]?.label || nextNode.status}</b>
                {' · '}{fmtDate(nextNode.at)}{nextNode.time ? ` ${nextNode.time}` : ''}
                {'（'}{relDay(daysUntil(nextNode.at))}{'）'}
                {!nextNode.time && <span className="tx-4"> — 还没定几点，补上时间日历里也看得到</span>}
              </span>
            ) : (
              <span>
                {line.length
                  ? '这条进度线暂时没有待赴的笔试 / 面试 —— 补一场，日历里也就有了。'
                  : '还没有节点。先加一个「已提交」，再补笔试 / 面试的日期时间。'}
              </span>
            )}
          </div>

          {line.length === 0 && (
            <div className="pline__empty">
              <div className="tx-3" style={{ fontSize: 13 }}>这条记录还没有进度节点</div>
              <div className="tx-4" style={{ fontSize: 12, marginTop: 6 }}>先加一个「已提交」，再补笔试 / 面试时间</div>
            </div>
          )}

          <div className="pline">
            {line.map((t, i) => {
              const id = stageId(t, i);
              const sched = isScheduledStage(t.status);
              const dd = daysUntil(t.at);
              /* 三种状态决定圆点与卡片描边：已发生（灰）/ 已过未勾（警示）/ 待赴约（赭红） */
              const tone = t.done ? 'done' : !sched ? 'plain' : dd !== null && dd < 0 ? 'missed' : 'upcoming';
              return (
                <div key={id} className={cn('pline__node', `is-${tone}`, id === nextNodeId && 'is-next')}>
                  <span className="pline__dot" aria-hidden="true" />
                  <div className="pline__box">
                    <div className="pline__row">
                      <span className="pline__cell">
                        <span className="pline__lbl">阶段</span>
                        <select className="select select--sm pline__status" value={t.status}
                          title="这个节点发生在哪一步"
                          onChange={(e) => updateStage(live.id, id, { status: e.target.value as AppStatus })}>
                          {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
                        </select>
                      </span>
                      <span className="pline__cell">
                        <span className="pline__lbl">日期</span>
                        <input className="input input--sm pline__date" type="date" value={t.at || ''}
                          onChange={(e) => updateStage(live.id, id, { at: e.target.value })} />
                      </span>
                      {/* 时间列**始终占位**：只在笔试/面试渲染会让两张卡的第一行错列，
                          勾选框与删除图标就落不到同一条竖线上（这正是「看起来没对齐」的根源） */}
                      <span className="pline__cell">
                        {(sched && (t.time || openTime[id])) ? (
                          <>
                            <span className="pline__lbl">时间</span>
                            <input className="input input--sm pline__time" type="time" value={t.time || ''}
                              autoFocus={!t.time}
                              onChange={(e) => updateStage(live.id, id, { time: e.target.value || undefined })} />
                          </>
                        ) : sched ? (
                          <>
                            <span className="pline__lbl">时间</span>
                            <button type="button" className="pline__slot"
                              title="点开选时间；定了几点会同步到日历"
                              onClick={() => setOpenTime((m) => ({ ...m, [id]: true }))}>未定</button>
                          </>
                        ) : <span className="pline__lbl pline__lbl--dim" aria-hidden="true" />}
                      </span>
                      {/* 中间那段空白用一条点线接过去：纸质表单里的「引导线」，比留一块白更像有意的排版 */}
                      <span className="pline__gap" aria-hidden="true" />
                      {/* 已发生的节点不再喊「已过 6 天」—— 事办完了，这行字只剩噪音 */}
                      <em className={cn('pline__rel', dd !== null && dd < 0 && !t.done && 'is-past')}>
                        {!t.done && dd !== null ? relDay(dd) : ''}
                      </em>
                      <label className={cn('pline__done', t.done && 'is-on')}
                        title={sched ? '赴约之后勾上：日历里就不再催这一场' : '这件事已经发生过了'}>
                        <input type="checkbox" checked={!!t.done}
                          onChange={(e) => updateStage(live.id, id, { done: e.target.checked })} />
                        <span>{sched ? '已赴约' : '已发生'}</span>
                      </label>
                      <button className="pline__del" aria-label="删除该节点" title="删除该节点"
                        onClick={() => { removeStage(live.id, id); toast('已删除进度节点', 'info'); }}>
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                    <div className={cn('pline__row pline__row--sub', !sched && 'pline__row--sub-one')}>
                      {sched && (
                        <span className="pline__cell pline__cell--grow">
                          <span className="pline__lbl">地点</span>
                          <input className="input input--sm" placeholder="支行 12 层 / 会议号 123-456"
                            defaultValue={t.place || ''} key={`p-${id}-${t.place || ''}`}
                            onBlur={(e) => { if ((e.target.value || '') !== (t.place || '')) updateStage(live.id, id, { place: e.target.value.trim() || undefined }); }} />
                        </span>
                      )}
                      <span className="pline__cell pline__cell--grow">
                        <span className="pline__lbl">备注</span>
                        <input className="input input--sm" placeholder="考场要求、带的材料…"
                          defaultValue={t.note || ''} key={`n-${id}-${t.note || ''}`}
                          onBlur={(e) => { if ((e.target.value || '') !== (t.note || '')) updateStage(live.id, id, { note: e.target.value.trim() || undefined }); }} />
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pline__add">
            <span className="tx-3" style={{ fontSize: 12, fontWeight: 640 }}>加节点</span>
            <Button size="sm" icon="plus" onClick={() => addNode('test')}>笔试</Button>
            <Button size="sm" icon="plus" onClick={() => addNode('interview')}>面试</Button>
            <Button size="sm" icon="plus" onClick={() => addNode('offer')}>Offer</Button>
            <Button size="sm" icon="plus" onClick={() => addNode('submitted')}>已提交</Button>
            <span className="grow" />
            <span className="tx-4" style={{ fontSize: 11.5 }}>节点按日期自动排序</span>
          </div>
        </>
      )}
    </Modal>
  );
}
