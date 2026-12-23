// Pure helpers for the dashboard: block layout and the countdown.
export interface Box { x: number; y: number; w: number; h: number }
/** Squarified treemap: areas match the values, blocks stay close to square. Values must be sorted, largest first. */
export function squarify(values: number[], W: number, H: number): Box[] {
  const sum = values.reduce((a, b) => a + b, 0); if (!(sum > 0) || W <= 0 || H <= 0) return []
  const area = values.map((v) => (v / sum) * W * H), out: Box[] = []; let x = 0, y = 0, w = W, h = H, i = 0
  const worst = (row: number[], side: number) => { const s = row.reduce((a, b) => a + b, 0); return Math.max(...row.map((a) => Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)))) }
  while (i < area.length) {
    const side = Math.min(w, h); let n = 1
    while (i + n < area.length && worst(area.slice(i, i + n + 1), side) <= worst(area.slice(i, i + n), side)) n++
    const row = area.slice(i, i + n), deep = row.reduce((a, b) => a + b, 0) / side; let at = 0
    for (const a of row) { const len = a / deep; out.push(w >= h ? { x, y: y + at, w: deep, h: len } : { x: x + at, y, w: len, h: deep }); at += len }
    if (w >= h) { x += deep; w -= deep } else { y += deep; h -= deep }
    i += n
  }
  return out
}

/** Whole days between two calendar dates, whatever the clock or time zone does. */
export function daysUntil(date: string, now = new Date()): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date); if (!m) return null
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5)
}
