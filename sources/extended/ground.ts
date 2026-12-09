// How a frame's pose meets the floor. Every frame rests on the action's ground point
// (`align.ts`), and upright a pixel's height above that point is its height above the
// floor. A pose turned in the screen plane as one image (every layer the same turn: the
// generated falls, deaths and blasts lying sideways) keeps that rule and says its `turn`:
// resting on the anchor, it meets the floor on the ground row. A pose gone over away from
// the camera (LPC's hurt drawn lying, the blast landing facing the camera) has a `tilt`:
// 0 upright to 90 lying, and its rows above the floor point are partly floor behind it
// (see `ExtendedFileFrame`).

import type { ExtendedLayer } from "./format.ts";

/**
 * How far LPC's standard frames have gone over away from the camera (degrees), by name: only
 * hurt goes over (4 on all fours with the head down, 5 lying face down); buckling and
 * kneeling stay upright. tools/extended/build_fall.py has the same table (HURT_TILT).
 */
export const LPC_TILT: Readonly<Record<string, number | undefined>> = {
  hurt_4: 45,
  hurt_5: 90,
};

/**
 * The turn (degrees) every layer of a frame shares, when it is not a whole turn: the frame
 * is a drawing turned in the screen plane as one image, around one pivot. Null when the
 * layers turn differently, or not at all (a multiple of 360).
 */
export function sharedTurn(layers: readonly ExtendedLayer[]): number | null {
  if (layers.length === 0) return null;
  const r = layers[0].r ?? 0;
  if (layers.some((l) => (l.r ?? 0) !== r)) return null;
  return r % 360 === 0 ? null : r;
}
