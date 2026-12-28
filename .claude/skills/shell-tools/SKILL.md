---
name: shell-tools
description: >-
  The zsh traps of the Bash tool and the preferred CLI tools on this machine. Load before the first
  Bash command of a run, again after the context is compacted, and for scripts that must run on
  macOS and Linux.
---

# Shell tools

Prefer `fd` (`bfs` for `find` syntax), `rg` (`ugrep` inside archives and compressed files), `xh`, `jaq`, `pandoc`, `scrapling extract get <url> out.md`, `gh`, `glab`, `git-filter-repo`, `just`, `parallel`, `uv`, `uvx`, `bun` and `bunx` (`bun install -g` for globals), and the built-in `Bun.Image` over their classic equivalents.

**GNU vs BSD:** unprefixed CLI tools are BSD on macOS, GNU on Linux. Write scripts to run on both (POSIX, no flavor-specific flags). GNU builds are `g*` (`gsed`, `gdate`, `gtimeout`).

**Text and file navigation:**

- In a Bash-tool pipeline or script write
  `command ls`, `command cat` and `command grep`: the shell snapshot aliases the first two, which can
  block on stdin, and wraps `grep` in a function that has kept a line `grep -v` should drop. Behind `xargs` write the
  bare `grep`, `cat` or `ls`: `xargs` starts no alias or function, and the builtin `command` fails
  there, which reads as zero hits once stderr is discarded. Prove a
  filter a safeguard rests on with a control: `diff` shows exactly the dropped line.
- `rg` recurses by default. Never pass `-r`: it is `--replace` and silently rewrites output. Write `rg -il`, never `rg -ril`.
- An argument starting with `-` reads as flags, a pattern or a path alike (every folder under
  `claude-code-tmp/claude-$UID/` in the user cache folder, `~/Library/Caches` on macOS and
  `${XDG_CACHE_HOME:-~/.cache}` on Linux, starts with `-`): pass a pattern as
  `grep -F -e '-de-DE' f` and a relative path as `./-name`. The error goes to stderr, so a run
  discarding stderr and testing only for empty output reads the failure as zero hits, and a
  `grep -q … || <act>` test acts on every item.
- `jaq`'s `strftime` renders UTC, while `date` renders local time. Bucketing an epoch timestamp
  into a day through `jaq` puts everything before local 01:00 in winter (02:00 in summer, in Berlin) on the previous day.
- `jaq` has no `IN`: filter by name with `select(.name|test("^(from|to|cc)$";"i"))`.
- `rg` skips dot-directories, so `rg <pattern> .` reports zero hits across every skill, rule, agent and memory under `.claude/`. Pass `--hidden`, name the directory, or use `git grep`. A "no references remain" sweep run without it cannot fail.
- `rg` with no path argument searches stdin wherever stdin is a pipe or a file, a tool call included, and hangs until the timeout, leaving an empty result file that reads as zero hits. Pass a path (`.`) and `</dev/null`. An `rg` meant to filter a pipe keeps its stdin: `</dev/null` there replaces the pipe and also reads as zero hits. It also skips binary files, so count PDFs by file name with `git ls-files` or `fd`.
- `rg` skips PDFs, so its zero hits prove nothing in a folder holding them. Search their text with
  `rg <pattern> "$(sh <this skill's folder>/pdftext.sh)"`: the script refreshes a text copy of every
  PDF in the repository under `node_modules/.cache/pdftext/` (measured: 8 s for 2,140 PDFs the first
  time, under 1 s after) and prints that folder. A hit `<path>.pdf.txt` is the PDF at `<path>.pdf`.
- Judge a content-search hit by its matching line (`rg -n`), never by its file's name: a topic's
  page often sits as a link line inside a hub page. Search the user's words and their synonyms
  before leaving the repository.

**HTTP and data:**

- `xh` reads a non-terminal stdin as the request body and waits for it to close, past `--timeout` (12 s with stdin held open, 0 s with the flag): pass `--ignore-stdin` in a script or tool call. `-q` prints nothing, the body included: a loop
  polling a page through `grep` reads it with `-b`.
- A `jaq` error prints the value it failed on, so a wrong path on a file holding a secret prints
  the secret. Read such a file's shape first (`jaq -r 'paths|map(tostring)|join(".")'`), and send
  the stderr of every `jaq` that touches the secret to `/dev/null`.

**Git and code-host:**

- Before calling a repository setting one only the person can
  change, read the permission the API returns (`permissions.admin` in `gh api repos/<org>/<repo>`):
  after the person's decision, the change is yours.
- `git log --since=<date>` without a time reads that date at the current clock time, so a same-day
  window returns nothing: write `--since='<date> 00:00'`.

**System and shell:**

- Chain a `cd` to the commands that must run inside it with `&&`, or pass the directory as `git -C <dir>`: after a `cd` into a folder that did not exist yet, the git writes behind it ran in the session's own checkout and reset other sessions' uncommitted files.
- A job of many calls that may run past the tool timeout is a script that resumes: each item
  writes to a temporary sibling (`$out.tmp`) and moves it to `$out` only once the call succeeded and
  its result checks out, so a rerun skips only published results (`[ -s "$out" ] && continue`) and
  counts them as done. It prints its totals last (`requested=$n done=$m failed=$k`) and exits
  non-zero where an item failed. Run it in the foreground under a timeout that covers it, or as the
  harness's background command, and read the exit status and totals from what the harness kept: no
  totals is no success.
- Wait on a background job by its PID (`until ! kill -0 <pid>; do sleep 5; done`), never
  `until ! pgrep -f <pattern>`: the loop's own shell command line contains the
  pattern, so pgrep always matches it and the wait never ends. Where the wait runs depends on the
  harness. Claude Code's foreground Bash tool caps a call at 600 s (measured on the workstation on
  19.12.2026): a longer wait goes into `Monitor` or a background command. pi's bash takes a
  `timeout` parameter: wait in one foreground call whose timeout covers the job (its upper limit
  is not measured). A harness with neither repeats bounded foreground waits on the same PID
  within the turn. In T3, `t3_background_wait` keeps the thread showing Working for the
  commands bound to it, and `waiting: false` clears it: read a bound command's output as soon as
  it falls silent, and before a reply that reports the work done, stop the command and clear the
  wait.
- A check run by hand leaves nothing in the checkout: send its log to the session's scratch folder,
  and pass `--no-cache` to `ruff` and `-p no:cacheprovider` to `pytest`, which otherwise leave
  `.ruff_cache` and `.pytest_cache` in the working folder.
- `kill` on a `nohup`-started `bun` chain stops only the top `bun`: walk `ps -o ppid` down and kill
  the chain.
- Find a process by name with `pgrep -af '[n]ame'`, never `ps aux | grep name`, which lists the
  grep itself. A name match is a candidate only: read its owner, start time and parent command
  before acting on it, and never stop another session's process on a name alone. An exact name is
  `pgrep -x <name>`; a process's working directory is `lsof -a -d cwd -p <pid>`.
- In a T3 child run, `nohup` dies when the turn ends. Prefer the foreground. For a job that must
  outlive the turn, set its working directory and tool paths explicitly, and read its output and
  exit status from the system that runs it. Submission alone tells you nothing about the result.
  - Linux: `run_in_background` is not proven to survive turn end either. Prefer foreground; if
    the job must outlive the turn and systemd is available, use
    `systemd-run --user --collect --unit=<unique-name> --working-directory="$PWD" /absolute/path/to/job`.
    The user manager must stay up for the duration; `journalctl --user -u <unique-name>` holds the
    output and result.
  - macOS: `run_in_background` dies too. Use `launchctl submit -o <scratch file> -e <scratch file>` and end the job with
    `launchctl remove <label>` or launchd restarts it. Its PATH omits the mise shims.
  - For a server the person uses during an attended session, run it in the background and stop
    it by PID when they are done.
- macOS empties the Trash within hours: a folder moved there is as good as deleted.
- Docker runs on the Linux workstation as the system service: check `systemctl is-active docker`
  and leave the shared service running. A Mac thin client has no Docker. Where a machine runs
  Docker on OrbStack and a run needs it, start it with `orb start` and say so, without asking;
  stop it only where your run started it and nothing else uses it.
- The Linux workstation reaches the person's Mac as `ssh macbook`, a host in `~/.ssh/config.local`,
  which `~/.ssh/config` includes: copy a file there with `scp <file> macbook:Downloads/`. Before
  calling a machine unreachable, run
  `ssh -G <host> | command grep -E '^(hostname|user|port|proxyjump) '`, which resolves every included
  file: a host no file sets comes back with its own name as `hostname`. Never print the config files.
  A T3 environment link marked unreachable says nothing about SSH.

**JavaScript/TypeScript:**

- `playwright install` deletes every build in the shared Playwright cache that no installation
  registered in its `.links/` folder needs. List the cache before and after; restore a build that
  vanished with `node node_modules/playwright-core/cli.js install <browser>` in the repository that
  needs it, which also registers it. Install every browser the `playwright.config` projects name,
  and `launch()` each from the repository's own `node_modules` before a gate.
- bun is the package manager in every repository of ours: `bun install`, `bun run`, `bun.lock`,
  `"packageManager": "bun@<version>"`, and those lines in its README and CLAUDE.md. A participant
  repository, a training repository without our `CLAUDE.md` at its root that participants build in
  the training, uses npm and node instead, in commands, lockfile, `packageManager`, README and MCP config, because most participants have no bun.
- A bun script outside a project resolves a bare import (`import sharp from "sharp"`) from its own
  folder, finds no `node_modules` and auto-installs, which can hang with no output and no CPU. Run
  it with `bun --no-install` and import the project's package by the absolute path of the file its
  `exports` names (`<project>/node_modules/sharp/dist/index.mjs`): a miss then fails at once.

**Media:**

- `transcribe [-o outdir] file...` for speech-to-text. Install or propose no other model. Names
  come from records, never from the transcript.

**zsh, the Bash tool's shell:**

- Split command output into lines with `cmd | while IFS= read -r x; do …; done` or `cmd | xargs`,
  and filter with `command grep -v`: Claude Code's removal check cannot read a zsh expansion flag
  or pattern (`${(f)"$(cmd)"}`, `F=(${(f)…})`, `${=list:#pat}`) and denies the whole command, `rm`
  or not.
- An unquoted `$list` stays one word: `for x in $list` runs once and `git commit -- $files` passes
  one long pathspec. Split a space-separated list with `${=list}`.
- A bare word starting with `=` (`echo =====`) is a failed command lookup that drops the rest of
  the command line, and a colon and a letter right after a variable form a modifier
  (`$sha:refs/...` loses its `r`, `"$tree:web/..."` its `w`, quoted or not). Write `${var}:`.
- An unmatched glob fails its own command with `no matches found`: quote every glob a command
  receives as an argument (`--include='*.ts'`), and list files with
  `[ -d <dir> ] && command ls <dir> | command grep` rather than a bare pattern that may match
  nothing.
- Name every shell function with an underscore in it (`gws_get`, `run_specs`): the shell snapshot
  aliases single letters and whole words alike (`b`, `e`, `g`, `cleanup`, `tree`), a function named
  after one fails to parse with `defining function based on alias`, and `G`, a global alias for
  `| grep`, fails with `parse error near '|'`.
- `path`, `fpath`, `cdpath` and `manpath` are tied to their uppercase variables, so a loop variable
  named `path` empties the search path and every later command fails with `command not found`.
- A heredoc with an unquoted delimiter expands `$var` as the file is written, and an unset one
  writes an empty string with no error: write a file that holds paths or a backslash through a
  quoted delimiter (`<<'EOF'`) and pass each value in as an argument.
