/* Minimal RFC 4180 CSV helpers (export and import). */

const BOM = String.fromCharCode(0xfeff);
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  const needsQuotes = s.includes('"') || s.includes(',') || s.includes(LF) || s.includes(CR) || s.trim() !== s;
  return needsQuotes ? `"${s.split('"').join('""')}"` : s;
};

export function toCsv(rows: unknown[][]) {
  return rows.map((r) => r.map(cell).join(',')).join(CR + LF);
}

export function downloadCsv(filename: string, rows: unknown[][]) {
  // BOM so Excel opens UTF-8 (Vietnamese, emoji…) correctly.
  const blob = new Blob([BOM + toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename
    .split('')
    .map((ch) => ('/:*?"<>|'.includes(ch) || ch.charCodeAt(0) === 92 ? '-' : ch))
    .join('');
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseCsv(text: string): string[][] {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  // Excel in some locales (e.g. Vietnamese) uses ";" as the separator.
  const nl = src.indexOf(LF);
  const firstLine = nl === -1 ? src : src.slice(0, nl);
  const delim = firstLine.includes(',') || !firstLine.includes(';') ? ',' : ';';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(field);
      field = '';
    } else if (c === LF || c === CR) {
      if (c === CR && src[i + 1] === LF) i++;
      row.push(field);
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}
