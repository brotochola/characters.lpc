/**
 * `npm run lpc -- <export|random|reexport> ...`: .lpc character files from the command
 * line, made by the generator's own export ("Character file (.lpc)").
 *
 * The export draws the character on a canvas, so it runs in the app itself: this script
 * starts Vite's dev server (or uses --url), opens the app in headless Chromium with
 * `?lpc-cli`, and calls the hooks `sources/extended/cli-hooks.ts` installs there, which
 * load a character as the app does and return `currentLpcFile`'s bytes. Usage: see
 * USAGE in ./args.ts, or `npm run lpc -- help`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { decodeLpc } from "../../sources/extended/lpc-file.ts";
import type { LpcCliHooks } from "../../sources/extended/cli-hooks.ts";
import {
  characterSource,
  parseArgs,
  PUBLISHED_SITE,
  randomPlan,
  siteOf,
  USAGE,
  type CliArgs,
  type RandomJob,
} from "./args.ts";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

type HookWindow = Window & { __LPC_CLI__?: LpcCliHooks };

const log = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

/** Playwright's own Chromium, else the newest `chromium-*` under the browsers folder. */
export function findChromium(): string | undefined {
  const own = chromium.executablePath();
  if (own && fs.existsSync(own)) return undefined; // Playwright finds it itself
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    "/opt/pw-browsers",
    path.join(process.env.HOME ?? "", ".cache", "ms-playwright"),
  ].filter((r): r is string => !!r && fs.existsSync(r));
  const binaries = [
    "chrome-linux64/chrome",
    "chrome-linux/chrome",
    "chrome-win/chrome.exe",
    "chrome-win64/chrome.exe",
    "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
  ];
  for (const root of roots) {
    const dirs = fs
      .readdirSync(root)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    for (const dir of dirs)
      for (const bin of binaries) {
        const file = path.join(root, dir, bin);
        if (fs.existsSync(file)) return file;
      }
  }
  return undefined;
}

/** The app: Vite's dev server on a free port, or the address given. */
async function startApp(
  url: string | null,
): Promise<{ url: string; close: () => Promise<void> }> {
  if (url) return { url, close: async () => {} };
  const server: ViteDevServer = await createServer({
    root: REPO_ROOT,
    configFile: path.join(REPO_ROOT, "vite.config.ts"),
    logLevel: "warn",
    // the page's errors are printed by openPage; Vite would print them twice
    server: {
      port: 5290,
      strictPort: false,
      open: false,
      forwardConsole: false,
    },
  });
  await server.listen();
  const local = server.resolvedUrls?.local[0];
  if (!local) throw new Error("Vite did not say where it listens");
  return { url: local, close: () => server.close() };
}

/** A page of the app with the command-line hooks installed. */
async function openPage(browser: Browser, appUrl: string): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1400, height: 900 },
  });
  page.on("pageerror", (err) => log(`page error: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") log(`page: ${msg.text()}`);
  });
  const url = new URL(appUrl);
  url.searchParams.set("lpc-cli", "");
  url.searchParams.set("debug", "false"); // no profiler warnings in the terminal
  await page.goto(url.toString(), { waitUntil: "load", timeout: 300000 });
  await page.waitForFunction(() => !!(window as HookWindow).__LPC_CLI__, null, {
    timeout: 300000,
  });
  return page;
}

type Job = { name: string; out: string } & (
  { json: string; site: string } | { hash: string; site: string }
);

async function exportJob(page: Page, job: Job): Promise<Uint8Array> {
  const b64 =
    "json" in job
      ? await page.evaluate(
          ([json, site]) =>
            (window as HookWindow).__LPC_CLI__!.exportCharacter(json, site),
          [job.json, job.site] as const,
        )
      : await page.evaluate(
          ([hash, site]) =>
            (window as HookWindow).__LPC_CLI__!.exportHash(hash, site),
          [job.hash, job.site] as const,
        );
  return new Uint8Array(Buffer.from(b64, "base64"));
}

/** Writes through a temporary file, so --out may be the folder being read. */
function writeAtomic(file: string, bytes: Uint8Array | string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, file);
}

/** Runs `jobs` on `pages` at once; each job's result goes through `done`. */
async function runPool<T>(
  pages: Page[],
  jobs: T[],
  work: (page: Page, job: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    pages.map(async (page) => {
      while (next < jobs.length) await work(page, jobs[next++]);
    }),
  );
}

async function characterJsonOf(file: string): Promise<string> {
  const bytes = new Uint8Array(fs.readFileSync(file));
  if (file.toLowerCase().endsWith(".lpc")) {
    const { character } = await decodeLpc(bytes);
    if (!character) throw new Error(`${file} has no character.json`);
    return JSON.stringify(character);
  }
  return new TextDecoder().decode(bytes);
}

const sha1 = (bytes: Uint8Array): string =>
  crypto.createHash("sha1").update(bytes).digest("hex");

async function main(
  args: Exclude<CliArgs, { command: "help" }>,
): Promise<number> {
  const started = Date.now();
  const app = await startApp(args.url);
  const executablePath = args.chromium ?? findChromium();
  const browser = await chromium.launch({
    headless: !args.headed,
    args: ["--mute-audio"],
    ...(executablePath ? { executablePath } : {}),
  });
  let failed = 0;
  try {
    const pageCount = args.command === "export" ? 1 : Math.max(1, args.jobs);
    const pages = await Promise.all(
      Array.from({ length: pageCount }, () => openPage(browser, app.url)),
    );
    log(
      `app ready in ${((Date.now() - started) / 1000).toFixed(1)} s (${app.url}, ${pages.length} page(s))`,
    );

    const exportAll = async (jobs: Job[]): Promise<Map<string, Uint8Array>> => {
      const made = new Map<string, Uint8Array>();
      let n = 0;
      await runPool(pages, jobs, async (page, job) => {
        const t = Date.now();
        try {
          const bytes = await exportJob(page, job);
          writeAtomic(job.out, bytes);
          made.set(job.name, bytes);
          log(
            `${job.name}: ${(bytes.length / 1048576).toFixed(2)} MB in ${((Date.now() - t) / 1000).toFixed(1)} s (${++n}/${jobs.length})`,
          );
        } catch (err) {
          failed++;
          log(`${job.name}: FAILED: ${(err as Error).message.split("\n")[0]}`);
        }
      });
      return made;
    };

    if (args.command === "export") {
      const source = characterSource(args.character);
      let job: Job;
      if ("hash" in source)
        job = {
          name: path.basename(args.out),
          out: args.out,
          hash: source.hash,
          site: args.site ?? PUBLISHED_SITE,
        };
      else {
        const json = await characterJsonOf(source.file);
        const site =
          args.site ??
          siteOf(JSON.parse(json) as Record<string, unknown>) ??
          PUBLISHED_SITE;
        job = { name: path.basename(args.out), out: args.out, json, site };
      }
      await exportAll([job]);
    } else if (args.command === "reexport") {
      const files = fs
        .readdirSync(args.in)
        .filter((f) => f.toLowerCase().endsWith(".lpc"))
        .sort();
      if (!files.length) throw new Error(`No .lpc file in ${args.in}`);
      const jobs: Job[] = [];
      for (const f of files) {
        const json = await characterJsonOf(path.join(args.in, f));
        const site =
          args.site ??
          siteOf(JSON.parse(json) as Record<string, unknown>) ??
          PUBLISHED_SITE;
        jobs.push({ name: f, out: path.join(args.out, f), json, site });
      }
      await exportAll(jobs);
      const index = path.join(args.in, "index.json");
      if (
        fs.existsSync(index) &&
        path.resolve(args.in) !== path.resolve(args.out)
      )
        writeAtomic(path.join(args.out, "index.json"), fs.readFileSync(index));
    } else {
      const site = args.site ?? PUBLISHED_SITE;
      const plan = randomPlan(args.men, args.women, args.police);
      const first = pages[0];
      await first.evaluate(
        (seed) => (window as HookWindow).__LPC_CLI__!.seed(seed),
        args.seed,
      );
      const seenHashes = new Set<string>();
      const roll = async (job: RandomJob): Promise<string> => {
        if ("preset" in job) {
          const hash = await first.evaluate(
            (id) => (window as HookWindow).__LPC_CLI__!.presetHash(id),
            job.preset,
          );
          if (!hash) throw new Error(`No preset ${job.preset}`);
          return hash;
        }
        for (;;) {
          const hash = await first.evaluate(
            (sex) => (window as HookWindow).__LPC_CLI__!.randomHash(sex),
            job.sex,
          );
          if (!seenHashes.has(hash)) {
            seenHashes.add(hash);
            return hash;
          }
        }
      };
      const toJob = async (job: RandomJob): Promise<Job> => ({
        name: job.name,
        out: path.join(args.out, `${job.name}.lpc`),
        hash: await roll(job),
        site,
      });
      const jobs: Job[] = [];
      for (const job of plan) jobs.push(await toJob(job));
      const made = await exportAll(jobs);
      // two hashes can still make the same character: roll that one again
      const seen = new Map<string, string>();
      for (const job of plan) {
        for (let attempt = 0; attempt < 4; attempt++) {
          const bytes = made.get(job.name);
          if (!bytes) break;
          const { character } = await decodeLpc(bytes);
          const key = sha1(new TextEncoder().encode(JSON.stringify(character)));
          if (!seen.has(key) || "preset" in job) {
            seen.set(key, job.name);
            break;
          }
          log(`${job.name}: the same character as ${seen.get(key)}, again`);
          made.delete(job.name);
          for (const [k, v] of await exportAll([await toJob(job)]))
            made.set(k, v);
        }
      }
      const names = plan
        .filter((j) => made.has(j.name))
        .map((j) => `${j.name}.lpc`);
      writeAtomic(
        path.join(args.out, "index.json"),
        `${JSON.stringify({ characters: names }, null, 1)}\n`,
      );
      failed = plan.length - names.length;
    }
  } finally {
    await browser.close();
    await app.close();
  }
  log(
    `done in ${((Date.now() - started) / 1000).toFixed(1)} s${failed ? `, ${failed} failed` : ""}`,
  );
  return failed ? 1 : 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${(err as Error).message}\n\n${USAGE}`);
    process.exit(2);
  }
  if (args.command === "help") {
    process.stdout.write(USAGE);
  } else {
    main(args).then(
      (code) => process.exit(code),
      (err: unknown) => {
        console.error(err);
        process.exit(1);
      },
    );
  }
}
