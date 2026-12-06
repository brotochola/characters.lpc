import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toFileDocument } from "../../../sources/extended/document.ts";
import { frameTop, groundYOf } from "../../../sources/extended/ground.ts";
import {
  EXTENDED_FORMAT_VERSION,
  resolveExtendedDocument,
  type ExtendedDocument,
} from "../../../sources/extended/format.ts";

const none = { up: [], left: [], down: [], right: [] };
const doc = {
  format: "lpc-extended",
  version: 2,
  meta: {
    image: "a.png",
    size: { w: 1, h: 1 },
    cell: 64,
    bodyType: "male",
    generator: "t",
  },
  pieces: {},
  frames: {
    walk_down_0: [{ p: "walk_down_0.body" }],
    walk_down_1: [{ p: "walk_down_1.body" }, { p: "walk_down_1.head" }],
  },
  actions: {
    shoot: {
      label: "Shoot",
      loop: false,
      source: "extended",
      directions: {
        ...none,
        down: [
          // the same drawing as LPC's walk_down_1: shares its frame
          {
            t: 60,
            layers: [{ p: "walk_down_1.body" }, { p: "walk_down_1.head" }],
          },
          {
            t: 80,
            layers: [{ y: 1, p: "gun", x: 2 }],
            points: { muzzle: [50, 30] },
            events: ["fire"],
          },
          // same layers and points as the previous step (keys in another order)
          {
            t: 90,
            layers: [{ p: "gun", x: 2, y: 1 }],
            points: { muzzle: [50, 30] },
          },
        ],
      },
    },
    walk: {
      label: "Walk",
      loop: true,
      source: "lpc",
      directions: {
        ...none,
        down: [
          {
            t: 125,
            layers: [{ p: "walk_down_1.body" }, { p: "walk_down_1.head" }],
          },
        ],
      },
    },
  },
  credits: [],
} as unknown as ExtendedDocument;

test("version 3: frames once, LPC names first, actions as steps", () => {
  const file = toFileDocument(doc);
  assert.equal(file.version, EXTENDED_FORMAT_VERSION);
  assert.equal(EXTENDED_FORMAT_VERSION, 3);
  assert.deepEqual(Object.keys(file.frames), [
    "walk_down_0",
    "walk_down_1",
    "shoot_down_1",
  ]);
  assert.deepEqual(file.frames.shoot_down_1, {
    layers: [{ p: "gun", x: 2, y: 1 }],
    points: { muzzle: [50, 30] },
    groundY: 62,
  });
  assert.deepEqual(file.actions.shoot.directions.down, [
    { f: "walk_down_1", t: 60 },
    { f: "shoot_down_1", t: 80, events: ["fire"] },
    { f: "shoot_down_1", t: 90 },
  ]);
  assert.deepEqual(file.actions.walk.directions.down, [
    { f: "walk_down_1", t: 125 },
  ]);
});

test("readers resolve version 3 and still read version 2", () => {
  const resolved = resolveExtendedDocument(
    JSON.parse(JSON.stringify(toFileDocument(doc))),
  );
  const steps = resolved.actions.shoot.directions.down;
  assert.deepEqual(steps[1], {
    t: 80,
    layers: [{ p: "gun", x: 2, y: 1 }],
    points: { muzzle: [50, 30] },
    events: ["fire"],
  });
  assert.deepEqual(resolved.frames.walk_down_0, [{ p: "walk_down_0.body" }]);
  // a v2 file (frames inline) passes as it is
  const v2 = resolveExtendedDocument(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(v2.actions, JSON.parse(JSON.stringify(doc.actions)));
  assert.throws(
    () =>
      resolveExtendedDocument({
        ...doc,
        frames: {},
        actions: { a: { directions: { down: [{ f: "nope", t: 1 }] } } },
      }),
    /unknown frame nope/,
  );
});

test("the Pixi reader resolves version 3 the same way", () => {
  const html = readFileSync(
    new URL("../../../tools/extended-viewer/index.html", import.meta.url),
    "utf8",
  );
  const start = html.indexOf("function resolveDocument(file)");
  const end = html.indexOf("/** The files of a ZIP", start);
  const resolveDocument = new Function(
    `${html.slice(start, end)}; return resolveDocument;`,
  )() as (file: unknown) => unknown;
  const file = JSON.parse(JSON.stringify(toFileDocument(doc)));
  assert.deepEqual(
    JSON.parse(JSON.stringify(resolveDocument(file))),
    JSON.parse(JSON.stringify(resolveExtendedDocument(file))),
  );
});

test("groundY: the feet upright, the body's top lying, in between going over", () => {
  // a 4x2 piece whose top row is transparent: drawn at y 50, its top pixel is row 51
  const data = new Uint8ClampedArray(4 * 2 * 4);
  for (let i = 4; i < 8; i++) data[i * 4 + 3] = 255;
  const image = { width: 4, height: 2, data };
  const pieces = {
    bar: { rect: [0, 0, 4, 2], at: [30, 50], pivot: [2, 1] },
  } as unknown as ExtendedDocument["pieces"];
  assert.equal(frameTop([{ p: "bar" }], pieces, image), 51);
  // without pixels the rect counts; moved, and turned a quarter turn around its pivot
  assert.equal(frameTop([{ p: "bar", y: -2 }], pieces), 48);
  assert.ok(Math.abs(frameTop([{ p: "bar", r: 90 }], pieces)! - 49) < 1e-9);
  assert.equal(frameTop([{ p: "nope" }], pieces), null);
  assert.equal(groundYOf(62, 0, 30), 62);
  assert.equal(groundYOf(62, 90, 30), 30);
  assert.equal(groundYOf(62, 30, 30), 46);
  const lying = {
    ...doc,
    pieces,
    frames: { hurt_5: [{ p: "bar" }] },
    actions: {
      fall: {
        label: "Fall",
        loop: false,
        source: "extended",
        directions: {
          ...none,
          down: [
            { t: 1, layers: [{ p: "bar", y: -10 }], tilt: 30 },
            { t: 1, layers: [{ p: "bar" }], tilt: 90 },
          ],
          // the same drawing upright elsewhere: a conflict, the first value kept
          up: [{ t: 1, layers: [{ p: "bar" }], tilt: 0 }],
        },
      },
    },
  } as unknown as ExtendedDocument;
  const conflicts: string[] = [];
  const file = toFileDocument(lying, { image, conflicts });
  // LPC's hurt_5 lies (LPC_TILT): its top; the tilt itself is not written
  assert.deepEqual(file.frames.hurt_5, { layers: [{ p: "bar" }], groundY: 51 });
  // going over: towards the top of the pose the action ends lying in (its last frame)
  assert.equal(file.frames.fall_down_0.groundY, 56.5);
  assert.equal("tilt" in file.frames.fall_down_0, false);
  assert.deepEqual(conflicts, ["hurt_5: groundY 51, fall_up_0 wants 62"]);
});
