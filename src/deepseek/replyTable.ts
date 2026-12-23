/** 只解析 Markdown 表格。反引号、链接和转义的竖线属于单元格内容。 */
function cells(raw: string): string[] {
  const line = raw.trim();
  const result: string[] = [];
  let start = 0;
  for (const match of line.matchAll(/\\[\\|]|`[^`]*`|\[[^\]]+\]\([^)]+\)|\|/g)) {
    if (match[0] !== '|') continue;
    const end = match.index!;
    if (end > 0) result.push(line.slice(start, end).trim());
    start = end + 1;
  }
  if (start < line.length) result.push(line.slice(start).trim());
  return result.map(s => s.replace(/\\\|/g, '|'));
}

// 模型偶尔把两行连成「… | | …」。只有列数和行边界都匹配时才拆分。
function rowsFor(line: string, width: number): string[][] {
  const parts = cells(line);
  const rows: string[][] = [];
  for (let i = 0; i < parts.length; i += width + 1) {
    if (i && parts[i - 1] !== '') return [];
    const row = parts.slice(i, i + width);
    if (row.length !== width || row.every(c => /^:?-+:?$/.test(c))) return [];
    rows.push(row);
  }
  return rows;
}

export function readTable(lines: string[], index: number, streaming = false) {
  if (!lines[index].includes('|')) return;
  let divider = index + 1;
  while (divider < lines.length && !lines[divider].trim()) divider++;
  if (!/^[\s:|-]+$/.test(lines[divider] || '')) return;
  const head = cells(lines[index]);
  const rule = cells(lines[divider]);
  if (head.length < 2 || rule.length !== head.length || !rule.every(c => /^:?-+:?$/.test(c))) return;
  const rows: string[][] = [];
  let end = divider;
  for (let i = divider + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (!line.includes('|') || /^(#{1,6}\s|```|> )/.test(line)) break;
    if (i > end + 1 && !line.startsWith('|')) break;
    const next = lines[i + 1] || '';
    if (/^[\s:|-]+$/.test(next) && next.includes('-') && next.includes('|')) break;
    const parsed = rowsFor(line, head.length);
    if (!parsed.length) {
      // 仅为仍在传输的最后一行占位，最终答复不猜测缺失的字段。
      if (streaming && i === lines.length - 1 && line.startsWith('|')) {
        const pending = cells(line);
        if (pending.length < head.length) {
          rows.push(head.map((_, j) => pending[j] || ''));
          end = i;
        }
      }
      break;
    }
    rows.push(...parsed);
    end = i;
  }
  return { head, rows, end };
}

export function columnKind(label: string) {
  const value = label.replace(/[*\s]/g, '');
  if (/^(招聘单位|单位|公司|机构|企业|雇主|单位名称|公司名称)$/.test(value)) return 'company';
  if (/^(岗位|岗位名称|岗位方向|职位|职位名称|招聘岗位)$/.test(value)) return 'role';
  if (/截止|截至|最晚|deadline|DDL/i.test(value)) return 'date';
  if (/要点|说明|要求|备注|详情|条件|建议|理由|注意|亮点/.test(value)) return 'detail';
  return 'field';
}
