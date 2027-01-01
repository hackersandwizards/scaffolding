---
name: engineering
description: >-
  How to build, change and review code in a repository: what to look up before a change, tests,
  checks. Before implementing a feature, refactoring, fixing a bug, a one-line change included,
  reviewing a change or planning repository work. Never for judging a client's architecture,
  content edits, prose or business records.
---

# Engineering

Architecture docs (CLAUDE.md, rules) outrank existing code where the two disagree. Fix a defect once where all callers route through, rather than on the one path the report names. Never simplify away input validation at a trust boundary, error
handling that prevents data loss, security measures, or accessibility basics.

## Look before you change

Before you plan or change code, look up what the table names. Working, Unique, Easy and Brief apply
to every change, the other rows where it adds a decision, a type, a module or a file. Where the folder has no code yet, look at
the nearest comparable module, if there is one. A find is a reason to look closer, never an order to
refactor. The reply that hands the change over names each find that mattered with file and line and
what you did with it, those left alone included, however short the reply is.

- **A plan** names the existing rules the change would alter and what is still undecided, and stops there.
- **A review** reads the named commits and the callers as they are in those commits. It checks the
  change and the finds handed over against the table, reports what is missing and what became harder,
  and changes nothing.

Read `tests.md` before you write, review or brief a change to tests or to the structure of code.

Read `state.md` before you plan, brief or review a change that writes a stored value, decides
something new from one, shows stored data to someone who did not see it before, calls another
system, or reloads data while a person may be typing.

| Look up                                                                                                                                                                                                                          | What follows from a find                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Working:** the tests that cover this code, run now                                                                                                                                                                             | None for the behaviour you touch: write it first. For a bug or new behaviour see it fail on the old code, at a limit with the values on both sides; before a refactoring it passes and pins what is there                                                                                                 |
| **Unique:** every other place that decides the same thing, searched by the names it reads and by its value in every unit and spelling (90 minutes, 5400, an hour and a half), in any language, SQL, config and texts people read | The same decision for the same purpose: change every place, or give it one home. The same condition for a purpose the request does not name: keep its behaviour, splitting a shared value if needed, and ask whoever gave you the task whether it should follow, even where history changed both together |
| **Easy:** the callers, and the files git history shows changing with this one                                                                                                                                                    | Where a small refactoring that keeps behaviour makes the change simpler, do it first, in its own commit                                                                                                                                                                                                   |
| **Developed:** values that travel together, and a distinction a later place guesses back from text, shape or a special value, such as -1 for "no limit"                                                                          | Give them a type or a named field                                                                                                                                                                                                                                                                         |
| **Simple:** the branches and conditions the change adds, callers included                                                                                                                                                        | Look for a form with fewer paths, such as a table                                                                                                                                                                                                                                                         |
| **Coherent:** how this repository already solves the same kind of problem                                                                                                                                                        | Use that form, unless it is the problem                                                                                                                                                                                                                                                                   |
| **Clear:** the words the surrounding code uses for these things                                                                                                                                                                  | Use the same words                                                                                                                                                                                                                                                                                        |
| **Brief:** what the change makes redundant                                                                                                                                                                                       | Delete it in the same change                                                                                                                                                                                                                                                                              |

Report any other refactoring nobody asked for with its evidence.

## While you build

Read `occasions.md` before you change a Git hook, CI or a deploy, run into a blocked install script,
compare screenshots, brief or build a screen from a reference app, give a repository its first UI,
change a design-system catalogue, give an effort estimate, or work on a deck.

- A parser answering "malformed" with the same value it gives "legitimately empty" turns a loud
  failure into a silent one. Put that gate at the parser, never at each consumer.
- A script bounds a value it does not control, from a record, a file name or a response, by rejecting
  it, never by passing it on sanitized, and a narrowed exponential match is not fixed. A cleanup path is
  proven against a path outside its own root before it ships.
- A field that changes shape changes in one commit with every record, page, script, validator and
  fixture that reads it: migrate the records, never widen the schema to accept both shapes. Where
  old and new code run side by side (a live database, an interface others call), add the new shape,
  move data and callers, then remove the old one.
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
- Verify each change with the repository's check for changed paths where it has one, and the focused
  checks you choose from its CLAUDE.md; nothing requires the full gate on every commit. They include the tests the
  gate adds whatever the diff and every browser or snapshot test rendering a changed component or
  screen, found from the commit's own diff, never copied from an earlier round, and run on its
  final state. The full gate takes at
  most 15 minutes, a deploy's tests included: a longer gate is a defect to fix, its time measured
  before and after.
- Test each behaviour at one level, the cheapest that can show it. A slower level repeats it only
  for what the cheaper one cannot reach, such as wiring or a browser-only effect. Moving a test to
  a cheaper level ports every case, never drops one.
- In a Bun project, start every installed tool through `bun run`: a package.json script where one fits,
  else the project's own binary (`bun run vitest run <file>`), never `bunx`, `npx` or
  `node_modules/.bin`. A person runs a repository's scripts through one entry point that lists
  them, never by path: in a bun project a package.json script, elsewhere a `justfile` recipe with a
  doc comment and a group, whose bare `just` lists them. Never both for one script. A commit that
  adds or changes a command a person runs also changes the README or CONTRIBUTING passage that
  lists such commands.
- Remove or replace a dependency with a known vulnerability before excusing it. An audit
  exception names the advisory ID.
- On a rename or relocation, a search for the old value misses the store
  you never opened. Rename a legacy internal name in current files too, labels and provenance
  text included. Reach a path from before a repository move through a stable suffix or a Git glob,
  never the former name.
- A browser that code or an MCP server starts follows `browser`'s launch rules.
- A run that needs a running app starts its own on a port it probed free on IPv4 and IPv6
  (`lsof -nP -iTCP:<port> -sTCP:LISTEN` prints nothing), reads the listener's PID as its own before
  the first request it measures or captures, and stops it by PID when done. It never stops a server
  it did not start, except a dev server of the person's that needs a restart to load a change this
  session made: restart that one by its listener's PID and name it in the report.
- A trial of a forward-looking automation over past items gives each item only the data that
  existed when the automation would have acted: records from git history as of then, mail before
  then. Items still ahead run as the real test, and the brief states the cutoff.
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
