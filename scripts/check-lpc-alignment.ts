/**
 * The alignment gate over exported characters: every step of every action of each `.lpc`
 * rests on its anchor (`sources/extended/align.ts`), its figure within a pixel of the row
 * above the action's ground line and over the anchor's column. Lists each step that does
 * not and exits 1; prints one line per file otherwise.
 *
 *   node scripts/check-lpc-alignment.ts <file.lpc | folder>...
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  alignmentFault,
  figureOf,
  isCharacterPiece,
  type DrawnPiece,
} from "../sources/extended/align.ts";
import {
  EXTENDED_DIRECTIONS,
  groundPoint,
  resolveExtendedDocument,
} from "../sources/extended/format.ts";
import { decodeLpc } from "../sources/extended/lpc-file.ts";

// pngjs (the devDependency generate.js uses) ships no types: only its decoder is read here
const { PNG } = createRequire(import.meta.url)("pngjs") as {
  PNG: {
    sync: {
      read(png: Buffer): { width: number; height: number; data: Buffer };
    };
  };
};

/** Each line that says why a step of `file` does not rest on its anchor. */
async function alignmentFaults(file: string): Promise<string[]> {
  const contents = await decodeLpc(fs.readFileSync(file));
  const doc = resolveExtendedDocument(contents.doc);
  const png = PNG.sync.read(Buffer.from(contents.png));
  const image = {
    width: png.width,
    height: png.height,
    data: new Uint8ClampedArray(png.data),
  };
  const drawn = (name: string): DrawnPiece | null => {
    const p = doc.pieces[name];
    return p ? { image, rect: p.rect, at: p.at, pivot: p.pivot } : null;
  };
  const isCharacter = (name: string): boolean =>
    isCharacterPiece(name, (n) => n in doc.frames);
  const faults: string[] = [];
  for (const [id, action] of Object.entries(doc.actions)) {
    for (const dir of EXTENDED_DIRECTIONS) {
      const ground =
        action.ground?.[dir] ?? groundPoint(doc.meta.bodyType, dir);
      (action.directions[dir] ?? []).forEach((frame, i) => {
        const fault = alignmentFault(
          figureOf(frame.layers, drawn, isCharacter),
          ground,
        );
        if (fault) faults.push(`${id} ${dir} ${i}: ${fault}`);
      });
    }
  }
  return faults;
}

const files = process.argv.slice(2).flatMap((arg) =>
  fs.statSync(arg).isDirectory()
    ? fs
        .readdirSync(arg)
        .filter((f) => f.endsWith(".lpc"))
        .map((f) => path.join(arg, f))
    : [arg],
);
let failed = 0;
for (const file of files) {
  const faults = await alignmentFaults(file);
  const verdict = faults.length ? `${faults.length} steps off` : "ok";
  process.stdout.write(`${file}: ${verdict}\n`);
  for (const f of faults) process.stdout.write(`  ${f}\n`);
  if (faults.length) failed++;
}
process.exit(failed ? 1 : 0);
