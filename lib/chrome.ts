// From puppeteer's own cache, so puppeteer launched without executablePath starts the same build,
// and never the user's own Chrome, whose headless instance macOS activates in front of the user's
// window. A caller starting the binary itself passes chromeArgs; puppeteer takes
// the binary as `executablePath` and NO_KEYCHAIN as args.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import {
  installedChromeRelativePath,
  moveChromeBuild,
  pruneChromeBuildArchives,
  retireChromeBuild,
  stateOf,
  UNPACK_WAIT_MS,
  writtenAgo,
} from "./chrome-installation.ts";
import { isObject } from "./json.ts";
import { join, sep } from "node:path";
import { promisify } from "node:util";

type Options = { shell?: boolean };

const cache = () => process.env.PUPPETEER_CACHE_DIR ?? join(homedir(), ".cache", "puppeteer");
const kindOf = (shell?: boolean) => (shell ? "chrome-headless-shell" : "chrome");

/** The build the puppeteer-core installed where the process runs pins; undefined without one. */
function pinnedBuild(shell?: boolean): string | undefined {
  const require = createRequire(join(process.cwd(), "package.json"));
  let entry: string;
  try {
    entry = require.resolve("puppeteer-core/internal/revisions.js");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code !== "MODULE_NOT_FOUND" && code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
    return undefined;
  }
  const revisions: unknown = require(entry);
  const pinned = isObject(revisions) ? revisions.PUPPETEER_REVISIONS : undefined;
  const build = isObject(pinned) ? pinned[kindOf(shell)] : undefined;
  return typeof build === "string" ? build : undefined;
}

// Pinned: bunx runs the newest published release of an unpinned package.
const BROWSERS = "@puppeteer/browsers@3.2.7";
const install = (shell?: boolean, path = cache()) => [
  BROWSERS,
  "install",
  `${kindOf(shell)}@${pinnedBuild(shell) ?? "stable"}`,
  "--path",
  path,
  "--format",
  "{{path}}",
];

const chromeInstallerFailed = (error: unknown): boolean =>
  isObject(error) &&
  (error.code === "ENOENT" ||
    error.code === "ENOBUFS" ||
    error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ||
    typeof error.code === "number" ||
    typeof error.status === "number" ||
    typeof error.signal === "string");

function runChromeInstaller(executable: string, args: string[]): string | undefined {
  try {
    return execFileSync(executable, args, { encoding: "utf-8" });
  } catch (error) {
    if (!chromeInstallerFailed(error)) throw error;
    return undefined;
  }
}

const UNPACK_POLL_MS = 500;

/** The build puppeteer-core pins, else, without puppeteer-core, the newest build in the cache for
 * this platform. `shell` takes chrome-headless-shell, which printed in 2 s on a Mac where the full
 * app's --print-to-pdf never returned. `anyBuild` takes the newest cached build whatever the pin. */
export const cachedChrome = (options: Options & { anyBuild?: boolean } = {}): string | undefined =>
  scan(options).path;

function scan({ shell, anyBuild }: Options & { anyBuild?: boolean }) {
  const kind = kindOf(shell);
  const pinned = anyBuild ? undefined : pinnedBuild(shell);
  const builds = join(cache(), kind);
  const exe = shell
    ? "chrome-headless-shell"
    : process.platform === "darwin"
      ? "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
      : "chrome";
  // puppeteer's folder names: <platform>-<build id>, beside its .metadata file.
  const platform =
    process.platform === "darwin" ? (process.arch === "arm64" ? "mac_arm" : "mac") : "linux";
  const names = existsSync(builds) ? readdirSync(builds) : [];
  const matching = names.filter((build) =>
    pinned ? build === `${platform}-${pinned}` : build.startsWith(`${platform}-`),
  );
  const path = matching
    .filter((build) => stateOf(builds, build, names) === "whole")
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .flatMap((build) =>
      readdirSync(join(builds, build))
        .filter((dir) => dir.startsWith(`${kind}-`))
        .map((dir) => join(builds, build, dir, exe)),
    )
    .find((path) => existsSync(path));
  const unpacking =
    !path && matching.some((build) => stateOf(builds, build, names) === "unpacking");
  return { path, unpacking };
}

// Per install command, so a changed pin, cache folder or kind looks again. Only a found path is
// kept: a failed install runs again on the next call.
const known = new Map<string, string>();
const installs = new Map<string, Promise<string | undefined>>();

function lookup(options: Options) {
  const key = install(options.shell).join("\0");
  const kept = known.get(key);
  const found = kept && existsSync(kept) ? { path: kept, unpacking: false } : scan(options);
  if (found.path) known.set(key, found.path);
  return { key, ...found };
}

function chromeInstallInputs() {
  const folder = cache();
  mkdirSync(folder, { recursive: true });
  const executable = Bun.which("bunx", { PATH: process.env.PATH ?? "/usr/bin:/bin" });
  return { folder, executable };
}

// An install unpacks into a folder of its own and moves the whole build into the cache, so no reader
// takes it half unpacked and two installs never write one folder: one in the cache's own folder
// returned another's half-unpacked build at once and deleted the archive that marked it. A staging
// folder an hour old is a killed install's.
function stage(folder: string): string {
  for (const name of readdirSync(folder))
    if (name.startsWith(".install-") && writtenAgo(join(folder, name)) > 3_600_000)
      rmSync(join(folder, name), { recursive: true, force: true });
  return mkdtempSync(join(folder, ".install-"));
}

/** The installed executable, moved from `staged` into the cache in place of a build whose install
 * died; undefined where the install failed or another job's unpack of the build is under way. */
function place(staged: string, output: string): string | undefined {
  const rel = installedChromeRelativePath(staged, output);
  if (rel === undefined) return undefined;
  const [kind, build] = rel.split(sep);
  const folder = join(cache(), kind);
  mkdirSync(folder, { recursive: true });
  // A build folder with no archive and no executable is an unpack that threw: @puppeteer/browsers
  // deletes the archive either way.
  const state = existsSync(join(folder, build)) ? stateOf(folder, build) : undefined;
  if (state === "unpacking") return undefined;
  const path = join(cache(), rel);
  const died = state === "died" || (state === "whole" && !existsSync(path));
  pruneChromeBuildArchives(folder, build);
  if (died) retireChromeBuild(join(folder, build), staged);
  if (!moveChromeBuild(join(staged, kind, build), join(folder, build), path)) return undefined;
  return existsSync(path) && stateOf(folder, build) === "whole" ? path : undefined;
}

function* pendingChromeUnpack(options: Options) {
  let found = lookup(options);
  const end = Date.now() + UNPACK_WAIT_MS;
  while (!found.path && found.unpacking && Date.now() < end) {
    yield;
    found = lookup(options);
  }
  return found;
}

/** CHROME_BINARY, else the cached build, else that build (or stable) installed into the cache,
 * blocking; undefined when the install fails, so a test can skip and a command can say how to
 * install. */
export function chromeBinary(options: Options = {}): string | undefined {
  if (process.env.CHROME_BINARY) return process.env.CHROME_BINARY;
  const pending = pendingChromeUnpack(options);
  let next = pending.next();
  while (!next.done) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, UNPACK_POLL_MS);
    next = pending.next();
  }
  const found = next.value;
  const { key, path } = found;
  if (path) return path;
  const { folder, executable } = chromeInstallInputs();
  if (!executable) return undefined;
  const staged = stage(folder);
  try {
    const output = runChromeInstaller(executable, install(options.shell, staged));
    if (output === undefined) return undefined;
    const installed = place(staged, output);
    if (installed) known.set(key, installed);
    return installed;
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
}

/** The same without blocking the process, for a server answering a request meanwhile. Concurrent
 * calls share one install to avoid downloading the same build twice. */
export async function chromeBinaryAsync(options: Options = {}): Promise<string | undefined> {
  if (process.env.CHROME_BINARY) return process.env.CHROME_BINARY;
  const pending = pendingChromeUnpack(options);
  let asyncLookup = pending.next();
  while (!asyncLookup.done) {
    await new Promise((go) => setTimeout(go, UNPACK_POLL_MS));
    asyncLookup = pending.next();
  }
  const found = asyncLookup.value;
  const { key, path } = found;
  if (path) return path;
  const running = installs.get(key);
  if (running) return running;
  const { folder, executable } = chromeInstallInputs();
  if (!executable) return undefined;
  const staged = stage(folder);
  const started = Promise.resolve()
    .then(() => {
      const args = install(options.shell, staged);
      return promisify(execFile)(executable, args, { encoding: "utf-8" }).then(
        ({ stdout }) => place(staged, stdout),
        (error: unknown) => {
          if (!chromeInstallerFailed(error)) throw error;
          return undefined;
        },
      );
    })
    .then((installed) => {
      if (installed) known.set(key, installed);
      return installed;
    })
    .finally(() => {
      installs.delete(key);
      rmSync(staged, { recursive: true, force: true });
    });
  installs.set(key, started);
  return started;
}

export const INSTALL_HINT = `Chrome for Testing is required: bunx ${BROWSERS} install chrome@<the build node_modules/puppeteer-core/lib/puppeteer/revisions.js pins, else stable> --path ~/.cache/puppeteer, or set CHROME_BINARY.`;

/** Avoid the macOS keychain prompt and the Chromium search icon, which appears even in headless mode. */
export const NO_KEYCHAIN = [
  "--use-mock-keychain",
  "--password-store=basic",
  "--disable-features=OmniboxEverywhere",
];

/** Headless, in its own profile, so it never attaches to or locks a Chrome the user has open.
 * Without the GPU, so a Mac paints like a CI runner that has none: with it, gradients and blur
 * differed by up to 8 of 255 per channel (Chrome for Testing 156). */
export const chromeArgs = (profile: string) => [
  "--headless=new",
  "--disable-gpu",
  "--no-first-run",
  ...NO_KEYCHAIN,
  `--user-data-dir=${profile}`,
];
