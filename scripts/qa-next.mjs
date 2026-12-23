import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
const mod = async path => {
  const { outputFiles: [f] } = await build({ entryPoints: [path], write: false, bundle: true, format: 'esm', platform: 'node' });
  return import('data:text/javascript;base64,' + Buffer.from(f.contents).toString('base64'));
};
const { collectReminders } = await mod('src/lib/remind.ts');
const { todayISO } = await mod('src/lib/util.ts');
const date = todayISO();
const data = {
  jobs: [], applications: [{ id: 'a', deadline: date, company: '示例科技', position: '岗位', status: 'todo' }],
  events: ['10:00', '15:00'].map((time, i) => ({ id: 'e' + i, date, time, title: '示例科技 面试', type: 'interview' }))
};
assert.equal(collectReminders(data).filter(x => x.kindOf === 'appointment').length, 2, '同单位同日的两场面试都应保留');
const { upcoming } = await mod('src/lib/upcoming.ts');
const list = upcoming({
  ...data, applications: [...data.applications, { ...data.applications[0], id: 'b', status: 'submitted' }],
  events: [...data.events, { id: 'd', date, done: true, type: 'todo', title: '已完成' }],
  offers: ['considering', 'declined', 'accepted'].map(status => ({ id: status, company: status, position: '岗位', signDeadline: date, onboardDate: date, status })),
  contacts: [{ id: 'c', name: '同学', nextFollowUp: date }]
});
assert.equal(list.length, 6);
assert.deepEqual(list.slice(0, 2).map(x => x.time), ['10:00', '15:00']);
assert.ok(list.find(x => x.label === '签约截止' && x.id === 'considering'));
assert.ok(list.find(x => x.label === '入职' && x.id === 'accepted'));
assert.ok(!list.find(x => ['b', 'd', 'declined'].includes(x.id)));
console.log('PASS 分时面试、去重、投递状态、完成状态、签约、入职与跟进');
const { invitation } = await mod('src/lib/invitation.ts');
const parsed = invitation('【示例银行】请于2027年1月6日下午2点半参加二面，地点：深圳市南山区。');
assert.equal(parsed.draft.time, '14:30'); assert.equal(parsed.draft.date, '2027-01-06');
assert.equal(parsed.draft.place, '深圳市南山区');
assert.equal(invitation('12月20日确认，12月22日笔试').draft.date, '');
assert.equal(invitation('2027年2月29日').draft.date, '');
assert.equal(invitation('上午10:00至11:00').draft.time, '');
console.log('PASS 日期歧义、时间段、地点、闰日校验');
const { collapseDuplicateEvents } = await mod('src/lib/autosync.ts');
const set = [...data.events, { ...data.events[0], place: 'B' }, { ...data.events[0], appId: 'a9' }, data.events[0]];
assert.equal(collapseDuplicateEvents(set).events.length, 4);
console.log('PASS 再次启动保留不同时间、地点或投递的场次');

const multi = collectReminders({
  ...data, applications: [{ ...data.applications[0], status: 'submitted' }],
  jobs: ['岗位', '其他岗'].map(title => ({ title, id: title, company: '示例科技', deadline: date, status: 'new' }))
});
assert.deepEqual(multi.filter(x => x.kind === 'job').map(x => x.title), ['其他岗']);
assert.deepEqual(multi.filter(x => x.kind === 'event').map(x => x.time), ['10:00', '15:00']);
console.log('PASS 同一公司不同岗位独立提醒、保留场次时间');

const { SKINS, skinDef, applySkinToDocument, readSavedSkin, writeSavedSkin } = await mod('src/lib/skins.ts');
assert.equal(new Set(SKINS.map(s => s.id)).size, 12);
assert.deepEqual(SKINS.filter(s => s.design).map(s => s.design), Array.from('ABCDEF'));
assert.equal(skinDef('bad-id').id, 'aurora-dark');
const { brandIcon, brandSvg } = await mod('src/lib/brand.ts');
assert.equal(new Set(SKINS.map(s=>brandIcon(s.id))).size, SKINS.length);
for (const [file,masked] of [['favicon.svg',false],['maskable-r.svg',true]]) {
  assert.equal(readFileSync('public/'+file,'utf8').trim(),brandSvg('aurora-light',masked));
}
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
try {
  const root = { dataset: {}, setAttribute(name, v) { this[name] = v; } };
  const icon = { setAttribute(key, value) { this[key]=value; } };
  const doc = { documentElement: root, querySelector: selector => selector==='link[rel="icon"]' ? icon : null };
  const cache = new Map();
  const storage = { setItem: (key, value) => cache.set(key, value), getItem: key => cache.get(key) };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  for (const s of [...SKINS, skinDef('obsidian'), skinDef('aurora-light'), skinDef('aurora-dark')]) {
    writeSavedSkin(s.id);
    assert.equal(readSavedSkin(), s.id);
    applySkinToDocument(readSavedSkin());
    assert.equal(root['data-theme'], s.theme);
    assert.equal(root['data-skin'], s.skin);
    assert.equal(root.dataset.design, s.design);
    assert.equal(icon.href, brandIcon(s.id));
  }
} finally {
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
  else delete globalThis.document;
  if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage);
  else delete globalThis.localStorage;
}
console.log('PASS 12 款皮肤、缓存恢复、未知值回退、切回原版后清除彩色样式');
