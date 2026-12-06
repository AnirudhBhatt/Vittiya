/** Squarified treemap layout (Bruls, Huizing and van Wijk) and the heatmap colour scale. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function squarify<T>(items: T[], value: (t: T) => number, box: Rect): (Rect & { item: T })[] {
  const total = items.reduce((s, i) => s + Math.max(0, value(i)), 0);
  if (!total || box.w <= 0 || box.h <= 0) return [];
  const scale = (box.w * box.h) / total;
  const nodes = items
    .map((item) => ({ item, a: Math.max(0, value(item)) * scale }))
    .filter((n) => n.a > 0)
    .sort((a, b) => b.a - a.a);
  const out: (Rect & { item: T })[] = [];
  let { x, y, w, h } = box;

  const worst = (row: { a: number }[], side: number) => {
    let s = 0;
    let mx = 0;
    let mn = Infinity;
    for (const n of row) {
      s += n.a;
      mx = Math.max(mx, n.a);
      mn = Math.min(mn, n.a);
    }
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };

  const layout = (row: { item: T; a: number }[]) => {
    const s = row.reduce((t, n) => t + n.a, 0);
    if (w >= h) {
      const cw = s / h;
      let cy = y;
      for (const n of row) {
        const nh = n.a / cw;
        out.push({ x, y: cy, w: cw, h: nh, item: n.item });
        cy += nh;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = s / w;
      let cx = x;
      for (const n of row) {
        const nw = n.a / rh;
        out.push({ x: cx, y, w: nw, h: rh, item: n.item });
        cx += nw;
      }
      y += rh;
      h -= rh;
    }
  };

  let row: { item: T; a: number }[] = [];
  for (let i = 0; i < nodes.length; ) {
    const side = Math.min(w, h);
    if (!row.length || worst([...row, nodes[i]], side) <= worst(row, side)) {
      row.push(nodes[i]);
      i++;
    } else {
      layout(row);
      row = [];
    }
  }
  if (row.length) layout(row);
  return out;
}

const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const NEUTRAL_DARK = [52, 60, 78];
const NEUTRAL_LIGHT = [148, 160, 178];
const GREEN = [[22, 163, 106], [8, 120, 78]];
const RED = [[226, 72, 72], [160, 28, 36]];

/** Diverging colour for a % move: neutral at 0, full strength at ±`span`%. */
export function heatColor(pct: number, light = false, span = 3): string {
  const t = Math.min(1, Math.abs(pct) / span);
  const base = light ? NEUTRAL_LIGHT : NEUTRAL_DARK;
  const [near, far] = pct >= 0 ? GREEN : RED;
  const c = t < 0.5 ? mix(base, near, t * 2) : mix(near, far, (t - 0.5) * 2);
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}
