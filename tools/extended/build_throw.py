#!/usr/bin/env python3
"""
Authoring tool for an overhand throw (a grenade, a molotov, a stone), no weapon, in the 4
directions, made of drawings the standard sheet already has: whole frames and pieces of them
(legs, upper body, one arm, a hand, head, back hair, gear) cut with the arm masks.

throw   wind-up (the throwing arm back and up behind the head, the other one forward for
        balance; from the side the body leaning back), the throw (the arm coming over the
        top, the body leaning forward with a small step), the release, the follow-through
        (the arm down across the body) and back to standing, ending on the standing frame
        (`idle_<d>_0`) so it chains. The object is not drawn: every frame gives a `hand`
        point (where the throwing hand holds it, cell pixels) and the release frame fires
        `release` (the game spawns the object at that frame's `hand` and gives it its
        velocity).

Where the frames come from:
  from the side   LPC's spellcast 4 and 5 (the near arm back, then up behind the head, the
                  far hand forward), the archer's draw (shoot 6: the near hand by the face,
                  the elbow back), the half-slash lunge (1h_halfslash 3: the near arm straight
                  forward at shoulder height, the legs in a step; and 5: the fist come back in
                  front of the belly), slash 2 (standing, the legs a little apart), idle 0.
                  The throwing arm is the near one in all of them.
  facing camera   slash 4 (the arm out to the side), then the standing frame with its arms
                  swapped: spellcast 5's raised arm (the hand by the head) and spellcast 1's
                  other arm (the hand forward), the raised arm coming in over the shoulder, the
                  fist alone in front of the shoulder (the arm foreshortened behind it, at the
                  viewer), spellcast 2's arm across the chest, spellcast 1's arms, idle 0.
  away            slash 4, the standing frame with spellcast 5's raised arm, then the hand
                  alone going up past the head (behind it: thrown forward, away from the
                  camera), the arm hidden in front of the body, spellcast 1's arms, idle 0.

Pieces are cut at build time from the selected character, so clothes, hair and hats come
along. Cut piece names have a `throw-` part (`<frame>.throw-<part>`); whole frames reuse the
recipe another definition gave them (one name, one recipe).

Writes sources/extended/definitions/throw.json (no props: nothing is drawn). Run from the
repo root:
    python3 tools/extended/build_throw.py            # --debug prints the hand points
Requires Python 3 + Pillow + numpy (and `npx prettier`, used to format the JSON).
"""
import json, os, sys
from collections import deque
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
rect_of = melee.rect_of
cell_mask = melee.cell_mask


def log(*a):
    if DEBUG:
        print(*a)


# ----------------------------------------------------------------------------- pieces
class Author:
    """Pieces of one body type. Whole frames take the recipe another definition gave them
    (so one name keeps one recipe), cut pieces are named `<frame>.throw-<tag>`."""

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

    def cut(self, tag, kind, anim, d, f, **kw):
        name = f"{fall.frame_name(anim, d, f)}.throw-{tag}"
        rec = {"kind": kind, "anim": fall.sheet_name(anim), "dir": d, "frame": f}
        rec.update(kw)
        if name in self.pieces and self.pieces[name] != rec:
            raise ValueError(f"{name}: two recipes")
        self.pieces[name] = rec
        return name

    def hand(self, tag, anim, d, f, rect):
        """The arm pixels in `rect`, and everything of the body above the arm mask's first
        row in it (a raised hand)."""
        top = guns.mask_reference(self.bt)["rows"][0]
        whole = [[rect[0], rect[1], rect[2], min(rect[3], top)]] if rect[1] < top else []
        return self.cut(tag, "arms", anim, d, f, rects=[melee.clamp(rect)], **({"whole": whole} if whole else {}))

    def arm_box(self, tag, anim, d, f, part, pad=2):
        """A whole arm of a frame whose torso is the standing one's (spellcast 1-3): every
        pixel around its mask (`pad` px), so a sleeve comes whole (as in the social pack)."""
        return self.cut(tag, "arms", anim, d, f, rects=[], whole=[rect_of(part, pad)])


# ----------------------------------------------------------------------------- measuring
def skin(bt, anim, d, f):
    """The base body's pixels that the reference clothes leave bare, without the head: the
    arms and hands at any height (the arm mask stops at row 33, under a raised hand)."""
    ref = guns.mask_reference(bt)
    m = cell_mask(ref["body"].rstrip("/"), anim, d, f)
    for c in ref["clothes"]:
        m &= ~cell_mask(c.rstrip("/"), anim, d, f)
    return m & ~cell_mask(f"head/heads/human/{bt}", anim, d, f)


def component(mask, y, x):
    """The 4-connected pixels of `mask` around (y, x), as (y, x) rows."""
    seen = np.zeros_like(mask)
    seen[y, x] = True
    q, pts = deque([(y, x)]), []
    while q:
        cy, cx = q.popleft()
        pts.append((cy, cx))
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < 64 and 0 <= nx < 64 and mask[ny, nx] and not seen[ny, nx]:
                seen[ny, nx] = True
                q.append((ny, nx))
    return np.array(pts)


def hand_at(bt, anim, d, f, hint):
    """The hand of a frame near `hint` (x, y): the bare pixel nearest to it and the ones
    within 2.5 px of that one, averaged (cell pixels)."""
    m = skin(bt, anim, d, f)
    ys, xs = np.where(m)
    k = np.argmin(np.hypot(xs - hint[0], ys - hint[1]))
    return melee.fist_near(component(m, ys[k], xs[k]), hint)


def mirror(pt, d):
    """A point given facing right, for direction `d` (LPC's left is its right mirrored)."""
    return (63 - pt[0], pt[1]) if d == "left" else pt


def arm_by_x(bt, anim, d, f, side):
    """The arm part on the viewer's `side` ("left" / "right")."""
    ps = melee.parts(bt, anim, d, f)[:2]
    return (min if side == "left" else max)(ps, key=lambda q: q[:, 1].mean())


def timed(steps):
    """[(layers, t, hand, release)] -> frames, a `hand` point on every one."""
    out = []
    for layers, t, hand, release in steps:
        fr = {"t": t, "layers": layers, "points": {"hand": [int(round(hand[0])), int(round(hand[1]))]}}
        if release:
            fr["events"] = ["release"]
        out.append(fr)
    return out


def shift(pt, dx, dy=0):
    return (pt[0] + dx, pt[1] + dy)


# ----------------------------------------------------------------------------- timing
# wind-up, cocked (held), over the top, release, follow-through, recover, standing
T = [110, 220, 60, 60, 110, 120, 140]
RELEASE = 3          # the frame that fires `release`


# ----------------------------------------------------------------------------- side
# Facing right (left mirrors it): the frames, how far the upper body leans (+ forward), how
# far the whole frame moves (the half-slash lunge pulled back, so the step stays small) and a
# hint at the throwing (near) hand.
LEAN_BACK = 1
LEAN_FORWARD = 1
STEP_BACK = 3        # the release's lunge is drawn this far behind where LPC draws it: its feet
                     # where the standing ones are, the front one 2-3 px further
SIDE = [
    # frame,                lean,          move,        hand hint
    (("spellcast", 4),      0,             0,           (13, 36)),
    (("spellcast", 5),      -LEAN_BACK,    0,           (14, 26)),
    (("shoot", 6),          LEAN_FORWARD,  0,           (31, 30)),
    (("1h_halfslash", 3),   0,             -STEP_BACK,  (59, 41)),
    (("1h_halfslash", 5),   0,             -1,          (38, 45)),
    (("slash", 2),          0,             0,           (22, 49)),
    (("idle", 0),           0,             0,           (23, 49)),
]


def throw_side(a, d):
    bt = a.bt
    s = 1 if d == "right" else -1
    steps = []
    for i, ((anim, f), lean, move, hint) in enumerate(SIDE):
        hand = hand_at(bt, anim, d, f, mirror(hint, d))
        if lean:
            p = melee.Pose(a, anim, d, f)
            layers = p.layers(lean * s, 0)
            hand = shift(hand, lean * s)
        else:
            layers = [L(a.frame(anim, d, f), move * s)]
            hand = shift(hand, move * s)
        log(bt, d, i, anim, f, hand)
        steps.append((layers, T[i], hand, i == RELEASE))
    return timed(steps)


# ----------------------------------------------------------------------------- facing the camera
# The throwing arm is on the viewer's right. Rects of the raised arm (spellcast 5) and where
# the fist goes on the release (in front of the shoulder, by the chin; the arm foreshortened
# behind it, at the viewer).
RAISED_DOWN = [39, 22, 56, 41]
OVER_DOWN = (-3, -1)          # the raised arm coming in over the shoulder
RELEASE_DOWN = (41, 33)       # the fist on the release
LEAN_DOWN = 1                 # the upper body leans towards the viewer


def throw_down(a):
    bt = a.bt
    d = "down"
    S = ("idle", d, 0)
    stand_r = arm_by_x(bt, *S, "right")
    stand_l = arm_by_x(bt, *S, "left")
    p = melee.Pose(a, *S, erase=[rect_of(stand_r), rect_of(stand_l)], tag="upper-noarms")
    pr = melee.Pose(a, *S, erase=[rect_of(stand_r)], tag="upper-noright")
    own_left = a.arm_box("leftarm", *S, stand_l)

    raised = a.hand("raised", "spellcast", d, 5, RAISED_DOWN)
    raised_hand = hand_at(bt, "spellcast", d, 5, (52, 24))
    fwd_l = a.arm_box("fwdleft", "spellcast", d, 1, arm_by_x(bt, "spellcast", d, 1, "left"))
    fwd_r_part = arm_by_x(bt, "spellcast", d, 1, "right")
    fwd_r = a.arm_box("fwdright", "spellcast", d, 1, fwd_r_part)
    across_part = arm_by_x(bt, "spellcast", d, 2, "right")
    across = a.arm_box("acrossright", "spellcast", d, 2, across_part)

    fx, fy = melee.fist_of(bt, *S, stand_r)
    fist = a.cut("fist", "arms", *S, rects=[[fx - 3, fy - 3, fx + 4, fy + 4]])
    ox, oy = RELEASE_DOWN[0] - fx, RELEASE_DOWN[1] - fy

    slash = ("slash", d, 4)
    wind = hand_at(bt, *slash, (54, 40))
    steps = [
        ([L(a.frame(*slash))], T[0], wind, False),
        (p.layers(0, 0, front=[L(fwd_l), L(raised)]), T[1], raised_hand, False),
        (p.layers(0, 0, front=[L(fwd_l), L(raised, *OVER_DOWN)]), T[2], shift(raised_hand, *OVER_DOWN), False),
        (pr.layers(0, LEAN_DOWN, top=[L(fist, ox, oy + LEAN_DOWN)]), T[3], (RELEASE_DOWN[0], RELEASE_DOWN[1] + LEAN_DOWN),
         True),
        (p.layers(0, LEAN_DOWN, front=[L(own_left, 0, LEAN_DOWN), L(across, 0, LEAN_DOWN)]), T[4],
         shift(hand_at(bt, "spellcast", d, 2, (34, 44)), 0, LEAN_DOWN), False),
        (p.layers(0, 0, front=[L(fwd_l), L(fwd_r)]), T[5], hand_at(bt, "spellcast", d, 1, (42, 46)), False),
        ([L(a.frame(*S))], T[6], hand_at(bt, *S, (44, 48)), False),
    ]
    for i, st in enumerate(steps):
        log(bt, d, i, st[2])
    return timed(steps)


# ----------------------------------------------------------------------------- away from the camera
# The throwing arm is on the viewer's right. The raised arm (spellcast 5), its hand alone
# (going up past the head, behind it: thrown forward, away from the camera) and where it goes.
RAISED_UP = [39, 20, 57, 42]
HAND_UP = [46, 20, 57, 33]
OVER_UP = (44, 18)            # the hand over the shoulder, by the head
RELEASE_UP = (39, 12)         # the hand on the release, past the top of the head
LEAN_UP = -1                  # leaning forward (away): the upper body a pixel up
HIDDEN_UP = (29, 44)          # the follow-through: the hand in front of the body, hidden


def throw_up(a):
    bt = a.bt
    d = "up"
    S = ("idle", d, 0)
    stand_r = arm_by_x(bt, *S, "right")
    stand_l = arm_by_x(bt, *S, "left")
    p = melee.Pose(a, *S, erase=[rect_of(stand_r), rect_of(stand_l)], tag="upper-noarms")
    pr = melee.Pose(a, *S, erase=[rect_of(stand_r)], tag="upper-noright")

    raised = a.hand("raised", "spellcast", d, 5, RAISED_UP)
    hand = a.hand("raisedhand", "spellcast", d, 5, HAND_UP)
    hx, hy = hand_at(bt, "spellcast", d, 5, (53, 23))
    fwd_l = a.arm_box("fwdleft", "spellcast", d, 1, arm_by_x(bt, "spellcast", d, 1, "left"))
    fwd_r = a.arm_box("fwdright", "spellcast", d, 1, arm_by_x(bt, "spellcast", d, 1, "right"))

    slash = ("slash", d, 4)
    wind = hand_at(bt, *slash, (51, 28))
    o1 = (OVER_UP[0] - hx, OVER_UP[1] - hy)
    o2 = (RELEASE_UP[0] - hx, RELEASE_UP[1] - hy)
    steps = [
        ([L(a.frame(*slash))], T[0], wind, False),
        (p.layers(0, 0, front=[L(fwd_l), L(raised)]), T[1], (hx, hy), False),
        (pr.layers(0, LEAN_UP, behind=[L(hand, *o1)]), T[2], OVER_UP, False),
        (pr.layers(0, LEAN_UP, behind=[L(hand, *o2)]), T[3], RELEASE_UP, True),
        (pr.layers(0, 0), T[4], HIDDEN_UP, False),
        (p.layers(0, 0, front=[L(fwd_l), L(fwd_r)]), T[5], hand_at(bt, "spellcast", d, 1, (42, 46)), False),
        ([L(a.frame(*S))], T[6], hand_at(bt, *S, (44, 48)), False),
    ]
    for i, st in enumerate(steps):
        log(bt, d, i, st[2])
    return timed(steps)


# ----------------------------------------------------------------------------- build
ACTIONS = [
    ("throw", "Throw", False),
]


def build(bt):
    a = Author(bt)
    dirs = {"throw": {"up": throw_up(a), "left": throw_side(a, "left"), "down": throw_down(a),
                      "right": throw_side(a, "right")}}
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
