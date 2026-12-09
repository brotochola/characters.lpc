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
import { LPC_TILT } from "./ground.ts";
import { CELL } from "./pixels.ts";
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
    // every action says where the floor is, per direction: the anchor every frame rests on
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
      camera: { view: "lpc" },
      ...(maps && { maps }),
    },
    pieces: atlas.pieces,
    frames: atlas.frames,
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

/**
 * A frame gone over (`tilt`) or turned in the screen plane (`turn`, either way) this far,
 * in degrees, lies on the floor: its file frame says `shadow: { view: "fromCamera" }`.
 */
export const SHADOW_FROM_CAMERA_DEGREES = 45;

/** Whether a frame of that `tilt` and `turn` lies on the floor (SHADOW_FROM_CAMERA_DEGREES). */
export function shadowFromCamera(tilt: number, turn: number): boolean {
  const t = ((((turn % 360) + 540) % 360) - 180);
  return tilt >= SHADOW_FROM_CAMERA_DEGREES || Math.abs(t) >= SHADOW_FROM_CAMERA_DEGREES;
}

export type FileDocumentOptions = {
  /**
   * Filled with a line per frame two of its uses give a different `tilt` or `turn` (the
   * first one is kept): not really the same pose.
   */
  conflicts?: string[];
};

/**
 * The document as the file stores it (version 4): every frame once in `frames` (LPC's
 * standard frames by name, then the extended ones as `<action>_<dir>_<i>`; identical
 * frames shared, the first name kept), and actions as steps `{ f, t, events }`. A frame
 * gone over away from the camera carries its `tilt`: the definition frame's, or for LPC's
 * standard frames `LPC_TILT` (a step that gives none takes the known frame's). A frame
 * turned in the screen plane carries its `turn` (`mapLayers` in atlas.ts). A frame lying
 * on the floor (`shadowFromCamera`) says `shadow: { view: "fromCamera" }`.
 */
export function toFileDocument(
  doc: ExtendedDocument,
  options: FileDocumentOptions = {},
): ExtendedFileDocument {
  const frames: Record<string, ExtendedFileFrame> = {};
  const byKey = new Map<string, string>();
  /**
   * `tilt`: the frame's, when its use gives one (`undefined`: a known frame's stays);
   * `turn` the frame's (0: not turned).
   */
  const add = (
    base: string,
    frame: ExtendedFileFrame,
    tilt: number | undefined,
    turn = 0,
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
      const was = frames[known].tilt ?? 0;
      if (tilt !== undefined && tilt !== was)
        options.conflicts?.push(`${known}: tilt ${was}, ${base} wants ${tilt}`);
      const wasTurn = frames[known].turn ?? 0;
      if (turn !== wasTurn)
        options.conflicts?.push(
          `${known}: turn ${wasTurn}, ${base} wants ${turn}`,
        );
      return known;
    }
    let id = base;
    for (let k = 2; frames[id]; k++) id = `${base}#${k}`;
    frames[id] = {
      layers,
      ...(points && { points }),
      ...(tilt && { tilt }),
      ...(turn && { turn }),
      ...(shadowFromCamera(tilt ?? 0, turn) && {
        shadow: { view: "fromCamera" as const },
      }),
    };
    byKey.set(key, id);
    return id;
  };
  for (const [name, layers] of Object.entries(doc.frames))
    add(name, { layers }, LPC_TILT[name] ?? 0);
  const actions: ExtendedFileDocument["actions"] = {};
  for (const [id, action] of Object.entries(doc.actions)) {
    const directions = {} as Record<
      (typeof EXTENDED_DIRECTIONS)[number],
      ExtendedFileStep[]
    >;
    for (const dir of EXTENDED_DIRECTIONS) {
      const steps = action.directions[dir] ?? [];
      directions[dir] = steps.map((frame, i) => ({
        f: add(`${id}_${dir}_${i}`, frame, frame.tilt, frame.turn),
        t: frame.t,
        ...(frame.events?.length && { events: frame.events }),
      }));
    }
    actions[id] = { ...action, directions };
  }
  return { ...doc, version: EXTENDED_FORMAT_VERSION, frames, actions };
}
