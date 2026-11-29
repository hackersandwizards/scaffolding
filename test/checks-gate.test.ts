import oxlintTemplate from "../template/.oxlintrc.json";
import { afterAll, describe, beforeAll, afterEach, test, expect, assert } from "vitest";
import { join, delimiter } from "node:path";
import {
  mkdirSync,
  symlinkSync,
  rmSync,
  readFileSync,
  existsSync,
  chmodSync,
  renameSync,
  cpSync,
} from "node:fs";
import { spawnSync, spawn } from "node:child_process";
import { ChangedStepSelector } from "../lib/changed-steps.ts";
import { readPackage } from "../lib/repo.ts";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { until, fileReady } from "./wait.ts";
import { defined } from "../lib/defined.js";
import {
  bin,
  containingText,
  expectGuide,
  expectGuideAfter,
  install,
  made,
  markdownRepair,
  matchingText,
  member,
  prepareCommand,
  prepareGit,
  realShellcheckFixture,
  removeFixture,
  repo,
  requireFixtureSuccess,
  run,
  sh,
  shellRepair,
  shellScript,
  shellcheckFixture,
  temp,
  vitestImports,
  withoutText,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

describe("scaffolding check", () => {
  const gate = (scaffolding: object, scripts: Record<string, string> = {}, extra: object = {}) =>
    repo({
      "package.json": JSON.stringify({
        name: "fx",
        type: "module",
        scripts,
        scaffolding,
        ...extra,
      }),
    });
  // Every shared step skipped, so only the runner's own logic is under test.
  const all = {
    format: "t",
    lint: "t",
    styles: "t",
    typecheck: "t",
    structure: "t",
    coupling: "t",
    cycles: "t",
    names: "t",
    duplicates: "This fixture tests other gate behavior.",
    unused: "This fixture tests other gate behavior.",
    shell: "t",
    markdown: "t",
  };
  const skip = {
    ...all,
    confidential: "t",
    licenses: "t",
    test: "t",
    catalog: "t",
    admin: "t",
  };

  describe("related tests in changed checks", () => {
    const { test: _, ...enabled } = skip;
    const env = {
      CHECK_LOCK: join(temp(), "lock"),
      SCAFFOLDING_CHANGED_PATHS: "inherited-path",
    };
    let dir: string;
    const ran = (name: string) => join(dir, "node_modules", name);
    const check = (...args: string[]) => run(dir, [bin("scaffolding"), "check", ...args], env);

    beforeAll(() => {
      dir = gate({ skip: enabled, test: "bun --bun vitest run" });
      write(dir, {
        "src/-input file.ts": "export const value = 42;",
        "src/unused.ts": "export const unused = 0;",
        "test/transitive.ts": 'export { value } from "../src/-input file.ts";',
        "test/related.test.ts": `${vitestImports}
          import { writeFileSync } from "node:fs";
          import { value } from "./transitive.ts";
          test("dependent", () => { writeFileSync("node_modules/related", ""); expect(value).toBe(42); });
        `,
        "test/unrelated.test.ts": `${vitestImports}
          import { writeFileSync } from "node:fs";
          test("independent", () => { writeFileSync("node_modules/unrelated", ""); expect(1).toBe(1); });
        `,
      });
      prepareGit(dir, ["add", "."]);
      prepareGit(dir, ["commit", "-m", "add test fixtures"]);
      install(dir);
      mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
      symlinkSync(
        join(import.meta.dirname, "../node_modules/vitest"),
        join(dir, "node_modules/vitest"),
      );
      symlinkSync("../vitest/vitest.mjs", join(dir, "node_modules/.bin/vitest"));
    });

    afterEach(() => {
      for (const name of ["related", "unrelated"]) rmSync(ran(name), { force: true });
    });

    test.each([
      ["src/-input file.ts", "related", "unrelated"],
      ["test/unrelated.test.ts", "unrelated", "related"],
    ])("selects only the tests for %s", (file, selectedFile, otherFile) => {
      const original = readFileSync(join(dir, file), "utf8");
      try {
        write(dir, { [file]: original + "\n" });
        const result = check("--changed");
        expect(result.code, result.out).toBe(0);
        expect(existsSync(ran(selectedFile))).toBe(true);
        expect(existsSync(ran(otherFile))).toBe(false);
      } finally {
        write(dir, { [file]: original });
      }
    });

    test("passes and reports an empty related suite", () => {
      const file = "src/unused.ts";
      const original = readFileSync(join(dir, file), "utf8");
      try {
        write(dir, { [file]: original + "\n" });
        const result = check("--changed");
        expect(result.code, result.out).toBe(0);
        expect(result.out).toMatch(/No (?:affected )?test files found, exiting with code 0/);
        expect([existsSync(ran("related")), existsSync(ran("unrelated"))]).toEqual([false, false]);
      } finally {
        write(dir, { [file]: original });
      }
    });

    test("preserves Vitest environment and project options on a script alias", () => {
      const wrapped = gate(
        { skip: enabled, test: "test:unit" },
        { "test:unit": "env -u GIT_DIR COVERAGE=1 bun --bun vitest run --project unit" },
      );
      write(wrapped, {
        "src/changed.ts": "",
        "node_modules/.bin/vitest": `#!/usr/bin/env bun
          console.log(JSON.stringify([process.env.COVERAGE, ...process.argv.slice(2)]));
        `,
      });
      chmodSync(join(wrapped, "node_modules/.bin/vitest"), 0o755);
      const scoped = run(wrapped, [bin("scaffolding"), "check", "--changed"], env);
      expect(scoped.code, scoped.out).toBe(0);
      expect(scoped.out).toContain(
        JSON.stringify([
          "1",
          "related",
          "--run",
          "--passWithNoTests",
          "--coverage.enabled=false",
          "--project",
          "unit",
          "./src/changed.ts",
        ]),
      );
      write(wrapped, { "unknown.file": "" });
      const fallback = run(wrapped, [bin("scaffolding"), "check", "--changed"], env);
      expect(fallback.code, fallback.out).toBe(0);
      expect(fallback.out).toContain(JSON.stringify(["1", "run", "--project", "unit"]));
    });

    test("passes scoped paths to custom tests and local checks only when the scope is known", () => {
      const probe = `bun -e 'console.log(process.env.SCAFFOLDING_CHANGED_PATHS ?? "whole suite")'`;
      const custom = gate(
        { skip: enabled, test: "test", check: ["check:probe"] },
        { test: probe, "check:probe": probe },
      );
      const runCustom = (...args: string[]) =>
        run(custom, [bin("scaffolding"), "check", ...args], env);
      write(custom, { "src/input path.ts": "" });
      const scoped = runCustom("--changed");
      expect(
        {
          code: scoped.code,
          pathReports: scoped.out.match(/^\["src\/input path\.ts"\]$/gm)?.length,
        },
        scoped.out,
      ).toEqual({ code: 0, pathReports: 2 });
      const full = runCustom();
      expect(full.code, full.out).toBe(0);
      expect(full.out.match(/^whole suite$/gm)).toHaveLength(2);
      write(custom, { "vitest.config.ts": "" });
      const fallback = runCustom("--changed");
      expect(fallback.code, fallback.out).toBe(0);
      expect(fallback.out.match(/^whole suite$/gm)).toHaveLength(2);
    });
  });

  test("explains why the test subcommand needs a browser test folder", () => {
    const dir = gate({ skip });
    const result = run(dir, [bin("scaffolding"), "test"]);
    expect(result.code).toBe(1);
    expect(result.out).toContain(
      "scaffolding test needs a folder to exclude from Vitest. Set scaffolding.browserTest in package.json to the repository-relative browser test folder.",
    );
  });

  test.each([
    { deploy: null },
    { deploy: "main" },
    { deploy: [""] },
    { deploy: ["  "] },
    { deploy: ["main", 7] },
  ])("reports an invalid deploy branch list ($deploy)", ({ deploy }) => {
    const dir = gate({ skip, deploy });
    const result = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(temp(), "lock") });
    expect(result).toEqual({
      code: 1,
      out: containingText(
        "scaffolding.deploy must be a JSON array of non-blank branch names. Use branch names such as main in package.json, or remove the key.",
      ),
    });
  });

  test("an allow entry naming a check that reads no allow list fails", () => {
    const entry = (check: string) => ({ allow: [{ check, path: "a.ts", reason: "r" }] });
    const lock = { CHECK_LOCK: join(temp(), "lock") };
    const left = run(gate({ skip, ...entry("unique-names") }), [bin("scaffolding"), "check"], lock);
    expect(left.out).toContain(
      "scaffolding.allow has no effect for unique-names. Remove the entry from package.json or use a check listed under Exceptions in scaffolding's docs/gate.md.",
    );
    expect(left.code).toBe(1);
    // Control: a check that reads it.
    expect(
      run(gate({ skip, ...entry("spaces") }), [bin("scaffolding"), "check"], lock).out,
    ).not.toContain("scaffolding.allow has no effect for");
  });

  test("a runtime import cycle fails the gate under the step's name", () => {
    const { cycles: _c, ...rest } = skip;
    const dir = gate({ skip: rest });
    write(dir, {
      "a.ts": 'import { b } from "./b.ts";\nexport const a = (): number => b();\n',
      "b.ts": 'import { a } from "./a.ts";\nexport const b = (): number => a();\n',
    });
    prepareGit(dir, ["add", "--", "a.ts", "b.ts"]);
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/failed in [\d.]+ s: cycles/);
    expectGuideAfter(r.out, "import-cycle", "runtime import cycle");
  });

  describe("the names step in changed checks", () => {
    let dir: string;
    beforeAll(() => {
      const { names: _names, ...rest } = skip;
      dir = gate({ skip: rest });
      write(dir, {
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "a.js": "export function lookup() { return 1; }\n",
      });
      install(dir);
      prepareGit(dir, ["add", "--", ".oxlintrc.json", "a.js"]);
      prepareGit(dir, ["commit", "-qm", "add source"]);
      write(dir, { "README.md": "# Fixture\n" });
    });
    afterEach(() => rmSync(join(dir, "b.js"), { force: true }));
    const changed = () =>
      run(dir, [bin("scaffolding"), "check", "--changed"], { CHECK_LOCK: join(temp(), "lock") });
    test("skips names for a prose-only change", () => {
      const green = changed();
      expect(green, green.out).toEqual({
        code: 0,
        out: containingText("skipped names: no changed path maps to it"),
      });
    });
    test("rejects a duplicate from a changed source path", () => {
      write(dir, { "b.js": "export const lookup = () => 2;\n" });
      const red = changed();
      expect(red, red.out).toEqual({
        code: 1,
        out: containingText('selected names: matches "b.js"'),
      });
      expectGuideAfter(red.out, "duplicate-function-name", "is also declared in b.js");
    });
  });

  const layerMap = "docs/architecture/layers.md";
  const layerFixture = [
    "# Layers",
    "",
    "```mermaid",
    "graph LR",
    '  L0["src"]',
    '  L1["src/lib"]',
    '  L2["tools"]',
    "  L0 -->|2| L1",
    "  L1 -->|1| L2",
    "```",
    "",
    "## src",
    "",
    "| Forbidden import | Message           |",
    "| ---------------- | ----------------- |",
    "| `^private/`      | `Keep it in src.` |",
    "",
    "## src/lib",
    "",
    "| Forbidden import | Message                   |",
    "| ---------------- | ------------------------- |",
    "| `fs`             | `Use the storage module.` |",
    "",
  ].join("\n");

  describe("layers step checks the committed map", () => {
    let dir: string;
    let original: string;
    const check = () => run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    const stale =
      "docs/architecture/layers.md is stale: run `bun run scaffolding layers --write` and commit the file with this change.";
    beforeAll(() => {
      dir = gate({ skip });
      write(dir, {
        ".oxlintrc.json": JSON.stringify({
          overrides: [
            {
              files: ["src/**"],
              rules: {
                "no-restricted-imports": [
                  "error",
                  { patterns: [{ regex: "^private/", message: "Keep it in src." }] },
                ],
              },
            },
            {
              files: ["src/lib/**"],
              rules: {
                "eslint/no-restricted-imports": [
                  "warn",
                  { name: "fs", message: "Use the storage module." },
                ],
              },
            },
          ],
        }),
        "src/app.js":
          'import "./lib/store.js";\nimport { store } from "./lib/store.js";\nstore();\n',
        "src/lib/store.js":
          'import "./helper.js";\nimport "../../tools/build.js";\nexport function store() {}\n',
        "src/lib/helper.js": "export {};\n",
        "tools/build.js": "export {};\n",
      });
      prepareGit(dir, ["add", "--", "src", "tools"]);
      original = prepareGit(dir, ["rev-parse", "HEAD"]);
    });

    afterEach(() => {
      prepareGit(dir, ["reset", "--mixed", original]);
      prepareGit(dir, ["add", "--", "src", "tools"]);
      rmSync(join(dir, layerMap), { force: true });
    });

    test("generates the map to stdout without writing it", () => {
      expect(run(dir, [bin("scaffolding"), "layers"])).toEqual({ code: 0, out: layerFixture });
      expect(existsSync(join(dir, layerMap))).toBe(false);
    });

    test.each([
      ["missing", {}],
      ["stale", { [layerMap]: layerFixture.replace("L0 -->|2| L1", "L0 -->|1| L1") }],
    ])("rejects a %s layer map and prints its guide after the finding", (_, files) => {
      write(dir, files);
      const result = check();
      expect(result, result.out).toEqual({ code: 1, out: containingText(stale) });
      expectGuideAfter(result.out, "layers", stale);
    });

    test("accepts a newly generated and committed layer map", () => {
      const generated = run(dir, [bin("scaffolding"), "layers", "--write"]);
      requireFixtureSuccess("scaffolding layers --write", generated.code, generated.out);
      expect(readFileSync(join(dir, layerMap), "utf8")).toBe(layerFixture);
      prepareGit(dir, ["add", "--", layerMap]);
      prepareGit(dir, ["commit", "-qm", "generate layers"]);
      const fresh = check();
      expect(fresh.code, fresh.out).toBe(0);
      expect(fresh.out).toContain("ok   layers");
      expect(fresh.out).not.toContain("[guide] ");
    });
  });

  test("layers step requires a repository without layer overrides to have no map", () => {
    const dir = gate({ skip });
    write(dir, {
      ".oxlintrc.json":
        '{"overrides":[{"files":["src/**"],"rules":{"no-restricted-syntax":"error"}}]}',
    });
    const check = () => run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    const absent = check();
    expect(absent.code).toBe(0);
    expect(absent.out).toContain("ok   layers");
    write(dir, { [layerMap]: layerFixture });
    const unexpected = check();
    expect(unexpected.code).toBe(1);
    expect(unexpected.out).toContain("no layers declared: delete docs/architecture/layers.md");
  });

  const layerOverride = (files: string[], name = "private", message = "Use a public import.") => ({
    files,
    rules: { "no-restricted-imports": ["error", { paths: [{ name, message }] }] },
  });
  const withOverrides = (overrides: object[]) => JSON.stringify({ overrides });

  test.each(["js", "mjs", "cjs"])("layers count repeated imports in .%s files with JSX", (ext) => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([layerOverride(["src/a/**"]), layerOverride(["src/b/**"])]),
      [`src/a/a.${ext}`]:
        'import { B } from "../b/b.js";\nimport "../b/b.js";\nexport const A = () => <B />;\n',
      "src/b/b.js": "export const B = () => null;\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain('  L0["src/a"]\n  L1["src/b"]\n  L0 -->|2| L1');
  });

  test("layers name the source and the remedy when scanning fails", () => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([layerOverride(["src/a/**"]), layerOverride(["src/b/**"])]),
      "src/a/a.ts": 'import "../b/b.ts";\nexport const broken = ;\n',
      "src/b/b.ts": "export {};\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code).toBe(1);
    expect(result.out).toContain("[layers] src/a/a.ts: cannot scan imports");
    expect(result.out).toContain("Fix the source syntax and rerun");
  });

  test("layers name the Oxlint config and the remedy when parsing fails", () => {
    const dir = repo({ ".oxlintrc.json": '{ /* comment */ "overrides": [ }\n' });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code).toBe(1);
    expect(result.out).toContain("[layers] .oxlintrc.json: cannot parse the config");
    expect(result.out).toContain("Fix the config so it is a valid JSON object");
  });

  test("layers count source imports once across Astro frontmatter and scripts", () => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([
        layerOverride(["src/pages/**"]),
        layerOverride(["src/components/**"]),
        layerOverride(["src/lib/**"]),
      ]),
      "src/pages/index.astro":
        '---\nimport { helper } from "../lib/helper.ts";\nimport Card from "../components/Card.astro";\n---\n<Card>{helper}</Card>\n<script>import "../lib/helper.ts";</script>\n',
      "src/lib/helper.ts": "export const helper = 1;\n",
      "src/components/Card.astro": "<slot />\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out.match(/ {2}L\d+ -->.*/g)).toEqual(["  L2 -->|1| L0", "  L2 -->|2| L1"]);
  });

  test.each(["./src/lib/**", "src\\lib\\**"])("layers normalize the glob %s", (glob) => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([layerOverride([glob])]),
      "src/lib/a.js": 'import "../../tools/b.js";\n',
      "tools/b.js": "export {};\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain('  L0["src/lib"]\n  L1["tools"]\n  L0 -->|1| L1');
  });

  test("layers rank narrower globs first when the literal prefix ties", () => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([
        layerOverride(["src/**"]),
        layerOverride(["src/**/*.ts"]),
        layerOverride(["src/**/*.test.ts"]),
      ]),
      "src/a.js": 'import "./a.ts";\n',
      "src/a.ts": 'import "./a.test.ts";\n',
      "src/a.test.ts": 'import "./nested/b.test.ts";\n',
      "src/nested/b.test.ts": "export {};\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    const [, graph] = result.out.split("```mermaid\n");
    assert(graph, "the Mermaid map");
    expect(graph.split("```")[0]).toBe(
      'graph LR\n  L0["src"]\n  L1["src/**/*.test.ts"]\n  L2["src/**/*.ts"]\n  L0 -->|1| L2\n  L2 -->|1| L1\n',
    );
  });

  test.each([
    {
      broad: "src/**/*.ts",
      narrow: "src/*.ts",
      target: "sub/deep.ts",
      body: 'L0["src/**/*.ts"]\n  L1["src/*.ts"]\n  L1 -->|1| L0',
    },
    {
      broad: "src/**/*",
      narrow: "src/*",
      target: "sub/deep.ts",
      body: 'L0["src/*"]\n  L1["src/**/*"]\n  L0 -->|1| L1',
    },
    {
      broad: "src/**/*.{ts,tsx}",
      narrow: "src/*.ts",
      target: "sub/deep.tsx",
      body: 'L0["src/**/*.{ts,tsx}"]\n  L1["src/*.ts"]\n  L1 -->|1| L0',
    },
    {
      broad: "src/*.{ts,tsx}",
      narrow: "src/*.ts",
      target: "deep.tsx",
      body: 'L0["src/*.ts"]\n  L1["src/*.{ts,tsx}"]\n  L0 -->|1| L1',
    },
  ])("layers distinguish $broad from $narrow", ({ broad, narrow, target, body }) => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([layerOverride([broad]), layerOverride([narrow])]),
      "src/root.ts": `import "./${target}";\n`,
      [`src/${target}`]: "export {};\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    const [, graph] = result.out.split("```mermaid\n");
    assert(graph, "the Mermaid map");
    expect(graph.split("```")[0]).toBe(`graph LR\n  ${body}\n`);
  });

  const tiedLayerNames = ["src/**/*y.js", "src/**/x*.js"];
  test.each([
    ["given order", tiedLayerNames],
    ["reverse order", [...tiedLayerNames].reverse()],
  ])("layers break equal specificity ties by layer name in %s", (_, order) => {
    const dir = repo({
      ".oxlintrc.json": withOverrides(order.map((name) => layerOverride([name]))),
      "src/a.js": 'import "./q/xy.js";\n',
      "src/q/xy.js": "export {};\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    const [, graph] = result.out.split("```mermaid\n");
    assert(graph, "the Mermaid map");
    expect(graph.split("```")[0]).toBe(
      'graph LR\n  L0["src"]\n  L1["src/**/*y.js"]\n  L2["src/**/x*.js"]\n  L0 -->|1| L1\n',
    );
  });

  test("layers distinguish a top-level layer from its excluded files", () => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([
        { ...layerOverride(["src/**"]), excludeFiles: ["src/excluded.js"] },
      ]),
      "src/a.js": 'import "./excluded.js";\n',
      "src/excluded.js": "export {};\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain('  L0["src"]\n  L1["src (outside layers)"]\n  L0 -->|1| L1');
  });

  test("layers reject an empty excludeFiles glob", () => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([{ ...layerOverride(["src/**"]), excludeFiles: [""] }]),
    });
    expect(run(dir, [bin("scaffolding"), "layers"])).toEqual({
      code: 1,
      out: "[layers] .oxlintrc.json: the layer map cannot apply invalid excludeFiles globs. Set excludeFiles on the layer override to an array of non-empty globs, or omit it.\n",
    });
  });

  test("layers merge duplicate normalized globs and keep both restrictions", () => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([
        layerOverride(["src/**"], "first", "Use the first public import."),
        layerOverride(["src/**"], "second", "Use the second public import."),
        layerOverride(["./src/**"], "third", "Use the third public import."),
      ]),
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out.match(/^## src$/gm)).toEqual(["## src"]);
    expect(result.out.match(/^ {2}L\d+\["src"\]$/gm)).toEqual(['  L0["src"]']);
    expect(result.out.match(/`(?:first|second|third)`/g)).toEqual([
      "`first`",
      "`second`",
      "`third`",
    ]);
  });

  test("layers generate a map accepted by format and markdown with markup in a message", () => {
    const { format: _f, markdown: _m, ...rest } = skip;
    const dir = gate({ skip: rest });
    const message = "Use <slot /> or <Foo> with *x* / _x_ and `foo` | bar.";
    write(dir, {
      ".oxlintrc.json": withOverrides([
        layerOverride(["src/**"], "private", message),
        layerOverride(["src/**"], "pipe", "Keep \\| literal.\nUse one line per item."),
      ]),
    });
    const generate = run(dir, [bin("scaffolding"), "layers", "--write"]);
    const map = readFileSync(join(dir, layerMap), "utf8");
    expect(generate.code, generate.out).toBe(0);
    prepareGit(dir, ["add", "--", layerMap]);
    const bins = join(dir, "node_modules/.bin");
    mkdirSync(bins, { recursive: true });
    symlinkSync(join(import.meta.dirname, "../node_modules/.bin/prettier"), join(bins, "prettier"));
    const formatInputs = spawnSync(
      process.execPath,
      ["--bun", "prettier", "--write", ".oxlintrc.json", "package.json"],
      { cwd: dir, encoding: "utf8" },
    );
    requireFixtureSuccess(
      "prettier --write .oxlintrc.json package.json",
      formatInputs.status,
      formatInputs.stdout + formatInputs.stderr,
    );
    const check = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(check.code, check.out).toBe(0);
    expect(
      Array.from(check.out.matchAll(/ok {3}(?:format|markdown)\b/g), ([line]) => line).sort(),
    ).toEqual(["ok   format", "ok   markdown"]);
    expect(readFileSync(join(dir, layerMap), "utf8")).toBe(map);
    expect(map.match(/^\| `(?:private|pipe)`.*$/gm)).toEqual([
      containingText("`Keep \\`<!-- -->`\\| literal.`<br>`Use one line per item.`"),
      containingText(message.replace("|", "\\|")),
    ]);
  });

  test("layers respect excludeFiles and independently match negated Oxlint globs", () => {
    const dir = repo({
      ".oxlintrc.json": withOverrides([
        { ...layerOverride(["src/lib/**"]), excludeFiles: ["./src/lib/excluded.js"] },
        layerOverride(["!src/**"]),
      ]),
      "src/lib/a.js": 'import "./excluded.js";\n',
      "src/lib/excluded.js": 'import "../../outside/b.js";\n',
      "outside/b.js": "export {};\n",
    });
    const result = run(dir, [bin("scaffolding"), "layers"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out.match(/ {2}L\d+ -->.*/g)).toEqual(["  L1 -->|1| L0", "  L2 -->|1| L1"]);
  });

  test.each([
    ["src/a.ts", true],
    ["src/a.astro", true],
    [".oxlintrc.json", true],
    [layerMap, true],
    ["docs/other.md", false],
  ])("layers selection for %s", (path, selected) => {
    const result = new ChangedStepSelector(new Set(["layers", "cycles"]), [], []).select({
      paths: new Set([path]),
      shellShebangs: new Set(),
      sourcedPaths: new Set(),
      since: "HEAD",
    });
    expect(result.steps.has("layers")).toBe(selected);
  });

  describe("tracked Markdown in the gate", () => {
    let dir: string;
    beforeAll(() => {
      const { markdown: _m, ...rest } = skip;
      dir = gate({ skip: rest });
      write(dir, { "record.md": "Body without a title.\n" });
      prepareGit(dir, ["add", "--", "record.md"]);
    });
    afterEach(() => write(dir, { "record.md": "Body without a title.\n" }));
    const check = () => run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });

    test("fails the Markdown step and prints its repair command once", () => {
      const result = check();
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain("record.md:1 error MD041");
      expect(result.out).toMatch(/failed in [\d.]+ s: markdown/);
      expect(result.out.split("\n").filter((line) => line === markdownRepair)).toEqual([
        markdownRepair,
      ]);
    });

    test("passes a clean Markdown file without a repair command", () => {
      write(dir, { "record.md": "# Body without a title.\n" });
      const result = check();
      expect(result).toEqual({ code: 0, out: withoutText(markdownRepair) });
    });
  });

  test("the gate accepts Markdown content folders and runs the Markdown step", () => {
    const { markdown: _m, ...rest } = skip;
    const dir = gate({ skip: rest, markdown: { content: ["articles"] } });
    write(dir, { "articles/post.md": "Body with <span>inline HTML</span>.\n" });
    prepareGit(dir, ["add", "--", "articles/post.md"]);
    const result = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(result.code, result.out).toBe(0);
  });

  describe("tracked shell code in the gate", () => {
    let dir: string;
    let env: Record<string, string>;
    beforeAll(() => {
      const { shell: _s, ...rest } = skip;
      dir = gate({ skip: rest });
      write(dir, { "script.sh": shellScript });
      prepareGit(dir, ["add", "--", "script.sh"]);
      env = { CHECK_LOCK: join(dir, ".lock"), ...shellcheckFixture(dir) };
    });
    afterEach(() => write(dir, { "script.sh": shellScript }));
    const check = () => run(dir, [bin("scaffolding"), "check"], env);

    test("fails the shell step and prints its repair command once", () => {
      const result = check();
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain("SC2034");
      expect(result.out).toMatch(/failed in [\d.]+ s: shell/);
      expect(result.out.split("\n").filter((line) => line === shellRepair)).toEqual([shellRepair]);
    });

    test("passes a clean shell script without a repair command", () => {
      write(dir, { "script.sh": "#!/bin/sh\necho ready\n" });
      const result = check();
      expect(result).toEqual({ code: 0, out: withoutText(shellRepair) });
    });
  });

  test("lint waits for a typecheck that runs Astro, whose content types it reads", () => {
    const { lint: _l, typecheck: _t, ...rest } = skip;
    // `bun --bun <name>` runs a script of that name: the stand-ins for astro check and eslint.
    const dir = gate(
      { skip: rest, typecheck: "typecheck" },
      { typecheck: "sleep 0.5; echo astro > synced.txt", eslint: "test -f synced.txt #" },
    );
    install(dir);
    write(dir, { ".oxlintrc.json": JSON.stringify(oxlintTemplate) });
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.out).toContain("ok   lint");
    expect(r.out).toContain("ok   oxlint");
    expect(r.code).toBe(0);
  });

  describe.each([
    {
      linter: "oxlint",
      id: "no-self-assign",
      finding: "eslint(no-self-assign)",
      broken: "let value = 0;\nvalue = value;\nconsole.log(value);\n",
    },
    {
      linter: "lint",
      id: "no-useless-assignment",
      finding: "no-useless-assignment",
      broken: "let value = 0;\nvalue = 1;\nconsole.log(value);\n",
    },
  ])("gate rule guides for $linter", ({ id, finding, broken }) => {
    let dir: string;
    const clean = "console.log(1);\n";
    beforeAll(() => {
      const { lint: _l, ...rest } = skip;
      dir = gate({ skip: rest });
      write(dir, {
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "eslint.config.js": 'export { default } from "@hackersandwizards/scaffolding/eslint";\n',
        "a.js": clean,
      });
      install(dir);
      symlinkSync(
        join(import.meta.dirname, "../node_modules/.bin"),
        join(dir, "node_modules/.bin"),
      );
    });
    afterEach(() => {
      write(dir, { "a.js": clean });
      rmSync(join(dir, "b.js"), { force: true });
    });
    const check = () => run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });

    test("prints one guide after a single finding", () => {
      write(dir, { "a.js": broken });
      const single = check();
      expect(single, single.out).toEqual({ code: 1, out: containingText(finding) });
      expectGuideAfter(single.out, id, finding);
    });

    test("prints one guide for two findings", () => {
      write(dir, { "a.js": broken, "b.js": broken });
      const double = check();
      expect(double.code, double.out).toBe(1);
      const beforeGuide = double.out.split("[guide]")[0];
      expect(beforeGuide.split(finding).length - 1).toBe(2);
      expectGuide(double.out, id);
    });

    test("prints no guide on a pass", () => {
      write(dir, { "b.js": clean });
      const green = check();
      expect(green, green.out).toEqual({ code: 0, out: withoutText("[guide] ") });
    });
  });

  test("runs the repository's steps in order and passes", () => {
    const dir = gate({ skip, check: ["mine", ["true", "true"]] }, { mine: "echo ran-mine" });
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.code).toBe(0);
    expect(r.out).toContain("ran-mine");
    expect(r.out).toContain("passed");
  });

  test("format, lint, oxlint and styles walk past a submodule, which its own repository checks", () => {
    const { format: _f, lint: _l, styles: _s, ...rest } = skip;
    const inner = repo({
      "bad.js": "const   unusedThing=1\n",
      "bad.css": "a{color:red}\n",
    });
    const dir = gate({ skip: { ...rest, spaces: "t" } });
    sh(dir, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", inner, "vendor/inner"]);
    const pkg = readPackage(dir);
    write(dir, {
      ".oxlintrc.json": readFileSync(
        join(import.meta.dirname, "../template/.oxlintrc.json"),
        "utf8",
      ),
      "package.json": `${JSON.stringify({ ...pkg, prettier: join(import.meta.dirname, "../config/prettier.js") }, null, 2)}\n`,
      "eslint.config.js": `export { default } from "${join(import.meta.dirname, "..", "config", "eslint.js")}";\n`,
      "stylelint.config.js": 'export default { rules: { "color-named": "never" } };\n',
      "ok.css": "a {\n  color: #f00;\n}\n",
    });
    install(dir);
    symlinkSync(join(import.meta.dirname, "../node_modules/.bin"), join(dir, "node_modules/.bin"));
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.out).not.toContain("vendor/inner");
    expect(r.code, r.out).toBe(0);
  });

  describe("environment files in the gate", () => {
    let dir: string;
    beforeAll(() => {
      const probe = `sh -c 'echo sh=\${SCAF_TEST_SECRET:-none}' && bun probe.ts && echo options=[$BUN_OPTIONS]`;
      dir = gate({ skip, check: ["check:probe"] }, { "check:probe": probe });
      write(dir, {
        ".env": "SCAF_TEST_SECRET=x\n",
        "probe.ts": 'console.log(`bun=${process.env.SCAF_TEST_SECRET ?? "none"}`);\n',
      });
    });
    // The parent gate hands its own BUN_OPTIONS down; each run here starts without it.
    const { BUN_OPTIONS: _, ...bare } = process.env;
    const plain = (cmd: string, args: string[]) =>
      spawnSync(cmd, args, {
        cwd: dir,
        env: { ...bare, CHECK_LOCK: join(dir, ".lock") },
        encoding: "utf8",
      });

    test("direct Bun invocation loads the fixture environment file", () => {
      expect(plain(process.execPath, ["probe.ts"]).stdout).toContain("bun=x");
    });
    test.each([
      ["Bun", process.execPath, ["--no-env-file", bin("scaffolding"), "check"]],
      ["the command", bin("scaffolding"), ["check"]],
      ["portable sh", "/bin/sh", [bin("scaffolding"), "check"]],
    ])("keeps the environment file out of a gate invoked through %s", (_, command, args) => {
      const r = plain(command, args);
      const out = `${r.stdout}${r.stderr}`;
      expect(out).toContain("sh=none");
      expect(out).toContain("bun=none");
      // Once, though the gate re-runs itself under check-lock.
      expect(out).toContain("options=[--no-env-file]\n");
      expect(r.status).toBe(0);
    });

    test.each(["scaffolding", "check-staged"])(
      "%s rejects Bun's default env-file loading",
      (name) => {
        const loaded = plain(process.execPath, [bin(name), "check"]);
        expect(loaded.status).toBe(2);
        expect(loaded.stderr).toContain("--no-env-file");
      },
    );
  });

  test("--changed adds local mappings to the defaults and recognizes shared configuration", () => {
    const changed = { "docs/**": ["check:docs"], "src/**": ["check:src"] };
    const dir = gate(
      { skip, changed, check: [["check:docs", "check:src"]] },
      { "check:docs": "echo docs-ran", "check:src": "echo src-ran" },
    );
    // The lock outside the checkout: an untracked file there is a changed path.
    const lock = { CHECK_LOCK: join(temp(), "lock") };
    write(dir, { "docs/a.md": "a\n" });
    const mapped = run(dir, [bin("scaffolding"), "check", "--changed"], lock);
    expect(mapped.out).toContain("docs-ran");
    expect(mapped.out).not.toContain("src-ran");
    expect(mapped.out).toContain("[scaffolding] skipped check:src: no changed path maps to it");
    expect(mapped.code).toBe(0);
    // A file every step reads runs every step too.
    write(dir, { "bunfig.toml": "\n" });
    expect(run(dir, [bin("scaffolding"), "check", "--changed"], lock).out).toContain("src-ran");
  });

  test.each([
    {
      path: "docs/guide.md",
      text: "# Guide\n",
      step: "markdown",
      skipped: "shell",
      why: 'matches "docs/guide.md"',
    },
    {
      path: "scripts/.shellcheckrc",
      text: "# Defaults.\n",
      step: "shell",
      skipped: "markdown",
      why: 'matches "scripts/.shellcheckrc"',
    },
    {
      path: "scripts/script.bash",
      text: "#!/bin/bash\ntrue\n",
      step: "shell",
      skipped: "markdown",
      why: 'matches "scripts/script.bash"',
    },
    {
      path: "scripts/tool",
      text: "#!/usr/bin/env --split-string dash\ntrue\n",
      step: "shell",
      skipped: "markdown",
      why: 'matches shell shebang in "scripts/tool"',
    },
  ])("--changed selects the matching linter for $path", ({ path, text, step, skipped, why }) => {
    const { shell: _s, markdown: _m, ...rest } = skip;
    const dir = gate({ skip: rest });
    write(dir, { [path]: text });
    const r = run(dir, [bin("scaffolding"), "check", "--changed"], {
      CHECK_LOCK: join(temp(), "lock"),
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`selected ${step}: ${why}`);
    expect(r.out).toContain(`skipped ${skipped}: no changed path maps to it`);
  });

  test("--changed reads the removed shell shebang from the base of a pushed range", () => {
    const { shell: _s, markdown: _m, ...rest } = skip;
    const dir = gate({ skip: rest });
    write(dir, { "bin/tool": "#!/bin/ksh\ntrue\n" });
    prepareGit(dir, ["add", "--", "bin/tool"]);
    prepareGit(dir, ["commit", "-qm", "add script", "--", "bin/tool"]);
    const old = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
    prepareGit(dir, ["rm", "-q", "--", "bin/tool"]);
    prepareGit(dir, ["commit", "-qm", "remove script", "--", "bin/tool"]);
    const tip = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
    const r = run(dir, [bin("scaffolding"), "check", "--changed", `${old}..${tip}`], {
      CHECK_LOCK: join(temp(), "lock"),
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('selected shell: matches shell shebang in "bin/tool"');
    expect(r.out).toContain("skipped markdown: no changed path maps to it");
  });

  describe("--changed when a sourced tracked file changes", () => {
    let local: ReturnType<typeof run>, pushed: ReturnType<typeof run>;
    beforeAll(async () => {
      const { shell: _s, ...rest } = skip;
      const dir = gate({ skip: rest });
      write(dir, {
        "scripts/main.sh": '#!/bin/sh\n. ./lib/common.inc\nprintf "%s\\n" "$value"\n',
        "lib/common.inc": "value=before\n",
      });
      prepareGit(dir, ["add", "--", "scripts/main.sh", "lib/common.inc"]);
      prepareGit(dir, ["commit", "-qm", "add source", "--", "scripts/main.sh", "lib/common.inc"]);
      const base = prepareGit(dir, ["rev-parse", "HEAD"]);
      const env = { CHECK_LOCK: join(temp(), "lock"), ...(await realShellcheckFixture(dir)) };
      write(dir, { "lib/common.inc": "value=after\n" });
      local = run(dir, [bin("scaffolding"), "check", "--changed"], env);
      rmSync(join(dir, "lib/common.inc"));
      write(dir, { "scripts/main.sh": "#!/bin/sh\ntrue\n" });
      prepareGit(dir, ["add", "--", "scripts/main.sh", "lib/common.inc"]);
      prepareGit(dir, [
        "commit",
        "-qm",
        "remove source",
        "--",
        "scripts/main.sh",
        "lib/common.inc",
      ]);
      pushed = run(dir, [bin("scaffolding"), "check", "--changed", `${base}..HEAD`], env);
    });

    test("selects shell after an edit to the sourced file", () => {
      expect(local, local.out).toEqual({
        code: 0,
        out: containingText('selected shell: sources "lib/common.inc"'),
      });
    });
    test("selects shell when a push removes the sourced file and its reference", () => {
      expect(pushed, pushed.out).toEqual({
        code: 0,
        out: containingText('selected shell: sources "lib/common.inc"'),
      });
    });
  });

  test.each([
    ["template/.githooks/pre-push", "#!/bin/sh\ntrue\n", []],
    ["template/guide.md", "# Guide\n", []],
    ["template/.githooks/pre-push", "#!/bin/sh\ntrue\n", ["shell"]],
    ["template/guide.md", "# Guide\n", ["markdown"]],
    ["template/guide.md", "# Guide\n", ["shell", "markdown"]],
  ] as const)("--changed preserves tests for %s (%#)", (path, contents, skipped) => {
    const { shell: _s, markdown: _m, test: _t, ...rest } = skip;
    const dir = gate(
      {
        skip: { ...rest, ...Object.fromEntries(skipped.map((step) => [step, "fixture"])) },
        test: "probe",
      },
      { probe: "echo tests-ran" },
    );
    const old = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
    write(dir, { [path]: contents });
    prepareGit(dir, ["add", "--", path]);
    prepareGit(dir, ["commit", "-qm", "change one file", "--", path]);
    const r = run(dir, [bin("scaffolding"), "check", "--changed", `${old}..HEAD`], {
      CHECK_LOCK: join(temp(), "lock"),
      ...shellcheckFixture(dir),
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("tests-ran");
    expect(
      Array.from(r.out.matchAll(/skipped (?:shell|markdown): fixture/g), ([line]) => line).sort(),
    ).toEqual(skipped.map((step) => `skipped ${step}: fixture`).sort());
  });

  describe.each([
    ["full", ["check"]],
    ["changed", ["check", "--changed"]],
  ])("%s gate configuration validation", (_, args) => {
    test.each([
      [
        { changed: { "docs/**": "check:docs" } },
        'scaffolding.changed["docs/**"] must be an array of step names to select on a match. Set it to a non-empty array of registered gate steps in package.json.',
      ],
      [
        { changed: { "docs/**": [] } },
        'scaffolding.changed["docs/**"] is an empty list and selects no steps. Add a registered gate step to the list in package.json or remove the mapping.',
      ],
      [
        { changed: { "docs/**": ["check:dosc"] } },
        'scaffolding.changed["docs/**"] refers to check:dosc, which is not registered for this gate. Replace it with a registered step name in package.json or remove the mapping.',
      ],
      [
        { changed: { "docs/{md": ["check:docs"] } },
        'scaffolding.changed["docs/{md"] cannot match changed paths because its glob is invalid. Replace the key in package.json with a valid repository-relative glob such as src/**.',
      ],
      [
        { fullOnly: { "check:typo": "builds output" } },
        "scaffolding.fullOnly cannot defer check:typo. In package.json, use test or a check:<name> step already listed in scaffolding.check, or remove the entry.",
      ],
      [
        { fullOnly: { "check:docs": " " } },
        "scaffolding.fullOnly.check:docs has no valid reason for deferring the step. Set it to a non-blank string in package.json.",
      ],
    ])("validates path mappings and full-only declarations (%j)", (config, message) => {
      const dir = gate({ skip, check: ["check:docs"], ...config });
      const lock = { CHECK_LOCK: join(temp(), "lock") };
      const result = run(dir, [bin("scaffolding"), ...args], lock);
      expect(result.out).toContain(message);
      expect(result.code).toBe(1);
    });
  });

  test("--changed runs unscoped local checks on rules and skill prose", () => {
    const lock = { CHECK_LOCK: join(temp(), "lock") };
    const steps = { check: ["check:src"] };
    const scripts = { "check:src": "echo src-ran" };
    const bare = gate({ skip, ...steps }, scripts);
    write(bare, {
      ".claude/rules/r.md": "r\n",
      ".claude/skills/s/SKILL.md": "s\n",
      ".claude/skills/s/agents/a.yaml": "a\n",
    });
    const quick = run(bare, [bin("scaffolding"), "check", "--changed"], lock);
    expect(quick).toEqual({
      code: 0,
      out: containingText("selected check:src: no path scope configured"),
    });
    expect(quick.out).toContain("src-ran");
    write(bare, { ".claude/skills/s/x.json": "{}\n" });
    const skillData = run(bare, [bin("scaffolding"), "check", "--changed"], lock);
    expect(skillData).toEqual({ code: 0, out: withoutText("all fast steps run") });
    write(bare, { ".claude/local.json": "{}\n" });
    expect(run(bare, [bin("scaffolding"), "check", "--changed"], lock).out).toContain(
      '".claude/local.json" matches no path glob: all fast steps run',
    );
    const own = gate({ skip, ...steps, changed: { ".claude/**": ["check:src"] } }, scripts);
    write(own, { ".claude/rules/r.md": "r\n" });
    expect(run(own, [bin("scaffolding"), "check", "--changed"], lock).out).toContain(
      'selected check:src: matches ".claude/rules/r.md"',
    );
  });

  describe("--changed selects shared steps across pushed ranges", () => {
    type Outcome = ReturnType<typeof run>;
    const results = new Map<string, Outcome>();
    let full: Outcome;
    beforeAll(() => {
      const { lint: _lint, typecheck: _typecheck, test: _test, catalog: _catalog, ...rest } = skip;
      const dir = gate(
        {
          skip: rest,
          typecheck: "typecheck",
          test: "test",
          check: ["check:preview"],
          changed: { "docs/**": ["check:preview"], "docs/lint.md": ["lint"] },
          fullOnly: { "check:preview": "builds a preview" },
        },
        {
          eslint: "test -f synced.txt && echo lint-ran #",
          typecheck: "sleep 0.1; echo astro > synced.txt",
          test: "echo test-ran",
          build: "echo catalog-ran",
          "check:preview": "echo preview-ran",
        },
      );
      install(dir);
      write(dir, {
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "tsconfig.json": '{"include":["src/**/*.ts"]}',
      });
      const lock = { CHECK_LOCK: join(temp(), "lock") };
      const git = (...args: string[]) => prepareGit(dir, args).trim();
      const commit = (...paths: string[]) => {
        git("add", "--", ...paths);
        git("commit", "-qm", "fixture", "--", ...paths);
        return git("rev-parse", "HEAD");
      };
      const base = git("rev-parse", "HEAD");
      write(dir, { "docs/a.md": "a\n" });
      const docs = commit("docs/a.md");
      const docsRange = `${base}..${docs}`;
      const changed = (scenario: string, ...ranges: string[]) => {
        // Each scenario selects afresh: on one tree, the record of green steps would skip what an
        // earlier scenario's run already passed.
        rmSync(join(dir, "node_modules/.cache/scaffolding/green"), {
          recursive: true,
          force: true,
        });
        results.set(
          scenario,
          run(dir, [bin("scaffolding"), "check", "--changed", ...ranges], lock),
        );
      };
      changed("prose", docsRange);

      write(dir, { "docs/lint.md": "lint\n" });
      const lint = commit("docs/lint.md");
      changed("lint", `${docs}..${lint}`);

      write(dir, { "src/a.ts": "export {};\n", "src/b.ts": "export {};\n" });
      const source = commit("src/a.ts", "src/b.ts");
      changed("union", docsRange, `${lint}..${source}`);

      git("mv", "src/a.ts", "docs/renamed.md");
      git("commit", "-qm", "rename fixture", "--", "src/a.ts", "docs/renamed.md");
      const rename = git("rev-parse", "HEAD");
      changed("rename", `${source}..${rename}`);
      renameSync(join(dir, "src/b.ts"), join(dir, "node_modules/deleted.ts"));
      const deleted = commit("src/b.ts");
      changed("deletion", `${rename}..${deleted}`);

      write(dir, { "docs/yarn.lock": "" });
      const lockfile = commit("docs/yarn.lock");
      changed("lockfile", `${deleted}..${lockfile}`);
      changed("new branch", `${"0".repeat(40)}..${docs}`);
      changed("absent base commit", `${"1".repeat(40)}..${docs}`);
      changed("non-fast-forward", `${source}..${docs}`);

      const pkg = readPackage(dir);
      write(dir, {
        "package.json": JSON.stringify({
          ...pkg,
          scaffolding: {
            ...pkg.scaffolding,
            fullOnly: { ...pkg.scaffolding?.fullOnly, test: "launches Chrome" },
          },
        }),
      });
      changed("full-only test", `${lint}..${source}`);
      full = run(dir, [bin("scaffolding"), "check"], lock);
    }, limit(20_000));

    const rangeMessages =
      /skipped (?:lint|test): no changed path maps to it|selected typecheck: Astro lint needs generated types|(?:3|2) paths since|selected lint: matches "src\/a\.ts"|selected test: matches "src\/b\.ts"|is a shared configuration path|starts a new branch|starts at a commit this clone lacks|is not a verifiable fast-forward|deferred test: launches Chrome|(?:lint|test)-ran/g;
    test.each([
      [
        "prose",
        ["skipped lint: no changed path maps to it", "skipped test: no changed path maps to it"],
      ],
      [
        "lint",
        [
          "lint-ran",
          "selected typecheck: Astro lint needs generated types",
          "skipped test: no changed path maps to it",
        ],
      ],
      ["union", ["3 paths since", 'selected lint: matches "src/a.ts"', "lint-ran", "test-ran"]],
      ["rename", ["2 paths since", 'selected lint: matches "src/a.ts"', "lint-ran", "test-ran"]],
      ["deletion", ['selected test: matches "src/b.ts"', "lint-ran", "test-ran"]],
      ["lockfile", ["is a shared configuration path", "lint-ran", "test-ran"]],
      ["new branch", ["starts a new branch", "lint-ran", "test-ran"]],
      ["absent base commit", ["starts at a commit this clone lacks", "lint-ran", "test-ran"]],
      ["non-fast-forward", ["is not a verifiable fast-forward", "lint-ran", "test-ran"]],
      [
        "full-only test",
        [
          "2 paths since",
          'selected lint: matches "src/a.ts"',
          "deferred test: launches Chrome",
          "lint-ran",
        ],
      ],
    ] as const)("selects the steps for %s", (scenario, messages) => {
      const result = results.get(scenario);
      assert(result, `the gate result for ${scenario}`);
      expect(result.code, result.out).toBe(0);
      expect(new Set(result.out.match(rangeMessages)), result.out).toEqual(new Set(messages));
      expect(result.out).not.toMatch(/(?:catalog|preview)-ran/);
      expect(result.out).toContain("deferred catalog: builds the catalog");
      expect(result.out).toContain("deferred check:preview: builds a preview");
    });

    test("runs all three deferred steps in the full gate", () => {
      expect(full.code, full.out).toBe(0);
      const ran = full.out.match(/(?:catalog|preview|test)-ran/g);
      assert(ran, full.out);
      expect(ran.sort()).toEqual(["catalog-ran", "preview-ran", "test-ran"]);
    });
  });

  describe("a push checks the pushed range", () => {
    type Outcome = ReturnType<typeof run>;
    let first: Outcome,
      hub: Outcome,
      docs: Outcome,
      reflog: Outcome,
      code: Outcome,
      rules: Outcome,
      lacks: Outcome,
      tag: Outcome;
    let firstRefs: string,
      expectedFirstRefs: string,
      reflogRefs: string,
      expectedReflogRefs: string;
    beforeAll(() => {
      const remote = temp();
      sh(remote, ["init", "-q", "--bare"]);
      const dir = gate(
        {
          skip,
          changed: { "docs/**": ["check:docs"], "src/**": ["check:src"] },
          check: [["check:docs", "check:src"]],
        },
        {
          check: `bun --no-env-file ${JSON.stringify(bin("scaffolding"))} check`,
          // Keeps the refs it was handed, takes the hook's arguments, and passes.
          "check-confidential": "sh -c 'cat > \"$REFS_LOG\"' sh",
          scaffolding: `bun --no-env-file ${JSON.stringify(bin("scaffolding"))}`,
          "check:docs": "echo docs-ran",
          "check:src": "echo src-ran",
        },
      );
      mkdirSync(join(dir, "node_modules"));
      const refs = join(temp(), "refs");
      const env = {
        ...process.env,
        SCAFFOLDING_LOAD: "0",
        CHECK_LOCK: join(temp(), "lock"),
        REFS_LOG: refs,
      };
      const hooks = join(import.meta.dirname, "..", "template/.githooks");
      const commit = (cwd: string, files: Record<string, string>) => {
        write(cwd, files);
        sh(cwd, ["add", ...Object.keys(files)]);
        sh(cwd, ["commit", "-qm", "c"]);
      };
      const push = (cwd: string, ref: string) => {
        const r = spawnSync("git", ["-c", `core.hooksPath=${hooks}`, "push", "-q", remote, ref], {
          cwd,
          env,
          encoding: "utf8",
        });
        return { code: r.status, out: `${r.stdout}${r.stderr}` };
      };
      commit(dir, { "docs/a.md": "a\n" });
      first = push(dir, "HEAD:refs/heads/main");
      const head = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
      firstRefs = readFileSync(refs, "utf8");
      expectedFirstRefs = `HEAD ${head} refs/heads/main ${"0".repeat(40)}\n`;
      // Rules and skill prose run the quick steps alone, whatever else the working tree holds.
      commit(dir, { ".claude/rules/r.md": "r\n", ".claude/skills/s/SKILL.md": "s\n" });
      write(dir, { "other.txt": "another session's file\n" });
      hub = push(dir, "HEAD:refs/heads/main");
      commit(dir, { "docs/b.md": "b\n" });
      docs = push(dir, "HEAD:refs/heads/main");
      const previous = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
      write(dir, { "docs/reflog.md": "reflog\n" });
      prepareGit(dir, ["add", "--", "docs/reflog.md"]);
      prepareCommand(dir, ["git", "commit", "-qm", "dated target", "--", "docs/reflog.md"], {
        ...process.env,
        GIT_COMMITTER_DATE: new Date(Date.now() - 172_800_000).toISOString(),
      });
      const target = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
      commit(dir, { "src/later.ts": "export {};\n" });
      reflog = push(dir, "HEAD@{1 day ago}:refs/heads/main");
      reflogRefs = readFileSync(refs, "utf8");
      expectedReflogRefs = `HEAD@{1 day ago} ${target} refs/heads/main ${previous}\n`;
      // From a detached linked worktree, which has no upstream, the range is still the pushed one.
      const tree = join(temp(), "tree");
      sh(dir, ["worktree", "add", "-q", "--detach", tree]);
      mkdirSync(join(tree, "node_modules"));
      commit(tree, { "src/a.ts": "export {};\n" });
      code = push(tree, "HEAD:refs/heads/main");
      commit(tree, { ".claude/rules/s.md": "s\n" });
      rules = push(tree, "HEAD:refs/heads/main");
      // A remote tip this clone lacks runs all fast steps.
      lacks = run(dir, [bin("scaffolding"), "check", "--changed", `${"1".repeat(40)}..HEAD`], env);
      // A tag carries no branch and requires no branch gate.
      sh(dir, ["tag", "v1"]);
      tag = push(dir, "refs/tags/v1");
    }, limit(60_000));

    test("runs all fast steps for a new branch and sends the branch's refs to the scan", () => {
      expect(first.code, first.out).toBe(0);
      expect(first.out).toContain("starts a new branch: all fast steps run");
      expect(first.out).toContain("src-ran");
      expect(firstRefs).toBe(expectedFirstRefs);
    });

    test("skips both mapped checks on rules and skill prose despite working tree changes", () => {
      expect(hub.code, hub.out).toBe(0);
      expect(hub.out).toContain("[scaffolding] skipped check:src: no changed path maps to it");
      expect(hub.out).toContain("[scaffolding] skipped check:docs: no changed path maps to it");
    });

    test("runs the docs check alone for a path mapped to it", () => {
      expect(docs.out).toContain("docs-ran");
      expect(docs.out).not.toContain("src-ran");
    });

    test("checks and passes on the refs of a reflog-selected commit", () => {
      expect(reflog.code, reflog.out).toBe(0);
      expect(reflog.out).not.toContain("src-ran");
      expect(reflog.out).toContain('selected check:docs: matches "docs/reflog.md"');
      expect(reflogRefs).toBe(expectedReflogRefs);
    });

    test("uses the pushed range from a detached linked worktree", () => {
      expect(code.out).toContain('selected check:src: matches "src/a.ts"');
      expect(code.out).toContain("src-ran");
    });

    test("skips the source check for a rules-only push from a detached worktree", () => {
      expect(rules.out).toContain("skipped check:src");
    });

    test("runs all fast steps if the base commit is absent", () => {
      expect(lacks.out).toContain("starts at a commit this clone lacks: all fast steps run");
    });

    test("pushes a tag without running the branch gate", () => {
      expect(tag, tag.out).toEqual({ code: 0, out: withoutText("check:src") });
    });
  });

  // git hands a hook in a linked worktree GIT_DIR, and every git a test of the gate ran in its own
  // repository then wrote into the pushing one: config, refs and HEAD.
  test(
    "a push from a linked worktree runs the gate without git's GIT_DIR",
    () => {
      const remote = temp();
      sh(remote, ["init", "-q", "--bare"]);
      const dir = gate(
        { skip, check: ["check:env"] },
        {
          check: `bun --no-env-file ${JSON.stringify(bin("scaffolding"))} check`,
          "check-confidential": "sh -c 'cat > /dev/null' sh",
          scaffolding: `bun --no-env-file ${JSON.stringify(bin("scaffolding"))}`,
          "check:env": 'printf "%s" "${GIT_DIR-unset}" > "$ENV_LOG"',
        },
      );
      mkdirSync(join(dir, "node_modules"));
      sh(dir, ["add", "-A"]);
      sh(dir, ["commit", "-qm", "gate"]);
      const tree = join(temp(), "tree");
      sh(dir, ["worktree", "add", "-q", "--detach", tree]);
      mkdirSync(join(tree, "node_modules"));
      const log = join(temp(), "env");
      const hooks = join(import.meta.dirname, "..", "template/.githooks");
      const push = spawnSync(
        "git",
        ["-c", `core.hooksPath=${hooks}`, "push", "-q", remote, "HEAD:refs/heads/main"],
        {
          cwd: tree,
          env: {
            ...process.env,
            SCAFFOLDING_LOAD: "0",
            CHECK_LOCK: join(temp(), "lock"),
            ENV_LOG: log,
          },
          encoding: "utf8",
        },
      );
      expect(push.status).toBe(0);
      expect(readFileSync(log, "utf8")).toBe("unset");
    },
    limit(30_000),
  );

  test("a failing step fails the gate and stops the later ones", () => {
    const dir = gate({ skip, check: ["false", "echo never-ran"] });
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.code).toBe(1);
    expect(r.out).toContain("FAIL false");
    expect(r.out).not.toContain("never-ran");
  });

  test("a step is reported when it ends, and the verdict names the red ones in order", () => {
    const dir = gate(
      { skip, check: [["check:slow", "check:fast", "check:also"]] },
      { "check:slow": "sleep 2; echo slow-done", "check:fast": "exit 1", "check:also": "exit 1" },
    );
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.code).toBe(1);
    expect(r.out.indexOf("FAIL check:fast")).toBeLessThan(r.out.indexOf("slow-done"));
    expect(r.out).toMatch(/\[scaffolding\] failed in [\d.]+ s: check:fast, check:also\n/);
  });

  describe("the gate's concurrency limit", () => {
    let dir: string;
    beforeAll(() => {
      // Each step fails where three run at once.
      const body = (me: string) =>
        `touch ${me}.on; sleep 0.5; n=$(ls *.on | wc -l); rm ${me}.on; test $n -le 2`;
      dir = gate(
        { skip, check: [["check:a", "check:b", "check:c", "check:limit"]] },
        {
          "check:a": body("a"),
          "check:b": body("b"),
          "check:c": body("c"),
          "check:limit": "echo limit=$SCAFFOLDING_TEST_TIMEOUT_MS",
        },
      );
    });
    test(
      "above one waiting process per core runs two steps at a time",
      () => {
        const loaded = run(dir, [bin("scaffolding"), "check"], {
          CHECK_LOCK: join(dir, ".lock"),
          SCAFFOLDING_LOAD: "99999",
        });
        // The per-test limit stretches by load per core, ten times at most.
        expect(loaded.code, loaded.out).toBe(0);
        expect(loaded.out).toMatch(
          /load 99999 on \d+ cores: test and catalog run one after another, the repository's steps 2 at a time/,
        );
        expect(loaded.out).toContain("limit=50000");
      },
      limit(40_000),
    );
    test(
      "at idle starts all steps together and uses the default test timeout",
      () => {
        const idle = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
        expect(idle.out).not.toContain("at a time");
        expect(idle.out).toContain("limit=5000\n");
        expect(idle.code).toBe(1);
      },
      limit(40_000),
    );
  });

  test(
    "a signal to the outer runner ends the steps, names them, and frees the lock",
    async () => {
      const dir = gate(
        { skip, check: [["check:fast", "check:slow"]] },
        { "check:fast": "echo fast-said; exit 1", "check:slow": "sleep 5; touch slow-done" },
      );
      const lock = join(dir, ".lock");
      const gateRun = Bun.spawn([process.execPath, "--no-env-file", bin("scaffolding"), "check"], {
        cwd: dir,
        env: { ...process.env, CHECK_LOCK: lock, SCAFFOLDING_LOAD: "0" },
        stderr: "pipe",
        stdout: "pipe",
      });
      await until(() => fileReady(lock, (text) => text.length > 0), `the gate's lock at ${lock}`);
      await Bun.sleep(1_000);
      gateRun.kill("SIGTERM");
      const code = await gateRun.exited;
      const out = `${await new Response(gateRun.stdout).text()}${await new Response(gateRun.stderr).text()}`;
      expect(code).not.toBe(0);
      expect(out.match(/fast-said|FAIL check:fast|stopped check:slow by SIGTERM/g)).toEqual([
        "fast-said",
        "FAIL check:fast",
        "stopped check:slow by SIGTERM",
      ]);
      expect(existsSync(lock)).toBe(false);
      await Bun.sleep(5_000);
      expect(existsSync(join(dir, "slow-done"))).toBe(false);
    },
    limit(40_000),
  );

  test(
    "Ctrl-C, a SIGINT to the terminal's whole group, stops the steps once and names them",
    async () => {
      const dir = gate(
        { skip, check: [["check:fast", "check:slow"]] },
        { "check:fast": "echo fast-said; exit 1", "check:slow": "sleep 5; touch slow-done" },
      );
      const lock = join(dir, ".lock");
      // Its own group stands in for the terminal's foreground group.
      const gateRun = spawn(process.execPath, ["--no-env-file", bin("scaffolding"), "check"], {
        cwd: dir,
        env: { ...process.env, CHECK_LOCK: lock, SCAFFOLDING_LOAD: "0" },
        detached: true,
      });
      let out = "";
      gateRun.stdout.on("data", (d) => (out += d));
      gateRun.stderr.on("data", (d) => (out += d));
      await until(() => fileReady(lock, (text) => text.length > 0), `the gate's lock at ${lock}`);
      await Bun.sleep(1_000);
      process.kill(-defined(gateRun.pid, "the gate process pid"), "SIGINT");
      await new Promise((done) => gateRun.on("close", done));
      expect(out).toContain(
        "stopped check:slow by SIGINT because the gate was interrupted. Check any step output above, then rerun the same scaffolding check once the interruption is resolved.",
      );
      expect(existsSync(lock)).toBe(false);
    },
    limit(40_000),
  );

  test.each(["INT", "KILL"])("reports FAIL when only a step receives SIG%s", (signal) => {
    const step = `echo step-output; kill -s ${signal} "$$"`;
    const dir = gate({ skip, check: [step] });
    const result = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/^step-output$/m);
    expect(result.out).toMatch(
      /^\[scaffolding\] FAIL echo step-output; kill -s .+ \d+\.\d s\. Review the output above or look up the step in package\.json and scaffolding's docs\/gate\.md, then fix the failure and rerun the same scaffolding check\.$/m,
    );
    expect(result.out).not.toMatch(/^\[scaffolding\] stopped /m);
  });

  test("a repository pinning puppeteer-core gets Chrome installed once, before the steps", () => {
    const dir = gate(
      { skip, check: [["check:a", "check:b"]] },
      { "check:a": "cat calls.txt", "check:b": "cat calls.txt" },
    );
    write(dir, {
      "node_modules/puppeteer-core/internal/revisions.js":
        'exports.PUPPETEER_REVISIONS = { chrome: "1.2.3" };\n',
      "fake/bunx": '#!/bin/sh\necho "install $*" >> calls.txt\necho /nowhere/chrome\n',
    });
    chmodSync(join(dir, "fake/bunx"), 0o755);
    const r = run(dir, [bin("scaffolding"), "check"], {
      CHECK_LOCK: join(dir, ".lock"),
      PATH: `${join(dir, "fake")}:${process.env.PATH}`,
      PUPPETEER_CACHE_DIR: join(dir, "cache"),
    });
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, "calls.txt"), "utf8").match(/chrome@1\.2\.3/g)).toHaveLength(1);
  });

  test("a package path holding a space runs every bin step", () => {
    const home = join(temp(), "with space");
    for (const folder of ["bin", "lib", "config", "template/.githooks"])
      cpSync(join(import.meta.dirname, "..", folder), join(home, folder), { recursive: true });
    symlinkSync(join(import.meta.dirname, "../node_modules"), join(home, "node_modules"));
    const dir = gate({ skip });
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", join(home, "bin/scaffolding.ts"), "check"],
      {
        cwd: dir,
        env: { ...process.env, CHECK_LOCK: join(dir, ".lock"), SCAFFOLDING_LOAD: "0" },
        encoding: "utf8",
      },
    );
    expect(`${r.stdout}${r.stderr}`).toContain("ok   spaces");
    expect(r.status).toBe(0);
  });

  describe("a gate pinning brand needs retired inputs", () => {
    // A local pin: a github: one downloads brand on every install the gate runs.
    const pin = { devDependencies: { "@hackersandwizards/brand": "file:brand" } };
    const branded = (scaffolding: object, scripts: Record<string, string> = {}) => {
      const dir = gate(scaffolding, scripts, pin);
      write(dir, { "brand/package.json": '{"name":"@hackersandwizards/brand","version":"1.0.0"}' });
      return dir;
    };
    const lock = (d: string) => ({ CHECK_LOCK: join(d, ".lock") });
    const noScans = { ...skip, colours: "fixture", copies: "fixture", elements: "fixture" };
    const pinned = [
      {
        scenario: "no retired inputs",
        config: { skip: noScans },
        scripts: {},
        code: 1,
        report: /declare scaffolding\.brand\.retired/,
      },
      {
        scenario: "valid skip reason",
        config: { skip: { ...noScans, retired: "brand only in tests" } },
        scripts: {},
        code: 0,
        report: /passed/,
      },
      {
        scenario: "blank skip reason",
        config: { skip: { ...noScans, retired: " " } },
        scripts: {},
        code: 1,
        report: /declare scaffolding\.brand\.retired/,
      },
    ] as const;
    test.each(pinned)(
      "required retired scan with $scenario",
      ({ config, scripts, code, report }) => {
        const dir = branded(config, scripts);
        expect(run(dir, [bin("scaffolding"), "check"], lock(dir))).toEqual({
          code,
          out: matchingText(report),
        });
      },
    );

    test("uses the local retired check in place of the shared scan", () => {
      const dir = branded(
        { skip: noScans, check: [["check:retired", "true"]] },
        { "check:retired": "echo ran-retired" },
      );
      const result = run(dir, [bin("scaffolding"), "check"], lock(dir));
      expect(result.code, result.out).toBe(0);
      expect(result.out).toContain("retired uses local check:retired");
      expect(result.out).toContain("ran-retired");
    });

    test("rejects skip.retired if the repository does not pin brand", () => {
      const unpinned = gate({ skip: { ...skip, retired: "brand only in tests" } });
      expect(run(unpinned, [bin("scaffolding"), "check"], lock(unpinned)).out).toContain(
        "scaffolding.skip cannot skip retired because it is not a skippable shared step. Remove the entry from package.json or use a documented skip key from scaffolding's docs/gate.md.",
      );
    });
  });

  test.each([
    [{ server: { command: "true" } }, [], "server"],
    [{ brand: { retired: ["dist"] } }, ["retired"], "brand.retired"],
    [
      { brand: { elements: "server" }, server: { command: "true" } },
      ["elements", "links"],
      "brand.elements",
    ],
    [{ brand: { directory: "site" } }, ["colours", "elements"], "brand.directory"],
    [{ server: { command: "true" }, linkSkips: ["/catalog"] }, ["links"], "linkSkips"],
  ] as const)("rejects unused gate configuration %#", (config, local, key) => {
    const replacements = local.map((step): string => `check:${step}`);
    const skips = Object.fromEntries(
      ["colours", "copies", "retired", "elements"]
        .filter((step) => !replacements.includes(`check:${step}`))
        .map((step) => [step, "fixture"]),
    );
    const dir = gate(
      { skip: { ...skip, ...skips }, check: replacements, ...config },
      Object.fromEntries(replacements.map((step) => [step, "true"])),
      { devDependencies: { "@hackersandwizards/brand": "file:brand" } },
    );
    write(dir, { "brand/package.json": '{"name":"@hackersandwizards/brand","version":"1.0.0"}' });
    const result = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(result.out).toContain(
      `scaffolding.${key} has no effect with the configured steps. Remove it from package.json or enable a step that uses it as described in scaffolding's docs/gate.md.`,
    );
    expect(result.code).toBe(1);
  });

  const scans = [
    {
      name: "colours",
      command: "cd site && brand-colours",
      predicate: '[ "$#" = 0 ] && test -f paint.css',
      input: "site/paint.css",
      arg: "paint.css",
      brand: { directory: "site" },
    },
    {
      name: "copies",
      command: "brand-copies",
      predicate: '[ "$#" = 0 ] && test -f mark.svg',
      input: "mark.svg",
      arg: "mark.svg",
      brand: {},
    },
    {
      name: "retired",
      command: "brand-retired site/dist 'more output'",
      predicate: '[ "$*" = "site/dist more output" ] && [ "$#" = 2 ] && test -f "$2/page.html"',
      input: "more output/page.html",
      arg: "more output/page.html",
      brand: { retired: ["site/dist", "more output"] },
    },
    {
      name: "elements",
      command: "cd site && brand-elements",
      predicate: '[ "$#" = 0 ] && test -f brand-elements.json',
      input: "site/brand-elements.json",
      arg: "brand-elements.json",
      brand: { directory: "site" },
    },
  ];
  describe.each(
    scans.flatMap((scan) => [
      { ...scan, local: [`check:${scan.name}`], step: `check:${scan.name}`, brand: {} },
      { ...scan, local: [], step: scan.name },
    ]),
  )(
    "$step uses its pinned brand bin",
    ({ name, command, predicate, input, arg, brand, local, step }) => {
      let dir: string;
      beforeAll(() => {
        const skips = {
          ...skip,
          ...Object.fromEntries(
            ["colours", "copies", "retired", "elements"]
              .filter((other) => other !== name)
              .map((other) => [other, "fixture checks one scan"]),
          ),
        };
        dir = gate(
          { skip: skips, brand, check: local },
          { [`check:${name}`]: command },
          { devDependencies: { "@hackersandwizards/brand": "file:brand" } },
        );
        write(dir, {
          "brand/package.json": JSON.stringify({
            name: "@hackersandwizards/brand",
            bin: { [`brand-${name}`]: "check.sh" },
          }),
          "brand/check.sh": `#!/bin/sh\n${predicate} || exit 2\ngrep -q clean ${JSON.stringify(arg)}\n`,
          [input]: "bad",
        });
        chmodSync(join(dir, "brand/check.sh"), 0o755);
      });
      afterEach(() => write(dir, { [input]: "bad" }));
      const check = () =>
        run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
      test("refuses the failing scan", () => {
        const red = check();
        expect(red).toEqual({ code: 1, out: containingText(`FAIL ${step}`) });
      });
      test("accepts the passing scan", () => {
        write(dir, { [input]: "clean" });
        const green = check();
        expect(green).toEqual({ code: 0, out: containingText(`ok   ${step}`) });
      });
    },
  );

  describe("pins runs the installed slides bin", () => {
    const env = { CHECK_LOCK: join(temp(), "lock") };
    let dir: string;
    let original: string;
    beforeAll(() => {
      dir = gate({ skip }, {}, { devDependencies: { "@hackersandwizards/slides": "file:slides" } });
      write(dir, {
        "slides/package.json": JSON.stringify({
          name: "@hackersandwizards/slides",
          bin: { "slides-pins": "pins.sh" },
        }),
        "slides/pins.sh": "#!/bin/sh\necho slides-pins-fixture\ntest -f accepted\n",
      });
      chmodSync(join(dir, "slides/pins.sh"), 0o755);
      original = prepareGit(dir, ["rev-parse", "HEAD"]);
    });
    afterEach(() => {
      prepareGit(dir, ["reset", "--mixed", original]);
      rmSync(join(dir, "accepted"), { force: true });
      rmSync(join(dir, "docs/readme.md"), { force: true });
    });

    test("reports the full gate failure of the installed command", () => {
      const result = run(dir, [bin("scaffolding"), "check"], env);
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain("slides-pins-fixture");
      expect(result.out).toContain("FAIL pins");
    });

    test("selects pins even when a changed check only sees documentation", () => {
      write(dir, { accepted: "" });
      prepareGit(dir, ["add", "slides", "accepted"]);
      prepareGit(dir, ["commit", "-qm", "pin"]);
      write(dir, { "docs/readme.md": "# Fixture" });
      const result = run(dir, [bin("scaffolding"), "check", "--changed"], env);
      expect(result.code, result.out).toBe(0);
      expect(result.out).toContain("selected pins: runs on every changed check");
      expect(result.out).toContain("ok   pins");
    });
  });

  test("the slides repository keeps its own check:pins", () => {
    const env = { CHECK_LOCK: join(temp(), "lock") };
    const owner = gate(
      { skip, check: ["check:pins"] },
      { "check:pins": "echo own-pins-fixture" },
      { name: "@hackersandwizards/slides" },
    );
    const local = run(owner, [bin("scaffolding"), "check"], env);
    expect(local.code, local.out).toBe(0);
    expect(local.out).toContain("own-pins-fixture");
    expect(local.out).toContain("ok   check:pins");
    expect(local.out).not.toContain("ok   pins");
  });

  describe.each(["test/pages", "test/browser"])("browserTest uses %s", (folder) => {
    let dir: string;
    const env = { CHECK_LOCK: join(temp(), "lock") };
    beforeAll(() => {
      const { catalog: _, test: _test, ...enabled } = skip;
      dir = gate(
        { skip: enabled, browserTest: folder, check: ["browser-test"] },
        { build: "touch built", test: "scaffolding test" },
      );
      write(dir, {
        "node_modules/.bin/vitest": `#!/usr/bin/env bun
        const args = process.argv.slice(2);
        console.log("vitest arguments", JSON.stringify(args));
        const isFast = args.includes("--exclude");
        if (!isFast && !(await Bun.file("built").exists())) process.exit(9);
        if (!isFast && await Bun.file("broken").exists()) process.exit(1);
        if (isFast && await Bun.file("broken-fast").exists()) process.exit(7);
      `,
      });
      chmodSync(join(dir, "node_modules/.bin/vitest"), 0o755);
    });

    afterEach(() => {
      for (const file of ["broken", "broken-fast", "built", "src/input.ts", "src/broken.ts"])
        rmSync(join(dir, file), { force: true });
    });

    test("passes direct unit-test arguments to the fast test suite", () => {
      const direct = run(dir, [bin("scaffolding"), "test", "unit.test.ts"], env);
      expect(direct.code, direct.out).toBe(0);
      expect(direct.out).toContain(
        JSON.stringify(["run", "--exclude", `${folder}/**`, "unit.test.ts"]),
      );
    });

    test("preserves a direct fast test run's failure exit", () => {
      write(dir, { "broken-fast": "" });
      const fastRed = run(dir, [bin("scaffolding"), "test"], env);
      expect(fastRed.out).toContain(JSON.stringify(["run", "--exclude", `${folder}/**`]));
      expect(fastRed.code).toBe(7);
    });

    test("defers the browser tests in changed checks", () => {
      write(dir, { "src/input.ts": "", "src/broken.ts": "" });
      const changed = run(dir, [bin("scaffolding"), "check", "--changed"], env);
      expect(changed.code, changed.out).toBe(0);
      expect(changed.out).toContain("deferred browser-test");
      expect(changed.out).toContain(
        JSON.stringify([
          "related",
          "--run",
          "--passWithNoTests",
          "--coverage.enabled=false",
          "--exclude",
          `${folder}/**`,
          "./src/broken.ts",
          "./src/input.ts",
        ]),
      );
      expect(changed.out).not.toContain(JSON.stringify(["run", folder]));
    });

    test("reports a full gate's browser failure after the build and the fast suite", () => {
      write(dir, { broken: "" });
      const full = run(dir, [bin("scaffolding"), "check"], env);
      expect(full.code).toBe(1);
      expect(
        Array.from(full.out.matchAll(/ok {3}(?:catalog|test)\b/g), (match) => match[0]).sort(),
      ).toEqual(["ok   catalog", "ok   test"]);
      expect(full.out).toContain(JSON.stringify(["run", folder]));
      expect(full.out).toContain("FAIL browser-test");
      expect(full.out).toMatch(/failed in [\d.]+ s: browser-test\n/);
    });
  });

  describe("a gate without browser steps and the record of green steps", () => {
    const env = { CHECK_LOCK: join(temp(), "lock") };
    const { catalog: _, ...enabled } = skip;
    const browserGate = (browser: string[]) =>
      gate(
        { skip: enabled, check: ["check:browser", "check:own"], browser },
        {
          build: "echo built-fixture",
          "check:browser": "echo browser-ran-fixture",
          "check:own": "echo own-ran-fixture",
        },
      );

    test("--no-browser runs the build and leaves out the steps that start a browser", () => {
      const dir = browserGate(["check:browser"]);
      const r = run(dir, [bin("scaffolding"), "check", "--no-browser"], env);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain(
        "skipped check:browser: starts a browser, which --no-browser leaves out",
      );
      expect(r.out).not.toContain("browser-ran-fixture");
      expect(r.out).toContain("own-ran-fixture");
      expect(r.out).toContain("ok   catalog");
    });

    test("scaffolding.browser names only local check steps", () => {
      const dir = browserGate(["lint"]);
      const r = run(dir, [bin("scaffolding"), "check", "--no-browser"], env);
      expect(r.code).toBe(1);
      expect(r.out).toContain("scaffolding.browser names lint, which is no check:<name> step");
    });

    test("a step that passed on the same tree is skipped until the tree changes", () => {
      const dir = browserGate([]);
      const first = run(dir, [bin("scaffolding"), "check"], env);
      expect(first.code, first.out).toBe(0);
      const again = run(dir, [bin("scaffolding"), "check"], env);
      expect(again.code, again.out).toBe(0);
      expect(again.out).toMatch(/skipped check:own: passed on this tree \([0-9a-f]{12}\)/);
      expect(again.out).not.toContain("own-ran-fixture");
      write(dir, { "untracked.txt": "x\n" });
      const dirty = run(dir, [bin("scaffolding"), "check"], env);
      expect(dirty.out).toContain("own-ran-fixture");
    });

    test("a changed gate skips a step the full gate passed on the same tree", () => {
      const dir = browserGate([]);
      expect(run(dir, [bin("scaffolding"), "check"], env).code).toBe(0);
      const changed = run(dir, [bin("scaffolding"), "check", "--changed"], env);
      expect(changed.code, changed.out).toBe(0);
      expect(changed.out).toMatch(/skipped check:own: passed on this tree/);
    });

    test("each gate run appends one line of its step times", () => {
      const dir = browserGate([]);
      expect(run(dir, [bin("scaffolding"), "check"], env).code).toBe(0);
      expect(run(dir, [bin("scaffolding"), "check", "--changed"], env).code).toBe(0);
      const log = join(dir, "node_modules/.cache/scaffolding/gate-times.jsonl");
      const [full, changed] = readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(full).toMatchObject({
        mode: "full",
        verdict: "passed",
        stopped: [],
        steps: { "check:own": [expect.any(Number), 0] },
      });
      expect(changed).toMatchObject({ mode: "changed", verdict: "passed" });
      expect(member(changed, "passedOnTree")).toContain("check:own");
    });

    test.each([
      { when: "staged", before: ["add", "change.txt"] },
      { when: "unstaged", before: ["status", "--short"] },
    ])("a gate before the commit, the change $when, covers the committed tree", ({ before }) => {
      const dir = browserGate([]);
      write(dir, { "change.txt": "x\n" });
      sh(dir, before);
      expect(run(dir, [bin("scaffolding"), "check"], env).code).toBe(0);
      sh(dir, ["add", "change.txt"]);
      sh(dir, ["commit", "-qm", "change"]);
      const pushed = run(dir, [bin("scaffolding"), "check"], env);
      expect(pushed.code, pushed.out).toBe(0);
      expect(pushed.out).toMatch(/skipped check:own: passed on this tree/);
    });

    test("the pre-commit check skips a staged tree a whole gate passed", () => {
      const dir = browserGate([]);
      write(dir, { "staged.txt": "x\n" });
      sh(dir, ["add", "staged.txt"]);
      expect(run(dir, [bin("check-staged")], env).out).not.toContain(
        "the gate passed on this tree",
      );
      const gated = run(dir, [bin("scaffolding"), "check"], env);
      expect(gated.code, gated.out).toBe(0);
      const staged = run(dir, [bin("check-staged")], env);
      expect(staged.code, staged.out).toBe(0);
      expect(staged.out).toContain("[check:staged] the gate passed on this tree");
    });
  });

  describe("running installed bin commands", () => {
    let dir: string;
    let manifest: string;
    const markdown = "# Note\n\nItems:\n- One\n";
    beforeAll(() => {
      dir = gate({ skip });
      const bins = join(dir, "node_modules/.bin");
      write(dir, {
        "note.md": markdown,
        "node_modules/.bin/eslint": `#!/usr/bin/env bun
        console.log("eslint", JSON.stringify(process.argv.slice(2)));
        if (await Bun.file("broken").exists()) process.exit(7);
      `,
        "node_modules/.bin/prettier": `#!/usr/bin/env bun
        console.log("prettier", JSON.stringify(process.argv.slice(2)));
        if ((await Bun.file("note.md").text()) !== ${JSON.stringify(markdown)}) process.exit(8);
      `,
      });
      prepareGit(dir, ["add", "--", "note.md"]);
      manifest = readFileSync(join(dir, "package.json"), "utf8");
      for (const command of ["eslint", "prettier"]) chmodSync(join(bins, command), 0o755);
      for (const command of ["scaffolding", "scaffolding-explore"])
        symlinkSync(bin(command), join(bins, command));
    });
    afterEach(() => {
      write(dir, { "note.md": markdown, "package.json": manifest });
      rmSync(join(dir, "broken"), { force: true });
    });
    const bun = (...args: string[]) =>
      spawnSync(process.execPath, ["run", ...args], {
        cwd: dir,
        encoding: "utf8",
      });
    test("explore resolves a bin without a manifest script", () => {
      const explore = bun("scaffolding-explore", "--help");
      expect(explore.status, explore.stderr).toBe(0);
      expect(explore.stdout).toContain("usage: scaffolding-explore");
    });

    test("fix resolves a bin and applies lint, formatting and Markdown repairs", () => {
      const green = bun("scaffolding", "fix");
      expect(green.status, green.stderr).toBe(0);
      expect(green.stdout.trim().split("\n")).toEqual([
        'eslint ["--cache","--concurrency=auto",".","--fix"]',
        'prettier ["--write","."]',
        "[python] no tracked Python files",
        "[terraform] no tracked Terraform files",
      ]);
      expect(readFileSync(join(dir, "note.md"), "utf8")).toBe("# Note\n\nItems:\n\n- One\n");
    });

    test("fix stops before formatting when ESLint fails", () => {
      write(dir, { broken: "", "note.md": markdown });
      const red = bun("scaffolding", "fix");
      expect(red.status, red.stderr).toBe(7);
      expect(red.stdout).not.toContain("prettier");
      expect(readFileSync(join(dir, "note.md"), "utf8")).toBe(markdown);
    });

    test("Bun picks a repository's own fix script", () => {
      const pkg = readPackage(dir);
      write(dir, {
        "package.json": JSON.stringify({
          ...pkg,
          scripts: { ...pkg.scripts, fix: "echo custom-fix" },
        }),
      });
      const custom = bun("fix");
      expect(custom.status, custom.stderr).toBe(0);
      expect(custom.stdout.trim()).toBe("custom-fix");
    });
  });

  test("a skipped step must name an own entry in the shared step table", () => {
    const dir = gate({ skip: { ...skip, constructor: "not a step" } });
    const result = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(result.code).toBe(1);
    expect(result.out).toContain(
      "scaffolding.skip cannot skip constructor because it is not a skippable shared step. Remove the entry from package.json or use a documented skip key from scaffolding's docs/gate.md.",
    );
  });

  describe("brand scans in changed checks", () => {
    let empty: ReturnType<typeof run>, outside: ReturnType<typeof run>;
    const env = { CHECK_LOCK: join(temp(), "lock") };
    beforeAll(() => {
      const dir = gate(
        { skip, brand: { directory: "site", retired: ["site/dist"] } },
        {},
        { devDependencies: { "@hackersandwizards/brand": "file:brand" } },
      );
      write(dir, {
        "brand/package.json": JSON.stringify({
          name: "@hackersandwizards/brand",
          bin: { "brand-colours": "colours.sh", "brand-copies": "copies.sh" },
        }),
        "brand/colours.sh": "#!/bin/sh\nexit 0\n",
        "brand/copies.sh": "#!/bin/sh\nexit 0\n",
      });
      for (const scan of ["colours", "copies"]) chmodSync(join(dir, `brand/${scan}.sh`), 0o755);
      prepareGit(dir, ["add", "brand"]);
      prepareGit(dir, ["commit", "-qm", "pin"]);
      mkdirSync(join(dir, "site"));
      prepareGit(dir, ["commit", "--allow-empty", "-qm", "empty push"]);
      empty = run(dir, [bin("scaffolding"), "check", "--changed", "HEAD^..HEAD"], env);
      try {
        write(dir, { "assets/sample.png": "binary fixture" });
        outside = run(dir, [bin("scaffolding"), "check", "--changed"], env);
      } finally {
        rmSync(join(dir, "assets"), { recursive: true, force: true });
      }
    });

    test.each([
      ["an empty pushed range", () => empty],
      ["an edit outside the brand directory", () => outside],
    ] as const)("runs colour and copy scans for %s", (_, runResult) => {
      const result = runResult();
      expect(result.code, result.out).toBe(0);
      expect(
        new Set(
          result.out.match(
            /(?:selected (?:colours|copies): runs on every changed check|ok {3}(?:colours|copies))/g,
          ),
        ),
      ).toEqual(
        new Set([
          "selected colours: runs on every changed check",
          "selected copies: runs on every changed check",
          "ok   colours",
          "ok   copies",
        ]),
      );
    });

    test("defers the two built scans in an empty pushed range", () => {
      expect(empty.out).toContain("--changed: 0 paths");
      expect(empty.out).toContain("deferred retired");
      expect(empty.out).toContain("deferred elements");
    });
  });

  describe("brand scans placed after check:prepare", () => {
    let dir: string;
    let full: ReturnType<typeof run>, changed: ReturnType<typeof run>;
    beforeAll(() => {
      const { catalog: _catalog, ...skips } = skip;
      dir = gate(
        {
          skip: { ...skips, retired: "fixture", elements: "fixture" },
          check: ["check:prepare", ["colours", "copies"]],
        },
        {
          build: "mkdir -p rendered && touch rendered/page.html",
          "check:prepare": "test -f rendered/page.html && touch ready",
        },
        { devDependencies: { "@hackersandwizards/brand": "file:brand" } },
      );
      write(dir, {
        "brand/package.json": JSON.stringify({
          name: "@hackersandwizards/brand",
          bin: { "brand-colours": "scan.sh", "brand-copies": "scan.sh" },
        }),
        "brand/scan.sh": "#!/bin/sh\ntest -f ready\n",
      });
      chmodSync(join(dir, "brand/scan.sh"), 0o755);
      prepareGit(dir, ["add", "brand"]);
      prepareGit(dir, ["commit", "-qm", "pin"]);
      const env = { CHECK_LOCK: join(dir, ".lock") };
      full = run(dir, [bin("scaffolding"), "check"], env);
      // A changed gate defers the build and consumes an already rendered page.
      write(dir, { "rendered/page.html": "" });
      rmSync(join(dir, "ready"), { force: true });
      changed = run(dir, [bin("scaffolding"), "check", "--changed", "HEAD..HEAD"], env);
    });
    const steps = /ok {3}(?:check:prepare|colours|copies)(?= )/g;

    test.each([
      ["full", () => full],
      ["changed", () => changed],
    ] as const)("runs each configured scan once after prepare in the %s gate", (_, runResult) => {
      const result = runResult();
      expect(result.code, result.out).toBe(0);
      const messages = result.out.match(steps);
      assert(messages, result.out);
      const [prepare, ...scans] = messages;
      expect(prepare).toBe("ok   check:prepare");
      expect(scans.sort()).toEqual(["ok   colours", "ok   copies"]);
    });

    test("defers the catalog in the changed gate", () => {
      expect(changed.out).toContain("deferred catalog");
    });
  });

  describe.each<{
    scan: string;
    scanNames: readonly string[];
    check: readonly (string | readonly string[])[];
    scripts: Record<string, string>;
    selection: (path: string) => string;
  }>([
    {
      scan: "local",
      scanNames: ["check:colours", "check:copies"],
      check: [["check:colours", "check:copies", "check:scan"]],
      scripts: { "check:colours": "brand-colours", "check:copies": "brand-copies" },
      selection: (path: string) => `matches "${path}"`,
    },
    {
      scan: "shared",
      scanNames: ["colours", "copies"],
      check: ["check:scan"],
      scripts: {},
      selection: () => "runs on every changed check",
    },
  ])(
    "migrated brand mappings retain $scan path matches",
    ({ scanNames, check, scripts, selection }) => {
      let dir: string;
      const env = { CHECK_LOCK: join(temp(), "lock") };
      beforeAll(() => {
        const changed = Object.fromEntries(
          ["docs/**", ".claude/**", "src/content/**"].map((glob) => [
            glob,
            [...scanNames, "check:scan"],
          ]),
        );
        dir = gate(
          { skip: { ...skip, retired: "fixture", elements: "fixture" }, check, changed },
          {
            ...scripts,
            "check:scan": "true",
          },
          { devDependencies: { "@hackersandwizards/brand": "file:brand" } },
        );
        write(dir, {
          "brand/package.json": JSON.stringify({
            name: "@hackersandwizards/brand",
            bin: { "brand-colours": "pass.sh", "brand-copies": "pass.sh" },
          }),
          "brand/pass.sh": "#!/bin/sh\nexit 0\n",
        });
        chmodSync(join(dir, "brand/pass.sh"), 0o755);
        sh(dir, ["add", "brand"]);
        sh(dir, ["commit", "-qm", "pin"]);
      });

      test.each(
        ["docs/notes.md", ".claude/rules/sample.md", "src/content/entry.md"].map(
          (path) =>
            [
              path,
              [
                ...scanNames.map((step) => `selected ${step}: ${selection(path)}`),
                `selected check:scan: matches "${path}"`,
              ],
            ] as const,
        ),
      )("selects the same scans for %s", (path, selected) => {
        write(dir, { [path]: "# Fixture\n" });
        try {
          const result = run(dir, [bin("scaffolding"), "check", "--changed"], env);
          expect(result.code, result.out).toBe(0);
          const selections = result.out.match(
            /selected (?:check:)?(?:colours|copies|scan): [^\n]+/g,
          );
          assert(selections, result.out);
          expect(selections.sort()).toEqual(selected.toSorted());
          const completions = result.out.match(/ok {3}(?:check:)?(?:colours|copies|scan)\b/g);
          assert(completions, result.out);
          expect(completions.sort()).toEqual(
            [...scanNames, "check:scan"].map((name) => `ok   ${name}`).sort(),
          );
        } finally {
          rmSync(join(dir, path));
        }
      });
    },
  );

  test.each([
    ["initial", ["check:rebuild"]],
    ["preview", ["check:preview", ["retired", "check:parallel"], "check:rebuild"]],
  ])("retired reads the %s output before a later rebuild", (expected, check) => {
    const { catalog: _, ...skips } = skip;
    const dir = gate(
      {
        skip: { ...skips, colours: "fixture", copies: "fixture", elements: "fixture" },
        brand: { retired: ["dist"] },
        check,
        fullOnly: { "check:rebuild": "rebuilds the catalog" },
      },
      {
        build: "mkdir -p dist && echo initial > dist/page",
        "check:preview": "echo preview > dist/page",
        "check:parallel": "test -f dist/page",
        "check:rebuild": "echo catalog-file > dist/page",
      },
      { devDependencies: { "@hackersandwizards/brand": "file:brand" } },
    );
    write(dir, {
      "brand/package.json": JSON.stringify({
        name: "@hackersandwizards/brand",
        bin: { "brand-retired": "retired.sh" },
      }),
      "brand/retired.sh": `#!/bin/sh\ngrep -qx ${expected} "$1/page"\n`,
    });
    chmodSync(join(dir, "brand/retired.sh"), 0o755);
    const result = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("ok   retired");
    expect(readFileSync(join(dir, "dist/page"), "utf8")).toBe("catalog-file\n");
  });

  describe.each([
    {
      step: "check:links",
      serverConfig: {},
      fullOnly: { "check:links": "crawls the built site" },
      failureMessages: ["FAIL check:links", "links uses local check:links"],
    },
    {
      step: "links",
      serverConfig: { linkSkips: ["/catalog"] },
      fullOnly: {},
      failureMessages: ["FAIL links"],
    },
  ] as const)(
    "links crawls the preview build with the local skip prefixes and fails on the same broken page ($step)",
    ({ step, serverConfig, fullOnly, failureMessages }) => {
      const server = 'exec bun server.ts "$PORT"';
      const brokenPage = '<a href="/missing">missing</a><a href="/catalog/missing">skipped</a>';
      let dir: string;
      const env = { CHECK_LOCK: join(temp(), "lock") };
      beforeAll(() => {
        dir = gate(
          {
            skip,
            server: { command: server, timeout: 5, stderr: true },
            ...serverConfig,
            fullOnly: {
              "check:preview": "builds the preview",
              "check:rebuild": "rebuilds the preview",
              ...fullOnly,
            },
            check: ["check:preview", step, "check:rebuild"],
          },
          {
            "check:preview": "mkdir -p .preview && cp page.html .preview/index.html",
            "check:links": `with-server --timeout 5 --stderr '${server}' -- check-links {url} --skip /catalog`,
            "check:rebuild": "printf 'catalog-file build' > .preview/index.html",
          },
        );
        write(dir, {
          "page.html": brokenPage,
          "server.ts": `Bun.serve({ port: Number(process.argv[2]), hostname: "127.0.0.1", fetch(req) {
          const path = new URL(req.url).pathname;
          if (path === "/") return new Response(Bun.file(".preview/index.html"));
          return new Response(null, { status: path === "/found" ? 200 : 404 });
        } }); console.error("fixture server started");`,
        });
        mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
        for (const command of ["with-server", "check-links"])
          symlinkSync(bin(command), join(dir, "node_modules/.bin", command));
      });
      afterEach(() => write(dir, { "page.html": brokenPage }));

      test("defers the crawler without starting the preview server", () => {
        const result = run(dir, [bin("scaffolding"), "check", "--changed"], env);
        expect(result.code, result.out).toBe(0);
        expect(result.out).toContain(`deferred ${step}`);
        expect(result.out).not.toContain("fixture server started");
      });

      test("reports the broken link from the preview and excludes the skipped path", () => {
        const result = run(dir, [bin("scaffolding"), "check"], env);
        expect(result.code, result.out).toBe(1);
        const messages = result.out.match(
          /ok {3}check:preview|fixture server started|\/missing \(404\) <- \/|FAIL (?:check:)?links|links uses local check:links/g,
        );
        expect(messages, result.out).toEqual(
          expect.arrayContaining([
            "ok   check:preview",
            "fixture server started",
            "/missing (404) <- /",
            ...failureMessages,
          ]),
        );
        expect(messages).toHaveLength(3 + failureMessages.length);
        expect(result.out).not.toContain("/catalog/missing");
      });

      test("passes the repaired preview and runs the later rebuild", () => {
        write(dir, {
          "page.html": '<a href="/found">found</a><a href="/catalog/missing">skipped</a>',
        });
        const result = run(dir, [bin("scaffolding"), "check"], env);
        expect(result.code, result.out).toBe(0);
        expect(result.out).toContain(`ok   ${step}`);
        expect(readFileSync(join(dir, ".preview/index.html"), "utf8")).toBe("catalog-file build");
      });
    },
  );

  test("server-backed elements sees the built site through the declared base URL", () => {
    const { catalog: _, ...previewSkips } = skip;
    const dir = gate(
      {
        skip: {
          ...previewSkips,
          colours: "fixture",
          copies: "fixture",
          retired: "fixture",
        },
        brand: { directory: "site with space", elements: "server" },
        server: { command: 'exec bun server.ts "$PORT"', timeout: 5, stderr: true },
      },
      { build: "printf 'element fixture' > built.html" },
      { devDependencies: { "@hackersandwizards/brand": "file:brand" } },
    );
    write(dir, {
      "site with space/elements-input": "element configuration",
      "brand/package.json": JSON.stringify({
        name: "@hackersandwizards/brand",
        bin: { "brand-elements": "elements.ts" },
      }),
      "brand/elements.ts": `#!/usr/bin/env bun
        const [flag, address, ...extra] = process.argv.slice(2);
        const response = await fetch(address);
        if (flag !== "--base" || extra.length || await response.text() !== "element fixture" ||
          await Bun.file("elements-input").text() !== "element configuration") process.exit(1);
        console.log("elements fetched the built page");
      `,
      "server.ts": `Bun.serve({ port: Number(process.argv[2]), hostname: "127.0.0.1",
        fetch: () => new Response(Bun.file("built.html"))
      }); console.error("elements server started");`,
    });
    chmodSync(join(dir, "brand/elements.ts"), 0o755);
    const result = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(temp(), "lock") });
    expect(result.code, result.out).toBe(0);
    const messages = result.out.match(
      /ok {3}catalog|elements server started|elements fetched the built page|ok {3}elements|ok {3}links/g,
    );
    assert(messages, result.out);
    expect(messages.sort()).toEqual([
      "elements fetched the built page",
      "elements server started",
      "ok   catalog",
      "ok   elements",
    ]);
  });

  test("a test command named like an Object member runs directly", () => {
    const { test: _, ...noTest } = skip;
    const dir = gate({ skip: noTest, test: "constructor" });
    write(dir, {
      "tools/constructor": "#!/bin/sh\necho ran-constructor\n",
      constructor: "#!/bin/sh\necho ran-local-file\nexit 1\n",
    });
    for (const file of ["tools/constructor", "constructor"]) chmodSync(join(dir, file), 0o755);
    const result = run(dir, [bin("scaffolding"), "check"], {
      CHECK_LOCK: join(dir, ".lock"),
      PATH: `${join(dir, "tools")}${delimiter}${process.env.PATH}`,
    });
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("ran-constructor");
  });

  test("a gate without tests goes red unless the skip gives a reason", () => {
    const { test: _, ...noTest } = skip;
    const dir = gate({ skip: noTest });
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.code).toBe(1);
    expect(r.out).toContain("scaffolding.test is missing");
    const named = gate({ skip: noTest, test: "echo ran-tests" });
    const ok = run(named, [bin("scaffolding"), "check"], { CHECK_LOCK: join(named, ".lock") });
    expect(ok.out).toContain("ran-tests");
    expect(ok.code).toBe(0);
  });

  test("the catalog build is a shared step: bun run build", () => {
    const { catalog: _, ...noCatalog } = skip;
    const built = gate({ skip: noCatalog }, { build: "echo ran-build" });
    const ok = run(built, [bin("scaffolding"), "check"], { CHECK_LOCK: join(built, ".lock") });
    expect(ok.out).toContain("ok   catalog");
    expect(ok.out).toContain("ran-build");
    expect(ok.code).toBe(0);
    const broken = gate({ skip: noCatalog }, { build: "exit 3" });
    const r = run(broken, [bin("scaffolding"), "check"], { CHECK_LOCK: join(broken, ".lock") });
    expect(r.out).toContain("FAIL catalog");
    expect(r.code).toBe(1);
  });

  test.each<{
    scenario: string;
    typecheck: string;
    scripts: Record<string, string>;
    code: number;
    typecheckReport: string;
    catalogReport: string;
  }>([
    {
      scenario: "runs after Astro typecheck",
      typecheck: "run check:types --pretty",
      scripts: {
        "check:types": "sleep 1 && touch tc-done && echo astro",
        build: "test -f tc-done",
      },
      code: 0,
      typecheckReport: "ok   typecheck",
      catalogReport: "ok   catalog",
    },
    {
      scenario: "runs beside non-Astro typecheck",
      typecheck: "tc",
      scripts: {
        tc: "for i in $(seq 60); do test -f built && exit 0; sleep 0.05; done; exit 1",
        build: "touch built",
      },
      code: 0,
      typecheckReport: "ok   typecheck",
      catalogReport: "ok   catalog",
    },
    {
      scenario: "stops after failing Astro typecheck",
      typecheck: "astro",
      scripts: { astro: "exit 1", build: "echo built" },
      code: 1,
      typecheckReport: "FAIL typecheck",
      catalogReport: "stopped catalog: typecheck failed first",
    },
  ])(
    "the catalog build $scenario",
    ({ typecheck, scripts, code, typecheckReport, catalogReport }) => {
      const { catalog: _catalog, typecheck: _typecheck, ...rest } = skip;
      const dir = gate({ skip: rest, typecheck }, scripts);
      const result = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
      expect(result.code, result.out).toBe(code);
      expect(result.out).toContain(typecheckReport);
      expect(result.out).toContain(catalogReport);
    },
  );

  test("a private repository's gate leaves the confidential scan to check-confidential", () => {
    const { confidential: _, ...rest } = skip;
    const dir = gate({ skip: rest, private: true }, {});
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.out).toContain("ok   confidential");
  });

  test("the styles step prints one line per finding and fails", () => {
    const { styles: _, ...noStyles } = skip;
    const dir = repo({
      "package.json": JSON.stringify({
        name: "fx",
        type: "module",
        scaffolding: { skip: noStyles },
      }),
      "src/tokens.css": ":root { --color-ink: #000; }\n",
      "stylelint.config.js": `import styles from "${join(import.meta.dirname, "..", "config", "stylelint.js")}";\nexport default { ...styles({ importFrom: ["./src/tokens.css"] }), ignoreFiles: ["nested/**"] };\n`,
      "src/bad.css": "a { color: var(--color-nope); }\n",
      "nested/.stylelintrc.json": "{}",
      "nested/Odd.astro": "---\nconst x = 1;\n---\n<p>{x}</p>\n",
      "src/Bad.astro":
        '---\nconst x = "";\n---\n<style set:html={x} />\n<p>a</p>\n<style>\n  p { color: var(--color-astro); }\n</style>\n',
    });
    mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
    symlinkSync(
      join(import.meta.dirname, "..", "node_modules/stylelint/bin/stylelint.mjs"),
      join(dir, "node_modules/.bin/stylelint"),
    );
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.out).toContain(
      'src/bad.css: line 1, col 16, error - Unexpected custom property "--color-nope"',
    );
    expect(r.out).toContain(
      'src/Bad.astro: line 7, col 18, error - Unexpected custom property "--color-astro"',
    );
    expect(r.out).not.toContain("nested/Odd.astro");
    expect(r.out).toContain("FAIL styles");
    expect(r.code).toBe(1);
  });

  describe("the admin step", () => {
    const { admin: _, ...noAdmin } = skip;
    test("requires a pin or a skip reason", () => {
      const bare = gate({ skip: noAdmin });
      const unpinned = run(bare, [bin("scaffolding"), "check"], {
        CHECK_LOCK: join(bare, ".lock"),
      });
      expect(unpinned.code).toBe(1);
      expect(unpinned.out).toContain(
        "@hackersandwizards/admin is not pinned: pin it, or skip.admin with a reason",
      );
    });

    const pinned = (verdict: string) => {
      const dir = repo({
        "package.json": JSON.stringify({
          name: "fx",
          type: "module",
          devDependencies: { "@hackersandwizards/admin": "file:./admin" },
          scaffolding: { skip: noAdmin },
        }),
        "admin/package.json": JSON.stringify({
          name: "@hackersandwizards/admin",
          bin: { "admin-check": "check.sh" },
        }),
        "admin/check.sh": `#!/bin/sh\necho admin-check-ran\n${verdict}\n`,
      });
      spawnSync("chmod", ["+x", join(dir, "admin/check.sh")]);
      return run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    };
    test("reports a failure from the pinned command", () => {
      const result = pinned("exit 1");
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain("admin-check-ran");
      expect(result.out).toContain("FAIL admin");
    });

    test("passes when the pinned command succeeds", () => {
      const result = pinned("exit 0");
      expect(result.code, result.out).toBe(0);
      expect(result.out).toContain("ok   admin");
    });
  });

  test.each([
    { skip, chek: [] },
    { skip: { ...skip, lnt: "t" } },
    { skip: { ...skip, lint: " " } },
  ])("rejects invalid gate configuration %#", (config) => {
    const dir = gate(config);
    expect(run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") }).code).toBe(
      1,
    );
  });

  test.each([false, 0, {}, true, ""])("rejects %j as a skip reason", (lint) => {
    const dir = gate({ skip: { ...skip, lint } });
    const r = run(dir, [bin("scaffolding"), "check"], { CHECK_LOCK: join(dir, ".lock") });
    expect(r.out).toContain(
      "scaffolding.skip.lint has no valid reason for skipping the step. Set it to a non-blank string in package.json.",
    );
    expect(r.code).toBe(1);
  });
});
