// What the command line (`scripts/lpc-cli.ts`, `npm run lpc`) calls inside the
// app: `main.ts` installs it as `window.__LPC_CLI__` when the page is opened
// with `?lpc-cli`. Each call loads a character the way the app does (a saved
// character.json as "Open .lpc" does, a hash as the quick characters do), lets
// the app draw it (App.onupdate renders, as after a click), then returns what
// "Character file (.lpc)" would download, through the same `currentLpcFile`.

import m from "mithril";
import { renderCharacterIdle } from "../canvas/renderer.ts";
import type { CatalogReader } from "../state/catalog.ts";
import { loadSelectionsFromHash } from "../state/hash.ts";
import {
  getJsonDeps,
  importStateFromJSON,
  setJsonDeps,
} from "../state/json.ts";
import {
  catalogItemSource,
  CHARACTER_PRESETS,
  randomCharacterHash,
  type Sex,
} from "../state/quick-characters.ts";
import type { State } from "../state/state.ts";
import { currentLpcFile } from "./export.ts";

/** One exported character: the .lpc file's bytes, in base64. */
export type CliExport = string;

export type LpcCliHooks = {
  /** The .lpc of a saved character (the character.json of a .lpc). */
  exportCharacter(json: string, site?: string): Promise<CliExport>;
  /** The .lpc of a URL hash (`sex=male&body=...`, no `#`). */
  exportHash(hash: string, site?: string): Promise<CliExport>;
  /** The hash of a preset ("police-man"...), or null. */
  presetHash(id: string): string | null;
  /** The hash "Random man" / "Random woman" makes; seeded with `seed` when given. */
  randomHash(sex: Sex): Promise<string>;
  /** Seeds `randomHash` (a 32-bit integer), or back to Math.random with null. */
  seed(value: number | null): void;
};

declare global {
  interface Window {
    __LPC_CLI__?: LpcCliHooks;
  }
}

/** mulberry32: a small seeded generator in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function installLpcCliHooks(catalog: CatalogReader, state: State): void {
  let random: () => number = Math.random;

  /** Redraws now, then waits until no render is queued or running, twice in a row. */
  async function settle(): Promise<void> {
    m.redraw.sync();
    let quiet = 0;
    while (quiet < 2) {
      // App.onupdate queues its render after a microtask; a hashchange comes as a task
      await pause(20);
      const busy = state.isRenderingCharacter;
      await renderCharacterIdle();
      quiet = busy || state.isRenderingCharacter ? 0 : quiet + 1;
    }
  }

  let booted: Promise<void> | null = null;
  const boot = (): Promise<void> =>
    (booted ??= (async () => {
      await catalog.ready.onAllReady;
      // the boot's own character (the defaults) must be drawn before ours
      while (
        !state.previewBootstrapRenderDone ||
        Object.keys(state.selections).length === 0
      )
        await pause(20);
      await settle();
    })());

  async function exportCurrent(site?: string): Promise<CliExport> {
    await settle();
    const deps = getJsonDeps();
    const { getLocationOrigin, getLocationPathname } = deps;
    if (site) {
      const url = new URL(site);
      setJsonDeps({
        getLocationOrigin: () => url.origin,
        getLocationPathname: () => url.pathname,
      });
    }
    try {
      const bytes = await currentLpcFile(catalog, state);
      if (!bytes)
        throw new Error(
          "No extended render for this character (see the console)",
        );
      return toBase64(bytes);
    } finally {
      setJsonDeps({ getLocationOrigin, getLocationPathname });
    }
  }

  window.__LPC_CLI__ = {
    async exportCharacter(json, site) {
      await boot();
      Object.assign(state, importStateFromJSON(catalog, state, json));
      return exportCurrent(site);
    },
    async exportHash(hash, site) {
      await boot();
      loadSelectionsFromHash(catalog, state, hash.replace(/^#/, ""));
      return exportCurrent(site);
    },
    presetHash: (id) =>
      CHARACTER_PRESETS.find((p) => p.id === id)?.hash ?? null,
    async randomHash(sex) {
      await boot();
      return randomCharacterHash(catalogItemSource(catalog), sex, random);
    },
    seed(value) {
      random = value === null ? Math.random : seededRandom(value);
    },
  };
}
