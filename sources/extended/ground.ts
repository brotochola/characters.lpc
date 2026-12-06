// The floor line of a frame (`groundY` in the file): the cell row where the body meets the
// floor. Upright it is the feet (the action's ground point); lying it is the top of the drawn
// body (its depth on the floor is the rows below); a body going over sits in between by how
// far it has gone (`tilt`, 0 upright to 90 lying, which the definitions give per frame),
// towards the top of the pose it ends lying in.

import type { ExportedPiece, ExtendedLayer } from "./format.ts";
import type { Rgba } from "./pixels.ts";

/**
 * How far LPC's standard frames are from upright (degrees), by name, and the frame they go
 * to lying: only hurt goes over (4 on all fours with the head down, 5 lying face down);
 * buckling and kneeling stay upright. tools/extended/build_fall.py has the same table
 * (HURT_TILT).
 */
export const LPC_TILT: Readonly<
  Record<string, { tilt: number; lying: string } | undefined>
> = {
  hurt_4: { tilt: 45, lying: "hurt_5" },
  hurt_5: { tilt: 90, lying: "hurt_5" },
};

/**
 * The highest drawn row of a frame (the top edge of its highest opaque pixel, cell px),
 * with every layer transformed as drawn (`at + xy`, `r`, `sx`/`sy` around the pivot),
 * outside the cell too. Without `image` every pixel of a piece's rect counts as opaque.
 * Null when nothing is drawn.
 */
export function frameTop(
  layers: readonly ExtendedLayer[],
  pieces: Readonly<Record<string, ExportedPiece | undefined>>,
  image?: Rgba,
): number | null {
  let top = Infinity;
  for (const layer of layers) {
    const piece = pieces[layer.p];
    if (!piece || layer.a === 0) continue;
    const [rx, ry, w, h] = piece.rect;
    const [px, py] = piece.pivot;
    const th = ((layer.r ?? 0) * Math.PI) / 180;
    const sin = Math.sin(th);
    const cos = Math.cos(th);
    const sx = layer.sx ?? 1;
    const sy = layer.sy ?? 1;
    const ty = piece.at[1] + (layer.y ?? 0) + py;
    // half the height of a turned, scaled pixel
    const half = (Math.abs(sx * sin) + Math.abs(sy * cos)) / 2;
    for (let v = 0; v < h; v++) {
      for (let u = 0; u < w; u++) {
        if (image) {
          const x = rx + u;
          const y = ry + v;
          if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
          if (image.data[(y * image.width + x) * 4 + 3] === 0) continue;
        }
        const y =
          ty + (u + 0.5 - px) * sx * sin + (v + 0.5 - py) * sy * cos - half;
        if (y < top) top = y;
      }
    }
  }
  return top === Infinity ? null : top;
}

/**
 * `groundY` of a frame: `feet − (feet − top) × sin(tilt)`, two decimals. `feetY` is the
 * action's ground row (where the feet are, or stood while the body is in the air), `top`
 * the highest drawn row (`frameTop`) of the pose the body ends lying in; 0 tilt (or nothing
 * drawn) is the feet.
 */
export function groundYOf(
  feetY: number,
  tilt: number,
  top: number | null,
): number {
  if (!tilt || top === null) return feetY;
  const s = Math.sin((Math.min(90, Math.abs(tilt)) * Math.PI) / 180);
  return Math.round((feetY - (feetY - top) * s) * 100) / 100;
}
