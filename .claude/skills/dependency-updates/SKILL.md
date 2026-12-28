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
own organisation, and "All" below runs instead of the steps. Any session may start it without
asking anyone; a run's own approval still bounds what it fixes, as step 3 of "Pins only" says.

The external raises and the fixes they need are code work for the implementer started through `delegation`,
one thread per repository, never the session or a subagent it starts, a brief asking for speed
included. A raise a script makes needs no such thread: `raise-all` raises our own pins, and with
`--external` the outside packages of every checkout, and an agent opens only a checkout it reports
red, blocked or advisory. Where a step below has the thread push or release, it does so only where
its brief quotes the run's approval for that act; without the quote it commits, and the session reads
the commit, pushes and releases.

1. Raise every external dependency to its newest release, majors included, with the means the
   repository normally uses for that kind: packages and their lockfiles, toolchain pins, container
   and CI images, Terraform providers and modules, and anything else pinned to an outside version.
   Leave our own `@hackersandwizards/*` pins to "Pins only". Package managers do not report a newer
   tag of any other git dependency (`git+ssh://…#vX`): read the newest tag with
   `git ls-remote --tags <url>` and raise the pin to it. A pin written as a commit with the tag as a trailing comment keeps that form: take
   the tag's commit from `ls-remote` (its `^{}` line where annotated) and update the comment. A
   Terraform provider is raised with `terraform providers lock` naming every platform the lock held
   and the CI runner's: `init -upgrade` writes the `h1:` hash for the current platform alone, and a CI
   `init -lockfile=readonly` on Linux then fails. Clear every open security advisory, replacing a dependency no release fixes. In a bun repository `bun audit --audit-level=high` lists them; it needs the registry, and a failed call exits 1 like a finding, so read its output before calling a repository clean.
2. Fix what the updates break until the checks the repository's `CLAUDE.md` names are green. Roll
   back only an update you cannot make green.
3. Commit the paths the update changed as one commit and push it. Nothing changed means no commit.
   Skip and name a repository where another session has modified one of those paths.
4. After the commit in a repository whose package our other repositories pin, release it as its
   `CLAUDE.md` says where the run's approval covers a release and the commit changed more than
   devDependencies: a change of devDependencies alone ships nothing and is no release.
5. After the last repository, run "Pins only" once, so every release of the run reaches its
   consumers in one pass.

Keep one version per tool on the machine, the newest, an older one only for a named regression: a
tool several repositories of ours pin, Playwright included, is raised in all of them in one pass,
and each browser build in a shared cache that no installed version still pins and no
running process uses is then deleted.

Report per repository: the commit hash or "nothing to update", and each dependency or advisory left
behind, with the failing check or advisory ID. Before calling a major held, test its blocker in this
run: every dist-tag of the companion package that blocks it, and whether the service and its data
may change. The red check alone is no reason.

## All

1. In a checkout whose installed scaffolding ships `raise-all --external`, run
   `bun run raise-all --external`. In every checkout of ours with a `package.json`, side by side
   under the load limit, it merges `origin/<default branch>`, raises each outside package to its
   newest release (`bun update --latest`, or npm for a checkout with only `package-lock.json`),
   fixes the advisories a release fixes, runs one gate as deep as the change reaches, commits and
   pushes. Where the gate is red it holds each raised package that reds it at its
   installed version, commits the rest, and names each held package with its red line in the row;
   the next run tries it again. It resets a checkout red with every package held to `HEAD`; an
   `advisory` row committed its raise, but a high advisory is still open. Both print the end of their output under `<repo> output:`.
2. Release each package the table marks `release due`, as its `CLAUDE.md` says, where the run's
   approval covers a release.
3. Per red or advisory row, one thread for the implementer started through `delegation`, which runs steps 1
   to 4 above in that repository, that output as its starting point. A blocked row names its own reason
   and waits for the next run.
4. Run `bun --no-install outside-pins.ts` in this skill's folder. It prints one row per outside
   pin no package manager raises (`packageManager`, toolchain files, CI actions, images and inline
   tool versions, Dockerfile images, Terraform providers, Git dependencies of others) whose newest
   release is past it, in every checkout of ours, and an `unread` row per pin whose newest release
   it could not read. Where it prints a row, one thread for the implementer started through `delegation`
   takes the rows, raises each pin as step 1 above says, then runs steps 2 and 3 there in each
   listed checkout. No row, no thread.
5. Run "Pins only" once.

Report the table's rows, the `raise-all --external` wall time from its `done in` line, each
release, each red or advisory row's fix commit or what blocks it, the `outside-pins.ts` rows with
each raise's commit or what blocks it, then the "Pins only" report.

## Pins only

With the argument `pins`, raise our own package pins in every consumer checkout on this machine in
one pass:

1. In a checkout whose installed scaffolding ships `raise-all`, run
   `bun run raise-all`. It finds every checkout under the folder two levels above this one
   (`--root <dir>` names another) whose `origin` is ours and that pins one of our
   packages, and per consumer merges `origin/<default branch>`, installs, raises every pin to the
   newest tag, runs one gate as deep as the raise reaches, commits and pushes. It resets a red
   consumer to `HEAD` and prints the end of its output under `<repo> output:`.
   It ends on a table: green, red, blocked or current, and `release due` on a raised package other
   consumers pin.
2. Release each package the table marks `release due`, as its `CLAUDE.md` says, where the run's
   approval covers a release, then run `raise-all` again.
3. Per red consumer, one thread for the implementer started through `delegation`: give it that output, raise the
   pins again with `bun run raise-pins --commit`, fix what broke until its gate is green, commit
   and push. A run whose approval excludes fixes stops at the red row. A blocked consumer stays
   blocked: it names its own reason (another branch, an uncommitted `package.json` or `bun.lock`, a
   failed merge or push), and its next `raise-all` takes it up once that reason is gone.

Report the table's rows, the `raise-all` wall time from its `done in` line, each release, and each
red consumer's fix commit or what blocks it.
