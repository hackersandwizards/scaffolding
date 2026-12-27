import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { git, GitCommandError } from "./repo.ts";

const day = 86_400;
const year = 365;
const activityDays = 90;
const sweepSize = 30;
const minimumShared = 4;

type Commit = { age: number; paths: string[] };
type Partner = { path: string; partner: string; shared: number; commits: number };
type Activity = { path: string; recent: number; before: number };

export const historyWindows = { year, activityDays, sweepSize, minimumShared };

function historyHead(root: string) {
  try {
    return Number(
      git(["log", "-1", "--no-show-signature", "--no-notes", "--format=%ct"], root)
        .toString()
        .trim(),
    );
  } catch (error) {
    if (!(error instanceof GitCommandError)) throw error;
    const ref = git(["symbolic-ref", "--quiet", "HEAD"], root).toString().trim();
    const found = spawnSync("git", ["show-ref", "--verify", "--quiet", ref], { cwd: root });
    if (found.status === 1) return undefined;
    throw error;
  }
}

function shallowCommits(root: string) {
  const path = git(["rev-parse", "--git-path", "shallow"], root).toString().trimEnd();
  try {
    return new Set(readFileSync(resolve(root, path), "utf8").trim().split(/\s+/).filter(Boolean));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set<string>();
    throw error;
  }
}

function* historyCommits(root: string, head: number, boundary: Set<string>) {
  const log = git(
    [
      "log",
      "--no-merges",
      "--no-renames",
      "--no-notes",
      "--no-show-signature",
      "--name-only",
      "-z",
      "--format=%x00%H%x00%ct",
      `--since-as-filter=@${head - year * day}`,
      `--until=@${head}`,
    ],
    root,
  );
  // With -z, the extra NUL at each header separates commits from paths.
  for (const entry of log.toString().slice(1).split("\0\0")) {
    if (!entry) continue;
    const [id, time, first, ...rest] = entry.split("\0");
    if (boundary.has(id)) continue;
    const age = (head - Number(time)) / day;
    if (age < 0 || age > year || !first) continue;
    const paths = [first.slice(1), ...rest].filter(Boolean);
    if (paths.length <= sweepSize) yield { age, paths };
  }
}

export class ChangeHistory {
  readonly shallow: boolean;
  readonly hasHistory: boolean;
  private readonly byPath = new Map<string, Commit[]>();

  constructor(root: string) {
    const boundary = shallowCommits(root);
    this.shallow = boundary.size > 0;
    const head = historyHead(root);
    this.hasHistory = head !== undefined;
    if (head === undefined) return;
    for (const commit of historyCommits(root, head, boundary)) {
      for (const path of commit.paths) {
        const own = this.byPath.get(path);
        if (own) own.push(commit);
        else this.byPath.set(path, [commit]);
      }
    }
  }

  activity(path: string): Activity {
    const own = this.byPath.get(path) ?? [];
    let recent = 0;
    let before = 0;
    for (const { age } of own) {
      if (age < activityDays) recent++;
      else if (age < 2 * activityDays) before++;
    }
    return { path, recent, before };
  }

  partners(path: string): Partner[] {
    const own = this.byPath.get(path) ?? [];
    if (own.length < minimumShared) return [];
    const shared = new Map<string, number>();
    for (const { paths } of own)
      for (const partner of paths)
        if (partner !== path) shared.set(partner, (shared.get(partner) ?? 0) + 1);
    return [...shared]
      .filter(([, count]) => count >= minimumShared && count * 2 >= own.length)
      .map(([partner, count]) => ({ path, partner, shared: count, commits: own.length }));
  }
}
