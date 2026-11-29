---
name: dependency-updates
description: >-
  Update a repository's dependencies: raise every external dependency to its newest release, majors
  included, clear advisories, fix what breaks, one commit per repository; with `pins`, raise only
  our own package pins through scaffolding's `raise-all` ("raise the consumers").
---

# Dependency updates

Work through each repository you are given, one at a time. With the argument `all`, the
repositories are every checkout on this machine whose `origin` is an unarchived repository of our
own organisation. Any session may start it without asking
anyone; a run's own approval still bounds what it fixes, as step 3 of "Pins only" says.

The external raises and the fixes they need are code work for the implementer `delegation` names,
one thread per repository, never the session or a subagent it starts, a brief asking for speed
included. Our own pins are no such work: `raise-all` raises them without an agent, and an agent
opens only a consumer it reports red or blocked.

1. Raise every external dependency to its newest release, majors included, with the means the
   repository normally uses for that kind: packages and their lockfiles, toolchain pins, container
   and CI images, Terraform providers and modules, and anything else pinned to an outside version.
   Leave our own `@hackersandwizards/*` pins to "Pins only". Package managers do not report a newer
   tag of any other git dependency (`git+ssh://…#vX`): read the newest tag with
   `git ls-remote --tags <url>` and raise the pin to it. A pin written as a commit with the tag as a trailing comment keeps that form: take
   the tag's commit from `ls-remote` (its `^{}` line where annotated) and update the comment. Clear every open security advisory, replacing a dependency no release fixes. In a bun repository `bun audit --audit-level=high` lists them; it needs the registry, and a failed call exits 1 like a finding, so read its output before calling a repository clean.
2. Fix what the updates break until the checks the repository's `CLAUDE.md` names are green. Roll
   back only an update you cannot make green.
3. Commit the paths the update changed as one commit and push it. Nothing changed means no commit.
   Skip and name a repository where another session has modified one of those paths.
4. After the commit in a repository whose package our other repositories pin, release it as its
   `CLAUDE.md` says where the run's approval covers a release and the commit changed more than
   devDependencies: a change of devDependencies alone ships nothing and is no release.
5. After the last repository, run "Pins only" once, so every release of the run reaches its
   consumers in one pass.

Keep one version per tool on the machine, the newest; an older one only for a named regression.

Report per repository: the commit hash or "nothing to update", and each dependency or advisory left
behind, with the failing check or advisory ID.

## Pins only

With the argument `pins`, raise our own package pins in every consumer checkout on this machine in
one pass:

1. In a checkout whose installed scaffolding ships `raise-all` (v5.50.0 or later), run
   `bun run raise-all`. It finds every checkout under the folder two levels above this one
   (`--root <dir>` names another) whose `origin` is ours and that pins one of our
   packages, and per consumer merges `origin/<default branch>`, installs, raises every pin to the
   newest tag, runs one gate as deep as the raise reaches, commits and pushes. It resets a red
   consumer to `HEAD` and leaves its log in `node_modules/.cache/scaffolding/raise-all.log` there.
   It ends on a table: green, red, blocked or current, and `release due` on a raised package other
   consumers pin.
2. Release each package the table marks `release due`, as its `CLAUDE.md` says, where the run's
   approval covers a release, then run `raise-all` again.
3. Per red consumer, one thread for the implementer `delegation` names: read its log, raise the
   pins again with `bun run raise-pins --commit`, fix what broke until its gate is green, commit
   and push. A run whose approval excludes fixes stops at the red row. A blocked consumer stays
   blocked: it names its own reason (another branch, an uncommitted `package.json` or `bun.lock`, a
   failed merge or push), and its next `raise-all` takes it up once that reason is gone.

Report the table's rows, the `raise-all` wall time from its `done in` line, each release, and each
red consumer's fix commit or what blocks it.
