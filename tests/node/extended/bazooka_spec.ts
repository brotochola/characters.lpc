import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type {
  ExtendedDefinition,
  ExtendedFrame,
  ExtendedLayer,
} from "../../../sources/extended/format.ts";
import { EXTENDED_DEFINITIONS } from "../../../sources/extended/build.ts";

const DEFINITIONS = new URL(
  "../../../sources/extended/definitions/",
  import.meta.url,
);
const load = (name: string): ExtendedDefinition =>
  JSON.parse(
    readFileSync(new URL(name, DEFINITIONS), "utf8"),
  ) as ExtendedDefinition;
const def = load("bazooka.json");

const DIRS = ["up", "left", "down", "right"] as const;
const IDS: Record<string, [string, number, boolean]> = {
  bazooka_walk: ["Bazooka walk", 8, true],
  bazooka_run: ["Bazooka run", 8, true],
  bazooka_shoot: ["Bazooka shoot", 6, false],
  bazooka_aim: ["Bazooka aim", 2, true],
  bazooka_aim_walk: ["Bazooka aim walk", 8, true],
  bazooka_aim_back: ["Bazooka aim walk backwards", 8, true],
  bazooka_raise: ["Bazooka raise", 4, false],
  bazooka_lower: ["Bazooka lower", 4, false],
};

const frames = (bt: string, id: string, d: string): ExtendedFrame[] =>
  def.bodyTypes[bt].actions[id].directions[d as (typeof DIRS)[number]];
const isProp = (p: string): boolean => Boolean(def.props.pieces[p]);
const tube = (f: ExtendedFrame): ExtendedLayer[] =>
  f.layers.filter((l) => isProp(l.p) && !l.p.includes("blast"));

/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(url: URL): [number, number] {
  const bytes = readFileSync(url);
  assert.equal(bytes.toString("latin1", 12, 16), "IHDR");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

test("bazooka: registered, its actions labelled, none baked", () => {
  const entry = EXTENDED_DEFINITIONS.find((d) => d.id === "bazooka");
  assert.ok(entry);
  assert.deepEqual(entry.bodyTypes, ["male", "female"]);
  assert.equal(def.id, "bazooka");
  assert.equal(def.generatedBy, "tools/extended/build_bazooka.py");
  assert.deepEqual(
    def.actions,
    Object.entries(IDS).map(([id, [label]]) => ({ id, label, bake: false })),
  );
  assert.deepEqual(Object.keys(def.bodyTypes).sort(), ["female", "male"]);
  // the arms are cut with the weapons' arm masks
  assert.deepEqual(def.maskReference, load("m16.json").maskReference);
});

test("bazooka: the props are inside its PNG and credited", () => {
  assert.equal(def.props.image, "extended/bazooka.png");
  const [w, h] = pngSize(
    new URL(`../../../spritesheets/${def.props.image}`, import.meta.url),
  );
  for (const [name, { rect }] of Object.entries(def.props.pieces)) {
    assert.match(name, /^bazooka(_|$)/, name);
    const [x, y, rw, rh] = rect;
    assert.ok(x >= 0 && y >= 0 && x + rw <= w && y + rh <= h, name);
  }
  for (const name of ["bazooka", "bazooka_front", "bazooka_back"]) {
    assert.ok(def.props.pieces[name], name);
  }
  assert.equal(def.props.credits.length, 1);
  const [credit] = def.props.credits;
  assert.equal(credit.file, "extended/bazooka");
  assert.deepEqual(credit.authors, ["brotochola"]);
  assert.deepEqual(credit.licenses, ["CC-BY-SA 3.0", "GPL 3.0"]);
  assert.ok(credit.urls[0].includes("brotochola/characters.lpc"));
  assert.match(credit.notes, /extended actions/);
});

test("bazooka: every layer draws a known piece, shared names keep one recipe", () => {
  const others = readdirSync(DEFINITIONS)
    .filter((f) => f.endsWith(".json") && f !== "bazooka.json")
    .map(load);
  for (const [bt, { pieces, actions }] of Object.entries(def.bodyTypes)) {
    assert.deepEqual(Object.keys(actions), Object.keys(IDS));
    const used = new Set<string>();
    for (const [id, [label, n, loop]] of Object.entries(IDS)) {
      assert.equal(actions[id].label, label);
      assert.equal(actions[id].loop, loop, `${bt} ${id}`);
      assert.deepEqual(Object.keys(actions[id].directions), [...DIRS]);
      for (const d of DIRS) {
        const seq = frames(bt, id, d);
        assert.equal(seq.length, n, `${bt} ${id} ${d}`);
        for (const f of seq) {
          assert.ok(f.t > 0);
          // the tube in every frame, with both its ends
          assert.equal(tube(f).length, 1, `${bt} ${id} ${d}`);
          assert.ok(f.points?.muzzle && f.points.backblast, `${bt} ${id} ${d}`);
          for (const l of f.layers) {
            assert.ok(pieces[l.p] || isProp(l.p), `${bt} ${id} ${d}: ${l.p}`);
            if (pieces[l.p]) used.add(l.p);
          }
        }
      }
    }
    assert.deepEqual(Object.keys(pieces).sort(), [...used].sort());
    // the weapons share their poses: a piece name means the same cut everywhere
    for (const [name, recipe] of Object.entries(pieces)) {
      for (const other of others) {
        const theirs = other.bodyTypes[bt]?.pieces[name];
        if (theirs) assert.deepEqual(recipe, theirs, `${name} (${other.id})`);
      }
    }
  }
});

test("bazooka: from the side, aimed with the rifles' pose", () => {
  // the same cut-up body as an M16 aimed from the side (LPC's archer after
  // the release, the running near arm glued at its shoulder, the fists drawn
  // again over the weapon), with the tube instead of the rifle
  const m16 = load("m16.json");
  for (const bt of Object.keys(def.bodyTypes)) {
    for (const d of ["left", "right"] as const) {
      const body = (layers: ExtendedLayer[], props: Record<string, unknown>) =>
        layers.filter((l) => !props[l.p]);
      const rifle = m16.bodyTypes[bt].actions.m16_aim.directions[d][0];
      assert.deepEqual(
        body(frames(bt, "bazooka_aim", d)[0].layers, def.props.pieces),
        body(rifle.layers, m16.props.pieces),
        `${bt} ${d}`,
      );
      const near = rifle.layers.find((l) => l.p.endsWith(".aim-near"))!;
      assert.equal(near.p, `run_${d}_7.aim-near`);
      assert.deepEqual(
        def.bodyTypes[bt].pieces[near.p],
        m16.bodyTypes[bt].pieces[near.p],
      );
    }
  }
});

test("bazooka: aim, shoot, raise and lower meet on the same frame", () => {
  for (const bt of Object.keys(def.bodyTypes)) {
    for (const d of DIRS) {
      const aim = frames(bt, "bazooka_aim", d);
      const shoot = frames(bt, "bazooka_shoot", d);
      const raise = frames(bt, "bazooka_raise", d);
      const lower = frames(bt, "bazooka_lower", d);
      const walk = frames(bt, "bazooka_aim_walk", d);
      // aiming breathes: everything but the legs a pixel lower
      assert.equal(aim[1].points!.muzzle[1], aim[0].points!.muzzle[1] + 1);
      // the shot starts on the aim, pixel for pixel, and fires once
      assert.deepEqual(shoot[0].layers, aim[0].layers, `${bt} ${d}`);
      assert.deepEqual(shoot[0].points, aim[0].points);
      assert.deepEqual(
        shoot.flatMap((f, i) => (f.events?.includes("fire") ? [i] : [])),
        [1],
      );
      assert.deepEqual(
        shoot.flatMap((f) => f.events ?? []),
        ["fire"],
      );
      // the backblast cloud on the fire frame, then the tube settles where it was
      assert.ok(shoot[1].layers.some((l) => /^bazooka_blast/.test(l.p)));
      assert.notDeepEqual(shoot[1].points!.muzzle, aim[0].points!.muzzle);
      assert.deepEqual(shoot[5].layers, aim[0].layers);
      // the rear end is behind the muzzle (from the side, along the tube)
      const [mx, my] = aim[0].points!.muzzle;
      const [rx, ry] = aim[0].points!.backblast;
      if (d === "right") assert.ok(mx - rx > 30);
      if (d === "left") assert.ok(rx - mx > 30);
      if (d === "down") assert.ok(ry < my);
      if (d === "up") assert.ok(ry > my);
      // raise: from the carry's pose to the aim's first frame exactly; lower: back
      assert.deepEqual(raise[3].layers, aim[0].layers);
      assert.deepEqual(raise[3].points, aim[0].points);
      assert.deepEqual(lower[0].layers, aim[0].layers);
      assert.deepEqual(
        lower.map((f) => f.layers).reverse(),
        raise.map((f) => f.layers),
      );
      assert.deepEqual(raise[3].events, ["ready"]);
      assert.deepEqual(lower[3].events, ["lowered"]);
      for (const f of [...raise.slice(0, 3), ...lower.slice(0, 3)]) {
        assert.equal(f.events, undefined);
        assert.ok(f.t >= 80 && f.t <= 100);
      }
      // the carry is the walk's, on LPC's standing legs
      const legs = (f: ExtendedFrame) =>
        f.layers.find((l) => /\.lower$/.test(l.p))?.p;
      assert.equal(legs(raise[0]), `walk_${d}_0.lower`);
      assert.equal(
        tube(raise[0])[0].p,
        tube(frames(bt, "bazooka_walk", d)[0])[0].p,
      );
      // aiming while walking: the same tube over LPC's walk legs
      assert.deepEqual(
        walk.map((f) => legs(f)),
        [1, 2, 3, 4, 5, 6, 7, 8].map((f) => `walk_${d}_${f}.lower`),
      );
      assert.deepEqual(frames(bt, "bazooka_aim_back", d), [...walk].reverse());
    }
  }
});

test("bazooka: facing left the tube is on the far shoulder, behind the head", () => {
  const at = (f: ExtendedFrame, pred: (p: string) => boolean): number =>
    f.layers.findIndex((l) => pred(l.p));
  const isTube = (p: string) => p === "bazooka";
  const isHead = (p: string) => p.endsWith(".aim-head");
  const isNear = (p: string) => p.endsWith(".aim-near");
  for (const bt of Object.keys(def.bodyTypes)) {
    for (const id of ["bazooka_aim", "bazooka_shoot", "bazooka_aim_walk"]) {
      for (const f of frames(bt, id, "left")) {
        // over the torso, under the near arm and the head (the fists over it)
        assert.ok(at(f, isTube) < at(f, isNear), `${bt} ${id}`);
        assert.ok(at(f, isTube) < at(f, isHead), `${bt} ${id}`);
        assert.ok(at(f, (p) => p.endsWith(".aim-torso")) < at(f, isTube));
        assert.ok(at(f, (p) => p.endsWith(".gunfist")) > at(f, isTube));
        // the flash of the backblast with it, behind the head
        const blast = at(f, (p) => p.startsWith("bazooka_blast"));
        if (blast >= 0) assert.equal(blast, at(f, isTube) + 1);
      }
      // facing right it is on the near shoulder, in front of the head
      for (const f of frames(bt, id, "right")) {
        assert.ok(at(f, isTube) > at(f, isHead), `${bt} ${id}`);
      }
    }
  }
});

test("bazooka: facing the viewer both hands hold the tube", () => {
  for (const [bt, { pieces }] of Object.entries(def.bodyTypes)) {
    for (const id of ["bazooka_aim", "bazooka_shoot", "bazooka_aim_walk"]) {
      for (const f of frames(bt, id, "down")) {
        const names = f.layers.map((l) => l.p);
        // LPC's thrust towards the viewer (both arms across the chest, the
        // hands under the right shoulder), the tube end-on on that shoulder
        assert.ok(names.includes("thrust_down_3.aim-arms"), `${bt} ${id}`);
        const t = names.indexOf("bazooka_front");
        // the hands again over its bottom: the arms from 3 rows under its
        // centre down
        const hands = names.indexOf("thrust_down_3.bz-hands");
        assert.ok(t >= 0 && hands > t, `${bt} ${id}`);
        const recipe = pieces["thrust_down_3.bz-hands"];
        assert.equal(recipe.kind, "arms");
        const top = Math.min(...recipe.whole!.map((r) => r[1]));
        const py = def.props.pieces.bazooka_front.pivot[1];
        const hy = f.layers[hands].y ?? 0;
        assert.equal(top + hy, (f.layers[t].y ?? 0) + py + 3, `${bt} ${id}`);
      }
    }
  }
});
