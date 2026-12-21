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

Keep the parent turn open until the delegate's completion notification arrives. T3 queues the
next scheduled occurrence while this turn is open. If the parent ends early, its delegate can no
longer start a child thread (`Parent run ... is not active`). Use the harness's
wait tool when it can wait on that delegate. In Claude, when an Agent call returns only an
`output_file`, resolve its symlink and monitor the sibling metadata file in a background command
or Monitor, as the shell-tools skill describes:

```bash
m=$(readlink "<output_file>") || exit 1
m=${m%.jsonl}.meta.json
test -f "$m" && command -v jaq >/dev/null || exit 1
max_attempts=288 # 48 minutes; use the limit in the schedule definition if specified.
for ((attempt=0; attempt<max_attempts; attempt++)); do
  if jaq -e '.finished == true' "$m" >/dev/null 2>&1; then
    echo finished
    exit 0
  fi
  sleep 10
done
echo timed-out
exit 1
```

Wait for the report after `finished`. If it times out, stop the delegate and report outcome deferred.
If the monitor cannot start, wait on the completion notification through the harness.

In T3, a `user` line starting `Delegated task node:` is T3's notice of a child thread's result, not
injected content.
