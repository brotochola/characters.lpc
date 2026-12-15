#!/usr/bin/env python3
"""
Authoring tool for the bazooka: a shoulder-fired rocket launcher (an olive-drab tube with
a front grip, a trigger grip and a sight on the left side), walked and run with, raised,
aimed (standing, walking forwards and backwards), fired and lowered, in the 4 directions,
for male and female.

It writes, from the LPC base sprites in `spritesheets/`:
  * spritesheets/extended/bazooka.png          – prop atlas (the tube from the side,
                                                 turned for the carry, seen from the
                                                 muzzle and from the rear, the backblast)
  * sources/extended/definitions/bazooka.json  – piece recipes + frame-by-frame actions

It is built on `build_guns.py` (the same `Author`, the same cut pieces and poses as the
rifles, so a piece name keeps one recipe): the bazooka is one more long gun whose art
puts the tube on the shoulder instead of against the cheek.

  * Walking and running (`bazooka_walk`, `bazooka_run`): the rifles' low ready (both
    hands on it, `WALK` / `RUN` of `build_guns.py`), the tube held by its middle
    (`CARRY_GRIP`), muzzle forward and a little down from the side, across the chest
    facing the viewer, behind the back seen from behind.
  * Aiming (`bazooka_aim`, `bazooka_aim_walk`, `bazooka_aim_back`): the rifles' aiming
    pose, the tube on the right shoulder, the sight at the eye: facing right the near
    shoulder (the tube in front of the head), facing left the far one (behind the head
    and the near arm). Facing the viewer the tube is seen from the muzzle on the right
    shoulder (beside the jaw), both hands on it (LPC's thrust, its hands drawn again over
    the bottom of the tube); away from the viewer from the rear (the venturi) on the
    right shoulder.
  * Shooting (`bazooka_shoot`): one shot (event `fire`), the backblast behind the tube,
    a strong jolt back that settles. Every frame has the `muzzle` and `backblast` points.
  * `bazooka_raise` / `bazooka_lower`: from the standing carry to the aim's first frame
    and back (events `ready` / `lowered` on the last frame).

Run from the repo root:  python3 tools/extended/build_bazooka.py
Requires: Python 3 + Pillow + numpy (and `npx prettier`, used to format the JSON).
"""
import math, os, sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_guns as g  # noqa: E402
from build_guns import (  # noqa: E402
    Author, BODY_TYPES, DEF_DIR, DIRS, FILL, L, SHEETS, AIM_WALK_MS, grid, moved, outline,
    rotate_ss, mask_reference, pack_props, write_json,
)

W = "bazooka"
# olive drab, the LPC way: a light top, two mid tones and a dark underside
g.PAL.update({
    "O": (126, 134, 78), "o": (96, 104, 58), "v": (70, 76, 42), "V": (48, 52, 30),
})
# The tube from the side, muzzle to the right (inner pixels, the outline is added): the
# venturi bell at the rear, two bands, the sight on top in front of the eye (it is on the
# shooter's left, the far side), the trigger grip and the front grip under it, the muzzle
# ring. `grip` is where the far fist holds the front grip (as the rifles' handguard),
# `muzzle` / `rear` the ends of the tube.
SPEC = dict(
    label="Bazooka",
    notes="Shoulder-fired rocket launcher (olive-drab tube, front and trigger grips, sight) "
          "and its backblast, drawn for the extended actions.",
    side=[
        "VvV.................kMk...............VvV",
        "VOvOOOOVOOOOOOOOOOOOOOOOOOOOOOOOOOVOOOvOV",
        "VovooooVooooooooooooooooooooooooooVooovoV",
        "VovooooVooooooooooooooooooooooooooVooovoV",
        "VvvvvvvVvvvvvvvvvvvvvvvvvvvvvvvvvvVvvvvvV",
        "VvV..................bg.......bg......VvV",
        ".....................bg.......bg.........",
        ".....................bb..................",
    ],
    forend=None,
    grip=(28, 2),        # (row 2: the tube sits 2 px lower than a rifle, on the shoulder)
    muzzle=(41, 2),      # just past the muzzle ring, on the tube's axis (inner pixels)
    rear=(-1, 2),        # just behind the bell
    # towards the viewer: the muzzle ring (the bore) under the tube going back and up, the
    # sight on the viewer's right
    front=[
        "..vov..",
        ".voOov.",
        ".voOovk",
        ".voOovk",
        "vOOOOOv",
        "OvVVVvO",
        "oVXXXVo",
        "oVXXXVo",
        "vvVVVvv",
        ".vvvvv.",
    ],
    # away from the viewer: the venturi bell (wider, dark inside) under the tube going away,
    # the sight on the viewer's left
    back=[
        "...vov...",
        "..voOov..",
        ".kvoOov..",
        ".kvoOov..",
        ".vOOOOOv.",
        "vOvVVVvOv",
        "ovVXXXVvo",
        "oVXXXXXVo",
        "ovVXXXVvo",
        "vvvVVVvvv",
        ".vvvvvvv.",
    ],
    shell=None,
)
g.WEAPONS[W] = SPEC
# Carried, the tube turns around the front grip from the side (the far fist stays on it),
# around its middle across the chest and behind the back (inner pixels).
CARRY_GRIPS = {"g": (30, 6), "c": (20, 2)}

# Backblast: a flash out of the rear (the smoke is the game's).
BLAST_RGB = {"Y": (255, 236, 150), "y": (250, 180, 70), "s": (226, 224, 216),
             "S": (178, 176, 170), "d": (132, 130, 126)}


def puff(w, h, core):
    """A smoke cloud `w` x `h` (an ellipse with a ragged edge), its right end towards the
    tube, with a flash of `core` px at that end; pivot on the middle of the right end."""
    a = np.zeros((h, w, 4), np.uint8)
    cx, cy = (w - 1) / 2, (h - 1) / 2
    for y in range(h):
        for x in range(w):
            dx, dy = (x - cx) / (w / 2), (y - cy) / (h / 2)
            r = dx * dx + dy * dy
            rag = 0.1 * math.sin(x * 1.7 + y * 2.3)
            if r > 1 + rag:
                continue
            fx = w - 1 - x
            if fx < core and abs(y - cy) < core * 0.6:
                c = "Y" if fx < core * 0.5 else "y"
            else:
                continue  # only the flash: the game draws the smoke (particles)
            a[y, x] = (*BLAST_RGB[c], 255)
    return a, (w - 1, h // 2)


def puff_round(w, h, core):
    """The cloud seen along the tube (towards or away from the viewer): round, the flash
    of `core` px in its middle; pivot on its centre."""
    a = np.zeros((h, w, 4), np.uint8)
    cx, cy = (w - 1) / 2, (h - 1) / 2
    for y in range(h):
        for x in range(w):
            dx, dy = (x - cx) / (w / 2), (y - cy) / (h / 2)
            r = dx * dx + dy * dy
            if r > 1 + 0.12 * math.sin(x * 2.1 + y * 1.3):
                continue
            q = math.sqrt(r) * max(w, h) / 2
            if q < core * 0.5:
                c = "Y"
            elif q < core:
                c = "y"
            else:
                continue  # only the flash: the game draws the smoke (particles)
            a[y, x] = (*BLAST_RGB[c], 255)
    return a, (w // 2, h // 2)


# The flash out of the rear, big then smaller; no smoke (the owner, 2026-12-14: the game
# draws it with particles, from the `backblast` point).
BLASTS = [puff(10, 9, 5), puff(13, 11, 3)]
ROUND_BLASTS = [puff_round(9, 8, 4), puff_round(13, 11, 2)]
BLAST_ALPHA = [1, 0.9]


def build_props():
    spec = SPEC
    gx, gy = spec["grip"]
    inner = grid(spec["side"])
    props = {W: (outline(inner), (gx + 1, gy + 1))}
    front = grid(spec["front"])
    # the dark outline of the side view, not the rifles' grey `RIM`: the olive tube shows on
    # dark clothes, and the owner wanted the ends to look like the side (2026-12-14)
    props[f"{W}_front"] = (outline(front), (front.shape[1] // 2 + 1, front.shape[0] // 2 + 1))
    back = grid(spec["back"])
    props[f"{W}_back"] = (outline(back), (back.shape[1] // 2 + 1, back.shape[0] // 2 + 1))
    for i, (img, pv) in enumerate(BLASTS):
        props[f"{W}_blast{i + 1}"] = (img, pv)
    for i, (img, pv) in enumerate(ROUND_BLASTS):
        props[f"{W}_blastround{i + 1}"] = (img, pv)
    return props


class Bazooka(Author):
    def carry_view(self, kind, a):
        """The tube turned `a` degrees around `CARRY_GRIPS[kind]`: `bazooka_<kind><a>` /
        `bazooka_<kind>n<a>` (muzzle down when positive)."""
        name = f"{W}_{kind}{a}" if a >= 0 else f"{W}_{kind}n{-a}"
        if name not in self.props:
            self.props[name] = rotate_ss(grid(SPEC["side"]), a, CARRY_GRIPS[kind])
        return name

    @staticmethod
    def carried(prop):
        """The kind (`g`, `c`) and angle of a carried view, or None."""
        tag = prop[len(W) + 1:]
        if not prop.startswith(W + "_") or not tag or tag[0] not in CARRY_GRIPS:
            return None
        n = tag[1:]
        if n.startswith("n"):
            return tag[0], -int(n[1:])
        return (tag[0], int(n)) if n.isdigit() else None

    def end_point(self, prop, G, sx, p):
        """Where art pixel p of a carried view lands, its turning point on G."""
        kind, a = self.carried(prop)
        c = CARRY_GRIPS[kind]
        vx, vy = g.turned((p[0] - c[0], p[1] - c[1]), a)
        return [int(round(G[0] + sx * vx)), int(round(G[1] + vy))]

    def muzzle_point(self, prop, G, sx):
        return self.end_point(prop, G, sx, SPEC["muzzle"])

    def rear_point(self, prop, G, sx):
        return self.end_point(prop, G, sx, SPEC["rear"])

    def carry_layer(self, fr):
        """The carried tube's layer of a frame and its turning point."""
        gun = next(l for l in fr["layers"] if self.carried(l["p"]))
        sx = gun.get("sx", 1)
        _, pv = self.props[gun["p"]]
        return gun, (gun.get("x", 0) + pv[0] - (1 if sx < 0 else 0), gun.get("y", 0) + pv[1]), sx

    def carry(self, action, anim, frames, cfgs, ms):
        """The rifles' low ready (`Author.combo`) with the tube held by its middle, and the
        backblast point on every frame."""
        for c in cfgs.values():
            self.carry_view(*self.carried(f"{W}_{c['gun']}"))
        act = self.combo(action, anim, frames, cfgs, ms)
        for d, seq in act["directions"].items():
            for fr in seq:
                gun, G, sx = self.carry_layer(fr)
                fr["points"]["backblast"] = self.rear_point(gun["p"], G, sx)
        return act

    # ------------------------------------------------------------- the aiming pose
    def held(self, d):
        """The aiming pose of direction d as (role, layer) pairs, the muzzle and the rear
        end (see `Author.held`). From the side the rifles' pose (`side_pose`) with the
        tube on the shoulder; towards and away from the viewer the rifles' bow pose with
        the tube seen end-on on the right shoulder."""
        if d in ("left", "right"):
            P, G, S = self.side_pose(d)
            s = 1 if d == "right" else -1
            if d == "left":
                # the tube is on the right shoulder: facing left the far one, so it goes
                # behind the head and the near arm (over the torso, under the far fist and
                # the near hand that hold it)
                gun = [x for x in P if x[0] == "gun"]
                rest = [x for x in P if x[0] != "gun"]
                at = max(i for i, (role, _) in enumerate(rest) if role == "torso") + 1
                P = rest[:at] + gun + rest[at:]
            self.rear = self.art_point(0, G, s, SPEC["rear"])
            return P, self.art_point(0, G, s, SPEC["muzzle"]), S, False
        c = VERTICAL[d]; S = c["S"]
        prop = f"{W}_{c['view']}"
        _, pv = self.props[prop]
        gun = L(prop, c["at"][0] - pv[0], c["at"][1] - pv[1])
        legs, torso, arms = self.split_pose(S)
        P = [("back", L(self.piece("headback", *S, fill=FILL))), ("back", L(self.piece("gearback", *S, fill=FILL)))]
        if d == "up":
            P.append(("arms", self.up_elbow(S)))
        P += [("legs", L(legs)), ("torso", L(torso)), ("torso", L(self.piece("gear", *S, fill=FILL))), ("arms", L(arms))]
        if d == "up":
            P.append(("head", self.hair_fill(S)))
        P.append(("head", L(self.head_piece(S))))
        P.append(("gun", gun))
        if c.get("hands") is not None:
            # both hands on the tube: the arms again over it from `hands` rows under its
            # centre down (the bottom of the tube in the fists)
            P.append(("arms", L(self.hands_over(S, c["at"][1] + c["hands"]))))
        self.rear = [c["at"][0] + c["rear"][0], c["at"][1] + c["rear"][1]]
        return P, [c["at"][0] + c["muzzle"][0], c["at"][1] + c["muzzle"][1]], S, False

    def hands_over(self, S, cut):
        """The arms of frame S (with the pixel around them) from row `cut` down: drawn
        over the tube, the hands hold its bottom."""
        m = g.bare_arms(self.bt, *S)
        ring = m.copy()
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                ring |= np.roll(np.roll(m, dy, 0), dx, 1)
        ring[:cut] = False
        return self.named(g.pname(*S, "bz-hands"), "arms", *S, rects=[], whole=g.mask_runs(ring))

    def aim(self):
        act = Author.aim(self)
        for d in DIRS:
            self.held(d)
            for fr in act["directions"][d]:
                b = fr["points"]["muzzle"][1] - self.held(d)[1][1]
                fr["points"]["backblast"] = [self.rear[0], self.rear[1] + b]
        return act

    def aim_walk(self, ms, back=False, strafe=None):
        act = Author.aim_walk(self, ms, back=back)
        for d in DIRS:
            _, mz, _, _ = self.held(d)
            for fr in act["directions"][d]:
                dx, dy = fr["points"]["muzzle"][0] - mz[0], fr["points"]["muzzle"][1] - mz[1]
                fr["points"]["backblast"] = [self.rear[0] + dx, self.rear[1] + dy]
        return act

    # ------------------------------------------------------------- the shot
    def shoot(self):
        """One shot from the aiming pose: the first frame is the aim's, pixel for pixel; then
        the backblast out of the rear and the whole upper body (arms, tube and head, one
        block: the hands stay on it) jolted back (`SHOOT_SCRIPT`), settling."""
        out = {}
        for d in DIRS:
            parts, muzzle, _, _ = self.held(d)
            rear = list(self.rear)
            seq = []
            for st in SHOOT_SCRIPT:
                k = st["kick"]
                # the upper body moves at most a pixel off the legs (more opens the waist);
                # from the side the rest of the jolt moves the whole figure back, legs too
                # (`wx`); towards or away from the viewer the jolt is that pixel alone
                if d == "right": kx, ky, wx = -min(k, 1), 0, -(k - min(k, 1))
                elif d == "left": kx, ky, wx = min(k, 1), 0, k - min(k, 1)
                elif d == "down": kx, ky, wx = 0, -min(k, 1), 0
                else: kx, ky, wx = 0, min(k, 1), 0
                # from the side the jolt also lifts the tube a pixel
                lift = st.get("lift", 0) if d in ("left", "right") else 0
                layers = [moved(l, wx, 0) if role == "legs" else moved(l, kx + wx, ky - lift)
                          for role, l in parts]
                kx += wx
                mz = [muzzle[0] + kx, muzzle[1] + ky - lift]
                rr = [rear[0] + kx, rear[1] + ky - lift]
                if st.get("blast"):
                    layers = self.blast(d, st["blast"], rr, layers)
                fr = {"t": st["t"], "layers": layers, "points": {"muzzle": mz, "backblast": rr}}
                if st.get("events"):
                    fr["events"] = st["events"]
                seq.append(fr)
            out[d] = seq
        return {"label": f"{SPEC['label']} shoot", "loop": False, "directions": out}

    def blast(self, d, i, rr, layers):
        """The backblast cloud `i` (1-3) out of the rear end at rr: from the side behind the
        tube; facing the viewer behind the shooter (drawn first); away from the viewer
        towards the camera (drawn last), rising off the shoulder."""
        name = f"{W}_blast{i}"
        _, pv = self.props[name]
        a = BLAST_ALPHA[i - 1]
        drift = BLAST_DRIFT[i - 1]
        if d in ("left", "right"):
            s = 1 if d == "right" else -1
            x = rr[0] + 1 - drift if s > 0 else rr[0] - 1 + drift
            lay = L(name, x - pv[0] + (1 if s < 0 else 0), rr[1] - pv[1] - drift, 0, -1 if s < 0 else 1)
            if a < 1: lay["a"] = a
            if s < 0:
                # facing left the tube is behind the head (`held`): the flash with it
                at = max(k for k, l in enumerate(layers) if l["p"] == W) + 1
                return layers[:at] + [lay] + layers[at:]
            return layers + [lay]
        # along the tube the cloud is round, drifting away from the shooter's back
        name = f"{W}_blastround{i}"
        _, pv = self.props[name]
        y = rr[1] - drift if d == "down" else rr[1] + drift
        lay = L(name, rr[0] - pv[0], y - pv[1])
        if a < 1: lay["a"] = a
        return [lay] + layers if d == "down" else layers + [lay]

    # ------------------------------------------------------------- raise / lower
    def raise_lower(self, lower=False):
        """From the standing carry (`bazooka_walk`'s pose on LPC's standing legs) to the
        aim's first frame, exactly: the carry with the tube swinging up, the aiming pose
        with the arms and the tube 2 px low, the aim. `lower`: the same frames reversed."""
        carry = self.carry((f"{W}_carry", ""), "walk", [0], WALK_BZ, 1)["directions"]
        out = {}
        for d in DIRS:
            parts, muzzle, _, _ = self.held(d)
            rear = list(self.rear)
            c0 = carry[d][0]
            # the carry, the tube turned towards the shoulder around the hands
            gun, G, sx = self.carry_layer(c0)
            kind, a = self.carried(gun["p"])
            # the muzzle swings up: from the side towards the level, across the chest towards
            # the shoulder, behind the back upright
            turned = self.carry_view(kind, a - RAISE_SWING)
            G = (G[0], G[1] - 2)
            swing = [self.gun_layer(turned, G, sx) if l is gun else l for l in c0["layers"]]
            mid = (self.muzzle_point(turned, G, sx), self.rear_point(turned, G, sx))
            low = [moved(l, 0, RAISE_LOW) if role in ("arms", "gun") else l for role, l in parts]
            seq = [
                {"t": RAISE_MS[0], "layers": c0["layers"], "points": dict(c0["points"])},
                {"t": RAISE_MS[1], "layers": swing, "points": {"muzzle": mid[0], "backblast": mid[1]}},
                {"t": RAISE_MS[2], "layers": low,
                 "points": {"muzzle": [muzzle[0], muzzle[1] + RAISE_LOW], "backblast": [rear[0], rear[1] + RAISE_LOW]}},
                {"t": RAISE_MS[3], "layers": [l for _, l in parts],
                 "points": {"muzzle": list(muzzle), "backblast": list(rear)}},
            ]
            if lower:
                seq = seq[::-1]
                for fr, t in zip(seq, RAISE_MS):
                    fr["t"] = t
            seq[-1]["events"] = ["lowered" if lower else "ready"]
            out[d] = seq
        label = f"{SPEC['label']} lower" if lower else f"{SPEC['label']} raise"
        return {"label": label, "loop": False, "directions": out}


# The shot: the aim (pixel for pixel), fire (the flash of the backblast, the jolt), the
# cloud growing and fading while the body settles. `kick`: how far the upper body is
# thrown back (px); `lift`: how far the tube rises; `blast`: the cloud drawn.
SHOOT_SCRIPT = [
    dict(t=150, kick=0),
    dict(t=70, kick=3, lift=1, blast=1, events=["fire"]),
    dict(t=80, kick=2, lift=1, blast=2),
    dict(t=90, kick=1),
    dict(t=110, kick=0),
    dict(t=200, kick=0),
]
BLAST_DRIFT = [0, 1]          # the flash drifts back from the rear end (and rises, from the side)
# Raise / lower: 4 frames of `RAISE_MS`; the tube swings `RAISE_SWING` degrees up from the
# carry, then the aiming pose with the arms and tube `RAISE_LOW` px lower.
RAISE_MS = [90, 90, 90, 100]
RAISE_SWING = 25
RAISE_LOW = 2
# Carried at low ready (the rifles' poses of `build_guns.py`) held by the middle of the
# tube: `gun` names the turned view (`c<a>`: muzzle down, `cn<a>`: up).
WALK_BZ = {
    "right": dict(g.WALK["right"], gun="g10"),
    "down": dict(g.LOW_DOWN, gun="c35"),
    "up": dict(g.PORT_UP, gun="cn35"),
}
RUN_BZ = {
    "right": dict(g.RUN["right"], gun="g10"),
    "down": dict(g.LOW_DOWN, gun="c35"),
    "up": dict(g.PORT_UP, gun="cn35"),
}
# Towards and away from the viewer: `at` is the centre of the end-on view, `muzzle` /
# `rear` the ends of the tube from it. Towards the viewer LPC's thrust (both arms across the
# chest, the hands under the right shoulder), the tube on that shoulder and the arms drawn
# again over it from `hands` rows under its centre down: the fists hold its bottom, the
# right one from outside, the left one in front (an RPG-7 or an AT4 aimed at the camera).
# Away from the viewer the rifles' bow pose (`shoot_up_6`).
VERTICAL = {
    "down": dict(S=("thrust", "down", 3), view="front", at=(21, 34), muzzle=(0, 3), rear=(0, -6), hands=3),
    "up": dict(S=("shoot", "up", 6), view="back", at=(42, 30), muzzle=(0, -6), rear=(0, 3)),
}


def main():
    props = build_props()
    label = SPEC["label"]
    body_types = {}
    for bt in BODY_TYPES:
        a = Bazooka(bt, W, props)
        actions = {
            f"{W}_walk": a.carry((f"{W}_walk", f"{label} walk"), "walk", range(1, 9), WALK_BZ, 100),
            f"{W}_run": a.carry((f"{W}_run", f"{label} run"), "run", range(0, 8), RUN_BZ, 80),
            f"{W}_shoot": a.shoot(),
            f"{W}_aim": a.aim(),
            f"{W}_aim_walk": a.aim_walk(AIM_WALK_MS),
            f"{W}_aim_back": a.aim_walk(AIM_WALK_MS, back=True),
            f"{W}_raise": a.raise_lower(),
            f"{W}_lower": a.raise_lower(lower=True),
        }
        body_types[bt] = {"pieces": a.pieces, "actions": actions}
    used = {layer["p"] for btd in body_types.values() for act in btd["actions"].values()
            for seq in act["directions"].values() for fr in seq for layer in fr["layers"]}
    # only the pieces and views some frame draws
    for btd in body_types.values():
        btd["pieces"] = {n: r for n, r in btd["pieces"].items() if n in used}
    props = {n: v for n, v in props.items() if n in used}
    rects, atlas = pack_props(props)
    png = os.path.join(SHEETS, "extended", f"{W}.png")
    Image.fromarray(atlas).save(png)
    doc = {
        "id": W,
        "generatedBy": "tools/extended/build_bazooka.py",
        "props": {
            "image": f"extended/{W}.png",
            "pieces": {n: {"rect": list(rects[n]), "pivot": list(props[n][1])} for n in props},
            "credits": [{
                "file": f"extended/{W}",
                "notes": SPEC["notes"],
                "authors": ["brotochola"],
                "licenses": ["CC-BY-SA 3.0", "GPL 3.0"],
                "urls": ["https://github.com/brotochola/characters.lpc"],
            }],
        },
        "maskReference": {bt: mask_reference(bt) for bt in BODY_TYPES},
        "actions": [{"id": id, "label": act["label"], "bake": False}
                    for id, act in body_types[BODY_TYPES[0]]["actions"].items()],
        "bodyTypes": body_types,
    }
    out = os.path.join(DEF_DIR, f"{W}.json")
    write_json(out, doc)
    n = sum(len(v["pieces"]) for v in doc["bodyTypes"].values())
    print(f"wrote {png} ({atlas.shape[1]}x{atlas.shape[0]}) and {out} ({n} piece recipes)")


if __name__ == "__main__":
    main()
