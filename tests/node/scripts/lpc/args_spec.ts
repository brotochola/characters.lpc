import { test } from "node:test";
import assert from "node:assert/strict";
import {
  characterSource,
  parseArgs,
  POLICE,
  PUBLISHED_SITE,
  randomPlan,
  siteOf,
} from "../../../../scripts/lpc/args.ts";
import { seededRandom } from "../../../../sources/extended/cli-hooks.ts";

test("help with no command, help, --help or -h", () => {
  for (const argv of [[], ["help"], ["--help"], ["-h"]])
    assert.deepEqual(parseArgs(argv), { command: "help" });
});

test("export takes --character and --out, and the common options", () => {
  assert.deepEqual(
    parseArgs([
      "export",
      "--character",
      "a.lpc",
      "--out",
      "b.lpc",
      "--site",
      "http://localhost:5191/",
      "--headed",
    ]),
    {
      command: "export",
      character: "a.lpc",
      out: "b.lpc",
      site: "http://localhost:5191/",
      jobs: 2,
      url: null,
      chromium: null,
      headed: true,
    },
  );
});

test("random: the defaults of lpcRandomCharacters, police only with --police", () => {
  const args = parseArgs(["random", "--out", "d"]);
  assert.equal(args.command, "random");
  if (args.command !== "random") return;
  assert.equal(args.men, 22);
  assert.equal(args.women, 21);
  assert.equal(args.police, false);
  assert.equal(args.seed, null);
  const more = parseArgs([
    "random",
    "--men",
    "1",
    "--women",
    "0",
    "--police",
    "--seed",
    "42",
    "--jobs",
    "4",
    "--out",
    "d",
  ]);
  assert.deepEqual(
    more.command === "random" && [
      more.men,
      more.women,
      more.police,
      more.seed,
      more.jobs,
    ],
    [1, 0, true, 42, 4],
  );
});

test("reexport takes --in and --out", () => {
  const args = parseArgs(["reexport", "--in", "a", "--out", "a"]);
  assert.deepEqual(args.command === "reexport" && [args.in, args.out], [
    "a",
    "a",
  ]);
});

test("mistakes are errors with a message", () => {
  assert.throws(() => parseArgs(["make"]), /Unknown command "make"/);
  assert.throws(() => parseArgs(["common"]), /Unknown command/);
  assert.throws(() => parseArgs(["export", "--out", "x"]), /needs --character/);
  assert.throws(
    () => parseArgs(["reexport", "--in", "a", "--men", "2"]),
    /Unknown option "--men"/,
  );
  assert.throws(() => parseArgs(["reexport", "--in"]), /--in needs a value/);
  assert.throws(
    () => parseArgs(["random", "--men", "-1", "--out", "d"]),
    /whole number/,
  );
  assert.throws(() => parseArgs(["random", "--out", "d", "--site", "nope"]));
});

test("randomPlan: men and women in turn, then the police, like index.json", () => {
  assert.deepEqual(
    randomPlan(2, 3, true).map((j) => j.name),
    ["m01", "w01", "m02", "w02", "w03", ...POLICE],
  );
  assert.deepEqual(randomPlan(0, 0, false), []);
  assert.deepEqual(randomPlan(1, 0, false), [{ name: "m01", sex: "male" }]);
});

test("characterSource: a URL's hash, a #hash, or a file", () => {
  assert.deepEqual(characterSource("https://x.io/app/#sex=male&body=B"), {
    hash: "sex=male&body=B",
  });
  assert.deepEqual(characterSource("#sex=female"), { hash: "sex=female" });
  assert.deepEqual(characterSource("dir/w01.lpc"), { file: "dir/w01.lpc" });
  assert.throws(() => characterSource("https://x.io/"), /no #hash/);
});

test("siteOf: the address of character.json's url, without the hash", () => {
  assert.equal(
    siteOf({ url: "http://localhost:5191/#sex=male" }),
    "http://localhost:5191/",
  );
  assert.equal(siteOf({ url: `${PUBLISHED_SITE}#a=b` }), PUBLISHED_SITE);
  assert.equal(siteOf({}), null);
  assert.equal(siteOf({ url: "not a url" }), null);
});

test("seededRandom: the same numbers for the same seed, in [0, 1)", () => {
  const a = seededRandom(7);
  const b = seededRandom(7);
  const xs = Array.from({ length: 50 }, () => a());
  assert.deepEqual(
    xs,
    Array.from({ length: 50 }, () => b()),
  );
  assert.ok(xs.every((x) => x >= 0 && x < 1));
  assert.notDeepEqual(xs, Array.from({ length: 50 }, seededRandom(8)));
});
