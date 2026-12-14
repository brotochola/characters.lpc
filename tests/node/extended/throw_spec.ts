import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type { ExtendedDefinition } from "../../../sources/extended/format.ts";

const DEFINITIONS = new URL(
  "../../../sources/extended/definitions/",
  import.meta.url,
);
const load = (name: string): ExtendedDefinition =>
  JSON.parse(
    readFileSync(new URL(name, DEFINITIONS), "utf8"),
  ) as ExtendedDefinition;
const def = load("throw.json");
const DIRS = ["up", "left", "down", "right"] as const;
/** Piece names start with the frame's name: the sheet's name for these rows. */
const ROW_NAME: Record<string, string> = {
  backslash: "1h_slash",
  halfslash: "1h_halfslash",
  combat_idle: "combat",
};

const frames = (bt: string, d: (typeof DIRS)[number]) =>
  def.bodyTypes[bt].actions.throw.directions[d];

test("throw: one action, labelled, not baked, nothing drawn", () => {
  assert.equal(def.id, "throw");
  assert.equal(def.generatedBy, "tools/extended/build_throw.py");
  assert.deepEqual(def.actions, [{ id: "throw", label: "Throw", bake: false }]);
  // the arms are cut with the weapons' arm masks
  assert.deepEqual(def.maskReference, load("shotgun.json").maskReference);
  // the thrown object is the game's: no props, no image, no credit
  assert.deepEqual(def.props, { image: "", pieces: {}, credits: [] });
});

test("throw: every layer draws a piece of its body type, in 4 directions", () => {
  for (const bt of ["male", "female"]) {
    const { pieces, actions } = def.bodyTypes[bt];
    assert.deepEqual(Object.keys(actions), ["throw"]);
    assert.equal(actions.throw.label, "Throw");
    assert.equal(actions.throw.loop, false);
    assert.equal(actions.throw.loopFrom, undefined);
    assert.deepEqual(Object.keys(actions.throw.directions), [...DIRS]);
    const used = new Set<string>();
    for (const d of DIRS) {
      const fs = frames(bt, d);
      assert.ok(fs.length >= 6 && fs.length <= 7, `${bt} ${d}`);
      for (const f of fs) {
        assert.ok(f.t > 0);
        for (const l of f.layers) {
          assert.ok(pieces[l.p], `${bt} ${d}: ${l.p}`);
          used.add(l.p);
        }
      }
    }
    // no recipe left over
    assert.deepEqual(Object.keys(pieces).sort(), [...used].sort());
  }
});

test("throw: cut pieces have their own names, frames share the others' recipes", () => {
  const others = readdirSync(DEFINITIONS)
    .filter((f) => f.endsWith(".json") && f !== "throw.json")
    .map(load);
  for (const bt of ["male", "female"]) {
    for (const [name, recipe] of Object.entries(def.bodyTypes[bt].pieces)) {
      const row = ROW_NAME[recipe.anim] ?? recipe.anim;
      const prefix = `${row}_${recipe.dir}_${recipe.frame}`;
      if (recipe.kind === "frame") {
        assert.equal(name, prefix);
        // one name, one recipe: the build cuts a shared name once
        for (const other of others) {
          const theirs = other.bodyTypes[bt]?.pieces[name];
          if (theirs) assert.deepEqual(recipe, theirs, `${name} (${other.id})`);
        }
      } else {
        assert.match(name, /^[a-z0-9_]+\.throw-[a-z-]+$/, name);
        assert.ok(name.startsWith(`${prefix}.`), name);
        for (const other of others)
          assert.equal(other.bodyTypes[bt]?.pieces[name], undefined, name);
      }
    }
  }
});

test("throw: a hand point on every frame and one release, quick in, held wind-up", () => {
  for (const bt of ["male", "female"]) {
    for (const d of DIRS) {
      const fs = frames(bt, d);
      for (const f of fs) {
        const hand = f.points?.hand;
        assert.ok(hand, `${bt} ${d}: no hand`);
        assert.deepEqual(Object.keys(f.points!), ["hand"]);
        const [x, y] = hand;
        assert.ok(Number.isInteger(x) && Number.isInteger(y));
        assert.ok(x >= 0 && x < 64 && y >= 0 && y < 64, `${bt} ${d}: ${hand}`);
      }
      const marked = fs.flatMap((f, i) => (f.events ? [i] : []));
      assert.equal(marked.length, 1, `${bt} ${d}`);
      const r = marked[0];
      assert.deepEqual(fs[r].events, ["release"]);
      // a wind-up before it and a follow-through after it
      assert.ok(r >= 2 && r <= fs.length - 3, `${bt} ${d}: release ${r}`);
      // the wind-up is held, the throw is fast
      const windup = Math.max(...fs.slice(0, r - 1).map((f) => f.t));
      assert.ok(fs[r].t <= 70 && fs[r - 1].t <= 70, `${bt} ${d}`);
      assert.ok(windup >= 3 * fs[r].t, `${bt} ${d}`);
      // the whole throw well under a second
      const total = fs.reduce((n, f) => n + f.t, 0);
      assert.ok(total >= 600 && total <= 1000, `${bt} ${d}: ${total}`);
    }
  }
});

test("throw: the hand travels towards the target, the release at the top or front", () => {
  for (const bt of ["male", "female"]) {
    for (const d of DIRS) {
      const fs = frames(bt, d);
      const r = fs.findIndex((f) => f.events?.includes("release"));
      const [wx, wy] = fs[1].points!.hand; // cocked
      const [rx, ry] = fs[r].points!.hand;
      if (d === "right" || d === "left") {
        const s = d === "right" ? 1 : -1;
        // cocked behind the head, released well in front of the body
        assert.ok((rx - wx) * s >= 30, `${bt} ${d}: ${wx} -> ${rx}`);
        assert.ok(ry < 46, `${bt} ${d}: released at ${ry}`);
      } else if (d === "up") {
        // thrown away from the camera: released over the head
        assert.ok(ry < wy && ry <= 16, `${bt} ${d}: ${wy} -> ${ry}`);
      } else {
        // thrown at the camera: cocked by the head, released by the chin
        assert.ok(wy < 30 && ry > wy && ry < 40, `${bt} ${d}: ${wy} -> ${ry}`);
      }
      // the follow-through brings the hand down
      assert.ok(fs[r + 1].points!.hand[1] > ry, `${bt} ${d}`);
    }
  }
});

test("throw: ends on the standing frame, so it chains", () => {
  for (const bt of ["male", "female"]) {
    for (const d of DIRS) {
      const fs = frames(bt, d);
      assert.deepEqual(fs[fs.length - 1].layers, [{ p: `idle_${d}_0` }]);
      assert.equal(fs[fs.length - 1].events, undefined);
    }
  }
});
