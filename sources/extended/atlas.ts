// The extended export without repeated drawings.
//
// Every frame of the standard sheet is split into parts by layer group (back hair,
// gear, body, head...); where the extended actions already cut the legs of that
// frame, the body is split into those legs plus the rest. A direction's head is one
// drawing that every frame of that direction draws (see "one head per direction"),
// with what hangs from it as a part of its own. Identical parts are stored once in
// a packed atlas, and every action, LPC's own and the extended ones, becomes a list
// of layers over those parts; a piece an extended action cut out of a standard frame
// is drawn with that frame's parts where it holds them whole. Each split is checked
// pixel by pixel against the original frame; a frame that cannot be rebuilt exactly
// is stored whole.

import { ANIMATION_CONFIGS, ANIMATION_OFFSETS } from "../state/constants.ts";
import {
  EXTENDED_DIRECTIONS,
  type ExportedPiece,
  type ExtendedAction,
  type ExtendedDirection,
  type ExtendedFrame,
  type ExtendedLayer,
  type Point,
  type RectXYWH,
} from "./format.ts";
import type { ExtendedGroup } from "./groups.ts";
import { CLASSIC_ROWS, shelfPack } from "./layout.ts";
import {
  FrameReliefs,
  packMaps,
  pieceMaps,
  type PieceMaps,
} from "./piece-maps.ts";
import { CELL, makeRgba, type Rgba } from "./pixels.ts";
import { preRotateActions, type RotateFn } from "./prerotate.ts";

/** LPC's own animations play at 8 FPS in the app preview. */
export const STANDARD_FRAME_MS = 125;

export type AtlasInput = {
  /** The composited spritesheet (standard rows at their usual place). */
  standard: Rgba;
  /** The character drawn once per layer group, one band per animation. */
  groups: Record<ExtendedGroup, Rgba>;
  /** Y of an animation band inside `groups` (`ANIMATION_OFFSETS` names), or null. */
  bandY: (animation: string) => number | null;
  /** Image holding the cut pieces of the extended actions. */
  regionImage: Rgba | null;
  /** Cut pieces of the extended actions (rects inside `regionImage`). */
  regionPieces: Record<string, ExportedPiece>;
  /** Extended pieces that are whole standard frames, by frame name (pivot in cell coordinates). */
  framePieces: Record<string, ExportedPiece>;
  /** Extended actions, in display order. */
  extendedActions: readonly { id: string; action: ExtendedAction }[];
  /**
   * Region pieces that stay one piece whatever they hold (the loose fragments of
   * `parts`, which name them).
   */
  keepWhole?: ReadonlySet<string>;
  /** Region pieces cut as heads (recipe kind `head`): drawn as the direction's head. */
  headPieces?: ReadonlySet<string>;
  /** The chin row of the standing frames by direction (see `STANDING_CHIN`). */
  chin?: Partial<Record<ExtendedDirection, number>>;
  /** Atlas width (default: about square). */
  width?: number;
  /**
   * Bake turned layers of the extended actions as pre-turned pieces with this
   * function (see prerotate.ts); `tag` names the method in the piece names.
   * Without it the layers keep their angle.
   */
  rotate?: { tag: string; fn: RotateFn };
  /**
   * Also make the lighting maps (piece-maps.ts): the relief of every source frame,
   * cut like the pieces, packed with the same layout as the atlas.
   */
  maps?: boolean;
};

export type AtlasResult = {
  image: Rgba;
  /** The lighting maps, same size and rects as `image` (when `input.maps`). */
  maps?: PieceMaps;
  pieces: Record<string, ExportedPiece>;
  /** Every non-empty frame of the standard sheet (`walk_down_0`...) as its pieces, in draw order. */
  frames: Record<string, string[]>;
  actions: Record<string, ExtendedAction>;
  /** Extended actions first, then LPC's own. */
  order: string[];
  stats: {
    /** Non-empty standard frames. */
    frames: number;
    /** Standard frames that had to be stored whole. */
    whole: number;
    /** Distinct images in the atlas. */
    images: number;
  };
};

type StandardFrame = {
  name: string;
  /** `ANIMATION_OFFSETS` name of the band it belongs to. */
  band: string;
  x: number;
  y: number;
  dirRow: number;
  /** Where the character faces; null in the rows without directions (hurt, climb). */
  dir: ExtendedDirection | null;
};

type Part = { label: string; cell: Rgba };

const GROUP_PARTS: readonly [ExtendedGroup, string][] = [
  ["headBack", "headback"],
  ["gearBack", "gearback"],
  ["body", "body"],
  ["gear", "gear"],
  ["head", "head"],
];

/** Every cell of the standard sheet, named like the universal-sheet JSONs (`walk_up_3`, `hurt_2`). */
export function standardFrames(): StandardFrame[] {
  const bandOfRow = new Map<number, string>();
  for (const [name, y] of Object.entries(ANIMATION_OFFSETS)) {
    bandOfRow.set(y / CELL, name);
  }
  const frames: StandardFrame[] = [];
  for (const row of CLASSIC_ROWS) {
    // a row without a drawn band is still exported, as whole frames
    const band = bandOfRow.get(row.row) ?? row.name;
    const dirs = row.directional ? EXTENDED_DIRECTIONS : [null];
    dirs.forEach((dir, dirRow) => {
      for (let i = 0; i < row.frames; i++) {
        frames.push({
          name: dir ? `${row.name}_${dir}_${i}` : `${row.name}_${i}`,
          band,
          x: i * CELL,
          y: (row.row + dirRow) * CELL,
          dirRow,
          dir,
        });
      }
    });
  }
  return frames;
}

/** Height of the standard rows (the last one is `1h_halfslash`, rows 50..53). */
export const STANDARD_SHEET_HEIGHT = Math.max(
  ...CLASSIC_ROWS.map((r) => (r.row + (r.directional ? 4 : 1)) * CELL),
);

// ---- pixels ------------------------------------------------------------------

/** Copy of `[x, y, w, h]` of `src` (transparent outside it), a row at a time. */
function crop(src: Rgba, x: number, y: number, w: number, h: number): Rgba {
  const out = makeRgba(w, h);
  const x0 = Math.max(0, x);
  const x1 = Math.min(src.width, x + w);
  if (x1 <= x0) return out;
  for (let j = 0; j < h; j++) {
    const sy = y + j;
    if (sy < 0 || sy >= src.height) continue;
    const s = (sy * src.width + x0) * 4;
    out.data.set(src.data.subarray(s, s + (x1 - x0) * 4), (j * w + x0 - x) * 4);
  }
  return out;
}

const cropRect = (src: Rgba, [x, y, w, h]: RectXYWH): Rgba =>
  crop(src, x, y, w, h);

/** The pixels as 32-bit words (one per pixel), for fast compares and copies. */
const words = (img: Rgba): Uint32Array =>
  new Uint32Array(img.data.buffer, img.data.byteOffset, img.data.length >> 2);

/** Alpha of a pixel word (byte order is RGBA in memory on every platform we run). */
const ALPHA_SHIFT =
  new Uint8Array(new Uint32Array([1]).buffer)[0] === 1 ? 24 : 0;
const alphaOf = (word: number): number => (word >>> ALPHA_SHIFT) & 0xff;

function isEmpty(img: Rgba): boolean {
  const w = words(img);
  for (let i = 0; i < w.length; i++) if (alphaOf(w[i]) !== 0) return false;
  return true;
}

/** Source-over of `src` onto `dst` (same size, straight alpha). */
function drawOver(dst: Rgba, src: Rgba): void {
  const d = dst.data;
  const s = src.data;
  const dw = words(dst);
  const sw = words(src);
  for (let i = 0; i < s.length; i += 4) {
    const sa = s[i + 3];
    if (sa === 0) continue;
    const da = d[i + 3];
    if (sa === 255 || da === 0) {
      dw[i >> 2] = sw[i >> 2];
      continue;
    }
    const a = sa / 255;
    const b = (da / 255) * (1 - a);
    const out = a + b;
    for (let c = 0; c < 3; c++) {
      d[i + c] = Math.round((s[i + c] * a + d[i + c] * b) / out);
    }
    d[i + 3] = Math.round(out * 255);
  }
}

/** Copy the 64x64 cell at `x, y` of `src` into `into` (transparent outside `src`). */
function copyCell(src: Rgba, x: number, y: number, into: Rgba): Rgba {
  const s = words(src);
  const d = words(into);
  d.fill(0);
  const i0 = Math.max(0, -x);
  const i1 = Math.min(CELL, src.width - x);
  const j0 = Math.max(0, -y);
  const j1 = Math.min(CELL, src.height - y);
  for (let j = j0; j < j1; j++) {
    const from = (y + j) * src.width + x;
    const to = j * CELL;
    for (let i = i0; i < i1; i++) d[to + i] = s[from + i];
  }
  return into;
}

/** `img` placed with its top-left at `at` inside the cell `into`. */
function placeInCell(img: Rgba, at: Point, into: Rgba): Rgba {
  const s = words(img);
  const d = words(into);
  d.fill(0);
  for (let y = 0; y < img.height; y++) {
    const cy = at[1] + y;
    if (cy < 0 || cy >= CELL) continue;
    for (let x = 0; x < img.width; x++) {
      const cx = at[0] + x;
      if (cx >= 0 && cx < CELL) d[cy * CELL + cx] = s[y * img.width + x];
    }
  }
  return into;
}

/** Pixels of `whole` that `part` does not already draw identically, into `into`. */
function minus(whole: Rgba, part: Rgba, into: Rgba): Rgba {
  const w = words(whole);
  const p = words(part);
  const o = words(into);
  for (let i = 0; i < w.length; i++) {
    o[i] = alphaOf(w[i]) !== 0 && w[i] !== p[i] ? w[i] : 0;
  }
  return into;
}

/** Bounds of the non-transparent pixels of an image (a cell...), or null when it is empty. */
function cellBounds(img: Rgba): RectXYWH | null {
  const w = words(img);
  let y0 = -1;
  let y1 = -1;
  let x0 = img.width;
  let x1 = -1;
  for (let y = 0; y < img.height; y++) {
    const row = y * img.width;
    let first = -1;
    let last = -1;
    for (let x = 0; x < img.width; x++) {
      if (alphaOf(w[row + x]) === 0) continue;
      if (first < 0) first = x;
      last = x;
    }
    if (first < 0) continue;
    if (y0 < 0) y0 = y;
    y1 = y;
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
  }
  return y0 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

/**
 * Draw `parts` in order and compare with `original`. Pixels that differ are
 * returned as a `rest` part drawn on top; null when that cannot reproduce them
 * (a translucent pixel over something else).
 */
function restAfter(
  parts: readonly Part[],
  original: Rgba,
  scratch: Scratch,
  /** Pixels where the parts may draw what the original does not (see `HEAD_EXTRA`). */
  allowed: Uint8Array | null = null,
): Rgba | null {
  const composite = scratch.cell("composite");
  composite.data.fill(0);
  for (const p of parts) drawOver(composite, p.cell);
  const rest = scratch.cell("rest");
  const c = words(composite);
  const o = words(original);
  const r = words(rest);
  r.fill(0);
  for (let i = 0; i < o.length; i++) {
    if (c[i] === o[i] || allowed?.[i]) continue;
    if (alphaOf(o[i]) === 255 || alphaOf(c[i]) === 0) r[i] = o[i];
    else return null;
  }
  return rest;
}

function hashRgba(img: Rgba): number {
  const w = words(img);
  let h = (2166136261 ^ img.width ^ (img.height << 16)) >>> 0;
  for (let i = 0; i < w.length; i++) {
    h ^= w[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/** Hash of the `[x, y, w, h]` region of a cell, equal to `hashRgba` of its crop. */
function hashRegion(cell: Rgba, [x, y, w, h]: RectXYWH): number {
  const c = words(cell);
  let hash = (2166136261 ^ w ^ (h << 16)) >>> 0;
  for (let j = 0; j < h; j++) {
    const row = (y + j) * cell.width + x;
    for (let i = 0; i < w; i++) {
      hash ^= c[row + i];
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  }
  return hash;
}

function sameRegion(img: Rgba, cell: Rgba, [x, y, w, h]: RectXYWH): boolean {
  if (img.width !== w || img.height !== h) return false;
  const a = words(img);
  const c = words(cell);
  for (let j = 0; j < h; j++) {
    const row = (y + j) * cell.width + x;
    for (let i = 0; i < w; i++) if (a[j * w + i] !== c[row + i]) return false;
  }
  return true;
}

function sameImage(a: Rgba, b: Rgba): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  const x = words(a);
  const y = words(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

// ---- one head per direction ----------------------------------------------------------
//
// The character is pieces, and its head is one piece per direction: the front, the
// back, each profile. LPC draws a direction's head once and moves it with the body
// (walk, run, idle, shoot, slash... show it a pixel or two higher, lower or aside),
// though some animations redraw a few of its pixels: those redraws are not kept.
// What changes from frame to frame is what hangs from the head (a scarf, a hood's
// drape, long hair swinging) and the arm that passes in front of the face. So the
// head of a direction is the pixels of the standing frame's head down to its chin
// (`STANDING_CHIN`: what hangs below it is a piece apart, that an action can leave out
// or draw an arm over) that most walk frames show unchanged and (almost) all the
// others hide behind something drawn in front (what swings at the height of the head
// stays out). Every frame facing that way draws it (`head`), then what its own head
// group draws outside it (`hang`); an arm in front of the face, where LPC erased the
// head for it, is drawn again over the head (`rest`, see `restAfter`). The pieces the
// extended actions cut as heads are that same head, plus what they hold outside it;
// where such a piece was empty inside the head, what the action drew under it showed,
// and that is drawn over the head (`front`, see `showThroughHoles`).

/**
 * The chin of LPC's human base head in the standing frames (`walk_<dir>_0`), by body
 * type: the last row of the head, as the falls and the looks cut it (rows below it are
 * the neck and what hangs from the head).
 */
export const STANDING_CHIN: Record<
  string,
  Record<ExtendedDirection, number>
> = {
  male: { up: 33, left: 35, down: 35, right: 35 },
  female: { up: 32, left: 35, down: 35, right: 35 },
};

/**
 * How far (px) a frame's head may sit from the standing frame's, along x and y (LPC's
 * one-handed slashes draw the character up to 10 px aside in its cell, sitting 8 px lower).
 */
const HEAD_REACH = 12;

/** Every shift within `HEAD_REACH`, the smallest first. */
const SHIFTS: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  for (let dy = -HEAD_REACH; dy <= HEAD_REACH; dy++)
    for (let dx = -HEAD_REACH; dx <= HEAD_REACH; dx++) out.push([dx, dy]);
  return out.sort(
    (a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]),
  );
})();
/** How far (px) from a good hint `bestShift` still looks (see `bestShift`). */
const HINT_REACH = 2;
/** A frame helps find the head when it shows this share of the standing head unchanged. */
const HEAD_ALIKE = 0.6;
/** A pixel belongs to the head when this share of those frames shows it unchanged... */
const HEAD_SAME = 0.75;
/** ...and this share shows it unchanged or hides it behind an opaque pixel. */
const HEAD_STEADY = 0.95;
/**
 * A frame's head group (or a piece cut as a head) is the direction's head when, placed
 * where it fits best, it shows at least this share of it unchanged; below that it is
 * not a head seen that way (a lock of hair cut apart, a head turned in the art).
 */
const HEAD_USE = 0.5;

/** The opaque pixels of a cell: their indices and words. */
type Opaque = { at: Int32Array; word: Uint32Array };

function opaquePixels(cell: Rgba): Opaque {
  const w = words(cell);
  const at: number[] = [];
  for (let i = 0; i < w.length; i++) if (alphaOf(w[i]) !== 0) at.push(i);
  return {
    at: Int32Array.from(at),
    word: Uint32Array.from(at, (i) => w[i]),
  };
}

/**
 * The shift of `px` (a cell's pixels) that `cell` shows most of unchanged, and how many;
 * a shift showing fewer than `need` is not looked at further (`same` is then -1).
 */
function bestShift(
  px: Opaque,
  cell: Rgba,
  need = 0,
  /** A shift to try first (where the head sat in the frame a piece was cut from). */
  hint?: readonly [number, number],
): { dx: number; dy: number; same: number } {
  const w = words(cell);
  const n = px.at.length;
  let best = { dx: 0, dy: 0, same: -1 };
  // a shift shows no more of it than the cell draws in the rows (and the columns) it
  // lands on: the most each `dy` (each `dx`) can show
  const cellRows = new Int32Array(CELL);
  const cellCols = new Int32Array(CELL);
  let opaque = 0;
  for (let i = 0; i < w.length; i++)
    if (alphaOf(w[i]) !== 0) {
      cellRows[(i / CELL) | 0]++;
      cellCols[i % CELL]++;
      opaque++;
    }
  if (opaque < need) return best;
  const pxRows = new Int32Array(CELL);
  const pxCols = new Int32Array(CELL);
  for (let k = 0; k < n; k++) {
    pxRows[(px.at[k] / CELL) | 0]++;
    pxCols[px.at[k] % CELL]++;
  }
  const cap = (counts: Int32Array, cells: Int32Array, d: number): number => {
    let most = 0;
    for (let i = Math.max(0, -d); i < Math.min(CELL, CELL - d); i++)
      most += Math.min(counts[i], cells[i + d]);
    return most;
  };
  const span = 2 * HEAD_REACH + 1;
  const rowCap = Array.from({ length: span }, (_, i) =>
    cap(pxRows, cellRows, i - HEAD_REACH),
  );
  const colCap = Array.from({ length: span }, (_, i) =>
    cap(pxCols, cellCols, i - HEAD_REACH),
  );
  const capOf = (dx: number, dy: number): number =>
    Math.abs(dx) > HEAD_REACH || Math.abs(dy) > HEAD_REACH
      ? n
      : Math.min(rowCap[dy + HEAD_REACH], colCap[dx + HEAD_REACH]);
  // the smallest shifts first, so a tie keeps the smaller one; a shift is dropped as
  // soon as it misses more pixels than the best one so far (or than `need` allows)
  for (const [dx, dy] of hint ? [hint, ...SHIFTS] : SHIFTS) {
    if (best.same === n) break;
    if (capOf(dx, dy) < Math.max(best.same + 1, Math.ceil(need))) continue;
    // a hint that shows enough of it: only the shifts next to it
    if (
      hint &&
      best.same >= 0 &&
      Math.max(Math.abs(dx - hint[0]), Math.abs(dy - hint[1])) > HINT_REACH
    )
      continue;
    let same = 0;
    let missed = 0;
    const most = n - Math.max(best.same, Math.ceil(need) - 1);
    for (let k = 0; k < n && missed < most; k++) {
      const x = (px.at[k] % CELL) + dx;
      const y = ((px.at[k] / CELL) | 0) + dy;
      if (
        x >= 0 &&
        y >= 0 &&
        x < CELL &&
        y < CELL &&
        w[y * CELL + x] === px.word[k]
      )
        same++;
      else missed++;
    }
    if (missed < most && same > best.same) best = { dx, dy, same };
  }
  return best;
}

/** The pixels of a cell moved by `dx, dy`, into `into` (what leaves the cell is lost). */
function shiftCell(cell: Rgba, dx: number, dy: number, into: Rgba): Rgba {
  const s = words(cell);
  const d = words(into);
  d.fill(0);
  for (let y = 0; y < CELL; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= CELL) continue;
    for (let x = 0; x < CELL; x++) {
      const tx = x + dx;
      if (tx >= 0 && tx < CELL) d[ty * CELL + tx] = s[y * CELL + x];
    }
  }
  return into;
}

/** The pixels `own` draws where `head` draws nothing, into `into`. */
function outside(own: Rgba, head: Rgba, into: Rgba): Rgba {
  const o = words(own);
  const h = words(head);
  const d = words(into);
  for (let i = 0; i < o.length; i++) d[i] = alphaOf(h[i]) === 0 ? o[i] : 0;
  return into;
}

/** A direction's head: its pixels in the standing frame's cell, and where they are. */
type SharedHead = {
  cell: Rgba;
  px: Opaque;
  bounds: RectXYWH;
  /** Top-left of the standing frame in the standard sheet. */
  source: [number, number];
  /** Its image in the atlas, once stored. */
  image?: number;
};

/** The head of every direction (see above), from the standing frames `walk_<dir>_0`. */
function sharedHeads(
  input: AtlasInput,
  frames: readonly StandardFrame[],
): Map<ExtendedDirection, SharedHead> {
  const heads = new Map<ExtendedDirection, SharedHead>();
  const cell = makeRgba(CELL, CELL);
  const original = makeRgba(CELL, CELL);
  const headCell = (f: StandardFrame, into: Rgba): Rgba | null => {
    const band = input.bandY(f.band);
    return band === null
      ? null
      : copyCell(input.groups.head, f.x, band + f.dirRow * CELL, into);
  };
  for (const dir of EXTENDED_DIRECTIONS) {
    const standing = frames.find((f) => f.name === `walk_${dir}_0`);
    const ref = standing && headCell(standing, makeRgba(CELL, CELL));
    if (!standing || !ref) continue;
    // the head ends at the chin: what hangs below is not the head
    const chin = input.chin?.[dir];
    if (chin !== undefined) words(ref).fill(0, (chin + 1) * CELL);
    const px = opaquePixels(ref);
    if (px.at.length === 0) continue;
    const same = new Uint16Array(px.at.length);
    const hidden = new Uint16Array(px.at.length);
    let alike = 0;
    for (const f of frames) {
      // the walk: LPC draws the head over and over there, only moved; the other
      // animations redraw some of it their way, which the head does not follow
      if (f.dir !== dir || f.band !== "walk" || !headCell(f, cell)) continue;
      const shift = bestShift(px, cell, HEAD_ALIKE * px.at.length);
      if (shift.same < HEAD_ALIKE * px.at.length) continue;
      alike++;
      const w = words(cell);
      const o = words(copyCell(input.standard, f.x, f.y, original));
      for (let k = 0; k < px.at.length; k++) {
        const x = (px.at[k] % CELL) + shift.dx;
        const y = ((px.at[k] / CELL) | 0) + shift.dy;
        if (x < 0 || y < 0 || x >= CELL || y >= CELL) continue;
        const i = y * CELL + x;
        if (w[i] === px.word[k]) same[k]++;
        else if (alphaOf(w[i]) === 0 && alphaOf(o[i]) === 255) hidden[k]++;
      }
    }
    const head = makeRgba(CELL, CELL);
    const hw = words(head);
    for (let k = 0; k < px.at.length; k++)
      if (
        same[k] >= HEAD_SAME * alike &&
        same[k] + hidden[k] >= HEAD_STEADY * alike
      )
        hw[px.at[k]] = px.word[k];
    const bounds = cellBounds(head);
    if (!bounds) continue;
    heads.set(dir, {
      cell: head,
      px: opaquePixels(head),
      bounds,
      source: [standing.x, standing.y],
    });
  }
  return heads;
}

// ---- legs ---------------------------------------------------------------------------
//
// A body is its legs (`lower`) and the rest of it (`upper`): the legs of a pose are one
// drawing however many frames stand on them, while the arms and the trunk move. The
// legs the extended actions cut (`<frame>.lower`: the walk, the run, idle, the
// spell...) are the drawings of LPC's poses of the legs, and its other animations stand
// or step on those same legs, a pixel or two aside: a frame whose body shows one of
// them whole (each pixel the same, or under something the body draws over it) is drawn
// with those. Any other body is split at the waist (`STANDING_WAIST`).

/** How far (px) a frame's legs may sit from where they were cut, along x and y. */
const LEGS_REACH = 3;
/** Legs are worth a piece of their own when the body shows this share of them unchanged. */
const LEGS_USE = 0.8;

type Legs = { cell: Rgba; px: Opaque; bounds: RectXYWH };

/** A legs piece cut for an extended action (`<frame>.lower`), and its direction. */
const SOURCE_LOWER = /^[a-z0-9_]+_(up|left|down|right)_\d+\.lower$/;

/** The distinct legs cut for the extended actions, by direction (cell coordinates). */
function legsPool(input: AtlasInput): Map<ExtendedDirection, Legs[]> {
  const pool = new Map<ExtendedDirection, Legs[]>();
  if (!input.regionImage) return pool;
  const seen = new Set<string>();
  for (const [name, p] of Object.entries(input.regionPieces)) {
    const m = SOURCE_LOWER.exec(name);
    if (!m) continue;
    const dir = m[1] as ExtendedDirection;
    const cell = placeInCell(
      cropRect(input.regionImage, p.rect),
      p.at,
      makeRgba(CELL, CELL),
    );
    const key = `${dir}:${hashRgba(cell)}`;
    const bounds = cellBounds(cell);
    if (seen.has(key) || !bounds) continue;
    seen.add(key);
    const legs = { cell, px: opaquePixels(cell), bounds };
    pool.set(dir, [...(pool.get(dir) ?? []), legs]);
  }
  return pool;
}

/**
 * The legs of `pool` that `body` shows the most of, moved to where it shows them; none
 * of their pixels may fall where the body draws nothing.
 */
function legsIn(
  body: Rgba,
  pool: readonly Legs[],
): { legs: Legs; dx: number; dy: number } | null {
  const w = words(body);
  const b = cellBounds(body);
  if (!b) return null;
  let best: { legs: Legs; dx: number; dy: number } | null = null;
  let bestSame = 0;
  for (const legs of pool) {
    const n = legs.px.at.length;
    if (n <= bestSame) continue;
    const [lx, ly, lw, lh] = legs.bounds;
    for (let dy = -LEGS_REACH; dy <= LEGS_REACH; dy++) {
      if (ly + dy < b[1] || ly + lh + dy > b[1] + b[3]) continue;
      for (let dx = -LEGS_REACH; dx <= LEGS_REACH; dx++) {
        // legs that leave the body's box land where it draws nothing
        if (lx + dx < b[0] || lx + lw + dx > b[0] + b[2]) continue;
        // dropped as soon as it cannot show enough of them, nor more than the best
        const most = n - Math.max(Math.ceil(LEGS_USE * n), bestSame + 1);
        let same = 0;
        let k = 0;
        for (; k < n && k - same <= most; k++) {
          const x = (legs.px.at[k] % CELL) + dx;
          const y = ((legs.px.at[k] / CELL) | 0) + dy;
          if (x < 0 || y < 0 || x >= CELL || y >= CELL) break;
          const v = w[y * CELL + x];
          if (alphaOf(v) === 0) break;
          if (v === legs.px.word[k]) same++;
        }
        if (k === n && same >= LEGS_USE * n && same > bestSame) {
          best = { legs, dx, dy };
          bestSame = same;
        }
      }
    }
  }
  return best;
}

/**
 * The waist of LPC's standing pose, by direction: the first row of the legs, as the
 * extended actions cut idle's. A body that shows none of the cut legs is split there,
 * so a pose's legs are one drawing whatever its arms do above them.
 */
const STANDING_WAIST: Record<ExtendedDirection, number> = {
  up: 44,
  left: 43,
  down: 43,
  right: 43,
};

/** The rows of `body` from the direction's waist down, into `into`. */
function belowWaist(body: Rgba, dir: ExtendedDirection, into: Rgba): Rgba {
  const b = words(body);
  const d = words(into);
  const from = STANDING_WAIST[dir] * CELL;
  d.fill(0, 0, from);
  d.set(b.subarray(from), from);
  return into;
}

/** A way to split a frame: its parts, and the pixels they may draw that it lacks. */
type Candidate = { parts: Part[]; allowed: Uint8Array | null };

/** A frame's head drawn as the direction's head: that head and what hangs from it. */
type HeadInFrame = { head: Rgba; hang: Rgba; allowed: Uint8Array };

/**
 * The direction's head where the frame's head part (`own`) shows it, what hangs from it
 * in this frame, and `allowed`: the pixels where the head replaces LPC's own drawing of
 * it; null when the frame does not show that head (or it would leave the cell).
 */
function sharedHeadIn(
  own: Rgba,
  shared: SharedHead,
  original: Rgba,
  scratch: Scratch,
): (HeadInFrame & { dx: number; dy: number }) | null {
  const { dx, dy, same } = bestShift(
    shared.px,
    own,
    HEAD_USE * shared.px.at.length,
  );
  if (same < 0) return null;
  const [x, y, w, h] = shared.bounds;
  if (x + dx < 0 || y + dy < 0 || x + w + dx > CELL || y + h + dy > CELL)
    return null;
  const head = shiftCell(shared.cell, dx, dy, scratch.cell("sharedHead"));
  // inside the head, the head wins over LPC's drawing of it; where LPC left the head
  // empty and something opaque shows there (an arm in front), that stays, drawn over it
  const hw = words(head);
  const ow = words(own);
  const fw = words(original);
  const allowed = new Uint8Array(hw.length);
  for (let i = 0; i < hw.length; i++) {
    if (alphaOf(hw[i]) === 0 || ow[i] === hw[i]) continue;
    if (alphaOf(ow[i]) === 0 && alphaOf(fw[i]) === 255) continue;
    allowed[i] = 1;
  }
  return {
    head,
    hang: outside(own, head, scratch.cell("hang")),
    allowed,
    dx,
    dy,
  };
}

/** `parts` with the head part replaced by the direction's head and what hangs from it. */
function withSharedHead(
  parts: readonly Part[],
  placed: HeadInFrame,
): Candidate {
  const at = parts.findIndex((p) => p.label === "head");
  return {
    parts: [
      ...parts.slice(0, at),
      { label: "head", cell: placed.head },
      { label: "hang", cell: placed.hang },
      ...parts.slice(at + 1),
    ],
    allowed: placed.allowed,
  };
}

// ---- splitting a standard frame ------------------------------------------------

/** Reusable 64x64 cells: splitting ~350 frames does not allocate per frame. */
class Scratch {
  private readonly cells = new Map<string, Rgba>();

  cell(name: string): Rgba {
    let c = this.cells.get(name);
    if (!c) {
      c = makeRgba(CELL, CELL);
      this.cells.set(name, c);
    }
    return c;
  }
}

/**
 * The parts of a standard frame, in draw order, with their bounds. Cells are
 * scratch buffers: use them before splitting the next frame.
 */
function splitFrame(
  input: AtlasInput,
  frame: StandardFrame,
  original: Rgba,
  scratch: Scratch,
  /** The groups with something drawn (a character without a backpack skips those). */
  groups: readonly (readonly [ExtendedGroup, string])[],
  /** The head of each direction (see `sharedHeads`). */
  heads: ReadonlyMap<ExtendedDirection, SharedHead>,
  /** The legs cut for the extended actions, by direction (see `legsPool`). */
  legsByDir: ReadonlyMap<ExtendedDirection, Legs[]>,
  /** Where the direction's head sits in each frame that shows it, written here. */
  headShifts: Map<string, readonly [number, number]>,
): { parts: (Part & { bounds: RectXYWH })[]; whole: boolean } {
  const band = input.bandY(frame.band);
  const candidates: Candidate[] = [];
  const shared = frame.dir ? heads.get(frame.dir) : undefined;
  // every split has the same head part: the direction's head is placed once
  let placed: HeadInFrame | null | undefined;
  const headIn = (parts: readonly Part[]): HeadInFrame | null => {
    if (placed !== undefined) return placed;
    const own = parts.find((p) => p.label === "head")?.cell;
    const found =
      own && shared ? sharedHeadIn(own, shared, original, scratch) : null;
    if (found) headShifts.set(frame.name, [found.dx, found.dy]);
    return (placed = found);
  };
  /** Each split with the direction's head first, then with the frame's own head. */
  const push = (parts: Part[]): void => {
    const head = headIn(parts);
    if (head) candidates.push(withSharedHead(parts, head));
    candidates.push({ parts, allowed: null });
  };
  if (band !== null) {
    const y = band + frame.dirRow * CELL;
    const byGroup = groups.map(([g, label]) => ({
      label,
      cell: copyCell(input.groups[g], frame.x, y, scratch.cell(g)),
    }));

    // legs: the ones an extended action cut out of this frame, or else cut legs its
    // body shows whole, or else its body below the waist; the body becomes those legs
    // + the rest
    const lower = input.regionPieces[`${frame.name}.lower`];
    const bodyAt = byGroup.findIndex((p) => p.label === "body");
    const body = bodyAt >= 0 ? byGroup[bodyAt].cell : scratch.cell("body");
    let legs: Rgba | null = null;
    if (lower && input.regionImage) {
      legs = placeInCell(
        cropRect(input.regionImage, lower.rect),
        lower.at,
        scratch.cell("lower"),
      );
    } else if (bodyAt >= 0 && frame.dir) {
      const found = legsIn(body, legsByDir.get(frame.dir) ?? []);
      legs = found
        ? shiftCell(found.legs.cell, found.dx, found.dy, scratch.cell("lower"))
        : belowWaist(body, frame.dir, scratch.cell("lower"));
      if (isEmpty(legs)) legs = null;
    }
    if (legs) {
      push([
        ...byGroup.slice(0, bodyAt),
        { label: "lower", cell: legs },
        { label: "upper", cell: minus(body, legs, scratch.cell("upper")) },
        ...byGroup.slice(bodyAt + 1),
      ]);
    }
    push(byGroup);
  }
  for (const candidate of candidates) {
    const parts = candidate.parts
      .map((p) => ({ ...p, bounds: cellBounds(p.cell) }))
      .filter((p): p is Part & { bounds: RectXYWH } => p.bounds !== null);
    const rest = restAfter(parts, original, scratch, candidate.allowed);
    if (!rest) continue;
    const restBounds = cellBounds(rest);
    if (restBounds)
      parts.push({ label: "rest", cell: rest, bounds: restBounds });
    return { parts, whole: false };
  }
  return {
    parts: [{ label: "", cell: original, bounds: cellBounds(original)! }],
    whole: true,
  };
}

// ---- the atlas ---------------------------------------------------------------------

/** Distinct images, each stored once. */
class ImageSet {
  readonly images: Rgba[] = [];
  private readonly byHash = new Map<number, number[]>();

  add(img: Rgba): number {
    const h = hashRgba(img);
    const ids = this.byHash.get(h) ?? [];
    for (const id of ids) if (sameImage(this.images[id], img)) return id;
    return this.store(h, ids, img);
  }

  /** Like `add(crop(cell, bounds))`, copying the pixels only when they are new. */
  addRegion(cell: Rgba, bounds: RectXYWH): number {
    const h = hashRegion(cell, bounds);
    const ids = this.byHash.get(h) ?? [];
    for (const id of ids)
      if (sameRegion(this.images[id], cell, bounds)) return id;
    return this.store(h, ids, cropRect(cell, bounds));
  }

  private store(hash: number, ids: number[], img: Rgba): number {
    this.images.push(img);
    ids.push(this.images.length - 1);
    this.byHash.set(hash, ids);
    return this.images.length - 1;
  }
}

type PieceDef = { image: number; at: Point; pivot: Point };

const samePoint = (a: Point, b: Point): boolean =>
  a[0] === b[0] && a[1] === b[1];

/** Pieces by name; a name taken by a different piece gets a `#2`, `#3`... suffix. */
class PieceSet {
  readonly defs: Record<string, PieceDef> = {};

  add(base: string, def: PieceDef, strictPivot: boolean): string {
    for (let k = 1; ; k++) {
      const name = k === 1 ? base : `${base}#${k}`;
      const existing = this.defs[name];
      if (!existing) {
        this.defs[name] = def;
        return name;
      }
      if (
        existing.image === def.image &&
        samePoint(existing.at, def.at) &&
        (!strictPivot || samePoint(existing.pivot, def.pivot))
      ) {
        return name;
      }
    }
  }
}

/** Runs of a frame cycle: `[0, 0, 1]` → frame 0 for 2 ticks, frame 1 for 1. */
function cycleRuns(
  cycle: readonly number[],
): { frame: number; ticks: number }[] {
  const runs: { frame: number; ticks: number }[] = [];
  for (const frame of cycle) {
    const last = runs[runs.length - 1];
    if (last && last.frame === frame) last.ticks++;
    else runs.push({ frame, ticks: 1 });
  }
  return runs;
}

function labelOf(id: string): string {
  const text = id.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function standardActions(
  frameLayers: ReadonlyMap<string, string[]>,
): Record<string, ExtendedAction> {
  const actions: Record<string, ExtendedAction> = {};
  for (const [id, config] of Object.entries(ANIMATION_CONFIGS)) {
    const row = CLASSIC_ROWS.find((r) => r.row === config.row);
    if (!row) continue;
    const runs = cycleRuns(config.cycle);
    const directions = {} as Record<ExtendedDirection, ExtendedFrame[]>;
    let drawn = false;
    for (const dir of EXTENDED_DIRECTIONS) {
      directions[dir] = runs.map(({ frame, ticks }) => {
        const name = row.directional
          ? `${row.name}_${dir}_${frame}`
          : `${row.name}_${frame}`;
        const layers = (frameLayers.get(name) ?? []).map((p) => ({ p }));
        if (layers.length) drawn = true;
        return { t: ticks * STANDARD_FRAME_MS, layers };
      });
    }
    if (drawn)
      actions[id] = { label: labelOf(id), loop: id !== "hurt", directions };
  }
  return actions;
}

/** A layer that draws a whole frame (or a piece drawn as parts) as one layer per part. */
function expandLayer(
  layer: ExtendedLayer,
  frameLayers: ReadonlyMap<string, string[]>,
  framePieces: Record<string, string[]>,
  known: Record<string, PieceDef>,
): ExtendedLayer[] {
  const parts = framePieces[layer.p];
  if (parts) return parts.map((p) => ({ ...layer, p }));
  if (frameLayers.has(layer.p) || !known[layer.p]) return [];
  return [layer];
}

/** Every frame of `action` with its layers replaced by `fn`'s. */
function mapLayers(
  action: ExtendedAction,
  fn: (layers: readonly ExtendedLayer[]) => ExtendedLayer[],
): ExtendedAction {
  const directions = {} as Record<ExtendedDirection, ExtendedFrame[]>;
  for (const dir of EXTENDED_DIRECTIONS)
    directions[dir] = action.directions[dir].map((frame) => ({
      ...frame,
      layers: fn(frame.layers),
    }));
  return { ...action, directions };
}

// ---- what showed through a head --------------------------------------------------

/** A frame drawn whole: the cell in the middle of a square three cells wide. */
const VIEW = CELL * 3;

/**
 * Every pixel of a VIEW-sized frame that `layer` covers with the `w`x`h` image resting
 * at `at` (pivot relative to it), and the texel it takes, nearest, as a canvas
 * without smoothing draws it.
 */
function eachTexel(
  at: Point,
  pivot: Point,
  w: number,
  h: number,
  layer: ExtendedLayer,
  visit: (pixel: number, texel: number) => void,
  /** Only the pixels inside this rect of the frame. */
  clip: RectXYWH = [0, 0, VIEW, VIEW],
): void {
  const r = ((layer.r ?? 0) * Math.PI) / 180;
  const sx = layer.sx ?? 1;
  const sy = layer.sy ?? 1;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const pvx = at[0] + pivot[0] + (layer.x ?? 0) + CELL;
  const pvy = at[1] + pivot[1] + (layer.y ?? 0) + CELL;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [u, v] of [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h],
  ]) {
    const lx = (u - pivot[0]) * sx;
    const ly = (v - pivot[1]) * sy;
    const X = pvx + lx * cos - ly * sin;
    const Y = pvy + lx * sin + ly * cos;
    x0 = Math.min(x0, X);
    y0 = Math.min(y0, Y);
    x1 = Math.max(x1, X);
    y1 = Math.max(y1, Y);
  }
  const top = Math.max(clip[1], Math.floor(y0) - 1);
  const bottom = Math.min(clip[1] + clip[3], Math.ceil(y1) + 1);
  const left = Math.max(clip[0], Math.floor(x0) - 1);
  const right = Math.min(clip[0] + clip[2], Math.ceil(x1) + 1);
  for (let Y = top; Y < bottom; Y++) {
    for (let X = left; X < right; X++) {
      const dx = X + 0.5 - pvx;
      const dy = Y + 0.5 - pvy;
      const u = Math.floor((dx * cos + dy * sin) / sx + pivot[0] + 1e-9);
      const v = Math.floor((-dx * sin + dy * cos) / sy + pivot[1] + 1e-9);
      if (u >= 0 && v >= 0 && u < w && v < h) visit(Y * VIEW + X, v * w + u);
    }
  }
}

/** `img` drawn by `layer` over a VIEW-sized frame (source over). */
function drawLayer(
  out: Rgba,
  img: Rgba,
  def: PieceDef,
  layer: ExtendedLayer,
  clip?: RectXYWH,
): void {
  const a = layer.a ?? 1;
  const s = img.data;
  const d = out.data;
  eachTexel(
    def.at,
    def.pivot,
    img.width,
    img.height,
    layer,
    (pixel, texel) => {
      const si = texel * 4;
      const di = pixel * 4;
      const sa = (s[si + 3] / 255) * a;
      if (sa === 0) return;
      const b = (d[di + 3] / 255) * (1 - sa);
      const oa = sa + b;
      for (let c = 0; c < 3; c++)
        d[di + c] = Math.round((s[si + c] * sa + d[di + c] * b) / oa);
      d[di + 3] = Math.round(oa * 255);
    },
    clip,
  );
}

/** Where a head piece was empty inside the direction's head that replaces it. */
type Hole = {
  /** Cell pixels (CELL x CELL, the piece's cell coordinates). */
  mask: Uint8Array;
  /** Where in the cell the mask has pixels. */
  bounds: RectXYWH;
  /** The piece's pivot in cell coordinates. */
  pivotCell: Point;
};

/** Frame-sized buffers and what was found, kept across the frames of every action. */
type HoleCache = {
  memo: Map<string, string | null>;
  under: Rgba;
  shown: Rgba;
};

/**
 * A head piece of an extended action left empty where a hand or a gun in front of the
 * face showed, drawn under it. The head that replaces it is whole, so what showed
 * there, cut from the layers under it, is drawn over the head (`add` stores that
 * drawing, VIEW-sized, and names it).
 */
function showThroughHoles(
  layers: readonly ExtendedLayer[],
  holes: Readonly<Record<string, Hole>>,
  expand: (layer: ExtendedLayer) => ExtendedLayer[],
  piece: (name: string) => { img: Rgba; def: PieceDef } | null,
  add: (
    layer: ExtendedLayer,
    hole: Hole,
    view: Rgba,
    bounds: RectXYWH,
  ) => string,
  /** What showed through, by the layers down to the head (actions repeat frames). */
  cache: HoleCache,
): ExtendedLayer[] {
  const { memo, under, shown } = cache;
  const out: ExtendedLayer[] = [];
  layers.forEach((layer, j) => {
    out.push(layer);
    const hole = holes[layer.p];
    if (!hole) return;
    const key = JSON.stringify(layers.slice(0, j + 1));
    let name = memo.get(key);
    if (name === undefined) {
      // the hole as the frame draws it, then the layers under it, there only
      const at: number[] = [];
      const [hx, hy, hw, hh] = hole.bounds;
      eachTexel(
        [hx, hy],
        [hole.pivotCell[0] - hx, hole.pivotCell[1] - hy],
        hw,
        hh,
        layer,
        (pixel, texel) => {
          const u = texel % hw;
          const v = (texel / hw) | 0;
          if (hole.mask[(hy + v) * CELL + hx + u]) at.push(pixel);
        },
      );
      let x0 = VIEW;
      let y0 = VIEW;
      let x1 = -1;
      let y1 = -1;
      for (const i of at) {
        x0 = Math.min(x0, i % VIEW);
        x1 = Math.max(x1, i % VIEW);
        y0 = Math.min(y0, (i / VIEW) | 0);
        y1 = Math.max(y1, (i / VIEW) | 0);
      }
      const clip: RectXYWH = [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
      if (at.length)
        for (const below of layers.slice(0, j))
          for (const part of expand(below)) {
            const p = piece(part.p);
            if (p) drawLayer(under, p.img, p.def, part, clip);
          }
      const uw = words(under);
      const sw = words(shown);
      for (const i of at) if (alphaOf(uw[i]) !== 0) sw[i] = uw[i];
      const bounds = at.length ? cellBounds(cropRect(shown, clip)) : null;
      if (bounds) {
        bounds[0] += clip[0];
        bounds[1] += clip[1];
      }
      name = bounds ? add(layer, hole, shown, bounds) : null;
      memo.set(key, name);
      // the buffers are clean again for the next one
      if (at.length)
        for (let y = clip[1]; y < clip[1] + clip[3]; y++) {
          uw.fill(0, y * VIEW + clip[0], y * VIEW + clip[0] + clip[2]);
          sw.fill(0, y * VIEW + clip[0], y * VIEW + clip[0] + clip[2]);
        }
    }
    if (name) out.push({ p: name });
  });
  return out;
}

const SOURCE_NAME = /^(.+)_(up|left|down|right)_(\d+)$/;

/** Top-left in the standard sheet of the frame a piece was cut from (its name's prefix). */
function sourceCell(
  name: string,
  byName: ReadonlyMap<string, StandardFrame>,
): [number, number] | null {
  const prefix = name.split(".")[0].split("#")[0];
  const frame = byName.get(prefix);
  if (frame) return [frame.x, frame.y];
  const m = SOURCE_NAME.exec(prefix);
  const offset = m
    ? (ANIMATION_OFFSETS as Record<string, number | undefined>)[m[1]]
    : undefined;
  if (!m || offset === undefined) return null;
  const row =
    m[1] === "hurt" || m[1] === "climb"
      ? 0
      : EXTENDED_DIRECTIONS.indexOf(m[2] as ExtendedDirection);
  return [Number(m[3]) * CELL, offset + row * CELL];
}

/** A part of a standard frame as the atlas stores it. */
type FramePart = { label: string; image: number; at: Point };

/**
 * The parts of a frame that `piece` (an image resting at `at` in the same cell) holds
 * whole, pixel for pixel, and how many of its pixels they draw.
 */
function heldParts(
  piece: Rgba,
  at: Point,
  parts: readonly FramePart[],
  images: readonly Rgba[],
): { held: FramePart[]; covered: Uint8Array; count: number } {
  const p = words(piece);
  const covered = new Uint8Array(p.length);
  const held: FramePart[] = [];
  let count = 0;
  for (const part of parts) {
    const img = images[part.image];
    const w = words(img);
    const ox = part.at[0] - at[0];
    const oy = part.at[1] - at[1];
    const mine: number[] = [];
    let whole = true;
    for (let y = 0; y < img.height && whole; y++) {
      for (let x = 0; x < img.width; x++) {
        const v = w[y * img.width + x];
        if (alphaOf(v) === 0) continue;
        const px = x + ox;
        const py = y + oy;
        const i = py * piece.width + px;
        if (
          px < 0 ||
          py < 0 ||
          px >= piece.width ||
          py >= piece.height ||
          p[i] !== v ||
          covered[i]
        ) {
          whole = false;
          break;
        }
        mine.push(i);
      }
    }
    if (!whole || !mine.length) continue;
    held.push(part);
    for (const i of mine) covered[i] = 1;
    count += mine.length;
  }
  return { held, covered, count };
}

export function buildAtlas(input: AtlasInput): AtlasResult {
  const images = new ImageSet();
  const pieces = new PieceSet();
  /** Where each image's pixels were in the standard sheet (the first piece that drew it). */
  const sources: ({ cell: [number, number]; at: Point } | null)[] = [];
  const allFrames = standardFrames();
  const byName = new Map(allFrames.map((f) => [f.name, f]));

  // 1. pieces cut for the extended actions keep their names
  if (input.regionImage) {
    for (const [name, p] of Object.entries(input.regionPieces)) {
      const image = images.add(cropRect(input.regionImage, p.rect));
      if (sources.length === image) {
        const cell = sourceCell(name, byName);
        sources.push(cell && { cell, at: p.at });
      }
      pieces.add(name, { image, at: p.at, pivot: p.pivot }, true);
    }
  }

  // the head of each direction, one drawing (its pixels as the standing frame shows them)
  const heads = sharedHeads(input, allFrames);
  const legsByDir = legsPool(input);
  /** Where the direction's head sits in each standard frame that shows it. */
  const headShifts = new Map<string, readonly [number, number]>();
  for (const head of heads.values()) {
    const image = images.addRegion(head.cell, head.bounds);
    if (sources.length === image)
      sources.push({ cell: head.source, at: [head.bounds[0], head.bounds[1]] });
    head.image = image;
  }

  // 2. every standard frame, split into parts
  const frameLayers = new Map<string, string[]>();
  /** The parts of every split frame, by frame name. */
  const frameParts = new Map<string, FramePart[]>();
  /** Parts of the frames the extended actions draw whole, with the pivot they rotate around. */
  const framePieces: Record<string, string[]> = {};
  let frames = 0;
  let whole = 0;
  const scratch = new Scratch();
  const drawnGroups = GROUP_PARTS.filter(([g]) => !isEmpty(input.groups[g]));
  for (const frame of allFrames) {
    const original = copyCell(
      input.standard,
      frame.x,
      frame.y,
      scratch.cell("original"),
    );
    if (isEmpty(original)) continue;
    frames++;
    const split = splitFrame(
      input,
      frame,
      original,
      scratch,
      drawnGroups,
      heads,
      legsByDir,
      headShifts,
    );
    if (split.whole) whole++;
    const asPiece = input.framePieces[frame.name];
    const pivotCell: Point = asPiece?.pivot ?? [CELL / 2, CELL / 2];
    // LPC's own actions draw the parts untransformed, so any piece with the same
    // drawing and position will do; a frame the extended actions rotate needs
    // parts that turn around that frame's pivot.
    const names: string[] = [];
    const turning: string[] = [];
    const stored: FramePart[] = [];
    for (const part of split.parts) {
      const { bounds } = part;
      const at: Point = [bounds[0], bounds[1]];
      const image = images.addRegion(part.cell, bounds);
      if (sources.length === image)
        sources.push({ cell: [frame.x, frame.y], at });
      if (part.label) stored.push({ label: part.label, image, at });
      const base = part.label ? `${frame.name}.${part.label}` : frame.name;
      const def = {
        image,
        at,
        pivot: [pivotCell[0] - at[0], pivotCell[1] - at[1]] as Point,
      };
      names.push(pieces.add(base, def, false));
      if (asPiece) turning.push(pieces.add(base, def, true));
    }
    frameLayers.set(frame.name, names);
    frameParts.set(frame.name, stored);
    if (asPiece) framePieces[frame.name] = turning;
  }

  // 2b. a piece cut for an extended action out of a standard frame is drawn with the
  // parts of that frame it holds whole (its head, what hangs from it, its legs...), plus
  // what is left of it: the same drawing is not stored twice
  const heldBy: Record<string, string[]> = {};
  /**
   * Names the standard frames draw: a piece cut for an action with the same drawing as
   * a frame's part shares its name, and the frame still draws it as it is.
   */
  const drawnByFrames = new Set(
    [...frameLayers.values(), ...Object.values(framePieces)].flat(),
  );
  /**
   * `def`'s pixels where `keep` is set, as the piece `name` (removed when none), or
   * under a name of its own when the frames draw `name`; null when nothing is left.
   */
  const keepOnly = (
    name: string,
    def: PieceDef,
    img: Rgba,
    keep: (i: number) => boolean,
  ): string | null => {
    const pivotCell: Point = [
      def.at[0] + def.pivot[0],
      def.at[1] + def.pivot[1],
    ];
    const left = makeRgba(img.width, img.height);
    const lw = words(left);
    const iw = words(img);
    for (let i = 0; i < iw.length; i++) if (keep(i)) lw[i] = iw[i];
    const bounds = cellBounds(left);
    const shared = drawnByFrames.has(name);
    if (!bounds) {
      if (!shared) delete pieces.defs[name];
      return null;
    }
    const at: Point = [def.at[0] + bounds[0], def.at[1] + bounds[1]];
    const image = images.addRegion(left, bounds);
    if (sources.length === image) {
      const cell = sourceCell(name, byName);
      sources.push(cell && { cell, at });
    }
    const piece: PieceDef = {
      image,
      at,
      pivot: [pivotCell[0] - at[0], pivotCell[1] - at[1]],
    };
    if (shared) return pieces.add(name, piece, true);
    pieces.defs[name] = piece;
    return name;
  };
  // the pieces cut as heads: the direction's head, plus what they hold outside it
  const holes: Record<string, Hole> = {};
  for (const name of input.headPieces ?? []) {
    const def = pieces.defs[name];
    const prefix = name.split(".")[0].split("#")[0];
    const dir = byName.get(prefix)?.dir;
    const head = dir ? heads.get(dir) : undefined;
    if (!def || !head || head.image === undefined || input.keepWhole?.has(name))
      continue;
    const img = images.images[def.image];
    const cell = placeInCell(img, def.at, scratch.cell("regionHead"));
    const { dx, dy, same } = bestShift(
      head.px,
      cell,
      HEAD_USE * head.px.at.length,
      headShifts.get(prefix),
    );
    if (same < HEAD_USE * head.px.at.length) continue;
    const at: Point = [head.bounds[0] + dx, head.bounds[1] + dy];
    const pivotCell: Point = [
      def.at[0] + def.pivot[0],
      def.at[1] + def.pivot[1],
    ];
    const names = [
      pieces.add(
        `${prefix}.head`,
        {
          image: head.image,
          at,
          pivot: [pivotCell[0] - at[0], pivotCell[1] - at[1]],
        },
        true,
      ),
    ];
    // what the piece holds outside the head (in its own pixels)
    const hw = words(head.cell);
    const inHead = (i: number): boolean => {
      const x = (i % img.width) + def.at[0] - dx;
      const y = ((i / img.width) | 0) + def.at[1] - dy;
      return (
        x >= 0 &&
        y >= 0 &&
        x < CELL &&
        y < CELL &&
        alphaOf(hw[y * CELL + x]) !== 0
      );
    };
    const outsideHead = keepOnly(name, def, img, (i) => !inHead(i));
    if (outsideHead) names.push(outsideHead);
    heldBy[name] = names;
    // where it was empty inside the head: what is drawn under it showed there
    const cw = words(cell);
    const mask = new Uint8Array(CELL * CELL);
    let empty = 0;
    for (let y = Math.max(0, dy); y < Math.min(CELL, CELL + dy); y++) {
      for (let x = Math.max(0, dx); x < Math.min(CELL, CELL + dx); x++) {
        const i = y * CELL + x;
        if (alphaOf(cw[i]) !== 0 || alphaOf(hw[(y - dy) * CELL + x - dx]) === 0)
          continue;
        mask[i] = 1;
        empty++;
      }
    }
    if (empty) {
      const box = makeRgba(CELL, CELL);
      const bw = words(box);
      for (let i = 0; i < mask.length; i++) if (mask[i]) bw[i] = 0xffffffff;
      holes[name] = { mask, bounds: cellBounds(box)!, pivotCell };
    }
  }
  for (const name of Object.keys(input.regionPieces)) {
    if (heldBy[name]) continue;
    const def = pieces.defs[name];
    const parts = frameParts.get(name.split(".")[0].split("#")[0]);
    if (!def || !parts || input.keepWhole?.has(name)) continue;
    // a piece that is one of the frame's parts already is that part
    if (parts.some((p) => p.image === def.image && samePoint(p.at, def.at)))
      continue;
    const img = images.images[def.image];
    const { held, covered, count } = heldParts(
      img,
      def.at,
      parts,
      images.images,
    );
    const drawn = opaquePixels(img).at.length;
    if (!held.length || count * 2 < drawn) continue;
    const pivotCell: Point = [
      def.at[0] + def.pivot[0],
      def.at[1] + def.pivot[1],
    ];
    const names = held.map((part) =>
      pieces.add(
        `${name.split(".")[0]}.${part.label}`,
        {
          image: part.image,
          at: part.at,
          pivot: [pivotCell[0] - part.at[0], pivotCell[1] - part.at[1]],
        },
        true,
      ),
    );
    const left = keepOnly(name, def, img, (i) => !covered[i]);
    if (left) names.push(left);
    heldBy[name] = names;
  }

  // the lighting maps of every image so far (the pre-turned ones turn theirs)
  const maps: (PieceMaps | undefined)[] = [];
  if (input.maps) {
    const reliefs = new FrameReliefs(input.standard, CELL);
    images.images.forEach((img, i) => {
      const s = sources[i];
      maps.push(
        pieceMaps(img, s ? reliefs.source(s.cell[0], s.cell[1], s.at) : null),
      );
    });
  }

  // 3. actions: the extended ones (frame layers expanded into parts), then LPC's own
  const actions: Record<string, ExtendedAction> = {};
  const order: string[] = [];
  const asParts = { ...framePieces, ...heldBy };
  const expand = (layer: ExtendedLayer): ExtendedLayer[] =>
    expandLayer(layer, frameLayers, asParts, pieces.defs);
  const piece = (name: string): { img: Rgba; def: PieceDef } | null => {
    const def = pieces.defs[name];
    return def ? { img: images.images[def.image], def } : null;
  };
  /** What showed through a head piece, as a piece of its own drawn untransformed. */
  const addShown = (
    layer: ExtendedLayer,
    hole: Hole,
    view: Rgba,
    bounds: RectXYWH,
  ): string => {
    const image = images.addRegion(view, bounds);
    const at: Point = [bounds[0] - CELL, bounds[1] - CELL];
    if (sources.length === image) sources.push(null);
    if (input.maps && maps.length === image)
      maps.push(pieceMaps(images.images[image], null));
    const pivot: Point = [
      hole.pivotCell[0] + (layer.x ?? 0) - at[0],
      hole.pivotCell[1] + (layer.y ?? 0) - at[1],
    ];
    return pieces.add(
      `${layer.p.split(".")[0]}.front`,
      { image, at, pivot },
      false,
    );
  };
  const holeCache: HoleCache = {
    memo: new Map(),
    under: makeRgba(VIEW, VIEW),
    shown: makeRgba(VIEW, VIEW),
  };
  for (const { id, action } of input.extendedActions) {
    actions[id] = mapLayers(action, (layers) =>
      showThroughHoles(
        layers,
        holes,
        expand,
        piece,
        addShown,
        holeCache,
      ).flatMap(expand),
    );
    order.push(id);
  }
  if (input.rotate) {
    const { tag, fn } = input.rotate;
    preRotateActions(
      actions,
      [...order],
      (name) => {
        const def = pieces.defs[name];
        return def
          ? {
              image: images.images[def.image],
              at: def.at,
              pivot: def.pivot,
              maps: maps[def.image],
            }
          : null;
      },
      (base, piece) => {
        const image = images.add(piece.image);
        if (input.maps && maps.length === image) maps.push(piece.maps);
        return pieces.add(
          base,
          { image, at: piece.at, pivot: piece.pivot },
          true,
        );
      },
      fn,
      tag,
    );
  }
  for (const [id, action] of Object.entries(standardActions(frameLayers))) {
    if (actions[id]) continue;
    actions[id] = action;
    order.push(id);
  }

  // 4. pack every distinct image once, those no piece draws any more left out (a region
  // piece now drawn with its frame's parts)
  const used = new Set(Object.values(pieces.defs).map((d) => d.image));
  const kept = images.images.flatMap((img, i) =>
    used.has(i) ? [{ img, i }] : [],
  );
  const list = kept.map(({ img, i }) => ({
    name: String(i),
    w: img.width,
    h: img.height,
  }));
  const area = list.reduce((sum, p) => sum + (p.w + 1) * (p.h + 1), 0);
  const widest = list.reduce((w, p) => Math.max(w, p.w + 2), 1);
  const width =
    input.width ??
    Math.max(widest, Math.ceil(Math.sqrt(area * 1.15) / 16) * 16);
  const sorted = [...list].sort((a, b) => b.h - a.h || b.w - a.w);
  const packed = shelfPack(sorted, width);
  const atlas = makeRgba(width, Math.max(1, packed.height));
  kept.forEach(({ img, i }) => {
    const [x, y] = packed.rects[String(i)];
    for (let row = 0; row < img.height; row++) {
      const s = row * img.width * 4;
      atlas.data.set(
        img.data.subarray(s, s + img.width * 4),
        ((y + row) * width + x) * 4,
      );
    }
  });

  const mapsAtlas = input.maps
    ? packMaps(
        atlas,
        kept.map(({ i }) => {
          const [x, y] = packed.rects[String(i)];
          return { maps: maps[i], x, y };
        }),
      )
    : undefined;

  const exported: Record<string, ExportedPiece> = {};
  for (const [name, def] of Object.entries(pieces.defs)) {
    exported[name] = {
      rect: packed.rects[String(def.image)],
      at: def.at,
      pivot: def.pivot,
    };
  }
  return {
    image: atlas,
    ...(mapsAtlas && { maps: mapsAtlas }),
    pieces: exported,
    frames: Object.fromEntries(frameLayers),
    actions,
    order,
    stats: { frames, whole, images: kept.length },
  };
}
