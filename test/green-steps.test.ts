import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { greenSteps, recordGreen, stagedTree, workingTree } from "../lib/green-steps.ts";
import { gitFixtureEnv } from "./git-env.ts";
import { testDirectory } from "./test-directory.ts";

const git = (cwd: string, ...args: string[]) =>
  spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
    cwd,
    env: gitFixtureEnv(),
  });

test("the working tree's tree is the one a commit of every file would hold, the index kept", () => {
  using dir = testDirectory();
  const root = dir.folder;
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, "add", "a.txt");
  const staged = stagedTree(root);
  expect(staged).toMatch(/^[0-9a-f]{40}$/);
  expect(workingTree(root)).toBe(staged);
  writeFileSync(join(root, "a.txt"), "b\n");
  const edited = workingTree(root);
  expect(edited).not.toBe(staged);
  expect(stagedTree(root)).toBe(staged);
});

test("an untracked file is in the working tree's tree, as in a commit that adds it", () => {
  using dir = testDirectory();
  const root = dir.folder;
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "a.txt"), "b\n");
  git(root, "add", "a.txt");
  const edited = workingTree(root);
  writeFileSync(join(root, "b.txt"), "untracked\n");
  const untracked = workingTree(root);
  expect(untracked).not.toBe(edited);
  git(root, "add", "a.txt", "b.txt");
  expect(stagedTree(root)).toBe(untracked);
});

test("the steps recorded for a tree are read back for that tree alone", () => {
  using dir = testDirectory();
  recordGreen(dir.folder, "t1", ["lint"]);
  recordGreen(dir.folder, "t1", ["test"]);
  recordGreen(dir.folder, undefined, ["format"]);
  expect([...greenSteps(dir.folder, "t1")].sort()).toEqual(["lint", "test"]);
  expect(greenSteps(dir.folder, "t2").size).toBe(0);
});
