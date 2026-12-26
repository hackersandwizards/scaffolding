import oxlintTemplate from "../template/.oxlintrc.json";
import { afterAll, describe, beforeAll, test, expect, afterEach, assert } from "vitest";
import { join, dirname } from "node:path";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  chmodSync,
  rmSync,
  existsSync,
  readdirSync,
  copyFileSync,
  symlinkSync,
} from "node:fs";
import { jsonObject, newestTag } from "../lib/repo.ts";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { defined } from "../lib/defined.js";
import { testDirectory } from "./test-directory.ts";
import { spawnSync } from "node:child_process";
import {
  bin,
  exerciseExemption,
  exerciseNames,
  exerciseSource,
  expectGuide,
  expectGuideAfter,
  install,
  lines,
  made,
  namesSettings,
  prepareCommand,
  prepareGit,
  removeFixture,
  repo,
  run,
  sh,
  temp,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

describe("raise-pins", () => {
  // Local stand-ins for company packages under an owner folder, as on GitHub: b depends on a, and
  // each has tags v1.0.0 to v1.10.0.
  function packages(
    names = ["a", "b"],
    scope = "@hackersandwizards/",
    owner = "hackersandwizards",
  ) {
    const base = join(temp(), owner);
    mkdirSync(base);
    for (const name of names) {
      const dir = join(base, name);
      mkdirSync(dir);
      sh(dir, ["init", "-q", "-b", "main"]);
      for (const version of ["1.0.0", "1.2.0", "1.10.0"]) {
        const deps = name === "b" ? { "@hackersandwizards/a": `git+file://${base}/a#v1.0.0` } : {};
        write(dir, {
          "package.json": JSON.stringify({
            name: `${scope}${name}`,
            version,
            dependencies: deps,
          }),
        });
        sh(dir, ["add", "-A"]);
        sh(dir, ["commit", "-qm", version]);
        sh(dir, ["tag", `v${version}`]);
      }
    }
    return base;
  }
  function consumer(dependencies: Record<string, string>, scripts: Record<string, string>) {
    const pkg = { name: "c", private: true, scripts, dependencies };
    const dir = repo({ "package.json": `${JSON.stringify(pkg, null, 2)}\n` }, false);
    const env = { ...process.env, BUN_INSTALL_CACHE_DIR: cacheDir };
    prepareCommand(dir, ["bun", "install"], env);
    sh(dir, ["add", "-A"]);
    sh(dir, ["commit", "-qm", "init"]);
    return dir;
  }
  const version = (dir: string, name: string) =>
    jsonObject(readFileSync(join(dir, "node_modules/@hackersandwizards", name, "package.json")))
      .version;
  // Fixture clones get new commits every run: a cache of their own keeps them out of the user's.
  const cacheDir = temp();
  const identity = {
    BUN_INSTALL_CACHE_DIR: cacheDir,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
  };

  test(
    "a pin raise runs the afterRaise script named for that package and commits what it wrote",
    () => {
      const base = packages(["a"]);
      const dir = consumer(
        { "@hackersandwizards/a": `git+file://${base}/a#v1.0.0` },
        { check: "true", render: "echo rendered > rendered.txt" },
      );
      const pkg = jsonObject(readFileSync(join(dir, "package.json")));
      pkg.scaffolding = { afterRaise: { render: ["@hackersandwizards/a"] } };
      write(dir, { "package.json": `${JSON.stringify(pkg, null, 2)}\n` });
      sh(dir, ["commit", "-qam", "afterRaise"]);
      const out = run(dir, [bin("raise-pins"), "--commit"], identity);
      expect(out.code, out.out).toBe(0);
      const files = sh(dir, ["show", "--name-only", "--format=", "HEAD"]).stdout.toString();
      expect(files.trim().split("\n").sort()).toEqual(["bun.lock", "package.json", "rendered.txt"]);
    },
    limit(30_000),
  );

  test(
    "a scaffolding pin raise commits the packageManager required by the new tag",
    () => {
      const base = packages(["scaffolding"]);
      const source = join(base, "scaffolding");
      const manifest = join(source, "package.json");
      const sourcePkg = jsonObject(readFileSync(manifest));
      write(source, {
        "package.json": JSON.stringify({
          ...sourcePkg,
          packageManager: "bun@1.5.0",
          version: "1.11.0",
        }),
      });
      sh(source, ["commit", "-qm", "raise Bun", "--", "package.json"]);
      sh(source, ["tag", "v1.11.0"]);
      const name = "@hackersandwizards/scaffolding";
      const url = `git+file://${source}`;
      const dir = consumer(
        { [name]: `${url}#v1.10.0` },
        {
          "check-structure": `bun -e 'if (require("./package.json").packageManager !== "bun@1.5.0") throw new Error("packageManager must be bun@1.5.0")'`,
          check: "true",
        },
      );
      const pkg = jsonObject(readFileSync(join(dir, "package.json")));
      write(dir, {
        "package.json": `${JSON.stringify({ ...pkg, packageManager: "bun@1.4.5" }, null, 2)}\n`,
      });
      sh(dir, ["commit", "-qm", "pin Bun", "--", "package.json"]);

      const out = run(dir, [bin("raise-pins"), "--commit"], identity);
      expect(out.code, out.out).toBe(0);
      expect(jsonObject(sh(dir, ["show", "HEAD:package.json"]).stdout)).toMatchObject({
        packageManager: "bun@1.5.0",
        dependencies: { [name]: `${url}#v1.11.0` },
      });
    },
    limit(30_000),
  );

  describe("--external raises the outside packages", () => {
    // A stand-in for bun: `update --latest` raises ext and ok to 2.0.0, or those it names,
    // `audit` answers STUB_AUDIT, and every other call goes to the real bun.
    const stubs = temp();
    writeFileSync(
      join(stubs, "bun"),
      `#!/bin/sh
case "$1 $2" in
  "update --latest")
    shift 2
    for name in ext ok; do
      case " $* " in *" $name "*|"  ") perl -pi -e "s/\\"$name\\": \\"1.0.0\\"/\\"$name\\": \\"2.0.0\\"/" package.json ;; esac
    done
    echo raised >> bun.lock && exit "\${STUB_UPDATE:-0}" ;;
  "audit fix") exit "\${STUB_FIX:-0}" ;;
  "install --frozen-lockfile") ;;
  "install ") perl -pi -e 's/^raised\\n//' bun.lock ;;
  "audit --audit-level=high") exit "\${STUB_AUDIT:-0}" ;;
  *) exec "${process.execPath}" "$@" ;;
esac
`,
    );
    chmodSync(join(stubs, "bun"), 0o755);
    // Each option but hold and dependencies is an environment variable for the stand-in, such as
    // STUB_AUDIT.
    const external = (
      check: string,
      { hold = {}, dependencies = { ext: "1.0.0" }, ...stub }: Record<string, unknown> = {},
    ) => {
      const pkg = {
        name: "c",
        private: true,
        scripts: { check, render: "echo rendered > rendered.txt" },
        dependencies,
        scaffolding: { afterRaise: { render: ["ext"] }, hold },
      };
      const dir = repo({ "package.json": `${JSON.stringify(pkg, null, 2)}\n`, "bun.lock": "{}\n" });
      const env = {
        ...identity,
        PATH: `${stubs}:${process.env.PATH}`,
        ...stub,
      } as Record<string, string>;
      return { dir, out: run(dir, [bin("raise-pins"), "--external", "--commit", "--reset"], env) };
    };
    const subject = (dir: string) => sh(dir, ["log", "-1", "--format=%s"]).stdout.toString().trim();
    const committedFiles = (dir: string) =>
      sh(dir, ["show", "--name-only", "--format=", "HEAD"]).stdout.toString().trim().split("\n");

    test("commits the raise with the files the repository's afterRaise script wrote", () => {
      const { dir, out } = external("true");
      expect(out.code, out.out).toBe(0);
      expect(subject(dir)).toBe("deps: raise ext 1.0.0 -> 2.0.0");
      expect(committedFiles(dir).sort()).toEqual(["bun.lock", "package.json", "rendered.txt"]);
    });

    test("commits a green raise and exits 3 while a high advisory stays open", () => {
      const { dir, out } = external("true", { STUB_AUDIT: "1" });
      expect(out.code, out.out).toBe(3);
      expect(out.out).toContain("[raise-pins] a high advisory is still open (above)");
      expect(subject(dir)).toBe("deps: raise ext 1.0.0 -> 2.0.0");
    });

    // Green while ext stays on 1.0.0.
    const extBreaks = `grep -q '"ext": "1.0.0"' package.json || { echo 'TypeError: ext 2 breaks' >&2; exit 1; }`;
    const oneCheckout = (
      manager: "bun" | "npm" = "bun",
      { check = "true", dependencies = { ext: "1.0.0" } as Record<string, string> } = {},
    ) => {
      const root = temp();
      const base = join(root, "hackersandwizards");
      mkdirSync(base);
      const origin = join(base, "plain.git");
      sh(base, ["init", "-q", "--bare", "-b", "main", origin]);
      mkdirSync(join(root, "area", "plain"), { recursive: true });
      const pkg = {
        name: "plain",
        private: true,
        scripts: manager === "bun" ? { check } : { test: "false" },
      };
      const dir = repo(
        {
          "package.json": `${JSON.stringify({ ...pkg, dependencies }, null, 2)}\n`,
          [manager === "bun" ? "bun.lock" : "package-lock.json"]: "{}\n",
        },
        true,
        join(root, "area", "plain"),
      );
      sh(dir, ["remote", "add", "origin", origin]);
      sh(dir, ["push", "-q", "-u", "origin", "main"]);
      return { root, dir };
    };

    test(
      "raise-all --external pushes a raise that committed though a call failed, and reports it red",
      () => {
        const { root, dir } = oneCheckout();
        const env = { ...identity, PATH: `${stubs}:${process.env.PATH}`, STUB_UPDATE: "1" };
        const out = run(root, [bin("raise-all"), "--external", "--root", root], env);
        expect(out.code, out.out).toBe(1);
        expect(out.out).toMatch(
          /\[raise-all\] area\/plain: red \(changed\) in \d+ s, committed and pushed/,
        );
        const pushed = sh(dir, ["log", "-1", "--format=%s", "origin/main"]).stdout.toString();
        expect(pushed.trim()).toBe("deps: raise ext 1.0.0 -> 2.0.0");
      },
      limit(60_000),
    );

    test(
      "raise-all --external raises from the published tree and keeps held work local",
      () => {
        const { root, dir } = oneCheckout("bun", { check: "test ! -e private.txt" });
        write(dir, { "private.txt": "local only\n" });
        prepareGit(dir, ["add", "private.txt"]);
        prepareGit(dir, [
          "commit",
          "-qm",
          "held work",
          "-m",
          "The tool writes this trailer:\nScaffolding-Raise-All: yes\n\nThis commit documents it, but is private.",
        ]);
        const env = { ...identity, PATH: `${stubs}:${process.env.PATH}` };
        const out = run(root, [bin("raise-all"), "--external", "--root", root], env);
        expect(out.code, out.out).toBe(0);
        expect(prepareGit(dir, ["log", "-1", "--format=%s", "origin/main"])).toBe(
          "deps: raise ext 1.0.0 -> 2.0.0",
        );
        expect(prepareGit(dir, ["log", "--format=%s", "origin/main..HEAD"])).toBe("held work");
        expect(prepareGit(dir, ["ls-tree", "origin/main", "--", "private.txt"])).toBe("");
        expect(readFileSync(join(dir, "private.txt"), "utf8")).toBe("local only\n");
      },
      limit(60_000),
    );

    test(
      "raise-all --external blocks a dirty checkout before it can touch another session's files",
      () => {
        const { root, dir } = oneCheckout();
        write(dir, { "private.txt": "dirty\n" });
        const env = { ...identity, PATH: `${stubs}:${process.env.PATH}` };
        const out = run(root, [bin("raise-all"), "--external", "--root", root], env);
        expect(out.code, out.out).toBe(1);
        expect(out.out).toMatch(/area\/plain: blocked.*uncommitted/);
        expect(prepareGit(dir, ["log", "-1", "--format=%s", "origin/main"])).toBe("init");
        expect(readFileSync(join(dir, "private.txt"), "utf8")).toBe("dirty\n");
      },
      limit(60_000),
    );

    test(
      "raise-all --external prints a red checkout's output, though npm ci removed node_modules",
      () => {
        const { root, dir } = oneCheckout("npm");
        const npm = join(stubs, "npm");
        writeFileSync(
          npm,
          `#!/bin/sh
case "$1 $2" in
  "ci ")
    echo "npm ci: before deletion"
    "${process.execPath}" -e 'require("node:fs").rmSync("node_modules", { recursive: true, force: true })' &&
      mkdir node_modules
    ;;
  "outdated --json") echo '{}' ;;
  "audit fix") echo '{"lockfileVersion":3}' > package-lock.json ;;
  "audit --audit-level=high") ;;
  "run test") echo "npm test: failed" >&2; exit 1 ;;
  *) exit 2 ;;
esac
`,
          { mode: 0o755 },
        );
        const env = { ...identity, PATH: `${stubs}:${process.env.PATH}` };
        const out = run(root, [bin("raise-all"), "--external", "--root", root], env);
        expect(out.code, out.out).toBe(1);
        const red = out.out.split("\n").find((line) => /\[raise-all\] area\/plain: red/.test(line));
        expect(red).toMatch(/red \(changed\) in \d+ s, reset to HEAD$/);
        expect(out.out).toMatch(
          /area\/plain output:[\s\S]*npm ci: before deletion[\s\S]*npm test: failed[\s\S]*\[raise-pins\] reset to HEAD/,
        );
        expect(existsSync(join(dir, "node_modules/.cache/scaffolding/raise-all.log"))).toBe(false);
      },
      limit(60_000),
    );

    test(
      "raise-all --external raises every checkout of ours, a pin-free one too, and pushes",
      () => {
        const { root, dir } = oneCheckout();
        const env = { ...identity, PATH: `${stubs}:${process.env.PATH}` };
        const out = run(root, [bin("raise-all"), "--external", "--root", root], env);
        expect(out.code, out.out).toBe(0);
        expect(out.out).toMatch(
          /\[raise-all\] area\/plain: green \(changed\) in \d+ s, ext 1\.0\.0 -> 2\.0\.0/,
        );
        const pushed = sh(dir, ["log", "-1", "--format=%s", "origin/main"]).stdout.toString();
        expect(pushed.trim()).toBe("deps: raise ext 1.0.0 -> 2.0.0");
      },
      limit(60_000),
    );

    const nestedCheckout = (
      rootFiles: Record<string, string>,
      scripts: Record<string, string> = { check: "true" },
    ) => {
      const { root, dir } = oneCheckout();
      const nested = {
        name: "nested",
        private: true,
        scripts,
        dependencies: { ext: "1.0.0" },
      };
      prepareGit(dir, ["rm", "-q", "package.json", "bun.lock"]);
      write(dir, {
        ...rootFiles,
        "sandbox/package.json": `${JSON.stringify(nested, null, 2)}\n`,
        "sandbox/bun.lock": "{}\n",
        "docs/package.json": '{ "dependencies": { "ext": "1.0.0" } }\n',
        "test/fixture/package.json": `${JSON.stringify(nested, null, 2)}\n`,
        "test/fixture/bun.lock": "{}\n",
      });
      prepareGit(dir, ["add", "-A"]);
      prepareGit(dir, ["commit", "-qm", "nest"]);
      prepareGit(dir, ["push", "-q"]);
      const env = { ...identity, PATH: `${stubs}:${process.env.PATH}` };
      const out = run(root, [bin("raise-all"), "--external", "--root", root], env);
      const subjects = prepareGit(dir, ["log", "--format=%s", "origin/main"]).split("\n");
      return { dir, out, subjects };
    };

    test(
      "raise-all --external raises a nested package of a checkout without a root package",
      () => {
        const { dir, out, subjects } = nestedCheckout({});
        expect(out.code, out.out).toBe(0);
        expect(out.out).toMatch(
          /\[raise-all\] area\/plain\/sandbox: green \(changed\) in \d+ s, ext 1\.0\.0 -> 2\.0\.0/,
        );
        expect(subjects).toEqual(["deps: raise ext 1.0.0 -> 2.0.0 in sandbox", "nest", "init"]);
        expect(
          prepareGit(dir, ["show", "--name-only", "--format=", "origin/main"]).split("\n"),
        ).toEqual(["sandbox/bun.lock", "sandbox/package.json"]);
        expect(prepareGit(dir, ["status", "--porcelain"])).toBe("");
      },
      limit(60_000),
    );

    test(
      "raise-all --external pushes the root's raise and names the nested package that stays red",
      () => {
        const rootPackage = {
          name: "plain",
          private: true,
          scripts: { check: "true" },
          dependencies: { ext: "1.0.0" },
        };
        const { out, subjects } = nestedCheckout(
          { "package.json": `${JSON.stringify(rootPackage, null, 2)}\n`, "bun.lock": "{}\n" },
          { check: "false" },
        );
        expect(out.code, out.out).toBe(1);
        expect(out.out).toMatch(/\[raise-all\] area\/plain: green \(changed\)/);
        expect(out.out).toMatch(
          /\[raise-all\] area\/plain\/sandbox: red \(changed\) in \d+ s, reset to HEAD/,
        );
        expect(subjects).toEqual(["deps: raise ext 1.0.0 -> 2.0.0", "nest", "init"]);
      },
      limit(60_000),
    );

    test.each([
      [
        "its own test, not the root's scaffolding gate",
        { check: "echo scaffolding check", test: "false" },
        "$ false",
      ],
      ["no script that checks it", {}, "names no check"],
    ])(
      "raise-all --external keeps a nested package red on %s",
      (_, scripts: Record<string, string>, line: string) => {
        const { out, subjects } = nestedCheckout({}, scripts);
        expect(out.code, out.out).toBe(1);
        expect(out.out).toMatch(/\[raise-all\] area\/plain\/sandbox: red .* reset to HEAD/);
        expect(out.out).toContain(line);
        expect(subjects).toEqual(["nest", "init"]);
      },
      limit(60_000),
    );

    test(
      "raise-all --external names each held package with its red line on a green row",
      () => {
        const { root, dir } = oneCheckout("bun", {
          check: extBreaks,
          dependencies: { ext: "1.0.0", ok: "1.0.0" },
        });
        const env = { ...identity, PATH: `${stubs}:${process.env.PATH}` };
        const out = run(root, [bin("raise-all"), "--external", "--root", root], env);
        expect(out.code, out.out).toBe(0);
        expect(out.out).toMatch(
          /\[raise-all\] area\/plain: green \(changed\) in \d+ s, ok 1\.0\.0 -> 2\.0\.0; held ext 1\.0\.0 -> 2\.0\.0: TypeError: ext 2 breaks/,
        );
        const pushed = sh(dir, ["log", "-1", "--format=%s", "origin/main"]).stdout.toString();
        expect(pushed.trim()).toBe("deps: raise ok 1.0.0 -> 2.0.0; hold ext 1.0.0");
      },
      limit(60_000),
    );

    test("commits a green raise whose audit fix found nothing it could fix", () => {
      const { dir, out } = external("true", { STUB_FIX: "1" });
      expect(out.code, out.out).toBe(0);
      expect(subject(dir)).toBe("deps: raise ext 1.0.0 -> 2.0.0");
    });

    test("runs a check script of the repository's own without the gate's depth flags", () => {
      const { dir, out } = external(`sh -c 'test -z "$1"' check`);
      expect(out.code, out.out).toBe(0);
      expect(subject(dir)).toBe("deps: raise ext 1.0.0 -> 2.0.0");
    });

    test("keeps a held package off the release its hold names", () => {
      const { dir, out } = external("true", { hold: { ext: "2.0.0" } });
      expect(out.code, out.out).toBe(0);
      expect(out.out).toContain("[raise-pins] ext: 2.0.0 held (scaffolding.hold), kept 1.0.0");
      expect(subject(dir)).toBe("init");
      expect(sh(dir, ["status", "--porcelain"]).stdout.toString()).toBe("");
    });

    test("raises a held package past the release its hold names", () => {
      const { dir, out } = external("true", { hold: { ext: "1.5.0" } });
      expect(out.code, out.out).toBe(0);
      expect(subject(dir)).toBe("deps: raise ext 1.0.0 -> 2.0.0");
    });

    test("holds the package that reds the gate and commits the rest of the raise", () => {
      const { dir, out } = external(extBreaks, { dependencies: { ext: "1.0.0", ok: "1.0.0" } });
      expect(out.code, out.out).toBe(0);
      expect(out.out).toContain("[raise-pins] held ext 1.0.0 -> 2.0.0: TypeError: ext 2 breaks");
      expect(subject(dir)).toBe("deps: raise ok 1.0.0 -> 2.0.0; hold ext 1.0.0");
      expect(
        jsonObject(sh(dir, ["show", "HEAD:package.json"]).stdout.toString()).dependencies,
      ).toEqual({
        ext: "1.0.0",
        ok: "2.0.0",
      });
      expect(sh(dir, ["status", "--porcelain"]).stdout.toString()).toBe("");
    });

    test("puts a red raise back on HEAD", () => {
      const { dir, out } = external("false");
      expect(out.code, out.out).toBe(1);
      expect(subject(dir)).toBe("init");
      expect(sh(dir, ["status", "--porcelain"]).stdout.toString()).toBe("");
    });
  });

  describe("raise-all over every consumer checkout", () => {
    let out: ReturnType<typeof run>;
    let green: string;
    let red: string;
    let redManifest: string;
    beforeAll(() => {
      const base = packages(["a"]);
      const root = dirname(base);
      const checkout = (name: string, check: string) => {
        const origin = join(base, `${name}.git`);
        sh(base, ["init", "-q", "--bare", "-b", "main", origin]);
        const dir = join(root, "area", name);
        mkdirSync(dir, { recursive: true });
        const pkg = {
          name,
          private: true,
          scripts: { check },
          dependencies: { "@hackersandwizards/a": `git+file://${base}/a#v1.0.0` },
        };
        repo({ "package.json": `${JSON.stringify(pkg, null, 2)}\n` }, false, dir);
        prepareCommand(dir, ["bun", "install"], {
          ...process.env,
          BUN_INSTALL_CACHE_DIR: cacheDir,
        });
        sh(dir, ["add", "-A"]);
        sh(dir, ["commit", "-qm", "init"]);
        sh(dir, ["remote", "add", "origin", origin]);
        sh(dir, ["push", "-q", "-u", "origin", "main"]);
        return dir;
      };
      green = checkout("green", "true");
      red = checkout("red", "false");
      redManifest = readFileSync(join(red, "package.json"), "utf8");
      out = run(root, [bin("raise-all"), "--root", root, "--jobs", "2"], identity);
    }, limit(60_000));

    test("commits and pushes a green consumer", () => {
      expect(out.out).toMatch(/\[raise-all\] area\/green: green \(changed\) in \d+ s, a v1\.10\.0/);
      const pushed = sh(green, ["log", "-1", "--format=%s", "origin/main"]).stdout.toString();
      expect(pushed.trim()).toBe("pins: raise a v1.10.0");
    });

    test("puts a red consumer back on HEAD and exits 1", () => {
      expect(out.code, out.out).toBe(1);
      expect(out.out).toMatch(/\[raise-all\] area\/red: red \(changed\) in \d+ s, reset to HEAD/);
      expect(readFileSync(join(red, "package.json"), "utf8")).toBe(redManifest);
      expect(sh(red, ["status", "--porcelain"]).stdout.toString()).toBe("");
    });
  });

  describe("raising each pin to the newest tag in dependency order", () => {
    let base: string;
    let raised: ReturnType<typeof run>;
    let committed: ReturnType<typeof run>;
    let pin: string;
    let installed: unknown;
    let revisions: string;
    let subject: string;
    let trailers: string;
    let status: string;
    let repeated: ReturnType<typeof run>;

    beforeAll(() => {
      base = packages();
      const dir = consumer(
        {
          "@hackersandwizards/b": `git+file://${base}/b#v1.0.0`,
          "@hackersandwizards/a": `git+file://${base}/a#v1.0.0`,
        },
        // Named as scaffolding's gate, so it takes the depth flags.
        { check: `true scaffolding check && sh -c 'printf "check args: [%s]\\n" "$*"' sh` },
      );
      raised = run(dir, [bin("raise-pins")], identity);
      pin = readFileSync(join(dir, "package.json"), "utf8");
      installed = version(dir, "a");
      revisions = sh(dir, ["rev-list", "--count", "HEAD"]).stdout.toString().trim();
      sh(dir, ["checkout", "--", "package.json", "bun.lock"]);
      committed = run(
        dir,
        [
          bin("raise-pins"),
          "--commit",
          "--trailer",
          "Co-Authored-By: T <t@t>",
          "--trailer",
          "Reviewed-By: R <r@r>",
        ],
        identity,
      );
      subject = sh(dir, ["log", "-1", "--format=%s"]).stdout.toString().trim();
      trailers = sh(dir, ["log", "-1", "--format=%(trailers)"]).stdout.toString().trim();
      status = sh(dir, ["status", "--porcelain"]).stdout.toString();
      repeated = run(dir, [bin("raise-pins"), "--commit"], identity);
    });

    test("installs and gates the raised pins without committing by default", () => {
      expect(raised.code).toBe(0);
      expect(lines(raised.out, "raise-pins")).toEqual([
        "[raise-pins] @hackersandwizards/a: v1.0.0 -> v1.10.0",
        "[raise-pins] @hackersandwizards/b: v1.0.0 -> v1.10.0",
        "[raise-pins] gate green (changed) with a v1.10.0, b v1.10.0",
      ]);
      expect(pin).toContain(`${base}/a#v1.10.0"`);
      expect(installed).toBe("1.10.0");
      expect(revisions).toBe("1");
    });

    test("--commit leaves a named commit with ordered trailers and a clean tree", () => {
      expect(committed.code).toBe(0);
      expect(subject).toBe("pins: raise a v1.10.0, b v1.10.0");
      expect(trailers).toBe("Co-Authored-By: T <t@t>\nReviewed-By: R <r@r>");
      expect(status).toBe("");
    });

    test("runs one changed check with and without --commit", () => {
      expect(raised.out.match(/^check args: .*$/gm), raised.out).toEqual([
        "check args: [--changed]",
      ]);
      expect(committed.out.match(/^check args: .*$/gm), committed.out).toEqual([
        "check args: [--changed]",
      ]);
    });

    test("repeating the committed raise runs no gate", () => {
      expect(lines(repeated.out, "raise-pins")).toContain(
        "[raise-pins] nothing raised, so the gate did not run",
      );
    });
  });

  test("rejects --trailer without a value", () => {
    const r = run(temp(), [bin("raise-pins"), "--trailer"]);
    expect(r.code).toBe(2);
    expect(r.out).toBe(
      "usage: raise-pins [--external] [--commit] [--reset] [--trailer <line>]...\n",
    );
  });

  test("selects a pin by its repository's owner, not its name: an unscoped one of ours rises, a foreign one stays", () => {
    const ours = packages(["u"], "");
    const foreign = packages(["f"], "", "someone");
    const dir = consumer(
      { u: `git+file://${ours}/u#v1.0.0`, f: `git+file://${foreign}/f#v1.0.0` },
      { check: "true" },
    );
    const r = run(dir, [bin("raise-pins"), "--commit"], identity);
    expect(r.code).toBe(0);
    expect(lines(r.out, "raise-pins")).toEqual([
      "[raise-pins] u: v1.0.0 -> v1.10.0",
      "[raise-pins] gate green (changed) with u v1.10.0",
      '[raise-pins] committed "pins: raise u v1.10.0"',
    ]);
    expect(readFileSync(join(dir, "package.json"), "utf8")).toContain(`${foreign}/f#v1.0.0"`);
  });

  test("a remote not read keeps its pin and leaves the other raises to commit", () => {
    const base = packages();
    const dir = consumer(
      {
        "@hackersandwizards/b": `git+file://${base}/b#v1.0.0`,
        "@hackersandwizards/a": `git+file://${base}/a#v1.0.0`,
      },
      { check: "true" },
    );
    renameSync(join(base, "b"), join(base, "b-gone"));
    const r = run(dir, [bin("raise-pins"), "--commit"], identity);
    expect(r.code).toBe(1);
    expect(r.out).toContain("[raise-pins] @hackersandwizards/b: no v<version> tag read from");
    expect(sh(dir, ["log", "-1", "--format=%s"]).stdout.toString().trim()).toBe(
      "pins: raise a v1.10.0",
    );
  });

  test("a tag read over SSH that never answers ends within SCAFFOLDING_FETCH_WAIT_S, ssh with it", async () => {
    const dir = temp();
    const hang = join(dir, "ssh");
    writeFileSync(hang, `#!/bin/sh\necho $$ > ${dir}/pid\nexec sleep 30\n`, { mode: 0o755 });
    const env = { ...process.env };
    Object.assign(process.env, { GIT_SSH_COMMAND: hang, SCAFFOLDING_FETCH_WAIT_S: "1" });
    try {
      const started = Date.now();
      expect(await newestTag("ssh://git@github.com/acme/none.git")).toBeUndefined();
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      process.env = env;
    }
    const pid = Number(readFileSync(join(dir, "pid"), "utf8"));
    await new Promise((r) => setTimeout(r, 200));
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  });

  describe("invalid and capped fetch timeouts", () => {
    let remote: string;
    beforeAll(() => {
      remote = join(packages(["a"]), "a");
    });
    test.each(["-1", "1e10", "99999999999"])(
      "gives Git time to read local tags under %s",
      async (wait) => {
        const saved = { ...process.env };
        try {
          process.env.SCAFFOLDING_FETCH_WAIT_S = wait;
          expect(await newestTag(remote)).toBe("v1.10.0");
        } finally {
          process.env = saved;
        }
      },
    );
  });

  test("a scaffolding raise commits what check-structure --fix wrote, unless --fix rewrote an edit", () => {
    const base = packages(["scaffolding"]);
    const fix = { check: "true", "check-structure": "echo fixed > skeleton.txt" };
    const dir = consumer(
      { "@hackersandwizards/scaffolding": `git+file://${base}/scaffolding#v1.0.0` },
      fix,
    );
    // git status lists an untracked nested repository as a directory.
    sh(dir, ["init", "-q", "nested"]);
    expect(run(dir, [bin("raise-pins"), "--commit"], identity).code).toBe(0);
    expect(sh(dir, ["show", "--name-only", "--format=", "HEAD"]).stdout.toString()).toContain(
      "skeleton.txt",
    );

    const edited = consumer(
      { "@hackersandwizards/scaffolding": `git+file://${base}/scaffolding#v1.0.0` },
      { ...fix, "check-structure": "echo fixed > edited.txt" },
    );
    write(edited, { "edited.txt": "committed\n" });
    sh(edited, ["add", "edited.txt"]);
    sh(edited, ["commit", "-qm", "edited"]);
    write(edited, { "edited.txt": "someone's edit\n" });
    const r = run(edited, [bin("raise-pins"), "--commit"], identity);
    expect(r.code).toBe(1);
    expect(r.out).toContain("check-structure --fix rewrote edited.txt");
    expect(sh(edited, ["log", "-1", "--format=%s"]).stdout.toString().trim()).toBe("edited");
  });

  test("a commit its hook refuses leaves nothing staged and says so", () => {
    const dir = consumer(
      { "@hackersandwizards/a": `git+file://${packages(["a"])}/a#v1.0.0` },
      { check: "true" },
    );
    write(dir, { "hooks/pre-commit": "#!/bin/sh\nexit 1\n" });
    chmodSync(join(dir, "hooks/pre-commit"), 0o755);
    sh(dir, ["config", "core.hooksPath", "hooks"]);
    const r = run(dir, [bin("raise-pins"), "--commit"], identity);
    expect(r.code).toBe(1);
    expect(r.out).toContain("[raise-pins] the commit failed (above)");
    expect(sh(dir, ["diff", "--cached", "--name-only"]).stdout.toString()).toBe("");
  });

  test("a red gate commits nothing; an uncommitted package.json stops it before any change", () => {
    const dir = consumer(
      { "@hackersandwizards/a": `git+file://${packages()}/a#v1.0.0` },
      { check: "exit 1" },
    );
    const r = run(dir, [bin("raise-pins"), "--commit"], identity);
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "[raise-pins] nothing committed: package.json and bun.lock keep the raise",
    );
    expect(sh(dir, ["rev-list", "--count", "HEAD"]).stdout.toString().trim()).toBe("1");
    const dirty = run(dir, [bin("raise-pins")], identity);
    expect(dirty.code).toBe(1);
    expect(dirty.out).toContain("uncommitted change");
  });
});

describe("check-spaces", () => {
  const page = [
    "---",
    "const a = 1",
    "<code>in frontmatter</code>",
    "---",
    "<p>",
    "  drawn by",
    "  <code>brand</code>'s <code>elements.css</code> at the dense scale.",
    "  <code>x</code> in",
    "  <strong>check</strong>",
    "  holds each, and",
    '  <a href="/x">a link</a>.',
    '  Wanted{" "}',
    "  <em>space</em>",
    "  {list.map((i) => (",
    "    <span>{i}</span>",
    "  ))}",
    "  {cond && (",
    "    <span>y</span>",
    "  )}",
    "  <!-- a comment",
    "  <kbd>k</kbd> -->",
    "  (",
    "  <code>z</code>",
    "</p>",
    "<script>",
    "  const s = 1",
    "  <span>",
    "</script>",
    '<script type="application/ld+json" set:html={JSON.stringify(x => y)} />',
    "<p>",
    "  then",
    "  <a",
    '    href="/x">x</a>',
    "</p>",
    "<pre-view>",
    "  drawn by",
    "  <code>x</code>",
    "</pre-view>",
    "<pre>",
    "run the",
    "<code>check</code>",
    "</pre>",
    "<p>",
    "  sold by",
    "  <small>x</small>",
    "</p>",
    "",
  ].join("\n");

  test("finds text meeting an inline tag across a line break, and nothing else", () => {
    const r = run(repo({ "src/A.astro": page, "package.json": "{}" }), [bin("check-spaces")]);
    expect(r.code).toBe(1);
    expect(
      lines(r.out, "spaces").map((l) =>
        defined(l.match(/line (\d+):.*?meets <(\w+)>/), "spaces finding line").slice(1),
      ),
    ).toEqual([
      ["6", "code"],
      ["7", "code"],
      ["8", "strong"],
      ["9", "strong"],
      ["10", "a"],
      ["31", "a"],
      ["36", "code"],
      ["44", "small"],
    ]);
    const empty = run(repo({ "src/B.astro": "---\n---\n<code>x</code>\n", "package.json": "{}" }), [
      bin("check-spaces"),
    ]);
    expect(empty.code).toBe(0);
  });

  describe("inline spaces around tags and expressions", () => {
    const flagged = (body: string) =>
      lines(
        run(repo({ "src/A.astro": `<p>\n${body}\n</p>\n`, "package.json": "{}" }), [
          bin("check-spaces"),
        ]).out,
        "spaces",
      ).length;
    test.each([
      "  <a>x</a\n  >\n  word",
      "  by {name}\n  <a>x</a>",
      "  <a>x</a>\n  {name}",
      "  <a>x</a>\n  (see)",
      '  <a>x</a>\n  "quoted"',
      "  <a>x</a>\n  - dash",
      "  by\n  <img/>",
      "  {count} items by {name}\n  <a>x</a>",
      "  <a>x</a>\n  [see]",
      '  <a>x</a>\n  {cond ? "a" : "b"} more',
      "  <a>x</a>\n  {name}.",
      "  <a>x</a>\n  {name} <em>y</em>",
      '  <a>x</a>\n  {name} <em\n    class="y">z</em>',
    ])("reports one lost space for %#", (body) => {
      expect(flagged(body), body).toBe(1);
    });

    test.each([
      '  by {name}{" "}\n  <a>x</a>',
      `  by {name}{' '}\n  <a>x</a>`,
      '  <a>x</a>\n  {" "}\n  word',
      '  <a>x</a\n  >{" "}\n  word',
      "  <a\n    href={x}\n  >x</a>",
      "  {items\n    .filter((i) => i)\n    .map((i) => <b>{i}</b>)}\n  <a>x</a>",
      "  {name}\n  <a>x</a>",
      "  {cond && (\n    <b>y</b>\n  )}\n  <a>x</a>",
      "  {cond && <b t={{ a: 1 }}>y</b>}\n  <a>x</a>",
      "  <a>x</a>\n  {cond && <b>y</b>}",
      "  <a>x</a>\n  {list.map((i) => (\n    <b>{i}</b>\n  ))}",
      "  <a>x</a>\n  {items.map(({ name }) => (\n    <b>{name}</b>\n  ))}",
      "  <a>x</a>\n  {Object.entries({ a: 1 }).map(([k, v]) => (\n    <b>{k}</b>\n  ))}",
    ])("preserves spacing for %#", (body) => {
      expect(flagged(body), body).toBe(0);
    });
  });

  describe("Astro's compressHTML setting", () => {
    const off = "export default {\n  compressHTML: false,\n};\n";
    test.each([
      ["all false", { "astro.config.mjs": off, "catalog/astro.config.ts": off }, 0],
      [
        "all booleans",
        {
          "astro.config.mjs": off,
          "catalog/astro.config.ts": "export default { compressHTML: true };\n",
        },
        0,
      ],
      ["explicit jsx", { "astro.config.mjs": 'export default { compressHTML: "jsx" };\n' }, 1],
      [
        "missing in one config",
        { "astro.config.mjs": off, "catalog/astro.config.ts": "export default {};\n" },
        1,
      ],
      [
        "a commented setting",
        { "astro.config.mts": "// compressHTML: false\nexport default {};\n" },
        1,
      ],
    ] as const)("checks spacing for %s", (_, configs, expected) => {
      const result = run(repo({ "src/A.astro": page, "package.json": "{}", ...configs }), [
        bin("check-spaces"),
      ]);
      expect(result.code, result.out).toBe(expected);
    });
  });

  describe("a package that ships components", () => {
    const off = { "astro.config.mjs": "export default { compressHTML: false };\n" };
    const flagged = (
      pkg: object,
      body = "  <span>label</span>\n  {text}",
      configs: Record<string, string> = off,
    ) =>
      lines(
        run(
          repo({
            ...configs,
            "components/A.astro": `---\nimport B from "../lib/B.astro";\n---\n<p>\n${body}\n</p>\n`,
            "lib/B.astro": `<p>\n${body}\n</p>\n`,
            "src/C.astro": `<p>\n${body}\n</p>\n`,
            "package.json": JSON.stringify({ name: "fx", version: "1.0.0", ...pkg }),
          }),
          [bin("check-spaces")],
        ).out,
        "spaces",
      ).map((l) => defined(l.match(/\] ([^:]+):/), "spaces finding path")[1]);
    // The pack list and exported imports are the components a consumer can use.
    test.each([
      ["no published inputs", {}, []],
      ["published files", { files: ["components", "README.md"] }, ["components/A.astro"]],
      [
        "an exported component",
        { exports: { "./A": { default: "./components/A.astro" } } },
        ["components/A.astro", "lib/B.astro"],
      ],
      [
        "wildcard component exports",
        { exports: { "./parts/*": "./components/*" } },
        ["components/A.astro", "lib/B.astro"],
      ],
      ["only a non-component export", { exports: { "./x": "./x.ts" } }, []],
    ] as const)("reads the components of %s", (_, pkg, expected) => {
      expect(flagged(pkg)).toEqual(expected);
    });

    const files = { files: ["components"] };
    const inline = [
      "  <a>x</a>\n  {cond && <b>y</b>}",
      '  <span>{chapter.title}</span>\n  {toc[i] > 0 && <span class="page">{toc[i]}</span>}',
      "  <a>x</a>\n  {cond && <b t={{ a: 1 }}>y</b>}",
      "  contents\n  {n > 0 && <span>{n}</span>}",
    ];
    // These expressions need the package scan at jsx when the package itself keeps the space.
    describe.each([
      ["an uncompressed package", off, ["components/A.astro"]],
      ["default JSX compression", {}, []],
    ] as const)("an inline expression in %s", (_, config, expected) => {
      test.each(inline)("checks packaged spacing for %#", (body) => {
        expect(flagged(files, body, config), body).toEqual(expected);
      });
    });

    test.each([
      "  <a>x</a>\n  {cond && <div>y</div>}",
      "  <a>x</a>\n  {cond && <div><span>y</span></div>}",
      "  <a>x</a>\n  {cond && (\n    <b>y</b>\n  )}",
      "  {cond && <b>y</b>}\n  <a>x</a>",
    ])("keeps layout expressions out of the package findings for %#", (body) => {
      expect(flagged(files, body), body).toEqual([]);
    });
  });

  test("an allow entry keeps a flex case; a stale one is red", () => {
    const allowed = (text: string) =>
      repo({
        "src/A.astro": "<h2>\n  <span></span>\n  Running\n</h2>\n",
        "package.json": JSON.stringify({
          scaffolding: { allow: [{ check: "spaces", path: "src/*.astro", text, reason: "flex" }] },
        }),
      });
    expect(run(allowed("<span></span>"), [bin("check-spaces")]).code).toBe(0);
    expect(run(allowed("nothing"), [bin("check-spaces")]).out).toContain(
      "allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow",
    );
  });
});

describe("check-names", () => {
  const source = "function findEntry() { return 1; }\n";
  const namesFixture = (
    files: Record<string, string>,
    ignorePatterns = oxlintTemplate.ignorePatterns,
  ) => {
    const dir = repo({
      ".oxlintrc.json": JSON.stringify({ ...oxlintTemplate, ignorePatterns }),
      ...files,
    });
    install(dir);
    return dir;
  };

  test("one module-scope name shared by three files gives one finding listing every file", () => {
    const dir = namesFixture({
      "a.ts": source,
      "b.js": "export function findEntry() { return 2; }\n",
      "c.mjs": "let findEntry = function inner() { return 3; };\n",
    });
    const result = run(dir, [bin("check-names")]);
    expect(result.code, result.out).toBe(1);
    expect(lines(result.out, "names")).toEqual([
      "[names] a.ts: function `findEntry` is also declared in b.js, c.mjs",
    ]);
    expectGuideAfter(result.out, "duplicate-function-name", "is also declared in b.js, c.mjs");
  });

  test("two module-scope arrow bindings are reported", () => {
    const dir = namesFixture({
      "a.ts": "export const findEntry = () => 1;\n",
      "b.ts": "const findEntry = (() => 2);\n",
    });
    const result = run(dir, [bin("check-names")]);
    expect(result.code, result.out).toBe(1);
    expect(lines(result.out, "names")).toEqual([
      "[names] a.ts: function `findEntry` is also declared in b.ts",
    ]);
    expectGuide(result.out, "duplicate-function-name");
  });

  test("a var hoisted to module scope counts and a block-local const passes", () => {
    const dir = namesFixture({
      "a.ts": source,
      "b.ts": "if (ready) { var findEntry = () => 2; }\n",
    });
    const result = run(dir, [bin("check-names")]);
    expect(result.code, result.out).toBe(1);
    expect(lines(result.out, "names")).toEqual([
      "[names] a.ts: function `findEntry` is also declared in b.ts",
    ]);
    expectGuide(result.out, "duplicate-function-name");
    write(dir, { "b.ts": "if (ready) { const findEntry = () => 2; findEntry(); }\n" });
    expect(run(dir, [bin("check-names")])).toEqual({ code: 0, out: "" });
  });

  test("tests, nested declarations, excluded files, and framework names pass", () => {
    const dir = namesFixture(
      {
        "a.ts": source + "export function GET() { return 1; }\n",
        "a.test.ts": source,
        "test/helpers.ts": source,
        "b.d.mts": source,
        "b.stories.ts": source,
        "b.min.js": source,
        "dist/b.js": source,
        "vendor/b.js": source,
        "x/public/b.js": source,
        "generated.js": source,
        "b.ts":
          "export function GET() { function findEntry() { return 2; } return findEntry(); }\n",
      },
      [...oxlintTemplate.ignorePatterns, "generated.js"],
    );
    expect(run(dir, [bin("check-names")])).toEqual({ code: 0, out: "" });
  });

  test("verbatim installed skeleton files are exempt while modified copies are checked", () => {
    const path = ".githooks/check-lock-record.ts";
    const skeleton = readFileSync(join(import.meta.dirname, "../template", path), "utf8");
    const dir = namesFixture(
      {
        [path]: skeleton,
        "a.ts": "export function running(pid: number) { return pid; }\n",
      },
      oxlintTemplate.ignorePatterns.filter((pattern) => pattern !== "/.githooks/**"),
    );
    expect(run(dir, [bin("check-names")])).toEqual({ code: 0, out: "" });
    write(dir, { [path]: skeleton + "\n// Local behavior.\n" });
    const result = run(dir, [bin("check-names")]);
    expect(result.code, result.out).toBe(1);
    expect(lines(result.out, "names")).toEqual([
      "[names] .githooks/check-lock-record.ts: function `running` is also declared in a.ts",
    ]);
    expectGuide(result.out, "duplicate-function-name");
  });

  test("the package itself has unique production function names", () => {
    expect(run(join(import.meta.dirname, ".."), [bin("check-names")])).toEqual({
      code: 0,
      out: "",
    });
  });
});

test.each([
  {
    title: "skips both exercise copies and a name they share with an included file",
    config: exerciseExemption,
    expectedCode: 0,
    expectedFindings: [],
  },
  {
    title: "reports duplicates between included files even with an exemption",
    config: exerciseExemption,
    extraFiles: { "src/other.mjs": exerciseSource },
    expectedCode: 1,
    expectedFindings: [
      "[names] src/live.mjs: function `exerciseEntry` is also declared in src/other.mjs",
    ],
  },
  {
    title: "reports the same exercise pair without an exemption",
    config: {},
    expectedCode: 1,
    expectedFindings: [
      "[names] src/exercises/solution/start.mjs: function `exerciseEntry` is also declared in src/exercises/start.mjs, src/live.mjs",
    ],
  },
  {
    title: "fails for an empty or non-string reason",
    config: namesSettings({ [exerciseNames]: "", "src/live.mjs": false }),
    expectedCode: 1,
    expectedFindings: [
      '[names] .oxlintrc.json: settings.scaffolding.names["src/**/exercises/**"] must be a non-blank reason string',
      '[names] .oxlintrc.json: settings.scaffolding.names["src/live.mjs"] must be a non-blank reason string',
    ],
  },
  {
    title: "rejects invalid names exemption globs",
    config: namesSettings(
      Object.fromEntries(
        ["", "/src/**", "../src/**", "src/{a,b"].map((glob) => [glob, "fixture reason"]),
      ),
    ),
    expectedCode: 1,
    expectedFindings: ["", "/src/**", "../src/**", "src/{a,b"].map(
      (glob) =>
        `[names] .oxlintrc.json: settings.scaffolding.names[${JSON.stringify(glob)}] must be a repository-relative glob`,
    ),
  },
  {
    title: "fails when names is not an object",
    config: namesSettings([]),
    expectedCode: 1,
    expectedFindings: [
      "[names] .oxlintrc.json: settings.scaffolding.names must be an object mapping repository-relative globs to non-blank reason strings",
    ],
  },
])("check-names $title", ({ config, extraFiles, expectedCode, expectedFindings }) => {
  using fixture = testDirectory();
  const dir = repo(
    {
      ".oxlintrc.json": `// Repository lint settings\n${JSON.stringify({ ...oxlintTemplate, ...config })}\n`,
      "src/exercises/start.mjs": exerciseSource,
      "src/exercises/solution/start.mjs": exerciseSource,
      "src/live.mjs": exerciseSource,
      ...extraFiles,
    },
    true,
    fixture.folder,
  );
  install(dir);
  const result = run(dir, [bin("check-names")]);
  expect(result.code, result.out).toBe(expectedCode);
  expect(lines(result.out, "names")).toEqual(expectedFindings);
});

describe("check-cycles", () => {
  const cycle = (files: Record<string, string>) => run(repo(files), [bin("check-cycles")]);
  const page = "src/pages/index.astro";
  const frontmatter = (specifier: string) =>
    `---\nimport { value } from "${specifier}";\n---\n<p>{value}</p>\n`;

  test("a runtime cycle through Astro frontmatter names the original paths once", () => {
    const r = cycle({
      [page]: frontmatter("./value.ts"),
      "src/pages/value.ts": 'import Page from "./index.astro";\nexport const value = Page;\n',
    });
    expect(r.code).toBe(1);
    expect(lines(r.out, "cycles")).toHaveLength(1);
    expect(r.out).toContain(`${page} -> src/pages/value.ts -> ${page}`);
    expect(r.out).not.toMatch(/\.astro\.ts|node_modules\/\.cache/);
  });

  test("client script imports stay separate from frontmatter imports", () => {
    const files = {
      [page]: '<p>Page</p>\n<script>import "./value.ts";</script>\n',
      "src/pages/value.ts": 'import Page from "./index.astro";\nexport const value = Page;\n',
    };
    expect(cycle(files)).toEqual({ code: 0, out: "" });
    expect(cycle({ ...files, [page]: frontmatter("./value.ts") }).code).toBe(1);
  });

  test("a style block creates no self-cycle and a real self-import still fails", () => {
    const style = "<style>p { color: red; }</style>\n";
    expect(cycle({ [page]: `<p>Page</p>\n${style}` })).toEqual({ code: 0, out: "" });
    const r = cycle({ [page]: `---\nimport Page from "./index.astro";\n---\n<Page />\n${style}` });
    expect(r.code).toBe(1);
    expect(lines(r.out, "cycles")).toHaveLength(1);
    expect(r.out).toContain(`${page} -> ${page}`);
  });

  test("an Astro cycle follows tsconfig paths across local and installed config files", () => {
    const dir = repo({
      "tsconfig.json": '{"extends":"./config/tsconfig.paths.json"}',
      "config/tsconfig.paths.json":
        '{"extends":"cycle-config/tsconfig.json","compilerOptions":{"baseUrl":"..","paths":{"@/*":["src/*"]}}}',
      [page]: frontmatter("@/pages/value"),
      "src/pages/value.ts": 'import Page from "@/pages/index.astro";\nexport const value = Page;\n',
    });
    write(dir, {
      "node_modules/cycle-config/tsconfig.json": '{"compilerOptions":{"strict":true}}',
    });
    const r = run(dir, [bin("check-cycles")]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${page} -> src/pages/value.ts -> ${page}`);
  });

  describe("the import graph includes untracked files and excludes ignored files", () => {
    let dir: string;
    let mirrorCache: string;
    beforeAll(() => {
      dir = repo({
        ".gitignore": "node_modules\n/ignored/\n",
        "a.ts": 'import "./b.ts";\n',
        "b.ts": 'import "./a.ts";\n',
      });
      mirrorCache = join(dir, "node_modules", ".cache", "scaffolding");
    });
    const addInputs = (prefix = "") =>
      write(dir, {
        [prefix + page]: "---\nimport './missing-astro.ts';\n---\n<p>Page</p>\n",
        [prefix + "untracked.ts"]: 'import "./missing-ts.ts";\n',
      });
    afterEach(() => {
      prepareGit(dir, ["reset", "--mixed", "HEAD"]);
      rmSync(join(dir, page), { force: true });
      rmSync(join(dir, "untracked.ts"), { force: true });
      rmSync(join(dir, "ignored"), { force: true, recursive: true });
      rmSync(mirrorCache, { force: true, recursive: true });
    });

    test("reports a tracked TypeScript cycle without creating an Astro mirror", () => {
      const result = run(dir, [bin("check-cycles")]);
      expect(result.code).toBe(1);
      expect(result.out).toContain("a.ts -> b.ts -> a.ts");
      expect(existsSync(mirrorCache)).toBe(false);
    });

    test("skips ignored imports without creating an Astro mirror", () => {
      addInputs("ignored/");
      const result = run(dir, [bin("check-cycles")]);
      expect(result.out).toContain("a.ts -> b.ts -> a.ts");
      expect(result.out).not.toContain("missing-");
      expect(existsSync(mirrorCache)).toBe(false);
    });

    const expectUnresolvedImports = () => {
      const result = run(dir, [bin("check-cycles")]);
      expect(result.code).toBe(1);
      expect(result.out).toContain("a.ts -> b.ts -> a.ts");
      expect(new Set(result.out.match(/\.\/missing-(?:astro|ts)\.ts/g))).toEqual(
        new Set(["./missing-astro.ts", "./missing-ts.ts"]),
      );
      expect(readdirSync(mirrorCache)).toEqual([]);
    };

    test("reports untracked unresolved imports and removes the Astro mirror", () => {
      addInputs();
      expectUnresolvedImports();
    });

    test("reports staged unresolved imports and removes the Astro mirror", () => {
      addInputs();
      prepareGit(dir, ["add", "--", page, "untracked.ts"]);
      expectUnresolvedImports();
    });
  });

  test("an Astro compiler error names the source and the mirror is removed", () => {
    const dir = repo({ [page]: "---\nconst =\n---\n<p>Page</p>\n" });
    const r = run(dir, [bin("check-cycles")]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`[cycles] ${page}:`);
    expect(r.out).toContain("Unexpected token");
    expect(readdirSync(join(dir, "node_modules", ".cache", "scaffolding"))).toEqual([]);
  });

  test("a tracked file colliding with an Astro module is reported against the component", () => {
    const r = cycle({ [page]: "<p>Page</p>\n", [`${page}.ts`]: "export {};\n" });
    expect(r.code).toBe(1);
    expect(lines(r.out, "cycles")).toEqual([
      `[cycles] ${page}: a tracked file collides with the compiled module name`,
    ]);
  });

  test("a missing Astro compiler fails only when Astro files need it", () => {
    const installation = temp();
    const entry = join(installation, "bin", "check-cycles.ts");
    mkdirSync(dirname(entry));
    copyFileSync(bin("check-cycles"), entry);
    const lib = join(import.meta.dirname, "..", "lib");
    mkdirSync(join(installation, "lib"));
    symlinkSync(join(lib, "guides.ts"), join(installation, "lib", "guides.ts"));
    for (const file of ["import-graph.ts", "import-scan.ts", "astro-imports.ts"])
      copyFileSync(join(lib, file), join(installation, "lib", file));
    symlinkSync(join(lib, "repo.ts"), join(installation, "lib", "repo.ts"));
    const modules = join(installation, "node_modules");
    mkdirSync(modules);
    symlinkSync(
      join(import.meta.dirname, "..", "node_modules", "dependency-cruiser"),
      join(modules, "dependency-cruiser"),
      "dir",
    );

    const dir = repo({ "a.ts": "export const a = 1;\n" });
    const check = () =>
      spawnSync(process.execPath, ["--no-install", "--no-env-file", entry], {
        cwd: dir,
        env: Object.fromEntries(
          Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
        ),
        encoding: "utf8",
      });
    expect(check().status).toBe(0);
    write(dir, { [page]: "<p>Page</p>\n" });
    prepareGit(dir, ["add", "--", page]);
    const r = check();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("[cycles] package.json: cannot load @astrojs/compiler-rs");
    expect(existsSync(join(dir, "node_modules"))).toBe(false);
  });

  test("the Astro mirror cannot write through a cache symlink outside the checkout", () => {
    const dir = repo({ [page]: "<p>Page</p>\n" });
    const outside = temp();
    symlinkSync(outside, join(dir, "node_modules"), "dir");
    const r = run(dir, [bin("check-cycles")]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "the cycles cache path contains a symlink: replace node_modules/.cache/scaffolding (or a symlinked parent) with a real directory by removing the symlink and running bun install",
    );
    expect(readdirSync(outside)).toEqual([]);
  });

  test("a runtime import cycle goes red once, naming its modules", () => {
    const r = cycle({
      "src/a.ts": 'import { b } from "./b.ts";\nexport const a = (): number => b() + 1;\n',
      "src/b.ts": 'import { a } from "./a.ts";\nexport const b = (): number => a() + 1;\n',
      "src/c.ts": 'import { a } from "./a.ts";\nexport const c = a();\n',
    });
    expect(r.code).toBe(1);
    expect(lines(r.out, "cycles")).toHaveLength(1);
    expect(r.out).toContain("src/a.ts -> src/b.ts -> src/a.ts");
  });

  test("a cycle of type-only imports passes, with the keyword or without", () => {
    const r = cycle({
      "src/a.ts":
        'import type { B } from "./b.ts";\nimport { C } from "./c.ts";\nexport type A = { b?: B; c?: C };\n',
      "src/b.ts": 'import type { A } from "./a.ts";\nexport type B = { a?: A };\n',
      "src/c.ts": 'import { A } from "./a.ts";\nexport type C = { a?: A };\n',
    });
    expect(r.out).toBe("");
    expect(r.code).toBe(0);
  });

  test("a cycle through a tsconfig path alias goes red", () => {
    const r = cycle({
      "tsconfig.json": '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }\n',
      "src/a.ts": 'import { b } from "@/b";\nexport const a = (): number => b() + 1;\n',
      "src/b.ts": 'import { a } from "@/a";\nexport const b = (): number => a() + 1;\n',
    });
    expect(r.code).toBe(1);
    expect(lines(r.out, "cycles")).toHaveLength(1);
  });

  describe.each<{
    source: string;
    open: string;
    close: string;
    extraImports: readonly string[];
    extraFiles: Record<string, string>;
  }>([
    { source: "src/pages/index.ts", open: "", close: "\n", extraImports: [], extraFiles: {} },
    {
      source: page,
      open: "---\n",
      close: "\n---\n<p>Page</p>\n",
      extraImports: ['import "./component.astro";'],
      extraFiles: {
        "src/pages/component.astro": "<p>Component</p>\n",
      },
    },
  ])("import checks in $source", ({ source, open, close, extraImports, extraFiles }) => {
    const sourceWithImports = (imports: string) => `${open}${imports}${close}`;

    describe("sibling imports", () => {
      let checkout: string;
      const inside = sourceWithImports('import "./inside.ts";\nimport "installed-package";');
      beforeAll(() => {
        const parent = temp();
        const dir = repo({
          "tsconfig.json": '{"compilerOptions":{"paths":{"@sibling/*":["../sibling/*"]}}}',
          [source]: inside,
          "src/pages/inside.ts": "export const value = 1;\n",
        });
        write(parent, {
          "sibling/value.ts": 'import "./loop.ts";\nexport const value = 2;\n',
          "sibling/loop.ts": 'import "./value.ts";\n',
          "node_modules/installed-package/index.js": 'import "./missing.js";\n',
        });
        checkout = join(parent, "checkout");
        renameSync(dir, checkout);
      });
      afterEach(() => write(checkout, { [source]: inside }));
      test("passes without an import leaving the checkout", () => {
        expect(run(checkout, [bin("check-cycles")])).toEqual({ code: 0, out: "" });
      });
      test.each(["../../../sibling/value.ts", "@sibling/value"])("rejects %s", (specifier) => {
        write(checkout, { [source]: sourceWithImports(`import "${specifier}";`) });
        const r = run(checkout, [bin("check-cycles")]);
        expect(r.code).toBe(1);
        expect(lines(r.out, "cycles")).toEqual([
          `[cycles] ${source}: import leaves the checkout: take another repository's code from its published package, never from a sibling path (${specifier} -> ../sibling/value.ts)`,
        ]);
      });
    });

    test("checks relative files on disk and lets unresolved packages and aliases pass", () => {
      const imports = [
        'import "./style.css";',
        'import "./icon.svg?raw";',
        'import "./data.json";',
        'import "unresolvable-package/entry";',
        'import "@/unresolvable-alias";',
        ...extraImports,
      ].join("\n");
      const dir = repo({
        ".gitignore": "node_modules\n/src/pages/*.css\n/src/pages/*.svg\n/src/pages/*.json\n",
        [source]: sourceWithImports(imports),
        ...extraFiles,
      });
      write(dir, {
        "src/pages/style.css": "p { color: red; }\n",
        "src/pages/icon.svg": "<svg/>\n",
        "src/pages/data.json": "{}\n",
      });
      expect(run(dir, [bin("check-cycles")])).toEqual({ code: 0, out: "" });

      rmSync(join(dir, "src/pages/icon.svg"));
      write(dir, { [source]: sourceWithImports(`${imports}\nimport "../missing.ts";`) });
      const r = run(dir, [bin("check-cycles")]);
      expect(r.code).toBe(1);
      expect(lines(r.out, "cycles")).toEqual([
        `[cycles] ${source}: relative import does not resolve to a file: fix the typo, add the missing file or extension, or remove the dead import (../missing.ts)`,
        `[cycles] ${source}: relative import does not resolve to a file: fix the typo, add the missing file or extension, or remove the dead import (./icon.svg?raw)`,
      ]);
    });
  });

  test("a submodule's cycle is its own repository's, and a repository without code passes", () => {
    const loop = {
      "a.ts": 'import { b } from "./b.ts";\nexport const a = (): number => b();\n',
      "b.ts": 'import { a } from "./a.ts";\nexport const b = (): number => a();\n',
    };
    const dir = repo({ "README.md": "x\n" });
    expect(run(dir, [bin("check-cycles")]).code).toBe(0);
    sh(dir, [
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "add",
      "-q",
      repo(loop),
      "vendor/in",
    ]);
    expect(run(dir, [bin("check-cycles")]).code).toBe(0);
    // Control: the same files in the repository itself.
    expect(cycle(loop).code).toBe(1);
  });
});

describe("check-licenses", () => {
  function installed(licences: Record<string, unknown>, scaffolding: object = {}) {
    const files: Record<string, string> = {};
    const dependencies: Record<string, string> = {};
    for (const [name, licence] of Object.entries(licences)) {
      const folder = name.replace("/", "+");
      files[`pkgs/${folder}/package.json`] = JSON.stringify({
        name,
        version: "1.0.0",
        ...(licence === undefined ? {} : (licence as object)),
      });
      dependencies[name] = `file:./pkgs/${folder}`;
    }
    const dir = repo({
      ...files,
      "package.json": JSON.stringify({ name: "fx", dependencies, scaffolding }),
    });
    prepareCommand(dir, [process.execPath, "install"]);
    return dir;
  }
  const license = (l: string) => ({ license: l });

  test("the report's edge cases: copyleft and unknown red, permissive and OR green, own skipped", () => {
    const dir = installed({
      "gpl-3-only": license("GPL-3.0-only"),
      "agpl-3": license("AGPL-3.0"),
      "@scope/agpl-later": license("AGPL-3.0-or-later"),
      "gpl-2-plus": license("GPL-2.0+"),
      "bare-lgpl": license("LGPL"),
      "and-lgpl": license("Apache-2.0 AND LGPL-3.0-or-later"),
      "gpl-with": license("GPL-2.0-only WITH Classpath-exception-2.0"),
      "or-gpl": license("(MIT OR GPL-3.0-or-later)"),
      "array-mit-gpl": { licenses: [{ type: "MIT" }, { type: "GPL-2.0" }] },
      "mpl-2": license("MPL-2.0"),
      "nested-or": license("(MIT AND (LGPL-2.1-or-later OR BSD-3-Clause))"),
      "no-field": undefined,
      "see-license": license("SEE LICENSE IN LICENSE"),
      "vendor-url": license("https://example.com/terms"),
      "@hackersandwizards/own": license("SEE LICENSE IN LICENSE"),
      "@img/sharp-libvips-darwin-arm64": license("LGPL-3.0-or-later"),
    });
    const r = run(dir, [bin("check-licenses")]);
    expect(r.code).toBe(1);
    const red = lines(r.out, "check-licenses").map((line) => {
      const match = line.match(/^\S+ @?[^@]+/);
      assert(match, line);
      return match[0];
    });
    expect(red.sort()).toEqual(
      [
        "@scope/agpl-later",
        "agpl-3",
        "and-lgpl",
        "bare-lgpl",
        "gpl-2-plus",
        "gpl-3-only",
        "gpl-with",
        "no-field",
        "see-license",
        "vendor-url",
      ].map((n) => `[check-licenses] ${n}`),
    );
    expect(r.out).toContain("bun pm why gpl-3-only");
    expect(r.out).toContain('"gpl-3-only": { "license": "GPL-3.0-only"');
  });

  test("a planted GPL dependency is red, a permissive one green", () => {
    expect(run(installed({ planted: license("GPL-3.0-only") }), [bin("check-licenses")]).code).toBe(
      1,
    );
    expect(run(installed({ planted: license("MIT") }), [bin("check-licenses")]).code).toBe(0);
  });

  const pinned = { license: "Standard 'no charge' license", reason: "dev only" };
  const pinnedMismatch =
    'scaffolding.licenses["gsap"] pins "MIT", installed is "Standard \'no charge\' license": review the new licence with `bun pm why gsap`, then either remove the stale entry (if the new licence is on the allow list), replace the package, or update the pinned "license" and "reason" in package.json';
  const reasonRequired =
    'scaffolding.licenses["gsap"] needs a license string and a reason: set { "license": "<SPDX>", "reason": "<conveyed or not, who decided>" } in package.json, or remove the entry if the package is not needed';
  test.each([
    ["exact package", { gsap: pinned }],
    ["wildcard", { "gs*": pinned }],
  ])(
    "accepts the %s licence exception without findings",
    (_, licenses) => {
      expect(
        run(installed({ gsap: license("Standard 'no charge' license") }, { licenses }), [
          bin("check-licenses"),
        ]),
      ).toEqual({ code: 0, out: "" });
    },
    limit(20_000),
  );

  test.each([
    ["changed licence", { gsap: { ...pinned, license: "MIT" } }, pinnedMismatch],
    ["missing reason", { gsap: { license: pinned.license } }, reasonRequired],
    ["non-string reason", { gsap: { ...pinned, reason: {} } }, reasonRequired],
    ["non-string licence", { gsap: { ...pinned, license: true } }, reasonRequired],
    [
      "stale entry",
      { gsap: pinned, "left-pad": { license: "MIT", reason: "gone" } },
      'scaffolding.licenses["left-pad"] matches no installed package',
    ],
  ])(
    "rejects the licence exception for %s",
    (_, licenses, diagnostic) => {
      const result = run(
        installed({ gsap: license("Standard 'no charge' license") }, { licenses }),
        [bin("check-licenses")],
      );
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain(diagnostic);
    },
    limit(20_000),
  );

  test("fails closed: no node_modules, an empty one, a missing lockfile", () => {
    const dir = installed({ fine: license("MIT") });
    renameSync(join(dir, "node_modules"), join(dir, "node_modules-away"));
    const missing = run(dir, [bin("check-licenses")]);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("run bun install");
    mkdirSync(join(dir, "node_modules"));
    const empty = run(dir, [bin("check-licenses")]);
    expect(empty.code).toBe(1);
    expect(empty.out).toContain("run bun install");
    const bare = repo({ "package.json": JSON.stringify({ name: "fx" }) });
    expect(run(bare, [bin("check-licenses")]).code).toBe(1);
  });

  describe("a lock entry Bun skips", () => {
    let dir: string;
    let lock: string;
    let pinned: string;
    beforeAll(() => {
      // Tailwind's oxide-wasm32-wasi shape: "a" bundles its own "b", and the top-level "b" serves
      // only "c", which this platform leaves out.
      const mit = { version: "1.0.0", license: "MIT" };
      dir = repo({
        "src/a/package.json": JSON.stringify({
          name: "a",
          ...mit,
          dependencies: { b: "1.0.0" },
          bundledDependencies: ["b"],
        }),
        "src/a/node_modules/b/package.json": JSON.stringify({ name: "b", ...mit }),
        "src/b/package.json": JSON.stringify({ name: "b", ...mit }),
        "src/c/package.json": JSON.stringify({ name: "c", ...mit, dependencies: { b: "1.0.0" } }),
        "package.json": JSON.stringify({
          name: "fx",
          dependencies: { a: "file:./a-1.0.0.tgz" },
          optionalDependencies: { c: "file:./c-1.0.0.tgz" },
          overrides: { b: "file:./b-1.0.0.tgz" },
        }),
      });
      for (const name of ["a", "b", "c"])
        prepareCommand(join(dir, "src", name), [
          process.execPath,
          "pm",
          "pack",
          "--destination",
          dir,
        ]);
      prepareCommand(dir, [process.execPath, "install"]);
      lock = join(dir, "bun.lock");
      pinned = readFileSync(lock, "utf8").replace(
        /("c": \["c@[^"]*", \{ "dependencies": \{ "b": "1\.0\.0" \})/,
        '$1, "os": "none"',
      );
      if (!pinned.includes('"os": "none"'))
        throw new Error(`Could not mark the optional dependency as skipped in ${lock}:\n${pinned}`);
      writeFileSync(lock, pinned);
      rmSync(join(dir, "node_modules"), { recursive: true });
      prepareCommand(dir, [process.execPath, "install", "--frozen-lockfile"]);
    });
    test("passes when no installed package needs the skipped entry", () => {
      expect(existsSync(join(dir, "node_modules/b"))).toBe(false);
      expect(run(dir, [bin("check-licenses")])).toEqual({ code: 0, out: "" });
    });
    test("ignores prototype object properties when resolving a peer", () => {
      const lockWithPeer = pinned.replace(
        '"name": "fx",',
        `"name": "fx", "peerDependencies": { "constructor": "*" },`,
      );
      expect(lockWithPeer).not.toBe(pinned);
      writeFileSync(lock, lockWithPeer);
      try {
        expect(run(dir, [bin("check-licenses")])).toEqual({ code: 0, out: "" });
      } finally {
        writeFileSync(lock, pinned);
      }
    });
    test("reports a needed dependency missing from its bundle", () => {
      const bundle = join(dir, "node_modules/a/node_modules/b");
      renameSync(bundle, `${bundle}-away`);
      try {
        const unbundled = run(dir, [bin("check-licenses")]);
        expect(unbundled.code).toBe(1);
        expect(unbundled.out).toContain("a/b");
      } finally {
        renameSync(`${bundle}-away`, bundle);
      }
    });
  });

  test("check-staged runs it when bun.lock or package.json is staged", () => {
    const dir = installed(
      { planted: license("GPL-3.0-only") },
      { private: true, allow: [{ check: "coupling", path: "package.json", reason: "fixture" }] },
    );
    write(dir, { "notes.txt": "x\n" });
    sh(dir, ["add", "notes.txt"]);
    expect(run(dir, [bin("check-staged")]).out).not.toContain("[check-licenses]");
    write(dir, { "package.json": readFileSync(join(dir, "package.json"), "utf8") + "\n" });
    sh(dir, ["add", "package.json"]);
    const r = run(dir, [bin("check-staged")]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("[check-licenses] planted");
  });
});
