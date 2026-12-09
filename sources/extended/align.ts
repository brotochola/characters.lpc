// Every frame rests on its anchor (the document's version 4). In every frame of every
// action, the point where the figure stands or lies is the action's `ground` point, so a
// game can switch action at any frame and nothing jumps: motion (a jump, a flight, a
// knock-back) is the game's code. LPC drew some frames off the floor (its jump in the air,
// a run's stride with both feet up, a climb's pull) and the generators drew lifts of their
// own (the blast's flight, a kick's hop); the export moves each such frame back onto the
// ground row. It is a translation of the drawing: no art is made.
//
// Where a frame rests is measured on the character's pixels: props are left out (a gun
// held low is not where the figure stands). A frame rests when some pixel is within
// `REST_TOLERANCE` of the row just above the ground line, so a foot drawn nearer the camera
// than the other (lower, in LPC's 3/4 view) still rests on the floor. A frame with no pixel
// there floats (or sank) and moves until its lowest row is that row.

import type { ExtendedLayer, Point, RectXYWH } from "./format.ts";
import { CELL, type Rgba } from "./pixels.ts";
import { eachTexel, VIEW } from "./texels.ts";

/** How close (px) a frame rests on its anchor: the alignment gate's tolerance. */
export const REST_TOLERANCE = 1;

/** A piece as a frame draws it: its pixels (`rect` inside `image`), rest position and pivot. */
export type DrawnPiece = {
  image: Rgba;
  rect: RectXYWH;
  at: Point;
  pivot: Point;
};

/**
 * The character's pixels in a frame, in cell coordinates: which rows hold one (indexed
 * from -CELL, the frame's VIEW-sized square) and the bounds (`bottom` and `right`
 * exclusive).
 */
export type Figure = {
  rows: Uint8Array;
  top: number;
  bottom: number;
  left: number;
  right: number;
};

/**
 * A piece is the character's when it was cut from a frame of the character (a part,
 * `<frame>.<part>`, or a frame stored whole under its own name); props are named by
 * themselves (`shotgun`, `phone_back`).
 */
export function isCharacterPiece(
  name: string,
  isFrame: (name: string) => boolean,
): boolean {
  return name.includes(".") || isFrame(name);
}

/** Where the character's pixels of `layers` are, or null when it draws none. */
export function figureOf(
  layers: readonly ExtendedLayer[],
  pieceOf: (name: string) => DrawnPiece | null,
  isCharacter: (name: string) => boolean,
): Figure | null {
  const rows = new Uint8Array(VIEW);
  let x0 = VIEW;
  let x1 = -1;
  for (const layer of layers) {
    if ((layer.a ?? 1) <= 0 || !isCharacter(layer.p)) continue;
    const piece = pieceOf(layer.p);
    if (!piece) continue;
    const { image, rect, at, pivot } = piece;
    const [rx, ry, w] = rect;
    const data = image.data;
    eachTexel(at, pivot, w, rect[3], layer, (pixel, texel) => {
      const tx = rx + (texel % w);
      const ty = ry + ((texel / w) | 0);
      if (data[(ty * image.width + tx) * 4 + 3] === 0) return;
      const x = pixel % VIEW;
      rows[(pixel / VIEW) | 0] = 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    });
  }
  if (x1 < 0) return null;
  const top = rows.indexOf(1);
  const bottom = rows.lastIndexOf(1) + 1;
  return {
    rows,
    top: top - CELL,
    bottom: bottom - CELL,
    left: x0 - CELL,
    right: x1 + 1 - CELL,
  };
}

/** Whether the figure has a pixel within `REST_TOLERANCE` of the row above `groundY`. */
function restsOn(figure: Figure, groundY: number): boolean {
  const row = groundY - 1 + CELL;
  for (let y = row - REST_TOLERANCE; y <= row + REST_TOLERANCE; y++)
    if (y >= 0 && y < VIEW && figure.rows[y]) return true;
  return false;
}

/**
 * How far (px, down) the frame must move to rest on the ground line `groundY`: 0 when it
 * rests, or has no figure; otherwise what puts its lowest row on the row above the line
 * (negative for a figure drawn wholly below it). A figure that spans the line with a gap
 * there is left as it is (the gate reports it).
 */
export function restShift(figure: Figure | null, groundY: number): number {
  if (!figure || restsOn(figure, groundY)) return 0;
  const lowest = figure.bottom - 1;
  if (lowest < groundY - 1 || figure.top > groundY - 1)
    return groundY - 1 - lowest;
  return 0;
}

/**
 * The alignment gate: why a frame does not rest on its anchor (`ground`), or null. Its
 * figure must have a pixel within `REST_TOLERANCE` of the row above the ground line, and
 * span the anchor's column within it.
 */
export function alignmentFault(
  figure: Figure | null,
  [groundX, groundY]: Point,
): string | null {
  if (!figure) return null;
  if (!restsOn(figure, groundY))
    return `rows ${figure.top}..${figure.bottom - 1}, not on the ground row ${groundY - 1}`;
  if (
    figure.left > groundX + REST_TOLERANCE ||
    figure.right < groundX - REST_TOLERANCE
  )
    return `columns ${figure.left}..${figure.right - 1}, not over the anchor ${groundX}`;
  return null;
}

/** `layers` moved down by `shift` px (the same layers when it is 0). */
export function shiftLayers(
  layers: ExtendedLayer[],
  shift: number,
): ExtendedLayer[] {
  if (shift === 0) return layers;
  return layers.map(({ y = 0, ...rest }) =>
    y + shift === 0 ? rest : { ...rest, y: y + shift },
  );
}
