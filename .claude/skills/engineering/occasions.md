# Occasions

## Git hooks and install

- A pre-commit hook holds only what is irreversible or takes under about a second, run over the staged
  changes: the secret scan, format and lint, and checks of that size such as the
  `check-staged` set or a repository's own `check:skills` when `.claude/` is staged. CI builds, runs the integration tests a deploy needs, deploys and applies Terraform after
  a plan.
- A repository pinning `@hackersandwizards/scaffolding` takes its hooks from scaffolding's skeleton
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

## Screens

- Screenshots compared across two builds use software drawing (`--disable-gpu`), a fresh profile
  with the cache off per build, the same waits with animations stopped and lazy images loaded, and
  each image's pixel size read back. Shoot each build twice: a difference between one build's own
  two shots is noise, never a finding.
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

## Effort estimates

- An effort estimate names its method and cross-checks it against a second one, such as the client's
  own velocity. Mark every figure that is your judgement rather than a measurement. Never cut
  agent-built scope by person-hours; report the serial gate, dependency order and what waits on a
  person instead. Give that work an order, never a calendar day of ours, and write "after X" only
  where X lies outside us or the work would break what is live without it.

## Decks

- Decks run only on our own slide engine, never Slidev or reveal.js. A partner's own course
  repositories, an exception a repository's own rules name, and a deck whose sidecar or README
  says it stays stay and are never proposed for porting: read the deck's sidecar before proposing
  a port.
