import type { CalEvent } from '../types';
import { pad, toISO } from './util';

// 只取明确日期，遇到两个日期（例如确认期限和面试时间）交给用户选择。
export function invitation(text: string, now = new Date()) {
  const dates = new Set<string>(), times = new Set<string>();
  const source = text.normalize('NFKC');
  for (const m of source.matchAll(/(?<!\d)(?:(20\d{2})[年./-])?(\d{1,2})[月./-](\d{1,2})(?:日|号)?(?!\d)/g)) {
    const y = Number(m[1] || now.getFullYear()), month = Number(m[2]), day = Number(m[3]);
    const d = new Date(y, month - 1, day);
    if (d.getMonth() === month - 1 && d.getDate() === day) dates.add(toISO(d));
  }
  for (const m of source.matchAll(/(今天|明天|后天)/g)) {
    const d = new Date(now); d.setDate(d.getDate() + ['今天', '明天', '后天'].indexOf(m[1])); dates.add(toISO(d));
  }
  for (const m of source.matchAll(/(上午|凌晨|下午|晚上|中午)?\s*(?<!\d)(\d{1,2})(?:[:](\d{2})|[点时](半|\d{1,2})?)(?!\d)/g)) {
    let h = Number(m[2]); const min = m[4] === '半' ? 30 : Number(m[3] || m[4] || 0);
    if (['下午', '晚上', '中午'].includes(m[1]) && h < 12) h += 12;
    if (m[1] === '凌晨' && h === 12) h = 0;
    if (h < 24 && min < 60) times.add(pad(h) + ':' + pad(min));
  }
  const stage = source.match(/一面|二面|三面|终面|面试|笔试|测评|签约|录用通知/i)?.[0];
  const org = source.match(/【([^】\n]{2,35})】/)?.[1];
  const place = source.match(/(?:地点|地址|会议号|考场)\s*[:：]\s*([^\n，。；]{2,100})/)?.[1];
  const type: CalEvent['type'] | undefined = !stage ? undefined : /测评|笔试/.test(stage) ? 'test' : /签约|录用/.test(stage) ? 'offer' : 'interview';
  const draft: Partial<CalEvent> = {
    title: [org, stage].filter(Boolean).join(' · '), type,
    date: dates.size === 1 ? [...dates][0] : '', time: times.size === 1 ? [...times][0] : '', place: place || '', source: 'manual'
  };
  return { draft, dates: [...dates], times: [...times] };
}
