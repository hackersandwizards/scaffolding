import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "vitest";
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
  { title: "a renamed copy", first: overdue, second: late, pair: "100% a.ts:1-5 and lib/b.ts:1-5" },
  {
    title: "a renamed copy of three lines",
    first: threeLines(overdue),
    second: threeLines(late),
    pair: "100% a.ts:1-3 and lib/b.ts:1-3",
  },
  {
    title: "an identical copy",
    first: overdue,
    second: overdue,
    pair: "100% a.ts:1-5 and lib/b.ts:1-5",
  },
])("evidence lists $title", ({ first, second, pair }) => {
  using directory = testDirectory();
  auditFixture(directory.folder, {});
  commitFiles(directory.folder, { "a.ts": first, "lib/b.ts": second });
  const run = runEvidence(directory.folder, []);
  expect(run.status, run.output).toBe(0);
  expect(run.output).toContain(
    `[evidence] similar functions: 1, among 2 source files\n[evidence]   ${pair}\n`,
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
  expect(run.output).toContain(`[evidence] similar functions: ${pairs}, among 3 source files\n`);
});

test("evidence names a file whose functions it does not compare", () => {
  using directory = testDirectory();
  auditFixture(directory.folder, {});
  commitFiles(directory.folder, { "a.ts": overdue, "a_test.py": "x = 1\n" });
  expect(runEvidence(directory.folder, ["a_test.py"]).output).toContain(
    "[evidence]   not compared, as tests, generated or no source jscpd parses: a_test.py\n",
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
  expect(runEvidence(root, ["a.ts"]).output).toBe(
    `[evidence] similar functions: 0, among 2 source files
[evidence] files that change together, in the last year: 1
[evidence]   4 of 5 commits to a.ts also changed rule.sql
[evidence] commits per file, in the last 90 days and the 90 before: 1 files
[evidence]   4 and 1 a.ts
`,
  );
});
