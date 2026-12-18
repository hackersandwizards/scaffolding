import oxlintTemplate from "../template/.oxlintrc.json";
import ownPackage from "../package.json";
import templateMcp from "../template/.mcp.json";
import templateSettings from "../template/.claude/settings.json";
import {
  afterAll,
  describe,
  test,
  expect,
  vi,
  beforeAll,
  afterEach,
  assert,
  beforeEach,
} from "vitest";
import {
  existsSync,
  symlinkSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  chmodSync,
  rmSync,
  renameSync,
  cpSync,
  statSync,
  lstatSync,
  readdirSync,
  readlinkSync,
} from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { rejection } from "../lib/rejection.js";
import { spawnSync } from "node:child_process";
import { runOxlint, oxlintConfiguration, oxlintRestrictionFindings } from "../lib/oxlint.ts";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { auditAllow } from "../lib/allow-entries.ts";
import { testDirectory } from "./test-directory.ts";
import { jsonObject, isObject, readPackage, installedCommit, tagCommit } from "../lib/repo.ts";
import {
  PREVIEW,
  acme,
  allowPairs,
  bin,
  branchChecks,
  browserDebugTarget,
  containingText,
  expectGuideAfter,
  expectationTest,
  expectedValueCases,
  exploreFixture,
  fileLines,
  fiveExpectations,
  fixtureGuide,
  fixturePackage,
  functionLines,
  install,
  installed,
  lines,
  made,
  malformedAllow,
  matchingText,
  nestedChecks,
  ownHead,
  ownVersion,
  prepareGit,
  rawFinding,
  remotes,
  removeFixture,
  repo,
  requireFixtureSuccess,
  run,
  scaffolded,
  sh,
  sixExpectations,
  staleAllow,
  sweepFixtures,
  temp,
  thrownError,
  vitestExample,
  vitestImports,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

describe("test fixture lifetime", () => {
  let dir: string;

  test("creates a temporary directory for the running test", () => {
    dir = temp();
    expect(existsSync(dir)).toBe(true);
  });

  afterAll(() => {
    expect(existsSync(dir)).toBe(false);
  });
});

test("fixture cleanup propagates filesystem errors besides disappearance", () => {
  const dir = temp();
  const name = "scaffolding-test-loop";
  symlinkSync(name, join(dir, name));
  expect(() => sweepFixtures(dir)).toThrow(/ELOOP/);
});

test("unexpected browser target failure surfaces", async () => {
  using request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ webSocketDebuggerUrl: "ws://example.test" }))
    .mockRejectedValueOnce(new Error("debug target fault"));
  expect(await rejection(browserDebugTarget(1, "about:blank"))).toContain("debug target fault");
  expect(request).toHaveBeenCalledWith("http://127.0.0.1:1/json/new?about:blank", {
    method: "PUT",
  });
});

test("ordinary Node property tests still enforce the coverage threshold", () => {
  const { dir, property, path } = exploreFixture("node");
  const control = spawnSync(process.execPath, ["run", "test:coverage", property], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: path },
  });
  const output = stripVTControlCharacters(control.stdout + control.stderr);
  expect(control.status, output).toBe(1);
  expect(output).toMatch(/Tests\s+2 passed/);
  expect(output).toMatch(/Coverage for lines .* does not meet global threshold/);
});

describe.each([
  { runtime: "node", folder: undefined },
  { runtime: "bun", folder: undefined },
  { runtime: "bun", folder: "test/pages" },
  { runtime: "bun", folder: "test/browser" },
] as const)(
  "the consumer explore command runs aliased properties on $runtime (browser folder $folder)",
  ({ runtime, folder }) => {
    let dir: string, property: string, path: string | undefined, source: string, config: string;
    beforeAll(() => {
      ({ dir, property, path } = exploreFixture(runtime, folder));
      source = readFileSync(join(dir, property), "utf8");
      config = readFileSync(join(dir, "vitest.config.mjs"), "utf8");
    });
    afterEach(() => write(dir, { [property]: source, "vitest.config.mjs": config }));
    const explore = () => {
      const result = spawnSync(process.execPath, ["run", "explore", "--seed", "-188"], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: path,
          CI: undefined,
          GIT_INDEX_FILE: undefined,
          SCAFFOLDING_CHANGED: undefined,
          SCAFFOLDING_GIT_HOOK: undefined,
          SCAFFOLDING_TEST_TIMEOUT_MS: "6000",
        },
      });
      return {
        status: result.status,
        stdout: stripVTControlCharacters(result.stdout),
        stderr: stripVTControlCharacters(result.stderr),
      };
    };
    test("reports the search plan and passes without coverage", () => {
      const result = explore();
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("seed -188, 512 runs per property");
      expect(result.stdout).toMatch(/Tests\s+1 passed/);
      expect(result.stdout).not.toContain("Coverage enabled");
    });

    test("reports the original seed and shrunk counterexample", () => {
      write(dir, { [property]: source.replace("toBeGreaterThan(0)", "toBe(0)") });
      const failing = explore();
      expect(failing.status, failing.stdout + failing.stderr).toBe(1);
      const output = failing.stdout + failing.stderr;
      expect(output).toContain("with seed=-188");
      expect(output).toContain("Counterexample: [1]");
    });

    test("runs a direct test without the exploration plan", () => {
      writeFileSync(join(dir, "vitest.config.mjs"), "export default {};");
      const direct = spawnSync(process.execPath, ["run", "test:run", property], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: path,
          SCAFFOLDING_EXPLORING: undefined,
          SCAFFOLDING_EXPLORE_SEED: "42",
          SCAFFOLDING_EXPLORE_RUNS: "2",
        },
      });
      expect(direct.status, direct.stdout + direct.stderr).toBe(0);
    });
  },
);

test.each([
  ["CI", "CI", "1"],
  ["git hook", "SCAFFOLDING_GIT_HOOK", "1"],
  ["git hook", "GIT_INDEX_FILE", "index"],
  ["gate", "SCAFFOLDING_CHANGED", "0"],
  ["gate", "SCAFFOLDING_CHANGED", "1"],
])("explore refuses %s before choosing a seed (%s=%s)", (context, variable, value) => {
  const result = spawnSync(process.execPath, ["--no-env-file", bin("scaffolding-explore")], {
    cwd: temp(),
    encoding: "utf8",
    env: {
      ...process.env,
      CI: undefined,
      SCAFFOLDING_GIT_HOOK: undefined,
      GIT_INDEX_FILE: undefined,
      SCAFFOLDING_CHANGED: undefined,
      [variable]: value,
    },
  });
  expect(result.status, result.stdout + result.stderr).toBe(2);
  expect(result.stderr).toContain(context);
  expect(result.stdout).toBe("");
});

test("the installed pre-commit hook marks the commands it calls", () => {
  const dir = repo({
    "package.json": JSON.stringify({
      scripts: {
        "check:staged": `env -u CI -u GIT_INDEX_FILE "${process.execPath}" --no-env-file "${bin("scaffolding-explore")}"`,
      },
    }),
  });
  mkdirSync(join(dir, "node_modules"));
  write(dir, {
    ".githooks/pre-commit": readFileSync(
      join(import.meta.dirname, "../template/.githooks/pre-commit"),
      "utf8",
    ),
  });
  chmodSync(join(dir, ".githooks/pre-commit"), 0o755);
  prepareGit(dir, ["config", "core.hooksPath", ".githooks"]);
  const commit = sh(dir, ["commit", "--allow-empty", "-m", "exercise pre-commit"]);
  expect(commit.status).toBe(1);
  expect(commit.stderr.toString()).toContain("cannot run inside a git hook");
  expect(commit.stdout.toString()).not.toContain("seed");
});

test("Vitest assertion lint accepts property callbacks with both assertion rules active", () => {
  const dir = temp();
  const root = join(import.meta.dirname, "..");
  const missing = "missing.prop.test.js";
  const standalone = "standalone.prop.test.js";
  write(dir, {
    ".oxlintrc.json": JSON.stringify({ extends: [join(root, "config/oxlint.json")] }),
    [missing]: 'import { test } from "vitest";\ntest("missing assertion", () => {});',
    [standalone]: `import { expect } from "vitest";\nexpect(true).toBe(true);`,
  });
  const passing = runOxlint(root, ["test/changed-steps.prop.test.ts"], true);
  expect(passing.status, passing.stdout + passing.stderr).toBe(0);
  const failing = runOxlint(dir, [missing, standalone], true);
  expect(failing.status).toBe(1);
  const output = failing.stdout + failing.stderr;
  expect(output).toMatch(/missing\.prop\.test\.js:[^\n]*vitest\(expect-expect\)/);
  expect(output).toMatch(/standalone\.prop\.test\.js:[^\n]*vitest\(no-standalone-expect\)/);
});
describe.each([
  {
    rule: "expect-expect",
    rules: ["expect-expect"],
    failing: 'import { test } from "vitest";\ntest("example", () => {});',
    passing: `${vitestImports}function expectSomething() { expect(1).toBe(1); }\ntest("example", () => expectSomething());`,
  },
  {
    rule: "no-conditional-expect in catch",
    rules: ["no-conditional-expect"],
    failing: `${vitestImports}test("bad JSON", () => {
      try { JSON.parse("bad"); } catch (error) { expect(error).toBeInstanceOf(SyntaxError); }
    });`,
    passing: `${vitestImports}test("bad JSON", () => expect(() => JSON.parse("bad")).toThrow(SyntaxError));`,
  },
  {
    rule: "no-focused-tests",
    rules: ["no-focused-tests"],
    failing: vitestExample.replace("test(", "test.only("),
    passing: vitestExample,
  },
  {
    rule: "no-disabled-tests",
    rules: ["no-disabled-tests"],
    failing: vitestExample.replace("test(", "test.skip("),
    passing: vitestExample,
  },
  {
    rule: "no-commented-out-tests",
    rules: ["no-commented-out-tests"],
    failing: "// it (something)\n",
    passing: vitestExample,
  },
  {
    rule: "no-identical-title",
    rules: ["no-identical-title"],
    failing: `import { describe, expect, test } from "vitest";
    describe("group", () => { test("first", () => expect(1).toBe(1)); test("first", () => expect(2).toBe(2)); });`,
    passing: `import { describe, expect, test } from "vitest";
    describe("group", () => { test("first", () => expect(1).toBe(1)); test("second", () => expect(2).toBe(2)); });`,
  },
  {
    rule: "valid-expect",
    rules: ["valid-expect"],
    failing: `${vitestImports}test("example", () => { expect(1); });`,
    passing: `${vitestImports}test("example", () => expect(1, "message").toBe(1));`,
  },
  {
    rule: "require-to-throw-message",
    rules: ["require-to-throw-message"],
    failing: `${vitestImports}test("error", () => expect(${thrownError}).toThrow());`,
    passing: `${vitestImports}test("error", () => expect(${thrownError}).toThrow("text"));`,
  },
  {
    rule: "valid-title",
    rules: ["valid-title"],
    failing: vitestExample.replace('"example"', '""'),
    passing: vitestExample,
  },
  {
    rule: "no-duplicate-hooks",
    rules: ["no-duplicate-hooks"],
    failing: `import { beforeEach, describe, expect, test } from "vitest";
    describe("group", () => { beforeEach(() => {}); beforeEach(() => {}); test("example", () => expect(1).toBe(1)); });`,
    passing: `import { beforeEach, describe, expect, test } from "vitest";
    describe("group", () => { beforeEach(() => {}); test("example", () => expect(1).toBe(1)); });`,
  },
  {
    rule: "no-import-node-test",
    rules: ["no-import-node-test"],
    failing: 'import "node:test";',
    passing: vitestExample,
  },
  {
    rule: "no-conditional-expect in if",
    rules: ["no-conditional-in-test", "no-conditional-expect"],
    failing: `${vitestImports}test("example", () => { expect(1).toBe(1); if (Number("1")) expect(1).toBe(1); });`,
    passing: vitestExample,
  },
] as const)("Oxlint Vitest: $rule", ({ rules, failing, passing }) => {
  let dir: string;
  beforeAll(() => {
    dir = repo({ ".oxlintrc.json": JSON.stringify(oxlintTemplate), "example.test.js": passing });
    install(dir);
  });
  afterEach(() => write(dir, { "example.test.js": passing }));
  const check = () =>
    spawnSync(process.execPath, ["--no-env-file", join(import.meta.dirname, "../lib/oxlint.ts")], {
      cwd: dir,
      encoding: "utf8",
    });

  test("reports the configured rule and its guide", () => {
    write(dir, { "example.test.js": failing });
    const red = check();
    expect(red.status, red.stdout + red.stderr).toBe(1);
    const [findings, ...guides] = red.stdout.split(/\n\n(?=\[guide\] )/);
    expect(guides.map((guide) => guide.trimEnd())).toEqual(rules.map(fixtureGuide));
    expect(Array.from(findings.matchAll(/vitest\(([^)]+)\)/g), ([, rule]) => rule)).toEqual(rules);
  });

  test("accepts the passing control without a guide", () => {
    const green = check();
    expect(green.status, green.stdout + green.stderr).toBe(0);
    expect(green.stdout).not.toContain("[guide]");
  });
});
test.each([
  {
    name: "six expectations",
    source: expectationTest(sixExpectations.join("\n")),
    code: 1,
    findings: ["test/example.js:7:1 vitest(max-expects)"],
    guides: ["max-expects"],
  },
  {
    name: "five expectations",
    source: expectationTest(fiveExpectations),
    code: 0,
    findings: [],
    guides: [],
  },
  {
    name: "six expectations in a helper",
    source: `${vitestImports}function expectAll() { ${sixExpectations.join("\n")} }\ntest("checks helper output", () => expectAll());`,
    code: 1,
    findings: ["test/example.js:7:1 vitest(max-expects)"],
    guides: ["max-expects"],
  },
  {
    name: "if",
    source: expectationTest(
      "const input = 1; let result = 0; if (input) result = input; expect(result).toBe(1);",
    ),
    code: 1,
    findings: ["test/example.js:2:64 vitest(no-conditional-in-test)"],
    guides: ["no-conditional-in-test"],
  },
  {
    name: "conditional operator",
    source: expectationTest(
      "const input = 0; const result = input ? input : 0; expect(result).toBe(0);",
    ),
    code: 1,
    findings: ["test/example.js:2:63 vitest(no-conditional-in-test)"],
    guides: ["no-conditional-in-test"],
  },
  {
    name: "nullish coalescing",
    source: expectationTest(
      "const input = undefined; const result = input ?? 0; expect(result).toBe(0);",
    ),
    code: 1,
    findings: ["test/example.js:2:71 vitest(no-conditional-in-test)"],
    guides: ["no-conditional-in-test"],
  },
  {
    name: "a table with the same inputs and outputs",
    source: expectedValueCases,
    code: 0,
    findings: [],
    guides: [],
  },
])("Oxlint checks test design for $name", ({ source, code, findings, guides }) => {
  const dir = repo({ ".oxlintrc.json": JSON.stringify(oxlintTemplate), "test/example.js": source });
  install(dir);
  const result = spawnSync(
    process.execPath,
    ["--no-env-file", join(import.meta.dirname, "../lib/oxlint.ts")],
    { cwd: dir, encoding: "utf8" },
  );
  const [report, ...guideBlocks] = result.stdout.split(/\n\n(?=\[guide\] )/);
  const diagnostics = Array.from(
    report.matchAll(/^([^:\n]+):(\d+):(\d+): (?:error|warning) ([\w-]+\([\w-]+\)):/gm),
    ([, file, line, column, rule]) => `${file}:${line}:${column} ${rule}`,
  );
  expect(result.status, result.stdout + result.stderr).toBe(code);
  expect(diagnostics, report).toEqual(findings);
  expect(guideBlocks.map((guide) => guide.trimEnd())).toEqual(guides.map(fixtureGuide));
});

test.each<{ rule: string; failing: string; passing: Record<string, string> }>([
  {
    rule: "complexity",
    failing: `export function visit(open) {\n${branchChecks.repeat(10)}}\n`,
    passing: { "src/example.js": `export function visit(open) {\n${branchChecks.repeat(9)}}\n` },
  },
  {
    rule: "max-depth",
    failing: nestedChecks(5),
    passing: { "src/example.js": nestedChecks(4) },
  },
  {
    rule: "max-params",
    failing: "export function add(a, b, c, d) { return a + b + c + d; }\n",
    passing: { "src/example.js": "export function add(a, b, c) { return a + b + c; }\n" },
  },
  {
    rule: "max-lines-per-function",
    failing: functionLines(49),
    passing: { "src/example.js": functionLines(48), "example.spec.js": functionLines(49) },
  },
  {
    rule: "max-lines",
    failing: fileLines(301),
    passing: { "src/example.js": fileLines(300), "test/nested/example.js": fileLines(301) },
  },
])("Oxlint checks consumer code design for $rule", ({ rule, failing, passing }) => {
  const dir = repo({
    ".oxlintrc.json": JSON.stringify(oxlintTemplate),
    "src/example.js": failing,
  });
  install(dir);
  const check = () =>
    spawnSync(process.execPath, ["--no-env-file", join(import.meta.dirname, "../lib/oxlint.ts")], {
      cwd: dir,
      encoding: "utf8",
    });
  const red = check();
  expect(red.status, red.stdout + red.stderr).toBe(1);
  const [report, ...guides] = red.stdout.split(/\n\n(?=\[guide\] )/);
  const findings = Array.from(report.matchAll(/: error [\w-]+\(([\w-]+)\):/g), ([, id]) => id);
  expect(findings, report).toEqual([rule]);
  expect(guides.map((guide) => guide.trimEnd())).toEqual([fixtureGuide(rule)]);

  write(dir, passing);
  const green = check();
  expect(green.status, green.stdout + green.stderr).toBe(0);
  expect(green.stdout).not.toContain("[guide]");
});

test("Oxlint exempts Astro test fixtures from both length limits", () => {
  const source = `---\n${functionLines(49)}${fileLines(301)}---\n`;
  const dir = repo({
    ".oxlintrc.json": JSON.stringify(oxlintTemplate),
    "test/nested/example.astro": source,
    "example.spec.astro": source,
  });
  install(dir);
  const result = runOxlint(dir, ["."], true);
  expect(result.status, result.stdout + result.stderr).toBe(0);
});

test("Oxlint enforces expect-expect in test folders and stays out of non-test files", () => {
  const file = "tests/nested/example.js";
  const dir = repo({
    ".oxlintrc.json": JSON.stringify(oxlintTemplate),
    [file]: `
      import { test } from "vitest";
      import * as fc from "fast-check";
      test("integer", () => fc.assert(fc.property(fc.integer(), Number.isInteger)));
    `,
    "src/example.js": "// it (something)\n",
    "src/example.astro": "---\n// it (something)\n---\n<p>Example</p>\n",
  });
  install(dir);
  const result = runOxlint(dir, ["."], true);
  expect(result.status, result.stdout + result.stderr).toBe(0);
  write(dir, { [file]: 'import { test } from "vitest";\ntest("missing assertion", () => {});' });
  const missing = runOxlint(dir, ["."], true);
  expect(missing.status, missing.stdout + missing.stderr).toBe(1);
  expect(missing.stdout).toMatch(/^tests\/nested\/example\.js:.*vitest\(expect-expect\)/m);
});

describe("ESLint enforces the shared property API, budgets and exploration filenames", () => {
  let dir: string;
  const root = join(import.meta.dirname, "..");
  const property = "example.prop.test.js";
  const ordinary = "example.test.js";
  const imports = `import { fc as arbitraries, test as propertyTest } from "@hackersandwizards/scaffolding/property";
import { expect } from "vitest";`;
  beforeAll(() => {
    dir = temp();
    write(dir, {
      "eslint.config.mjs": `export { default } from ${JSON.stringify(join(root, "config/eslint.js"))};`,
    });
  }, limit(10_000));
  const lint = (path: string, source: string) => {
    write(dir, { [path]: source });
    const result = spawnSync(
      process.execPath,
      ["--bun", join(root, "node_modules/.bin/eslint"), path],
      { cwd: dir, encoding: "utf8" },
    );
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const callback = "(value) => expect(Number.isInteger(value)).toBe(true)";
  const call = (options = "", body = callback) =>
    `propertyTest.prop([arbitraries.integer()]${options})("an integer", ${body});`;
  const shared = (options = "", body = callback) => `${imports}\n${call(options, body)}`;
  test.each([
    ["shared property examples", property, shared(", { examples: [[1]] }")],
    [
      "an aliased Vitest example",
      ordinary,
      'import { test as example, expect } from "vitest"; example("works", () => expect(true).toBe(true));',
    ],
    [
      "a local fc helper",
      ordinary,
      'import { test, expect } from "vitest"; const fc = { assert: () => true }; test("local helper", () => expect(fc.assert()).toBe(true));',
    ],
  ])(
    "accepts %s",
    (_, file, source) => {
      expect(lint(file, source)).toEqual({ status: 0, output: "" });
    },
    limit(10_000),
  );
  test.each([
    [
      property,
      shared("", "(value) => { Number.isInteger(value); }"),
      "A property callback must assert",
    ],
    [ordinary, shared(), "Move this property to a *.prop.test.* file"],
    [property, shared(", { seed: 1 }"), "Use the shared property seed and case count"],
    [property, shared(', { "numRuns": 1 }'), "Use the shared property seed and case count"],
    [property, shared(", { ...{ numRuns: 1 } }"), "Use the shared property seed and case count"],
    [
      ordinary,
      'import fc from "fast-check"; export const value = fc.integer();',
      "Import from @hackersandwizards/scaffolding/property",
    ],
    [
      ordinary,
      'import { test as propertyTest } from "@fast-check/vitest"; export { propertyTest };',
      "Import from @hackersandwizards/scaffolding/property",
    ],
    [
      ordinary,
      'import { fc } from "@hackersandwizards/scaffolding/property"; fc.assert(fc.property(fc.integer(), () => true));',
      "Use test.prop from @hackersandwizards/scaffolding/property",
    ],
    [
      property,
      `${shared()}\nimport { test as example } from "vitest"; example.each([true])("an example", (value) => expect(value).toBe(true));`,
      "Move this example to an ordinary test file",
    ],
    [
      property,
      'import { test, expect } from "vitest"; test.prop([])("wrong test", () => expect(true).toBe(true));',
      "Use test.prop from @hackersandwizards/scaffolding/property",
    ],
  ])(
    "rejects invalid property API case %# in %s",
    (file, source, message) => {
      const result = lint(file, source);
      expect(result.status, source + result.output).toBe(1);
      expect(result.output).toContain(message);
    },
    limit(10_000),
  );
});
test.each([
  {
    scenario: "root and nested matches",
    entries: [{ check: "x", path: "**/x.ts", reason: "r" }],
    findings: [
      ["x.ts", "t"],
      ["a/b/x.ts", "t"],
    ],
    expected: [],
  },
  {
    scenario: "zero intermediate folders",
    entries: [{ check: "x", path: "a/**/b.ts", reason: "r" }],
    findings: [["a/b.ts", "t"]],
    expected: [],
  },
  {
    scenario: "every list item used",
    entries: [allowPairs],
    findings: [
      ["a", "x"],
      ["b", "y"],
    ],
    expected: [],
  },
  {
    scenario: "unused list items",
    entries: [allowPairs],
    findings: [["a", "x"]],
    expected: [
      rawFinding("package.json", JSON.stringify({ ...allowPairs, path: "b" }), staleAllow),
      rawFinding("package.json", JSON.stringify({ ...allowPairs, text: "y" }), staleAllow),
    ],
  },
  {
    scenario: "non-string path",
    entries: [{ check: "x", path: 5, reason: "r" }],
    findings: [["a", "t"]],
    expected: [
      rawFinding("a", "t"),
      rawFinding("package.json", '{"check":"x","path":5,"reason":"r"}', malformedAllow),
    ],
  },
] as const)("allow entries cover or explain $scenario", ({ entries, findings, expected }) => {
  expect(
    auditAllow(
      { scaffolding: { allow: [...entries] } } as Parameters<typeof auditAllow>[0],
      "x",
      findings.map(([path, text]) => rawFinding(path, text)),
    ),
  ).toEqual(expected);
});

// Before anything else runs: in an empty folder outside a repository, with neither betterleaks nor a
// Chrome to find.
describe("command help", () => {
  let dir: string;
  beforeAll(() => {
    dir = temp();
  });
  const help = (path: string, args = ["--help"]) =>
    spawnSync(process.execPath, ["--no-env-file", join(import.meta.dirname, "..", path), ...args], {
      cwd: dir,
      env: { PATH: "/usr/bin:/bin", HOME: dir },
      encoding: "utf8",
    });
  const helpText = new Map(Object.keys(ownPackage.bin).map((name) => [name, "\nRuns in: "]));
  helpText.set("check-lock", "\nRuns the command under the checkout's lock:");
  const commands = Object.entries(ownPackage.bin).map(([name, path]) => ({
    name,
    path,
    text: helpText.get(name),
  }));

  test.each(commands)("$name answers --help first on stdout", ({ name, path, text }) => {
    const result = help(path);
    const [usage] = result.stdout.split("\n");
    expect({ status: result.status, stderr: result.stderr, usage }).toEqual({
      status: 0,
      stderr: "",
      usage: matchingText(new RegExp(`^usage: ${name}( |$)`)),
    });
    assert(text, "a help footer must be defined for this command");
    expect(result.stdout).toContain(text);
  });
  test("explains a rejected check invocation", () => {
    const result = help(ownPackage.bin.scaffolding, ["check", "--changed", "HEAD"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(
      "[scaffolding] Invalid scaffolding invocation. Use the command and argument forms below, or run scaffolding --help for details.",
    );
    expect(result.stderr).toContain(
      "usage: scaffolding check [--changed [<from>..<to>...] | --no-browser]",
    );
  });

  test("explains why scaffolding help is unavailable when its row is missing", () => {
    using fixture = testDirectory();
    write(fixture.folder, {
      "lib/help.ts": readFileSync(join(import.meta.dirname, "../lib/help.ts"), "utf8"),
      "docs/commands.md": "| `other` | on demand | Runs another command. |\n",
      "bin/scaffolding.ts": 'import { help } from "../lib/help.ts";\nhelp("scaffolding");\n',
    });
    const result = spawnSync(
      process.execPath,
      ["--no-env-file", join(fixture.folder, "bin/scaffolding.ts"), "--help"],
      { cwd: fixture.folder, encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "Help for scaffolding is unavailable because its row is missing from scaffolding's docs/commands.md. Report the missing row to the package maintainer or restore it in the scaffolding source checkout.",
    );
  });

  test("check-lock passes a later --help to its command", () => {
    expect(help(ownPackage.bin["check-lock"], ["printf", "%s\\n", "--help"]).stdout).toBe(
      "--help\n",
    );
  });
});

describe("check-coupling", () => {
  const fx = repo({
    "package.json": JSON.stringify(fixturePackage, null, 2),
    "src/ok.ts":
      'import { t } from "@acme/pkg/tokens";\nimport e from "@acme/pkg/elements/a.css";\nimport { y } from "./in-repo";\n',
    "src/in-repo.ts": "export const y = 1;\n",
    "src/bad-sibling.ts": 'import { x } from "../../other/util";\n',
    "src/bad-exports.ts": 'import { s } from "@acme/pkg/internal/secret.ts";\n',
    "styles/bad.css": '@import "../../other/theme.css";\n@import "@acme/pkg/internal/x.css";\n',
    "src/__tests__/a.test.ts":
      'import { x } from "../../../other/util";\nconst data = "../../../../escape";\n',
    ...acme,
  });

  test("finds each planted case and nothing in the controls", () => {
    const r = run(fx, [bin("check-coupling")]);
    expect(r.code).toBe(1);
    const found = lines(r.out, "check-coupling");
    expect(found).toEqual([
      "[check-coupling] package.json: path leaves the repository; take it from the package its owner publishes (../other/util.ts)",
      "[check-coupling] package.json: path leaves the repository; take it from the package its owner publishes (../other)",
      "[check-coupling] src/__tests__/a.test.ts: path leaves the repository; take it from the package its owner publishes (../../../other/util)",
      "[check-coupling] src/bad-exports.ts: not in the exports of @acme/pkg: import a subpath listed in @acme/pkg's package.json exports, or add this subpath to @acme/pkg's exports and release a new tag; do not silence with scaffolding.allow (@acme/pkg/internal/secret.ts)",
      "[check-coupling] src/bad-sibling.ts: path leaves the repository; take it from the package its owner publishes (../../other/util)",
      "[check-coupling] styles/bad.css: path leaves the repository; take it from the package its owner publishes (../../other/theme.css)",
      "[check-coupling] styles/bad.css: not in the exports of @acme/pkg: import a subpath listed in @acme/pkg's package.json exports, or add this subpath to @acme/pkg's exports and release a new tag; do not silence with scaffolding.allow (@acme/pkg/internal/x.css)",
      "[check-coupling] package.json: Git dependency not pinned to a version tag: append a semver tag (#vX.Y.Z) to the Git URL in package.json (or run raise-pins), then run bun install (@acme/unpinned@github:acme/unpinned)",
      "[check-coupling] package.json: Git dependency not pinned to a version tag: append a semver tag (#vX.Y.Z) to the Git URL in package.json (or run raise-pins), then run bun install (@acme/branch@git+https://github.com/acme/branch.git#main)",
      "[check-coupling] package.json: local path dependency: replace the file:/link:/portal: specifier in package.json with a pinned Git tag (git+https://...#vX.Y.Z) or registry version, then run bun install (@acme/local@file:../other)",
    ]);
    expect(r.out).not.toContain("src/ok.ts");
    expect(r.out).not.toContain("escape");
    expect(r.out).not.toContain("registry@");
  });

  const installedPin = (version: string) => ({
    "node_modules/@acme/pkg/package.json": JSON.stringify({ version }),
  });
  test.each([
    { installation: "installed", files: installedPin("1.2.0"), code: 0, diagnostics: [] },
    {
      installation: "out of date",
      files: installedPin("1.1.0"),
      code: 1,
      diagnostics: [containingText("node_modules holds 1.1.0, not the pinned 1.2.0")],
    },
    {
      installation: "missing",
      files: {},
      code: 1,
      diagnostics: [containingText("node_modules holds nothing")],
    },
  ])(
    "check-coupling checks a Git pin with an $installation install",
    ({ files, code, diagnostics }) => {
      const dir = repo({
        "package.json": JSON.stringify({ dependencies: { "@acme/pkg": "github:acme/pkg#v1.2.0" } }),
        ...files,
      });
      const result = run(dir, [bin("check-coupling")]);
      expect({ code: result.code, diagnostics: lines(result.out, "check-coupling") }).toEqual({
        code,
        diagnostics,
      });
    },
  );

  test("checks only staged files with --staged", () => {
    const dir = repo({ "package.json": "{}", "src/old.ts": 'import "../../x";\n' });
    write(dir, { "src/new.ts": 'import "../../y";\n' });
    sh(dir, ["add", "src/new.ts"]);
    const found = lines(run(dir, [bin("check-coupling"), "--staged"]).out, "check-coupling");
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("src/new.ts");
  });

  test("the full run judges the files the next commit adds, as the commit hook will", () => {
    const dir = repo({ "package.json": "{}", "src/gone.ts": "export {};\n" });
    write(dir, { "catalog/Type.astro": 'const BRAND = "../../node_modules/x";\n' });
    rmSync(join(dir, "src/gone.ts"));
    const want = [
      "[check-coupling] catalog/Type.astro: path leaves the repository; take it from the package its owner publishes (../../node_modules/x)",
    ];
    expect(lines(run(dir, [bin("check-coupling")]).out, "check-coupling")).toEqual(want);
    sh(dir, ["add", "catalog/Type.astro"]);
    expect(lines(run(dir, [bin("check-coupling"), "--staged"]).out, "check-coupling")).toEqual(
      want,
    );
  });

  test("CSS from company packages comes only from brand's exports, the shell's only under catalog/", () => {
    const dir = repo({
      "package.json": JSON.stringify({ name: "@hackersandwizards/fx" }),
      "node_modules/@hackersandwizards/brand/package.json": JSON.stringify({
        exports: {
          "./tokens.css": "./tokens/tokens.css",
          "./fonts/*": "./tokens/fonts/*",
          "./elements.css": {
            style: "./elements/elements.css",
            default: "./elements/elements.css",
          },
        },
      }),
      "src/cond.css": '@import "../node_modules/@hackersandwizards/brand/elements/elements.css";\n',
      "src/fonts.css":
        '@font-face { src: url("../node_modules/@hackersandwizards/brand/tokens/fonts/inter.woff2"); }\n@font-face { src: url(../node_modules/@hackersandwizards/brand/fonts/inter.woff2); }\n@import "../node_modules/@hackersandwizards/brand/tokens.css";\n',
      "src/ok.css": '@import "@hackersandwizards/brand/tokens.css";\n@import "./own.css";\n',
      "src/own.css": "a { color: red; }\n",
      "src/self.ts": 'import "@hackersandwizards/fx/x.css";\n',
      "src/deep.astro":
        '<link rel="stylesheet" href="../node_modules/@hackersandwizards/brand/expert/expert.css" />\n',
      "src/admin.ts": 'import "@hackersandwizards/admin/site.css";\n',
      "src/shell.ts": 'import "@hackersandwizards/scaffolding/catalog/catalog.css";\n',
      "catalog/shell.ts": 'import "@hackersandwizards/scaffolding/catalog/catalog.css";\n',
      "catalog/astro.config.ts": 'export const css = ["@hackersandwizards/documents/doc.css"];\n',
      "test/a.test.ts": 'const planted = "@hackersandwizards/admin/site.css";\n',
      "src/disk.css": '@source "../node_modules/@hackersandwizards/brand/tokens/tokens.css";\n',
      "src/named.css": '@import "@hackersandwizards/brand/tokens/tokens.css";\n',
      "node_modules/@hackersandwizards/slides/package.json": JSON.stringify({
        exports: {
          "./styles/slides.css": "./styles/slides.css",
          "./styles/x.css": "./styles/x.css",
        },
        scaffolding: { styles: ["./styles/slides.css"] },
      }),
      "src/deck.css": '@import "@hackersandwizards/slides/styles/slides.css";\n',
      "src/deck-disk.ts":
        'export const sheet = "./node_modules/@hackersandwizards/slides/styles/slides.css";\n',
      "src/deck-other.css": '@import "@hackersandwizards/slides/styles/x.css";\n',
    });
    const found = lines(run(dir, [bin("check-coupling")]).out, "check-coupling");
    expect(found.sort()).toEqual([
      "[check-coupling] catalog/astro.config.ts: styles come from brand's exports, an engine's scaffolding.styles or this repository: import the stylesheet from @hackersandwizards/brand, move the CSS into this repository, or use the owning engine's composer. If the composer cannot supply the styles, declare the stylesheet in the engine's package.json scaffolding.styles and exports (@hackersandwizards/documents/doc.css)",
      "[check-coupling] src/admin.ts: styles come from brand's exports, an engine's scaffolding.styles or this repository: import the stylesheet from @hackersandwizards/brand, move the CSS into this repository, or use the owning engine's composer. If the composer cannot supply the styles, declare the stylesheet in the engine's package.json scaffolding.styles and exports (@hackersandwizards/admin/site.css)",
      `[check-coupling] src/deck-disk.ts: ${installed} (node_modules/@hackersandwizards/slides/styles/slides.css)`,
      "[check-coupling] src/deck-other.css: styles come from brand's exports, an engine's scaffolding.styles or this repository: import the stylesheet from @hackersandwizards/brand, move the CSS into this repository, or use the owning engine's composer. If the composer cannot supply the styles, declare the stylesheet in the engine's package.json scaffolding.styles and exports (@hackersandwizards/slides/styles/x.css)",
      `[check-coupling] src/deep.astro: ${installed} (node_modules/@hackersandwizards/brand/expert/expert.css)`,
      "[check-coupling] src/fonts.css: a stylesheet names a disk path only to a file @hackersandwizards/brand exports: import an exported path of @hackersandwizards/brand instead, or export the file in @hackersandwizards/brand's package.json exports and release a new tag; do not silence with scaffolding.allow (node_modules/@hackersandwizards/brand/fonts/inter.woff2)",
      "[check-coupling] src/fonts.css: not in the exports of @hackersandwizards/brand: import a subpath listed in @hackersandwizards/brand's package.json exports, or add this subpath to @hackersandwizards/brand's exports and release a new tag; do not silence with scaffolding.allow (@hackersandwizards/brand/tokens.css)",
      "[check-coupling] src/named.css: not in the exports of @hackersandwizards/brand: import a subpath listed in @hackersandwizards/brand's package.json exports, or add this subpath to @hackersandwizards/brand's exports and release a new tag; do not silence with scaffolding.allow (@hackersandwizards/brand/tokens/tokens.css)",
      "[check-coupling] src/shell.ts: the catalog shell's styles load only under catalog/: remove this @hackersandwizards/scaffolding CSS import from application code and use @hackersandwizards/brand exports or local styles instead, or move the file under catalog/ (@hackersandwizards/scaffolding/catalog/catalog.css)",
    ]);
  });

  test("code reaches an installed company package through exports or bin, not a disk path", () => {
    const dir = repo({
      "package.json": JSON.stringify({
        name: "@hackersandwizards/fx",
        scripts: { postinstall: "cp node_modules/@hackersandwizards/brand/logos/w.svg public/" },
        scaffolding: {
          allow: [
            {
              check: "coupling",
              path: "scripts/installed.ts",
              text: "node_modules/@hackersandwizards/",
              reason: "lists what bun installed",
            },
          ],
        },
      }),
      "src/logos.ts":
        "export const logo = (f: string) => `node_modules/@hackersandwizards/brand/clients/${f}`;\n",
      "src/root.ts": 'export const brand = join(root, "node_modules/@hackersandwizards/brand");\n',
      "test/story.test.ts":
        'const engine = join(ROOT, "node_modules/@hackersandwizards/slides");\n',
      "src/Page.astro": '<img src="../node_modules/@hackersandwizards/brand/logos/mark.svg" />\n',
      "src/bin.ts": 'export const server = "node_modules/.bin/mcp-fathom-server";\n',
      "src/comment.ts":
        "// node_modules/@hackersandwizards/brand\nconst a = 1; // node_modules/@hackersandwizards/brand\n/*\n  node_modules/@hackersandwizards/brand\n*/\nconst url = 'https://x.dev/a';\n",
      "src/Comment.astro":
        "<!-- node_modules/@hackersandwizards/brand -->\n{/* node_modules/@hackersandwizards/brand */}\n",
      "src/after-source.ts":
        'export const q = "node_modules/@hackersandwizards/brand/x.svg"; // @source\n',
      "src/regex.ts":
        'export const f = (p: string) => p.replace(/^\\/c\\//, "node_modules/@hackersandwizards/brand/c/");\n',
      "src/segments.ts":
        'export const dir = join(root, "node_modules", "@hackersandwizards", "brand");\n',
      "src/tailwind.ts":
        'export const css = `@source "../node_modules/@hackersandwizards/brand/elements";`;\n',
      "src/self.ts": 'export const own = "node_modules/@hackersandwizards/fx/x.svg";\n',
      "src/styles.css": '@source "../node_modules/@hackersandwizards/brand/elements";\n',
      "tools/fonts.py":
        '# node_modules/@hackersandwizards/brand\ndef f():\n    """Reads node_modules/@hackersandwizards/brand."""\nCMD = [\n    """node_modules/@hackersandwizards/brand/data""",\n]\nBRAND = \'node_modules/@hackersandwizards/brand/tokens/fonts\'\nLOGOS = ROOT / \'node_modules\' / \'@hackersandwizards\' / \'brand\' / \'logos\'\nMARKS = Path("node_modules") / "@hackersandwizards"\n',
      "scripts/installed.ts": 'const dir = "node_modules/@hackersandwizards/";\n',
      "src/scope.ts": 'export const at = (n: string) => "node_modules/@hackersandwizards/" + n;\n',
      "og/template.html":
        '<!-- node_modules/@hackersandwizards/brand -->\n<link rel="stylesheet" href="../node_modules/@hackersandwizards/brand/tokens/fonts.css" />\n<style>@font-face { src: url("../node_modules/@hackersandwizards/brand/tokens/fonts/inter.woff2"); }</style>\n<img src="../node_modules/@hackersandwizards/brand/logos/lockup.svg" />\n',
      "mails/brief.json":
        '{ "src": "../node_modules/@hackersandwizards/brand/logos/avatar.png", "url": "https://x.dev/a" }\n',
      "mails/served.json": '{ "src": "../@hackersandwizards/brand/logos/avatar.png" }\n',
      "scripts/fonts.sh":
        "# node_modules/@hackersandwizards/brand\ncp node_modules/@hackersandwizards/brand/tokens/fonts/x.woff2 out/ # copy\n",
      ".github/workflows/ci.yml": "# node_modules/@hackersandwizards/brand\non: push\n",
      "docs/notes.md": "node_modules/@hackersandwizards/brand/logos\n",
    });
    expect(lines(run(dir, [bin("check-coupling")]).out, "check-coupling").sort()).toEqual([
      `[check-coupling] mails/brief.json: ${installed} (node_modules/@hackersandwizards/brand/logos/avatar.png)`,
      `[check-coupling] og/template.html: ${installed} (node_modules/@hackersandwizards/brand/logos/lockup.svg)`,
      `[check-coupling] og/template.html: ${installed} (node_modules/@hackersandwizards/brand/tokens/fonts.css)`,
      `[check-coupling] og/template.html: ${installed} (node_modules/@hackersandwizards/brand/tokens/fonts/inter.woff2)`,
      `[check-coupling] package.json: ${installed} (node_modules/@hackersandwizards/brand/logos/w.svg)`,
      `[check-coupling] scripts/fonts.sh: ${installed} (node_modules/@hackersandwizards/brand/tokens/fonts/x.woff2)`,
      `[check-coupling] src/Page.astro: ${installed} (node_modules/@hackersandwizards/brand/logos/mark.svg)`,
      `[check-coupling] src/after-source.ts: ${installed} (node_modules/@hackersandwizards/brand/x.svg)`,
      `[check-coupling] src/logos.ts: ${installed} (node_modules/@hackersandwizards/brand/clients/)`,
      `[check-coupling] src/regex.ts: ${installed} (node_modules/@hackersandwizards/brand/c/)`,
      `[check-coupling] src/root.ts: ${installed} (node_modules/@hackersandwizards/brand)`,
      `[check-coupling] src/scope.ts: ${installed} (node_modules/@hackersandwizards/)`,
      `[check-coupling] src/segments.ts: ${installed} (node_modules", "@hackersandwizards)`,
      `[check-coupling] test/story.test.ts: ${installed} (node_modules/@hackersandwizards/slides)`,
      `[check-coupling] tools/fonts.py: ${installed} (node_modules") / "@hackersandwizards)`,
      `[check-coupling] tools/fonts.py: ${installed} (node_modules' / '@hackersandwizards)`,
      `[check-coupling] tools/fonts.py: ${installed} (node_modules/@hackersandwizards/brand/data)`,
      `[check-coupling] tools/fonts.py: ${installed} (node_modules/@hackersandwizards/brand/tokens/fonts)`,
    ]);
  });

  test("a package of ours without our scope is ours by its repository's owner", () => {
    const pin = (owner: string, name: string) =>
      `git+https://github.com/${owner}/${name}.git#v1.0.0`;
    const dir = repo({
      "package.json": JSON.stringify({
        name: "fx",
        dependencies: {
          practitioners: pin("hackersandwizards", "practitioners"),
          lodash: pin("lodash", "lodash"),
        },
      }),
      "node_modules/practitioners/package.json": JSON.stringify({
        name: "practitioners",
        version: "1.0.0",
        exports: { "./schema": "./src/lib/schema.ts" },
      }),
      "node_modules/lodash/package.json": JSON.stringify({ name: "lodash", version: "1.0.0" }),
      "src/schema.ts": 'export const s = "node_modules/practitioners/src/lib/schema.ts";\n',
      "src/segments.ts": 'export const d = join(root, "node_modules", "practitioners");\n',
      "src/other.ts": 'export const o = "node_modules/lodash/lodash.js";\n',
    });
    expect(lines(run(dir, [bin("check-coupling")]).out, "check-coupling").sort()).toEqual([
      `[check-coupling] src/schema.ts: ${installed} (node_modules/practitioners/src/lib/schema.ts)`,
      `[check-coupling] src/segments.ts: ${installed} (node_modules", "practitioners)`,
    ]);
  });

  test("a climb after a prefix, a home path into another checkout and a mark in a string count", () => {
    const home = temp();
    mkdirSync(join(home, "dev/org"), { recursive: true });
    const other = join(home, "dev/org/other");
    sh(home, ["init", "-q", other]);
    // dev/org/gone is cloned nowhere: the finding stays the same on every machine.
    const dir = join(home, "dev/org/this");
    renameSync(
      repo({
        "package.json": JSON.stringify({ name: "this" }),
        ".githooks/pre-commit": '#!/bin/sh\ncd "$ROOT/../other"\ncd "$(dirname "$0")/../src"\n',
        "src/a.ts":
          'const a = `${root}/../../other/x.css`;\nconst b = "./../../../other/x.css";\nconst c = "x//y", d = "node_modules/@hackersandwizards/brand/x.ts";\n',
        "src/b.ts":
          'const k = `${process.env.HOME}/dev/org/other/secrets.zsh`;\nconst g = "~/dev/org/gone/x.ts";\nconst own = "~/dev/org/this/src/a.ts";\nconst c = "~/.config/x"; // node_modules/@hackersandwizards/brand/note\nconst e = "it\'s"; // node_modules/@hackersandwizards/brand/note\n',
      }),
      dir,
    );
    expect(
      lines(run(dir, [bin("check-coupling")], { HOME: home }).out, "check-coupling")
        .map((l) => l.replace(/: .*\(/, " ("))
        .sort(),
    ).toEqual([
      "[check-coupling] .githooks/pre-commit ($ROOT/../other)",
      "[check-coupling] src/a.ts (${root}/../../other/x.css)",
      "[check-coupling] src/a.ts (./../../../other/x.css)",
      "[check-coupling] src/a.ts (node_modules/@hackersandwizards/brand/x.ts)",
      "[check-coupling] src/b.ts (${process.env.HOME}/dev/org/other/secrets.zsh)",
      "[check-coupling] src/b.ts (~/dev/org/gone/x.ts)",
    ]);
  });

  test("a linked worktree outside the dev root judges home paths by its repository's dev root", () => {
    const home = temp();
    mkdirSync(join(home, "dev/org"), { recursive: true });
    const dir = join(home, "dev/org/this");
    renameSync(
      repo({
        "package.json": JSON.stringify({ name: "this" }),
        "run.sh":
          'cd ../other\nscratch="$HOME/Library/Caches/claude-code-tmp/$name/"\nlog=~/Library/Caches/claude-code-tmp/x.log\nown=~/dev/org/this/src\nother=~/dev/org/other/x\n',
      }),
      dir,
    );
    const wt = join(home, "Library/Caches/claude-code-tmp/run/wt");
    sh(dir, ["worktree", "add", "-q", "--detach", wt]);
    expect(
      lines(run(wt, [bin("check-coupling")], { HOME: home }).out, "check-coupling")
        .map((l) => l.replace(/: .*\(/, " ("))
        .sort(),
    ).toEqual([
      "[check-coupling] run.sh (../other)",
      "[check-coupling] run.sh (~/dev/org/other/x)",
    ]);
  });

  test("a comment touching the code is no path, and a glob in a string hides none", () => {
    const dir = repo({
      "package.json": JSON.stringify({ name: "fx" }),
      "src/a.css": "a{b:c;}/* node_modules/@hackersandwizards/brand/x.woff2 */\n",
      "src/b.ts":
        'const g = "src/*.ts";\nconst p = "node_modules/@hackersandwizards/brand/x.svg"; // */\n',
    });
    expect(lines(run(dir, [bin("check-coupling")]).out, "check-coupling")).toEqual([
      `[check-coupling] src/b.ts: ${installed} (node_modules/@hackersandwizards/brand/x.svg)`,
    ]);
  });

  describe("coupling allow entries", () => {
    const allow = (entries: object[]) =>
      repo({
        "package.json": JSON.stringify({ scaffolding: { allow: entries } }),
        "src/a.ts": 'import "../../x";\n',
      });
    // Its text names the path it excuses, and package.json is not flagged for it.
    const reasoned = { check: "coupling", path: "src/*.ts", text: "../../x", reason: "test" };
    test("accepts a reasoned entry", () => {
      expect(run(allow([reasoned]), [bin("check-coupling")]).code).toBe(0);
    });
    test.each(["", true])("rejects reason %j", (reason) => {
      expect(run(allow([{ ...reasoned, reason }]), [bin("check-coupling")]).out).toContain(
        'allow entry without a reason: fix the underlying finding and remove this package.json scaffolding.allow entry, or add a non-empty "reason" explaining why the exception is required',
      );
    });
    test("rejects a stale entry", () => {
      const stale = allow([reasoned, { check: "coupling", path: "src/gone.ts", reason: "old" }]);
      expect(run(stale, [bin("check-coupling")]).out).toContain(
        "allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow",
      );
    });
  });
});

test.each([
  ["unset", undefined, 12_000],
  ["scaled", "7500", 18_000],
])("the test-timeout export gives a consumer its %s limit", (_, timeout, expected) => {
  const dir = repo({
    "test-limit.mjs": `import { limit } from "@hackersandwizards/scaffolding/test-timeout";
console.log(limit(12_000));\n`,
  });
  install(dir);
  const result = spawnSync(process.execPath, ["--no-env-file", "test-limit.mjs"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, SCAFFOLDING_TEST_TIMEOUT_MS: timeout },
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe(String(expected));
});
process.env.SCAFFOLDING_GIT_BASE = remotes(["v0.9.0", "v0.10.0", "v0.2.0", "latest"]);

test("check-structure: a bin file is stored executable, and --fix makes it so", () => {
  const dir = repo({
    "package.json": JSON.stringify({ bin: { x: "./bin/x.ts", y: "bin/y.ts" } }),
    "bin/x.ts": "#!/usr/bin/env bun\n",
    "bin/y.ts": "#!/usr/bin/env bun\n",
    "bin/z.ts": "export {};\n",
  });
  chmodSync(join(dir, "bin/y.ts"), 0o755);
  sh(dir, ["update-index", "--chmod=+x", "bin/y.ts"]);
  const binLines = (args: string[] = []) =>
    lines(run(dir, [bin("check-structure"), ...args]).out, "check-structure").filter((l) =>
      l.includes("bin file"),
    );
  expect(binLines()).toEqual([
    "[check-structure] bin/x.ts: a bin file is stored executable (check-structure --fix) (100644)",
  ]);
  run(dir, [bin("check-structure"), "--fix"]);
  expect(binLines()).toEqual([]);
  expect(sh(dir, ["ls-files", "-s", "bin/x.ts"]).stdout.toString().startsWith("100755")).toBe(true);
  // --fix stages the mode alone, never an uncommitted edit.
  sh(dir, ["update-index", "--chmod=-x", "bin/x.ts"]);
  writeFileSync(join(dir, "bin/x.ts"), "#!/usr/bin/env bun\nedited;\n");
  run(dir, [bin("check-structure"), "--fix"]);
  expect(
    sh(dir, ["ls-files", "-s", "bin/x.ts"])
      .stdout.toString()
      .startsWith(`100755 ${sh(dir, ["rev-parse", "HEAD:bin/x.ts"]).stdout.toString().trim()} `),
  ).toBe(true);
});

test("check-structure: a hook with the skeleton's bytes but no executable bit fails, and --fix sets it", () => {
  const dir = repo({ "package.json": "{}" });
  run(dir, [bin("check-structure"), "--fix"]);
  sh(dir, ["add", "-A"]);
  const hookLines = () =>
    lines(run(dir, [bin("check-structure")]).out, "check-structure").filter((l) =>
      l.includes("a hook"),
    );
  expect(hookLines()).toEqual([]);
  chmodSync(join(dir, ".githooks/pre-commit"), 0o644);
  sh(dir, ["update-index", "--chmod=-x", ".githooks/post-merge"]);
  expect(hookLines()).toEqual([
    "[check-structure] .githooks/pre-commit: a hook is executable (check-structure --fix) (100755)",
    "[check-structure] .githooks/post-merge: a hook is executable (check-structure --fix) (100644)",
  ]);
  run(dir, [bin("check-structure"), "--fix"]);
  expect(hookLines()).toEqual([]);
  expect(
    sh(dir, ["ls-files", "-s", ".githooks/post-merge"]).stdout.toString().startsWith("100755"),
  ).toBe(true);
});

test("every bin target and every file in bin/ is stored executable, wherever the target lives", () => {
  const root = join(import.meta.dirname, "..");
  const { bin } = ownPackage;
  const stored = new Map(
    sh(root, ["ls-files", "-s", "--", "bin", ...Object.values(bin), "README.md"])
      .stdout.toString()
      .trim()
      .split("\n")
      .map((line) => {
        const [entry, path] = line.split("\t");
        return [path, entry.split(" ")[0]];
      }),
  );
  // Control: the same read of a file stored plain has to answer 100644.
  expect(stored.get("README.md")).toBe("100644");
  stored.delete("README.md");
  expect(Object.values(bin).filter((path) => !stored.has(path))).toEqual([]);
  expect([...stored].filter(([, mode]) => mode !== "100755")).toEqual([]);
});

// BusyBox env refuses -S.
test.each(Object.values(ownPackage.bin))("%s starts through the portable shell header", (path) => {
  const bytes = readFileSync(join(import.meta.dirname, "..", path), "utf8");
  expect(bytes.split("\n").slice(0, 2)).toEqual([
    "#!/bin/sh",
    '// 2>/dev/null; exec bun --no-env-file "$0" "$@"',
  ]);
});

test("a tag install, GitHub's archive of the tag, holds what files names, template's dotfiles too", () => {
  const root = join(import.meta.dirname, "..");
  const shipped = ["package.json", "README.md", "LICENSE", ...ownPackage.files];
  const committed = sh(root, ["ls-tree", "-r", "--name-only", "HEAD", "--", ...shipped])
    .stdout.toString()
    .split("\n")
    .filter(Boolean);
  const archived = spawnSync("sh", ["-c", "git archive --worktree-attributes HEAD | tar -t"], {
    cwd: root,
    encoding: "utf8",
  })
    .stdout.split("\n")
    .filter(Boolean)
    .filter((path) => !path.endsWith("/"));
  expect(archived).toContain("template/.npmrc");
  expect(archived.sort()).toEqual(committed.sort());
});

describe("scaffold and check-structure", () => {
  const parent = temp();
  const dir = join(parent, "demo");
  const made = run(parent, [bin("scaffold"), "demo", "--port", "4655"]);
  install(dir);
  write(dir, { "bun.lock": "" });
  sh(dir, ["config", "core.hooksPath", ".githooks"]);
  const hooksPath = (root: string) =>
    sh(root, ["config", "--local", "core.hooksPath"]).stdout.toString().trim();
  const copyScaffoldFixture = (
    name: string,
    config: Record<string, unknown>,
    files: Record<string, string> = {},
  ) => {
    const other = join(parent, name);
    cpSync(dir, other, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (path) => !path.endsWith("/node_modules"),
    });
    const pkg = scaffolded(other);
    Object.assign(pkg.scaffolding, config);
    const manifest = JSON.stringify(pkg, null, 2);
    write(other, { "package.json": manifest, ...files });
    return other;
  };
  const fixture = (
    name: string,
    config: Record<string, unknown>,
    files: Record<string, string> = {},
  ) => {
    const other = copyScaffoldFixture(name, config, files);
    install(other);
    return other;
  };

  test.each([
    {
      files: { "package.json": '{"name":"replacement"}\n' },
      manifest: '{"name":"replacement"}\n',
    },
  ])(
    "the scaffold fixture copy keeps the supplied manifest bytes and excludes dependencies",
    ({ files, manifest }) => {
      const copy = copyScaffoldFixture("manifest-override", { private: true }, files);
      expect(readFileSync(join(copy, "package.json"), "utf8")).toBe(manifest);
      expect(existsSync(join(copy, "node_modules"))).toBe(false);
    },
  );

  test("scaffold writes the manifest's name, Bun floor and prepare script", () => {
    expect(made.code).toBe(0);
    expect(scaffolded(dir)).toMatchObject({
      name: "demo",
      engines: { bun: ownPackage.engines.bun },
      scripts: { prepare: ownPackage.scripts.prepare },
    });
    expect(scaffolded(dir).scripts.fix).toBeUndefined();
  });

  test("scaffold fills every placeholder and renames every template", () => {
    const files = sh(dir, ["ls-files", "-z", "-co", "--exclude-standard"])
      .stdout.toString()
      .split("\0")
      .filter(Boolean);
    expect(files).not.toContainEqual(matchingText(/\.tmpl$/));
    const regularFiles = files.filter((file) => statSync(join(dir, file)).isFile());
    const unexpanded = regularFiles.filter((file) =>
      /\{\{\w+\}\}/.test(readFileSync(join(dir, file), "utf8")),
    );
    expect(unexpanded).toEqual([]);
  });

  test("a scaffolded repository passes check-structure", () => {
    expect(run(dir, [bin("check-structure")])).toEqual({ code: 0, out: "" });
  });

  test("the generic folder check passes tracked lookalikes and untracked generic folders", () => {
    const other = fixture(
      "generic-folder-control",
      {},
      {
        "src/corex/c.ts": "export {};\n",
        "utils/untracked.ts": "export {};\n",
      },
    );
    prepareGit(other, ["add", "--", "src/corex/c.ts"]);
    expect(run(other, [bin("check-structure")])).toEqual({ code: 0, out: "" });
  });

  test("tracked generic folders are reported once each with one guide", () => {
    const other = fixture(
      "generic-folder",
      {},
      {
        "src/utils/a.ts": "export {};\n",
        "src/utils/b.ts": "export {};\n",
        "src/Core/b.ts": "export {};\n",
        "src/corex/c.ts": "export {};\n",
        "utils/untracked.ts": "export {};\n",
      },
    );
    prepareGit(other, [
      "add",
      "--",
      "src/utils/a.ts",
      "src/utils/b.ts",
      "src/Core/b.ts",
      "src/corex/c.ts",
    ]);
    const red = run(other, [bin("check-structure")]);
    expect(red.code, red.out).toBe(1);
    expect(lines(red.out, "structure")).toEqual([
      "[structure] src/Core: folder named `Core`",
      "[structure] src/utils: folder named `utils`",
    ]);
    expectGuideAfter(red.out, "generic-folder", "folder named `utils`");
    expect(red.out).toMatch(/^\[check-structure\] 2 findings, \d+ ms$/m);
  });

  describe("commented Oxlint overrides", () => {
    const exercises = "tests/exercises/example.js";
    const comment = JSON.stringify(oxlintTemplate, null, 2).replace(
      /\n}$/,
      `,\n  "overrides": [
    // The exercises deliberately run with node --test.
    {
      "files": ["tests/exercises/**"],
      "plugins": ["vitest"],
      "rules": { "vitest/no-import-node-test": "off" }
    }
  ]\n}`,
    );
    let other: string;
    const tsconfig = JSON.stringify({
      extends: "@hackersandwizards/scaffolding/tsconfig/bun.json",
      compilerOptions: { allowJs: true, types: [] },
      include: ["catalog/**/*.ts", "src/**/*.ts", "tests/**/*.js"],
    });
    beforeAll(() => {
      other = fixture(
        "commented-oxlint",
        {},
        {
          ".oxlintrc.json": comment,
          "tsconfig.json": tsconfig,
          [exercises]: 'import "node:test";\n',
        },
      );
    });

    test.each([
      ["check-structure", []],
      ["check-names", []],
      ["check-layers", ["--check"]],
    ] as const)("%s accepts a commented Oxlint override", (command, args) => {
      const result = run(other, [bin(command), ...args]);
      expect(result.code, result.out).toBe(0);
    });

    const lint = (dir: string) => {
      symlinkSync(
        join(import.meta.dirname, "../node_modules/astro"),
        join(dir, "node_modules/astro"),
      );
      return spawnSync(
        process.execPath,
        ["--no-env-file", join(import.meta.dirname, "../lib/oxlint.ts")],
        {
          cwd: dir,
          encoding: "utf8",
        },
      );
    };

    test("Oxlint applies the one-rule override only in the exercise folder", () => {
      const accepted = lint(other);
      expect(accepted.status, accepted.stderr + accepted.stdout).toBe(0);

      const outside = fixture(
        "commented-oxlint-outside",
        {},
        {
          ".oxlintrc.json": comment,
          "tsconfig.json": tsconfig,
          [exercises]: 'import "node:test";\n',
          "tests/regular.js": 'import "node:test";\n',
        },
      );
      const refused = lint(outside);
      expect(refused.status, refused.stderr + refused.stdout).toBe(1);
      expect(refused.stdout).toContain("vitest(no-import-node-test)");
      expect(refused.stdout).toContain("tests/regular.js");
      expect(refused.stdout).not.toContain(exercises);
    });

    const disabledRule = '"vitest/no-import-node-test": "off"';
    const closingBrace = comment.indexOf("}", comment.indexOf(disabledRule));
    const missingSeverity = '"vitest/no-import-node-test":';
    test.each([
      [
        "missing severity",
        missingSeverity,
        `ValueExpected at position ${closingBrace - (disabledRule.length - missingSeverity.length)}`,
      ],
      ["double comma", `${disabledRule},,`, `PropertyNameExpected at position ${closingBrace}`],
    ])(
      "check-structure still reports malformed Oxlint configuration with %s",
      (name, rule, reason) => {
        const malformed = fixture(
          `malformed-commented-oxlint-${name}`,
          {},
          {
            ".oxlintrc.json": comment.replace(disabledRule, rule),
          },
        );
        const result = run(malformed, [bin("check-structure")]);
        expect(result.code).toBe(1);
        expect(lines(result.out, "check-structure")).toEqual([
          `[check-structure] .oxlintrc.json: ${reason}`,
        ]);
        expect(run(malformed, [bin("check-layers"), "--check"]).out).toContain(
          `.oxlintrc.json: cannot parse the config (${reason})`,
        );
      },
    );
  });

  test("scaffold sets the Claude defaults and omits the skills link without skills", () => {
    const settings = jsonObject(readFileSync(join(dir, ".claude/settings.json")));
    expect(settings.model).toBe("opus");
    expect(settings.effortLevel).toBe("medium");
    expect(settings).not.toHaveProperty("modelSettings");
    expect(lstatSync(join(dir, ".agents/skills"), { throwIfNoEntry: false })).toBeUndefined();
  });

  const agentPaths = [
    ".pi/mcp.json",
    ".agents/plugins/repo/plugin.json",
    ".agents/plugins/repo/mcp_config.json",
    ".agents/hooks.json",
    ".codex/hooks.json",
  ];

  test.each(agentPaths)("scaffold copies %s from the skeleton", (path) => {
    const starter = join(import.meta.dirname, "..", "template", path);
    expect(readFileSync(join(dir, path), "utf8"), path).toBe(readFileSync(starter, "utf8"));
  });

  describe("scaffolded agent config customizations", () => {
    const changed = [".pi/mcp.json", ".agents/plugins/repo/mcp_config.json"];
    const removed = agentPaths.filter((path) => !changed.includes(path));
    let consumer: string;
    let files: Record<string, string>;
    beforeAll(() => {
      files = Object.fromEntries(
        changed.map((path) => {
          const settings = jsonObject(readFileSync(join(dir, path)));
          const servers = settings.mcpServers;
          assert(isObject(servers), `${path}: missing mcpServers`);
          return [
            path,
            JSON.stringify({ ...settings, mcpServers: { ...servers, own: { command: "x" } } }),
          ];
        }),
      );
      consumer = copyScaffoldFixture("agent-configs", {}, files);
      for (const path of removed) rmSync(join(consumer, path));
      install(consumer);
    });
    afterEach(() => {
      write(consumer, files);
      for (const path of removed) rmSync(join(consumer, path), { force: true });
    });

    test("accepts the consumer's agent configuration", () => {
      expect(run(consumer, [bin("check-structure")])).toEqual({ code: 0, out: "" });
    });
    test("does not rewrite or restore optional agent configs in fix mode", () => {
      expect(run(consumer, [bin("check-structure"), "--fix"])).toEqual({ code: 0, out: "" });
      expect(
        Object.fromEntries(
          changed.map((path) => [path, readFileSync(join(consumer, path), "utf8")]),
        ),
      ).toEqual(files);
      expect(removed.filter((path) => existsSync(join(consumer, path)))).toEqual([]);
    });
  });

  describe("the shared Oxlint configuration", () => {
    const name = ".oxlintrc.json";
    const config = {
      ...oxlintTemplate,
      rules: {
        "no-restricted-imports": [
          "error",
          { name: "blocked", message: "Use the public entry point." },
        ],
      },
    };
    let other: string;
    beforeAll(() => {
      other = copyScaffoldFixture("oxlint-structure", {});
      rmSync(join(other, name));
      install(other);
    });
    afterEach(() => rmSync(join(other, name), { force: true }));

    test("reports the missing configuration", () => {
      expect(run(other, [bin("check-structure")]).out).toContain(`${name}: missing`);
    });
    test("repairs the missing configuration", () => {
      expect(run(other, [bin("check-structure"), "--fix"]).code).toBe(0);
    });
    test("preserves a local layer policy in fix mode", () => {
      write(other, { [name]: JSON.stringify(config) });
      expect(run(other, [bin("check-structure"), "--fix"]).code).toBe(0);
      expect(jsonObject(readFileSync(join(other, name))).rules).toEqual(config.rules);
    });
    test.each([
      ["extends", { extends: [] }],
      ["options", { options: { typeAware: false } }],
      ["ignorePatterns", { ignorePatterns: [] }],
    ])("rejects a malformed %s policy", (field, broken) => {
      write(other, { [name]: JSON.stringify({ ...config, ...broken }) });
      const result = run(other, [bin("check-structure")]);
      expect(result.code).toBe(1);
      expect(result.out).toContain(`${name}: ${field}`);
    });
  });

  const messages = { message: "Put command code in bin." };
  const selectorMessages = [
    {
      root: { message: "Use an explicit error." },
      override: { message: "Use a breakpoint." },
      expected: [],
    },
    {
      root: { message: "  " },
      override: {},
      expected: [
        '[check-structure] .oxlintrc.json: rules.no-restricted-syntax needs a message saying what to write instead ("ThrowStatement")',
        '[check-structure] .oxlintrc.json: overrides[1].rules.no-restricted-syntax needs a message saying what to write instead ("DebuggerStatement")',
      ],
    },
  ] as const;
  const importMessages = [
    '[check-structure] .oxlintrc.json: rules.no-restricted-imports.paths[0] needs a message saying where code that needs this import belongs ("root-private")',
    '[check-structure] .oxlintrc.json: overrides[0].rules.no-restricted-imports.patterns[0] needs a message saying where code that needs this import belongs ("^private/")',
  ];
  function restrictionOptions(
    importMessage: Record<string, string>,
    syntax: object,
    override: object,
  ) {
    return JSON.stringify({
      ...oxlintTemplate,
      rules: {
        "no-restricted-imports": ["error", { paths: [{ name: "root-private", ...importMessage }] }],
        ...syntax,
      },
      overrides: [
        {
          files: ["src/**"],
          rules: {
            "no-restricted-imports": [
              "error",
              { patterns: [{ regex: "^private/", ...importMessage }] },
            ],
          },
        },
        { files: ["test/**"], rules: override },
      ],
    });
  }

  test.each([
    ["written", messages, { code: 0, out: "" }],
    ["missing", {}, { code: 1, out: containingText(importMessages[0]) }],
  ] as const)(
    "check-structure validates %s messages in Oxlint import restrictions",
    (name, message, expected) => {
      const other = fixture(
        `oxlint-restriction-${name}`,
        {},
        {
          ".oxlintrc.json": restrictionOptions(message, {}, {}),
        },
      );
      expect(run(other, [bin("check-structure")])).toEqual(expected);
    },
  );

  test("the restriction reader accepts explanations in root syntax rules and overrides", () => {
    const other = fixture(
      "oxlint-selector-written",
      {},
      {
        ".oxlintrc.json": restrictionOptions(
          messages,
          {
            "no-restricted-syntax": [
              "error",
              { selector: "ThrowStatement", ...selectorMessages[0].root },
            ],
          },
          {
            "no-restricted-syntax": [
              "error",
              { selector: "DebuggerStatement", ...selectorMessages[0].override },
            ],
          },
        ),
      },
    );
    // The pinned Oxlint rejects the syntax rule after this reader checks its explanations.
    const configuration = oxlintConfiguration(other);
    expect([...oxlintRestrictionFindings(configuration)]).toEqual([]);
  });

  test("check-structure reports missing explanations in root rules and overrides", () => {
    const blank = selectorMessages[1];
    const other = fixture(
      "oxlint-selector-missing",
      {},
      {
        ".oxlintrc.json": restrictionOptions(
          {},
          { "no-restricted-syntax": ["error", { selector: "ThrowStatement", ...blank.root }] },
          {
            "no-restricted-syntax": ["error", { selector: "DebuggerStatement", ...blank.override }],
          },
        ),
      },
    );
    const result = run(other, [bin("check-structure")]);
    expect(result.code).toBe(1);
    expect(lines(result.out, "check-structure")).toEqual([
      importMessages[0],
      blank.expected[0],
      importMessages[1],
      blank.expected[1],
    ]);
  });

  const pluginAliases = [
    "typescript",
    "@typescript-eslint",
    "typescript-eslint",
    "typescript_eslint",
  ];
  test.each(
    pluginAliases.flatMap((plugin) => {
      const rule = `${plugin}/no-restricted-imports`;
      const rules = { [rule]: ["error", { paths: [{ name: "fs" }] }] };
      return [
        { plugin, location: "rules", config: { rules } },
        {
          plugin,
          location: "overrides[0].rules",
          config: { overrides: [{ files: ["src/**"], rules }] },
        },
      ];
    }),
  )(
    "Oxlint $plugin import restrictions need messages at $location",
    ({ plugin, location, config }) => {
      const other = fixture(
        `oxlint-imports-${plugin}-${location}`,
        {},
        { ".oxlintrc.json": JSON.stringify({ ...oxlintTemplate, ...config }) },
      );
      const result = run(other, [bin("check-structure")]);
      expect(result.code).toBe(1);
      expect(lines(result.out, "check-structure")).toEqual([
        `[check-structure] .oxlintrc.json: ${location}.${plugin}/no-restricted-imports.paths[0] needs a message saying where code that needs this import belongs ("fs")`,
      ]);
    },
  );

  test.each([
    {
      name: "bare-string",
      option: "fs",
      location: "",
      guidance:
        'replace the string with { "name": ..., "message": ... } and say where code that needs this import belongs',
    },
    {
      name: "bare-object",
      option: { name: "fs" },
      location: "",
      guidance: "needs a message saying where code that needs this import belongs",
    },
    {
      name: "blank-message",
      option: { name: "fs", message: "   " },
      location: "",
      guidance: "needs a message saying where code that needs this import belongs",
    },
    {
      name: "path-string",
      option: { paths: ["fs"] },
      location: ".paths[0]",
      guidance:
        'replace the string with { "name": ..., "message": ... } and say where code that needs this import belongs',
    },
    {
      name: "pattern-string",
      option: { patterns: ["fs"] },
      location: ".patterns[0]",
      guidance:
        'replace the string with { "group": [...], "message": ... } and say where code that needs this import belongs',
    },
  ])(
    "Oxlint import restriction $name tells the reader how to add a message",
    ({ name, option, location, guidance }) => {
      const file = ".oxlintrc.json";
      const config = { ...oxlintTemplate, rules: { "no-restricted-imports": ["error", option] } };
      const other = fixture(`oxlint-imports-${name}`, {}, { [file]: JSON.stringify(config) });
      const result = run(other, [bin("check-structure")]);
      expect(result.code).toBe(1);
      expect(lines(result.out, "check-structure")).toEqual([
        `[check-structure] ${file}: rules.no-restricted-imports${location} ${guidance} ("fs")`,
      ]);
    },
  );

  test.each(["off", 0, "allow"])(
    "Oxlint disabled import restriction (%s) needs no message",
    (severity) => {
      const file = ".oxlintrc.json";
      const config = {
        ...oxlintTemplate,
        rules: { "no-restricted-imports": [severity, { paths: [{ name: "fs" }] }] },
      };
      const other = fixture(`oxlint-disabled-${severity}`, {}, { [file]: JSON.stringify(config) });
      expect(run(other, [bin("check-structure")])).toEqual({ code: 0, out: "" });
    },
  );

  test("Oxlint bare string selectors need a message", () => {
    const file = ".oxlintrc.json";
    const config = {
      ...oxlintTemplate,
      rules: { "no-restricted-syntax": ["error", "WithStatement"] },
    };
    const other = fixture("oxlint-syntax-string", {}, { [file]: JSON.stringify(config) });
    const result = run(other, [bin("check-structure")]);
    expect(result.code).toBe(1);
    expect(lines(result.out, "check-structure")).toEqual([
      '[check-structure] .oxlintrc.json: rules.no-restricted-syntax replace the string with { "selector": ..., "message": ... } and say what to write instead ("WithStatement")',
    ]);
  });

  describe("the effective lint presets are disjoint", () => {
    const config = 'import base from "@hackersandwizards/scaffolding/eslint/astro";\n';
    const eslint = "eslint.config.js";
    const oxlint = ".oxlintrc.json";
    let other: string;
    beforeAll(() => {
      other = fixture(
        "lint-ownership",
        {},
        {
          [eslint]: config + "export default base;\n",
          "src/probe.js": "export const js = true;\n",
          "src/probe.ts": "export const ts = true;\n",
          "src/probe.test.ts": "export const test = true;\n",
          "src/Data.astro": '<script type="text/plain">text</script>\n',
          "src/Probe.astro":
            "---\nconst value = 1;\n---\n{value}\n<script>console.log(1);</script>\n",
        },
      );
    }, limit(10_000));
    afterEach(() =>
      write(other, {
        [eslint]: config + "export default base;\n",
        [oxlint]: JSON.stringify(oxlintTemplate),
      }),
    );
    test(
      "shared presets pass without a local rule",
      () => {
        expect(run(other, [bin("check-structure")])).toEqual({ code: 0, out: "" });
      },
      limit(10_000),
    );
    test(
      "rejects local ESLint overlaps in JS, TS, tests and Astro client scripts",
      () => {
        write(other, {
          [eslint]:
            config +
            `export default [...base,
        { files: ["src/probe.js", "src/*.astro/*.ts"], rules: { "no-debugger": "warn" } },
        { files: ["src/probe.ts"], rules: { "@typescript-eslint/no-floating-promises": "error" } },
        { files: ["src/probe.test.ts"], rules: { "@typescript-eslint/no-unused-vars": "error" } },
      ];\n`,
        });
        const localEslint = run(other, [bin("check-structure")]);
        expect(localEslint.code).toBe(1);
        expect(lines(localEslint.out, "check-structure")).toEqual([
          matchingText(
            /src\/Probe\.astro\/\S+\.ts: ESLint rule no-debugger overlaps Oxlint rule no-debugger.*\(Astro client script\)/,
          ),
          containingText("src/probe.js: ESLint rule no-debugger overlaps Oxlint rule no-debugger"),
          containingText(
            "src/probe.test.ts: ESLint rule @typescript-eslint/no-unused-vars overlaps Oxlint rule no-unused-vars",
          ),
          containingText(
            "src/probe.ts: ESLint rule @typescript-eslint/no-floating-promises overlaps Oxlint rule typescript/no-floating-promises",
          ),
        ]);
      },
      limit(10_000),
    );

    test(
      "rejects local ESLint overlaps in Astro frontmatter",
      () => {
        write(other, {
          [eslint]:
            config +
            'export default [...base, { files: ["src/Probe.astro/*_frontmatter.tsx"], rules: { "no-debugger": "error" } }];\n',
        });
        const frontmatterOverlap = run(other, [bin("check-structure")]);
        expect(frontmatterOverlap.code).toBe(1);
        expect(lines(frontmatterOverlap.out, "check-structure")).toEqual([
          matchingText(
            /src\/Probe\.astro\/\d+_frontmatter\.tsx: ESLint rule no-debugger overlaps Oxlint rule no-debugger.*\(Astro frontmatter\)/,
          ),
        ]);
      },
      limit(10_000),
    );

    test(
      "rejects an Oxlint overlap in Astro template and script lint",
      () => {
        write(other, {
          [oxlint]: JSON.stringify({
            ...oxlintTemplate,
            overrides: [{ files: ["src/*.astro"], rules: { "eslint/no-undef": "warn" } }],
          }),
        });
        const localOxlint = run(other, [bin("check-structure")]);
        expect(localOxlint.code).toBe(1);
        expect(lines(localOxlint.out, "check-structure")).toEqual([
          containingText("src/Probe.astro: ESLint rule no-undef overlaps Oxlint rule no-undef"),
          matchingText(
            /src\/Probe\.astro\/\S+\.ts: ESLint rule no-undef overlaps Oxlint rule no-undef/,
          ),
        ]);
      },
      limit(10_000),
    );
  });

  test("a full repository has its catalog, brand and admin on their newest tags", () => {
    const pkg = scaffolded(dir);
    expect(pkg.devDependencies).toMatchObject({
      "@hackersandwizards/brand": "git+https://github.com/hackersandwizards/brand.git#v0.10.0",
      "@hackersandwizards/admin": "git+https://github.com/hackersandwizards/admin.git#v0.10.0",
      "eslint-plugin-astro": ownPackage.devDependencies["eslint-plugin-astro"],
    });
  });

  test("a full scaffold wires the catalog build, preview and gate steps", () => {
    const pkg = scaffolded(dir);
    expect(pkg.scaffolding.skip).toEqual({
      test: "new repository: no tests yet",
      elements: "the starter catalog declares no brand element pages",
    });
    expect(pkg.scripts).toMatchObject({
      build: "check-lock bun --bun astro build --root catalog",
      preview: PREVIEW,
    });
    expect(pkg.scripts["check:retired"]).toBeUndefined();
    expect(pkg.scaffolding.brand).toEqual({ retired: ["dist"] });
  });

  test("a full scaffold configures the catalog and Astro lint", () => {
    const config = readFileSync(join(dir, "catalog/astro.config.ts"), "utf8");
    expect(config).toContain('base: "/demo"');
    expect(config).toContain('site: "https://hackersandwizards.github.io"');
    expect(config).toContain("port: 4655 }");
    // The catalog's .astro files are linted by the Astro config, with its plugin pinned.
    expect(
      readFileSync(join(dir, "eslint.config.js"), "utf8").startsWith(
        'export { default } from "@hackersandwizards/scaffolding/eslint/astro";',
      ),
    ).toBe(true);
  });

  test("a full scaffold pins the Pages workflow and leaves the work item folder empty", () => {
    expect(readFileSync(join(dir, ".github/workflows/pages.yml"), "utf8")).toContain(
      `uses: hackersandwizards/scaffolding/.github/workflows/pages.yml@${ownHead} # v${ownVersion}\n`,
    );
    // No placeholder item: the hub would list it as the repository's open goal.
    expect(readdirSync(join(dir, "docs/agent-work"))).toEqual([".gitkeep"]);
  });

  test("a push changing only agent config mirrors starts no Pages deploy", () => {
    expect(readFileSync(join(dir, ".github/workflows/pages.yml"), "utf8")).toContain(
      `    branches: [main]\n    paths-ignore: [".claude/**", ".agents/**", ".codex/**", ".pi/**", "AGENTS.md"]\n`,
    );
  });

  test("a full scaffold covers its catalog in TypeScript and is already formatted", () => {
    expect(readFileSync(join(dir, "tsconfig.json"), "utf8")).toContain('"catalog/**/*.ts"]');
    const prettier = join(import.meta.dirname, "..", "node_modules", ".bin", "prettier");
    const formatted = spawnSync(prettier, ["--check", "."], { cwd: dir, encoding: "utf8" });
    expect(`${formatted.stdout}${formatted.stderr}`).toContain("All matched files use Prettier");
    expect(formatted.status).toBe(0);
  });

  test("--name keeps the scope out of the Pages path and title", () => {
    const at = temp();
    expect(run(at, [bin("scaffold"), "scoped", "--name", "@acme/scoped"]).code).toBe(0);
    const config = readFileSync(join(at, "scoped/catalog/astro.config.ts"), "utf8");
    expect(config).toContain('base: "/scoped"');
    expect(config).toContain('product: "scoped"');
    expect(readFileSync(join(at, "scoped/README.md"), "utf8").startsWith("# scoped\n")).toBe(true);
    expect(readPackage(join(at, "scoped")).name).toBe("@acme/scoped");
  });

  test("scaffold reports the remaining steps for a repository with a remote catalog", () => {
    const at = temp();
    const next = [
      "Next, in the terminal: cd inner && bun install && bun run check",
      "[scaffold] Then by hand:",
      "[scaffold]   1. add inner to the hub's sync list",
      "[scaffold]   2. create hackersandwizards/inner on GitHub and push to it\n",
    ].join("\n");
    expect(run(at, [bin("scaffold"), "inner", "--catalog-in", "x"]).out.endsWith(next)).toBe(true);
  });

  test.each(['a"b', "Upper"])("--name refuses %s before writing a repository", (name) => {
    const at = temp();
    const bad = run(at, [bin("scaffold"), "bad", "--name", name]);
    expect(bad.out).toContain("is no npm package name");
    expect(existsSync(join(at, "bad"))).toBe(false);
  });

  test("the skeleton has no preinstall, and its prepare sets the hooks path at the top level only", () => {
    const other = fixture("prepare", {});
    const { scripts } = scaffolded(other);
    expect(scripts.preinstall).toBeUndefined();
    const prepare = (cwd: string) => spawnSync("sh", ["-c", scripts.prepare], { cwd });
    sh(other, ["config", "--unset", "core.hooksPath"]);
    // In a folder that is no repository's top level, as a dependency's is, it does nothing.
    expect(prepare(join(other, ".githooks")).status).toBe(0);
    expect(hooksPath(other)).toBe("");
    expect(prepare(other).status).toBe(0);
    expect(hooksPath(other)).toBe(".githooks");
  });

  describe("--catalog-in and --admin-in", () => {
    const minimal = join(parent, "minimal");
    beforeAll(() => {
      const r = run(
        parent,
        [bin("scaffold"), "minimal", "--catalog-in", "acme-private", "--admin-in", "acme-private"],
        {
          SCAFFOLDING_GIT_BASE: "/nonexistent/",
        },
      );
      requireFixtureSuccess(
        "scaffold minimal --catalog-in acme-private --admin-in acme-private",
        r.code,
        r.out,
      );
      install(minimal);
      write(minimal, { "bun.lock": "" });
      prepareGit(minimal, ["config", "core.hooksPath", ".githooks"]);
    });
    test("name the remote catalog and admin in the gate skips", () => {
      const pkg = scaffolded(minimal);
      const ownPackages = Object.keys(pkg.devDependencies).filter((d) =>
        d.startsWith("@hackersandwizards/"),
      );
      expect(ownPackages).toEqual(["@hackersandwizards/scaffolding"]);
      expect(pkg.scripts["check:retired"]).toBeUndefined();
      expect({ check: pkg.scaffolding.check, skip: pkg.scaffolding.skip }).toEqual({
        check: [],
        skip: {
          test: "new repository: no tests yet",
          catalog: "the catalog lives in acme-private",
          styles: "the catalog lives in acme-private",
          admin: "the admin area lives in acme-private",
        },
      });
    });
    test.each(["catalog", ".github", "stylelint.config.js"])(
      "omits %s for a remote catalog",
      (path) => {
        expect(readdirSync(minimal)).not.toContain(path);
      },
    );
    test("leaves work items empty and passes structure", () => {
      expect(readdirSync(join(minimal, "docs/agent-work"))).toEqual([".gitkeep"]);
      expect(run(minimal, [bin("check-structure")]).code).toBe(0);
    });
  });

  test("a remote without a version tag fails scaffold", () => {
    const r = run(parent, [bin("scaffold"), "untagged"], {
      SCAFFOLDING_GIT_BASE: remotes(["latest"]),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain("no v<version> tag read from");
  });

  describe("the owned Pages workflow", () => {
    const workflow = ".github/workflows/pages.yml";
    const path = join(dir, workflow);
    let original: string;
    beforeAll(() => {
      original = readFileSync(path, "utf8");
    });
    const edit = () =>
      write(dir, { [workflow]: original.replace(`@${ownHead}`, `@v${ownVersion}`) });

    test("reports an edited workflow", () => {
      edit();
      try {
        expect(lines(run(dir, [bin("check-structure")]).out, "check-structure")).toEqual([
          "[check-structure] .github/workflows/pages.yml: differs from the skeleton (check-structure --fix)",
        ]);
      } finally {
        writeFileSync(path, original);
      }
    });

    test("--fix writes this version and the result passes", () => {
      edit();
      try {
        run(dir, [bin("check-structure"), "--fix"]);
        expect(readFileSync(path, "utf8")).toBe(original);
        expect(run(dir, [bin("check-structure")]).code).toBe(0);
      } finally {
        writeFileSync(path, original);
      }
    });

    test("passes when the workflow is absent", () => {
      rmSync(path);
      try {
        expect(run(dir, [bin("check-structure")]).code).toBe(0);
      } finally {
        writeFileSync(path, original);
      }
    });
  });

  test("the Pages pin: bun's short SHA offline, the tag's full commit from the remote, a moved tag refused", () => {
    const home = temp();
    write(home, { ".bun-tag": "hackersandwizards-scaffolding-0123abc\n" });
    expect(installedCommit(home)).toBe("0123abc");
    // A dependency bun clones rather than fetches as a tarball: the bare SHA.
    write(home, { ".bun-tag": `${"a".repeat(40)}\n` });
    expect(installedCommit(home)).toBe("a".repeat(40));
    // An install that is neither a Git dependency nor the package's own checkout has none.
    expect(installedCommit(temp())).toBeUndefined();
    const base = temp();
    const remote = join(base, "scaffolding.git");
    mkdirSync(remote);
    sh(remote, ["init", "-q", "-b", "main"]);
    sh(remote, ["commit", "-q", "--allow-empty", "-m", "init"]);
    // Annotated, so the tag's own object differs from the commit the workflow must name.
    sh(remote, ["tag", "-a", "v9.9.9", "-m", "release"]);
    const full = sh(remote, ["rev-parse", "HEAD"]).stdout.toString().trim();
    const before = process.env.SCAFFOLDING_GIT_BASE;
    process.env.SCAFFOLDING_GIT_BASE = `${base}/`;
    try {
      expect(tagCommit("9.9.9", full.slice(0, 7))).toBe(full);
      expect
        .soft(() => tagCommit("9.9.9", "0000000"))
        .toThrow(
          `v9.9.9 points at ${full}, installed is 0000000, so the installed commit cannot pin the Pages workflow to that tag. Reinstall the package from the Git tag you intend to use.`,
        );
      expect
        .soft(() => tagCommit("9.9.8", full.slice(0, 7)))
        .toThrow(
          `v9.9.8 could not be read from ${remote}, so the Pages workflow cannot be pinned (tag not found). Restore access to the remote or install the package from a published Git tag.`,
        );
    } finally {
      process.env.SCAFFOLDING_GIT_BASE = before;
    }
  });

  test("--fix leaves a file an allow entry keeps", () => {
    const path = ".github/workflows/pages.yml";
    const other = fixture(
      "allow-owned",
      { allow: [{ check: "structure", path, reason: "own workflow" }] },
      { [path]: "custom\n" },
    );
    run(other, [bin("check-structure"), "--fix"]);
    expect(readFileSync(join(other, path), "utf8")).toBe("custom\n");
    expect(run(other, [bin("check-structure")]).code).toBe(0);
  });

  test("LICENSE is required where the repository is public; a private one may have none", () => {
    const missing = (config: Record<string, unknown>, name: string) => {
      const other = copyScaffoldFixture(name, config);
      rmSync(join(other, "LICENSE"));
      install(other);
      return lines(run(other, [bin("check-structure")]).out, "check-structure").filter((l) =>
        l.includes("LICENSE"),
      );
    };
    expect(missing({}, "public-no-license")).toEqual([
      "[check-structure] LICENSE: missing: create this required skeleton file (see @hackersandwizards/scaffolding skeleton.json), or if this is a private repository and LICENSE is missing, set scaffolding.private: true in package.json",
    ]);
    expect(missing({ private: true }, "private-no-license")).toEqual([]);
  });

  const skillsLinkFinding =
    "[check-structure] .agents/skills: must be a symlink to ../.claude/skills: if missing, run check-structure --fix; if a regular file or wrong target exists there, remove it and create the symlink with `ln -s ../.claude/skills .agents/skills`";

  test("the .agents/skills link is optional when .claude/skills is absent", () => {
    const none = fixture("no-skills", {});
    expect(lines(run(none, [bin("check-structure")]).out, "check-structure")).toEqual([]);
  });

  test("check-structure reports and repairs a missing .agents/skills link", () => {
    const skills = fixture("skills", {}, { ".claude/skills/a/SKILL.md": "x\n" });
    expect(lines(run(skills, [bin("check-structure")]).out, "check-structure")).toEqual([
      skillsLinkFinding,
    ]);
    run(skills, [bin("check-structure"), "--fix"]);
    expect(run(skills, [bin("check-structure")]).code).toBe(0);
  });

  test("a wrong .agents/skills link is reported even when .claude/skills is absent", () => {
    const wrong = fixture("wrong-link", {}, { "keep/x": "x\n" });
    symlinkSync("../keep", join(wrong, ".agents/skills"));
    expect(lines(run(wrong, [bin("check-structure")]).out, "check-structure")).toEqual([
      skillsLinkFinding,
    ]);
  });

  test("the skeleton's MCP and SessionStart blocks: a differing one goes red, --fix writes it in", () => {
    const other = fixture(
      "entries",
      {},
      {
        ".mcp.json":
          '{ "mcpServers": { "own": { "command": "x" }, "chrome-devtools": { "command": "old" } } }\n',
        ".claude/settings.json":
          '{ "model": "x", "hooks": { "SessionStart": [{ "matcher": "startup", "hooks": [] }, { "matcher": "resume", "hooks": [] }] } }\n',
      },
    );
    expect(lines(run(other, [bin("check-structure")]).out, "check-structure")).toEqual([
      "[check-structure] .mcp.json: differs from the skeleton (check-structure --fix) (mcpServers.chrome-devtools)",
      "[check-structure] .claude/settings.json: differs from the skeleton (check-structure --fix) (hooks.SessionStart)",
    ]);
    run(other, [bin("check-structure"), "--fix"]);
    expect(run(other, [bin("check-structure")]).code).toBe(0);
    const mcp = jsonObject(readFileSync(join(other, ".mcp.json")));
    expect(mcp.mcpServers).toEqual({
      own: { command: "x" },
      "chrome-devtools": templateMcp.mcpServers["chrome-devtools"],
    });
    // The repository's own SessionStart hook stays beside the skeleton's; an older copy of the
    // skeleton's, under its matcher, goes.
    const settings = jsonObject(readFileSync(join(other, ".claude/settings.json")));
    expect(settings).toEqual({
      model: "x",
      hooks: {
        SessionStart: [...templateSettings.hooks.SessionStart, { matcher: "resume", hooks: [] }],
      },
    });
  });

  test("--fix reports malformed parents of skeleton MCP and SessionStart blocks", () => {
    const other = fixture(
      "malformed-entries",
      {},
      {
        ".claude/settings.json": '{ "hooks": "x" }\n',
        ".mcp.json": "null\n",
      },
    );
    expect(lines(run(other, [bin("check-structure"), "--fix"]).out, "check-structure")).toEqual([
      "[check-structure] .mcp.json: mcpServers.chrome-devtools sits in no JSON object: repair the JSON syntax in this file so every parent of mcpServers.chrome-devtools is an object ({}), then run check-structure --fix",
      "[check-structure] .claude/settings.json: hooks.SessionStart sits in no JSON object: repair the JSON syntax in this file so every parent of hooks.SessionStart is an object ({}), then run check-structure --fix",
    ]);
  });

  test("the retired install guard goes red", () => {
    const guard = "scripts/repo/only-bun.cjs";
    const other = fixture("only-bun", {}, { [guard]: "\n" });
    expect(lines(run(other, [bin("check-structure")]).out, "check-structure")).toEqual([
      `[check-structure] ${guard}: not allowed by the skeleton: delete this retired file and move any needed configuration into the canonical file (.oxlintrc.json, eslint.config.js, prettier.config.js, vitest.config.ts, or bun.lock)`,
    ]);
  });

  describe("--fix writes nothing an opt-out covers", () => {
    function statePaths(root: string, folder = ""): string[] {
      return readdirSync(join(root, folder), { withFileTypes: true })
        .filter(({ name }) => folder !== "" || ![".git", "node_modules"].includes(name))
        .flatMap((entry) => {
          const path = join(folder, entry.name);
          return entry.isDirectory() ? [path, ...statePaths(root, path)] : [path];
        });
    }

    /** Every path with its mode and content or link target, the index and the hooks path. */
    const state = (root: string) => ({
      seen: statePaths(root)
        .sort()
        .map((path) => {
          const stat = lstatSync(join(root, path));
          const body = stat.isSymbolicLink()
            ? readlinkSync(join(root, path))
            : stat.isFile()
              ? readFileSync(join(root, path), "utf8")
              : "";
          return `${path} ${stat.mode} ${body}`;
        }),
      hooks: hooksPath(root),
      index: sh(root, ["ls-files", "-s"]).stdout.toString(),
    });
    const skip = { structure: "custom skeleton files" };

    test("skip.structure with a custom hook, missing files and a stale hooks path and mode", () => {
      const other = copyScaffoldFixture(
        "skip-public",
        { skip },
        {
          ".githooks/pre-commit": "#!/bin/sh\ncustom\n",
          "bin/x.ts": "export {};\n",
          ".claude/skills/a/SKILL.md": "x\n",
        },
      );
      for (const path of [
        ".editorconfig",
        ".npmrc",
        "bunfig.toml",
        ".githooks/commit-msg",
        ".githooks/post-merge",
      ])
        rmSync(join(other, path));
      install(other);
      const pkg = scaffolded(other);
      write(other, { "package.json": JSON.stringify({ ...pkg, bin: { x: "bin/x.ts" } }) });
      sh(other, ["config", "--unset", "core.hooksPath"]);
      sh(other, ["add", "bin/x.ts"]);
      const before = state(other);
      expect(run(other, [bin("check-structure")]).code).toBe(1);
      const fixed = run(other, [bin("check-structure"), "--fix"]);
      expect(fixed.code).toBe(0);
      expect(fixed.out).toContain("--fix writes nothing: scaffolding.skip.structure");
      expect(state(other)).toEqual(before);
    });

    test.each([
      ["with a reason", "custom skeleton files", "reason"],
      ["without a reason", "", "blank"],
    ])(
      "skip.structure %s keeps a private repository's commit-msg and older hook",
      (_, reason, suffix) => {
        const other = copyScaffoldFixture(
          `skip-private-${suffix}`,
          { skip: { structure: reason }, private: true },
          {
            ".githooks/post-checkout": "#!/bin/sh\nolder\n",
            ".claude/skills/a/SKILL.md": "x\n",
          },
        );
        rmSync(join(other, "bunfig.toml"));
        install(other);
        const before = state(other);
        expect(run(other, [bin("check-structure"), "--fix"]).code).toBe(0);
        expect(state(other)).toEqual(before);
      },
    );

    test.each([
      ["one path", ".githooks/pre-push", true],
      ["a glob", ".githooks/pre-p*", true],
      ["a list", [".githooks/pre-push", "bunfig.toml"], false],
    ] as const)(
      "an allow entry naming %s keeps the file and --fix still repairs the rest",
      (shape, path, hasBunfig) => {
        const other = copyScaffoldFixture(
          `allow-${shape.replace(" ", "-")}`,
          { private: true, allow: [{ check: "structure", path, reason: "own hook" }] },
          {
            ".githooks/pre-push": "#!/bin/sh\ncustom\n",
            ".editorconfig": "root = true\n",
          },
        );
        rmSync(join(other, "bunfig.toml"));
        install(other);
        run(other, [bin("check-structure"), "--fix"]);
        expect(readFileSync(join(other, ".githooks/pre-push"), "utf8")).toBe("#!/bin/sh\ncustom\n");
        expect(existsSync(join(other, "bunfig.toml"))).toBe(hasBunfig);
        expect(readFileSync(join(other, ".editorconfig"), "utf8")).not.toBe("root = true\n");
        expect(existsSync(join(other, ".githooks/commit-msg"))).toBe(false);
      },
    );
  });

  describe("editorconfig drift", () => {
    const file = join(dir, ".editorconfig");
    let original: string;
    beforeEach(() => {
      original = readFileSync(file, "utf8");
      writeFileSync(file, "root = true\n");
    });
    afterEach(() => writeFileSync(file, original));
    test("reports the drift", () => {
      expect(run(dir, [bin("check-structure")]).out).toContain(
        ".editorconfig: differs from the skeleton",
      );
    });
    test("repairs the drift with --fix", () => {
      const fix = run(dir, [bin("check-structure"), "--fix"]);
      expect(fix.code, fix.out).toBe(0);
      expect(readFileSync(file, "utf8")).toBe(original);
      expect(run(dir, [bin("check-structure")]).code).toBe(0);
    });
  });

  test("a forbidden file, a wrong width and the hooks path go red", () => {
    const other = join(parent, "other");
    run(parent, [bin("scaffold"), "other"]);
    install(other);
    const { prettier: _prettier, ...pkg } = readPackage(other);
    write(other, {
      "package.json": JSON.stringify(pkg),
      "bun.lock": "",
      "eslint.config.mjs": "",
      ".prettierrc.json": JSON.stringify({
        semi: true,
        singleQuote: false,
        trailingComma: "all",
        printWidth: 80,
      }),
    });
    const out = run(other, [bin("check-structure")]).out;
    expect(out).toContain(
      "eslint.config.mjs: not allowed by the skeleton: delete this retired file and move any needed configuration into the canonical file (.oxlintrc.json, eslint.config.js, prettier.config.js, vitest.config.ts, or bun.lock)",
    );
    expect(out).toContain("printWidth must be 100");
    expect(out).toContain("core.hooksPath must be .githooks");
  });

  describe("Stryker repositories run mutation testing through the capped wrapper", () => {
    const red = {
      code: 1,
      findings: [
        '[check-structure] package.json: set scripts.mutation to "mutation": "scaffolding-mutation"',
      ],
    };
    const green = { code: 0, findings: [] };
    const config = { "stryker.config.mjs": "export default {};\n" };
    test.each([
      { name: "allows no mutation script without Stryker", files: {}, expected: green },
      {
        name: "requires the wrapper with the Stryker dependency",
        dependencies: { "@stryker-mutator/core": "10.1.1" },
        files: {},
        expected: red,
      },
      {
        name: "rejects running Stryker directly",
        mutation: "stryker run",
        files: config,
        expected: red,
      },
      {
        name: "rejects echoing the wrapper",
        mutation: "echo scaffolding-mutation",
        files: config,
        expected: red,
      },
      {
        name: "rejects naming the wrapper in an environment variable",
        mutation: "FLAG='scaffolding-mutation' bun run stryker run",
        files: config,
        expected: red,
      },
      {
        name: "accepts the wrapper",
        mutation: "scaffolding-mutation",
        files: config,
        expected: green,
      },
      {
        name: "accepts the wrapper with an environment variable and Bun flags",
        mutation: "BUN_OPTIONS='--preload vitest/node' bun --bun scaffolding-mutation",
        files: config,
        expected: green,
      },
    ])("$name", ({ name, dependencies, mutation, files, expected }) => {
      const other = fixture(`mutation-wrapper ${name}`, {}, files);
      const pkg = scaffolded(other);
      write(other, {
        "package.json": JSON.stringify({
          ...pkg,
          devDependencies: { ...pkg.devDependencies, ...dependencies },
          scripts: { ...pkg.scripts, mutation },
        }),
      });
      const { code, out } = run(other, [bin("check-structure")]);
      expect({ code, findings: lines(out, "check-structure") }).toEqual(expected);
    });
  });

  test("Stryker mutate entries cover whole files instead of line ranges", () => {
    const path = "stryker.config.mjs";
    const other = fixture(
      "mutation-scope",
      {},
      {
        [path]: `import base from "@hackersandwizards/scaffolding/stryker";
export default {
  ...base,
  mutate: ["src/{first,second}.ts", "lib/deck-edit.ts"],
  ignorePatterns: ["example.ts:15-217"],
};
// mutate: ["commented.ts:15-217"]`,
      },
    );
    const pkg = scaffolded(other);
    write(other, {
      "package.json": JSON.stringify({
        ...pkg,
        scripts: { ...pkg.scripts, mutation: "scaffolding-mutation" },
      }),
    });
    expect(run(other, [bin("check-structure")])).toEqual({ code: 0, out: "" });
    const config = readFileSync(join(other, path), "utf8");
    write(other, { [path]: config.replace("lib/deck-edit.ts", "lib/deck-edit.ts:15-217") });
    const result = run(other, [bin("check-structure")]);
    expect(result.code).toBe(1);
    expect(lines(result.out, "check-structure")).toEqual([
      "[check-structure] stryker.config.mjs: mutate must select whole files, without line ranges: remove the :start-end suffix from the mutate entry in the Stryker config so the entire file is mutated (lib/deck-edit.ts:15-217)",
    ]);
  });

  describe("check-structure requires test commands to pass on the gate timeout", () => {
    let other: string;
    let pkg: ReturnType<typeof scaffolded>;
    beforeAll(() => {
      other = join(parent, "timeout");
      const setup = run(parent, [
        bin("scaffold"),
        "timeout",
        "--catalog-in",
        "x",
        "--admin-in",
        "x",
      ]);
      requireFixtureSuccess("scaffold timeout --catalog-in x --admin-in x", setup.code, setup.out);
      install(other);
      write(other, { "bun.lock": "" });
      prepareGit(other, ["config", "core.hooksPath", ".githooks"]);
      pkg = scaffolded(other);
      pkg.scaffolding.skip.lint = "fixture checks the test runner timeout";
    });
    const inherited = "bun test --timeout ${SCAFFOLDING_TEST_TIMEOUT_MS:-5000}";
    const red = (command: string) => [
      "[check-structure] package.json: scaffolding.test passes no SCAFFOLDING_TEST_TIMEOUT_MS on: bun test --timeout ${SCAFFOLDING_TEST_TIMEOUT_MS:-5000}, vitest's testTimeout read from it, or the shared Vitest base (" +
        command +
        ")",
    ];
    const vitestCases = [
      [
        "direct timeout",
        "export default { test: { testTimeout: Number(process.env.SCAFFOLDING_TEST_TIMEOUT_MS ?? 5000) } };\n",
        [],
      ],
      ["shared re-export", 'export { default } from "@hackersandwizards/scaffolding/vitest";', []],
      [
        "base export",
        'import base from "@hackersandwizards/scaffolding/vitest";\nexport default base;',
        [],
      ],
      [
        "merged base",
        'import { mergeConfig } from "vitest/config";\nimport base from "@hackersandwizards/scaffolding/vitest";\nexport default mergeConfig(base, { test: { include: ["test/*.ts"] } });',
        [],
      ],
      [
        "comment",
        '// export { default } from "@hackersandwizards/scaffolding/vitest";',
        red("vitest run"),
      ],
      [
        "string",
        "const mention = 'export { default } from \"@hackersandwizards/scaffolding/vitest\";';\nexport default {};",
        red("vitest run"),
      ],
      [
        "unused import",
        'import base from "@hackersandwizards/scaffolding/vitest";\nexport default {};',
        red("vitest run"),
      ],
    ] as const;
    const inputs = [
      {
        name: "Bun test script without time limit",
        configuration: { test: "test" },
        scripts: { test: "bun test" },
        files: {},
        expected: red("test"),
      },
      {
        name: "Bun test script with time limit",
        configuration: { test: "test" },
        scripts: { test: inherited },
        files: {},
        expected: [],
      },
      {
        name: "direct Bun test invocation overrides same named script",
        configuration: { test: "bun test -t toString" },
        scripts: { test: inherited },
        files: {},
        expected: red("bun test -t toString"),
      },
      {
        name: "Bun test script invokes another script",
        configuration: { test: "bun run test" },
        scripts: { test: "bun run test:unit", "test:unit": inherited },
        files: {},
        expected: [],
      },
      {
        name: "Vitest config is absent",
        configuration: { test: "vitest run" },
        scripts: {},
        files: {},
        expected: red("vitest run"),
      },
      ...vitestCases.map(([name, config, expected]) => ({
        name,
        configuration: { test: "vitest run" },
        scripts: {},
        files: { "vitest.config.ts": config },
        expected,
      })),
    ];
    test.each(inputs)("$name", ({ configuration, scripts, files, expected }) => {
      rmSync(join(other, "vitest.config.ts"), { force: true });
      write(other, {
        "package.json": JSON.stringify({
          ...pkg,
          scripts: { ...pkg.scripts, ...scripts },
          scaffolding: {
            ...pkg.scaffolding,
            skip: { ...pkg.scaffolding.skip, test: undefined },
            ...configuration,
          },
        }),
        ...files,
      });
      expect(lines(run(other, [bin("check-structure")]).out, "check-structure")).toEqual(expected);
    });

    test("skipping tests requires no configured test command", () => {
      rmSync(join(other, "vitest.config.ts"), { force: true });
      write(other, { "package.json": JSON.stringify(pkg) });
      expect(lines(run(other, [bin("check-structure")]).out, "check-structure")).toEqual([]);
    });
  });

  describe("a repository with a catalog surface", () => {
    let other: string;
    let broken: string;
    let valid: string;
    const source = "catalog/astro.config.ts";
    const alternate = ["talks/astro.config.ts", "talks/astro.config.js", "talks/astro.config.mts"];
    const preset =
      'import { catalog } from "@hackersandwizards/scaffolding/catalog";\nexport default { integrations: [catalog] };\n';
    beforeAll(() => {
      other = join(parent, "surface");
      const setup = run(parent, [
        bin("scaffold"),
        "surface",
        "--catalog-in",
        "x",
        "--admin-in",
        "x",
      ]);
      requireFixtureSuccess("scaffold surface", setup.code, setup.out);
      install(other);
      write(other, { "bun.lock": "" });
      prepareGit(other, ["config", "core.hooksPath", ".githooks"]);
      const pkg = scaffolded(other);
      // false gives no reason, as a missing skip.catalog does.
      pkg.scaffolding.skip.catalog = false;
      pkg.scaffolding.check = ["brand-colours", ["check:markers", "lint"]];
      pkg.scripts["check:markers"] = "true";
      broken = JSON.stringify(pkg);
      pkg.scaffolding.check = [["check:markers"]];
      Object.assign(pkg.scripts, { dev: "x", catalog: "x", build: "x" });
      valid = JSON.stringify(pkg);
    }, limit(10_000));
    afterEach(() => {
      for (const file of [source, ...alternate]) rmSync(join(other, file), { force: true });
    });

    test(
      "reports missing scripts, invalid local steps and an absent preset",
      () => {
        write(other, { "package.json": broken });
        const found = lines(run(other, [bin("check-structure")]).out, "check-structure");
        expect(found.sort()).toEqual([
          '[check-structure] catalog/astro.config.ts: the Astro config must use the catalog preset from @hackersandwizards/scaffolding/catalog: import { catalog } from "@hackersandwizards/scaffolding/catalog" and add catalog(...) to integrations in the Astro config, or set scaffolding.skip.catalog with a reason in package.json if this repo has no UI catalog',
          "[check-structure] package.json: a step of scaffolding.check is a script named check:<what>: rename the step and its package.json script to check:<what>, or use a built-in placed step (colours, copies, retired, elements, links, browser-test) (brand-colours)",
          "[check-structure] package.json: a step of scaffolding.check is a script named check:<what>: rename the step and its package.json script to check:<what>, or use a built-in placed step (colours, copies, retired, elements, links, browser-test) (lint)",
          '[check-structure] package.json: script build missing: add "build" under "scripts" in package.json (or if this is a catalog script and the repo has no catalog, set scaffolding.skip.catalog with a reason) (build)',
          '[check-structure] package.json: script catalog missing: add "catalog" under "scripts" in package.json (or if this is a catalog script and the repo has no catalog, set scaffolding.skip.catalog with a reason) (catalog)',
          '[check-structure] package.json: script dev missing: add "dev" under "scripts" in package.json (or if this is a catalog script and the repo has no catalog, set scaffolding.skip.catalog with a reason) (dev)',
        ]);
      },
      limit(10_000),
    );

    test(
      "rejects a comment that names the preset without loading it",
      () => {
        write(other, {
          "package.json": valid,
          [source]: "// @hackersandwizards/scaffolding/catalog\n",
        });
        expect(lines(run(other, [bin("check-structure")]).out, "check-structure")).toEqual([
          '[check-structure] catalog/astro.config.ts: the Astro config must use the catalog preset from @hackersandwizards/scaffolding/catalog: import { catalog } from "@hackersandwizards/scaffolding/catalog" and add catalog(...) to integrations in the Astro config, or set scaffolding.skip.catalog with a reason in package.json if this repo has no UI catalog',
        ]);
      },
      limit(10_000),
    );

    test.each([source, ...alternate])(
      "accepts the preset in %s without a stories folder",
      (path) => {
        write(other, { "package.json": valid, [path]: preset });
        expect(run(other, [bin("check-structure")])).toEqual({ code: 0, out: "" });
      },
      limit(10_000),
    );
  });

  test("a private repository keeps no commit-msg hook", () => {
    const other = fixture("private", { private: true });
    expect(lines(run(other, [bin("check-structure")]).out, "check-structure").sort()).toEqual([
      "[check-structure] .githooks/commit-msg: not kept in a private repository (check-structure --fix)",
    ]);
    run(other, [bin("check-structure"), "--fix"]);
    expect(run(other, [bin("check-structure")]).code).toBe(0);
    expect(existsSync(join(other, ".githooks/commit-msg"))).toBe(false);
  });

  test("a repository without package.json is reported, not a crash", () => {
    const r = run(repo({ "a.md": "a\n" }), [bin("check-structure")]);
    expect(r.code).toBe(1);
    expect(lines(r.out, "check-structure")).toContain(
      "[check-structure] package.json: missing: create this required skeleton file (see @hackersandwizards/scaffolding skeleton.json)",
    );
  });

  test("a scaffolded repository passes check-coupling but for the pins bun install fetches", () => {
    expect(lines(run(dir, [bin("check-coupling")]).out, "check-coupling")).toEqual([
      "[check-coupling] package.json: node_modules holds nothing, not the pinned 0.10.0: bun install (@hackersandwizards/admin@git+https://github.com/hackersandwizards/admin.git#v0.10.0)",
      "[check-coupling] package.json: node_modules holds nothing, not the pinned 0.10.0: bun install (@hackersandwizards/brand@git+https://github.com/hackersandwizards/brand.git#v0.10.0)",
    ]);
  });
});
