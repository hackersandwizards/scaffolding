import ownPackage from "../package.json";
import { isObject, jsonObject, readPackage } from "../lib/repo.ts";
import { join, dirname } from "node:path";
import {
  rmSync,
  existsSync,
  readdirSync,
  lstatSync,
  statSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  cpSync,
  symlinkSync,
  readFileSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { TestRunner, onTestFinished, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { pathWithoutBunNode } from "./bun-node.ts";
import { until } from "./wait.ts";
import { shellcheckBinary } from "../lib/shellcheck.ts";

/** The member of parsed JSON at `path`, undefined where a step meets no object or list. */
export const member = (value: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((v, key) => {
    if (isObject(v)) return v[key];
    const list: unknown[] = Array.isArray(v) ? v : [];
    return list[Number(key)];
  }, value);

export const bin = (name: string) => join(import.meta.dirname, "..", "bin", `${name}.ts`);
export const PREVIEW = 'ASTRO_PREVIEW_BACKGROUND=1 bun --bun astro preview --root "$PWD/catalog"';
export const made: string[] = [];
function restoreFixturePermissions(dir: string): void {
  try {
    chmodSync(dir, 0o700);
    for (const entry of readdirSync(dir, { withFileTypes: true }))
      if (entry.isDirectory()) restoreFixturePermissions(join(dir, entry.name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function removeFixture(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    // Bun can report ENOTEMPTY after failing to remove files in a read-only directory.
    if (code !== "EACCES" && code !== "EPERM" && code !== "ENOTEMPTY") throw error;
    const entry = lstatSync(dir, { throwIfNoEntry: false });
    if (!entry) return;
    if (!entry.isDirectory()) throw error;
    restoreFixturePermissions(dir);
    rmSync(dir, { recursive: true, force: true });
  }
}

export const cache = join(import.meta.dirname, "..", "node_modules", ".cache", "scaffolding");
// A stopped run skips afterAll: the next run removes its folders once an hour old, so a run still
// going keeps its own.
export function sweepFixtures(root: string) {
  for (const name of existsSync(root) ? readdirSync(root) : [])
    if (name.startsWith("scaffolding-test-"))
      try {
        const dir = join(root, name);
        if (Date.now() - statSync(dir).mtimeMs > 3_600_000) removeFixture(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
}
for (const root of [tmpdir(), cache]) sweepFixtures(root);
export function temp(root = tmpdir()) {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "scaffolding-test-"));
  if (TestRunner.getCurrentTest()) onTestFinished(() => removeFixture(dir));
  else made.push(dir);
  return dir;
}
async function requestBrowserDebugPage(port: number, url: string) {
  let response: Response | undefined;
  try {
    response = await fetch(`http://127.0.0.1:${port}/json/new?${url}`, { method: "PUT" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ECONNREFUSED") throw error;
  }
  if (response?.ok) return response;
  await Bun.sleep(100);
}

export async function browserDebugTarget(port: number, url: string) {
  for (let i = 0; i < 100; i++) {
    const response = await requestBrowserDebugPage(port, url);
    if (!response) continue;
    const target = member(await response.json(), "webSocketDebuggerUrl");
    if (typeof target === "string") return target;
  }
  throw new Error("Chrome opened no page to attach to");
}

/** A headless Chrome on a free debugging port with one tab open at `url`, driven over CDP. The
 * unused debugging pipe on fds 3 and 4 closes when this process dies, killed by a signal included,
 * where no `finally` runs, and Chrome quits on that. */
export async function browse(url: string, args: string[] = []) {
  const { chromeArgs, chromeBinary, INSTALL_HINT } = await import("../lib/chrome.ts");
  const { freePort } = await import("../lib/serve.ts");
  const chrome = chromeBinary();
  if (!chrome) throw new Error(INSTALL_HINT);
  const port = await freePort();
  const browser = Bun.spawn(
    [
      chrome,
      ...chromeArgs(temp()),
      `--remote-debugging-port=${port}`,
      "--remote-debugging-pipe",
      ...args,
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  let ws: WebSocket;
  try {
    const target = await browserDebugTarget(port, url);
    ws = new WebSocket(target);
    await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  } catch (e) {
    browser.kill();
    throw e;
  }
  let id = 0;
  const send = (method: string, params: object = {}) =>
    new Promise<{ value?: unknown }>((done) => {
      const call = ++id;
      const on = (event: MessageEvent) => {
        const message = jsonObject(String(event.data));
        if (message.id !== call) return;
        ws.removeEventListener("message", on);
        const result = member(message, "result", "result");
        done(isObject(result) ? result : {});
      };
      ws.addEventListener("message", on);
      ws.send(JSON.stringify({ id: call, method, params }));
    });
  const evaluate = async (expression: string) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true })).value;
  const until = async (expression: string) => {
    for (const end = Date.now() + 20_000; Date.now() < end;) {
      if (await evaluate(expression)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`timed out: ${expression}`);
  };
  const close = () => {
    ws.close();
    browser.kill();
  };
  return { ws, send, evaluate, until, close };
}

export const sh = (cwd: string, args: string[], input?: string) =>
  spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
    cwd,
    input,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  });

/** Fail at the Git command that could not prepare the fixture. */
export function prepareGit(dir: string, args: string[], input?: string) {
  const result = sh(dir, args, input);
  if (result.status === 0) return result.stdout.toString().trimEnd();
  throw new Error(`git ${args.join(" ")} failed in ${dir}: ${result.error ?? result.status}
${result.stdout}${result.stderr}`);
}

export function prepareCommand(cwd: string, [command, ...args]: string[], env?: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { cwd, env });
  if (result.status === 0) return result.stdout;
  throw new Error(
    `${command} ${args.join(" ")} failed in ${cwd}: ${result.error ?? result.status}\n${result.stdout}${result.stderr}`,
  );
}

export function requireFixtureSuccess(command: string, code: number | null, output: string) {
  if (code === 0) return;
  throw new Error(`${command} could not prepare the fixture (exit ${code})\n${output}`);
}

export function repo(files: Record<string, string>, commit = true, dir = temp()) {
  sh(dir, ["init", "-q", "-b", "main"]);
  write(dir, { ".gitignore": "node_modules\n", ...files });
  if (commit) {
    sh(dir, ["add", "-A"]);
    sh(dir, ["commit", "-qm", "init"]);
  }
  return dir;
}
export function write(dir: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

export function exploreFixture(runtime: "node" | "bun", folder?: string) {
  const dir = temp(cache);
  const property = "sample.prop.test.ts";
  write(dir, {
    "package.json": JSON.stringify({
      name: "property-consumer",
      type: "module",
      scripts: {
        explore: "scaffolding-explore",
        ...(folder ? { test: "scaffolding test" } : {}),
        "test:run": runtime === "bun" ? "bun --bun vitest run" : "vitest run",
        ...(runtime === "node" ? { "test:coverage": "vitest run --coverage" } : {}),
      },
      scaffolding: folder
        ? { browserTest: folder }
        : { test: runtime === "node" ? "test:coverage" : "test:run" },
    }),
    "vitest.config.mjs":
      runtime === "node"
        ? `import base from "@hackersandwizards/scaffolding/vitest";
import { mergeConfig } from "vitest/config";
export default mergeConfig(base, {
  test: { coverage: { enabled: true, include: ["uncovered.ts"], thresholds: { lines: 100 } } },
});`
        : 'export { default } from "@hackersandwizards/scaffolding/vitest";\n',
    "uncovered.ts": "export const uncovered = 1;\n",
    [property]: `
import { fc, test as propertyTest } from "@hackersandwizards/scaffolding/property";
import { afterAll, afterEach, beforeEach, expect, test as example } from "vitest";
example("example in a property file (with seed=-188)", () => {
  expect(process.env.SCAFFOLDING_EXPLORING).toBeUndefined();
});
let active = false;
let cases = 0;
beforeEach(() => {
  expect(active).toBe(false);
  active = true;
});
afterEach(() => {
  expect(active).toBe(true);
  active = false;
});
afterAll(() => {
  expect(cases).toBe(fc.readConfigureGlobal().numRuns);
});
propertyTest.prop([fc.integer({ min: 1, max: 100 })])("positive integers", (value) => {
  expect(process.versions.bun === undefined ? "node" : "bun").toBe(${JSON.stringify(runtime)});
  const exploring = process.env.SCAFFOLDING_EXPLORING === "1";
  expect(fc.readConfigureGlobal().seed).toBe(exploring ? -188 : 17401);
  expect(fc.readConfigureGlobal().numRuns).toBe(exploring ? 512 : 64);
  if (exploring) expect(process.env.SCAFFOLDING_TEST_TIMEOUT_MS).toBe("48000");
  expect(active).toBe(true);
  cases++;
  expect(value).toBeGreaterThan(0);
});`,
    "example.prop.test.folder/sample.test.ts": `
import { test } from "vitest";
test("example must stay out of exploration", () => { throw new Error("example ran"); });`,
  });
  const home = join(import.meta.dirname, "..");
  const scope = join(dir, "node_modules", "@hackersandwizards");
  const installed = join(scope, "scaffolding");
  const commands = join(dir, "node_modules", ".bin");
  mkdirSync(join(installed, "node_modules"), { recursive: true });
  mkdirSync(commands, { recursive: true });
  for (const entry of ["package.json", "bin", "config", "lib"])
    cpSync(join(home, entry), join(installed, entry), { recursive: true });
  // Use two physical copies of the same Vitest version, as each has its own runner state.
  cpSync(join(home, "node_modules", "vitest"), join(installed, "node_modules", "vitest"), {
    recursive: true,
  });
  symlinkSync(join(home, "node_modules", "vitest"), join(dir, "node_modules", "vitest"));
  if (runtime === "node")
    symlinkSync(join(home, "node_modules", "@vitest"), join(dir, "node_modules", "@vitest"));
  symlinkSync(
    join(installed, "bin", "scaffolding-explore.ts"),
    join(commands, "scaffolding-explore"),
  );
  symlinkSync(join(home, "node_modules", ".bin", "vitest"), join(commands, "vitest"));
  return { dir, property, path: pathWithoutBunNode() };
}

export const vitestImports = 'import { expect, test } from "vitest";\n';
export const vitestExample = `${vitestImports}test("example", () => expect(1).toBe(1));`;
export const thrownError = '() => { throw new Error("text"); }';

export const sixExpectations = Array.from({ length: 6 }, (_, n) => `expect(${n}).toBe(${n});`);
export const fiveExpectations = sixExpectations.slice(0, 5).join("\n");
export const expectationTest = (body: string) =>
  `${vitestImports}test("checks output", () => { ${body} });`;
export const expectedValueCases = `${vitestImports}
const identity = (value) => value;
const numeric = (value) => Number([value].join(""));
test.each([
  { name: "a positive input", resolve: identity, input: 1, expected: 1 },
  { name: "zero", resolve: identity, input: 0, expected: 0 },
  { name: "null", resolve: identity, input: null, expected: null },
  { name: "undefined", resolve: identity, input: undefined, expected: undefined },
  { name: "the numeric fallback", resolve: numeric, input: undefined, expected: 0 },
])("uses the expected value for $name", ({ resolve, input, expected }) => {
  expect(resolve(input)).toBe(expected);
});`;

export const branchChecks = 'if (open) console.log("open");\n';
export const nestedChecks = (depth: number) =>
  `export function visit(open) { ${"if (open) { ".repeat(depth)}console.log(open); ${"} ".repeat(depth)}}\n`;
export const functionLines = (count: number) =>
  `export function report() {\n// Report one sample per line.\n\n${'console.log("sample");\n'.repeat(count)}}\n`;
export const fileLines = (count: number) =>
  "// Export the available values.\n\n" +
  Array.from({ length: count }, (_, index) => `export const value${index} = ${index};\n`).join("");
// SCAFFOLDING_LOAD 0: the gate runs its steps side by side whatever this machine's load is.
export function run(cwd: string, argv: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ["--no-env-file", ...argv], {
    cwd,
    env: { ...process.env, SCAFFOLDING_LOAD: "0", ...env },
    encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
// Vitest declares these asymmetric matchers as any. Expected values need only be unknown.
export const matchingText = (pattern: RegExp): unknown => expect.stringMatching(pattern);
export const containingText = (text: string): unknown => expect.stringContaining(text);
export const withoutText = (text: string): unknown => expect.not.stringContaining(text);

export const lines = (out: string, check: string) =>
  out.split("\n").filter((l) => l.startsWith(`[${check}]`) && !/ findings, \d+ ms$/.test(l));

export function fixtureGuide(id: string) {
  return readFileSync(join(import.meta.dirname, "../config/guides", `${id}.md`), "utf8")
    .replace(/^# /, `[guide] ${id}: `)
    .trimEnd();
}

export function expectGuide(out: string, ...ids: string[]) {
  for (const id of ids) {
    const guide = readFileSync(join(import.meta.dirname, "../config/guides", `${id}.md`), "utf8");
    expect(out).toContain(`\n\n${guide.replace(/^# /, `[guide] ${id}: `)}`);
  }
  expect(out.match(/^\[guide\] [^:]+/gm)).toEqual(ids.map((id) => `[guide] ${id}`));
}

export function expectGuideAfter(out: string, id: string, finding: string) {
  expectGuide(out, id);
  const offset = out.indexOf(finding);
  expect(offset).toBeGreaterThanOrEqual(0);
  expect(out.indexOf("[guide] ")).toBeGreaterThan(offset);
}

export const fixturePackage = {
  name: "fx",
  type: "module",
  scripts: { gen: "bun ../other/util.ts" },
  dependencies: {
    "@acme/pkg": "github:acme/pkg#v1.2.0",
    "@acme/unpinned": "github:acme/unpinned",
    "@acme/branch": "git+https://github.com/acme/branch.git#main",
    "@acme/local": "file:../other",
    registry: "^1.0.0",
  },
};
export const acme = {
  "node_modules/@acme/pkg/package.json": JSON.stringify({
    name: "@acme/pkg",
    version: "1.2.0",
    exports: { "./tokens": "./tokens.ts", "./elements/*": "./elements/*" },
  }),
};

export const installed =
  "hard-coded path into an installed package: resolve it through the package's exports with import.meta.resolve (use ./package.json for the package folder), run its command from node_modules/.bin, or serve a catalog asset by its package path in the catalog preset's copy. Only if no export or bin fits, record the exception with a concrete reason in package.json scaffolding.allow";

export const allowPairs = { check: "x", path: ["a", "b"], text: ["x", "y"], reason: "r" };
export const staleAllow =
  "allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow";
export const malformedAllow =
  "allow entry's path and text are strings or lists of strings: fix this entry in package.json scaffolding.allow so path and text (when set) are each a string or string[]";
export const rawFinding = (path: string, text: string, message = "m") => ({
  check: "x",
  path,
  text,
  message,
});

// What `bun install` would leave: this package under node_modules, so the shared configs resolve.
export function install(dir: string) {
  mkdirSync(join(dir, "node_modules/@hackersandwizards"), { recursive: true });
  symlinkSync(
    join(import.meta.dirname, ".."),
    join(dir, "node_modules/@hackersandwizards/scaffolding"),
  );
}

// Local stand-ins for the company remotes scaffold reads brand's and admin's newest tag from.
export function remotes(tags: string[]) {
  const base = temp();
  for (const name of ["brand", "admin"]) {
    const dir = join(base, `${name}.git`);
    mkdirSync(dir);
    sh(dir, ["init", "-q", "-b", "main"]);
    sh(dir, ["commit", "-q", "--allow-empty", "-m", "init"]);
    for (const tag of tags) sh(dir, ["tag", tag]);
  }
  return `${base}/`;
}
export const ownVersion = ownPackage.version;
// A decodable 1x1 PNG: OCR reads it and finds no text.
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);
// Run from its own checkout, the package pins its HEAD.
export const ownHead = sh(join(import.meta.dirname, ".."), ["rev-parse", "HEAD"])
  .stdout.toString()
  .trim();

/** A scaffolded repository's package.json, with every section `scaffold` writes present. */
export function scaffolded(dir: string) {
  const pkg = readPackage(dir);
  const { scripts, devDependencies, engines, scaffolding } = pkg;
  if (!scripts || !devDependencies || !engines || !scaffolding?.skip || !scaffolding.check)
    throw new Error(`${dir}/package.json lacks a section scaffold writes`);
  const { skip, check } = scaffolding;
  return {
    ...pkg,
    scripts,
    devDependencies,
    engines,
    scaffolding: { ...scaffolding, skip, check },
  };
}

export const markdownRepair =
  "Run bun run scaffolding markdown --fix to apply markdownlint's fixes. Repair remaining findings in the file by changing only Markdown structure and preserving every word.";
export const shellRepair = "Repair each ShellCheck finding in the script.";

// Stand-ins for brand's tokens.json values the shell's layout reads, as brand v2.4.0 has them.
export const BRAND_TOKENS = {
  "--container-measure": "33em",
  "--spacing-app-header":
    "calc(var(--spacing-strip) + var(--spacing-header-row) + 1px + env(safe-area-inset-top))",
  "--spacing-strip": "3px",
  "--spacing-header-row": "3.5rem",
  "--radius-pill": "9999px",
};

export const exerciseNames = "src/**/exercises/**";
export const exerciseSource = "function exerciseEntry() {}\n";
export const namesSettings = (names: unknown) => ({ settings: { scaffolding: { names } } });
export const exerciseExemption = namesSettings({
  [exerciseNames]: "The exercise and solution use the same names.",
});

export const chromeTestPlatform =
  process.platform === "darwin" ? (process.arch === "arm64" ? "mac_arm" : "mac") : "linux";
export const chromeTestExecutable =
  process.platform === "darwin"
    ? "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
    : "chrome";

/** Observe complete protocol lines while the subprocess keeps its output open. */
export function protocolLines(stdout: ReadableStream<Uint8Array>) {
  let output = "";
  let ended = false;
  const decoder = new TextDecoder();
  const drained = (async () => {
    for await (const chunk of stdout) output += decoder.decode(chunk, { stream: true });
    output += decoder.decode();
    ended = true;
  })();
  const response = async (id: number, method: string, timeoutMs: number) => {
    const marker = `"id":${id}`;
    const completeLine = () =>
      output
        .split("\n")
        .slice(0, -1)
        .find((line) => line.includes(marker));
    await until(() => ended || completeLine() !== undefined, `the answer to ${method}`, {
      timeoutMs,
      intervalMs: 100,
    });
    const line = completeLine();
    if (line === undefined) throw new Error(`no answer to ${method}`);
    return line;
  };
  return { response, drained };
}

export function processExists(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

export const shellScript = '#!/bin/sh\nunused=1\nprintf "%s\\n" ok\n';
export const shellStyleFinding = '#!/bin/sh\nprintf "%s\\n" "`printf ok`"\n';
export const checkedShell = (dir: string, env?: Record<string, string>) =>
  run(dir, [bin("scaffolding"), "shell"], env);

export const shellcheckPreload = {
  BUN_OPTIONS: `--preload=${join(import.meta.dirname, "shellcheck-preload.ts")}`,
};

export async function realShellcheckFixture(dir: string) {
  const binary = await shellcheckBinary(join(import.meta.dirname, ".."));
  const path = join(dir, "node_modules/.cache/scaffolding/shellcheck-fixture");
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(binary, path);
  return { ...shellcheckPreload, SCAFFOLDING_TEST_SHELLCHECK: path };
}

export function shellcheckFixture(
  dir: string,
  body = `#!/bin/sh
while [ "$1" != -- ]; do shift; done
shift
status=0
for file do
  if grep -q '^unused=1$' "$file" && ! grep -qs '^disable=SC2034$' .shellcheckrc; then
    printf 'In %s line 2: SC2034\n' "$file"
    status=1
  fi
  if [ "$file" = a.sh ] && grep -qs '^external-sources=true$' .shellcheckrc &&
    ! grep -qs '^foo=' lib.sh; then
    echo SC2154
    status=1
  fi
done
exit "$status"
`,
) {
  const file = "node_modules/.cache/scaffolding/shellcheck-fixture";
  write(dir, { [file]: body });
  const path = join(dir, file);
  chmodSync(path, 0o755);
  return { ...shellcheckPreload, SCAFFOLDING_TEST_SHELLCHECK: path };
}
