import type { UiMessage } from './store';

export type Budget = { history: number; output: number; complex: boolean };

// 这是应用的字符预算，非模型 token 计数。预留工具往返、系统提示和输出空间。
export function budgetFor(model: string, input: string, thinking: boolean, research: boolean, agent: boolean): Budget {
  const complex = research || input.length > 3000 || /比较|分析|方案|报告|批量|核实|逐一|复盘|研究|继续|对比|规划/.test(input);
  const knownLarge = /^(deepseek-(flash|v4)|gpt-(5|4\.1))/.test(model);
  const small = /[-_](8|16|32)k\b/i.exec(model);
  const cap = small ? Number(small[1])*600 : !agent ? 48000 : knownLarge ? 256000 : 96000;
  const output = complex && thinking ? 24576 : thinking || complex ? 16384 : 8192;
  const total = Math.floor(cap * (complex ? 1 : thinking ? .65 : .5));
  const limit = /^gpt-4o/.test(model) ? 16384 : output;
  return { complex, history: Math.max(0, total - input.length), output: Math.min(limit,output) };
}

const priority = /不要|不能|希望|偏好|只考虑|必须|要求|决定|确认|改为|更正|目标|约束|截止|待办|下一步|尚未|优先|\d{1,4}[年/月日-]|薪资|地点/;
export function extractFacts(text: string, limit: number) {
  if (limit <= 0) return '';
  if (text.length <= limit) return text;
  const sentences = text.match(/[^。！？；\n]{1,180}/g) || [];
  const ranked = sentences.map((s,i)=>({s:s.trim(),i,
    score: Number(priority.test(s))*5 + Number(i===0)*2 + Number(i===sentences.length-1)
  })).filter(x=>x.s).sort((a,b)=>b.score-a.score || b.i-a.i);
  const keep = [];
  let left = limit;
  for (const item of ranked) {
    if (left < 10) break;
    const s = item.s.slice(0,Math.min(left,Math.max(60,Math.ceil(limit/3))));
    keep.push({s,i:item.i});
    left -= s.length+1;
  }
  return keep.sort((a,b)=>a.i-b.i).map(x=>x.s).join('。');
}

// 对早期问答按相关性和时间抽取，保留发言角色，避免把模型建议当成用户事实。
export function synopsis(older: UiMessage[][], query: string, budget: number) {
  const terms = new Set(query.slice(0,500).toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]{2}/g));
  const ranked = older.flatMap((turn,index)=>turn.map(m=>{
    const raw = m.files?.length ? m.text || '' : messageText(m);
    const note = extractFacts(raw, m.role==='user' ? 320 : 200);
    const weight = [...terms].filter(w=>note.toLowerCase().includes(w)).length;
    const score = weight*3 + Number(priority.test(note))*5 + Number(m.role==='user')*2 + index/older.length;
    return {index,role:m.role,note,score};
  })).filter(x=>x.note).sort((a,b)=>b.score-a.score);
  const selected = [];
  for (const item of ranked) {
    const line = (item.role==='user'?'用户记录 · ':'旧答复（待核实） · ')+item.note;
    if (line.length+1 > budget) continue;
    budget -= line.length+1;
    selected.push({...item,line});
  }
  return selected.sort((a,b)=>a.index-b.index).map(x=>x.line).join('\n');
}

export function messageText(m: UiMessage): string {
  if (typeof m.apiContent === 'string') return m.apiContent;
  const parts = Array.isArray(m.apiContent) ? m.apiContent : m.blocks || [];
  return (parts as Record<string,unknown>[]).filter(b=>b?.type==='text').map(b=>b.text).join('\n') || m.text || '';
}
