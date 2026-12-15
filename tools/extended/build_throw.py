#!/usr/bin/env python3
"""
Authoring tool for an overhand throw (a grenade, a molotov, a stone), no weapon, in the 4
directions, made only of whole LPC frames, in the order the owner chose (2026-12-14):

    jump 1            crouching a little
    emote 1           the hands behind the back
    1h backslash 0    a hand back
    1h backslash 1    the throw: fires `release`, held longest
    1h backslash 12   the arm out, the throw finished
    emote 1           where it ends

The object is not drawn: every frame gives a `hand` point (where the throwing hand holds it,
cell pixels, measured on the arm masks) and the throw fires `release` (the game spawns the
object at that frame's `hand` and gives it its velocity). No piece is cut and nothing is
drawn: every layer is a whole frame, with the recipe other definitions give the same name.

Writes sources/extended/definitions/throw.json (no props). Run from the repo root:
    python3 tools/extended/build_throw.py            # --debug prints the hand points
Requires Python 3 + Pillow + numpy (and `npx prettier`, used to format the JSON).
"""
import json, os, sys
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
import build_guns as guns  # noqa: E402  (arm masks, writing the JSON)
import build_fall as fall  # noqa: E402  (frame names)
import build_melee as melee  # noqa: E402  (Pose, measuring helpers)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DEF_DIR = os.path.join(ROOT, "sources", "extended", "definitions")
OUT_JSON = os.path.join(DEF_DIR, "throw.json")
BODY_TYPES = ["male", "female"]
DIRS = ["up", "left", "down", "right"]
DEBUG = "--debug" in sys.argv
L = melee.L


def log(*a):
    if DEBUG:
        print(*a)


# ----------------------------------------------------------------------------- pieces
class Author:
    """Pieces of one body type: whole frames, with the recipe another definition gave them
    (so one name keeps one recipe)."""

    def __init__(self, bt):
        self.bt = bt
        self.pieces = {}
        self.shared = {}
        for name in sorted(os.listdir(DEF_DIR)):
            if not name.endswith(".json") or name == os.path.basename(OUT_JSON):
                continue
            doc = json.load(open(os.path.join(DEF_DIR, name)))
            for n, rec in doc["bodyTypes"].get(bt, {}).get("pieces", {}).items():
                if rec["kind"] == "frame":
                    self.shared.setdefault(n, rec)

    def frame(self, anim, d, f):
        name = fall.frame_name(anim, d, f)
        if name in self.shared:
            self.pieces[name] = json.loads(json.dumps(self.shared[name]))
        else:
            self.pieces.setdefault(name, {"kind": "frame", "anim": fall.sheet_name(anim), "dir": d, "frame": f})
        return name


def timed(steps):
    """[(layers, t, hand, release)] -> frames, a `hand` point on every one."""
    out = []
    for layers, t, hand, release in steps:
        fr = {"t": t, "layers": layers, "points": {"hand": [int(round(hand[0])), int(round(hand[1]))]}}
        if release:
            fr["events"] = ["release"]
        out.append(fr)
    return out


# ----------------------------------------------------------------------------- the throw
# The owner's recipe (2026-12-14): whole LPC frames, in this order, the same in the 4
# directions. LPC's jump 1 (crouching a little), emote 1 (the hands behind the back), the
# 1-handed backslash's first frame (a hand back), its second (the throw: `release`), its last
# (the arm out, the throw finished) and emote 1 again, where it ends.
#   (anim, frame, ms)
SEQ = [
    ("jump", 1, 120),
    ("emote", 1, 50),
    ("1h_slash", 0, 150),     # the backslash sheet: its frame names are 1h_slash_<d>_<f>
    ("1h_slash", 1, 300),     # the throw: `release`, held longest
    ("1h_slash", 12, 20),
    ("emote", 1, 20),
]
# The times are the owner's (2026-12-14, tried on a page that played them).
RELEASE = 3          # the frame that fires `release`
T = [t for _, _, t in SEQ]


def arm_fists(bt, anim, d, f):
    """[(fist (x, y), distance from the neck)] of the arm parts of a frame."""
    hx0, _, hx1, hy1 = melee.head_box(bt, anim, d, f)
    neck = ((hx0 + hx1) / 2, hy1)
    out = []
    for part in melee.parts(bt, anim, d, f)[:2]:
        x, y = melee.fist_of(bt, anim, d, f, part)
        out.append(((x, y), float(np.hypot(x - neck[0], y - neck[1]))))
    return out


def hand_points(bt, d):
    """The throwing hand in every frame. On the backslash's frames: from the side the fist
    furthest back on the hand back (frame 0) and the one furthest forward on the throw and
    its end (1, 12); facing the camera the fist on the viewer's left, away from it the one on
    the viewer's right (where LPC swings that arm). On the crouch and the hands behind the back
    the fist on the same side as the hand back (none found: the waist on that side)."""
    s = {"right": 1, "left": -1}.get(d, 0)
    pts = [None] * len(SEQ)
    for i, (anim, f, _) in enumerate(SEQ):
        if anim != "1h_slash":
            continue
        fists = [q[0] for q in arm_fists(bt, anim, d, f)]
        if s:
            key = (lambda q: -s * q[0]) if f == 0 else (lambda q: s * q[0])
        elif d == "down":
            key = lambda q: -q[0]
        else:
            key = lambda q: q[0]
        pts[i] = max(fists, key=key)
    back = pts[2]
    for i, (anim, f, _) in enumerate(SEQ):
        if pts[i] is not None:
            continue
        fists = [q[0] for q in arm_fists(bt, anim, d, f)]
        if fists:
            pts[i] = min(fists, key=lambda q: abs(q[0] - back[0]))
        else:
            pts[i] = (32 + (8 if back[0] >= 32 else -8), 40)
    return pts


def throw_dir(a, d):
    hands = hand_points(a.bt, d)
    steps = []
    for i, (anim, f, t) in enumerate(SEQ):
        log(a.bt, d, i, anim, f, hands[i])
        steps.append(([L(a.frame(anim, d, f))], t, hands[i], i == RELEASE))
    return timed(steps)


# ----------------------------------------------------------------------------- build
ACTIONS = [
    ("throw", "Throw", False),
]


def build(bt):
    a = Author(bt)
    dirs = {"throw": {d: throw_dir(a, d) for d in DIRS}}
    actions = {aid: {"label": label, "loop": loop, "directions": {d: dirs[aid][d] for d in DIRS}}
               for aid, label, loop in ACTIONS}
    used = {l["p"] for act in actions.values() for seq in act["directions"].values() for fr in seq
            for l in fr["layers"]}
    return {"pieces": {n: r for n, r in a.pieces.items() if n in used}, "actions": actions}


def main():
    body_types = {bt: build(bt) for bt in BODY_TYPES}
    doc = {
        "id": "throw",
        "generatedBy": "tools/extended/build_throw.py",
        # nothing is drawn: every piece is cut from the character's own frames, and the
        # thrown object is the game's
        "props": {"image": "", "pieces": {}, "credits": []},
        # the arms are cut with the weapons' arm masks
        "maskReference": {bt: guns.mask_reference(bt) for bt in BODY_TYPES},
        "actions": [{"id": aid, "label": label, "bake": False} for aid, label, _ in ACTIONS],
        "bodyTypes": body_types,
    }
    # numpy numbers from the measurements become plain ones
    doc = json.loads(json.dumps(doc, default=lambda o: o.item() if hasattr(o, "item") else o))
    guns.write_json(OUT_JSON, doc)
    n = sum(len(v["pieces"]) for v in body_types.values())
    print(f"wrote {OUT_JSON} ({n} piece recipes)")


if __name__ == "__main__":
    main()
