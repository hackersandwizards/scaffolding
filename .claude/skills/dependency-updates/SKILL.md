---
name: dependency-updates
description: >-
  Update a repository's dependencies: raise every external dependency to its newest release, majors
  included, clear advisories, fix what breaks, one commit per repository; with `pins`, raise only
  our own package pins ("raise the consumers").
---

# Dependency updates

Work through each repository you are given, one at a time. With the argument `all`, the
repositories are every checkout on this machine whose `origin` is an unarchived repository of our
own organisation. Any session may start it without asking
anyone; a run's own approval still bounds what it fixes, as step 4 of "Pins only" says.

The raises and the fixes they need are code work for the implementer `delegation` names, one
thread per repository, never the session or a subagent it starts, a brief asking for speed included.

1. Raise every external dependency to its newest release, majors included, with the means the
   repository normally uses for that kind: packages and their lockfiles, toolchain pins, container
   and CI images, Terraform providers and modules, and anything else pinned to an outside version.
   Package managers do not report a newer tag of a git dependency (`git+ssh://…#vX`, our own
   `@hackersandwizards/*` included): read the newest tag with `git ls-remote --tags <url>` and raise
   the pin to it. A pin written as a commit with the tag as a trailing comment keeps that form: take
   the tag's commit from `ls-remote` (its `^{}` line where annotated) and update the comment. Clear every open security advisory, replacing a dependency no release fixes. In a bun repository `bun audit --audit-level=high` lists them; it needs the registry, and a failed call exits 1 like a finding, so read its output before calling a repository clean.
2. Fix what the updates break until the checks the repository's `CLAUDE.md` names are green. Roll
   back only an update you cannot make green.
3. Commit the paths the update changed as one commit and push it. Nothing changed means no commit.
   Skip and name a repository where another session has modified one of those paths.
4. After the commit in a repository whose package our other repositories pin, release it as its
   `CLAUDE.md` says where the run's approval covers a release, then run the `pins` mode in its
   consumers.

Keep one version per tool on the machine, the newest; an older one only for a named regression.

Report per repository: the commit hash or "nothing to update", and each dependency or advisory left
behind, with the failing check or advisory ID.

## Pins only

With the argument `pins`, raise only the Git pins on our own repositories, whatever the package's
name, in each repository given:

1. `git fetch` and `git merge origin/<default branch>`. Skip a repository whose branch then holds a
   commit `origin` lacks other than a merge or a `pins: raise` commit, and name it: its push would
   carry another session's work. Where it holds only those, push. A conflict in `package.json` or
   `bun.lock` ends with `git merge --abort` and is `blocked`.
2. `bun install --frozen-lockfile`, so `node_modules` holds the scaffolding the merged lockfile
   pins: a checkout or merge hook can leave an older one installed, and `raise-pins` then answers
   "Script not found". Skip a repository with no `node_modules/.bin/raise-pins` after it, and name
   it: it pins a scaffolding older than v5.18.0.
3. `bun run raise-pins --commit --trailer "<line>"`, one `--trailer` per trailer line your commits
   end with. A scaffolding older than v5.47.9 answers `usage:`: run it without `--trailer`, then
   `git commit --amend --no-edit --trailer "<line>" -- package.json bun.lock` before the push.
   Read its `[raise-pins]` lines, never its exit status: a pin it keeps because it read no tag from
   the remote exits 1 after a green commit too.
4. After a `committed "<message>"` line, push. A rejected push repeats step 1 once. After `gate
   red`, fix what broke as step 2 of the first list says, then commit and push. A run whose approval
   excludes fixes changes nothing instead: the raise stays uncommitted in `package.json` and
   `bun.lock`, and every later `raise-pins` there stops at its uncommitted-manifest check until a
   session fixes or reverts it.

Report per repository: its `[raise-pins]` lines, the commit and push, or the skip and its reason.
An uncommitted-manifest stop and every end that leaves a raise uncommitted or unpushed are
`blocked`, every run they recur.
