import { spawnSync } from "node:child_process";
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ChangeHistory } from "../lib/change-history.ts";
import * as clones from "../lib/clones.ts";
import { similarFunctions } from "../lib/similar-functions.ts";
import { auditFixture, writeAuditFiles } from "./code-audit-fixture.ts";
import { gitFixtureEnv } from "./git-env.ts";
import { testDirectory } from "./test-directory.ts";

const overdue = `export function overdue(rows, limit) {
  const open = rows.filter((row) => row.state === "open" && row.age > limit);
  if (open.length === 0) return [];
  return open.map((row) => ({ id: row.id, days: row.age - limit }));
}
`;
const late = overdue
  .replaceAll("overdue", "late")
  .replaceAll("rows", "invoices")
  .replaceAll("limit", "due");
const threeLines = (source: string) => source.replace(/\n(?= {2}(?:if|return open))/g, "");

function gitInFixture(root: string, args: string[], date = "2026-06-01T00:00:00Z") {
  const run = spawnSync(
    "git",
    ["-c", "user.name=fixture", "-c", "user.email=fixture@example.com", ...args],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...gitFixtureEnv(), GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    },
  );
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
}

function commitFiles(root: string, files: Record<string, string>, date?: string) {
  writeAuditFiles(root, files);
  gitInFixture(root, ["add", "--", ...Object.keys(files)]);
  gitInFixture(root, ["commit", "-qm", "change"], date);
}

function runEvidence(root: string, args: string[], { folder = "", caller = "" } = {}) {
  const run = spawnSync(
    process.execPath,
    ["--no-env-file", join(import.meta.dirname, "../bin/scaffolding.ts"), "evidence", ...args],
    {
      cwd: join(root, folder),
      encoding: "utf8",
      env: { ...gitFixtureEnv(), npm_config_local_prefix: caller ? join(root, caller) : undefined },
    },
  );
  return { status: run.status, output: run.stdout + run.stderr };
}

test.each([
  {
    title: "a renamed copy",
    first: overdue,
    second: late,
    pair: "similar function (100%) a.ts:1-5 and lib/b.ts:1-5",
  },
  {
    title: "a renamed copy of three lines",
    first: threeLines(overdue),
    second: threeLines(late),
    pair: "similar function (100%) a.ts:1-3 and lib/b.ts:1-3",
  },
  {
    title: "an identical copy",
    first: overdue,
    second: overdue,
    pair: "copied block a.ts:1-5 and lib/b.ts:1-5",
  },
])("evidence lists $title", ({ first, second, pair }) => {
  using directory = testDirectory();
  auditFixture(directory.folder, {});
  commitFiles(directory.folder, { "a.ts": first, "lib/b.ts": second });
  const run = runEvidence(directory.folder, []);
  expect(run.status, run.output).toBe(0);
  expect(run.output).toContain(
    `[evidence] copied blocks and similar functions: 1, 2 files analyzed\n[evidence]   ${pair}\n`,
  );
});

test.each([
  { title: "a file", args: ["lib/b.ts"], pairs: 1 },
  { title: "a folder", args: ["lib"], pairs: 1 },
  { title: "a file outside the pair", args: ["c.ts"], pairs: 0 },
  { title: "a file from its own folder", args: ["b.ts"], folder: "lib", pairs: 1 },
  { title: "a file from the folder bun was started in", args: ["b.ts"], caller: "lib", pairs: 1 },
  { title: "a root path from a subfolder", args: ["c.ts"], folder: "lib", pairs: 0 },
])("evidence reads $title", ({ args, pairs, folder, caller }) => {
  using directory = testDirectory();
  auditFixture(directory.folder, {});
  commitFiles(directory.folder, { "a.ts": overdue, "lib/b.ts": late, "c.ts": "export {};\n" });
  const run = runEvidence(directory.folder, args, { folder, caller });
  expect(run.status, run.output).toBe(0);
  expect(run.output).toContain(
    `[evidence] copied blocks and similar functions: ${pairs}, 2 files analyzed\n`,
  );
});

test("evidence names a file whose functions it does not compare", () => {
  using directory = testDirectory();
  auditFixture(directory.folder, {});
  commitFiles(directory.folder, { "a.ts": overdue, "a_test.py": "x = 1\n" });
  expect(runEvidence(directory.folder, ["a_test.py"]).output).toContain(
    "[evidence]   not compared, as tests, generated or unsupported source: a_test.py\n",
  );
});

test("evidence fails on a path that names no tracked file", () => {
  using directory = testDirectory();
  auditFixture(directory.folder, {});
  commitFiles(directory.folder, { "a.ts": overdue });
  expect(runEvidence(directory.folder, ["b.ts"])).toEqual({
    status: 1,
    output: "[evidence] b.ts names no tracked file. Correct the path, or git add a new file.\n",
  });
});

test("evidence counts the commits of a file and the files that changed with it", () => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  const change = (step: number, names: string[], date: string) =>
    commitFiles(root, Object.fromEntries(names.map((name) => [name, `${name} ${step}\n`])), date);
  change(1, ["a.ts", "rule.sql"], "2024-01-01T00:00:00Z");
  change(2, ["a.ts", "rule.sql"], "2026-03-01T00:00:00Z");
  change(3, ["a.ts", "rule.sql", "rare.ts"], "2026-05-20T00:00:00Z");
  change(4, ["a.ts", "rule.sql"], "2026-05-21T00:00:00Z");
  change(5, ["a.ts", "rule.sql"], "2026-05-22T00:00:00Z");
  change(6, ["a.ts"], "2026-05-23T00:00:00Z");
  const sweep = Array.from({ length: 31 }, (_, index) => `s${index}.md`);
  change(7, ["a.ts", ...sweep], "2026-06-01T00:00:00Z");
  const history = new ChangeHistory(root);
  expect(history.partners("a.ts")).toEqual([
    { path: "a.ts", partner: "rule.sql", shared: 4, commits: 5 },
  ]);
  expect(history.activity("a.ts")).toEqual({ path: "a.ts", recent: 4, before: 1 });
});

test("evidence lists a whole copied group from a member without a direct comparison", () => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  commitFiles(root, { "a.ts": overdue, "b.ts": overdue, "c.ts": overdue });
  const { output } = runEvidence(root, ["b.ts"]);
  expect(output).toContain("copied block a.ts:1-5 and b.ts:1-5 and c.ts:1-5");
  expect(output).not.toContain("100%");
});

test.each([
  ["identical", overdue, "copied"],
  ["name-only", overdue.replace("overdue", "late"), "copied"],
  ["parameters", late, "similar"],
])("the similarity scan keeps a substantial three-line %s copy", (_, source, kind) => {
  using directory = testDirectory();
  const root = directory.folder;
  writeAuditFiles(root, { "a.ts": threeLines(overdue), "b.ts": threeLines(source) });
  const { matches } = similarFunctions(root, ["a.ts", "b.ts"]);
  expect(matches).toHaveLength(1);
  expect(matches[0].kind).toBe(kind);
});

test.each(["root.ts", "./root.ts"])("evidence rejects the untracked caller file %s", (arg) => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  commitFiles(root, { "root.ts": overdue });
  writeAuditFiles(root, { "lib/root.ts": overdue });
  expect(runEvidence(root, [arg], { folder: "lib" }).status).toBe(1);
});

test("evidence treats a dangling caller symlink as an existing path", () => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  commitFiles(root, { "root.ts": overdue, "lib/other.ts": late });
  symlinkSync("missing.ts", join(root, "lib/root.ts"));
  expect(runEvidence(root, ["root.ts"], { folder: "lib" }).status).toBe(1);
});

test.each(["./root.ts", "../root.ts"])("evidence rejects missing explicit path %s", (arg) => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  commitFiles(root, { "root.ts": overdue, "lib/deep/other.ts": late });
  expect(runEvidence(root, [arg], { folder: "lib/deep" }).status).toBe(1);
});

test("evidence resolves callers in a folder starting with two dots", () => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  commitFiles(root, { "..folder/a.ts": overdue });
  expect(runEvidence(root, ["a.ts"], { caller: "..folder" }).status).toBe(0);
});

test("history omits the shallow boundary from activity and partner counts", () => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  commitFiles(root, { "a.ts": "0", "b.ts": "0" });
  commitFiles(root, { "a.ts": "1", "b.ts": "1" });
  writeAuditFiles(root, { ".git/shallow": gitInFixture(root, ["rev-parse", "HEAD"]) + "\n" });
  for (const step of ["2", "3", "4"]) commitFiles(root, { "a.ts": step, "b.ts": step });
  const history = new ChangeHistory(root);
  expect.soft(history.activity("a.ts").recent).toBe(3);
  expect.soft(history.partners("a.ts")).toEqual([]);
  expect(runEvidence(root, ["a.ts"]).output).toContain("this clone is shallow");
});

test("evidence without paths includes tracked non-source history", () => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  for (const step of ["1", "2", "3", "4"]) commitFiles(root, { "a.ts": step, "rule.sql": step });
  expect(runEvidence(root, []).output).toContain("4 of 4 commits to a.ts also changed rule.sql");
});

test("evidence succeeds without a first commit", () => {
  using directory = testDirectory();
  auditFixture(directory.folder, {});
  const run = runEvidence(directory.folder, []);
  expect.soft(run.status).toBe(0);
  expect(run.output).toContain("no commit history");
});

test("evidence still fails if HEAD refers to a missing object", () => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  const ref = gitInFixture(root, ["symbolic-ref", "HEAD"]);
  writeAuditFiles(root, { [`.git/${ref}`]: `${"1".repeat(40)}\n` });
  expect(runEvidence(root, []).status).toBe(1);
});

test("evidence reports when the detector analyzed no files", () => {
  using directory = testDirectory();
  auditFixture(directory.folder, { "empty.ts": "export {};\n" });
  const { output } = runEvidence(directory.folder, []);
  expect.soft(output).toMatch(/warning: jscpd analyzed no files/i);
  expect(output).toContain("0 files analyzed");
});

test("evidence bounds its list of excluded paths", () => {
  using directory = testDirectory();
  const names = Array.from(
    { length: 25 },
    (_, index) => `file-${String(index).padStart(2, "0")}.sql`,
  );
  auditFixture(directory.folder, Object.fromEntries(names.map((name) => [name, "select 1;\n"])));
  const { output } = runEvidence(directory.folder, ["."]);
  const excluded = output.split("\n").find((line) => line.includes("not compared"));
  expect.soft(excluded).toContain("(25 total)");
  expect.soft(excluded).toContain("file-04.sql");
  expect(excluded).not.toContain("file-05.sql");
});

test("evidence names a staged file with no history under its current name", () => {
  using directory = testDirectory();
  const root = directory.folder;
  auditFixture(root, {});
  commitFiles(root, { "old.ts": overdue });
  gitInFixture(root, ["mv", "old.ts", "new.ts"]);
  const { output } = runEvidence(root, ["new.ts"]);
  expect.soft(output).toContain("current names");
  expect(output).toContain("no counted commits: new.ts");
});

test.each(["cxx", "hh", "hxx"])("evidence selects C++ sources with .%s", (ext) => {
  using directory = testDirectory();
  const root = directory.folder;
  const source = `int calculate(int first, int second) {
    int sum = first + second;
    if (sum > 10) sum = sum - 10;
    if (sum < 0) sum = sum + 10;
    return sum * sum + first * second;
  }\n`;
  auditFixture(root, {});
  commitFiles(root, { [`a.${ext}`]: source, [`b.${ext}`]: source });
  expect(runEvidence(root, []).output).toContain(`a.${ext}:1-6`);
});

test("the next clone scan removes abandoned copies and keeps live scratch directories", () => {
  using directory = testDirectory();
  const root = directory.folder;
  const cache = join(root, "node_modules/.cache/scaffolding");
  const stopped = spawnSync(process.execPath, ["-e", ""]);
  const dead = `duplicates-${stopped.pid}-AB1234`;
  const live = `duplicates-${process.pid}-AB1234`;
  writeAuditFiles(root, {
    "a.ts": overdue,
    [`node_modules/.cache/scaffolding/${dead}/sources/a.ts`]: overdue,
    [`node_modules/.cache/scaffolding/${live}/sources/a.ts`]: overdue,
  });
  similarFunctions(root, ["a.ts"]);
  expect.soft(existsSync(join(cache, dead))).toBe(false);
  expect(existsSync(join(cache, live))).toBe(true);
});

test("evidence help uses its command documentation", () => {
  using directory = testDirectory();
  const run = runEvidence(directory.folder, ["--help"]);
  expect.soft(run.status).toBe(0);
  expect.soft(run.output).toContain("usage: scaffolding evidence [<path>...]");
  expect(run.output).toContain("Findings and empty history exit 0.");
});

test("evidence explains the history thresholds and labels exact matches", () => {
  using directory = testDirectory();
  auditFixture(directory.folder, {});
  commitFiles(directory.folder, { "a.ts": overdue, "b.ts": overdue });
  const { output } = runEvidence(directory.folder, []);
  expect.soft(output).toContain("copied block a.ts:1-5 and b.ts:1-5");
  expect.soft(output).toContain("at least 4 shared commits and at least half");
  expect.soft(output).toContain("ending at HEAD");
  expect(output).toContain("commits over 30 files excluded");
});

test("the duplicate gate thresholds have a shared definition", () => {
  expect(clones).toHaveProperty("duplicateMinimum", { lines: 5, tokens: 50 });
});

test("the history window follows commit dates across empty and misdated commits", () => {
  using directory = testDirectory();
  const root = directory.folder;
  const path = "\nnotes\u0001.txt";
  auditFixture(root, {});
  commitFiles(root, { [path]: "included" }, "2026-05-01T00:00:00Z");
  commitFiles(root, { [path]: "too old" }, "2024-01-01T00:00:00Z");
  commitFiles(root, { [path]: "after HEAD" }, "2026-06-02T00:00:00Z");
  gitInFixture(root, ["commit", "--allow-empty", "-qm", "empty"]);
  expect(new ChangeHistory(root).activity(path)).toEqual({ path, recent: 1, before: 0 });
});
