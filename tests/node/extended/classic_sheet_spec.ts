import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cellMaps,
  classicJson,
  classicLayout,
  gridCells,
  layoutCells,
} from "../../../sources/extended/classic-sheet.ts";
import type { ExtendedDocument } from "../../../sources/extended/format.ts";
import { makeRgba } from "../../../sources/extended/pixels.ts";

const none = { up: [], left: [], down: [], right: [] };
const doc = {
  format: "lpc-extended",
  version: 2,
  meta: {
    image: "a.png",
    size: { w: 10, h: 10 },
    cell: 64,
    bodyType: "male",
    generator: "test",
    camera: { view: "lpc" },
  },
  pieces: {
    body: { rect: [0, 0, 20, 40], at: [22, 22], pivot: [10, 40] },
  },
  frames: {},
  actions: {
    walk: {
      label: "Walk",
      loop: true,
      source: "lpc",
      ground: { down: [32, 62], right: [30, 62] },
      directions: {
        ...none,
        down: [
          { t: 125, layers: [{ p: "body" }] },
          { t: 125, layers: [{ p: "body", y: 1 }] },
        ],
        right: [{ t: 125, layers: [{ p: "body" }] }],
      },
    },
    fall_forward: {
      label: "Fall forward",
      loop: false,
      source: "extended",
      ground: { right: [30, 62] },
      directions: {
        ...none,
        right: [
          { t: 80, layers: [{ p: "body" }] },
          { t: 600, layers: [{ p: "body", r: 90 }], events: ["down"] },
        ],
      },
    },
  },
  credits: [],
} as unknown as ExtendedDocument;

test("classic layout: one row per action and direction, 128 px cells where frames leave the cell", () => {
  const all = classicLayout(doc, "all");
  assert.deepEqual(
    all.rows.map((r) => [r.action, r.dir, r.y, r.cell]),
    [
      ["walk", "down", 0, 64],
      ["walk", "right", 64, 64],
      ["fall_forward", "right", 128, 128],
    ],
  );
  assert.deepEqual(all.rows[2].offset, [32, 48]);
  assert.equal(all.width, 256);
  assert.equal(all.height, 256);
  const lpc = classicLayout(doc, "lpc");
  assert.equal(lpc.rows.length, 2);
  assert.equal(lpc.height, 128);
});

test("classic JSON: frames, animations, ground in the row's cell, camera and maps", () => {
  const layout = classicLayout(doc, "all");
  const json = classicJson(doc, layout, "all") as {
    meta: Record<string, unknown>;
    frames: Record<
      string,
      { frame: unknown; duration: number; events?: string[] }
    >;
    animations: Record<string, Record<string, unknown>>;
  };
  assert.deepEqual(json.frames.walk_down_1.frame, {
    x: 64,
    y: 0,
    w: 64,
    h: 64,
  });
  assert.deepEqual(json.frames.fall_forward_right_1, {
    frame: { x: 128, y: 128, w: 128, h: 128 },
    duration: 600,
    events: ["down"],
  });
  const fall = json.animations.fall_forward;
  assert.equal(fall.cell, 128);
  assert.equal(fall.loop, false);
  assert.deepEqual(fall.ground, { right: [62, 110] });
  assert.deepEqual(fall.directions, {
    right: {
      x: 0,
      y: 128,
      frames: ["fall_forward_right_0", "fall_forward_right_1"],
    },
  });
  assert.deepEqual(json.meta.camera, { view: "lpc" });
  assert.equal((json.meta.maps as { heightScale: number }).heightScale, 16);
});

test("classic JSON: a pose gone over carries its tilt, LPC's hurt by its frame names", () => {
  const tilted = {
    ...doc,
    actions: {
      hurt: {
        label: "Hurt",
        loop: false,
        source: "lpc",
        directions: {
          ...none,
          down: [0, 1, 2, 3, 4, 5].map(() => ({
            t: 100,
            layers: [{ p: "body" }],
          })),
        },
      },
      // the blast landing facing the camera: hurt 5 lying flat
      blast_land: {
        label: "Blast land",
        loop: false,
        source: "extended",
        directions: {
          ...none,
          down: [
            { t: 80, layers: [{ p: "body" }] },
            { t: 80, layers: [{ p: "body", y: -3 }], tilt: 90 },
          ],
        },
      },
    },
  } as unknown as ExtendedDocument;
  const json = classicJson(tilted, classicLayout(tilted, "all"), "all") as {
    frames: Record<string, { tilt?: number }>;
  };
  // the hurt row's frames are LPC's hurt_0..5: 4 on all fours, 5 lying
  assert.deepEqual(
    Object.entries(json.frames)
      .filter(([, f]) => f.tilt !== undefined)
      .map(([k, f]) => [k, f.tilt]),
    [
      ["hurt_down_4", 45],
      ["hurt_down_5", 90],
      ["blast_land_down_1", 90],
    ],
  );
});

test("cell maps: per cell, alpha kept, identical cells once", () => {
  const sheet = makeRgba(128, 64);
  for (const x0 of [0, 64])
    for (let y = 20; y < 40; y++)
      for (let x = 20; x < 40; x++)
        sheet.data.set([100, 80, 60, 255], (y * 128 + x0 + x) * 4);
  const { normal, height } = cellMaps(sheet, gridCells(128, 64));
  const at = (img: typeof normal, x: number, y: number) => [
    ...img.data.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4),
  ];
  assert.deepEqual(at(normal, 30, 30), at(normal, 94, 30));
  assert.equal(at(normal, 30, 30)[3], 255);
  assert.ok(at(height, 30, 30)[0] > 0);
  assert.deepEqual(at(normal, 5, 5), [0, 0, 0, 0]);
  assert.equal(layoutCells(classicLayout(doc, "all")).length, 5);
});
