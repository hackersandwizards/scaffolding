# Shared checkout or worktree

The shared checkout is the default, for several delegates committing in one repo at once too:
each commits only its own paths, a red commit leaves by `git revert`, and each builds into its own
output folder and runs its own server port and test database where it needs one. A worktree costs a cold install,
caches and scans on a loaded machine: one goes only to a separate stream of work on its own branch,
never one per row or fix round. Work a person reviews before it may be pushed or deployed stays in the
shared checkout too: commit it on the default branch, do not push it, and name the held work in the
repository's goal item, which every other session reads before it pushes its own commits with
scaffolding's `push-own <commit>...`.
A release (version bump and tag) while another session works in the same checkout goes from a
hand-made worktree, so it carries none of that session's unpushed work.

The gate's lock serialises runs within one checkout only: across worktrees, run one full gate at a
time.

- Before the fan-out, commit and push everything the delegates need: a worktree starts from
  `origin/main`, without this checkout's uncommitted and unpushed work.
- `isolation: worktree` creates `.claude/worktrees/<name>/` on a local branch `worktree-<name>`.
  Where `git check-ignore -q .claude/worktrees/x` fails, add `.claude/worktrees/` to the repo's
  `.gitignore` first. A linter run over the whole tree, such as `eslint .`, also lints a worktree
  there unless its config ignores the path.
- A hand-made worktree goes outside the repo with no branch:
  `git worktree add --detach <scratchpad>/<run>-wt origin/main`.
- Before the first commit in a worktree, its hooks need its dependencies: run
  `bun install --frozen-lockfile` always in a worktree the harness made, whose hook output you never
  see, and in a hand-made one where its `.githooks/post-checkout` printed an `[install]` line on
  stderr or installs nothing.
- The delegate commits in its worktree, then runs `git fetch`, `git rebase origin/main` and
  `git push origin HEAD:main`, repeating on rejection, before its run ends; in a client's
  repository, or where the push hook runs the whole gate, it stops before the push and the session
  lands it. A rebase there runs the post-checkout hook on `origin/main`'s lockfile: run
  `bun install --frozen-lockfile` again before a render, measurement or gate. Where Git LFS files show as modified with no change and stop
  that rebase, `git checkout -- <path>` inside the worktree clears them. Check:
  `git log origin/main..HEAD` prints nothing, and where it stopped before the push only the
  delegate's own commits, whose hashes it hands to the principal.
- A release reads the version in its worktree, gates there, pushes, and tags once the push has
  landed. After a rejected push, it fetches and bumps again from the new `origin/main`.
- As soon as a delegate's work is on the landing branch (`main`, unless the repository names
  another), while the session goes on, fast-forward the shared checkout with
  `git merge --ff-only origin/<landing branch>` there, since a server the person starts in it
  serves the old state until then, and remove the worktree so none outlives it:
  `git worktree remove <path>` once, inside it, `git log origin/<landing branch>..HEAD` and
  `git status --porcelain` both print nothing. Delete a `worktree-<name>` branch with
  `git branch -D` once `git log origin/<landing branch>..worktree-<name>` prints nothing. `git worktree remove`
  drops a clean worktree's unpushed commits without a warning. Never remove a worktree with
  `--force`, another session's included: where `git worktree remove` refuses, it holds uncommitted
  or untracked files, and each is committed, copied out or read against `origin/main` first.
- A worktree lives only while a delegate still works in it. A lane that ends unlanded (dropped,
  superseded, or waiting for a later merge) keeps its commits on a local branch,
  `git branch <lane> HEAD` inside it, and its worktree goes in the same step, by the removal above.
- `/code-review` or `/simplify` run inside a delegate reviews the session's checkout, never the
  delegate's worktree: run it from the session on the worktree's commits, or have the delegate start
  a review agent in its worktree.
- A session isolated in a worktree (`--worktree`, `EnterWorktree`), and every subagent it starts,
  cannot `Write`, `Edit` or `NotebookEdit` a file in the main checkout, and no setting lifts this:
  edit the main checkout from a session started there.
