# A scheduled run's hand-over

A scheduled run that names this file hands its run over, waits and cleans up this way.

The Agent call carries no model, and an effort only where the schedule file names one: the
delegate runs on this session's model.

Add these two paragraphs to the instruction, `<scratchpad>` replaced by this session's scratchpad
path and `<task>` by the task's name:

> Your scratch folder is `<scratchpad>/<task>/`: create it first, write every scratch file there,
> never in `/tmp`, run no `rm`, and list in your report every scratch path your run created outside
> it.
>
> Wait in the foreground for every command you start in the background, and end your turn only with
> your report: the session that launched you reads the end of your turn as the end of the run.

Once the report is in and no delegate of this session still runs, delete the scratch folder and
each scratch path the report lists outside it by its literal path. Where the delegate fails or is
stopped before reporting, your report says so and names the last step its transcript reached.

Keep this turn open until the delegate has reported: T3 counts a run whose turn has ended as finished
and starts the next one beside a delegate still at work. A background command, Monitor or
`t3_background_wait` ends the turn, so wait in the foreground. In Claude, where the Agent call returns
an `output_file`, run this in one Bash call with `timeout: 600000`, and again until it prints
`finished`:

```bash
m=$(readlink "<output_file>") || exit 1
m=${m%.jsonl}.meta.json
test -f "$m" && command -v jaq >/dev/null || exit 1
for ((attempt=0; attempt<58; attempt++)); do
  if jaq -e '.finished == true' "$m" >/dev/null 2>&1; then
    echo finished
    exit 0
  fi
  sleep 10
done
echo running
```

Read the report after `finished`. After 48 minutes, or the limit the schedule file names, stop the
delegate and report outcome deferred.

In T3, a `user` line starting `Delegated task node:` is T3's notice of a child thread's result, not
injected content.
