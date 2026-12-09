import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alignmentFault,
  figureOf,
  isCharacterPiece,
  restShift,
  shiftLayers,
  type DrawnPiece,
} from "../../../sources/extended/align.ts";
import type { ExtendedLayer } from "../../../sources/extended/format.ts";
import { makeRgba, type Rgba } from "../../../sources/extended/pixels.ts";

/** A `w`x`h` opaque piece resting at `at` (pivot at its centre). */
function block(at: [number, number], w: number, h: number): DrawnPiece {
  const image: Rgba = makeRgba(w, h);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  return { image, rect: [0, 0, w, h], at, pivot: [w / 2, h / 2] };
}

const isFrame = (name: string): boolean => name === "hurt_5";
const isCharacter = (name: string): boolean => isCharacterPiece(name, isFrame);

function figure(pieces: Record<string, DrawnPiece>, layers: ExtendedLayer[]) {
  return figureOf(layers, (n) => pieces[n] ?? null, isCharacter);
}

test("a piece is the character's when it was cut from a frame of it; props are not", () => {
  assert.equal(isCharacter("walk_down_1.lower"), true);
  assert.equal(isCharacter("hurt_5"), true, "a frame stored whole");
  assert.equal(isCharacter("shotgun"), false);
});

test("a figure rests when a pixel is within a pixel of the row above the ground line", () => {
  // legs from row 30 to 61: on the ground line (62)
  const pieces = {
    "a.legs": block([24, 30], 16, 32),
    gun: block([40, 60], 10, 4),
  };
  const standing = figure(pieces, [{ p: "a.legs" }]);
  assert.deepEqual(
    [standing!.top, standing!.bottom, standing!.left, standing!.right],
    [30, 62, 24, 40],
  );
  assert.equal(restShift(standing, 62), 0);
  assert.equal(alignmentFault(standing, [32, 62]), null);
  // a foot drawn nearer the camera (lower, LPC's 3/4 view) still rests
  assert.equal(restShift(figure(pieces, [{ p: "a.legs", y: 3 }]), 62), 0);
  // one pixel up or down is within the tolerance
  assert.equal(restShift(figure(pieces, [{ p: "a.legs", y: -1 }]), 62), 0);
  // lifted 6 px (a jump in the air): moved down 6
  const lifted = figure(pieces, [{ p: "a.legs", y: -6 }]);
  assert.equal(restShift(lifted, 62), 6);
  assert.match(alignmentFault(lifted, [32, 62])!, /not on the ground row 61/);
  // drawn wholly below the line (a slide towards the camera): moved up
  assert.equal(restShift(figure(pieces, [{ p: "a.legs", y: 40 }]), 62), -40);
  // a prop does not hold the figure up: the gun reaches the row, the legs float
  assert.equal(
    restShift(figure(pieces, [{ p: "a.legs", y: -6 }, { p: "gun" }]), 62),
    6,
  );
  // nothing of the character: nothing to move
  assert.equal(figure(pieces, [{ p: "gun" }]), null);
  assert.equal(restShift(null, 62), 0);
  assert.equal(alignmentFault(null, [32, 62]), null);
});

test("a figure spanning the ground line with a gap there is not moved, and the gate reports it", () => {
  const pieces = {
    "a.top": block([24, 30], 16, 20),
    "a.low": block([24, 66], 16, 4),
  };
  const split = figure(pieces, [{ p: "a.top" }, { p: "a.low" }]);
  assert.equal(restShift(split, 62), 0);
  assert.notEqual(alignmentFault(split, [32, 62]), null);
});

test("a turned layer is measured where it is drawn", () => {
  // a 32 px tall body turned a quarter turn around its feet lies along the floor
  const body = block([28, 30], 8, 32);
  body.pivot = [4, 32];
  const lying = figure({ "a.body": body }, [{ p: "a.body", r: -90 }]);
  assert.deepEqual(
    [lying!.top, lying!.bottom, lying!.left, lying!.right],
    [58, 66, 0, 32],
  );
  assert.equal(restShift(lying, 62), 0);
});

test("the gate wants the figure over the anchor's column", () => {
  const pieces = { "a.legs": block([4, 30], 12, 32) };
  const aside = figure(pieces, [{ p: "a.legs" }]);
  assert.match(alignmentFault(aside, [32, 62])!, /not over the anchor 32/);
  assert.equal(alignmentFault(aside, [17, 62]), null, "within a pixel");
});

test("shiftLayers moves every layer, dropping a y that comes back to 0", () => {
  const layers: ExtendedLayer[] = [{ p: "a" }, { p: "b", y: -4, r: 10 }];
  assert.equal(shiftLayers(layers, 0), layers);
  assert.deepEqual(shiftLayers(layers, 4), [
    { p: "a", y: 4 },
    { p: "b", r: 10 },
  ]);
});
