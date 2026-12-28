import oxlintTemplate from "../template/.oxlintrc.json";
import { afterAll, describe, test, expect, beforeAll, assert } from "vitest";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  copyFileSync,
  symlinkSync,
  readFileSync,
  openSync,
  closeSync,
  readdirSync,
  utimesSync,
  writeFileSync,
  realpathSync,
} from "node:fs";
import { runOxlint, oxlintFiles } from "../lib/oxlint.ts";
import { jsonObject } from "../lib/repo.ts";
import { ESLint } from "eslint";
import { activeSeverity } from "../lib/lint-rule-overlaps.ts";
import { eslintIgnorePatterns } from "../config/eslint-ignores.js";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { testDirectory } from "./test-directory.ts";
import {
  containingText,
  expectGuide,
  expectGuideAfter,
  install,
  made,
  matchingText,
  member,
  removeFixture,
  repo,
  run,
  temp,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

describe("shared eslint config", () => {
  // The untyped rules alone, as check-staged runs them: these fixtures sit in no tsconfig.
  const untyped = { ...process.env, SCAFFOLDING_LINT_UNTYPED: "1" };

  const lintFixture = (fixtureDir?: string) => {
    const dir = repo(
      {
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "eslint.config.js":
          'export { default } from "@hackersandwizards/scaffolding/eslint/astro";\n',
        "package.json": '{"type":"module"}',
        "tsconfig.json": '{"include":["*.ts"]}',
        "value.ts":
          "export const value = 1;\nexport const other = 2;\nexport type Value = number;\n",
      },
      true,
      fixtureDir,
    );
    install(dir);
    const lib = join(import.meta.dirname, "../lib");
    const oxlint = () =>
      spawnSync(process.execPath, ["--no-env-file", join(lib, "oxlint.ts")], {
        cwd: dir,
        encoding: "utf8",
      });
    const eslint = (file: string) =>
      spawnSync(
        process.execPath,
        [
          "--bun",
          join(import.meta.dirname, "../node_modules/.bin/eslint"),
          file,
          "-f",
          join(lib, "eslint-formatter.ts"),
        ],
        { cwd: dir, encoding: "utf8", env: untyped },
      );
    return { dir, oxlint, eslint };
  };
  const empty = "try { return work(); } catch {}";
  const commented = "try { return work(); } catch { /* explanation */ }";
  const recovery = "try { return work(); } catch { return 0; }";
  const wrap = (body: string) => `export function check(work = () => 1) { ${body} }\n`;

  test("lint directive comments give eight findings and one guide", () => {
    const { dir, eslint } = lintFixture();
    const directives = ["eslint-disable", "eslint-enable", "oxlint-disable", "oxlint-enable"];
    write(dir, {
      "a.js":
        directives
          .map(
            (directive) => `// ${directive}-next-line no-undef\n/* ${directive}-line no-undef */`,
          )
          .join("\n") + "\nexport {};\n",
    });
    const red = eslint("a.js");
    expect(red.status, red.stdout + red.stderr).toBe(1);
    expect(red.stdout.match(/scaffolding\/no-lint-disable/g)).toHaveLength(8);
    expectGuideAfter(red.stdout, "no-lint-disable", "scaffolding/no-lint-disable");
    write(dir, {
      "a.js":
        'export const text = "eslint-disable eslint-enable oxlint-disable oxlint-enable";\nexport const template = `eslint-disable eslint-enable oxlint-disable oxlint-enable`;\n',
    });
    const green = eslint("a.js");
    expect(green.status, green.stdout + green.stderr).toBe(0);
    expect(green.stdout).toBe("");
  });

  test("the first eslint-disable comment cannot suppress the rule", () => {
    const { dir, eslint } = lintFixture();
    write(dir, { "a.js": "/* eslint-disable */\nexport {};\n" });
    const result = eslint("a.js");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout.match(/scaffolding\/no-lint-disable/g)).toHaveLength(1);
    expectGuideAfter(result.stdout, "no-lint-disable", "scaffolding/no-lint-disable");
  });

  test.each([
    ["frontmatter", "---\n// oxlint-disable no-undef\n---\n<p>Ready</p>\n"],
    ["template", "<!-- eslint-disable -->\n<p>Ready</p>\n"],
    ["script", "<script>\n// eslint-disable\n</script>\n"],
    ["inline script", "<script is:inline>\n// eslint-disable\n</script>\n"],
  ])("a lint directive in Astro %s gives one finding", (_region, content) => {
    const { dir, eslint } = lintFixture();
    write(dir, { "a.astro": content });
    const result = eslint("a.astro");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout.match(/scaffolding\/no-lint-disable/g)).toHaveLength(1);
    expectGuideAfter(result.stdout, "no-lint-disable", "scaffolding/no-lint-disable");
  });

  test("a passing Oxlint command starts no guide collection subprocess", () => {
    const dir = repo({
      "node_modules/oxlint/package.json":
        '{"name":"oxlint","exports":{"./package.json":"./package.json"}}',
      "node_modules/oxlint/bin/oxlint":
        'import { appendFileSync } from "node:fs";\nappendFileSync("starts.log", process.argv.includes("json") ? "json\\n" : "lint\\n");\n',
      "run.ts":
        'import { runOxlintWithGuides } from "./lib/oxlint.ts";\nprocess.exitCode = runOxlintWithGuides(process.cwd(), ["."]);\n',
    });
    const root = join(import.meta.dirname, "..");
    mkdirSync(join(dir, "lib"));
    copyFileSync(join(root, "lib/oxlint.ts"), join(dir, "lib/oxlint.ts"));
    for (const file of ["guides.ts", "lint-rule-overlaps.ts", "oxlint-restrictions.ts", "repo.ts"])
      symlinkSync(join(root, "lib", file), join(dir, "lib", file));
    symlinkSync(join(root, "template"), join(dir, "template"), "dir");
    const result = spawnSync(process.execPath, ["--no-env-file", "run.ts"], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(dir, "starts.log"), "utf8")).toBe("lint\n");
  });

  test("Oxlint prints one guide for a diagnostic stream larger than one megabyte", () => {
    const findings = 4000;
    // The test glob keeps max-lines from adding a 4,001st diagnostic and a second guide.
    const probe = "probe.test.js";
    const dir = repo({
      ".oxlintrc.json": JSON.stringify(oxlintTemplate),
      [probe]: "debugger;\n".repeat(findings),
    });
    install(dir);
    const output = join(dir, "oxlint.log");
    const fd = openSync(output, "wx");
    const result = (() => {
      try {
        return spawnSync(
          process.execPath,
          ["--no-env-file", join(import.meta.dirname, "../lib/oxlint.ts")],
          {
            cwd: dir,
            encoding: "utf8",
            stdio: ["ignore", fd, "pipe"],
          },
        );
      } finally {
        closeSync(fd);
      }
    })();
    expect(result.status).toBe(1);
    expect(result.stderr).not.toMatch(/^\[oxlint\]/m);
    expectGuideAfter(readFileSync(output, "utf8"), "no-debugger", "eslint(no-debugger)");

    const json = runOxlint(dir, ["-f", "json", probe], true);
    expect(Buffer.byteLength(json.stdout)).toBeGreaterThan(1024 * 1024);
    expect(jsonObject(json.stdout).diagnostics).toHaveLength(findings);
    expect(readdirSync(join(dir, "node_modules/.cache/scaffolding"))).toEqual([]);
  });

  test("an Oxlint capture clears abandoned output and keeps a fresh capture", () => {
    const { dir } = lintFixture();
    const output = join(dir, "node_modules/.cache/scaffolding");
    const stale = join(output, "oxlint-output-abandoned");
    const fresh = join(output, "oxlint-output-running");
    mkdirSync(stale, { recursive: true });
    mkdirSync(fresh);
    const old = new Date(Date.now() - 3_600_000 - 60_000);
    utimesSync(stale, old, old);
    const result = runOxlint(dir, ["--debug=files", "."], true);
    expect(result.status, result.stderr).toBe(0);
    expect(readdirSync(output)).toEqual(["oxlint-output-running"]);
  });

  test("Vue and Svelte are the native-only files among the shared lint inputs", async () => {
    const { dir } = lintFixture();
    const files = {
      ".claude/task.js": "export {};",
      ".githooks/task.js": "export {};",
      ".agents/task.js": "export {};",
      "nested/.claude/task.js": "export {};",
      "nested/.githooks/task.js": "export {};",
      "nested/.agents/task.js": "export {};",
      "a.astro": "<script>console.log(1);</script>",
      "a.vue": "<script>console.log(1);</script>",
      "a.svelte": "<script>console.log(1);</script>",
      "a.html": "<script>console.log(1);</script>",
      ...Object.fromEntries(
        ["js", "cjs", "mjs", "jsx", "ts", "cts", "mts", "tsx"].map((ext) => [
          `a.${ext}`,
          "export {};",
        ]),
      ),
    };
    write(dir, files);
    const eslint = new ESLint({ cwd: dir });
    const native = oxlintFiles(dir).sort();
    const nativeOnly = ["a.svelte", "a.vue"];
    expect(native).toEqual(expect.arrayContaining(nativeOnly));
    const active = await Promise.all(
      native.map(async (file) =>
        activeSeverity(
          member(await eslint.calculateConfigForFile(file), "rules", "scaffolding/no-empty-catch"),
        ),
      ),
    );
    expect(native.filter((_, index) => !active[index])).toEqual(nativeOnly);
  });

  test.each([
    { rule: "no-empty", file: "a.js", hit: wrap(empty), pass: wrap(recovery), occurrences: 2 },
    {
      rule: "eqeqeq",
      file: "a.js",
      hit: "export const same = (a, b) => a == b;\n",
      pass: "export const same = (a, b) => a === b || a == null;\n",
      occurrences: 2,
    },
    {
      rule: "no-duplicate-imports",
      file: "a.ts",
      hit: 'import { value } from "./value";\nimport { other } from "./value";\nexport const n = value + other;\n',
      pass: 'import { value } from "./value";\nimport type { Value } from "./value";\nexport const n: Value = value;\n',
      occurrences: 2,
    },
    {
      rule: "no-warning-comments",
      file: "a.js",
      hit: "// this has a todo in it\n// FIXME: revise\nexport {};\n",
      pass: "// explanation\nexport {};\n",
      occurrences: 3,
    },
    {
      rule: "no-var",
      file: "a.js",
      hit: "var n = 1;\nconsole.log(n);\n",
      pass: "const n = 1;\nconsole.log(n);\n",
      occurrences: 2,
    },
    {
      rule: "no-var",
      file: "a.mjs",
      hit: "var n = 1;\nconsole.log(n);\n",
      pass: "const n = 1;\nconsole.log(n);\n",
      occurrences: 2,
    },
    {
      rule: "prefer-const",
      file: "a.js",
      hit: "let n = 1;\nconsole.log(n);\n",
      pass: "const n = 1;\nconsole.log(n);\n",
      occurrences: 2,
    },
    {
      rule: "prefer-const",
      file: "a.mjs",
      hit: "let n = 1;\nconsole.log(n);\n",
      pass: "const n = 1;\nconsole.log(n);\n",
      occurrences: 2,
    },
    {
      rule: "no-inferrable-types",
      file: "a.ts",
      hit: "const n: number = 1;\nconsole.log(n);\n",
      pass: "const n = 1;\nconsole.log(n);\n",
      occurrences: 2,
    },
  ])("Oxlint reports and guides $rule in $file", ({ rule, file, hit, pass, occurrences }) => {
    const { dir, oxlint } = lintFixture();
    write(dir, { [file]: hit });
    const red = oxlint();
    expect(red.status, red.stdout + red.stderr).toBe(1);
    const findings = red.stdout.split("[guide]")[0];
    expect(findings.split(`(${rule})`)).toHaveLength(occurrences);
    expectGuide(red.stdout, rule);
    write(dir, { [file]: pass });
    const green = oxlint();
    expect(green.status, green.stdout + green.stderr).toBe(0);
    expect(green.stdout).not.toContain("[guide]");
  });

  test.each([
    {
      shape: "clause",
      hit: wrap(commented),
      pass: wrap(recovery) + "function control() { try { return 1; } catch {} }\ncontrol();\n",
      occurrences: 1,
      wording: "This catch discards",
    },
    {
      shape: "callback",
      hit: "Promise.resolve(1).catch(() => {});\nPromise.resolve(1).catch(function () { /* note */ });\n",
      pass: "const handle = console.error;\nPromise.resolve(1).catch(() => undefined);\nPromise.resolve(1).catch(handle);\nPromise.resolve(1).catch((error) => { console.error(error); });\n",
      occurrences: 2,
      wording: "This .catch() callback discards",
    },
  ])("ESLint reports and guides the empty catch $shape", ({ hit, pass, occurrences, wording }) => {
    const { dir, eslint } = lintFixture();
    write(dir, { "a.js": hit });
    const red = eslint("a.js");
    expect(red.status, red.stdout + red.stderr).toBe(1);
    expect(red.stdout.match(/scaffolding\/no-empty-catch/g)).toHaveLength(occurrences);
    expect(red.stdout).toContain(wording);
    expectGuide(red.stdout, "no-empty-catch");
    write(dir, { "a.js": pass });
    const fallback = eslint("a.js");
    expect(fallback.status, fallback.stdout + fallback.stderr).toBe(1);
    expect({
      summary: fallback.stdout.match(/✖ \d+ problems? \(\d+ errors?, \d+ warnings?\)/)?.[0],
      guides: fallback.stdout.match(/^\[guide\] [^:]+/gm),
    }).toEqual({
      summary: "✖ 1 problem (1 error, 0 warnings)",
      guides: ["[guide] no-catch-fallback"],
    });
  });

  test.each([
    {
      shape: "clauses with omitted bindings",
      file: "a.js",
      hit:
        wrap("try { return work(); } catch { if (work) return 0; }") +
        "export function stop(work) { try { work(); } catch { return; } }\n",
      pass:
        wrap(
          "try { return work(); } catch (error) { if (error instanceof SyntaxError) return 0; throw error; }",
        ) +
        "export function nested(work) { try { work(); } catch { const next = () => { return 0; }; next(); } }\n",
      occurrences: 2,
      wording: "This catch can return without inspecting",
    },
    ...["void error;", "error = new Error();", "error;"].map((discard) => ({
      shape: `clauses discarding the error with ${discard}`,
      file: "a.js",
      hit: wrap(`try { return work(); } catch (error) { ${discard} return 0; }`),
      pass: wrap(
        "try { return work(); } catch (error) { if (error instanceof SyntaxError) return 0; throw error; }",
      ),
      occurrences: 1,
      wording: "This catch can return without inspecting",
    })),
    {
      shape: "callbacks with expression and block returns",
      file: "a.test.ts",
      hit: 'Promise.resolve(1).catch(() => 0);\nPromise.resolve(1)["catch"](function (_error, fallback) { if (Date.now()) return fallback; });\n',
      pass:
        "Promise.resolve(1).catch((error) => String(error));\n" +
        "Promise.resolve(1).catch((error, fallback = String(error)) => fallback);\n" +
        "export class OtherCatch { #catch(handle) { return handle(); } run() { return this.#catch(() => 0); } }\n" +
        'Promise.resolve(1).catch(({ code }) => { if (code === "ENOENT") return 0; throw new Error(code); });\n' +
        "Promise.resolve(1).catch(() => { const next = () => { return 0; }; next(); });\n",
      occurrences: 2,
      wording: "This .catch() callback can return without inspecting",
    },
    ...[
      ["Astro script", "<script>\n", "</script>\n"],
      [
        "Astro inline script",
        "<script is:inline>\n",
        "</script>\n",
        "catch (_error) { if (work) { const _error = 0; return _error; } }",
      ],
      ["Astro frontmatter", "---\n", "---\n<p>ready</p>\n"],
      ["Astro template expression", "{(() => {", "})()}\n"],
    ].map(([shape, open, close, handler = "catch { return 0; }"]) => ({
      shape,
      file: "a.astro",
      hit:
        open +
        `function checked(work = () => 1) { try { return work(); } ${handler} }\nchecked();\n` +
        close,
      pass:
        open +
        "function checked(work = () => 1) { try { return work(); } catch (error) { if (error instanceof SyntaxError) return 0; throw error; } }\nchecked();\n" +
        close,
      occurrences: 1,
      wording: "This catch can return without inspecting",
    })),
  ])(
    "ESLint refuses ignored catch fallbacks in $shape",
    ({ file, hit, pass, occurrences, wording }) => {
      using fixture = testDirectory();
      const { dir, eslint } = lintFixture(fixture.folder);
      write(dir, { [file]: hit });
      const red = eslint(file);
      expect(
        {
          findings: red.stdout.match(/scaffolding\/no-catch-fallback/g)?.length,
          summary: red.stdout.match(/✖ (\d+) problems?/)?.[1],
        },
        red.stdout + red.stderr,
      ).toEqual({ findings: occurrences, summary: String(occurrences) });
      expect(red.status, red.stdout + red.stderr).toBe(1);
      expect(red.stdout).toContain(wording);
      expectGuide(red.stdout, "no-catch-fallback");
      write(dir, { [file]: pass });
      const green = eslint(file);
      expect(green.status, green.stdout + green.stderr).toBe(0);
      expect(green.stdout).not.toContain("[guide]");
    },
    limit(30_000),
  );

  test.each([
    ["script", "<script>\n", "</script>\n"],
    ["script is:inline", "<script is:inline>\n", "</script>\n"],
    ["frontmatter", "---\n", "---\n<p>ready</p>\n"],
  ])(
    "Astro %s catches are owned once across both linters",
    (_, open, close) => {
      const { dir, oxlint, eslint } = lintFixture();
      const component = (body: string) =>
        `${open}function check(work = () => 1) { ${body} }\ncheck();\n${close}`;
      write(dir, {
        "empty.astro": component(empty),
        "commented.astro": component(commented),
        "recovery.astro": component(recovery),
      });
      const native = oxlint();
      const fallback = eslint(".");
      const reported = (out: string) =>
        out.split("[guide]")[0].match(/\b(?:empty|commented|recovery)\.astro\b/g);
      expect(native.status, native.stdout + native.stderr).toBe(1);
      expect(fallback.status, fallback.stdout + fallback.stderr).toBe(1);
      expect(reported(native.stdout)).toEqual(["empty.astro"]);
      expect(reported(fallback.stdout)).toEqual(["commented.astro", "recovery.astro"]);
      expectGuide(native.stdout, "no-empty");
      expectGuide(fallback.stdout, "no-empty-catch", "no-catch-fallback");
    },
    limit(30_000),
  );

  test(
    "Astro template expressions get the small rules and both catch checks",
    () => {
      const { dir, oxlint, eslint } = lintFixture();
      const frontmatter = "---\nconst { a, b } = Astro.props;\n---\n";
      write(dir, {
        "a.astro":
          frontmatter +
          `{a == b ? 1 : 2}
{(() => { var x = 1; let y = 2; /* this has a todo in it */ return x + y; })()}
{(() => { try { return a; } catch {} })()}
{(() => { try { return a; } catch { /* description */ } })()}\n`,
      });
      const red = eslint("a.astro");
      expect(red.status, red.stdout + red.stderr).toBe(1);
      const headings = Array.from(
        red.stdout.matchAll(/^\[guide\] ([^:]+):/gm),
        ([, rule]) => rule,
      ).sort();
      expect(headings).toEqual([
        "eqeqeq",
        "no-empty",
        "no-empty-catch",
        "no-var",
        "no-warning-comments",
        "prefer-const",
      ]);
      expect(oxlint().status).toBe(0);
      write(dir, {
        "a.astro":
          frontmatter +
          `{a == null ? 1 : a === b ? 2 : 3}
{(() => { const x = 1; /* explanation */ return x; })()}
{(() => { try { return a; } catch { return 0; } })()}\n`,
      });
      const fallback = eslint("a.astro");
      expect(fallback.status, fallback.stdout + fallback.stderr).toBe(1);
      expect({
        summary: fallback.stdout.match(/✖ \d+ problems? \(\d+ errors?, \d+ warnings?\)/)?.[0],
        guides: fallback.stdout.match(/^\[guide\] [^:]+/gm),
      }).toEqual({
        summary: "✖ 1 problem (1 error, 0 warnings)",
        guides: ["[guide] no-catch-fallback"],
      });
    },
    limit(30_000),
  );

  test(
    "oxlint owns physical TypeScript's typed rules and rejects files outside the project",
    () => {
      const dir = repo({
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "eslint.config.js": `export { default } from "${join(import.meta.dirname, "..", "config", "eslint.js")}";\n`,
        "tsconfig.json": '{ "compilerOptions": { "strict": true }, "include": ["src"] }\n',
        "src/a.ts": "const later = async (): Promise<number> => 1;\nlater();\n",
        "src/b.ts": 'const parsed = JSON.parse("{}");\nexport const n: number = parsed.n;\n',
        "src/c.ts": "const later = async () => 1;\nexport const n = await later();\n",
        "src/unused.ts": "const unusedThing = 1;\nexport {};\n",
        ".claude/x.ts": "debugger;\n",
        ".agents/x.ts": "debugger;\n",
        ".githooks/x.ts": "debugger;\n",
        "packages/web/dist/b.js": "debugger;\n",
        ".gitmodules": '[submodule "vendor sub"]\n\tpath = vendor/sub\n\turl = ../sub.git\n',
        "vendor/sub/a.ts": "debugger;\n",
      });
      install(dir);
      const check = () =>
        spawnSync(
          process.execPath,
          ["--no-env-file", join(import.meta.dirname, "../lib/oxlint.ts"), "-f", "json"],
          { cwd: dir, encoding: "utf8" },
        );
      const red = check();
      expect(red.status).toBe(1);
      const diagnostics = jsonObject(red.stdout).diagnostics as {
        filename: string;
        code: string;
      }[];
      const findings = diagnostics.map(({ filename, code }) => [filename, code]);
      expect(findings).toEqual(
        expect.arrayContaining([
          ["src/a.ts", "typescript(no-floating-promises)"],
          ["src/b.ts", "typescript(no-unsafe-assignment)"],
          ["src/b.ts", "typescript(no-unsafe-member-access)"],
          ["src/unused.ts", "eslint(no-unused-vars)"],
        ]),
      );
      expect([...new Set(findings.map(([file]) => file))].sort()).toEqual([
        "src/a.ts",
        "src/b.ts",
        "src/unused.ts",
      ]);
      const eslint = join(import.meta.dirname, "..", "node_modules", ".bin", "eslint");
      expect({
        status: spawnSync(eslint, ["."], { cwd: dir }).status,
        ignoresSandbox: eslintIgnorePatterns(dir).includes(".stryker-tmp/**"),
      }).toEqual({ status: 0, ignoresSandbox: true });
      write(dir, { "outside.ts": "export const a = 1;\n" });
      const outside = check();
      expect({ status: outside.status, stderr: outside.stderr }).toEqual({
        status: 1,
        stderr: containingText(
          "outside.ts: Oxlint cannot run typed rules for this file because it is outside tsconfig.json. Include it in that tsconfig.json or import it from a file in the project.",
        ),
      });
    },
    limit(30_000),
  );

  test(
    "eslint keeps an overwritten write and oxlint catches redeclaration and const violations",
    () => {
      const dir = repo({
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "eslint.config.js": `export { default } from "${join(import.meta.dirname, "../config/eslint.js")}";\n`,
        "tsconfig.json": '{"include":["loop.ts"]}\n',
        "loop.ts": "for (let day = new Date(0); day.valueOf() < 1; ) day.setTime(1);\n",
        "control.js": "var same = 0;\nvar same = 1;\nconsole.log(same);\n",
      });
      install(dir);
      const check = () =>
        spawnSync(
          process.execPath,
          ["--no-env-file", join(import.meta.dirname, "../lib/oxlint.ts")],
          {
            cwd: dir,
            encoding: "utf8",
          },
        );
      const red = check();
      expect(red.stdout).toContain("eslint(no-redeclare)");
      expect(red.stdout).toContain("eslint(prefer-const)");
      const eslint = join(import.meta.dirname, "../node_modules/.bin/eslint");
      const fallback = spawnSync(eslint, ["control.js"], { cwd: dir, encoding: "utf8" });
      expect(fallback.status).toBe(1);
      expect(new Set(fallback.stdout.match(/no-useless-assignment|no-redeclare/g))).toEqual(
        new Set(["no-useless-assignment"]),
      );
      const loop = join(dir, "loop.ts");
      writeFileSync(loop, readFileSync(loop, "utf8").replace("let day", "const day"));
      expect(check().stdout).not.toContain("eslint(prefer-const)");
    },
    limit(30_000),
  );

  test("an empty test body goes red and a real test stays green", () => {
    const dir = repo({
      "eslint.config.js": `import base from "${join(import.meta.dirname, "..", "config", "eslint.js")}";\nexport default base;\n`,
      "a.test.ts": 'test("x", () => {});\n',
      "b.test.ts": 'test("x", () => { expect(1).toBe(1); });\n',
      // Every file the other checks count as a test, and a call two members deep.
      "c.spec.ts": 'it("x", () => {});\n',
      "tests/d.ts": 'test("x", () => {});\n',
      "e2e/e.js": 'test("x", () => {});\n',
      "f.test.ts": 'test.concurrent.only("x", () => {});\n',
      "g.ts": "const unusedThing = 1;\nexport {};\n",
      // Bun's global is known in a script, where typescript-eslint leaves no-undef on.
      "h.mjs": "console.log(Bun.version);\n",
    });
    const eslint = join(import.meta.dirname, "..", "node_modules", ".bin", "eslint");
    const r = spawnSync(eslint, ["."], { cwd: dir, encoding: "utf8", env: untyped });
    expect(r.status).toBe(1);
    const checkout = realpathSync(dir);
    const namedFiles = Array.from(r.stdout.matchAll(/^\/[^\n]+\.(?:ts|mjs|js)$/gm), ([file]) =>
      relative(checkout, realpathSync(file)),
    );
    expect(namedFiles.sort()).toEqual([
      "a.test.ts",
      "c.spec.ts",
      "e2e/e.js",
      "f.test.ts",
      "tests/d.ts",
    ]);
    expect(r.stdout).not.toContain("b.test.ts");
    expect(r.stdout).not.toContain("g.ts");
    expect(r.stdout).not.toContain("h.mjs");
  });

  test("expect().rejects and .resolves go red in a test", () => {
    const dir = repo({
      "eslint.config.js": `import base from "${join(import.meta.dirname, "..", "config", "eslint.js")}";\nexport default base;\n`,
      "a.test.ts": 'test("x", async () => { await expect(Promise.reject(1)).rejects.toBe(1); });\n',
      "b.test.ts":
        'test("x", async () => { await expect(Promise.resolve(1)).resolves.not.toBe(2); });\n',
      "c.test.ts": 'test("x", async () => { expect(await Promise.resolve(1)).toBe(1); });\n',
    });
    const eslint = join(import.meta.dirname, "..", "node_modules", ".bin", "eslint");
    const r = spawnSync(eslint, ["."], { cwd: dir, encoding: "utf8", env: untyped });
    expect(r.stdout).toContain("a.test.ts");
    expect(r.stdout).toContain("b.test.ts");
    expect(r.stdout).not.toContain("c.test.ts");
    expect(r.stdout).toContain("await rejection() from @hackersandwizards/scaffolding/rejection");
  });

  test(
    "the astro preset parses an .astro file's TypeScript with its own typescript-eslint",
    () => {
      // A folder with no node_modules: eslint-plugin-astro looks for the parser from the working
      // directory, where an isolated install of the consumer holds none.
      const dir = temp();
      write(dir, {
        "eslint.config.js": `export { default } from "${join(import.meta.dirname, "..", "config", "eslint-astro.js")}";\n`,
        "a.astro":
          "---\nconst a: number = 1;\n---\n<p>{a}</p>\n<script>\n  const b: number = 2;\n  console.log(b);\n</script>\n",
      });
      const eslint = join(import.meta.dirname, "..", "node_modules", ".bin", "eslint");
      const r = spawnSync(eslint, ["a.astro"], { cwd: dir, encoding: "utf8" });
      expect(r.stdout + r.stderr).toBe("");
      expect(r.status).toBe(0);
      const config = jsonObject(
        spawnSync(eslint, ["--print-config", "a.astro"], { cwd: dir, encoding: "utf8" }).stdout,
      );
      expect(config.processor).toMatch(/^scaffolding\/astro@/);
    },
    limit(30_000),
  );

  describe("Astro template and script diagnostics", () => {
    let dir: string;
    beforeAll(() => {
      dir = repo({
        ".oxlintrc.json": JSON.stringify(oxlintTemplate),
        "eslint.config.js": `export { default } from "${join(import.meta.dirname, "../config/eslint-astro.js")}";\n`,
        "tsconfig.json":
          '{"compilerOptions":{"strict":true,"module":"ESNext","moduleResolution":"bundler","lib":["ESNext"],"paths":{"@fixture/*":["./src/*"]}}}\n',
        "src/later.ts": "export const later = async () => 1;\n",
        "src/probe.astro": `---\u00a0
const label = "one";
debugger;
const Element = Fragment;
---
<Element>{(() => { debugger; return label; })()}</Element>
<script define:vars={{label}}>
  console.log(label.toUpperCase());
</script>
<script>
  import { later } from "./later";
  import { later as aliasedLater } from "@fixture/later";
  debugger;
  later();
  aliasedLater();
  console.log(1,\u00a02);
  const dialog = document.querySelector("dialog");
  dialog?.showModal();
  dialog?.nonexistent();
</script>
<script>
  const dialog = document.querySelector("dialog");
  dialog?.showModal();
  const _mode: ScrollRestoration = "manual";
</script>
<script>console.log(1,\u00a02);</script><p>\u00a0</p>
<script type="application/json">{\u00a0"x":1}</script>
`,
      });
      install(dir);
    });
    const eslint = join(import.meta.dirname, "..", "node_modules", "eslint", "bin", "eslint.js");
    test("Oxlint owns lexical diagnostics in Astro scripts and frontmatter", () => {
      const ox = spawnSync(
        process.execPath,
        ["--no-env-file", join(import.meta.dirname, "../lib/oxlint.ts"), "-f", "json"],
        { cwd: dir, encoding: "utf8" },
      );
      expect(ox.stderr).toBe("");
      expect(ox.status).toBe(1);
      const diagnostics = jsonObject(ox.stdout).diagnostics as {
        code: string;
        labels: [{ span: { line: number } }];
      }[];
      expect(
        diagnostics
          .map(
            ({
              code,
              labels: [
                {
                  span: { line },
                },
              ],
            }) => [line, code],
          )
          .sort(),
      ).toEqual([
        [1, "eslint(no-irregular-whitespace)"],
        [13, "eslint(no-debugger)"],
        [16, "eslint(no-irregular-whitespace)"],
        [26, "eslint(no-irregular-whitespace)"],
        [3, "eslint(no-debugger)"],
      ]);
    });

    describe.each([
      {
        mode: "typed",
        env: { ...process.env, SCAFFOLDING_LINT_UNTYPED: "" },
        typed: true,
        floating: ["14:3 ", "15:3 "],
        unsafeCalls: ["19:3 "],
      },
      { mode: "untyped", env: untyped, typed: false, floating: [], unsafeCalls: [] },
    ] as const)("ESLint $mode Astro diagnostics", ({ mode, env, typed, floating, unsafeCalls }) => {
      let result: ReturnType<typeof run>;
      let stderr: string;
      beforeAll(() => {
        const lint = spawnSync(process.execPath, ["--bun", eslint, "src/probe.astro"], {
          cwd: dir,
          encoding: "utf8",
          env,
        });
        assert(lint.status !== null, lint.stderr);
        result = { code: lint.status, out: lint.stdout };
        stderr = lint.stderr;
      });
      const positions = (rule: string) =>
        Array.from(
          result.out.matchAll(new RegExp(`(\\d+:\\d+ ).*${rule}`, "g")),
          ([, position]) => position,
        );

      test(`maps ${mode} template diagnostics to their Astro positions`, () => {
        expect(result.code, result.out).toBe(1);
        expect(stderr).toBe("");
        expect(positions("no-debugger")).toEqual([matchingText(/^6:\d+ /)]);
        expect(positions("no-irregular-whitespace")).toEqual(["26:39 ", "27:34 "]);
        expect(result.out).not.toMatch(/(?:3:1|13:3) .*no-debugger/);
      });
      test(`reports ${mode} promise diagnostics only as configured`, () => {
        expect(result.out.includes("no-floating-promises")).toBe(typed);
        expect(positions("@typescript-eslint/no-floating-promises")).toEqual(floating);
      });
      test(`reports ${mode} unsafe calls without false positives in other regions`, () => {
        expect(positions("@typescript-eslint/no-unsafe-call")).toEqual(unsafeCalls);
        expect(result.out).not.toContain("no-undef");
        expect(result.out).not.toMatch(/^\s+(?:8|18|23):\d+ .*no-unsafe/m);
      });
    });
  });

  const jsdoc = "/** @param {HTMLElement} stage */\n";
  const unsafeCall = "@typescript-eslint/no-unsafe-call";
  const unsafeAccess = "@typescript-eslint/no-unsafe-member-access";
  test.each([
    {
      script: "inline with JSDoc",
      attrs: " is:inline",
      doc: jsdoc,
      parameter: "stage",
      member: "style.setProperty",
      rules: [],
    },
    {
      script: "unprocessed by attribute",
      attrs: ' type="module"',
      doc: jsdoc,
      parameter: "stage",
      member: "style.setProperty",
      rules: [],
    },
    {
      script: "inline without JSDoc",
      attrs: " is:inline",
      doc: "",
      parameter: "stage",
      member: "style.setProperty",
      rules: [unsafeCall, unsafeAccess],
    },
    {
      script: "inline with an unknown member",
      attrs: " is:inline",
      doc: jsdoc,
      parameter: "stage",
      member: "unknownMember",
      rules: [unsafeCall],
    },
    {
      script: "processed with a type",
      attrs: "",
      doc: "",
      parameter: "stage: HTMLElement",
      member: "style.setProperty",
      rules: [],
    },
    {
      script: "processed without a type",
      attrs: "",
      doc: "",
      parameter: "stage",
      member: "style.setProperty",
      rules: [unsafeCall, unsafeAccess],
    },
    {
      script: "processed by src alone",
      attrs: ' src="./helper.js"',
      doc: jsdoc,
      parameter: "stage",
      member: "style.setProperty",
      rules: [unsafeCall, unsafeAccess],
    },
  ])(
    "typed Astro lint checks a helper in a script $script",
    async ({ attrs, doc, parameter, member, rules }) => {
      const { dir } = lintFixture();
      write(dir, {
        "tsconfig.json": '{"compilerOptions":{"strict":true,"allowJs":false},"include":["*.ts"]}',
        "helper.astro": `<script${attrs}>
${doc}function fit(${parameter}) {
  stage.${member}("width", "100px");
}
fit(document.body);
</script>\n`,
      });
      const lint = new ESLint({ cwd: dir });
      const [result] = await lint.lintFiles(["helper.astro"]);
      expect(result.messages.map(({ ruleId }) => ruleId)).toEqual(rules);
    },
  );

  test("an inline Astro script keeps its existing ESLint and Oxlint rules", async () => {
    const { dir, oxlint } = lintFixture();
    write(dir, {
      "rules.astro": `<script is:inline>
      const spare = 1;
      console.log(missing);
      if (document.title == "ready") {}
      try { console.log(document.title); } catch { /* explanation */ }
      </script>\n`,
    });
    const lint = new ESLint({ cwd: dir });
    const [result] = await lint.lintFiles(["rules.astro"]);
    expect(result.messages.map(({ ruleId }) => ruleId)).toEqual([
      "@typescript-eslint/no-unused-vars",
      "no-undef",
      "scaffolding/no-empty-catch",
    ]);
    const native = oxlint();
    expect(native.status, native.stderr + native.stdout).toBe(1);
    expect(native.stdout.split("[guide]")[0]).toContain("eslint(eqeqeq)");
    expect(native.stdout.split("[guide]")[0]).toContain("eslint(no-empty)");
  });

  test("adding is:inline rechecks an unchanged script body as JavaScript", async () => {
    const { dir } = lintFixture();
    const lint = new ESLint({ cwd: dir });
    const body = `${jsdoc}function fit(stage) { stage.style.setProperty("width", "100px"); }
fit(document.body);\n`;
    const filePath = join(dir, "helper.astro");
    const [processed] = await lint.lintText(`<script>\n${body}</script>\n`, { filePath });
    expect(processed.messages.map(({ ruleId }) => ruleId)).toEqual([unsafeCall, unsafeAccess]);
    const [inline] = await lint.lintText(`<script is:inline>\n${body}</script>\n`, { filePath });
    expect(inline.messages).toEqual([]);
  });

  describe("Astro frontmatter project types", () => {
    let dir: string;
    beforeAll(() => {
      dir = repo({
        "eslint.config.js": `export { default } from "${join(import.meta.dirname, "../config/eslint-astro.js")}";\n`,
        "tsconfig.json": '{"compilerOptions":{"strict":true,"paths":{"@props":["./wrong.ts"]}}}',
        "wrong.ts": "export interface Props { load: () => string }\n",
        "app/tsconfig.json":
          '{"extends":"../tsconfig.json","compilerOptions":{"paths":{"@props":["./Props.astro"]}},"include":[".astro/types.d.ts","**/*"]}',
        "app/.astro/types.d.ts":
          "declare namespace App { interface Locals { load: () => Promise<string> } }\n",
        "app/Props.astro": "---\nexport interface Props { load: () => Promise<string> }\n---\n",
        "app/Explicit.astro": [
          "\uFEFF---",
          'import type { Props } from "@props";',
          'const label = "🌱"; Astro.props.load();',
          "  Astro.locals.load();",
          "---",
          "{label}",
        ].join("\r\n"),
        "app/[slug].astro": `---
import type { ComponentProps } from "astro/types";
import Card from "fixture-card/entry";
export function getStaticPaths() {
  const card: ComponentProps<typeof Card> = { load: () => Promise.resolve("entry") };
  return [{ params: { slug: "start" }, props: { card } }];
}
Astro.props.card.load();
const slug = Astro.params.slug.toUpperCase();
---
{(() => { Promise.resolve(0); return slug; })()}
<script>
  Promise.resolve(0);
</script>
`,
        "node_modules/fixture-card/package.json":
          '{"name":"fixture-card","exports":{"./entry":"./Card.astro"}}',
        "node_modules/fixture-card/Card.astro":
          "---\ninterface Props { load: () => Promise<string> }\n---\n",
      });
      symlinkSync(
        join(import.meta.dirname, "../node_modules/astro"),
        join(dir, "node_modules/astro"),
      );
    });
    const eslint = join(import.meta.dirname, "../node_modules/eslint/bin/eslint.js");
    const floating = "@typescript-eslint/no-floating-promises";
    test.each([
      {
        mode: "typed",
        env: { ...process.env, SCAFFOLDING_LINT_UNTYPED: "" },
        status: 1,
        expected: [
          ["app/Explicit.astro", floating, 3, 21, 3, 40],
          ["app/Explicit.astro", floating, 4, 3, 4, 23],
          ["app/[slug].astro", floating, 13, 3, 13, 22],
          ["app/[slug].astro", floating, 8, 1, 8, 25],
        ],
      },
      { mode: "untyped", env: untyped, status: 0, expected: [] },
    ])(
      "Astro frontmatter reports original positions with $mode lint",
      ({ env, status, expected }) => {
        const run = spawnSync(process.execPath, ["--bun", eslint, "app", "-f", "json"], {
          cwd: dir,
          encoding: "utf8",
          env,
        });
        expect(run.stderr).toBe("");
        const results = JSON.parse(run.stdout) as {
          filePath: string;
          messages: {
            ruleId: string;
            line: number;
            column: number;
            endLine: number;
            endColumn: number;
          }[];
        }[];
        const findings = results.flatMap(({ filePath, messages }) =>
          messages.map(({ ruleId, line, column, endLine, endColumn }) => [
            relative(realpathSync(dir), filePath),
            ruleId,
            line,
            column,
            endLine,
            endColumn,
          ]),
        );
        expect(run.status).toBe(status);
        expect(findings).toEqual(expected);
      },
    );
  });
});
