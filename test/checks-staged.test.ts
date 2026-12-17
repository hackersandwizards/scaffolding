import oxlintTemplate from "../template/.oxlintrc.json";
import { afterAll, describe, test, expect, beforeAll, afterEach } from "vitest";
import {
  rmSync,
  readFileSync,
  existsSync,
  chmodSync,
  renameSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
  cpSync,
  realpathSync,
} from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { defined } from "../lib/defined.js";
import { ruffPin } from "../lib/pinned-binary-assets.ts";
import { pinnedBinary } from "../lib/pinned-binary.ts";
import { pathWithoutBunNode } from "./bun-node.ts";
import {
  bin,
  cache,
  checkedShell,
  containingText,
  expectGuide,
  install,
  made,
  markdownRepair,
  prepareGit,
  realShellcheckFixture,
  removeFixture,
  repo,
  run,
  sh,
  shellRepair,
  shellScript,
  shellStyleFinding,
  shellcheckFixture,
  temp,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

describe("check-staged", () => {
  // A stand-in for admin's bin: red while any item file says "broken".
  const adminCheck = '#!/bin/sh\n! grep -rl broken "${1:-.}/docs/agent-work/items"\n';
  const pkg = JSON.stringify({
    scaffolding: { private: true, skip: { format: "fixture", lint: "fixture" } },
    devDependencies: { "@hackersandwizards/admin": "github:acme/admin#v1.0.0" },
  });

  const lintPkg = JSON.stringify({
    scaffolding: { private: true, skip: { format: "fixture", lint: "fixture" } },
  });

  test("check-staged explains why the secret scanner is required", () => {
    const dir = repo({ "package.json": lintPkg });
    const result = run(dir, [bin("check-staged")], { PATH: dir });
    expect(result.code).toBe(1);
    expect(result.out).toBe(
      "[check:staged] betterleaks could not run, so the staged files were not scanned for secrets. Install betterleaks 2 or newer on PATH (brew install betterleaks on macOS) and retry the commit.\n",
    );
  });

  test("check-staged refuses a staged secret, redacted, and passes once it is unstaged", () => {
    // Built at runtime so this file itself carries no token for a scanner to find.
    const token = ["ghp", "k7Qx9mZ2pL4vR8tW1yB6nC3dF5hJ0sA2eG7u"].join("_");
    const dir = repo({ "package.json": lintPkg });
    write(dir, { "app.py": `token = "${token}"\n` });
    prepareGit(dir, ["add", "--", "app.py"]);
    const refused = run(dir, [bin("check-staged")]);
    expect(refused.code, refused.out).toBe(1);
    expect(refused.out).toContain("github-pat");
    expect(refused.out).toContain("app.py");
    expect(refused.out).not.toContain(token);
    prepareGit(dir, ["reset", "--mixed", "HEAD"]);
    const passed = run(dir, [bin("check-staged")]);
    expect(passed.code, passed.out).toBe(0);
  });

  describe("Markdown stages one blob", () => {
    let dir: string;
    beforeAll(() => {
      dir = repo({ "package.json": lintPkg, "unrelated.md": "No title.\n" });
    });
    afterEach(() => {
      prepareGit(dir, ["reset", "--mixed", "HEAD"]);
      rmSync(join(dir, "new.md"), { force: true });
    });

    test("reports the bad staged blob despite a working-tree title", () => {
      write(dir, { "new.md": "No title.\n" });
      prepareGit(dir, ["add", "--", "new.md"]);
      write(dir, { "new.md": "# Working tree title\n" });
      const result = run(dir, [bin("check-staged")]);
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain("new.md:1 error MD041");
      expect(result.out).not.toContain("unrelated.md");
      expect(result.out.trimEnd().split("\n").at(-1)).toBe(markdownRepair);
    });

    test("leaves an unstaged Markdown edit alone", () => {
      write(dir, { "new.md": "# Working tree title\n" });
      prepareGit(dir, ["add", "--", "new.md"]);
      write(dir, { "new.md": "An unstaged edit.\n" });
      const result = run(dir, [bin("check-staged")]);
      expect(result.code, result.out).toBe(0);
      expect(result.out).not.toContain(markdownRepair);
      expect(readFileSync(join(dir, "new.md"), "utf8")).toBe("An unstaged edit.\n");
    });
  });

  describe("Ruff checks staged Python", () => {
    const clean = "value = 1\n";
    const lintError = "import os\n";
    let env: Record<string, string>;

    beforeAll(async () => {
      const ruff = await pinnedBinary(join(import.meta.dirname, ".."), "ruff", ruffPin);
      env = {
        BUN_OPTIONS: `--preload=${join(import.meta.dirname, "extra-lint-preload.ts")}`,
        SCAFFOLDING_TEST_BINARIES: JSON.stringify({ ruff }),
      };
    }, 90_000);

    test.each([
      {
        name: "rejects a lint error",
        staged: lintError,
        current: lintError,
        code: 1,
        message: "F401",
      },
      {
        name: "rejects a formatting error",
        staged: "value=1\n",
        current: "value=1\n",
        code: 1,
        message: "File would be reformatted",
      },
      {
        name: "accepts a clean file",
        staged: clean,
        current: clean,
        code: 0,
        message: "All checks passed!",
      },
      {
        name: "rejects a staged error fixed in the working tree",
        staged: lintError,
        current: clean,
        code: 1,
        message: "F401",
      },
      {
        name: "accepts a clean staged file with unstaged errors",
        staged: clean,
        current: lintError,
        code: 0,
        message: "All checks passed!",
      },
    ])("$name", ({ staged, current, code, message }) => {
      const dir = repo({ "package.json": lintPkg, "main.py": "value = 0\n" });
      write(dir, { "main.py": staged });
      prepareGit(dir, ["add", "--", "main.py"]);
      write(dir, { "main.py": current });
      const result = run(dir, [bin("check-staged")], env);
      expect(result.code, result.out).toBe(code);
      expect(result.out).toContain(message);
    });
  });

  describe("ShellCheck reads the staged shebang, blob and .shellcheckrc", () => {
    let dir: string;
    let env: ReturnType<typeof shellcheckFixture>;
    const defaults = "# Defaults.\n";
    const disabled = "disable=SC2034\n";
    beforeAll(() => {
      dir = repo({
        "package.json": lintPkg,
        ".shellcheckrc": defaults,
        "unchanged.sh": shellScript,
      });
      env = shellcheckFixture(dir);
    });
    const stageScripts = () => {
      write(dir, { "bin/helper": shellScript, "check-lock.ts": shellScript });
      prepareGit(dir, ["add", "--", "bin/helper", "check-lock.ts"]);
    };
    afterEach(() => {
      prepareGit(dir, ["reset", "--mixed", "HEAD"]);
      write(dir, { ".shellcheckrc": defaults });
      rmSync(join(dir, "bin/helper"), { force: true });
      rmSync(join(dir, "check-lock.ts"), { force: true });
    });

    test("reports the staged shell source and ignores the unstaged config", () => {
      stageScripts();
      write(dir, { "bin/helper": "#!/usr/bin/env python\n", ".shellcheckrc": disabled });
      const result = run(dir, [bin("check-staged")], env);
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain("In bin/helper line 2");
      expect(result.out).toContain("SC2034");
      expect(result.out).not.toMatch(/unchanged\.sh|check-lock\.ts/);
      expect(result.out.trimEnd().split("\n").at(-1)).toBe(shellRepair);
    });

    test("honors the staged config without editing the working shell source", () => {
      stageScripts();
      write(dir, { ".shellcheckrc": disabled });
      prepareGit(dir, ["add", "--", ".shellcheckrc"]);
      write(dir, { ".shellcheckrc": defaults, "bin/helper": shellScript });
      const result = run(dir, [bin("check-staged")], env);
      expect(result.code, result.out).toBe(0);
      expect(result.out).not.toContain(shellRepair);
      expect(readFileSync(join(dir, "bin/helper"), "utf8")).toBe(shellScript);
    });
  });

  test("ShellCheck reads an unstaged sourced sibling from the index", () => {
    const dir = repo({
      "package.json": lintPkg,
      ".shellcheckrc": "external-sources=true\n",
      "lib.sh": "#!/bin/sh\nfoo=ok\n",
    });
    const env = shellcheckFixture(dir);
    write(dir, {
      "lib.sh": "#!/bin/sh\nfalse\n",
      "a.sh": '#!/bin/sh\n. ./lib.sh\nprintf "%s\\n" "$foo"\n',
    });
    prepareGit(dir, ["add", "--", "a.sh"]);
    const result = run(dir, [bin("check-staged")], env);
    expect(result.code, result.out).toBe(0);
    prepareGit(dir, ["add", "--", "a.sh", "lib.sh"]);
    const red = run(dir, [bin("check-staged")], env);
    expect(red.code).toBe(1);
    expect(red.out).toContain("SC2154");
  });

  test("ShellCheck follows a staged script's tracked source without a shebang", async () => {
    const main = '#!/bin/sh\n. ./lib/common.inc\nprintf "%s\\n" "$value"\n';
    const dir = repo({ "package.json": lintPkg, "lib/common.inc": "value=from_index\n" });
    const env = await realShellcheckFixture(dir);
    write(dir, { "main.sh": main });
    prepareGit(dir, ["add", "--", "main.sh"]);
    expect(checkedShell(dir, env)).toEqual({ code: 0, out: "" });
    write(dir, {
      "main.sh": "#!/bin/sh\nfalse\n",
      "lib/common.inc": "false\n",
    });
    const green = run(dir, [bin("check-staged")], env);
    expect(green.code, green.out).toBe(0);
  });

  test("ShellCheck follows transitive index sources and source directives", async () => {
    const dir = repo({
      "package.json": lintPkg,
      "lib/common.inc": '# shellcheck source="lib/value with space.inc"\n. "$1"\n',
      "lib/value with space.inc": "value=from_index\n",
    });
    const env = await realShellcheckFixture(dir);
    write(dir, { "main.sh": '#!/bin/sh\n. ./lib/common.inc\nprintf "%s\\n" "$value"\n' });
    prepareGit(dir, ["add", "--", "main.sh"]);
    const result = run(dir, [bin("check-staged")], env);
    expect(result.code, result.out).toBe(0);
  });

  test("ShellCheck lints an index source only when it is itself a staged shell input", async () => {
    const dir = repo({ "package.json": lintPkg, "scripts/lib.sh": shellStyleFinding });
    const env = await realShellcheckFixture(dir);
    write(dir, { "scripts/main.sh": "#!/bin/sh\n. ./scripts/lib.sh\n" });
    prepareGit(dir, ["add", "--", "scripts/main.sh"]);
    const green = run(dir, [bin("check-staged")], env);
    expect(green.code, green.out).toBe(0);
    write(dir, { "scripts/lib.sh": shellStyleFinding + "true\n" });
    prepareGit(dir, ["add", "--", "scripts/lib.sh"]);
    const red = run(dir, [bin("check-staged")], env);
    expect(red.code, red.out).toBe(1);
    expect(red.out).toMatch(/In scripts\/lib\.sh line 2:[\s\S]*SC2006 \(style\)/);
  });

  test("a staged item file runs admin-check, a broken one goes red", () => {
    const dir = repo({ "package.json": pkg, "docs/agent-work/items/a.md": "# Fine\n" });
    write(dir, { "node_modules/.bin/admin-check": adminCheck });
    spawnSync("chmod", ["+x", join(dir, "node_modules/.bin/admin-check")]);
    write(dir, { "docs/agent-work/items/a.md": "# broken\n" });
    sh(dir, ["add", "docs/agent-work/items/a.md"]);
    expect(run(dir, [bin("check-staged")]).code).toBe(1);
    write(dir, { "docs/agent-work/items/a.md": "# Fine again\n" });
    expect(run(dir, [bin("check-staged")]).code).toBe(1);
    sh(dir, ["add", "docs/agent-work/items/a.md"]);
    expect(run(dir, [bin("check-staged")]).code).toBe(0);
    write(dir, { "docs/agent-work/items/a.md": "# broken, unstaged\n" });
    expect(run(dir, [bin("check-staged")]).code).toBe(0);
  });

  describe("check:skills reads staged paths, including deletions and both sides of renames", () => {
    let dir: string;
    beforeAll(() => {
      dir = repo({
        "package.json": JSON.stringify({
          scaffolding: { private: true, skip: { format: "fixture", lint: "fixture" } },
          scripts: { "check:skills": `printf '%s' "$VALIDATE_SKILLS_PATHS" > scope.txt` },
        }),
        ".claude/gone.md": "x\n",
        ".claude/old.md": "# Rename this file\n",
      });
      write(dir, { ".claude/new.md": "# New\n", ".claude/half.md": "unstaged\n" });
      prepareGit(dir, ["rm", "-q", ".claude/gone.md"]);
      prepareGit(dir, ["add", ".claude/new.md"]);
      prepareGit(dir, ["config", "diff.renames", "true"]);
      prepareGit(dir, ["mv", ".claude/old.md", ".claude/renamed.md"]);
    });
    afterEach(() => rmSync(join(dir, "scope.txt"), { force: true }));

    test.each([
      ["package hook", bin("check-staged")],
      [
        "standalone hook",
        join(import.meta.dirname, "../.claude/skills/engineering/check-staged.ts"),
      ],
    ])("%s", (_, hook) => {
      const result = spawnSync(process.execPath, ["--no-env-file", hook], {
        cwd: dir,
        env: { ...process.env, VALIDATE_SKILLS_PATHS: "elsewhere/x.md" },
        encoding: "utf8",
      });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(readFileSync(join(dir, "scope.txt"), "utf8").split("\n").sort()).toEqual([
        ".claude/gone.md",
        ".claude/new.md",
        ".claude/old.md",
        ".claude/renamed.md",
      ]);
    });
  });

  const skillsScript = 'printf "%s" "$npm_package_name" > validator.txt';
  const matchingPackage = {
    name: "fixture",
    scaffolding: { private: true, skip: { format: "fixture", lint: "fixture" } },
    scripts: { "check:skills": skillsScript, other: "true" },
  };
  const scriptChanged = JSON.stringify({
    ...matchingPackage,
    scripts: { ...matchingPackage.scripts, other: "false" },
  });
  const checkSkills = (path: string, edit: Record<string, string>) => {
    const dir = repo({ "package.json": JSON.stringify(matchingPackage) });
    write(dir, { [path]: "# Staged\n" });
    prepareGit(dir, ["add", path]);
    write(dir, edit);
    const result = run(dir, [bin("check-staged")], { npm_package_name: "" });
    return { dir, result: { ...result, out: result.out.trim() } };
  };

  test.each([
    ["scripts match", {}, "fixture"],
    [
      "only package metadata differs",
      { "package.json": JSON.stringify({ ...matchingPackage, name: "edited" }) },
      "edited",
    ],
  ])("check:skills runs when %s", (_, edit, name) => {
    const { dir, result } = checkSkills(".claude/changed.md", edit);
    expect(result).toEqual({ code: 0, out: `$ ${skillsScript}` });
    expect(readFileSync(join(dir, "validator.txt"), "utf8")).toBe(name);
  });

  test.each([
    [
      "scripts differ",
      ".claude/changed.md",
      {
        code: 1,
        out: '[check:staged] package.json script differs between index and working tree: "other". Stage package.json (`git add package.json`) or discard its unstaged script edit so check:skills runs the script version being committed',
      },
    ],
    ["scripts differ outside a skill commit", "notes.md", { code: 0, out: "" }],
  ])("check:skills does not run when %s", (_, path, expected) => {
    const { dir, result } = checkSkills(path, { "package.json": scriptChanged });
    expect(result).toEqual(expected);
    expect(existsSync(join(dir, "validator.txt"))).toBe(false);
  });

  test.each([
    ["package hook", bin("check-staged")],
    ["standalone hook", join(import.meta.dirname, "../.claude/skills/engineering/check-staged.ts")],
  ])("%s checks a staged file moved in the working tree from the index", (_, hook) => {
    const dir = repo({
      "package.json": JSON.stringify({ scaffolding: { private: true, skip: { lint: "fixture" } } }),
      "old.md": "# Before\n",
    });
    const prettier = "node_modules/.bin/prettier";
    write(dir, {
      [prettier]: '#!/bin/sh\ncase "$*" in *--stdin-filepath*) tee checked.txt;; esac\n',
      "old.md": "# Staged\n",
    });
    chmodSync(join(dir, prettier), 0o755);
    prepareGit(dir, ["config", "diff.renames", "true"]);
    prepareGit(dir, ["add", "old.md"]);
    renameSync(join(dir, "old.md"), join(dir, "new.md"));
    prepareGit(dir, ["add", "-N", "new.md"]);
    expect(spawnSync(process.execPath, ["--no-env-file", hook], { cwd: dir }).status).toBe(0);
    expect(readFileSync(join(dir, "checked.txt"), "utf8")).toBe("# Staged\n");
  });

  test("a repository naming its validator only validate:skills is refused, not skipped", () => {
    const dir = repo({
      "package.json": JSON.stringify({
        scaffolding: { private: true, skip: { format: "fixture", lint: "fixture" } },
        scripts: { "validate:skills": "true" },
      }),
    });
    write(dir, { ".claude/new.md": "# New\n" });
    sh(dir, ["add", ".claude/new.md"]);
    const r = run(dir, [bin("check-staged")]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("rename the script validate:skills to check:skills");
  });

  test("a staged name starting with a dash reaches the tool as a path", () => {
    const dir = repo({
      "package.json": JSON.stringify({ scaffolding: { private: true, skip: { lint: "fixture" } } }),
      "node_modules/.bin/prettier": '#!/bin/sh\nprintf "%s\\n" "$@" > args.txt\n',
    });
    chmodSync(join(dir, "node_modules/.bin/prettier"), 0o755);
    write(dir, { "--no-config.ts": "export {};\n" });
    sh(dir, ["add", "--", "--no-config.ts"]);
    run(dir, [bin("check-staged")]);
    expect(readFileSync(join(dir, "args.txt"), "utf8").endsWith("--\n--no-config.ts\n")).toBe(true);
  });

  test.each([
    ["new file", (_dir: string) => {}],
    [
      "symlink replacement",
      (dir: string) => {
        mkdirSync(join(dir, "src"));
        symlinkSync("../eslint.config.js", join(dir, "src/a.ts"));
        prepareGit(dir, ["add", "src/a.ts"]);
        prepareGit(dir, ["commit", "-qm", "add link", "--", "src/a.ts"]);
      },
    ],
  ] as const)(
    "oxlint reads the staged source and layer policy after both change in the working tree (%s)",
    (_, arrange) => {
      const config = {
        ...oxlintTemplate,
        overrides: [
          {
            files: ["src/**/*.ts"],
            rules: { "no-restricted-imports": ["error", { patterns: [{ regex: "^blocked$" }] }] },
          },
        ],
      };
      const dir = repo({
        "package.json": JSON.stringify({
          scaffolding: { private: true, skip: { format: "fixture" } },
        }),
        "eslint.config.js": "export default [];\n",
        ".oxlintrc.json": JSON.stringify(config),
      });
      install(dir);
      mkdirSync(join(dir, "node_modules/.bin"));
      symlinkSync(
        join(import.meta.dirname, "../node_modules/.bin/eslint"),
        join(dir, "node_modules/.bin/eslint"),
      );
      arrange(dir);
      write(dir, { "src/replacement.ts": 'import "blocked";\n' });
      renameSync(join(dir, "src/replacement.ts"), join(dir, "src/a.ts"));
      sh(dir, ["add", "src/a.ts"]);
      write(dir, {
        "src/a.ts": "export {};\n",
        ".oxlintrc.json": JSON.stringify({ ...config, overrides: [] }),
      });
      const red = run(dir, [bin("check-staged")]);
      expect(red.out).toContain("no-restricted-imports");
      expect(red.code).toBe(1);
      sh(dir, ["add", "src/a.ts"]);
      expect(run(dir, [bin("check-staged")]).code).toBe(0);
    },
  );

  describe.each([
    ["no-self-assign", "let value = 0;\nvalue = value;\nconsole.log(value);\n"],
    ["no-useless-assignment", "let value = 0;\nvalue = 1;\nconsole.log(value);\n"],
  ])("staged %s guides", (id, broken) => {
    let dir: string;
    const clean = "console.log(1);\n";
    const repaired = "console.log(2);\n";
    beforeAll(() => {
      dir = repo({
        "package.json": JSON.stringify({
          type: "module",
          scaffolding: { private: true, skip: { format: "fixture" } },
        }),
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "eslint.config.js": 'export { default } from "@hackersandwizards/scaffolding/eslint";\n',
        "a.js": clean,
        "b.js": clean,
      });
      install(dir);
      symlinkSync(
        join(import.meta.dirname, "../node_modules/.bin"),
        join(dir, "node_modules/.bin"),
      );
    });
    afterEach(() => {
      write(dir, { "a.js": clean, "b.js": clean });
      prepareGit(dir, ["reset", "--mixed", "HEAD"]);
    });

    test("prints the guide for one staged finding", () => {
      write(dir, { "a.js": broken });
      prepareGit(dir, ["add", "--", "a.js"]);
      const result = run(dir, [bin("check-staged")]);
      expect(result.code, result.out).toBe(1);
      expectGuide(result.out, id);
    });

    test("prints one guide for both a whole and a partly staged file", () => {
      write(dir, { "a.js": broken, "b.js": broken });
      prepareGit(dir, ["add", "--", "a.js", "b.js"]);
      write(dir, { "b.js": repaired });
      const result = run(dir, [bin("check-staged")]);
      expect(result.code, result.out).toBe(1);
      const [findings] = result.out.split("[guide]");
      expect(findings).toContain("a.js");
      expect(findings).toContain("b.js");
      expectGuide(result.out, id);
    });

    test("prints no guide for clean staged files", () => {
      write(dir, { "a.js": repaired, "b.js": repaired });
      prepareGit(dir, ["add", "--", "a.js", "b.js"]);
      const result = run(dir, [bin("check-staged")]);
      expect(result.code, result.out).toBe(0);
      expect(result.out).not.toContain("[guide] ");
    });
  });

  const commentedOxlint = readFileSync(
    join(import.meta.dirname, "../template/.oxlintrc.json"),
    "utf8",
  ).replace("{\n", "{\n  // Keep the shared configuration.\n");
  const malformedOxlint = '{\n  // Missing value.\n  "options":\n}\n';

  test.each([
    {
      syntax: "commented",
      staged: commentedOxlint,
      working: malformedOxlint,
      code: 0,
      diagnostics: [],
    },
    {
      syntax: "malformed",
      staged: malformedOxlint,
      working: commentedOxlint,
      code: 1,
      diagnostics: ["[check:staged] oxlint: ValueExpected at position 35"],
    },
  ])(
    "check-staged reads the $syntax Oxlint configuration from the index",
    ({ staged, working, code, diagnostics }) => {
      const dir = repo({
        "package.json": JSON.stringify({
          type: "module",
          scaffolding: { private: true, skip: { format: "fixture" } },
        }),
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "eslint.config.js": 'export { default } from "@hackersandwizards/scaffolding/eslint";\n',
        "a.js": "console.log(1);\n",
      });
      install(dir);
      symlinkSync(
        join(import.meta.dirname, "../node_modules/.bin"),
        join(dir, "node_modules/.bin"),
      );
      write(dir, { ".oxlintrc.json": staged, "a.js": "console.log(2);\n" });
      prepareGit(dir, ["add", "--", ".oxlintrc.json", "a.js"]);
      write(dir, { ".oxlintrc.json": working });
      const result = run(dir, [bin("check-staged")]);
      expect(result.code, result.out).toBe(code);
      const actual = Array.from(
        result.out.matchAll(/^\[check:staged\] oxlint:.*$/gm),
        ([line]) => line,
      );
      expect(actual).toEqual(diagnostics);
    },
  );

  test("a coupling or licence step the gate skips with a reason is skipped here too", () => {
    const staged = (skip: object) => {
      const dir = repo({
        "package.json": JSON.stringify({
          scaffolding: { private: true, skip: { format: "f", lint: "f", ...skip } },
        }),
      });
      write(dir, { "a.ts": 'import x from "../../elsewhere/x.ts";\n' });
      sh(dir, ["add", "a.ts"]);
      return run(dir, [bin("check-staged")]);
    };
    expect(staged({}).code).toBe(1);
    expect(staged({ coupling: "a fixture outside" }).code).toBe(0);
  });

  test("a staged item file without admin-check installed is refused", () => {
    const dir = repo({ "package.json": pkg, "docs/agent-work/items/a.md": "# Fine\n" });
    write(dir, { "docs/agent-work/items/a.md": "changed\n" });
    sh(dir, ["add", "docs/agent-work/items/a.md"]);
    const r = run(dir, [bin("check-staged")]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "[check:staged] admin-check is not installed, so the staged work items cannot be validated. Run bun install and retry the commit.",
    );
  });

  test("a tool that exits before reading a partly staged file fails the check, never crashes it", () => {
    const dir = repo({
      "package.json": JSON.stringify({
        scaffolding: { private: true, skip: { lint: "fixture" } },
        devDependencies: { prettier: "3" },
      }),
      "big.txt": "a\n",
      "node_modules/.bin/prettier": "#!/bin/sh\nexit 0\n",
    });
    spawnSync("chmod", ["+x", join(dir, "node_modules/.bin/prettier")]);
    // Larger than the pipe holds, so the write outlives the tool and raises EPIPE.
    write(dir, { "big.txt": "staged line\n".repeat(200_000) });
    sh(dir, ["add", "big.txt"]);
    write(dir, { "big.txt": "unstaged\n" });
    const r = run(dir, [bin("check-staged")]);
    expect(r.out).not.toContain("EPIPE");
    expect(r.out).toContain("[check:staged] prettier: big.txt as staged");
    expect(r.code).toBe(1);
  });

  test.each([
    {
      tools: "both are declared",
      manifest: { devDependencies: { prettier: "3", eslint: "10" } },
      code: 1,
      report:
        "prettier is not installed, so the hook cannot run format on the staged files. Pin prettier in package.json and run bun install, or set scaffolding.skip.format to a non-blank reason in package.json.",
    },
    {
      tools: "neither is declared",
      manifest: {},
      code: 1,
      report:
        "prettier is not installed, so the hook cannot run format on the staged files. Pin prettier in package.json and run bun install, or set scaffolding.skip.format to a non-blank reason in package.json.",
    },
    {
      tools: "format is skipped",
      manifest: { scaffolding: { skip: { format: "none" } } },
      code: 1,
      report:
        "eslint is not installed, so the hook cannot run lint on the staged files. Pin eslint in package.json and run bun install, or set scaffolding.skip.lint to a non-blank reason in package.json.",
    },
    {
      tools: "format has an empty reason",
      manifest: { scaffolding: { skip: { format: "", lint: "none" } } },
      code: 1,
      report:
        "prettier is not installed, so the hook cannot run format on the staged files. Pin prettier in package.json and run bun install, or set scaffolding.skip.format to a non-blank reason in package.json.",
    },
    {
      tools: "format has a false reason",
      manifest: { scaffolding: { skip: { format: false, lint: "none" } } },
      code: 1,
      report:
        "prettier is not installed, so the hook cannot run format on the staged files. Pin prettier in package.json and run bun install, or set scaffolding.skip.format to a non-blank reason in package.json.",
    },
    {
      tools: "format has an object reason",
      manifest: { scaffolding: { skip: { format: {}, lint: "none" } } },
      code: 1,
      report:
        "prettier is not installed, so the hook cannot run format on the staged files. Pin prettier in package.json and run bun install, or set scaffolding.skip.format to a non-blank reason in package.json.",
    },
    {
      tools: "both have reasons",
      manifest: { scaffolding: { skip: { format: "none", lint: "none" } } },
      code: 0,
      report: /^$/,
    },
  ] as const)(
    "check-staged resolves required Prettier and ESLint tools when $tools",
    ({ manifest, code, report }) => {
      const dir = repo({ "package.json": JSON.stringify(manifest) });
      write(dir, { "a.ts": "export {};\n" });
      prepareGit(dir, ["add", "a.ts"]);
      const result = run(dir, [bin("check-staged")]);
      expect(result.code, result.out).toBe(code);
      expect(result.out).toMatch(report);
    },
    limit(20_000),
  );

  test(
    "uses the installed Prettier when lint is skipped",
    () => {
      const dir = repo({
        "package.json": JSON.stringify({ scaffolding: { skip: { lint: "none" } } }),
      });
      const prettier = "node_modules/.bin/prettier";
      write(dir, { [prettier]: "#!/bin/sh\nexit 0\n", "a.ts": "export {};\n" });
      chmodSync(join(dir, prettier), 0o755);
      prepareGit(dir, ["add", "a.ts"]);
      const result = run(dir, [bin("check-staged")]);
      expect(result.code, result.out).toBe(0);
      expect(result.out).not.toContain("not installed");
    },
    limit(20_000),
  );

  describe("stylelint", () => {
    const stylelint = join(import.meta.dirname, "..", "node_modules/stylelint/bin/stylelint.mjs");
    const html = join(import.meta.dirname, "..", "node_modules/postcss-html/lib/index.js");
    const bad = "a { color: #ggg; }\n";
    const good = "a {\n  color: #fff;\n}\n";
    let env: Record<string, string>;
    beforeAll(() => {
      const terms = join(temp(cache), "terms.json");
      writeFileSync(
        terms,
        JSON.stringify({
          built: new Date().toISOString(),
          salt: "fixture",
          maxTokens: 1,
          hashes: [],
        }),
      );
      env = { SCAFFOLDING_CONFIDENTIAL_TERMS: terms };
    });
    const installStylelint = (dir: string) => {
      mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
      symlinkSync(stylelint, join(dir, "node_modules/.bin/stylelint"));
    };

    test.each([
      { scenario: "whole file", workingTree: good },
      { scenario: "partly staged file", workingTree: bad },
    ])(
      "loads the installed TypeScript formatter for a $scenario",
      ({ workingTree }) => {
        const dir = repo(
          {
            "package.json": '{"type":"module"}',
            "eslint.config.js": "export default [{ rules: {} }];\n",
            "stylelint.config.js": 'export default { rules: { "color-no-invalid-hex": true } };\n',
          },
          true,
          temp(cache),
        );
        const source = join(import.meta.dirname, "..");
        const installed = join(dir, "node_modules/@hackersandwizards/scaffolding");
        for (const entry of ["bin", "config", "lib", "template/.oxlintrc.json"])
          cpSync(join(source, entry), join(installed, entry), { recursive: true });
        installStylelint(dir);
        for (const tool of ["eslint", "prettier"])
          symlinkSync(
            join(source, "node_modules/.bin", tool),
            join(dir, "node_modules/.bin", tool),
          );

        write(dir, { "a.css": good });
        prepareGit(dir, ["add", "a.css"]);
        write(dir, { "a.css": workingTree });
        const result = run(dir, [join(installed, "bin/check-staged.ts")], {
          ...env,
          PATH: defined(pathWithoutBunNode(), "PATH"),
        });
        expect(result.code, result.out).toBe(0);
      },
      limit(20_000),
    );

    const staged = (
      files: Record<string, string>,
      styles: unknown,
      arrange: (dir: string) => void,
    ) => {
      const dir = repo({
        "package.json": JSON.stringify({
          type: "module",
          scaffolding: { skip: { format: "none", lint: "none", styles } },
        }),
        "stylelint.config.js": `export default { overrides: [{ files: ["**/*.astro"], customSyntax: "${html}" }], rules: { "color-no-invalid-hex": true } };\n`,
        "nested/.stylelintrc.json": "{}",
      });
      arrange(dir);
      write(dir, files);
      sh(dir, ["add", ...Object.keys(files)]);
      return { dir, ...run(dir, [bin("check-staged")], env) };
    };

    test.each<{
      scenario: string;
      files: Record<string, string>;
      reason: string | undefined;
      code: number;
      report: string | RegExp;
    }>([
      {
        scenario: "a CSS file is staged",
        files: { "a.css": bad },
        reason: undefined,
        code: 1,
        report:
          "stylelint is not installed, so the hook cannot run styles on the staged files. Pin stylelint in package.json and run bun install, or set scaffolding.skip.styles to a non-blank reason in package.json.",
      },
      {
        scenario: "only hidden CSS and a TypeScript file are staged",
        files: { "a.ts": "export {};\n", ".x/a.css": bad },
        reason: undefined,
        code: 0,
        report: /^$/,
      },
      {
        scenario: "there is a skip reason",
        files: { "a.css": bad },
        reason: "none",
        code: 0,
        report: /^$/,
      },
      {
        scenario: "the skip reason is blank",
        files: { "a.css": bad },
        reason: " ",
        code: 1,
        report:
          "stylelint is not installed, so the hook cannot run styles on the staged files. Pin stylelint in package.json and run bun install, or set scaffolding.skip.styles to a non-blank reason in package.json.",
      },
    ])(
      "resolves the required binary when $scenario",
      ({ files, reason, code, report }) => {
        const result = staged(files, reason, () => {});
        expect(result.code, result.out).toBe(code);
        expect(result.out).toMatch(report);
      },
      limit(20_000),
    );

    test(
      "uses root rules for all staged styles, including Astro and a nested CSS file",
      () => {
        const red = staged(
          {
            "a.css": bad,
            "a.ts": "#ggg\n",
            "B.astro": `<p>a</p>\n<style>\n  ${bad}</style>\n`,
            "nested/c.css": bad,
            ".storybook/d.css": bad,
          },
          undefined,
          installStylelint,
        );
        expect(red.code, red.out).toBe(1);
        expect(red.out).not.toMatch(/a\.ts:|d\.css/);
        expect(
          Array.from(
            red.out.matchAll(
              /(?:a\.css: line 1, col 12, error - Invalid hex color|B\.astro: line 3, col 14, error - Invalid hex color|nested\/c\.css: line 1, col 12)/g,
            ),
            (match) => match[0],
          ).sort(),
        ).toEqual([
          "B.astro: line 3, col 14, error - Invalid hex color",
          "a.css: line 1, col 12, error - Invalid hex color",
          "nested/c.css: line 1, col 12",
        ]);
      },
      limit(20_000),
    );

    test(
      "uses the staged CSS blob after an unstaged repair",
      () => {
        const ok = staged({ "a.css": "a { color: #fff; }\n" }, undefined, installStylelint);
        expect(ok.code).toBe(0);
        write(ok.dir, { "a.css": bad });
        sh(ok.dir, ["add", "a.css"]);
        write(ok.dir, { "a.css": "a { color: #000; }\n" });
        const partial = run(ok.dir, [bin("check-staged")], env);
        expect(partial).toEqual({
          code: 1,
          out: containingText("[check:staged] stylelint: a.css as staged"),
        });
      },
      limit(20_000),
    );
  });

  test("the index decides: its package.json, no submodule as a file, the item copy in the checkout", () => {
    const tools = {
      "node_modules/.bin/prettier":
        '#!/bin/sh\necho "$@" >> args.log\ncase "$*" in *a.ts*) exit 1;; esac\n',
      "node_modules/.bin/admin-check": '#!/bin/sh\necho "$1" >> items.log\n',
    };
    const manifest = (skip: object) =>
      JSON.stringify({
        scaffolding: { private: true, skip: { lint: "fixture", ...skip } },
        devDependencies: { "@hackersandwizards/admin": "1.0.0" },
      });
    const dir = repo({ "package.json": manifest({}), ...tools });
    for (const tool of Object.keys(tools)) chmodSync(join(dir, tool), 0o755);
    const commit = (skip: object) => {
      write(dir, { "package.json": manifest(skip) });
      sh(dir, ["commit", "-qm", "manifest", "package.json"]);
    };
    write(dir, { "a.ts": "x\n" });
    sh(dir, ["add", "a.ts"]);
    // An unstaged skip leaves the tool on; an unstaged removal leaves the staged skip in force.
    write(dir, { "package.json": manifest({ format: "unstaged" }) });
    expect(run(dir, [bin("check-staged")]).code).toBe(1);
    commit({ format: "committed" });
    write(dir, { "package.json": manifest({}) });
    expect(run(dir, [bin("check-staged")]).code).toBe(0);
    commit({});
    sh(dir, ["rm", "-q", "--cached", "a.ts"]);
    // A submodule's new commit, with the submodule dirty, is no file for prettier.
    const sub = repo({ "x.md": "x\n" });
    sh(dir, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "sub"]);
    sh(dir, ["commit", "-qm", "sub"]);
    sh(join(dir, "sub"), ["commit", "-q", "--allow-empty", "-m", "next"]);
    write(dir, { "sub/x.md": "dirty\n", "docs/agent-work/items/a.md": "# A\n" });
    sh(dir, ["add", "sub", "docs/agent-work/items/a.md"]);
    const r = run(dir, [bin("check-staged")]);
    expect(r).toEqual({ code: 0, out: "" });
    expect(readFileSync(join(dir, "args.log"), "utf8")).not.toMatch(/\bsub\b/);
    expect(
      readFileSync(join(dir, "items.log"), "utf8").startsWith(
        `${realpathSync(dir)}/node_modules/.cache/scaffolding/staged-items-`,
      ),
    ).toBe(true);
  });

  test("a file staged in the old docs/tracking folder runs admin-check too", () => {
    const dir = repo({ "package.json": pkg });
    write(dir, { "docs/tracking/items/a.md": "fine\n" });
    sh(dir, ["add", "docs/tracking/items/a.md"]);
    expect(run(dir, [bin("check-staged")]).out).toContain(
      "[check:staged] admin-check is not installed, so the staged work items cannot be validated. Run bun install and retry the commit.",
    );
  });

  test("check-staged explains how to recover when Git cannot copy the staged work items", () => {
    const gitShim = "node_modules/.bin/git";
    const dir = repo({
      "package.json": pkg,
      "node_modules/.bin/admin-check": adminCheck,
      [gitShim]:
        '#!/bin/sh\nif [ "$1" = checkout-index ]; then exit 1; fi\nexec /usr/bin/env PATH="$STAGED_TEST_GIT_PATH" git "$@"\n',
    });
    chmodSync(join(dir, gitShim), 0o755);
    write(dir, { "docs/agent-work/items/a.md": "# A\n" });
    prepareGit(dir, ["add", "docs/agent-work/items/a.md"]);
    const originalPath = defined(process.env.PATH, "PATH");
    const result = run(dir, [bin("check-staged")], {
      STAGED_TEST_GIT_PATH: originalPath,
      PATH: `${join(dir, "node_modules/.bin")}:${originalPath}`,
    });
    expect(result).toEqual({
      code: 1,
      out: "[check:staged] Could not copy the staged work items, so admin-check did not run. Use git status to check for index conflicts, resolve and stage any affected files, then retry the commit.\n",
    });
  });
});
