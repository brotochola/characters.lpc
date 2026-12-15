// The arguments of `npm run lpc` (scripts/lpc/lpc-cli.ts), parsed with no side
// effect so the tests can check them.

export const USAGE = `Make .lpc character files with the generator's own export code (headless Chromium).

  npm run lpc -- export --character <file|hash> --out <file.lpc> [options]
      <file>: a character.json, or a .lpc (its character.json); <hash>: a URL or its hash
      ("#sex=male&body=..." or "https://.../#sex=male&...").
  npm run lpc -- random [--men 22] [--women 21] [--police] --out <dir> [--seed S] [options]
      m01, w01, m02, w02... then police-man, police-woman, police-classic-man,
      police-classic-woman (with --police), and index.json listing them in that order.
  npm run lpc -- reexport --in <dir> --out <dir> [options]
      Every .lpc in <dir> opened from its character.json and exported again with the current
      code, same file names; index.json is copied when there is one. --out may be --in.

Options:
  --site <url>      The address written into character.json's "url". Default: the input's
                    (export of a character.json, reexport), else https://brotochola.github.io/characters.lpc/.
  --jobs <n>        Characters exported at once, one browser page each (default 2).
  --url <app url>   Use a generator already running there instead of starting Vite.
  --chromium <path> The Chromium to launch (default: Playwright's, else the newest under
                    $PLAYWRIGHT_BROWSERS_PATH).
  --headed          Show the browser.
`;

export const PUBLISHED_SITE = "https://brotochola.github.io/characters.lpc/";

export const POLICE = [
  "police-man",
  "police-woman",
  "police-classic-man",
  "police-classic-woman",
] as const;

type Common = {
  site: string | null;
  jobs: number;
  url: string | null;
  chromium: string | null;
  headed: boolean;
};

export type CliArgs =
  | ({ command: "export"; character: string; out: string } & Common)
  | ({
      command: "random";
      men: number;
      women: number;
      police: boolean;
      seed: number | null;
      out: string;
    } & Common)
  | ({ command: "reexport"; in: string; out: string } & Common)
  | { command: "help" };

/** The flags each command takes; true when the flag takes a value. */
const FLAGS: Record<string, Record<string, boolean>> = {
  common: { site: true, jobs: true, url: true, chromium: true, headed: false },
  export: { character: true, out: true },
  random: { men: true, women: true, police: false, seed: true, out: true },
  reexport: { in: true, out: true },
};

function count(name: string, value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`--${name} must be a whole number, not "${value}"`);
  return n;
}

/** Parses `argv` (after the script name). Throws an Error with a message for the user. */
export function parseArgs(argv: readonly string[]): CliArgs {
  const [command, ...rest] = argv;
  if (
    !command ||
    command === "help" ||
    command === "--help" ||
    command === "-h"
  )
    return { command: "help" };
  if (!(command in FLAGS) || command === "common")
    throw new Error(`Unknown command "${command}" (export, random, reexport)`);
  const known = { ...FLAGS.common, ...FLAGS[command] };
  const values: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const name = arg.startsWith("--") ? arg.slice(2) : "";
    if (!(name in known))
      throw new Error(`Unknown option "${arg}" for ${command}`);
    if (known[name]) {
      const value = rest[++i];
      if (value === undefined) throw new Error(`--${name} needs a value`);
      values[name] = value;
    } else values[name] = true;
  }
  const str = (name: string): string | null =>
    typeof values[name] === "string" ? values[name] : null;
  const need = (name: string): string => {
    const v = str(name);
    if (v === null) throw new Error(`${command} needs --${name}`);
    return v;
  };
  const common: Common = {
    site: str("site"),
    jobs: str("jobs") === null ? 2 : Math.max(1, count("jobs", str("jobs")!)),
    url: str("url"),
    chromium: str("chromium"),
    headed: values.headed === true,
  };
  if (common.site !== null) new URL(common.site); // throws on a bad address
  if (command === "export")
    return {
      command,
      character: need("character"),
      out: need("out"),
      ...common,
    };
  if (command === "reexport")
    return { command, in: need("in"), out: need("out"), ...common };
  const seed = str("seed");
  return {
    command: "random",
    men: str("men") === null ? 22 : count("men", str("men")!),
    women: str("women") === null ? 21 : count("women", str("women")!),
    police: values.police === true,
    seed: seed === null ? null : count("seed", seed),
    out: need("out"),
    ...common,
  };
}

export type RandomJob =
  { name: string; sex: "male" | "female" } | { name: string; preset: string };

/** The files `random` makes, in index.json's order: men and women in turn, then the police. */
export function randomPlan(
  men: number,
  women: number,
  police: boolean,
): RandomJob[] {
  const jobs: RandomJob[] = [];
  for (let k = 0; k < Math.max(men, women); k++) {
    const n = String(k + 1).padStart(2, "0");
    if (k < men) jobs.push({ name: `m${n}`, sex: "male" });
    if (k < women) jobs.push({ name: `w${n}`, sex: "female" });
  }
  if (police) for (const preset of POLICE) jobs.push({ name: preset, preset });
  return jobs;
}

/** What `--character` names: a hash (from a URL or "#..."), or a file path. */
export function characterSource(
  value: string,
): { hash: string } | { file: string } {
  if (/^https?:\/\//.test(value)) {
    const hash = new URL(value).hash.replace(/^#/, "");
    if (!hash) throw new Error(`${value} has no #hash`);
    return { hash };
  }
  if (value.startsWith("#")) return { hash: value.slice(1) };
  return { file: value };
}

/** The address (origin and path, no hash) of a character.json's "url", or null. */
export function siteOf(character: Record<string, unknown>): string | null {
  if (typeof character.url !== "string") return null;
  try {
    const url = new URL(character.url);
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}
