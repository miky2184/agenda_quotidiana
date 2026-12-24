import { getStroke } from 'perfect-freehand';
import { z } from 'zod';

/**
 * Schizzi Apple Pencil: tratti in coordinate logiche (larghezza fissa 1000) disegnati con perfect-freehand.
 * L'anteprima SVG si genera qui dai tratti validati (mai SVG arrivato dal client).
 * Opzioni dei tratti allineate con client/src/sketch/strokes.ts.
 */
export const SKETCH_WIDTH = 1000;
export const SKETCH_MIN_HEIGHT = 300;
export const SKETCH_MAX_HEIGHT = 3000;
const MAX_STROKES = 3000;
const MAX_POINTS = 6000;
const MAX_TOTAL_POINTS = 250_000;

/**
 * Punto [x, y, pressione?]. Tollerante con i dati della penna: coordinate fuori dalla tela
 * (tratto che sconfina) e pressioni oltre 1 vengono riportate nei limiti, un `null` finale si scarta.
 * Si rifiuta solo ciò che non è numerico.
 */
const clampTo = (v: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, v)) * 10) / 10;
const point = z
  .array(z.number().finite().nullable())
  .min(2)
  .max(3)
  .refine((p) => p[0] != null && p[1] != null, 'Punto non valido')
  .transform((p): [number, number] | [number, number, number] => {
    const x = clampTo(p[0]!, 0, SKETCH_WIDTH);
    const y = clampTo(p[1]!, 0, SKETCH_MAX_HEIGHT);
    return p[2] == null ? [x, y] : [x, y, Math.round(Math.min(1, Math.max(0, p[2])) * 100) / 100];
  });

export const strokeSchema = z.object({
  tool: z.enum(['pen', 'highlighter']),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  size: z.number().min(1).max(60),
  /** true per penna con pressione reale (Apple Pencil), false per dito/mouse. */
  pressure: z.boolean().optional(),
  points: z.array(point).min(1).max(MAX_POINTS),
});

export const sketchDataSchema = z
  .object({
    width: z.literal(SKETCH_WIDTH),
    height: z.number().int().min(SKETCH_MIN_HEIGHT).max(SKETCH_MAX_HEIGHT),
    strokes: z.array(strokeSchema).max(MAX_STROKES),
  })
  .refine((d) => d.strokes.reduce((n, s) => n + s.points.length, 0) <= MAX_TOTAL_POINTS, { message: 'Schizzo troppo complesso' });

export type SketchData = z.infer<typeof sketchDataSchema>;
export type SketchStroke = z.infer<typeof strokeSchema>;

export function strokeOptions(s: SketchStroke) {
  return s.tool === 'highlighter'
    ? { size: s.size, thinning: 0, smoothing: 0.6, streamline: 0.5, simulatePressure: false, last: true }
    : { size: s.size, thinning: 0.6, smoothing: 0.5, streamline: 0.5, simulatePressure: !s.pressure, last: true };
}

const r = (n: number) => Math.round(n * 10) / 10;

/** Contorno chiuso di un tratto come path SVG (curve quadratiche tra i punti medi). */
export function strokePath(outline: number[][]): string {
  if (!outline.length) return '';
  const [first, ...rest] = outline;
  let d = `M${r(first![0]!)} ${r(first![1]!)}`;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    const b = rest[(i + 1) % rest.length]!;
    d += `Q${r(a[0]!)} ${r(a[1]!)} ${r((a[0]! + b[0]!) / 2)} ${r((a[1]! + b[1]!) / 2)}`;
  }
  return `${d}Z`;
}

/** Anteprima SVG (sfondo trasparente: in pagina compare sopra il foglio a puntini). */
export function renderSketchSvg(data: SketchData): string {
  const paths = data.strokes
    .map((s) => {
      const d = strokePath(getStroke(s.points as number[][], strokeOptions(s)));
      if (!d) return '';
      const opacity = s.tool === 'highlighter' ? ' fill-opacity="0.35"' : '';
      return `<path d="${d}" fill="${s.color.toLowerCase()}"${opacity}/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${data.width} ${data.height}" width="${data.width}" height="${data.height}">${paths}</svg>`;
}
