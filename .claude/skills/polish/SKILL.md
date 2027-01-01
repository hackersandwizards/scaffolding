---
name: polish
description: >-
  Full-repo quality pass (comment sweep, quality, performance and security review, /simplify, a
  second review, commit and push): on request, and at the end of a session that changed several
  repositories, once in each with `since <the parent of the session's first commit there>`.
---

# Polish

Polish finds defects by reading code, instruction artifacts and memory files as written.

After phase 6, bring each repository's root Markdown files (README, CONTRIBUTING) in line with
what the code now does.

An argument narrows what each phase covers, never which phases run. Report what the scope excluded.

The argument `recent` scopes the run to everything committed since the earlier of two days back
and the `Window start:` its instruction carries. Where it carries `Window start: none` or no such
line, take the two days and say so; the report names the start it reached.
`BASE=$(git log --until="<that start>" -1 --format=%H)`, then `$BASE..HEAD`. The argument
`since <commit>` sets `BASE` to that commit. Where `BASE` is `HEAD`, say in one line that nothing
was committed in the window and stop.

The argument also scopes where you hunt for defects, never which proven defects you may correct.
Once a fact is verified false, fix every live copy of it, the generator that produced them
included, in files the argument never named. The phase 1 exclusion set still binds.

Every finding goes to the implementer the `delegation` skill names as a brief line
carrying file, lines and change in full: that executor has none of the review skills.

## 1. Preflight

Once the repository is updated, run `git status` and record every file it reports as modified, staged, or untracked. That list is this run's exclusion set. A dirty tree does not stop the run.

Review and fix committed changes only. Never edit a file in the exclusion set other than an abandoned one: polish commits what it edits, and committing one would sweep in its author's uncommitted work. Report those files as deferred, for the next run once their author has committed.

A file in the exclusion set is abandoned when its last change is more than 24 hours old and no session holds it: before any delegate starts, `find ~/.claude/projects ~/.codex/sessions ~/.pi/agent/sessions -type f -mtime -1 -not -path "*${CLAUDE_CODE_SESSION_ID:-no-session}*" -exec grep -lE '"(file_path|path)": ?"[^"]*<path>"|File: [^ ]*<path>' {} +` prints nothing. A session naming the path elsewhere, as in the git status it starts with, does not hold it. Read each abandoned file's diff whole. Where it is coherent work whose focused checks pass, commit it alone with its paths named and push it; otherwise discard it, `git show HEAD:<path> > <path>` for a tracked file and deletion for an untracked one. The report lists each abandoned file with its verdict and the reason.

Run the repo's own checks once and record the result: this baseline separates a pre-existing failure from one the sweep caused. Where the push of the starting commit ran the whole gate in its pre-push hook, that run's result is the baseline, and this phase runs no second one.

## 2. Comment sweep

Subtract the exclusion set from the source files before batching: the batch reviewers never see phase 1.

Hand each directory batch to Sol 6.2 at medium as `delegation` hands work over, never to a
Claude subagent, told to read the Comments section of `references/failure-modes.md` and to report comment changes only, not make them. Spot-check one file per batch.

Tell each batch that zero changes is an acceptable result. Before deleting a comment on a magic number, grep the file for the other numbers doing a similar job: where a sibling uses a different value, the comment is the only statement that the divergence is deliberate, so keep it.

## 3. Quality, performance, security review

Run `/code-review high` and `/security-review` over the scope yourself, as the reviewer, first; their findings join this phase's fix list. Where the harness lacks one of these commands, `/simplify` or the prompt audit, do its job by hand over the same scope (a correctness review, a security review, a reuse and simplification pass, a read of each instruction artifact for conflicts and vague steps) and name the substitution in the report. A review skill's report ends its own step, never the run: go on with the phase. `/security-review` reads the pending changes of the session's own repository, whatever its
arguments name: where those are not the scope, review the scope's diff for security by hand and
say so. In a repository with a UI, measure performance on a server the run starts itself on a
free port (Lighthouse per public page type, response and render time per app route) and report
before and after numbers for each fix in the repository's one `YYYY-MM-DD-performance.md`, in the
folder its `CLAUDE.md` names for documents, written with today's date, deleting the previous one in the same commit. Measure the
before state right before the fix is edited in and the after state right behind it, so each pair
shares its load, and write the 1-minute load average beside each series.

Hand one reviewer per module or top-level directory to a model that wrote none of its code, as `delegation` hands work over and `blind-review` chooses, to review it for minimalism, design, coupling between modules, performance and security, with the path of `references/failure-modes.md` in its prompt to read in full. Reviewers report and do not edit. For routine diffs, choose the module reviewer by `blind-review`'s routine security rule; a diff touching a security boundary (auth, roles, tenant separation, erasure, crypto, webhooks, infrastructure, untrusted input) also gets a dedicated security audit per `blind-review`.
Give each reviewer the evidence for its module first: the files changed most, the files that change
together, from `git log`, and the functions that resemble each other. Where no test covers a place worth restructuring, the first
proposal is that test.

Review the instruction artifacts as their own module, yourself: `.claude/` rules, agents, and skills, plus `CLAUDE.md`. Measure what every session here starts with, the bytes of the rules without `paths:`, `CLAUDE.md`, the agent files, the memory indexes and the skill descriptions, and report it before and after this run's cuts. Look for a pointer to a path that no longer exists, a cap or boundary that contradicts an always-on rule, one rule stated twice inside a single skill or among the artifacts that are not skills, and any skill pointing outside its own directory at another skill, rule, agent or memory file by link or by name, other than a channel's reference skill it loads or a skill it runs as a step.
Load `agent-feedback` before fixing one: it says where the fix to a mirrored file goes and how the
sync carries it.

Call the prompt audit yourself, never through a reviewer's prompt: `Skill` with `skill: "claude-api"` and `args: "prompt-audit <path> <path> ..."`, naming the instruction artifacts in this run's scope. Without paths it audits the whole working directory. Its high and medium findings join this phase's fix list. A conflict it leaves as a flag goes into the final report as a decision for the user.

Review agent memory the same way, plus index lines without a file, files without an index line, and the pairs `bun ${CLAUDE_SKILL_DIR}/memory-twins.ts` lists as duplicate or conflict. Memory keeps working habits. An instruction, or a fact a case needs (a customer, a person, a process), goes to where a run on that case reads it, since a skill also runs in sessions that never see that memory. Curate every agent's memory yourself, fact by fact: delete what is stale, false or stated elsewhere, else edit an existing line of the owner, else add it to the record or a topic file the skill links, never to a `SKILL.md` body or an always-on rule. Before the original is deleted, one delegate lays it beside its new home and names what was lost or changed.

## 4. Gates

Run the /simplify skill on the accumulated diff yourself, as the reviewer. Its findings are this phase's fix list.

Then run phase 3 again over the accumulated diff rather than the tree.

Where the repository has a `mutation` script, run it over the source files in the scope
(`bun run mutation --mutate <files>`). A score of 0 means its test list leaves out those files' tests: add
them to the list and run it again. Leave out a file whose tests run under another runner than the
script's or start a subprocess, and name it. Give each mutant that survives in a line the scope changed a
test through the module's interface, or name it in the summary as equivalent.

One pass of each. Name any finding you dismissed, and why, in the final summary, and print the prune lists there.

## 5. Verify

Run the repo's own checks, the gate on its own line, and read `$?`. Where the push hook runs the whole gate, run here only the focused checks of the edited paths: the push in phase 6 is the one gate run. "A gate that ran but was never read" in `references/failure-modes.md` names this phase's traps.

A failing check blocks the commit, and a red push hook the push. Fix it if the sweep caused it; report it and stop if it predates the sweep. A failure traced to a file in the exclusion set is another session's half-finished edit: wait for the gate to clear, and report it and stop if it does not.

## 6. Commit and push

Re-run `git status` and drop any file that became dirty since phase 1 without an edit of yours, and commit each batch whose checks pass. Push, and check that `git status -sb` shows nothing unpushed.

Report each fix with the check that goes red without it, each finding left unfixed and why, the
decisions left for the user, and the gate result with the pushed commits.
