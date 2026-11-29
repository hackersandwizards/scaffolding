import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { committedTree, greenSteps, recordGreen } from "../lib/green-steps.ts";
import { gitFixtureEnv } from "./git-env.ts";
import { testDirectory } from "./test-directory.ts";

const git = (cwd: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
    cwd,
    env: gitFixtureEnv(),
  });

test("a tree counts only while the working tree holds exactly what is staged", () => {
  using dir = testDirectory();
  const root = dir.folder;
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, "add", "a.txt");
  const staged = committedTree(root);
  expect(staged).toMatch(/^[0-9a-f]{40}$/);
  writeFileSync(join(root, "a.txt"), "b\n");
  expect(committedTree(root)).toBeUndefined();
  git(root, "add", "a.txt");
  writeFileSync(join(root, "b.txt"), "untracked\n");
  expect(committedTree(root)).toBeUndefined();
});

test("the steps recorded for a tree are read back for that tree alone", () => {
  using dir = testDirectory();
  recordGreen(dir.folder, "t1", ["lint"]);
  recordGreen(dir.folder, "t1", ["test"]);
  recordGreen(dir.folder, undefined, ["format"]);
  expect([...greenSteps(dir.folder, "t1")].sort()).toEqual(["lint", "test"]);
  expect(greenSteps(dir.folder, "t2").size).toBe(0);
});
