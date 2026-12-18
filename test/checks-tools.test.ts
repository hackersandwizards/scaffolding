import ownPackage from "../package.json";
import { afterAll, assert, describe, test, expect, beforeAll, beforeEach, afterEach } from "vitest";
import {
  writeFileSync,
  mkdirSync,
  readdirSync,
  existsSync,
  chmodSync,
  rmSync,
  readFileSync,
  utimesSync,
  symlinkSync,
  cpSync,
} from "node:fs";
import { join, delimiter, dirname, relative } from "node:path";
import { rejection } from "../lib/rejection.js";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { jsonObject } from "../lib/repo.ts";
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { until, fileReady } from "./wait.ts";
import { gitShellShebangs, shellInput } from "../lib/shell-inputs.ts";
import { indexInputs, trackedInputs } from "../lib/tracked-inputs.ts";
import {
  bin,
  checkedShell,
  chromeTestExecutable,
  chromeTestPlatform,
  containingText,
  made,
  markdownRepair,
  matchingText,
  member,
  prepareGit,
  processExists,
  protocolLines,
  realShellcheckFixture,
  removeFixture,
  repo,
  run,
  sh,
  shellScript,
  shellStyleFinding,
  shellcheckFixture,
  shellcheckPreload,
  temp,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

describe("chrome", () => {
  test("headless launch arguments suppress the macOS menu bar search icon", async () => {
    const { chromeArgs, NO_KEYCHAIN } = await import("../lib/chrome.ts");
    const flag = "--disable-features=OmniboxEverywhere";
    expect(NO_KEYCHAIN).toContain(flag);
    expect(chromeArgs("profile")).toContain(flag);
  });

  const noInstaller = (_tools: string) => {};
  const fakeInstaller = (tools: string, script: string) =>
    writeFileSync(join(tools, "bunx"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  test.each([
    ["cannot start", noInstaller, []],
    ["is killed", (tools: string) => fakeInstaller(tools, 'kill -TERM "$$"'), ["/bin", "/usr/bin"]],
    [
      "exceeds its output buffer",
      (tools: string) => fakeInstaller(tools, "head -c 4194304 /dev/zero"),
      ["/bin", "/usr/bin"],
    ],
  ] as const)("Chrome returns undefined when the installer %s", async (_, arrange, systemPath) => {
    const { chromeBinary, chromeBinaryAsync } = await import("../lib/chrome.ts");
    const dir = temp();
    const cache = join(dir, "cache");
    const tools = join(dir, "bin");
    mkdirSync(tools);
    arrange(tools);
    const cwd = process.cwd();
    const saved = { ...process.env };
    process.chdir(dir);
    process.env.PATH = [tools, ...systemPath].join(delimiter);
    process.env.PUPPETEER_CACHE_DIR = cache;
    delete process.env.CHROME_BINARY;
    try {
      expect(chromeBinary()).toBeUndefined();
      expect(await chromeBinaryAsync()).toBeUndefined();
      expect(readdirSync(cache)).toEqual([]);
    } finally {
      process.chdir(cwd);
      process.env = saved;
    }
  });

  test.each([
    ["sync", "chromeBinary"],
    ["async", "chromeBinaryAsync"],
  ] as const)(
    "Chrome leaves a competing unpack alone when it starts after cache lookup (%s)",
    async (kind, method) => {
      const chromeModule = await import("../lib/chrome.ts");
      const dir = temp();
      const build = `${chromeTestPlatform}-11.0.1`;
      const tools = join(dir, "bin");
      mkdirSync(tools);
      writeFileSync(
        join(tools, "bunx"),
        `#!/bin/sh
while [ "$1" != --path ]; do shift; done
mkdir -p "$2/chrome/${build}/chrome-x" "$PUPPETEER_CACHE_DIR/chrome/${build}"
: > "$PUPPETEER_CACHE_DIR/chrome/11.0.1-chrome-x.zip"
: > "$PUPPETEER_CACHE_DIR/chrome/${build}/unpacking"
: > "$2/chrome/${build}/chrome-x/chrome"
printf '%s\\n' "$2/chrome/${build}/chrome-x/chrome"
`,
        { mode: 0o755 },
      );
      const cwd = process.cwd();
      const saved = { ...process.env };
      process.chdir(dir);
      process.env.PATH = [tools, "/bin", "/usr/bin"].join(delimiter);
      delete process.env.CHROME_BINARY;
      try {
        const cache = join(dir, kind);
        process.env.PUPPETEER_CACHE_DIR = cache;
        expect(await chromeModule[method]()).toBeUndefined();
        expect(readdirSync(cache)).toEqual(["chrome"]);
        expect(readdirSync(join(cache, "chrome", build))).toEqual(["unpacking"]);
        expect(existsSync(join(cache, "chrome", "11.0.1-chrome-x.zip"))).toBe(true);
      } finally {
        process.chdir(cwd);
        process.env = saved;
      }
    },
  );

  test.each([
    {
      stage: "placement",
      arrange: (_cache: string, _build: string) => {},
      stageCount: 0,
      script: 'printf "%s\\n" "$2/chrome/build/chrome-x/chrome"\n',
      error: /ENOENT/,
    },
    {
      stage: "retirement",
      arrange: (cache: string, build: string) =>
        mkdirSync(join(cache, "chrome", build), { recursive: true }),
      stageCount: 0,
      script:
        'mkdir -p "$2/died"\n: > "$2/died/occupied"\nprintf "%s\\n" "$2/chrome/%BUILD%/chrome-x/chrome"\n',
      error: /ENOTEMPTY|EEXIST/,
    },
    {
      stage: "cleanup",
      arrange: (_cache: string, _build: string) => {},
      stageCount: 2,
      script: ': > "$2/occupied"\nchmod a-w "$2"\n',
      error: /EACCES|EPERM|ENOTEMPTY/,
    },
  ] as const)(
    "Chrome $stage propagates unexpected install errors",
    async ({ arrange, stageCount, script, error }) => {
      const { chromeBinary, chromeBinaryAsync } = await import("../lib/chrome.ts");
      const dir = temp();
      const chromeCache = join(dir, "cache");
      const build = `${chromeTestPlatform}-1.2.3`;
      mkdirSync(join(dir, "bin"));
      writeFileSync(
        join(dir, "bin/bunx"),
        `#!/bin/sh\nwhile [ "$1" != --path ]; do shift; done\n${script.replace("%BUILD%", build)}`,
        { mode: 0o755 },
      );
      arrange(chromeCache, build);
      const cwd = process.cwd();
      const saved = { ...process.env };
      process.chdir(dir);
      process.env.PATH = [join(dir, "bin"), "/bin", "/usr/bin"].join(delimiter);
      process.env.PUPPETEER_CACHE_DIR = chromeCache;
      delete process.env.CHROME_BINARY;
      const stages = () => readdirSync(chromeCache).filter((name) => name.startsWith(".install-"));
      try {
        expect(() => chromeBinary()).toThrow(error);
        expect(await rejection(chromeBinaryAsync())).toMatch(error);
        expect(stages()).toHaveLength(stageCount);
      } finally {
        for (const name of stages()) chmodSync(join(chromeCache, name), 0o700);
        process.chdir(cwd);
        process.env = saved;
      }
    },
  );

  const plant = (path: string) => {
    write("/", { [path]: "" });
    return path;
  };
  const withChromeCache = (cache: string, check: () => void) => {
    const saved = { ...process.env };
    const cwd = process.cwd();
    process.env.PUPPETEER_CACHE_DIR = cache;
    delete process.env.CHROME_BINARY;
    try {
      check();
    } finally {
      process.chdir(cwd);
      process.env = saved;
    }
  };

  test("Chrome selects the newest cached executable for this platform and kind", async () => {
    const { cachedChrome } = await import("../lib/chrome.ts");
    const cache = temp();
    plant(join(cache, "chrome", `${chromeTestPlatform}-9.0.1`, "chrome-x", chromeTestExecutable));
    const newest = plant(
      join(cache, "chrome", `${chromeTestPlatform}-10.0.1`, "chrome-x", chromeTestExecutable),
    );
    plant(join(cache, "chrome", "other-99.0.0", "chrome-x", chromeTestExecutable));
    const shell = plant(
      join(
        cache,
        "chrome-headless-shell",
        `${chromeTestPlatform}-10.0.1`,
        "chrome-headless-shell-x",
        "chrome-headless-shell",
      ),
    );
    withChromeCache(cache, () => {
      expect(cachedChrome()).toBe(newest);
      expect(cachedChrome({ shell: true })).toBe(shell);
    });
  });

  test("Chrome selects a newer cached build only after its unpack ends", async () => {
    const { cachedChrome } = await import("../lib/chrome.ts");
    const cache = temp();
    const earlier = plant(
      join(cache, "chrome", `${chromeTestPlatform}-10.0.1`, "chrome-x", chromeTestExecutable),
    );
    const unpacking = plant(
      join(cache, "chrome", `${chromeTestPlatform}-11.0.1`, "chrome-x", chromeTestExecutable),
    );
    // The archive stays beside the build until the unpack ends, even after the executable appears.
    write(cache, { "chrome/11.0.1-chrome-x.zip": "" });
    withChromeCache(cache, () => {
      expect(cachedChrome()).toBe(earlier);
      rmSync(join(cache, "chrome/11.0.1-chrome-x.zip"));
      expect(cachedChrome()).toBe(unpacking);
    });
  });

  test("Chrome takes the consumer's puppeteer-core pin for the requested executable kind", async () => {
    const { cachedChrome } = await import("../lib/chrome.ts");
    const cache = temp();
    const pinned = plant(
      join(cache, "chrome", `${chromeTestPlatform}-9.0.1`, "chrome-x", chromeTestExecutable),
    );
    plant(join(cache, "chrome", `${chromeTestPlatform}-10.0.1`, "chrome-x", chromeTestExecutable));
    plant(
      join(
        cache,
        "chrome-headless-shell",
        `${chromeTestPlatform}-10.0.1`,
        "chrome-headless-shell-x",
        "chrome-headless-shell",
      ),
    );
    const consumer = temp();
    write(consumer, {
      "node_modules/puppeteer-core/package.json": JSON.stringify({
        name: "puppeteer-core",
        type: "module",
        exports: { "./internal/*": "./lib/puppeteer/*" },
      }),
      "node_modules/puppeteer-core/lib/puppeteer/revisions.js":
        "export const PUPPETEER_REVISIONS = { chrome: '9.0.1', 'chrome-headless-shell': '8.0.1' };\n",
    });
    withChromeCache(cache, () => {
      process.chdir(consumer);
      expect(cachedChrome()).toBe(pinned);
      expect(cachedChrome({ shell: true })).toBeUndefined();
    });
  });

  test("Chrome honours CHROME_BINARY ahead of an available cached build", async () => {
    const { chromeBinary } = await import("../lib/chrome.ts");
    const cache = temp();
    plant(join(cache, "chrome", `${chromeTestPlatform}-10.0.1`, "chrome-x", chromeTestExecutable));
    withChromeCache(cache, () => {
      process.env.CHROME_BINARY = "/opt/own-chrome";
      expect(chromeBinary()).toBe("/opt/own-chrome");
    });
  });

  test("on an empty cache, concurrent calls share one install, a found path is kept, a failed install runs again", async () => {
    const { chromeBinaryAsync } = await import("../lib/chrome.ts");
    const dir = temp();
    const rel = join("chrome", "mac_arm-11.0.1", "chrome-x", "chrome");
    const chrome = join(dir, "empty-cache", rel);
    const log = join(dir, "installs.log");
    const flag = join(dir, "install-fails");
    // Stands in for @puppeteer/browsers: logs each run, fails while the flag file exists, else
    // unpacks into the folder after --path.
    write(dir, {
      "bin/bunx": `#!/bin/sh\necho run >> "${log}"\nsleep 0.3\n[ -e "${flag}" ] && exit 1\nwhile [ "$1" != --path ]; do shift; done\nmkdir -p "$(dirname "$2/${rel}")"\n: > "$2/${rel}"\necho "$2/${rel}"\n`,
      "install-fails": "",
    });
    chmodSync(join(dir, "bin/bunx"), 0o755);
    const runs = () => readFileSync(log, "utf-8").split("\n").filter(Boolean).length;
    const saved = { ...process.env };
    process.env.PATH = `${join(dir, "bin")}:${process.env.PATH}`;
    process.env.PUPPETEER_CACHE_DIR = join(dir, "empty-cache");
    delete process.env.CHROME_BINARY;
    try {
      expect(await chromeBinaryAsync()).toBeUndefined();
      rmSync(flag);
      expect(await Promise.all([chromeBinaryAsync(), chromeBinaryAsync()])).toEqual([
        chrome,
        chrome,
      ]);
      expect(runs()).toBe(2);
      expect(await chromeBinaryAsync()).toBe(chrome);
      expect(runs()).toBe(2);
    } finally {
      process.env = saved;
    }
  });

  // An install over the unpack took the half-unpacked folder and deleted the archive marking it.
  test.each([
    [
      "asynchronous",
      "chromeBinaryAsync",
      (archive: string) => setTimeout(() => rmSync(archive), 1_500),
    ],
    [
      "blocking",
      "chromeBinary",
      (archive: string) => Bun.spawn(["sh", "-c", `sleep 1.5; rm "${archive}"`]),
    ],
  ] as const)(
    "the %s Chrome lookup waits for another job's unpack instead of installing over it",
    async (_, method, finishUnpack) => {
      const chromeModule = await import("../lib/chrome.ts");
      const dir = temp();
      const cache = join(dir, "cache");
      const chrome = join(
        cache,
        "chrome",
        `${chromeTestPlatform}-11.0.1`,
        "chrome-x",
        chromeTestExecutable,
      );
      const archive = join(cache, "chrome", "11.0.1-chrome-x.zip");
      const log = join(dir, "installs.log");
      write("/", { [chrome]: "", [archive]: "" });
      write(dir, {
        "bin/bunx": `#!/bin/sh\necho run >> "${log}"\necho "${chrome}"\n`,
        "node_modules/puppeteer-core/package.json": JSON.stringify({
          name: "puppeteer-core",
          type: "module",
          exports: { "./internal/*": "./lib/puppeteer/*" },
        }),
        "node_modules/puppeteer-core/lib/puppeteer/revisions.js":
          "export const PUPPETEER_REVISIONS = { chrome: '11.0.1' };\n",
      });
      chmodSync(join(dir, "bin/bunx"), 0o755);
      const saved = { ...process.env };
      const cwd = process.cwd();
      process.env.PATH = `${join(dir, "bin")}:${process.env.PATH}`;
      process.env.PUPPETEER_CACHE_DIR = cache;
      delete process.env.CHROME_BINARY;
      process.chdir(dir);
      try {
        finishUnpack(archive);
        expect(await chromeModule[method]()).toBe(chrome);
        expect(existsSync(archive)).toBe(false);
        expect(existsSync(log)).toBe(false);
      } finally {
        process.chdir(cwd);
        process.env = saved;
      }
    },
    limit(30_000),
  );

  // An install that died left its archive beside a half-unpacked build.
  const oldArchive = (cache: string) => {
    const archive = join(cache, "chrome", "11.0.1-chrome-x.zip");
    write(cache, { "chrome/11.0.1-chrome-x.zip": "" });
    const old = new Date(Date.now() - 600_000);
    utimesSync(archive, old, old);
  };
  describe.each([
    [
      "a half-unpacked build",
      (cache: string, rel: string) => {
        write(cache, { [rel]: "half" });
        oldArchive(cache);
      },
    ],
    ["an archive without a build", oldArchive],
    [
      "a build folder without an executable or an archive",
      (cache: string, rel: string) => write(cache, { [join(dirname(rel), "partial")]: "" }),
    ],
  ] as const)("Chrome replaces %s after an install died", (_, arrange) => {
    let cache: string;
    let installed: string | undefined;
    let cachedBefore: string | undefined;
    let cachedAfter: string | undefined;
    let elapsed: number;
    const rel = join("chrome", `${chromeTestPlatform}-11.0.1`, "chrome-x", chromeTestExecutable);
    beforeAll(async () => {
      const { cachedChrome, chromeBinary } = await import("../lib/chrome.ts");
      const dir = temp();
      cache = join(dir, "cache");
      arrange(cache, rel);
      // Stands in for @puppeteer/browsers: unpacks into the folder after --path.
      write(dir, {
        "bin/bunx": `#!/bin/sh\nwhile [ "$1" != --path ]; do shift; done\nmkdir -p "$(dirname "$2/${rel}")"\nprintf whole > "$2/${rel}"\necho "$2/${rel}"\n`,
      });
      chmodSync(join(dir, "bin/bunx"), 0o755);
      const saved = { ...process.env };
      process.env.PATH = `${join(dir, "bin")}:${process.env.PATH}`;
      process.env.PUPPETEER_CACHE_DIR = cache;
      delete process.env.CHROME_BINARY;
      try {
        cachedBefore = cachedChrome({ anyBuild: true });
        const started = Date.now();
        installed = chromeBinary();
        elapsed = Date.now() - started;
        cachedAfter = cachedChrome({ anyBuild: true });
      } finally {
        process.env = saved;
      }
    }, limit(30_000));

    test("returns and caches the replacement executable within five seconds", () => {
      expect(cachedBefore).toBeUndefined();
      expect(elapsed).toBeLessThan(5_000);
      expect(installed).toBe(join(cache, rel));
      expect(cachedAfter).toBe(join(cache, rel));
    });

    test("installs the whole executable and clears interrupted install files", () => {
      expect(readFileSync(join(cache, rel), "utf-8")).toBe("whole");
      expect(existsSync(join(cache, "chrome/11.0.1-chrome-x.zip"))).toBe(false);
      expect(readdirSync(cache)).not.toContainEqual(matchingText(/^\.install-/));
    });
  });
});

test("the protocol reader rejects a reply with no terminating newline", async () => {
  const partial = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0","id":1,"result":{}}'));
      controller.close();
    },
  });
  const protocol = protocolLines(partial);
  expect(await rejection(protocol.response(1, "initialize", 1_000))).toContain(
    "no answer to initialize",
  );
  await protocol.drained;
});

const chromeMockParams =
  process.platform === "darwin"
    ? { iterations: 1003, material: ["mock", "password"].join("_"), prefix: "v11", salt: "pepper" }
    : { iterations: 1, material: "peanuts", prefix: "v10", salt: "saltysalt" };

describe("chrome-mcp", () => {
  test(
    "starts the pinned chrome-devtools MCP server, which opens a page in Chrome for Testing",
    async () => {
      const server = Bun.spawn([process.execPath, "--no-env-file", bin("chrome-mcp")], {
        cwd: join(import.meta.dirname, ".."),
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      });
      const output = protocolLines(server.stdout);
      const call = async (id: number, method: string, params: object) => {
        await server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        return jsonObject(await output.response(id, method, 60_000)).result;
      };
      try {
        const init = await call(1, "initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "0" },
        });
        expect(member(init, "serverInfo", "version")).toBe(
          ownPackage.dependencies["chrome-devtools-mcp"],
        );
        await server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
        const pages = await call(2, "tools/call", { name: "list_pages", arguments: {} });
        expect(member(pages, "content", 0, "text")).toContain("about:blank");
      } finally {
        server.kill("SIGTERM");
        await server.exited;
        await output.drained;
      }
    },
    limit(120_000),
  );

  test(
    "starts on any cached build where the pinned one is missing, without a download",
    async () => {
      const cache = temp();
      write("/", {
        [join(cache, "chrome", `${chromeTestPlatform}-10.0.1`, "chrome-x", chromeTestExecutable)]:
          "",
      });
      const consumer = temp();
      write(consumer, {
        "node_modules/puppeteer-core/package.json": JSON.stringify({
          name: "puppeteer-core",
          type: "module",
          exports: { "./internal/*": "./lib/puppeteer/*" },
        }),
        "node_modules/puppeteer-core/lib/puppeteer/revisions.js":
          "export const PUPPETEER_REVISIONS = { chrome: '9.0.1' };\n",
      });
      // Stands in for @puppeteer/browsers: logs a download and fails it.
      const fake = temp();
      const log = join(fake, "bunx.log");
      writeFileSync(join(fake, "bunx"), `#!/bin/sh\necho "$*" >> "${log}"\nexit 1\n`, {
        mode: 0o755,
      });
      const env: Record<string, string | undefined> = {
        ...process.env,
        PUPPETEER_CACHE_DIR: cache,
        PATH: `${fake}:${process.env.PATH}`,
        // Empty counts as unset, as chromeBinary reads it.
        CHROME_BINARY: "",
      };
      const server = Bun.spawn([process.execPath, "--no-env-file", bin("chrome-mcp")], {
        cwd: consumer,
        env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      });
      const output = protocolLines(server.stdout);
      try {
        await server.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } })}\n`,
        );
        expect(await output.response(1, "initialize", 30_000)).toContain("chrome_devtools");
        expect(existsSync(log)).toBe(false);
      } finally {
        server.kill("SIGTERM");
        await server.exited;
        await output.drained;
      }
    },
    limit(60_000),
  );

  test(
    "seeds an ephemeral user-data-dir from CHROME_MCP_SEED_COOKIES and removes it on exit",
    async () => {
      const seedDir = temp();
      const seedCookies = join(seedDir, "Cookies");
      const profileTmp = temp();
      let receivedCookie: string | null = null;
      const site = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(req) {
          receivedCookie = req.headers.get("cookie");
          return new Response("<html><body>seeded</body></html>", {
            headers: { "content-type": "text/html" },
          });
        },
      });
      const sitePort = site.port;
      assert(sitePort !== undefined, "test HTTP server must bind a port");
      const key = pbkdf2Sync(
        chromeMockParams.material,
        chromeMockParams.salt,
        chromeMockParams.iterations,
        16,
        "sha1",
      );
      const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, 0x20));
      const digest = createHash("sha256").update("127.0.0.1").digest();
      const encrypted = Buffer.concat([
        Buffer.from(chromeMockParams.prefix),
        cipher.update(Buffer.concat([digest, Buffer.from("seeded_ok")])),
        cipher.final(),
      ]);
      const nowUs = Math.floor((Date.now() / 1000 + 11_644_473_600) * 1_000_000);
      const db = new Database(seedCookies);
      db.exec(`
        CREATE TABLE cookies(creation_utc INTEGER NOT NULL,host_key TEXT NOT NULL,top_frame_site_key TEXT NOT NULL,name TEXT NOT NULL,value TEXT NOT NULL,encrypted_value BLOB NOT NULL,path TEXT NOT NULL,expires_utc INTEGER NOT NULL,is_secure INTEGER NOT NULL,is_httponly INTEGER NOT NULL,last_access_utc INTEGER NOT NULL,has_expires INTEGER NOT NULL,is_persistent INTEGER NOT NULL,priority INTEGER NOT NULL,samesite INTEGER NOT NULL,source_scheme INTEGER NOT NULL,source_port INTEGER NOT NULL,last_update_utc INTEGER NOT NULL,source_type INTEGER NOT NULL,has_cross_site_ancestor INTEGER NOT NULL);
        CREATE UNIQUE INDEX cookies_unique_index ON cookies(host_key, top_frame_site_key, has_cross_site_ancestor, name, path, source_scheme, source_port);
        CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
      `);
      db.query("INSERT INTO meta(key, value) VALUES (?, ?)").run("version", "24");
      db.query("INSERT INTO meta(key, value) VALUES (?, ?)").run("last_compatible_version", "24");
      db.query("INSERT INTO meta(key, value) VALUES (?, ?)").run("mmap_status", "-1");
      db.query("INSERT INTO cookies VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
        nowUs,
        "127.0.0.1",
        "",
        "scaffolding_seed",
        "",
        encrypted,
        "/",
        nowUs + 3_600_000_000,
        0,
        1,
        nowUs,
        1,
        1,
        1,
        1,
        1,
        sitePort,
        nowUs,
        0,
        0,
      );
      db.close();

      const server = Bun.spawn([process.execPath, "--no-env-file", bin("chrome-mcp")], {
        cwd: join(import.meta.dirname, ".."),
        env: {
          ...process.env,
          CHROME_MCP_SEED_COOKIES: seedCookies,
          TMPDIR: profileTmp,
        },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      });
      const output = protocolLines(server.stdout);
      const call = async (id: number, method: string, params: object) => {
        await server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        return jsonObject(await output.response(id, method, 60_000)).result;
      };
      try {
        await call(1, "initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "0" },
        });
        await server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
        await call(2, "tools/call", { name: "list_pages", arguments: {} });
        const nav = await call(3, "tools/call", {
          name: "navigate_page",
          arguments: { pageId: 1, type: "url", url: `http://127.0.0.1:${sitePort}/` },
        });
        expect(member(nav, "isError")).not.toBe(true);
        expect(receivedCookie).toContain("scaffolding_seed=seeded_ok");
        expect(readdirSync(profileTmp).some((name) => name.startsWith("chrome-mcp-profile-"))).toBe(
          true,
        );
      } finally {
        server.kill("SIGTERM");
        await server.exited;
        await output.drained;
        await site.stop(true);
      }
      expect(readdirSync(profileTmp).some((name) => name.startsWith("chrome-mcp-profile-"))).toBe(
        false,
      );
    },
    limit(120_000),
  );
});

describe("serve", () => {
  test("two servers started at once get their own ports; one that exits fails at once", async () => {
    const { serve } = await import("../lib/serve.ts");
    const app = join(temp(), "app.ts");
    writeFileSync(
      app,
      "Bun.serve({ hostname: process.env.HOST, port: Number(process.env.PORT), fetch: () => new Response(process.env.PORT) });\n",
    );
    const [a, b] = await Promise.all([
      serve([process.execPath, app]),
      serve([process.execPath, app]),
    ]);
    try {
      expect(a.url).not.toBe(b.url);
      expect(await (await fetch(a.url)).text()).toBe(new URL(a.url).port);
      expect(await (await fetch(b.url)).text()).toBe(new URL(b.url).port);
    } finally {
      a.stop();
      b.stop();
    }
    const started = Date.now();
    expect(await rejection(serve([process.execPath, "-e", "process.exit(3)"]))).toContain(
      "it exited",
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await rejection(serve(["/nonexistent-polish-bin"]))).toContain("it exited");
  });

  test("stderr: true passes the server's stderr through; by default it stays quiet", () => {
    const lib = JSON.stringify(join(import.meta.dirname, "..", "lib", "serve.ts"));
    const said = (options: string) =>
      spawnSync(
        process.execPath,
        [
          "-e",
          `const { serve } = await import(${lib});
await serve([process.execPath, "-e", "console.error('boot failed: stack'); process.exit(1)"], ${options}).catch(() => {});`,
        ],
        { encoding: "utf8" },
      ).stderr;
    expect(said("{ stderr: true }")).toContain("boot failed: stack");
    expect(said("{}")).not.toContain("boot failed");
  });

  test("a server that exits first names its exit code and the end of its stderr", async () => {
    const { serve } = await import("../lib/serve.ts");
    const crash =
      "console.error('x'.repeat(5000)); console.error('boot failed: stack'); process.exit(7)";
    const message = await rejection(serve([process.execPath, "-e", crash]));
    expect(message).toContain("it exited with code 7");
    expect(message).toContain("boot failed: stack");
    expect(message.length).toBeLessThan(3000);
  });

  test("the load factor is load per core, from 1 up to 10", () => {
    const factor = (load: string) =>
      Number(
        spawnSync(
          process.execPath,
          [
            "-e",
            `console.log((await import(${JSON.stringify(join(import.meta.dirname, "..", "lib", "serve.ts"))})).machineLoad().factor)`,
          ],
          { env: { ...process.env, SCAFFOLDING_LOAD: load }, encoding: "utf8" },
        ).stdout,
      );
    const cores = availableParallelism();
    expect(factor("0")).toBe(1);
    expect(factor(String(cores * 3))).toBe(3);
    expect(factor(String(cores * 50))).toBe(10);
  });

  test(
    "an answer that arrives after the server exited is not its own",
    async () => {
      const { serve } = await import("../lib/serve.ts");
      const foreign = join(temp(), "foreign.ts");
      writeFileSync(
        foreign,
        "Bun.serve({ hostname: process.env.HOST, port: Number(process.env.PORT), fetch: async () => { await Bun.sleep(3000); return new Response('foreign'); } });\n",
      );
      // The command exits while a request to another listener on its port is still open.
      const command = ["sh", "-c", `${process.execPath} ${foreign} & sleep 1; exit 1`];
      expect(await rejection(serve(command, { timeoutMs: 10_000 }))).toContain("it exited");
    },
    limit(20_000),
  );

  test(
    "a server that accepts but never answers fails at the timeout",
    async () => {
      const { serve } = await import("../lib/serve.ts");
      const silent = `require("node:net").createServer(() => {}).listen(Number(process.env.PORT), process.env.HOST)`;
      const started = Date.now();
      expect(await rejection(serve([process.execPath, "-e", silent], { timeoutMs: 500 }))).toMatch(
        /: no answer on http:\/\/127\.0\.0\.1:\d+(?:, it exited with SIGTERM)?, so the check could not start\. Make the server command serve HTTP on HOST and PORT, or increase the startup timeout with --timeout or serve's timeoutMs option if startup is slow\./,
      );
      expect(Date.now() - started).toBeLessThan(5_000);
    },
    limit(10_000),
  );

  test.each([
    ["stop()", "s.stop();", (_pid: number): void => undefined],
    [
      "SIGKILL to the process that served",
      "await new Promise(() => {});",
      (pid: number): void => {
        process.kill(pid, "SIGKILL");
      },
    ],
  ] as const)(
    "%s ends a server behind a wrapper",
    async (_, childAction, parentAction) => {
      const app = join(temp(), "app.ts");
      const marker = join(dirname(app), "server.pid");
      writeFileSync(
        app,
        "Bun.serve({ hostname: process.env.HOST, port: Number(process.env.PORT), fetch: () => new Response(String(process.pid)) });\n",
      );
      // The shell stays as the parent, so the server is a grandchild.
      const wrapped = JSON.stringify(["sh", "-c", `${process.execPath} ${app}; :`]);
      const parent = Bun.spawn(
        [
          process.execPath,
          "-e",
          `const s = await (await import(${JSON.stringify(join(import.meta.dirname, "..", "lib", "serve.ts"))})).serve(${wrapped}); const pid = await (await fetch(s.url)).text(); await Bun.write(${JSON.stringify(marker)}, pid + "\\n"); ${childAction}`,
        ],
        { stdout: "ignore" },
      );
      try {
        await until(
          () => fileReady(marker, (value) => /^\d+\n$/.test(value)),
          `the wrapped server's PID at ${marker}`,
        );
        const pid = Number(readFileSync(marker, "utf8"));
        expect(pid).toBeGreaterThan(0);
        try {
          parentAction(parent.pid);
          await until(() => !processExists(pid), "the wrapped server to exit", {
            timeoutMs: 5_000,
            intervalMs: 100,
          });
          expect(processExists(pid)).toBe(false);
        } finally {
          spawnSync("kill", ["-TERM", String(pid)], { stdio: "ignore" });
        }
      } finally {
        parent.kill("SIGKILL");
      }
    },
    limit(15_000),
  );
});

test("shell input discovery uses the index shebang and ignores grep.patternType", () => {
  const dir = repo({
    "with space": "#!/usr/bin/env -S bash\ntrue\n",
    "tool.py": "#!/bin/sh\ntrue\n",
    later: "text\n#!/bin/sh\n",
    plain: "text\n",
  });
  prepareGit(dir, ["config", "grep.patternType", "fixed"]);
  write(dir, { "with space": "#!/usr/bin/env python\n" });
  expect(gitShellShebangs(dir, ["with space", "later", "plain"])).toEqual(["with space"]);
  expect(gitShellShebangs(dir, ["with space", "later"], "HEAD")).toEqual(["with space"]);
});

test.each([
  ["with space", { "with space": "#!/usr/bin/env python\n" }, false],
  ["tool.py", { "tool.py": "#!/bin/sh\ntrue\n" }, false],
  ["a.bash", {}, true],
])("disk shell input classifies %s", (name, inputs, shell) => {
  const dir = temp();
  write(dir, inputs as Record<string, string>);
  expect(shellInput(name, join(dir, name))).toBe(shell);
});

test("tracked inputs exclude symlinks, dependencies and unmerged index entries", () => {
  const dir = repo({
    "keep.sh": "#!/bin/sh\n",
    "missing.sh": "#!/bin/sh\n",
    "conflict.sh": "#!/bin/sh\n",
  });
  symlinkSync("keep.sh", join(dir, "linked.sh"));
  write(dir, { "node_modules/dependency.sh": "#!/bin/sh\n" });
  prepareGit(dir, ["add", "-f", "--", "linked.sh", "node_modules/dependency.sh"]);
  const hash = sh(dir, ["rev-parse", ":conflict.sh"]).stdout.toString().trim();
  const conflict = `0 ${"0".repeat(hash.length)}\tconflict.sh\n100644 ${hash} 1\tconflict.sh\n`;
  prepareGit(dir, ["update-index", "--index-info"], conflict);
  rmSync(join(dir, "missing.sh"));
  expect(indexInputs(dir, "*.sh")).toEqual(["keep.sh", "missing.sh"]);
  expect(trackedInputs(dir, "*.sh")).toEqual(["keep.sh"]);
});

describe("scaffolding shell", () => {
  test("fails on a style finding in a tracked script", async () => {
    const dir = repo({ "main.sh": shellStyleFinding });
    const red = checkedShell(dir, await realShellcheckFixture(dir));
    expect(red.code, red.out).toBe(1);
    expect(red.out).toContain("In main.sh");
    expect(red.out).toContain("SC2006 (style)");
  });

  test("follows an untracked source without printing its contents", async () => {
    const dir = repo({
      "main.sh": '#!/bin/sh\n. ./local-config\nprintf "%s\\n" "$value"\n',
    });
    const assignment = "PRIVATE_KEY=synthetic-shellcheck-fixture";
    write(dir, { "local-config": `${shellStyleFinding}${assignment}\nvalue=from_source\n` });
    const result = checkedShell(dir, await realShellcheckFixture(dir));
    expect(result.out).not.toContain(assignment);
    expect(result.out).not.toContain("SC2006");
    expect(result.code).toBe(0);
  });

  test("checks shell extensions and shebangs, honors .shellcheckrc and ignores other scripts", () => {
    const dir = repo({
      "with space.sh": shellScript,
      "with env": shellScript.replace("/bin/sh", "/usr/bin/env -S bash"),
      "check-lock.ts": shellScript,
      "helper.py": shellScript,
      other: "#!/usr/bin/env python\n",
    });
    write(dir, { "untracked.sh": shellScript });
    const env = shellcheckFixture(dir);
    const red = checkedShell(dir, env);
    expect(red.code).toBe(1);
    expect(Array.from(red.out.matchAll(/In .* line 2/g), ([header]) => header).sort()).toEqual([
      "In with env line 2",
      "In with space.sh line 2",
    ]);
    expect(red.out).toContain("SC2034");
    expect(red.out).not.toMatch(/check-lock\.ts|helper\.py|untracked\.sh/);

    write(dir, { ".shellcheckrc": "disable=SC2034\n" });
    expect(checkedShell(dir, env)).toEqual({ code: 0, out: "" });
  });

  test("passes with no tracked shell scripts without creating a cache", () => {
    const dir = repo({ "check-lock.ts": shellScript });
    const run = checkedShell(dir);
    expect(run.code).toBe(0);
    expect(run.out).toContain("no tracked shell scripts");
    expect(existsSync(join(dir, "node_modules"))).toBe(false);
  });

  test.each([
    [
      "unavailable",
      "HTTP 503 blocked the release download. Check access to the release URL and rerun the check.",
    ],
    [
      "corrupt",
      "The archive checksum does not match the pin, so the check rejected the download. Rerun the check on a trusted connection and report a persistent mismatch to the scaffolding maintainer.",
    ],
  ])("reports a %s download in one line and exits red", (response, reason) => {
    const dir = repo({ "script.sh": shellScript });
    const cache = join(dir, "node_modules/.cache/scaffolding/shellcheck/v0.11.0");
    const staleDownload = join(cache, "download-2147483647-ABCdef");
    const staleSnapshot = join(cache, "staged-2147483647-ABCdef");
    const live = join(cache, `staged-${process.pid}-ABCdef`);
    for (const path of [staleDownload, staleSnapshot, live]) mkdirSync(path, { recursive: true });
    const r = checkedShell(dir, {
      ...shellcheckPreload,
      SCAFFOLDING_TEST_SHELLCHECK_RESPONSE: response,
    });
    expect(r.code).toBe(1);
    expect(r.out.trim().split("\n")).toEqual([
      matchingText(
        new RegExp(
          `^\\[shell\\] could not download ShellCheck v0\\.11\\.0 for [^:]+: ${RegExp.escape(reason)}$`,
        ),
      ),
    ]);
    expect(readdirSync(cache)).toEqual([relative(cache, live)]);
  });

  test("reports a signaled ShellCheck even when it has no exit status", () => {
    const dir = repo({ "script.sh": shellScript });
    expect(checkedShell(dir, shellcheckFixture(dir, '#!/bin/sh\nkill -TERM "$$"\n'))).toEqual({
      code: 1,
      out: "[shell] ShellCheck terminated by SIGTERM before it finished checking the scripts. Check what stopped the process, then rerun `bun run scaffolding shell`.\n",
    });
  });
});

describe.each([".githooks/pre-push", "template/.githooks/pre-push"])("%s", (path) => {
  let dir: string, fake: string;
  beforeAll(() => {
    dir = repo({});
    fake = join(dir, "node_modules", ".bin");
    mkdirSync(fake, { recursive: true });
    writeFileSync(
      join(fake, "bun"),
      '#!/bin/sh\nif [ "$1" = --no-env-file ]; then exec "' +
        process.execPath +
        '" "$@"; fi\nif [ "$3" = check-confidential ]; then cat > refs.log; exit; fi\nif [ "$3" = scaffolding ]; then shift 3; exec "' +
        process.execPath +
        '" --no-env-file "' +
        bin("scaffolding") +
        '" "$@"; fi\nprintf "%s\\n" "${GIT_DIR-unset}" "${GIT_INDEX_FILE-unset}" "$@"\n',
      { mode: 0o755 },
    );
  });
  const hook = join(import.meta.dirname, "..", path);
  const push = (input: string, cwd = dir) =>
    spawnSync(hook, ["origin", "remote"], {
      cwd,
      env: {
        ...process.env,
        PATH: `${fake}:${process.env.PATH}`,
        GIT_DIR: ".git",
        GIT_INDEX_FILE: "custom",
      },
      input,
      encoding: "utf8",
    });
  beforeEach(() => write(dir, { "package.json": "{}" }));

  test.each([
    ["only the deploy branch", "refs/heads/local a1 refs/heads/main a0\n"],
    [
      "another branch and the deploy branch",
      "refs/heads/a a1 refs/heads/a a0\nrefs/heads/local b1 refs/heads/main b0\n",
    ],
    ["a deploy branch with a slash", "refs/heads/local a1 refs/heads/releases/docs a0\n"],
  ])("runs the full gate once for %s", (_, refs) => {
    write(dir, {
      "package.json": JSON.stringify({ scaffolding: { deploy: ["main", "releases/docs"] } }),
    });
    const r = push(refs);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual(["unset", "unset", "run", "--silent", "check"]);
    expect(readFileSync(join(dir, "refs.log"), "utf8")).toBe(refs);
  });

  test.each<{ name: string; files: Record<string, string>; remote: string; args: string[] }>([
    {
      name: "only .claude/ changes",
      files: { ".claude/rules/example.md": "# Example\n" },
      remote: "BASE",
      args: ["--changed", "RANGE"],
    },
    {
      name: "only .agents/ changes",
      files: { ".agents/skills/example.md": "# Example\n" },
      remote: "BASE",
      args: ["--changed", "RANGE"],
    },
    {
      name: "mixed changes",
      files: { ".claude/rules/example.md": "# Example\n", "src/example.ts": "export {};\n" },
      remote: "BASE",
      args: [],
    },
    {
      name: "a new deploy branch",
      files: { ".claude/rules/example.md": "# Example\n" },
      remote: "ZERO",
      args: [],
    },
  ])("selects the gate for a deploy push with $name", ({ files, remote, args }) => {
    const checkout = repo({
      "package.json": JSON.stringify({ scaffolding: { deploy: ["main"] } }),
    });
    mkdirSync(join(checkout, "node_modules"));
    const base = prepareGit(checkout, ["rev-parse", "HEAD"]);
    write(checkout, files);
    const paths = Object.keys(files);
    prepareGit(checkout, ["add", "--", ...paths]);
    prepareGit(checkout, ["commit", "-qm", "update", "--", ...paths]);
    const head = prepareGit(checkout, ["rev-parse", "HEAD"]);
    const from = remote.replace("BASE", base).replace("ZERO", "0".repeat(base.length));
    const refs = `refs/heads/local ${head} refs/heads/main ${from}\n`;
    const r = push(refs, checkout);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual([
      "unset",
      "unset",
      "run",
      "--silent",
      "check",
      ...args.map((arg) => arg.replace("RANGE", `${from}..${head}`)),
    ]);
    expect(readFileSync(join(checkout, "refs.log"), "utf8")).toBe(refs);
  });

  test("runs the full gate without browser steps for a deploy push raising only a tool pin", () => {
    const pin = (version: string) => ({
      scaffolding: { deploy: ["main"] },
      devDependencies: {
        "@hackersandwizards/scaffolding": `git+https://github.com/hackersandwizards/scaffolding.git#v${version}`,
      },
    });
    const checkout = repo({ "package.json": JSON.stringify(pin("1.0.0")) });
    mkdirSync(join(checkout, "node_modules"));
    const base = prepareGit(checkout, ["rev-parse", "HEAD"]);
    write(checkout, { "package.json": JSON.stringify(pin("1.1.0")), "bun.lock": "{}\n" });
    prepareGit(checkout, ["add", "--", "package.json", "bun.lock"]);
    prepareGit(checkout, ["commit", "-qm", "pins"]);
    const head = prepareGit(checkout, ["rev-parse", "HEAD"]);
    const r = push(`refs/heads/local ${head} refs/heads/main ${base}\n`, checkout);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual([
      "unset",
      "unset",
      "run",
      "--silent",
      "check",
      "--no-browser",
    ]);
  });

  test.each([
    ["no deploy key", {}],
    ["an empty deploy list", { deploy: [] }],
    ["a matching source and deletion only", { deploy: ["topic"] }],
  ])("runs changed checks for non-deploy destinations with %s", (_, scaffolding) => {
    write(dir, { "package.json": JSON.stringify({ scaffolding }) });
    const refs =
      "refs/heads/topic a1 refs/heads/review/topic a0\n(delete) 0000 refs/heads/topic b0\n";
    const r = push(refs);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual([
      "unset",
      "unset",
      "run",
      "--silent",
      "check",
      "--changed",
      "a0..a1",
    ]);
    expect(readFileSync(join(dir, "refs.log"), "utf8")).toBe(refs);
  });

  test("clears Git-local variables and passes each branch range to the gate", () => {
    const refs = "refs/heads/a a1 refs/heads/a a0\nHEAD@{1 day ago} b1 refs/heads/b b0\n";
    const r = push(refs);
    expect(r.status).toBe(0);
    expect(readFileSync(join(dir, "refs.log"), "utf8")).toBe(refs);
    expect(r.stdout.trim().split("\n")).toEqual([
      "unset",
      "unset",
      "run",
      "--silent",
      "check",
      "--changed",
      "a0..a1",
      "b0..b1",
    ]);
  });
  test.each([
    ["no refs", ""],
    ["only a tag", "refs/tags/v1 a1 refs/tags/v1 a0\n"],
    ["only a deletion", "(delete) 0000 refs/heads/a a0\n"],
  ])("skips the branch gate for %s", (_, refs) => {
    const empty = push(refs);
    expect(empty.status).toBe(0);
    expect(empty.stdout).toBe("");
  });
});

describe("scaffolding markdown", () => {
  const check = (dir: string, ...args: string[]) =>
    run(dir, [bin("scaffolding"), "markdown", ...args]);
  const bad = "Body without a title.\n";
  const content = "Body with <span>inline HTML</span>.\n";
  const headings = "# Same\n\n_Intro_\n\n# Same\n";
  const manifest = (folders: unknown) =>
    JSON.stringify({
      scaffolding: { markdown: { content: folders } },
      scripts: { eslint: "true", prettier: "true" },
    });

  test("uses the content rules in each named folder and its descendants", () => {
    const dir = repo({
      "package.json": manifest(["./articles/", "records"]),
      "articles/nested/post.md": content,
      "records/item.md": headings,
    });
    const result = check(dir);
    expect(result.code, result.out).toBe(0);
  });

  test("reports inline HTML and a missing first heading outside the named folders", () => {
    const dir = repo({
      "package.json": manifest(["articles"]),
      "articles/post.md": content,
      "articles-old/post.md": content,
      "docs/headings.md": headings,
    });
    const result = check(dir);
    expect(result.code).toBe(1);
    expect(result.out.trim().split("\n")).toEqual([
      matchingText(/^articles-old\/post\.md:1.*error MD033\b/),
      matchingText(/^articles-old\/post\.md:1.*error MD041\b/),
      matchingText(/^docs\/headings\.md:3.*error MD036\b/),
      matchingText(/^docs\/headings\.md:5.*error MD024\b/),
      matchingText(/^docs\/headings\.md:5.*error MD025\b/),
      markdownRepair,
    ]);
  });

  test("still reports layout findings in content, even with an inline disable", () => {
    const dir = repo({
      "package.json": manifest(["articles"]),
      "articles/post.md": "<!-- markdownlint-disable MD032 -->\n\n" + content + "- Item\n",
    });
    const result = check(dir);
    expect(result.code).toBe(1);
    expect(result.out.trim().split("\n")).toEqual([
      matchingText(/^articles\/post\.md:4 error MD032\b/),
      markdownRepair,
    ]);
  });

  test.each([
    [
      "a non-array",
      "articles",
      " selects folders that use the Markdown content rules. In package.json, set it to an array of repository-relative folder paths.",
    ],
    [
      "null",
      null,
      " selects folders that use the Markdown content rules. In package.json, set it to an array of repository-relative folder paths.",
    ],
    [
      "a non-string entry",
      [42],
      "[0] cannot select a folder without a valid path string. In package.json, set this entry to a non-empty repository-relative folder path.",
    ],
    [
      "an absolute path",
      ["/articles"],
      '[0] ("/articles") is absolute, so it cannot select a repository-relative content folder. Replace this entry in package.json with a relative folder path.',
    ],
    [
      "a Windows absolute path",
      ["C:\\articles"],
      '[0] ("C:\\\\articles") is absolute, so it cannot select a repository-relative content folder. Replace this entry in package.json with a relative folder path.',
    ],
    [
      "a path outside the repository",
      ["../articles"],
      '[0] ("../articles") leaves the repository and cannot select Markdown content here. Replace this entry in package.json with a path to a folder inside the repository.',
    ],
    [
      "the repository root",
      ["."],
      '[0] (".") selects the repository root. In package.json, set this entry to a folder below the root.',
    ],
    [
      "the repository root with a trailing slash",
      ["./"],
      '[0] ("./") selects the repository root. In package.json, set this entry to a folder below the root.',
    ],
    [
      "a missing folder",
      ["missing"],
      '[0] ("missing") does not resolve to an existing directory, so it cannot select Markdown content. In package.json, set this entry to an existing folder or remove it.',
    ],
    [
      "a regular file",
      ["package.json"],
      '[0] ("package.json") does not resolve to an existing directory, so it cannot select Markdown content. In package.json, set this entry to an existing folder or remove it.',
    ],
  ])("rejects %s in the content configuration even with no Markdown files", (_, folders, error) => {
    const result = check(repo({ "package.json": manifest(folders) }));
    expect(result.code).toBe(1);
    expect(result.out).toBe(`[markdown] scaffolding.markdown.content${error}\n`);
  });

  test("rejects a content folder symlink that points outside the repository", () => {
    const dir = repo({ "package.json": manifest(["articles"]) });
    symlinkSync(temp(), join(dir, "articles"));
    const result = check(dir);
    expect(result.code).toBe(1);
    expect(result.out).toBe(
      '[markdown] scaffolding.markdown.content[0] ("articles") leaves the repository and cannot select Markdown content here. Replace this entry in package.json with a path to a folder inside the repository.\n',
    );
  });

  test.each([["markdown", "--fix"], ["fix"]])(
    "%s uses the content rules when fixing Markdown",
    (...args) => {
      const trailingSpace = content.trimEnd() + " \n";
      const dir = repo({
        "package.json": manifest(["articles"]),
        "articles/post.md": trailingSpace,
        "docs/post.md": trailingSpace,
      });
      const result = run(dir, [bin("scaffolding"), ...args]);
      expect(result.code).toBe(1);
      expect(result.out).toContain("docs/post.md:1 error MD041");
      expect(result.out).not.toContain("articles/post.md");
      expect(readFileSync(join(dir, "articles/post.md"), "utf8")).toBe(content);
      expect(readFileSync(join(dir, "docs/post.md"), "utf8")).toBe(content);
    },
  );

  test("uses the staged content folders for the pre-commit Markdown step", () => {
    const dir = repo({
      "package.json": JSON.stringify({
        scaffolding: {
          markdown: { content: ["articles"] },
          private: true,
          skip: { format: "fixture", lint: "fixture" },
        },
      }),
      "articles/post.md": "# Post\n",
    });
    write(dir, { "articles/post.md": content });
    prepareGit(dir, ["add", "--", "articles/post.md"]);
    write(dir, { "package.json": manifest([]) });
    expect(run(dir, [bin("check-staged")]).code).toBe(0);
  });

  test("recognizes top-level frontmatter titles and limits H1s in the body", () => {
    const dir = repo({
      "title.md": "---\ntitle: Record\n---\n\n" + bad,
      "name.md": "---\nname: Record\n---\n\n" + bad,
      "nested.md": "---\nmetadata:\n  title: Record\n  name: Record\n---\n\n" + bad,
      "single.md": "---\ntitle: Record\n---\n\n# One\n",
      "double.md": "---\nname: Record\n---\n\n# One\n\n# Two\n",
    });
    const r = check(dir);
    expect(r.code).toBe(1);
    expect(r.out.trim().split("\n")).toEqual([
      matchingText(/^double\.md:7 error MD025\b/),
      matchingText(/^nested\.md:7 error MD041\b/),
      markdownRepair,
    ]);
  });

  test("uses only the shared rules on literal tracked files, ignoring symlinks and gitlinks", () => {
    const dir = repo({
      "[tracked].md": bad,
      "src/.markdownlint.json": '{"MD041":false}\n',
      "src/inline.md": "<!-- markdownlint-disable MD041 -->\n\n" + bad,
      "title.md": "---\ntitle: Record\n---\n\n" + bad,
    });
    const sub = repo({ "submodule.md": bad });
    const tip = sh(sub, ["rev-parse", "HEAD"]).stdout.toString().trim();
    cpSync(sub, join(dir, "sub"), { recursive: true });
    symlinkSync("[tracked].md", join(dir, "linked.md"));
    write(dir, {
      "untracked.md": bad,
      "node_modules/tracked-dependency.md": bad,
    });
    prepareGit(dir, ["add", "-f", "--", "linked.md", "node_modules/tracked-dependency.md"]);
    prepareGit(dir, ["update-index", "--add", "--cacheinfo", `160000,${tip},sub`]);
    const r = check(dir);
    expect(r.code).toBe(1);
    expect(r.out.trim().split("\n")).toEqual([
      containingText("[tracked].md:1 error MD041"),
      containingText("src/inline.md:3 error MD041"),
      markdownRepair,
    ]);
  });

  describe("trailing spaces beside an unfixable title", () => {
    const text = "Body without a title. \n";
    let dir: string;
    beforeAll(() => {
      dir = repo({ "tracked.md": text, "clean.md": "# Clean\n" });
      write(dir, { "untracked.md": text });
    });
    afterEach(() => write(dir, { "tracked.md": text, "untracked.md": text }));

    test("reports both findings and keeps tracked bytes in check mode", () => {
      const result = check(dir);
      expect(result.code).toBe(1);
      expect(new Set(result.out.match(/MD(?:009|041)/g))).toEqual(new Set(["MD009", "MD041"]));
      expect(readFileSync(join(dir, "tracked.md"), "utf8")).toBe(text);
    });

    test("fixes trailing spaces without changing untracked content or hiding the title", () => {
      const result = check(dir, "--fix");
      expect(result.code).toBe(1);
      expect(new Set(result.out.match(/MD(?:009|041)/g))).toEqual(new Set(["MD041"]));
      expect(sh(dir, ["diff", "--name-only"]).stdout.toString()).toBe("tracked.md\n");
      expect(readFileSync(join(dir, "tracked.md"), "utf8")).toBe(bad);
      expect(readFileSync(join(dir, "untracked.md"), "utf8")).toBe(text);
    });
  });
});
