---
name: schedules
description: >-
  Create, change, rename or review a scheduled run (its file under ~/.claude/schedules/ and the
  T3 task that triggers it) or its standing approval, deciding first whether it should be a
  schedule at all.
---

# Schedules

A schedule is one file, `~/.claude/schedules/<name>.md`, and the T3 task that starts it. The task's
prompt carries only the line `Scheduled run <name>: read ~/.claude/schedules/<name>.md and carry it
out.` Commit and push schedule file changes in the `~/.claude` repository.

1. Decide whether it needs a schedule. Only work that must notice an absence earns one.
   Deterministic work becomes a gate, and event-driven work becomes an agent the event calls. A run
   a person triggers at your request is your run, so say what it will do in the world when you ask
   for the trigger. Check: you can name the absence the schedule notices.
2. Name the schedule file for its job, with the cadence as the last segment (`mail-sweep-hourly`).
   Use `Area | h&w | Topic` for the T3 title, with the colleague's area and an action starting with a
   verb (`Backoffice | h&w | Sweep the mailbox`). Set it in place through `schedule_task` with the
   task ID. The lookup resolves that ID from the exact prompt prefix
   `Scheduled run <name>:`. Changing the title preserves run history. To rename the schedule file,
   update the prompt on the same task and update the file's commands to use the new name.
   Check: the file name ends in the cadence and exactly one T3 task starts with its prompt prefix.
3. Put the procedure in a skill the task loads, counts included, so every run of a task is
   identical: a count that seems to differ by weekday becomes one number in the skill. The file's
   frontmatter holds `name`, `description` and `cron`, the five-field cadence in local time and
   the one owner of it. The file carries only what is true because it runs on a schedule: the cadence, the working directory, the
   colleague it delegates to and the check on that colleague's report, the standing approval and
   its limit, what an empty run reports, and any deduplication the work itself requires. A file that hands its run to
   a colleague says `Read ~/.claude/skills/schedules/hand-over.md and hand over as it says.` A file has one
   cron expression, so a cadence with two firing patterns is two schedules. A day-of-month and a
   weekday in one expression are OR'd: `22-28 * 4` fires all seven days and every Thursday, and no
   five-field expression says "last Thursday". Read each trigger's next run to confirm an
   expression, and never try extended syntax such as `4L` on a live task: one the scheduler cannot
   parse leaves the task unarmed. Where a trigger cannot express the cron, and the cron has a slot in every 35 days, the file opens with
   `bun ~/.claude/scripts/schedule/due.ts <name>`, ends the run where it prints `not due`, ends it as blocked with the diagnostic where it exits non-zero, and
   branches on the `hour=` and `day=` it prints, never on the wall clock. Keep those in-run checks
   for manual runs and reporting. When changing a cron, forced hour or work check, verify that
   `scripts/schedule/gate.ts` agrees with the schedule file. Check: the file holds no step the
   skill could hold.
4. Write the standing approval as a closed list of the outward acts and their limits, never the
   record writes, which the skill names. An act that goes out without a person's release names its
   `blind-review`. Check: every outward act the skill performs is on the list or the skill drafts
   it instead.
5. A run reading a time window starts at the earlier of its default and the window start the file
   hands it: the file runs `bun ~/.claude/scripts/schedule/last-run.ts <name>`, which reads the
   most recent finished run's start from T3. Put `Window start: <output>` into the instruction. A file
   that starts with `due.ts` takes the value from that line's `window=`.
   The skill reads that line and names no schedule of its own. Where the script exits non-zero,
   the run takes its default and says so. The run reports how far back it reached. A file whose
   work belongs to its own day or slot says in one line that it does not catch up. Catch a missed
   run up with "Run now" in T3, or by working the file in the session or a subagent of it, never in
   a separate `claude` process. "Run now" never tests a new or moved task: it bypasses the gate,
   and the next slot runs the same work again. T3 records runs started through the task. Check: the skill the file
   runs, or else the file, names the window rule or the no-catch-up line.
6. Every run ends its report with its outcome, done, deferred or blocked, and the reason for
   anything but done. Check: the task text demands that line.
7. Harness, model, effort, permission mode and tool grants live on the trigger, never in the file.
   The trigger runs Claude Opus at medium effort, the two bench maintenance tasks Sol at medium
   through pi, and the colleague the file hands the run to runs on
   the trigger's model, at the effort the file's hand-over names where it names one.
   - **T3 task.** Create it through `schedule_task` from a thread started on the trigger's model
     and effort (`t3 thread start . - --provider <harness> --model <model> --option effort=<level>`,
     for Codex `reasoningEffort=<level>`, for pi `thinking=<level>`): the task takes both from that thread. The form in
     Settings > Scheduled tasks has no effort field, and a model changed there loses its effort.
     Change an existing task's model and effort in its row's `model_selection_json` in
     `~/.t3/userdata/statev2.sqlite`, then save the task once through `schedule_task` with
     `enabled: true`: until that save the scheduler starts runs on the old model.
     `schedule_task` creates every task on a new worktree. In the form set "Use the project
     checkout", which keeps model and effort, and the destination "One thread, fresh session each
     run". The agent reaches the form in T3's server browser: pair it with `t3 auth pairing create
     --scope orchestration:read --scope orchestration:operate --scope settings:write --ttl 5m
     --base-url <server origin> --json`, open its `pairUrl`, then `/settings/scheduled-tasks`, and
     revoke the session with `t3 auth session revoke <id>` afterwards. Deleting a task's thread
     deletes the task. Triggers: "At a time"
     (HH:MM and weekdays) for a daily or weekly cron; "Every interval" in minutes, counted from the
     end of the last dispatch with no fixed minute, for an hourly window; "At a time" every day for
     a day of the month; "Once"; "On webhook". A fixed-time run more than 10 minutes late is
     dropped, not caught up, and the task shows the miss; an occurrence is skipped while an earlier
     one still waits in the thread.
     Set the T3 task's `gateScript` field to
     `bun ~/.claude/scripts/schedule/gate.ts <name>` and append `--not-before YYYY-MM-DD` if needed.
     T3 runs it from the project checkout before scheduled runs. Exit 0 starts the agent, exit 1
     skips silently, and exit 2 signals invalid usage. The gate uses the file's cron and run history,
     plus work checks and forced hours for schedules that have them. Setup and work-check errors
     allow the agent to start. Manual "Run now" bypasses the gate.
     Check: the file names no harness, model, mode or grant, and every trigger's next run matches
     its cron.
