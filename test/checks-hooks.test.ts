import templateMcp from "../template/.mcp.json";
import { afterAll, describe, test, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import {
  writeFileSync,
  cpSync,
  existsSync,
  readFileSync,
  realpathSync,
  mkdirSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { spawnSync, spawn } from "node:child_process";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { until, fileReady } from "./wait.ts";
import { tmpdir } from "node:os";
import {
  made,
  prepareCommand,
  prepareGit,
  removeFixture,
  repo,
  requireFixtureSuccess,
  sh,
  temp,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

describe("skeleton install hooks", () => {
  const hooks = join(import.meta.dirname, "..", "template/.githooks");
  // bun's install and the MCP server logged with whether the lock was held; every other call is
  // the real bun's, so check-lock runs as it does in a consumer.
  const fakeBun = () => {
    const fake = temp();
    writeFileSync(
      join(fake, "bun"),
      `#!/bin/sh
case "$*" in
  "install --frozen-lockfile")
    [ -e node_modules/.check.lock ] && held=" locked" || held=
    echo "$CHECK_LOCK_RUN_S" > "${fake}/bound"
    echo "start$held" >> "$BUN_LOG"
    sleep "\${BUN_SLEEP:-0}"
    echo end >> "$BUN_LOG"
    exit "\${BUN_EXIT:-0}";;
  "run --silent chrome-mcp") echo mcp >> "$BUN_LOG"; exit 0;;
esac
exec "${process.execPath}" "$@"
`,
      { mode: 0o755 },
    );
    return { fake, log: join(fake, "bun.log"), bound: join(fake, "bound") };
  };
  // A consumer with the hooks as the skeleton ships them, check-lock's copy among them.
  const consumer = (files: Record<string, string> = {}) => {
    const dir = repo({ "bun.lock": "a\n", "package.json": "{}\n", ...files });
    cpSync(hooks, join(dir, ".githooks"), { recursive: true });
    return dir;
  };
  const env = (log: { fake: string; log: string }, more: Record<string, string> = {}) => ({
    ...process.env,
    PATH: `${log.fake}:${process.env.PATH}`,
    BUN_LOG: log.log,
    ...more,
  });
  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  // The MCP server's start in dir, from the skeleton's .mcp.json, its project folder as the last argument.
  const mcp = templateMcp.mcpServers["chrome-devtools"];
  const mcpStart = (dir: string, options: Parameters<typeof spawnSync>[2]) =>
    spawnSync(mcp.command, [...mcp.args.slice(0, -1), dir], options);
  const head = (dir: string) => sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
  /** The post-checkout arguments of a checkout that changed bun.lock. */
  const lockChange = (dir: string) => {
    const old = head(dir);
    write(dir, { "bun.lock": "b\n" });
    sh(dir, ["commit", "-q", "-am", "b"]);
    return [old, head(dir), "1"];
  };
  const twice = "start locked\nend\nstart locked\nend\n";
  // Two at once, the first holding its install for 2 s: the second's result once both have ended.
  const both = async (cwd: string, bun: { fake: string; log: string }) => {
    const command = join(cwd, ".githooks/install");
    const first = spawn(command, [], { cwd, env: env(bun, { BUN_SLEEP: "2" }), stdio: "ignore" });
    const done = new Promise((resolve) => first.on("close", resolve));
    const second = spawnSync(command, [], { cwd, env: env(bun), encoding: "utf8" });
    await done;
    return second;
  };

  test.each([
    {
      change: "checkout with a changed lock",
      hook: "post-checkout",
      argumentsOf: (change: string[]) => change,
      log: "start locked\nend\n",
    },
    {
      change: "merge with a changed lock",
      hook: "post-merge",
      argumentsOf: () => ["0"],
      log: "start locked\nend\n",
    },
    {
      change: "checkout with an unchanged lock",
      hook: "post-checkout",
      argumentsOf: ([, current]: string[]) => [current, current, "1"],
      log: "",
    },
  ] as const)("install under the lock after a $change", ({ hook, argumentsOf, log }) => {
    const dir = consumer();
    const args = lockChange(dir);
    sh(dir, ["update-ref", "ORIG_HEAD", args[0]]);
    const bun = fakeBun();
    const result = spawnSync(join(dir, ".githooks", hook), argumentsOf(args), {
      cwd: dir,
      env: env(bun),
      encoding: "utf8",
    });
    expect(read(bun.log)).toBe(log);
    expect(`${result.stdout}${result.stderr}`).toBe("");
    expect(existsSync(join(dir, "node_modules/.check.lock"))).toBe(false);
  });

  describe("an install under a held gate lock", () => {
    let dir: string;
    let lock: string;
    const inherited: Record<string, string> = {};
    beforeAll(() => {
      dir = consumer();
      lock = join(realpathSync(dir), "node_modules/.check.lock");
      inherited.SCAFFOLDING_LOCKED = lock;
    });
    beforeEach(() => {
      mkdirSync(join(dir, "node_modules"), { recursive: true });
      writeFileSync(
        lock,
        JSON.stringify({
          pid: process.pid,
          startedAt: Date.now(),
          command: ["bun", "x.ts", "check"],
        }),
      );
    });
    afterEach(() => rmSync(lock, { force: true }));
    const invocations: [string, Record<string, string>][] = [
      ["ordinary invocation", {}],
      ["an invocation inheriting the gate lock", inherited],
    ];
    test.each(invocations)("refuses to install after %s", (_, overrides) => {
      const bun = fakeBun();
      const install = spawnSync(join(dir, ".githooks/install"), [], {
        cwd: dir,
        env: env(bun, overrides),
        encoding: "utf8",
      });
      expect(read(bun.log)).toBe("");
      expect({ code: install.status, stdout: install.stdout }).toEqual({ code: 1, stdout: "" });
      expect(install.stderr).toContain(`pid ${process.pid} still holds`);
      expect(install.stderr).toContain(
        "[install] bun install --frozen-lockfile did not run or failed",
      );
    });
  });

  test.each([
    { hookLabel: "the installer", hook: "install", argumentsOf: () => [], code: 1 },
    { hookLabel: "the checkout", hook: "post-checkout", argumentsOf: lockChange, code: 0 },
  ] as const)(
    "a failed install is reported to stderr by $hookLabel",
    ({ hook, argumentsOf, code }) => {
      const dir = consumer();
      const bun = fakeBun();
      const result = spawnSync(join(dir, ".githooks", hook), argumentsOf(dir), {
        cwd: dir,
        env: env(bun, { BUN_EXIT: "1" }),
        encoding: "utf8",
      });
      expect({ code: result.status, stdout: result.stdout }).toEqual({ code, stdout: "" });
      expect(result.stderr).toContain("[install]");
    },
  );

  // Offline, a new worktree's install waited on the network with no end, and `worktree add` with it.
  test(
    "a new worktree's install past CHECK_LOCK_RUN_S is stopped, its lock released, and the checkout goes on",
    () => {
      const dir = consumer();
      const bun = fakeBun();
      const checkout = spawnSync(
        join(dir, ".githooks/post-checkout"),
        ["0".repeat(40), head(dir), "1"],
        {
          cwd: dir,
          env: env(bun, { BUN_SLEEP: "30", CHECK_LOCK_RUN_S: "1" }),
          encoding: "utf8",
          timeout: 15_000,
        },
      );
      expect(checkout.status).toBe(0);
      expect(checkout.stderr).toContain(`run it in ${realpathSync(dir)} before your gate`);
      expect(existsSync(join(dir, "node_modules/.check.lock"))).toBe(false);
      expect(read(bun.log)).toBe("start locked\n");
    },
    limit(20_000),
  );

  // Behind a network that never answers, an install waited with no end, and the checkout, the
  // merge, the session's start or the MCP server's start with it.
  type HookOptions = { cwd: string; env: Record<string, string | undefined> };
  const calls = [
    [
      "post-checkout",
      (dir: string, args: string[], options: HookOptions) =>
        spawnSync(join(dir, ".githooks/post-checkout"), args, options),
    ],
    [
      "post-merge",
      (dir: string, _args: string[], options: HookOptions) =>
        spawnSync(join(dir, ".githooks/post-merge"), ["0"], options),
    ],
    [
      "session-start",
      (dir: string, args: string[], options: HookOptions) =>
        spawnSync(join(dir, ".githooks/session-start"), args, options),
    ],
  ] as const;
  const bounds = [
    ["unset", {}, "60\n"],
    ["5", { CHECK_LOCK_RUN_S: "5" }, "5\n"],
    ["empty", { CHECK_LOCK_RUN_S: "" }, "60\n"],
  ] as const;
  describe.each(calls)("%s install bound", (_, start) => {
    let dir: string;
    let bun: ReturnType<typeof fakeBun>;
    let args: string[];
    beforeAll(() => {
      dir = consumer();
      bun = fakeBun();
      args = lockChange(dir);
      prepareGit(dir, ["update-ref", "ORIG_HEAD", args[0]]);
    });
    afterEach(() => rmSync(bun.bound, { force: true }));
    test.each(bounds)("when CHECK_LOCK_RUN_S is %s", (_, override, expected) => {
      const options: HookOptions = { cwd: dir, env: env(bun) };
      delete options.env.CHECK_LOCK_RUN_S;
      Object.assign(options.env, override);
      start(dir, args, options);
      expect(read(bun.bound)).toBe(expected);
    });
  });

  describe("MCP server's start install bound", () => {
    let dir: string;
    let bun: ReturnType<typeof fakeBun>;
    beforeAll(() => {
      dir = consumer();
      bun = fakeBun();
      const args = lockChange(dir);
      prepareGit(dir, ["update-ref", "ORIG_HEAD", args[0]]);
    });
    afterEach(() => rmSync(bun.bound, { force: true }));
    test.each([
      ["unset", {}, "60\n"],
      ["5", { CHECK_LOCK_RUN_S: "5" }, "5\n"],
    ] as const)("when CHECK_LOCK_RUN_S is %s", (_, override, expected) => {
      const options: HookOptions = { cwd: dir, env: env(bun) };
      delete options.env.CHECK_LOCK_RUN_S;
      Object.assign(options.env, override);
      mcpStart(dir, options);
      expect(read(bun.bound)).toBe(expected);
    });
  });

  // The MCP server's start and the SessionStart hook install at the same moment.
  test("two first installs at once wait for each other, the second without a word", async () => {
    const dir = consumer();
    const bun = fakeBun();
    const second = await both(dir, bun);
    expect(`${second.stdout}${second.stderr}`).toBe("");
    expect(second.status).toBe(0);
    expect(read(bun.log)).toBe(twice);
  });

  // check-lock's lock, staging and claim files; its queue folder stays.
  const leftovers = (dir: string) =>
    readdirSync(join(dir, "node_modules")).filter((name) => name !== ".check.lock.queue");
  // A first install whose bun outlived its shell, as check-lock writes it.
  const orphan = (dir: string, group?: number) => {
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules/.check.lock"),
      JSON.stringify({
        pid: spawnSync("true").pid,
        startedAt: 1,
        command: ["bun", "install", "--frozen-lockfile"],
        group,
      }),
    );
  };

  test("a dead first install's lock is taken over once, and two waiters still install one at a time", async () => {
    const dir = consumer();
    orphan(dir);
    const bun = fakeBun();
    await both(dir, bun);
    expect(read(bun.log)).toBe(twice);
    expect(leftovers(dir)).toEqual([]);
  });

  test.each(["SIGKILL", "SIGTERM"] as const)(
    "a first install whose shell got %s holds the lock until its bun has ended",
    async (signal) => {
      const dir = consumer();
      const bun = fakeBun();
      const first = spawn(join(dir, ".githooks/install"), [], {
        cwd: dir,
        env: env(bun, { BUN_SLEEP: "2" }),
        stdio: "ignore",
      });
      const lock = join(dir, "node_modules/.check.lock");
      await until(
        () => fileReady(lock, (value) => value.includes('"group"')),
        `the install process group at ${lock}`,
        {
          timeoutMs: 200 * 50,
        },
      );
      expect(read(lock)).toContain('"group"');
      // Reaped before the next call blocks the event loop: an unreaped shell reads as live.
      const gone = new Promise((resolve) => first.on("exit", resolve));
      first.kill(signal);
      await gone;
      spawnSync(join(dir, ".githooks/install"), [], { cwd: dir, env: env(bun) });
      expect(read(bun.log)).toBe(twice);
    },
    20_000,
  );

  test(
    "a lock whose pid is dead and whose group runs is waited for; an empty one is stale",
    async () => {
      const dir = consumer();
      const group = spawn("sleep", ["30"]);
      orphan(dir, group.pid);
      const bun = fakeBun();
      const install = spawn(join(dir, ".githooks/install"), [], { cwd: dir, env: env(bun) });
      const done = new Promise((resolve) => install.on("close", resolve));
      await Bun.sleep(1_500);
      expect(read(bun.log)).toBe("");
      group.kill();
      await done;
      expect(read(bun.log)).toBe("start locked\nend\n");
      rmSync(bun.log);
      writeFileSync(join(dir, "node_modules/.check.lock"), "");
      spawnSync(join(dir, ".githooks/install"), [], { cwd: dir, env: env(bun), timeout: 10_000 });
      expect(read(bun.log)).toBe("start locked\nend\n");
      expect(leftovers(dir)).toEqual([]);
    },
    limit(20_000),
  );

  test("a new worktree installs, so its first commit finds node_modules", () => {
    const dir = consumer();
    sh(dir, ["add", "-A"]);
    sh(dir, ["commit", "-qm", "hooks"]);
    sh(dir, ["config", "core.hooksPath", ".githooks"]);
    const bun = fakeBun();
    const tree = join(temp(), "tree");
    const added = spawnSync("git", ["worktree", "add", "-q", "--detach", tree], {
      cwd: dir,
      env: env(bun),
      encoding: "utf8",
    });
    // Offline the install can hang, and the person sees what runs.
    expect(added.stderr).toContain("[post-checkout] installing node_modules in the new worktree");
    expect(read(bun.log)).toBe("start locked\nend\n");
    expect(existsSync(join(tree, "node_modules"))).toBe(true);
  });

  // Git LFS writes its hooks while it checks out a file ahead of .githooks/; a smudge filter that
  // writes post-commit stands in for it.
  test.each([
    ["an untracked", {}, false],
    ["an ignored", { ".gitignore": "node_modules\n.githooks/post-commit\n" }, false],
    ["a tracked", { ".githooks/post-commit": "#!/bin/sh\n" }, true],
  ] as const)("a new worktree keeps %s post-commit only where git tracks it", (_, files, kept) => {
    const dir = consumer({
      ".gitattributes": ".claude/* filter=plant\n",
      ".claude/a": "a\n",
      ...files,
    });
    sh(dir, ["add", "-A"]);
    sh(dir, ["commit", "-qm", "hooks"]);
    sh(dir, ["config", "core.hooksPath", ".githooks"]);
    sh(dir, [
      "config",
      "filter.plant.smudge",
      "mkdir -p .githooks && : > .githooks/post-commit && cat",
    ]);
    const tree = join(temp(), "tree");
    spawnSync("git", ["worktree", "add", "-q", "--detach", tree], {
      cwd: dir,
      env: env(fakeBun()),
    });
    expect(existsSync(join(tree, ".githooks/post-commit"))).toBe(kept);
    prepareGit(dir, ["worktree", "remove", tree]);
  });

  test("a switch back from an unborn branch keeps an untracked post-commit and installs nothing", () => {
    const dir = consumer();
    sh(dir, ["add", "-A"]);
    sh(dir, ["commit", "-qm", "hooks"]);
    sh(dir, ["config", "core.hooksPath", ".githooks"]);
    mkdirSync(join(dir, "node_modules"));
    writeFileSync(join(dir, ".githooks/post-commit"), "#!/bin/sh\n");
    const bun = fakeBun();
    const branch = sh(dir, ["branch", "--show-current"]).stdout.toString().trim();
    prepareCommand(dir, ["git", "switch", "-q", "--orphan", "unborn"], env(bun));
    const returned = spawnSync("git", ["switch", "-q", branch], { cwd: dir, env: env(bun) });
    expect(returned.status, returned.stderr.toString()).toBe(0);
    expect(existsSync(join(dir, ".githooks/post-commit"))).toBe(true);
    expect(existsSync(bun.log)).toBe(false);
  });

  test("the MCP server starts after the install, with nothing but the server on stdout", () => {
    const dir = consumer();
    const bun = fakeBun();
    const start = mcpStart(dir, {
      cwd: tmpdir(),
      env: env(bun, { BUN_EXIT: "1" }),
      encoding: "utf8",
    });
    expect(read(bun.log)).toBe("start locked\nend\nmcp\n");
    expect(start.stdout).toBe("");
    expect(start.stderr).toContain("[install]");
  });
});

describe("skeleton SessionStart hook", () => {
  const hook = join(import.meta.dirname, "..", "template/.githooks/session-start");
  // A clone of an origin one commit ahead, its install recording the commit it sees.
  const clone = () => {
    const origin = repo({ "a.txt": "1\n", "b.txt": "original\n" });
    const dir = temp();
    spawnSync("git", ["clone", "-q", origin, dir]);
    cpSync(join(import.meta.dirname, "..", "template/.githooks"), join(dir, ".githooks"), {
      recursive: true,
    });
    write(origin, { "a.txt": "2\n" });
    sh(origin, ["commit", "-q", "-am", "two"]);
    const fake = temp();
    // The fetch's timer uses the real Bun.
    writeFileSync(
      join(fake, "bun"),
      `#!/bin/sh\nif [ "$1" = install ]; then\n  git rev-parse HEAD >.git/install-head\n  exit $?\nfi\nexec "${process.execPath}" "$@"\n`,
      { mode: 0o755 },
    );
    return { dir, origin, path: `${fake}:${process.env.PATH}` };
  };
  // dash, Debian's and Ubuntu's /bin/sh, makes no process group for `set -m` without a terminal.
  const shells = ["/bin/sh", "/bin/dash"].filter((shell) => existsSync(shell));
  const start = (dir: string, env: Record<string, string>, shell = "/bin/sh") =>
    spawnSync(shell, [hook], {
      cwd: dir,
      env: { ...process.env, CLAUDE_CODE_REMOTE: "false", ...env },
      encoding: "utf8",
    });
  const head = (dir: string) => sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
  const notMerged =
    "origin/main is 1 commits ahead of HEAD and was not merged: update per git.md, whose failed-merge step reads each record from origin/main\n";
  const notSwitched = "main not switched to: switch to main per git.md before work\n";

  describe("a clean checkout and subsequent SessionStart calls", () => {
    let checkout: ReturnType<typeof clone>;
    let entered: ReturnType<typeof start>;
    beforeAll(() => {
      checkout = clone();
      entered = start(checkout.dir, { PATH: checkout.path });
    });
    test("silently fast-forwards before installing", () => {
      expect(entered.stdout).toBe("");
      expect(head(checkout.dir)).toBe(head(checkout.origin));
      expect(readFileSync(join(checkout.dir, ".git/install-head"), "utf8").trim()).toBe(
        head(checkout.origin),
      );
    });
    // Malformed and zero bounds both fall back to the default.
    test.each([
      ["the default", {}],
      ["an invalid bound", { SCAFFOLDING_FETCH_WAIT_S: "20s" }],
      ["zero", { SCAFFOLDING_FETCH_WAIT_S: "0" }],
    ] as [string, Record<string, string>][])("starts silently with %s", (_, settings) => {
      expect(start(checkout.dir, { PATH: checkout.path, ...settings }).stdout).toBe("");
    });
  });

  test("reports a diverged main and leaves its tip in place", () => {
    const { dir, path } = clone();
    write(dir, { "b.txt": "local commit\n" });
    prepareGit(dir, ["commit", "-qam", "local"]);
    const before = head(dir);
    expect(start(dir, { PATH: path }).stdout).toBe(notMerged);
    expect(head(dir)).toBe(before);
  });

  test("fast-forwards silently and preserves an unrelated tracked edit", () => {
    const { dir, origin, path } = clone();
    write(dir, { "b.txt": "another session's\n" });
    expect(start(dir, { PATH: path }).stdout).toBe("");
    expect(head(dir)).toBe(head(origin));
    expect(readFileSync(join(dir, "b.txt"), "utf8")).toBe("another session's\n");
  });

  test.each(["false", "true"])(
    "reports and preserves a conflicting tracked edit and the tip with merge.autostash=%s",
    (autostash) => {
      const { dir, path } = clone();
      prepareGit(dir, ["config", "merge.autostash", autostash]);
      const before = head(dir);
      write(dir, { "a.txt": "another session's\n" });
      expect(start(dir, { PATH: path }).stdout).toBe(notMerged);
      expect(head(dir)).toBe(before);
      expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("another session's\n");
    },
  );

  const ignoredFileCheckout = () => {
    const { dir, origin, path } = clone();
    const ignored = "local.txt";
    write(origin, { [ignored]: "incoming content\n" });
    prepareGit(origin, ["add", "--", ignored]);
    prepareGit(origin, ["commit", "--amend", "--no-edit", "-q"]);
    const local = "ignored local content\n";
    write(dir, { ".git/info/exclude": `${ignored}\n`, [ignored]: local });
    return { dir, path, ignored, local };
  };

  test("refuses a fast-forward that would overwrite an ignored file", () => {
    const { dir, path, ignored, local } = ignoredFileCheckout();
    const before = head(dir);
    expect(prepareGit(dir, ["check-ignore", "--", ignored])).toBe(ignored);
    expect(start(dir, { PATH: path }).stdout).toBe(notMerged);
    expect(head(dir)).toBe(before);
    expect(readFileSync(join(dir, ignored), "utf8")).toBe(local);
  });

  test("refuses a cloud switch that would overwrite an ignored file", () => {
    const { dir, path, ignored, local } = ignoredFileCheckout();
    prepareGit(dir, ["switch", "-qc", "work"]);
    prepareGit(dir, ["fetch", "-q", "origin"]);
    prepareGit(dir, ["branch", "-f", "main", "origin/main"]);
    const before = head(dir);
    expect(prepareGit(dir, ["check-ignore", "--", ignored])).toBe(ignored);
    expect(start(dir, { PATH: path, CLAUDE_CODE_REMOTE: "true" }).stdout).toBe(notSwitched);
    expect(head(dir)).toBe(before);
    expect(readFileSync(join(dir, ignored), "utf8")).toBe(local);
  });

  test("a clone of one other branch still learns how far main is ahead", () => {
    const { dir, origin, path } = clone();
    sh(origin, ["branch", "-q", "work", "HEAD~1"]);
    const single = temp();
    spawnSync("git", ["clone", "-q", "--single-branch", "--branch", "work", origin, single]);
    cpSync(join(dir, ".githooks"), join(single, ".githooks"), { recursive: true });
    const before = head(single);
    expect(start(single, { PATH: path }).stdout).toBe(notMerged);
    expect(sh(single, ["branch", "--show-current"]).stdout.toString()).toBe("work\n");
    expect(head(single)).toBe(before);
  });

  test("a cloud session switches to main and fast-forwards", () => {
    const { dir, origin, path } = clone();
    sh(dir, ["switch", "-q", "-c", "work"]);
    const r = start(dir, { PATH: path, CLAUDE_CODE_REMOTE: "true" });
    expect(r.stdout).toBe("");
    expect(sh(dir, ["branch", "--show-current"]).stdout.toString()).toBe("main\n");
    expect(head(dir)).toBe(head(origin));
  });

  describe("a cloud session in a clone of one other branch", () => {
    let single: string;
    let origin: string;
    let cloud: Record<string, string>;
    beforeAll(() => {
      const fixture = clone();
      origin = fixture.origin;
      cloud = { PATH: fixture.path, CLAUDE_CODE_REMOTE: "true" };
      prepareGit(origin, ["branch", "-q", "work", "HEAD~1"]);
      single = temp();
      prepareGit(single, ["clone", "-q", "--single-branch", "--branch", "work", origin, "."]);
      cpSync(join(fixture.dir, ".githooks"), join(single, ".githooks"), { recursive: true });
    });

    test("switches to main and configures its upstream", () => {
      const first = temp();
      cpSync(single, first, { recursive: true });
      expect(start(first, cloud).stdout).toBe("");
      expect(prepareGit(first, ["branch", "--show-current"])).toBe("main");
      expect(head(first)).toBe(head(origin));
      expect(prepareGit(first, ["rev-parse", "--abbrev-ref", "main@{upstream}"])).toBe(
        "origin/main",
      );
    });

    test("keeps a single fetch refspec when main has to be created again", () => {
      const restart = temp();
      cpSync(single, restart, { recursive: true });
      // The prerequisite start discovers main. The second starts without the local branch again.
      const entered = start(restart, cloud);
      requireFixtureSuccess(`/bin/sh ${hook}`, entered.status, entered.stdout + entered.stderr);
      prepareGit(restart, ["switch", "-q", "work"]);
      prepareGit(restart, ["branch", "-q", "-D", "main"]);
      expect(start(restart, cloud).stdout).toBe("");
      expect(prepareGit(restart, ["config", "--get-all", "remote.origin.fetch"])).toBe(
        "+refs/heads/work:refs/remotes/origin/work\n+refs/heads/main:refs/remotes/origin/main",
      );
    });
  });

  test("reports a cloud switch blocked by an edit even when work contains main", () => {
    const { dir, origin, path } = clone();
    prepareGit(origin, ["switch", "-qc", "work"]);
    write(origin, { "a.txt": "work commit\n" });
    prepareGit(origin, ["commit", "-qam", "work"]);
    prepareGit(dir, ["clone", "-q", "--single-branch", "--branch", "work", origin, "single"]);
    const single = join(dir, "single");
    cpSync(join(dir, ".githooks"), join(single, ".githooks"), { recursive: true });
    write(single, { "a.txt": "uncommitted work\n" });
    expect(start(single, { PATH: path, CLAUDE_CODE_REMOTE: "true" }).stdout).toBe(notSwitched);
  });

  // setTimeout ran a delay past 2^31 - 1 ms at once, and the fetch was stopped as it began.
  test("a bound past what setTimeout takes still waits for the fetch", async () => {
    const { dir, path } = clone();
    const ssh = join(temp(), "ssh");
    const pid = `${ssh}.pid`;
    writeFileSync(ssh, `#!/bin/sh\necho $$ > ${pid}\nexec sleep 600\n`, { mode: 0o755 });
    sh(dir, ["remote", "set-url", "origin", "git@example.invalid:o/r.git"]);
    const r = spawnSync("/bin/sh", [hook], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: path,
        GIT_SSH_COMMAND: ssh,
        SCAFFOLDING_FETCH_WAIT_S: "2147484",
      },
      encoding: "utf8",
      timeout: 3_000,
    });
    // The fetch's ssh ends, and with it the fetch and its timer.
    await until(
      () => fileReady(pid, (value) => /^\d+\n$/.test(value)),
      `the fetch process PID at ${pid}`,
      {
        intervalMs: 100,
      },
    );
    process.kill(Number(readFileSync(pid, "utf8")));
    expect(r.stdout).not.toContain("not fetched");
    expect(r.signal).toBe("SIGTERM");
  });

  test("a fetch that fails says so", () => {
    const { dir, path } = clone();
    sh(dir, ["remote", "set-url", "origin", join(dir, "gone")]);
    expect(start(dir, { PATH: path }).stdout).toBe(
      "git fetch origin main failed: fetch and merge per git.md before work\n",
    );
  });

  test.each(shells)(
    "a fetch that waits for a person ends at the bound, its ssh with it (%s)",
    (shell) => {
      const { dir, path } = clone();
      const ssh = join(temp(), "ssh");
      const pid = `${ssh}.pid`;
      writeFileSync(ssh, `#!/bin/sh\necho $$ > ${pid}\nexec sleep 600\n`, { mode: 0o755 });
      sh(dir, ["remote", "set-url", "origin", "git@example.invalid:o/r.git"]);
      const started = performance.now();
      const r = start(
        dir,
        { PATH: path, GIT_SSH_COMMAND: ssh, SCAFFOLDING_FETCH_WAIT_S: "1" },
        shell,
      );
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(r.stdout).toBe(
        "origin main not fetched within 1 s: fetch and merge per git.md before work\n",
      );
      const sleeper = Number(readFileSync(pid, "utf8"));
      expect(() => process.kill(sleeper, 0)).toThrow(/ESRCH/);
    },
  );
});
