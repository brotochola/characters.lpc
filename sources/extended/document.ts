// Builds the extended JSON that ships next to the atlas PNG of the extended export.

import {
  EXTENDED_DIRECTIONS,
  EXTENDED_FORMAT,
  groundPoint,
  EXTENDED_FORMAT_VERSION,
  type ExtendedDocument,
  type ExtendedFileDocument,
  type ExtendedFileFrame,
  type ExtendedFileStep,
  type ExtendedLayer,
  type ExtendedMaps,
} from "./format.ts";
import { frameTop, groundYOf, LPC_TILT, sharedTurn } from "./ground.ts";
import { CELL, type Rgba } from "./pixels.ts";
import type { ExtendedRenderState } from "./state.ts";

export const EXTENDED_GENERATOR = "characters.lpc";

/** The document for the current render, or null when its atlas could not be built. */
export function buildExtendedDocument(
  render: ExtendedRenderState,
  imageName: string,
  /** The lighting maps that go with the atlas (their names and scale), when exported. */
  maps?: ExtendedMaps,
): ExtendedDocument | null {
  const { region } = render;
  const atlas = region.atlas;
  if (!atlas) return null;
  const actions: ExtendedDocument["actions"] = {};
  for (const id of atlas.order) {
    const action = atlas.actions[id];
    // every action says where the floor is, per direction (a frame's `points.ground`
    // overrides it)
    actions[id] = {
      ...action,
      ground: Object.fromEntries(
        EXTENDED_DIRECTIONS.map((dir) => [
          dir,
          action.ground?.[dir] ?? groundPoint(region.bodyType, dir),
        ]),
      ),
      source: region.actions[id] ? "extended" : "lpc",
    };
  }
  return {
    format: EXTENDED_FORMAT,
    version: EXTENDED_FORMAT_VERSION,
    meta: {
      image: imageName,
      size: { w: atlas.canvas.width, h: atlas.canvas.height },
      cell: CELL,
      bodyType: region.bodyType,
      generator: EXTENDED_GENERATOR,
      rotation: region.rotation,
      camera: { view: "lpc", yIsHeight: true },
      ...(maps && { maps }),
    },
    pieces: atlas.pieces,
    frames: Object.fromEntries(
      Object.entries(atlas.frames).map(([name, parts]) => [
        name,
        parts.map((p) => ({ p })),
      ]),
    ),
    actions,
    ...(Object.keys(region.parts).length > 0 && { parts: region.parts }),
    credits: region.credits,
  };
}

/** A layer with its keys in one order, so identical layers compare equal as JSON. */
function canonicalLayer(l: ExtendedLayer): ExtendedLayer {
  const out: ExtendedLayer = { p: l.p };
  for (const k of ["x", "y", "r", "sx", "sy", "a"] as const)
    if (l[k] !== undefined) out[k] = l[k];
  return out;
}

export type FileDocumentOptions = {
  /** The atlas pixels: a lying body's top is its highest opaque pixel (else its rects'). */
  image?: Rgba;
  /**
   * Filled with a line per frame two of its uses would give a different `groundY` (the
   * first one is kept): not really the same pose.
   */
  conflicts?: string[];
};

const DIRECTION_IN_NAME = /_(up|left|down|right)_\d+$/;

/**
 * The document as the file stores it (version 3): every frame once in `frames` (LPC's
 * standard frames by name, then the extended ones as `<action>_<dir>_<i>`; identical
 * frames shared, the first name kept), and actions as steps `{ f, t, events }`. Every
 * frame gets its `groundY` (see `ground.ts`): the action's ground row when it is upright or
 * turned as one image (`sharedTurn`); otherwise from that row, the frame's `tilt` (LPC's
 * frames: `LPC_TILT`; not written) and the top of the pose the action ends lying in (its
 * last frame), so drawn lying art moves steadily from the feet to that top.
 */
export function toFileDocument(
  doc: ExtendedDocument,
  options: FileDocumentOptions = {},
): ExtendedFileDocument {
  const frames: Record<string, ExtendedFileFrame> = {};
  const byKey = new Map<string, string>();
  const top = (layers: readonly ExtendedLayer[] | undefined): number | null =>
    layers ? frameTop(layers, doc.pieces, options.image) : null;
  /**
   * A frame's ground: the feet row, its tilt and the top of the lying pose it goes to.
   * `said`: the tilt was given (a use that gives none, LPC's, takes the known frame's).
   */
  type Ground = {
    feetY: number;
    tilt: number;
    lying: () => number | null;
    said: boolean;
  };
  const groundY = (frame: ExtendedFileFrame, g: Ground): number => {
    const feetY = frame.points?.ground?.[1] ?? g.feetY;
    // turned as one image around the feet: the floor stays the action's, and the reader
    // finds where the turned pose meets it (at the layers' pivot); its tilt does not count
    if (sharedTurn(frame.layers) !== null) return feetY;
    return groundYOf(feetY, g.tilt, g.tilt ? g.lying() : null);
  };
  const add = (
    base: string,
    frame: ExtendedFileFrame,
    ground: Ground,
  ): string => {
    const layers = frame.layers.map(canonicalLayer);
    const points = frame.points
      ? Object.fromEntries(
          Object.entries(frame.points).sort(([a], [b]) => a.localeCompare(b)),
        )
      : undefined;
    const key = JSON.stringify([layers, points ?? null]);
    const known = byKey.get(key);
    if (known) {
      if (ground.said) {
        const y = groundY(frames[known], ground);
        if (y !== frames[known].groundY)
          options.conflicts?.push(
            `${known}: groundY ${frames[known].groundY}, ${base} wants ${y}`,
          );
      }
      return known;
    }
    let id = base;
    for (let k = 2; frames[id]; k++) id = `${base}#${k}`;
    const file: ExtendedFileFrame = { layers, ...(points && { points }) };
    file.groundY = groundY(file, ground);
    frames[id] = file;
    byKey.set(key, id);
    return id;
  };
  for (const [name, layers] of Object.entries(doc.frames)) {
    const dir = (DIRECTION_IN_NAME.exec(name)?.[1] ??
      "down") as (typeof EXTENDED_DIRECTIONS)[number];
    const lpc = LPC_TILT[name];
    add(
      name,
      { layers },
      {
        feetY: groundPoint(doc.meta.bodyType, dir)[1],
        tilt: lpc?.tilt ?? 0,
        lying: () => top(lpc && doc.frames[lpc.lying]),
        said: true,
      },
    );
  }
  const actions: ExtendedFileDocument["actions"] = {};
  for (const [id, action] of Object.entries(doc.actions)) {
    const directions = {} as Record<
      (typeof EXTENDED_DIRECTIONS)[number],
      ExtendedFileStep[]
    >;
    for (const dir of EXTENDED_DIRECTIONS) {
      const feetY =
        action.ground?.[dir]?.[1] ?? groundPoint(doc.meta.bodyType, dir)[1];
      const steps = action.directions[dir] ?? [];
      let lying: number | null | undefined;
      const lyingTop = (): number | null =>
        lying === undefined ? (lying = top(steps.at(-1)?.layers)) : lying;
      directions[dir] = steps.map((frame, i) => ({
        f: add(`${id}_${dir}_${i}`, frame, {
          feetY,
          tilt: frame.tilt ?? 0,
          lying: lyingTop,
          said: frame.tilt !== undefined,
        }),
        t: frame.t,
        ...(frame.events?.length && { events: frame.events }),
      }));
    }
    actions[id] = { ...action, directions };
  }
  return { ...doc, version: EXTENDED_FORMAT_VERSION, frames, actions };
}
