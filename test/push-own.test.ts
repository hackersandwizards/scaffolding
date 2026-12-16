import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { expect, test } from "vitest";
import { bin, prepareCommand, prepareGit, repo, run, temp, write } from "./checks-fixture.ts";

const git = prepareGit;
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]);
const subjects = (dir: string, range: string) => git(dir, ["log", "--format=%s", range]);
const status = (dir: string) => git(dir, ["status", "--porcelain"]);

function pushFixture() {
  const dir = repo({ "base.txt": "base\n" });
  const origin = join(temp(), "origin.git");
  git(dir, ["clone", "-q", "--bare", dir, origin]);
  git(dir, ["remote", "add", "origin", origin]);
  git(dir, ["fetch", "-q", "origin"]);
  git(dir, ["remote", "set-head", "origin", "main"]);
  return { dir, origin, base: head(dir) };
}

function commitFile(dir: string, name: string, text = `${name}\n`) {
  write(dir, { [name]: text });
  git(dir, ["add", "--", name]);
  git(dir, ["commit", "-qm", name]);
  return head(dir);
}

function pushHook(dir: string, name: string, script: string) {
  const path = `.git/hooks/${name}`;
  write(dir, { [path]: `#!/bin/sh\nset -eu\n${script}\n` });
  chmodSync(join(dir, path), 0o755);
}

const publish = (dir: string, ...own: string[]) =>
  run(dir, [bin("push-own"), ...own], {
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
  });

function incomingCommit(origin: string) {
  const other = temp();
  git(other, ["clone", "-q", origin, other]);
  const incoming = commitFile(other, "incoming.txt");
  git(other, ["push", "-q", "origin", "main"]);
  return incoming;
}

function checkUnchanged(
  { dir, origin }: Pick<ReturnType<typeof pushFixture>, "dir" | "origin">,
  old: string,
  remote: string,
) {
  expect([head(dir), head(origin), status(dir)]).toEqual([old, remote, ""]);
}

test("push-own gates the exact outgoing tree and preserves an ordinary push's commit ID", () => {
  const { dir, origin } = pushFixture();
  const own = commitFile(dir, "own.txt");
  write(dir, { "base.txt": "dirty\n" });
  pushHook(dir, "post-checkout", 'test "$3" = 1 && touch checkout-ran');
  pushHook(
    dir,
    "pre-push",
    'test -f checkout-ran && test "$(git branch --show-current)" = "" && test "$(git diff --name-only)" = ""',
  );
  const before = git(dir, ["worktree", "list", "--porcelain"]);
  const out = publish(dir, own);
  expect(out.code, out.out).toBe(0);
  expect(head(origin)).toBe(own);
  expect(git(dir, ["worktree", "list", "--porcelain"])).toBe(before);
  expect(readFileSync(join(dir, "base.txt"), "utf8")).toBe("dirty\n");
  expect(status(dir)).toBe(" M base.txt");
});

test("push-own sends interleaved own commits in history order and keeps staged and unstaged work", () => {
  const { dir, origin, base } = pushFixture();
  commitFile(dir, "held-one.txt");
  const own = commitFile(dir, "own-one.txt");
  commitFile(dir, "held-two.txt");
  const last = commitFile(dir, "own-two.txt");
  const tree = git(dir, ["rev-parse", "HEAD^{tree}"]);
  write(dir, { "base.txt": "dirty\n", "staged.txt": "staged\n" });
  git(dir, ["add", "staged.txt"]);
  const before = git(dir, ["status", "--porcelain=v1", "-z"]);
  pushHook(
    dir,
    "pre-push",
    "test ! -e held-one.txt && test ! -e held-two.txt && test -f own-two.txt",
  );
  const out = publish(dir, last, own);
  expect(out.code, out.out).toBe(0);
  expect(subjects(origin, `${base}..HEAD`)).toBe("own-two.txt\nown-one.txt");
  expect(subjects(dir, "origin/main..HEAD")).toBe("held-two.txt\nheld-one.txt");
  expect(git(dir, ["rev-parse", "HEAD^{tree}"])).toBe(tree);
  expect(git(dir, ["status", "--porcelain=v1", "-z"])).toBe(before);
});

test("push-own linearizes upstream merges between own and held commits", () => {
  const { dir, origin } = pushFixture();
  const own = commitFile(dir, "own-one.txt");
  commitFile(dir, "held.txt");
  const incoming = incomingCommit(origin);
  git(dir, ["fetch", "-q", "origin"]);
  git(dir, ["merge", "-q", "--no-edit", "origin/main"]);
  const last = commitFile(dir, "own-two.txt");
  const tree = git(dir, ["rev-parse", "HEAD^{tree}"]);
  const out = publish(dir, own, last);
  expect(out.code, out.out).toBe(0);
  expect(subjects(origin, `${incoming}..HEAD`)).toBe("own-two.txt\nown-one.txt");
  expect(subjects(dir, "origin/main..HEAD")).toBe("held.txt");
  expect(git(dir, ["rev-parse", "HEAD^{tree}"])).toBe(tree);
});

test("push-own fetches an advance and merges its files into the original checkout", () => {
  const { dir, origin } = pushFixture();
  const own = commitFile(dir, "own.txt");
  commitFile(dir, "held.txt");
  const incoming = incomingCommit(origin);
  const out = publish(dir, own);
  expect(out.code, out.out).toBe(0);
  expect(subjects(origin, `${incoming}..HEAD`)).toBe("own.txt");
  expect(subjects(dir, "origin/main..HEAD")).toBe("held.txt");
  expect(readFileSync(join(dir, "incoming.txt"), "utf8")).toBe("incoming.txt\n");
  expect(status(dir)).toBe("");
});

test("push-own merges an advance without rewriting selected commits when there is no held work", () => {
  const { dir, origin } = pushFixture();
  const own = commitFile(dir, "own.txt");
  const incoming = incomingCommit(origin);
  const out = publish(dir, own);
  expect(out.code, out.out).toBe(0);
  expect(head(dir)).toBe(head(origin));
  expect(git(dir, ["merge-base", incoming, "HEAD"])).toBe(incoming);
  expect(git(dir, ["merge-base", own, "HEAD"])).toBe(own);
});

test("push-own refuses a replay conflict without changing either branch", () => {
  const { dir, origin, base } = pushFixture();
  commitFile(dir, "base.txt", "held\n");
  const own = commitFile(dir, "base.txt", "held then own\n");
  const out = publish(dir, own);
  expect(out.code).toBe(1);
  expect(out.out).toMatch(/replay.*conflict/i);
  checkUnchanged({ dir, origin }, own, base);
});

test("push-own refuses to drop changes authored in a merge", () => {
  const { dir, origin, base } = pushFixture();
  git(dir, ["switch", "-qc", "side"]);
  commitFile(dir, "side.txt");
  git(dir, ["switch", "-q", "main"]);
  const own = commitFile(dir, "own.txt");
  git(dir, ["merge", "-q", "--no-ff", "--no-commit", "side"]);
  const old = commitFile(dir, "merge-only.txt");
  const out = publish(dir, own);
  expect(out.code).toBe(1);
  expect(out.out).toMatch(/tree.*differ/i);
  checkUnchanged({ dir, origin }, old, base);
});

test("push-own refuses an upstream merge conflict before changing the checkout", () => {
  const { dir, origin } = pushFixture();
  const own = commitFile(dir, "base.txt", "own\n");
  const other = temp();
  git(other, ["clone", "-q", origin, other]);
  const remote = commitFile(other, "base.txt", "remote\n");
  git(other, ["push", "-q", "origin", "main"]);
  const out = publish(dir, own);
  expect(out.code).toBe(1);
  expect(out.out).toMatch(/merge.*conflict/i);
  checkUnchanged({ dir, origin }, own, remote);
});

test("push-own fetches and replans once after a concurrent remote advance rejects a push", () => {
  const { dir, origin } = pushFixture();
  const other = temp();
  git(other, ["clone", "-q", origin, other]);
  const incoming = commitFile(other, "incoming.txt");
  const own = commitFile(dir, "own.txt");
  const old = commitFile(dir, "held.txt");
  const marker = join(other, "fetched-once");
  pushHook(
    dir,
    "pre-push",
    `if ! test -f '${marker}'; then touch '${marker}'; unset $(git rev-parse --local-env-vars); git -C '${other}' push -q origin main; fi`,
  );
  const out = publish(dir, own);
  expect(out.code, out.out).toBe(0);
  expect(subjects(origin, `${incoming}..HEAD`)).toBe("own.txt");
  expect(subjects(dir, "origin/main..HEAD")).toBe("held.txt");
  expect([existsSync(join(dir, "incoming.txt")), head(dir) !== old]).toEqual([true, true]);
});

test("push-own preserves a local commit added by another session during pre-push", () => {
  const { dir, origin, base } = pushFixture();
  commitFile(dir, "held.txt");
  const own = commitFile(dir, "own.txt");
  pushHook(
    dir,
    "pre-push",
    `unset $(git rev-parse --local-env-vars)
cd '${dir}'
echo 'another session' > concurrent.txt
git add concurrent.txt
git -c user.name=t -c user.email=t@t commit -qm concurrent`,
  );
  const out = publish(dir, own);
  expect(out.code, out.out).toBe(0);
  expect(subjects(origin, `${base}..HEAD`)).toBe("own.txt");
  expect(subjects(dir, "origin/main..HEAD")).toBe("concurrent\nheld.txt");
  expect(readFileSync(join(dir, "concurrent.txt"), "utf8")).toBe("another session\n");
  expect(status(dir)).toBe("");
});

test("push-own does not rewrite an SSH-signed commit", () => {
  const { dir, origin, base } = pushFixture();
  const key = join(temp(), "fixture-key");
  prepareCommand(dir, ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key]);
  git(dir, [
    "-c",
    "gpg.format=ssh",
    "-c",
    `user.signingkey=${key}`,
    "commit",
    "-qS",
    "--allow-empty",
    "-m",
    "held signed",
  ]);
  const own = commitFile(dir, "own.txt");
  const out = publish(dir, own);
  expect(out.code).toBe(1);
  expect(out.out).toMatch(/signed commit/i);
  checkUnchanged({ dir, origin }, own, base);
});

test(
  "push-own runs the LFS hook and publishes the outgoing commit's LFS object",
  () => {
    const { dir, origin } = pushFixture();
    git(dir, ["lfs", "install", "--local"]);
    git(dir, ["lfs", "track", "*.bin"]);
    git(dir, ["add", ".gitattributes"]);
    git(dir, ["commit", "-qm", "LFS attributes"]);
    git(dir, ["push", "-q", "origin", "main"]);
    commitFile(dir, "held.txt");
    const own = commitFile(dir, "own.bin", "LFS content\n");
    const out = publish(dir, own);
    expect(out.code, out.out).toBe(0);
    const clone = temp();
    git(clone, ["clone", "-q", origin, clone]);
    git(clone, ["lfs", "pull"]);
    expect(readFileSync(join(clone, "own.bin"), "utf8")).toBe("LFS content\n");
    expect(existsSync(join(clone, "held.txt"))).toBe(false);
  },
  limit(20_000),
);
