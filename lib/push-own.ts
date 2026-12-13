import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const gitLocal = new Set(
  spawnSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).stdout?.split("\n"),
);
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !gitLocal.has(key)),
);
type Print = (text: string) => void;
type Checkout = { dir: string; print: Print };

function ownGit(dir: string, args: string[], print?: Print) {
  return new Promise<{ code: number; out: string; err: string }>((done) => {
    const child = spawn("git", args, { cwd: dir, env: gitEnv, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      if (print) print(text);
      else out += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      if (print) print(text);
      else err += text;
    });
    child.on("error", (error) => done({ code: 1, out, err: error.message }));
    child.on("close", (code) => done({ code: code ?? 1, out, err }));
  });
}

async function ownGitValue(dir: string, args: string[]) {
  const result = await ownGit(dir, args);
  if (result.code) throw new Error(`git ${args.join(" ")}: ${result.err.trim()}`);
  return result.out.trim();
}

/** Runs checkout, install and push hooks against a detached commit, not the shared checkout. */
export async function withDetached<T>(
  at: Checkout,
  commit: string,
  action: (dir: string) => Promise<T>,
) {
  const temp = await mkdtemp(join(tmpdir(), "scaffolding-worktree-"));
  const dir = join(temp, "checkout");
  try {
    const add = await ownGit(
      at.dir,
      ["worktree", "add", "--quiet", "--detach", dir, commit],
      at.print,
    );
    if (add.code)
      throw new Error(`could not check out ${commit} in ${dir}; see git worktree add above`);
    return await action(dir);
  } finally {
    // post-checkout can fail after Git has already registered and created the worktree.
    if (existsSync(dir)) await ownGitValue(at.dir, ["worktree", "remove", "--force", dir]);
    await rmdir(temp);
  }
}

async function freshDefault(dir: string) {
  await ownGitValue(dir, ["fetch", "--quiet", "origin"]);
  const advertised = await ownGitValue(dir, ["ls-remote", "--symref", "origin", "HEAD"]);
  const branch = /^ref: (refs\/heads\/[^\t]+)\tHEAD$/m.exec(advertised)?.[1];
  if (!branch) throw new Error("origin does not advertise a default branch");
  const active = await ownGitValue(dir, ["symbolic-ref", "-q", "HEAD"]);
  if (branch !== active)
    throw new Error(`switch to origin's default branch (${branch.slice(11)}) first`);
  const upstream = await ownGitValue(dir, [
    "rev-parse",
    "--verify",
    `refs/remotes/origin/${branch.slice(11)}`,
  ]);
  return { branch, upstream };
}

async function replayCommits(dir: string, base: string, commits: string[]) {
  for (const commit of commits) {
    const replay = await ownGit(dir, [
      "replay",
      "--linearize",
      "--ref-action=print",
      "--ref=refs/heads/scaffolding-replay",
      "--onto",
      base,
      `${commit}^..${commit}`,
    ]);
    const tip = /^update refs\/heads\/scaffolding-replay ([0-9a-f]+) [0-9a-f]+\s*$/.exec(
      replay.out,
    )?.[1];
    if (replay.code || !tip)
      throw new Error(
        `cannot replay ${commit} (conflict or git replay unavailable): ${replay.err.trim()}`,
      );
    base = tip;
  }
  return base;
}

async function requireUnsigned(dir: string, commits: string[]) {
  for (const commit of commits) {
    const object = await ownGitValue(dir, ["cat-file", "commit", commit]);
    if (/^gpgsig(?:-sha256)? /m.test(object.split("\n\n", 1)[0] ?? ""))
      throw new Error(
        `cannot rewrite signed commit ${commit}; publish only without rewriting signatures`,
      );
  }
}

type HistoryBase = { dir: string; upstream: string; head: string };

async function selectedHistory({ dir, upstream, head }: HistoryBase, hashes: string[]) {
  const log = await ownGitValue(dir, [
    "rev-list",
    "--topo-order",
    "--reverse",
    "--parents",
    `${upstream}..${head}`,
    "--",
  ]);
  const history = log ? log.split("\n").map((line) => line.split(" ")) : [];
  const ids = await Promise.all(
    hashes.map((id) => ownGitValue(dir, ["rev-parse", "--verify", `${id}^{commit}`])),
  );
  const selected = new Set(ids);
  for (const id of selected) {
    const entry = history.find(([commit]) => commit === id);
    if (!entry || entry.length !== 2)
      throw new Error(`${id} is not an unpushed non-merge commit on the default branch`);
  }
  return {
    own: history.flatMap(([id]) => (id && selected.has(id) ? [id] : [])),
    held: history.flatMap(([id, ...parents]) =>
      id && !selected.has(id) && parents.length === 1 ? [id] : [],
    ),
    all: history.flatMap(([id]) => (id ? [id] : [])),
  };
}

type Selection = { hashes: string[]; fresh?: string; ordinaryTip?: string };

async function mergedTree(dir: string, head: string, incoming: string) {
  const result = await ownGit(dir, ["merge-tree", "--write-tree", head, incoming]);
  if (result.code)
    throw new Error(
      `cannot merge ${incoming} (conflict or unrelated history): ${result.out}${result.err}`,
    );
  return result.out.trim();
}

async function requireTree(dir: string, commit: string, expected: string) {
  if ((await ownGitValue(dir, ["rev-parse", `${commit}^{tree}`])) !== expected)
    throw new Error(
      "replayed tree differs from the original merged tree; resolve the changes before pushing",
    );
}

async function planFreshRaise(at: HistoryBase, commit: string) {
  const { dir, upstream, head } = at;
  const history = await selectedHistory(at, []);
  const parent = await ownGitValue(dir, ["rev-parse", `${commit}^`]);
  if ((await ownGit(dir, ["merge-base", "--is-ancestor", parent, upstream])).code)
    throw new Error("the remote no longer contains the base of the raise; rerun raise-all");
  await requireUnsigned(dir, [...history.all, ...(parent === upstream ? [] : [commit])]);
  const outgoing = parent === upstream ? commit : await replayCommits(dir, upstream, [commit]);
  const expected = await mergedTree(dir, head, outgoing);
  const local = await replayCommits(dir, outgoing, history.held);
  await requireTree(dir, local, expected);
  return { outgoing, local, merge: outgoing, expected, retry: [outgoing] };
}

async function pushPlan(at: HistoryBase, selection: Selection) {
  const { dir, upstream, head } = at;
  if (selection.fresh) return planFreshRaise(at, selection.fresh);
  const history = await selectedHistory(at, selection.hashes);
  const merge = (await ownGit(dir, ["merge-base", "--is-ancestor", upstream, head])).code
    ? upstream
    : "";
  const retry = selection.hashes;
  const expected = merge
    ? await mergedTree(dir, head, merge)
    : await ownGitValue(dir, ["rev-parse", `${head}^{tree}`]);
  if (head === selection.ordinaryTip || history.own.length === history.all.length)
    return { outgoing: "", local: "", merge, expected, retry };
  await requireUnsigned(dir, history.all);
  const outgoing = await replayCommits(dir, upstream, history.own);
  const local = await replayCommits(dir, outgoing, history.held);
  await requireTree(dir, local, expected);
  return { outgoing, local, merge, expected, retry };
}

async function mergeIncoming(at: Checkout, upstream: string, expected: string) {
  if (await ownGitValue(at.dir, ["status", "--porcelain", "--untracked-files=normal"]))
    throw new Error(
      "cannot merge incoming commits into a dirty checkout; clear or save local edits first",
    );
  const merged = await ownGit(at.dir, ["merge", "--no-edit", "--no-autostash", upstream], at.print);
  if (merged.code)
    throw new Error("git merge of incoming commits failed; inspect the merge before retrying");
  const head = await ownGitValue(at.dir, ["rev-parse", "HEAD"]);
  if ((await ownGitValue(at.dir, ["rev-parse", `${head}^{tree}`])) !== expected)
    throw new Error("the incoming merge tree differs from the checked plan; no push made");
  return head;
}

type LocalUpdate = { dir: string; branch: string; old: string; local: string; outgoing: string };

async function updateLocalAfterPush(at: LocalUpdate) {
  const { dir, branch, old, local, outgoing } = at;
  const update = (before: string, after: string) =>
    ownGitValue(dir, [
      "update-ref",
      "-m",
      "push-own: keep unpublished commits local",
      branch,
      after,
      before,
    ]);
  try {
    await update(old, local);
  } catch (original) {
    try {
      const head = await ownGitValue(dir, ["rev-parse", branch]);
      if (head === old || (await ownGit(dir, ["merge-base", "--is-ancestor", old, head])).code)
        throw original;
      const added = await selectedHistory({ dir, upstream: old, head }, []);
      await requireUnsigned(dir, added.all);
      const tip = await replayCommits(dir, local, added.held);
      await requireTree(dir, tip, await ownGitValue(dir, ["rev-parse", `${head}^{tree}`]));
      await update(head, tip);
    } catch (error) {
      throw new Error(
        `published ${outgoing}, but could not safely update the local branch; reconcile before retrying: ${String(error)}`,
        { cause: error },
      );
    }
  }
}

async function requireCurrentTip({
  dir,
  branch,
  head,
}: {
  dir: string;
  branch: string;
  head: string;
}) {
  if (
    (await ownGitValue(dir, ["rev-parse", "HEAD"])) !== head ||
    (await ownGitValue(dir, ["symbolic-ref", "-q", "HEAD"])) !== branch
  )
    throw new Error("the local default branch moved before push; retry with the current history");
}

async function pushOwnAttempt(at: Checkout, selection: Selection) {
  const { dir, print } = at;
  const { branch, upstream } = await freshDefault(dir);
  const head = await ownGitValue(dir, ["rev-parse", "HEAD"]);
  const plan = await pushPlan({ dir, upstream, head }, selection);
  await requireCurrentTip({ dir, branch, head });
  const old = plan.merge ? await mergeIncoming(at, plan.merge, plan.expected) : head;
  const outgoing = plan.outgoing || old;
  const local = plan.local || old;
  return withDetached(at, outgoing, async (checked) => {
    if (await ownGitValue(checked, ["status", "--porcelain", "--untracked-files=no"]))
      throw new Error("the detached checkout has tracked edits after post-checkout; no push made");
    await requireCurrentTip({ dir, branch, head: old });
    const pushed = await ownGit(
      checked,
      ["push", "--no-follow-tags", "origin", `HEAD:${branch}`],
      print,
    );
    if (pushed.code) return { hashes: plan.retry, ordinaryTip: plan.outgoing ? undefined : old };
    if (local !== old) await updateLocalAfterPush({ dir, branch, old, local, outgoing });
    await ownGitValue(dir, ["fetch", "--quiet", "origin"]);
    return undefined;
  });
}

async function publishSelection(at: Checkout, selection: Selection) {
  const retry = await pushOwnAttempt(at, selection);
  if (!retry) return;
  at.print("[push-own] push refused; fetching and retrying once\n");
  if (await pushOwnAttempt(at, retry))
    throw new Error("push refused twice; local commits were not reordered");
}

export async function pushOwn(at: Checkout, hashes: string[]) {
  if (!hashes.length || hashes.some((hash) => !/^[0-9a-f]{4,64}$/i.test(hash)))
    throw new Error("name the commit hashes to publish, not branch names or revision ranges");
  await publishSelection(at, { hashes });
}

export async function pushFreshRaise(at: Checkout, commit: string) {
  await publishSelection(at, { hashes: [], fresh: commit });
}
