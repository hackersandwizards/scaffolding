import { git } from "./repo.ts";

const day = 86_400;
const windowDays = 90;
/** A commit over this size is a sweep, whose files share no reason to change together. */
const sweepSize = 30;

type Partner = { path: string; partner: string; shared: number; commits: number };
type Activity = { path: string; recent: number; before: number };

/** What the last year of commits before HEAD says about files, counted, never judged. */
export class ChangeHistory {
  private readonly commits: { age: number; paths: string[] }[];

  constructor(root: string) {
    const head = Number(git(["log", "-1", "--format=%ct"], root).toString());
    const log = git(
      ["log", "--no-merges", "--no-renames", "--name-only", "-z", "--format=%x01%ct"],
      root,
    );
    this.commits = log
      .toString()
      .split("\u0001")
      .slice(1)
      .map((entry) => {
        const [time = "", ...paths] = entry.split("\0");
        return {
          age: (head - Number(time)) / day,
          paths: paths.map((path) => path.replace(/^\n/, "")).filter(Boolean),
        };
      })
      .filter(({ age, paths }) => age <= 365 && paths.length <= sweepSize);
  }

  activity(path: string): Activity {
    const ages = this.commits.filter(({ paths }) => paths.includes(path)).map(({ age }) => age);
    return {
      path,
      recent: ages.filter((age) => age < windowDays).length,
      before: ages.filter((age) => age >= windowDays && age < 2 * windowDays).length,
    };
  }

  /** Files that at least four of the path's commits, and at least half of them, changed too. */
  partners(path: string): Partner[] {
    const own = this.commits.filter(({ paths }) => paths.includes(path));
    const shared = new Map<string, number>();
    for (const partner of own.flatMap(({ paths }) => paths))
      if (partner !== path) shared.set(partner, (shared.get(partner) ?? 0) + 1);
    return [...shared]
      .filter(([, count]) => count >= 4 && count * 2 >= own.length)
      .map(([partner, count]) => ({ path, partner, shared: count, commits: own.length }));
  }
}
