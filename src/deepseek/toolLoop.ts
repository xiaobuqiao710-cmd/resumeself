import { isWrite } from './task';
import type { ToolOutcome } from './tools';

type Call = { id: string; name: string; input: Record<string, unknown> };
const MAX_BATCHES = 12;
const MAX_CALLS = 36;

// JSON 参数的键顺序不影响操作，数组顺序则必须保留。
function signature(call: Call) {
  return JSON.stringify([call.name, call.input], (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}

export class ToolLoop {
  private batches = 0;
  private count = 0;
  private writes = new Set<string>();
  private seen = new Set<string>();
  finishReason = '';

  constructor(previous:Call[]=[]) {
    for (const call of previous) this.writes.add(signature(call));
  }

  async run(calls: Call[], signal: AbortSignal,
    execute: (call: Call, write: boolean) => Promise<ToolOutcome>,
    report: (result: ToolOutcome) => void) {
    const results: ToolOutcome[] = [];
    const oversized = this.count + calls.length > MAX_CALLS;
    let progress = false;
    for (const call of calls) {
      signal.throwIfAborted();
      const key = signature(call);
      const write = isWrite(call.name);
      const skip = this.finishReason ? '先核对前一步的写入结果，本次未执行' : oversized ? '本批超出操作预算，整批未执行'
        : this.writes.has(key) ? '本次请求中相同操作已执行，请核对操作记录，已跳过重复写入' : '';
      let out: ToolOutcome;
      if (skip) {
        out = { id: call.id, name: call.name, ok: false, summary: skip, content: skip };
      } else {
        const fresh = !this.seen.has(key);
        out = await execute(call, write);
        this.count++;
        if (write && (out.ok || out.uncertain)) {
          this.writes.add(key);
          if(out.uncertain) this.finishReason='写入结果尚待人工核实';
          this.seen.clear(); // 数据变动后允许重新查询
          progress = true;
        } else {
          this.seen.add(key);
          if (fresh) progress = true;
        }
      }
      results.push(out);
      report(out);
    }
    this.batches++;
    if (oversized || this.count >= MAX_CALLS || this.batches >= MAX_BATCHES)
      this.finishReason = '已用完本次操作预算';
    else if (!progress) this.finishReason = '操作重复且没有新步骤';
    return results;
  }
}
