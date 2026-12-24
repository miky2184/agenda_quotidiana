import { getStroke } from 'perfect-freehand';

/** Formato dello schizzo — allineato con server/src/lib/sketch.ts. */
export const SKETCH_WIDTH = 1000;
export const SKETCH_DEFAULT_HEIGHT = 625;
export const SKETCH_MAX_HEIGHT = 3000;

export type Tool = 'pen' | 'highlighter';
export type Point = [number, number, number?];

export interface Stroke {
  tool: Tool;
  color: string;
  size: number;
  pressure?: boolean;
  points: Point[];
}

export interface SketchData {
  width: typeof SKETCH_WIDTH;
  height: number;
  strokes: Stroke[];
}

export const PEN_COLORS = [
  { color: '#1a1a1a', label: 'Nero' },
  { color: '#7a283b', label: 'Bordeaux' },
  { color: '#2f5d8a', label: 'Blu' },
] as const;
export const HIGHLIGHTER = { color: '#f2c94c', size: 26 } as const;
export const PEN_SIZE = 5;

export function strokeOptions(s: Stroke) {
  return s.tool === 'highlighter'
    ? { size: s.size, thinning: 0, smoothing: 0.6, streamline: 0.5, simulatePressure: false, last: true }
    : { size: s.size, thinning: 0.6, smoothing: 0.5, streamline: 0.5, simulatePressure: !s.pressure, last: true };
}

export function strokePath(outline: number[][]): string {
  if (!outline.length) return '';
  const [first, ...rest] = outline;
  let d = `M${first![0]} ${first![1]}`;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    const b = rest[(i + 1) % rest.length]!;
    d += `Q${a[0]} ${a[1]} ${(a[0]! + b[0]!) / 2} ${(a[1]! + b[1]!) / 2}`;
  }
  return `${d}Z`;
}

const cache = new WeakMap<Stroke, Path2D>();

/** Path2D del tratto (memorizzato: i tratti finiti non cambiano). */
export function strokePath2D(s: Stroke, live = false): Path2D {
  if (!live) {
    const hit = cache.get(s);
    if (hit) return hit;
  }
  const p = new Path2D(strokePath(getStroke(s.points as number[][], { ...strokeOptions(s), last: !live })));
  if (!live) cache.set(s, p);
  return p;
}

/** Gomma: il tratto passa a meno di `radius` dal punto? */
export function hitStroke(s: Stroke, x: number, y: number, radius: number): boolean {
  const r = radius + s.size / 2;
  const r2 = r * r;
  for (let i = 0; i < s.points.length; i++) {
    const p = s.points[i]!;
    const dx = p[0] - x;
    const dy = p[1] - y;
    if (dx * dx + dy * dy <= r2) return true;
    const q = s.points[i + 1];
    if (q) {
      // distanza dal segmento p→q (i tratti veloci hanno punti radi)
      const vx = q[0] - p[0];
      const vy = q[1] - p[1];
      const len = vx * vx + vy * vy;
      if (len > 0) {
        const t = Math.max(0, Math.min(1, ((x - p[0]) * vx + (y - p[1]) * vy) / len));
        const ex = p[0] + t * vx - x;
        const ey = p[1] + t * vy - y;
        if (ex * ex + ey * ey <= r2) return true;
      }
    }
  }
  return false;
}
