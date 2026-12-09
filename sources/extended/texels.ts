// Which texel of a piece each pixel of a frame shows: the drawing rule every reader
// follows (`format.ts`), nearest, as a canvas without smoothing draws it. The atlas uses it
// to rebuild frames (what shows through a head) and the alignment to find where a frame
// rests (`align.ts`).

import type { ExtendedLayer, Point, RectXYWH } from "./format.ts";
import { CELL } from "./pixels.ts";

/** A frame drawn whole: the cell in the middle of a square three cells wide. */
export const VIEW = CELL * 3;

/**
 * Every pixel of a VIEW-sized frame that `layer` covers with the `w`x`h` image resting
 * at `at` (pivot relative to it), and the texel it takes, nearest, as a canvas
 * without smoothing draws it.
 */
export function eachTexel(
  at: Point,
  pivot: Point,
  w: number,
  h: number,
  layer: ExtendedLayer,
  visit: (pixel: number, texel: number) => void,
  /** Only the pixels inside this rect of the frame. */
  clip: RectXYWH = [0, 0, VIEW, VIEW],
): void {
  const r = ((layer.r ?? 0) * Math.PI) / 180;
  const sx = layer.sx ?? 1;
  const sy = layer.sy ?? 1;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const pvx = at[0] + pivot[0] + (layer.x ?? 0) + CELL;
  const pvy = at[1] + pivot[1] + (layer.y ?? 0) + CELL;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [u, v] of [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h],
  ]) {
    const lx = (u - pivot[0]) * sx;
    const ly = (v - pivot[1]) * sy;
    const X = pvx + lx * cos - ly * sin;
    const Y = pvy + lx * sin + ly * cos;
    x0 = Math.min(x0, X);
    y0 = Math.min(y0, Y);
    x1 = Math.max(x1, X);
    y1 = Math.max(y1, Y);
  }
  const top = Math.max(clip[1], Math.floor(y0) - 1);
  const bottom = Math.min(clip[1] + clip[3], Math.ceil(y1) + 1);
  const left = Math.max(clip[0], Math.floor(x0) - 1);
  const right = Math.min(clip[0] + clip[2], Math.ceil(x1) + 1);
  for (let Y = top; Y < bottom; Y++) {
    for (let X = left; X < right; X++) {
      const dx = X + 0.5 - pvx;
      const dy = Y + 0.5 - pvy;
      const u = Math.floor((dx * cos + dy * sin) / sx + pivot[0] + 1e-9);
      const v = Math.floor((-dx * sin + dy * cos) / sy + pivot[1] + 1e-9);
      if (u >= 0 && v >= 0 && u < w && v < h) visit(Y * VIEW + X, v * w + u);
    }
  }
}
