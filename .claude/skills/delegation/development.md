# Development

## Code work

Code work (an implementation, a bug fix, a refactor, tests, a script, a dependency update, a polish
fix) goes to its row's implementer, from the root of the repository it belongs to, every fix round to
the same thread or conversation: in T3 Code each fix round with `t3_thread_send` to that child thread; on the command line `pi --print --session-id <id>` with one id per
implementer, or `codex exec resume <session_id>`. The session keeps the conversation with the person, records,
rules, skills and research that needs our channels or records.

A brief for an authorization or data-boundary test states the guarantee the test pins, as regression coverage of
the code we build. A brief that asks to show, reproduce or expose a suspected disclosure gets a Codex refusal and no
test. A defensive review of data erasure, concurrent writes or authorization that Codex stops as a cybersecurity
risk, neutral wording included, moves to `claudeDefense` (`claude-opus-5-6` at `high`, else `claudeAgent`), in a fresh
session the report names; its brief names the stopped run's scratch files and last claims as evidence to verify.

A brief for a code row, where the case applies:

- It changes an artifact to match another surface, or carries a reviewer's findings: first read the
  person's decisions on it, in `git log --format=%B -- <file>`, the decision items and the rulings
  the engagement's records name. A point already decided is a report line, never a task.
- It orders a review: it names each commit, reviewed against its parent, or for a branch the head and
  its true base, `git merge-base <head> <target>`, read in that turn, and never makes a clean merge a property to check.
- It orders a lookup whose answer picks a code path: the lookup returns the exact value the code
  compares, never a prefix or a category of yours, and each "none" comes with a control of the same
  shape, under the same session settings, that must hit.
- The commit carries the trailer of the model that wrote the code, when you commit a builder's
  files too. That author decides which family may review it.
- It adds or changes code: it asks for what the implementer looked up before the change (covering
  tests, other places that decide the same thing, callers, precedent), each find with file and line
  and what was done with it. The reviewer gets that list and the changed expectations,
  checks both against the commits and names what they miss.
- It opens a review-and-fix loop: it carries a one-page contract with each guarantee and its
  purpose, the named limits and what stays untouched. A finding that leaves every purpose intact
  goes in the report and opens no round. A guarantee of completeness ("every table") is met only by
  a check that enumerates. A static check of rendered output bypassed twice is replaced by a pixel comparison or the
  computed result in a real browser.

## Roles and models

- Planner, for a job of two or more epics and the root cause of a row its implementer did not
  fix: Opus 5.6 high (`xhigh` only for the hardest escalations); else Astra 6.3 high.
- Implementer, per row, by what the row leaves open. Code goes to Sol by default, which spares the
  Claude quota that planning, leading and review need:
  - Sol 6.2 at medium (high for edge cases and hostile input) for every row with a stated result,
    in an existing repository too: an exact spec, a failing test, tests cut or moved, a move between
    modules, types, a component swapped, wording, a screen change with its look described, a query
    with equal answers, a current API. The row names the files, the rule, what stays and the check,
    since Sol stops early on an open task.
  - Opus 5.6 at medium for a row with an open design, a row where typed input, a right, a payment, a
    signature or a write to an outside system can go wrong and the cause is not clear, and a row
    whose check Sol did not reach (run directly when the session itself is Opus 5.6 medium, else delegated on Claude).
  - Astra 6.3 at high for greenfield scaffolding and one large move over many files, with the list of
    files it may touch; never for other edits inside an existing repository.
  - Helium at high (at xhigh for bug sweeps and edge-case hunting) as 2 to 5 parallel native
    subagents inside Antigravity (Neon) sessions for fast codebase exploration and light edits on
    Google quota; no Google model in an unattended or scheduled run.
  - A change of a few lines the session already has in front of it, it makes itself.
  - Fallback where the row's model is unavailable: the other implementer in the allowed set, then
    Opus 5.6 medium.
- Persistent mode (Codex provider, Astra 6.3, `reasoningEffort` `persistent`): for a row that needs
  many measured rounds, such as a large migration or "make it faster", a client's repository
  included, and then also on existing code. Its brief names the
  measure and the stop (target or time limit) and forbids push, deploy, messages and writes to live
  systems, which nothing technical stops. It cannot wait on a person.
- Reviewer: never the row's implementer and never the same model family, except for that stopped review
  and a dedicated security audit (`claudeDefense`, in a fresh session the report names).
- Child for the browser steps a skill hands off: Sol 6.2 at medium on Codex; else this session.
- A job on a Claude model of many related tool calls (a refactoring, a performance pass) runs in
  Code Mode, which only an interactive `claude` session in a terminal has: the session proposes one
  to the person, who starts it there; T3, the Agent tool and `claude -p` run without it.

- The session that takes a development job runs it to its end, on whatever model it runs; no other
  session coordinates it. On the planner's or the implementer's model it does that role itself;
  otherwise it hands the role over and writes no code.
- The planner runs the research before it cuts rows, lists the existing rules the change would alter,
  and says so where the change does not fit the system.
- An epic is a part of the job that ships on its own. The planner, or the session where none runs,
  writes the checklist as a JSON file in the scratch folder, one row per task: `id`, `task`,
  `check` (a command or an observable result), `implementer`, `depends_on`, `status` (`open`, `pass`, `fail`).
  After that only `status` changes, and only the session changes it.
- The implementer works its row to the end: its check and the focused checks its files need, then
  a commit, never a whole gate unless the row's check is one: it runs once per landed batch. A
  row whose check is a number (gate time, test runtime, mutation score, Lighthouse, a run's token
  cost) is worked as a loop: change one thing, measure again, keep the change only where the number improves; its report
  gives the number before and after.
- The session waits for the implementer in one blocking call and reads the commits and the checks'
  exit status without rerunning them. The reviewer reads the row's diff and its check's result.
  A blocking finding (a defect, a failed check, a broken rule) names the damage and how a person or
  another system reaches it, or the rule or check it breaks and where. It goes back to the same
  implementer thread once; other findings go into the report. A small finding, a few lines that
  need no design choice, the session or its subagent fixes itself. Whoever repairs a faulty
  behaviour first shows it with the smallest check that fails, repairs it, sees the same check pass
  and checks the nearest related case, such as another event on the same stored value. A fault no
  check shows is reported as not reproduced, with what was tried, never as refuted: the second
  review decides it. A row with no blocking finding left is `pass`. A row that fails its second
  review goes to the person to decide, with no third round; where they are not there to answer, its
  commits are reverted with `git revert` and it is `fail`, as is every row that depends on it.
- The job ends when every row is `pass` or `fail` and the last commit is done as `SKILL.md`'s
  landing line says, or at a blocker only the person can lift. The report gives each row's status, every finding left open and
  every fallback taken. A finding the review raised in two rows goes to `agent-feedback`
  before the report.
- On an error from a model, a quota message included, take the next fallback.

Measured December 2026, index points from Artificial Analysis (Intelligence Index v5.1):

| Model      | Strong at                                                                                               | Weak at                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Opus 5.6   | planning (high/xhigh), complex repo coding, schedules, rules, memory, reviews (58.9 med, 61.2 high)     | shares Anthropic quota pool across interactive, coding and schedule runs                  |
| Sonnet 5.6 | outbound texts (AA-PersonalityBench at max effort, natural sounding: 1542 Elo, Opus 5.6 1325, Neon 933) | 49.1 at medium: below Opus 5.6 medium in automation (74% vs 82%) and knowledge work       |
| Neon       | web research (86% non-hallucination), tool chains (87.3% AutoBench)                                     | filler-heavy prose; heavier per turn on short loops; shares Gemini quota pool with Helium |
| Helium     | fast parallel exploration and light edits under Neon on Google quota (49.8 high, 54.8 xhigh)            | weaker coding accuracy than Opus 5.6 or Sol 6.2 high; flatter human prose                 |
| Sol 6.2    | exact specs, edge cases, unattended sweeps, Codex browser automation (47.9 med, 51.1 high, ~$0.47-0.65) | stops short on long open loops, needs explicit specs; weak on records and repo Q&A        |
| Astra 6.3  | greenfield builds, code migrations, PR/security reviews, planner fallback (57.6 high, 61.5 max)         | scope creep and unauthorized edits in existing repos, weak self-review                    |

The Codex pin is whatever `.codex/config.toml` sets, a repository's own before
`~/.codex/config.toml`. Read the value there.

- Sol accepts `low`, `medium`, `high`, `xhigh`, `max`, `ultra`. It has no `none`.
- `codex exec --model` overrides the config per invocation. Heavier one-off work goes there, not
  into the repository's pin.
- `codex exec --sandbox workspace-write` reaches a local port only with
  `-c sandbox_workspace_write.network_access=true`. `codex exec resume` takes no `--sandbox`, so a
  fix round of such a run is a fresh launch.
- The workspace-write auto-review is `--approve-for-me`. `codex exec` with an open pipe on stdin
  waits for EOF before starting, so pass `< /dev/null` where stdin might be open.
- `startup_timeout_sec` defaults to 10s: raise it in `.codex/config.toml` for a slow-starting
  server.
- A skill's `agents/openai.yaml` is ungated: bump its `short_description` by hand in the commit that
  adds a mode.
