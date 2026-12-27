---
name: engineering
description: >-
  How to build and change software in our own repositories, before implementing a feature,
  refactoring, fixing a bug, reviewing a change or planning non-trivial repository work. Never for
  judging a client's architecture, content edits, prose or business records.
---

# Engineering

Architecture docs (CLAUDE.md, rules) outrank existing code where the two disagree. Fix a bug test-first: a failing test that reproduces it, then the fix. Before editing the function a bug report names, read every caller, and fix the defect once where they all route through rather than on the one path the report names. Never simplify away input validation at a trust boundary, error
handling that prevents data loss, security measures, or accessibility basics.

- Cleanup, review and quality passes scan the whole working tree, not only the files this
  conversation touched.
- A parser answering "malformed" with the same value it gives "legitimately empty" turns a loud
  failure into a silent one. Put that gate at the parser, never at each consumer.
- A script bounds a value it does not control, from a record, a file name or a response, by rejecting
  it, never by passing it on sanitized, and a narrowed exponential match is not fixed. A cleanup path is
  proven against a path outside its own root before it ships.
- Before changing existing code, read its callers, its tests and the files git history shows changing
  with it. Where a small refactoring that keeps behaviour makes the change simpler, do it first, in
  its own commit.
- When you add, change or review a business rule, search by the names it reads for every other place
  that decides the same rule (code in any language, SQL, config). List them with file and line, and
  name copies that already differ. For a simplification, name what became harder elsewhere.
- In a review, flag values that travel together through several signatures or branches, and a
  distinction one place knows that a later one has to guess back from text, shape or a special value.
- A field that changes shape changes in one commit with every record, page, script, validator and
  fixture that reads it: migrate the records, never widen the schema to accept both shapes.
- Repairing a record that read as absent does not re-run the jobs that skipped it, and those jobs
  left no trace of the skip. Find the window between the corruption and the repair, then check the
  repaired records against their untouched siblings.
- Before stating where a tool writes or reads its output, read its code path, never the file or
  folder names: a tool can write into a worktree it removes at the end, leaving nothing to copy.
- Write no comment except for a fact neither the code nor a doc file states, such as an ordering constraint, an external quirk or the bug a guard exists for. Keep directive comments. A comment cites a commit, never a dated report, which a later report replaces.
- A failure message you write, in a check, a lint rule or an assertion, tells its reader the next
  move. For a fault with one remedy, give the finding and the command. For a forbidden construct,
  say what is forbidden and where the code belongs, and name the shortcut that is no fix where one
  tempts, such as a disable comment or an allow entry. A limit on a measure (length, complexity,
  duplication) ships with a guide to the responsibilities to look for. Check: a reader holding only
  the message and the file can name the fix.
- State an architecture rule once, as prose in `CLAUDE.md`, and name beside it the check that fails
  on a breach, or say that review is its only catch. Check: every rule names a check file that
  exists, or says review.
- Verify each change with the checks that fit it, from the commands the repository's CLAUDE.md
  lists. You choose which; nothing requires the full gate on every commit. They include the tests the
  gate adds whatever the diff and every browser or snapshot test rendering a changed component or
  screen, found from the commit's own diff, never copied from an earlier round, and run on its
  final state. The full gate takes at
  most 15 minutes, a deploy's tests included: a longer gate is a defect to fix, its time measured
  before and after.
- Test each behaviour at one level, the cheapest that can show it. A slower level repeats it only
  for what the cheaper one cannot reach, such as wiring or a browser-only effect. Moving a test to
  a cheaper level ports every case, never drops one.
- A pre-commit hook holds only what is irreversible or takes under about a second, run over the staged
  changes: the secret scan, format and lint, and checks of that size such as the
  `check-staged` set or a repository's own `check:skills` when `.claude/` is staged. CI builds, runs the integration tests a deploy needs, deploys and applies Terraform after
  a plan.
- Start every tool the project installs through `bun run`: a package.json script where one fits,
  else the project's own binary (`bun run vitest run <file>`), never `bunx`, `npx` or
  `node_modules/.bin`. A person runs a repository's scripts through one entry point that lists
  them, never by path: in a bun project a package.json script, elsewhere a `justfile` recipe with a
  doc comment and a group, whose bare `just` lists them. Never both for one script. A commit that
  adds or changes a command a person runs also changes the README or CONTRIBUTING passage that
  lists such commands.
  A repository pinning `@hackersandwizards/scaffolding` takes its hooks from scaffolding's skeleton
  (`check-structure --fix`). Elsewhere a hook is one line in `.githooks/` calling a script:
  `check:staged` runs `check-staged.ts` from this folder, `lfs:pre-push` runs `git lfs pre-push`
  where LFS is used. When `.claude/` is staged, the standalone hook names a differing
  `package.json` script and refuses the commit if the index and working tree disagree.
  If the scripts match and define `check:skills`, it runs `bun run check:skills` with the staged
  paths as scope. `scaffolding check` serialises `bun run check` itself. npm is stopped by
  `"engines": {"npm": "please-use-bun"}` in `package.json` with `engine-strict=true` in `.npmrc`; no
  install script guards the package manager, and a package other repositories install carries no
  `preinstall`, since a consumer's install-script check rejects it. Read `bun install`'s `Blocked N
  postinstall` with `bun pm untrusted`: a `prepare` of one of our own packages that acts only inside
  that package's own checkout needs no trust and no report line; name any other blocked script with
  its package in the report.
- Remove or replace a dependency with a known vulnerability before excusing it. An audit
  exception names the advisory ID.
- On a rename or relocation, a search for the old value misses the store
  you never opened. Rename a legacy internal name in current files too, labels and provenance
  text included. Reach a path from before a repository move through a stable suffix or a Git glob,
  never the former name.
- A browser that code or an MCP server starts follows `browser`'s launch rules.
- Screenshots compared across two builds use software drawing (`--disable-gpu`), a fresh profile
  with the cache off per build, the same waits with animations stopped and lazy images loaded, and
  each image's pixel size read back. Shoot each build twice: a difference between one build's own
  two shots is noise, never a finding.
- A run that needs a running app starts its own on a port it probed free on IPv4 and IPv6
  (`lsof -nP -iTCP:<port> -sTCP:LISTEN` prints nothing), reads the listener's PID as its own before
  the first request it measures or captures, and stops it by PID when done. It never stops a server
  it did not start, except a dev server of the person's that needs a restart to load a change this
  session made: restart that one by its listener's PID and name it in the report.
- A trial of a forward-looking automation over past items gives each item only the data that
  existed when the automation would have acted: records from git history as of then, mail before
  then. Items still ahead run as the real test, and the brief states the cutoff.
- A build brief for a screen with a reference app (one a proof of concept forks, or a proof of
  concept the build ports) names the reference screen and makes its walkthrough step, passing on
  the build with the same content, order, click path and loading states, the row's check: port,
  never redesign. It forbids hand-built substitutes for library components and lists the reference
  app's UI audits as gates from the first wave.
- Every repository with a UI links its design-system catalogue in the UI, guarded by a coverage
  test and named in its `CLAUDE.md`. A catalogue shows what its repository adds to or changes
  from the packages it builds on and one tile per brand element it draws, which no brand check
  enforces; never other parts of those packages, nor its own content such as decks. An element two
  repositories build moves into the package they share.
- Decks run only on our own slide engine, never Slidev or reveal.js. A partner's own course
  repositories, an exception a repository's own rules name, and a deck whose sidecar or README
  says it stays stay and are never proposed for porting: read the deck's sidecar before proposing
  a port.
- Module-scope function names are unique per repository, except a framework-dictated name or a
  test-local helper.
- Removing a collection, a skill or an agent also deletes the tests that named it. Port every
  deleted case whose subject still exists: no gate goes red when coverage disappears.
- A test or script that starts git in a fixture or another repository gives it an environment
  without any `GIT_*` key: a hook exports `GIT_DIR` and `GIT_INDEX_FILE`, and a fixture's `git init`
  or commit then writes into the real repository, while the gate run outside a hook stays green. A
  hook reading its own repository's index keeps Git's environment.
- Every file in a code repository of ours is English, its README included. A website's content
  pages keep the language they are published in.
- In a public repository, code, tests and comments name no client: a fix found on a real record
  calls it a real record, never whose it is.
