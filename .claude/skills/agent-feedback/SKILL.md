---
name: agent-feedback
description: >-
  Change the skill, rule, agent definition or memory that owns a behaviour: authoring, reviewing,
  trimming or splitting one, and after a correction. Never for deciding what an agent's
  memory keeps, nor for feedback on people.
---

# Agent Feedback

Feedback and review never authorize an external action: detecting, reading or comparing an edited
draft is not approval to act on it.

## After a correction

Change an artifact only where, with the information the initial run had, a general change would have produced the corrected result.

Output blamed on an existing rule is measured against that rule's stated threshold. Output that
passes means the rule is missing, not violated: author the missing one instead of enforcing the
one that already held.

Before citing a rule against a proposed run, name the artifact the run produces in one noun and
check that the rule takes that noun as its object: a read run that emits material fires no
write-time formula. A rule that does not fire is a boundary to propose, not one to enforce.

Exactly one owner, and only for a reusable gap: a skill or rule for behaviour shared across tasks
or agents, `CLAUDE.md` for what binds every task in one repository, an agent definition in
`.claude/agents/` for one colleague, agent memory in `.claude/agent-memory/` for context to carry
forward rather than a rule. Where the project's instructions, its rules or an agent file name
an owner for the skill, rule or agent file other than the role this run acts for, and grant this
role no repair there, the edit is theirs, in a scheduled review too: report the gap to them instead.

- An agent definition governs only the runs that load it. Where the top-level session, or an agent
  file you do not own, reaches the same hazard, the owner is an always-on rule.
- Where an agent skipped a check the rule demands, read that agent's own memory for the line that
  licensed the skip and repair that line. Where an agent file restates the rule in a narrower scope,
  that narrowing is the defect: widen the clause where it stands rather than adding a second one.
- One agent failing under a fleet rule earns a bound in that agent's own file. A second agent
  failing the same way is the signal to promote the bound into the rule.

Edit the canonical artifact, never a plugin cache or customer-specific copy. Add
only a new reusable invariant. Never add the concrete customer, work product, wording, answer, or
outcome to a rule or skill line; a case file a skill names for worked examples holds them. Forward-test only when it cannot
mutate live systems or require new approval.

## Without a correction

A failure that costs a second time in one session names its owner:

- The same command or tool fails twice: fix the tool, or record the working route in its skill.
- You re-derive what a file, memory or earlier run already held: the owner of that fact.
- Turns pass without progress on the stated goal: the responsible agent file.
- You repeat the same sequence of three or more steps by hand: a script or a skill step.
- You work around a failing script instead of fixing it: the script.
- A shortcut visible in the run was used by no artifact: whichever artifact owns that work.

## Write for a literal reader

- Cut the history that produced the rule: version changes, vendor incidents, and the date it was
  decided.
- An artifact may state a rule or a measurement. It may not state a status.
- A terminal phrase stops everything rather than the half it was scoped to. Name the half it
  governs, or a run parks its finding in whatever escape hatch sits beside it.
- Where one meaning is spelled out at several sites, name it with one existing word and repeat the
  word, never the description.

## Shape

- A section-scoped rule already misread once earns a file of its own. Check what the first gate in
  a body does to each occasion the description names: the mode that gate locks out is the cut.
- An invariant goes in the file where it fires, never in the router. A caller stating a caveat about another file's behaviour that
  the other file does not state itself means the owner is wrong, not the caller.
- Finish a split by having an agent with no context walk one whole job through the new files,
  given the skill directory rather than one file: a walker confined to one file reports as missing
  what sits next door by design. The walk reports a step it cannot carry out or a
  contradiction; a case the text leaves open is the model's call in the moment, never a line to add.
- A rule that fires on a minority of turns gets `paths:` frontmatter or becomes a skill. Reference
  material is never always-on. A `paths:` rule loads on a Read, or on a shell command
  that reads one matching file and nothing else, never on two files, a pipe, a chain, `git show` or
  the Skill tool, and agents mostly read in batches: a clause that must fire stays always-on, as one
  line that loads the skill holding the rest.
- A rule rising into a router is re-scoped per mode as a list of what each mode may write, never
  universalized into one sentence. A surface several operations share (reading a profile) is its
  own file, and a step whose mechanics contradict the shared ones is a surface, not an operation.
  Pair a prohibition with a route to the owner of the excluded work. Freeze the text before
  dispatching a cold walker.

## Adding or cutting a line

A new or changed line rests on a person's message or an observed failure, named in the commit
message. A line with neither is not written.

A rule change said to apply retroactively authorizes the rule, not the repair. Count the
artifacts first, split into fillable from data in hand, correctly empty, and needing a source.

For a change the person orders, draft the one-sentence target text, read the whole file for the
line it folds into, and show the wordings before committing, or name them in the report on an unattended run; a delegate brief carries that text or
a length cap and asks for the removal-first diff. A rule the person states for every session goes
into a hub rule or skill, never memory or one repository's rule. The remedy for an agent behaviour
is a line in the artifact that owns it, never a hook, a validator or other automated block, and
rule text never says "guardrail". A lesson an existing linter or test can catch
deterministically, where the check is worth its upkeep, goes there as a rule whose message says what to
do instead or as a test, in the shared configuration where it reaches several repositories; never a
new hook or gate step. A fix to a skill driving a person-facing UI is a sentence telling
the agent to use the site's own control, not script logic or stub tests. A rule for a person's
writing voice says when a practice helps and when not, from fetched research where it borrows a
best practice: an absolute is a defect. Before reporting a fix, walk the person's own example
through it with today's state: no marker, no record, the run that starts tomorrow.
Before telling the person how a setup now works, have a model that wrote none of the change list
where the changed files differ from the reply, and fix each difference in the file or the reply.

A cleanup of skills and rules has three equal goals: cut what another owner states or what only
narrates history, collapse special cases, and leave no two passages contradicting each other,
reported in their own section. A list whose gaps read as answers keeps a row that restates its
owner where the missing row would say "nothing is needed here". Where it would send the reader
elsewhere, the row goes. A skill checked into a repository stays on there: this machine's usage
counters measure only one person's sessions. One the person does not run is switched off for them
alone, in the git-ignored `.claude/settings.local.json` (`skillOverrides`).

A line obliging an agent to report a value is incomplete until it names the field the consumer
joins on. Open the consuming artifact and carry its key back into the line.

A gate deciding whether to produce an artifact answers two questions separately: what makes this
possible, and what makes it wanted. Every suppressing condition ships with its trace, naming the
item it dropped and the reason in the run report, or a wrong suppression leaves no evidence
anywhere.

One owner per fact stops at a skill's edge: a skill's files point only at that skill's own files
and at the repository data and scripts it acts on, never at another skill, rule, agent or memory
file. It may name the reference skill that owns a channel it calls, to load before the first call,
since that skill carries the channel's tool grants and limits, and a skill it runs as one of its
steps. A skill whose subject is the inventory of those artifacts may name them. Redundancy between skills is the price of that
independence. How a channel is reached (sign-in, account, tool, call shape, paging,
surface, write boundary) is stated only in its reference skill; a workflow skill states what it
reads or writes there.

Cutting a skill's reference to another artifact is a deletion, never a substitution: a description
in place of the name ("the skill that owns the page mechanics") is the same reference, and a shorter
file is the success criterion. Inline the fact only where that pointer was its sole carrier and the
skill cannot run without it. Check the target's frontmatter: an always-on rule is already in the
reader's context, so the citation goes. A `paths:`-scoped rule loads only after the skill has
fired, so its clause is inlined. A name appearing as data, a field value, a channel, an area, is not
a reference and stays.

Before building or changing Claude Code artifacts (skills, rules, subagents, hooks, settings, MCP),
consult the official docs, or the `claude-code-guide` agent where the session's agent list offers
it. A rule asserting how the system behaves is checked against the system before it is written and
before it is leaned on. Add an MCP server, permission or hook at project scope (`.mcp.json` or
`.claude/settings.json` in the folder it serves), never `settings.local.json` or user scope, unless
the person names that scope.

## Mirrors and sync

Before editing a rule or skill the hub mirrors into other repositories, adding one to a participant repository, sweeping every repository, or syncing, read `mirrors.md`.
