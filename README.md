# scaffolding

How hackers&wizards sets up a code repository, as a package each repository pins by Git tag: the
skeleton every repository starts from, the commands its gate runs, the configs it shares and the
shell of its catalog.
The tokens and elements a catalog draws come from [brand](https://github.com/hackersandwizards/brand),
the item files and their hub from [admin](https://github.com/hackersandwizards/admin).

| You want                                          | Go to                                                |
| ------------------------------------------------- | ---------------------------------------------------- |
| To add the gate to a repository                   | [Install](#install), then [Use](#use)                |
| To start a new repository                         | [Use](#use)                                          |
| To know why a gate step is red, or keep a finding | [The gate](docs/gate.md)                             |
| To know why a commit was refused for a term       | [The confidential-terms check](docs/confidential.md) |
| To build a catalog                                | [The catalog](docs/catalog.md)                       |
| To set up Oxlint, ESLint, Prettier or TypeScript  | [Configs](docs/configs.md)                           |
| To know what the git hooks and CI run             | [Hooks and CI](docs/hooks.md)                        |
| To change this package                            | [Work on the package](#work-on-the-package)          |
| To know whether you may use it                    | [Maintainer and license](#maintainer-and-license)    |

## Install

```sh
bun add -d git+https://github.com/hackersandwizards/scaffolding.git#vX.Y.Z
```

`X.Y.Z` is the newest [tag](https://github.com/hackersandwizards/scaffolding/tags). Requirements:
bun 1.3 or newer, betterleaks 2 or newer (`brew install betterleaks`), `pdftotext` and `pdftoppm` from poppler,
and on macOS `swiftc` for the OCR helper, built once per checkout into `node_modules/.cache/scaffolding/`.
A commit in a repository without `scaffolding.private` also needs a `gh` login in the `trainers` team:
the [confidential-terms check](docs/confidential.md) fetches its list with it. The commit and push
hooks run the package's commands from `node_modules`, so each checkout needs `bun install` first; a
new worktree gets it from `post-checkout`. Without it the hook stops and says so.

## Use

In any checkout that installs the package, `scaffold` writes a new repository, this version pinned:

```sh
bun run scaffold ../my-repo
cd ../my-repo
bun install
bun run check
```

It writes the configs that import the package. In an existing repository,
`bun run check-structure --fix` writes the skeleton's hooks and owned files and adds the shared `.oxlintrc.json` if it is missing.
For `eslint.config.js`, copy
[`template/eslint.config.js.tmpl`](template/eslint.config.js.tmpl) with `{{eslint}}` as `eslint`, or
`eslint/astro` where the repository has Astro files. The exports most repositories import, all of them in [Configs](docs/configs.md):

- `./prettier`, `./oxlint`, `./eslint`, `./eslint/astro`, `./stylelint`: the shared format and lint configs.
- `./tsconfig/bun.json`, `./tsconfig/astro.json`: the base for `"extends"`.
- `./vitest`, `./stryker`: the shared test and mutation configs.
- `./property` provides the Vitest property testing API. [Test setup](docs/configs.md#property)
- `./catalog`: the catalog preset for an Astro config ([The catalog](docs/catalog.md)).
- `./rejection`: the error a promise rejects with, as text, in a test.
- `./defined`: narrows a nullable value in a test, or throws naming what is missing.
- `./serve`, `./chrome`: a gate server on a free port, and Chrome for Testing.

## Commands

Each runs through `bun run`, and [Commands](docs/commands.md) has the detail of each.

- `scaffold <dir>`: creates a repository from the skeleton with this version pinned.
- `scaffolding check [--changed [<from>..<to>...]]` runs the whole gate. With `--changed`, it selects
  fast steps from the changed paths and scopes [related tests](docs/gate.md#related-tests).
  The pre-push hook supplies the pushed ranges or runs the full gate for a [deployment branch](docs/gate.md#deployment-branches).
- `scaffolding shell`: checks tracked shell scripts with ShellCheck.
- `scaffolding python`, `scaffolding terraform`, `scaffolding dockerfile` and `scaffolding workflows` run their gate steps on demand.
- `scaffolding evidence [<path>...]` shows copied blocks, similar functions, files that change together and commit counts before a change. Named paths also show locations connected through other matches.
- `scaffolding duplicates` and `scaffolding unused` check for copied production code and unused files, exports and dependencies.
- `scaffolding layers [--write]` prints the import map and layer restrictions. `--write` saves them to `docs/architecture/layers.md` for the `layers` gate step.
- `scaffolding markdown [--fix]`: checks tracked Markdown and optionally applies markdownlint fixes.
- `scaffolding test [<vitest args>...]` runs the fast Vitest suite when you declare a browser suite.
- `scaffolding fix` applies ESLint fixes, formats the checkout with Prettier and applies Markdown fixes, Ruff fixes and formatting, and Terraform formatting.
- `scaffolding-explore [--seed <seed>]` runs the property tests on demand.
- `check-structure [--fix]`: the repository against the skeleton; `--fix` writes it.
- `check-staged`: the pre-commit checks on the staged files.
- `check-pins`: each pin of ours at least at the version an installed package of ours pins it.
- `check-confidential`: confidential terms, Company OS screenshots and purged commits.
- `check-lock <command>`: runs the command once no other locked command runs in the checkout.
- `chrome-mcp`: the chrome-devtools MCP server on Chrome for Testing, for `.mcp.json`.
- `raise-pins [--external] [--commit] [--reset] [--trailer <line>]...`: raises every Git pin on a `hackersandwizards` repository to its newest tag, or with `--external` every outside package and its advisories, then runs the gate a push would need. `--trailer` applies only with `--commit`; `--reset` puts a red raise back on `HEAD`.
- `push-own <commit>...`: pushes only the named commits to `origin`'s default branch, retaining other local commits. Its push hook runs in a detached worktree on the outgoing commit.
- `raise-all [--external] [--root <dir>] [--jobs <n>]`: after a release, raises and pushes only its own commits from consumer checkouts side by side, with `--external` the outside packages of every checkout. It ends on a table of green, red, blocked, current and advisory.
- `with-server [--timeout <seconds>] [--limit <seconds>] [--stderr] "<server command>" -- <check> [args...]` runs a check against a server it starts on a free port. `--limit` sets the check’s wall limit on an idle machine (120 seconds by default). The limit increases with machine load.
- `check-links` checks the internal links and redirects of a running site by pathname using the first URL seen for each path, including its query string.

## The gate

`bun run check` runs the shared steps side by side, then the repository's own. Each step, Output
and load, Environment and the exceptions a repository keeps are in [docs/gate.md](docs/gate.md).

## Documentation

- [Commands](docs/commands.md): every command and gate step, and what `scaffold` writes.
- [The gate](docs/gate.md): its steps, load, environment, exceptions and licences.
- [Configs](docs/configs.md): every export and how to use it.
- [The catalog](docs/catalog.md): the preset, its options and what the shell draws.
- [The confidential-terms check](docs/confidential.md): the list, what it reads, the names h&w never shows.
- [Hooks and CI](docs/hooks.md): the SessionStart fast-forward, install hooks, pre-push and Pages.

## Work on the package

- `bun install`
- `bun run check`: the gate on the package itself.
- `bun run test` runs the Vitest suite on Bun.
- `bun run mutation` runs Stryker on demand with a 15-minute wall limit.
- `bun run scaffolding-explore` runs the property files on demand with a fresh seed, coverage disabled and a
  two-minute wall limit.

A release bumps `version` and pushes the tag `v<version>`; [CLAUDE.md](CLAUDE.md) has the rules.

## Maintainer and license

Maintained by hackers&wizards.

[PolyForm Strict 1.0.0](LICENSE): free for noncommercial and personal use, no redistribution or
derived works. The name hackers&wizards and its logos are not licensed.
