import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SHADOW_FROM_CAMERA_DEGREES,
  shadowFromCamera,
  toFileDocument,
} from "../../../sources/extended/document.ts";
import { sharedTurn } from "../../../sources/extended/ground.ts";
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

test("version 4: frames once, LPC names first, actions as steps", () => {
  const file = toFileDocument(doc);
  assert.equal(file.version, EXTENDED_FORMAT_VERSION);
  assert.equal(EXTENDED_FORMAT_VERSION, 4);
  assert.deepEqual(Object.keys(file.frames), [
    "walk_down_0",
    "walk_down_1",
    "shoot_down_1",
  ]);
  assert.deepEqual(file.frames.shoot_down_1, {
    layers: [{ p: "gun", x: 2, y: 1 }],
    points: { muzzle: [50, 30] },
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

test("readers resolve version 4 and still read version 2", () => {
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

test("the Pixi reader resolves version 4 the same way", () => {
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

test("tilt: LPC's hurt frames by name, the definitions' own, conflicts reported", () => {
  const lying = {
    ...doc,
    frames: {
      hurt_3: [{ p: "hurt_3" }],
      hurt_4: [{ p: "hurt_4" }],
      hurt_5: [{ p: "hurt_5" }],
    },
    actions: {
      fall: {
        label: "Fall",
        loop: false,
        source: "extended",
        directions: {
          ...none,
          down: [
            // a definition's own frame gone over (the blast landing: lying flat)
            { t: 1, layers: [{ p: "stand", y: -3 }], tilt: 90 },
            // LPC's hurt_5 again, its tilt said: the same frame
            { t: 1, layers: [{ p: "hurt_5" }], tilt: 90 },
            // turned in the screen plane (lying sideways): no tilt, a turn
            { t: 1, layers: [{ p: "stand", r: 90 }], turn: 90 },
          ],
          // the same drawing with another tilt or turn: a conflict, the first value kept
          up: [{ t: 1, layers: [{ p: "hurt_4" }], tilt: 90 }],
          right: [{ t: 1, layers: [{ p: "stand", r: 90 }] }],
        },
      },
      hurt: {
        label: "Hurt",
        loop: false,
        source: "lpc",
        directions: {
          ...none,
          // LPC's own action gives no tilt: its frames keep theirs
          down: [{ t: 1, layers: [{ p: "hurt_5" }] }],
        },
      },
    },
  } as unknown as ExtendedDocument;
  const conflicts: string[] = [];
  const file = toFileDocument(lying, { conflicts });
  assert.deepEqual(file.frames.hurt_3, { layers: [{ p: "hurt_3" }] });
  // lying (a tilt or a turn of 45 degrees or more): cast as the camera sees it
  const fromCamera = { shadow: { view: "fromCamera" } };
  assert.deepEqual(file.frames.hurt_4, { layers: [{ p: "hurt_4" }], tilt: 45, ...fromCamera });
  assert.deepEqual(file.frames.hurt_5, { layers: [{ p: "hurt_5" }], tilt: 90, ...fromCamera });
  assert.deepEqual(file.frames.fall_down_0, {
    layers: [{ p: "stand", y: -3 }],
    tilt: 90,
    ...fromCamera,
  });
  assert.equal(file.actions.fall.directions.down[1].f, "hurt_5");
  assert.deepEqual(file.frames.fall_down_2, {
    layers: [{ p: "stand", r: 90 }],
    turn: 90,
    ...fromCamera,
  });
  assert.equal(file.actions.hurt.directions.down[0].f, "hurt_5");
  assert.deepEqual(conflicts, [
    "hurt_4: tilt 45, fall_up_0 wants 90",
    "fall_down_2: turn 90, fall_right_0 wants 0",
  ]);
  // readers keep them
  const resolved = resolveExtendedDocument(JSON.parse(JSON.stringify(file)));
  assert.equal(resolved.actions.fall.directions.down[0].tilt, 90);
  assert.equal(resolved.actions.fall.directions.down[0].turn, undefined);
  assert.equal(resolved.actions.fall.directions.down[2].tilt, undefined);
  assert.equal(resolved.actions.fall.directions.down[2].turn, 90);
  assert.equal(resolved.actions.hurt.directions.down[0].tilt, 90);
});

test("sharedTurn: the whole drawing turned in the screen plane", () => {
  assert.equal(sharedTurn([]), null);
  assert.equal(sharedTurn([{ p: "a" }, { p: "b" }]), null);
  assert.equal(
    sharedTurn([
      { p: "a", r: 30 },
      { p: "b", r: 30 },
    ]),
    30,
  );
  assert.equal(sharedTurn([{ p: "a", r: -90, sx: -1 }]), -90);
  // one layer turned on its own (a swung limb) is not the whole drawing turned
  assert.equal(sharedTurn([{ p: "a", r: 20 }, { p: "b" }]), null);
  assert.equal(
    sharedTurn([
      { p: "a", r: 360 },
      { p: "b", r: 360 },
    ]),
    null,
  );
  assert.equal(sharedTurn([{ p: "a", r: -720 }]), null);
});

test("shadowFromCamera: a tilt or a turn either way of 45 degrees or more lies on the floor", () => {
  assert.equal(SHADOW_FROM_CAMERA_DEGREES, 45);
  for (const [tilt, turn] of [[45, 0], [90, 0], [0, 45], [0, -45], [0, 90], [0, -90], [0, 180], [0, 315], [0, -270]])
    assert.equal(shadowFromCamera(tilt, turn), true, `tilt ${tilt}, turn ${turn}`);
  for (const [tilt, turn] of [[0, 0], [44, 0], [0, 44], [0, -44], [0, 360], [0, 330], [0, -720]])
    assert.equal(shadowFromCamera(tilt, turn), false, `tilt ${tilt}, turn ${turn}`);
});
