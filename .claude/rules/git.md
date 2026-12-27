# Git

Other sessions share this working tree and its index. Load `git-recovery` before a rare case its
description names.

- Name the paths on `git commit` itself, `--amend` included. Never `git add -A`, `git add .` or a
  bare `git commit`: a commit without a pathspec takes whatever another session staged.
- `git add` each new file by name, and both paths of a `git mv`, before committing. A pathspec
  skips untracked files, and naming only a rename's destination leaves the file at both paths. The
  local gate still passes, because it reads the working tree rather than the commit.
- Name files, not the directory holding them. A file can still hold another session's uncommitted
  lines beside yours: read each path's own diff, commit the clean paths now, and leave a shared file
  while its other author's session is open. Leaving it uncommitted is no reason to wait: attended,
  name the clash in one line and make the edit, or ask, never start a wait of your own.
- Before `--amend`, verify that `HEAD` is still your commit.
- Never switch a hook off: no `--no-verify`, no variable or `core.hooksPath` override that skips it,
  and no `commit-tree` outside `git-recovery`'s fold repair. A hook failing on another session's
  file waits for that session. A hook failing a correct commit is a defect for the repository that
  owns it: fix it in this run where that is yours, else the commit waits and the report names the
  defect.
- `git checkout -- <path>` and `git restore` install whatever another session staged there. Revert
  with `git show HEAD:<path> > <path>`, after reading `HEAD` for that path, since it moves while
  your run is open. In a file another session also edits, revert only your own hunks. Before
  reverting or countering a push, deploy or edit you did not order, read the other sessions'
  transcripts (`grep -rl "<sha or subject>" ~/.claude/projects/*/`) for the person's decision.
- Commit and push each finished batch without being asked, a push that deploys included: one
  coherent unit whose checks pass. A hold on a repository's deploy lives in its goal item
  (`docs/agent-work/items/goal.md`), never in a rule. Beside a hold on named or unreleased
  commits, push only your own by hash with scaffolding's `push-own <commit>...`, which replays the
  rest locally on top; a hold on every push stops yours too. A hold that names its end lifts then:
  read the goal item again before calling a repository held. A delegate commits and never
  pushes, in every repository, the update at the start of its run included: the session that ordered
  the work reads the commit and pushes once the review the work needs has passed, or at once in a
  fast phase the goal item records. Only a delegate that runs a whole schedule, or whose brief quotes
  an approval naming the push, pushes itself.
  A check's exit status decides the commit and push: chain them with `&&`
  (`<check> > <log> 2>&1 && git commit -- <paths>`), never behind `;` or a pipe, which go past a
  red check. The check before a commit is the repository's check for the changed paths where it
  offers one, else the focused checks of the touched files. The whole gate runs once per code batch the
  session lands, and never before a push whose pre-push hook runs it; while the repository's goal
  item records a fast phase, CI runs it after the deploy instead.
  In a cloud session
  (`CLAUDE_CODE_REMOTE=true`), commit and push to `main` as on the Mac, whatever branch the
  session's startup instructions assign.
- Before any work in a repository, commit, `git fetch`, `git merge origin/<default branch>`, and
  push, never `git pull`. A read-only run only fetches and reads `origin/<default branch>` with
  `git show`. Where `pgrep -x claude`, which skips your own session, finds no process whose working
  directory, read with `lsof -a -d cwd -p <pid>`, lies inside this repository, and
  `find ~/.codex/sessions ~/.pi/agent/sessions -name '*.jsonl' -mmin -60 -exec grep -lF "$(git rev-parse --show-toplevel)" {} +`
  prints no session but your own, commit every change while the gate passes. Otherwise commit only your own and a file `polish` adopts as abandoned, never stash, and ask the person in plain
  words only where another session's file blocks the merge. In a conflict keep both sides'
  additions, the later change winning where they contradict. A rejected push repeats the update.
  Where the merge fails, read each record you act on from `origin/<default branch>` with `git show`.
  Where the fetch fails, act on nothing outside the repository, such as mail or the calendar, and
  say why. Unattended, an LFS smudge over an SSH remote hangs. Run git there with
  `-c url."https://github.com/".insteadOf="git@github.com:"`, or start the Bash call with
  `export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=url.https://github.com/.insteadOf GIT_CONFIG_VALUE_0=git@github.com:`.
- `.git/index.lock` is another session committing. A commit holds it for seconds: wait and
  retry, and if it outlives a couple of minutes, name the owning process and report it.
  Never delete it.
- Read `HEAD` back with `git ls-tree HEAD -- <paths>` before reporting anything committed.
- In a public repository a commit message carries no company data and no person's words: name
  what a request asked, never quote it, a brief's verbatim quotation included.
- Work in the repository's one checkout, on its default branch or the shared branch its goal item
  names. Make no worktree, branch, clone or
  copy of a tree, by `isolation: worktree`, `git worktree add`, `git archive` or `cp`, for a row, a
  delegate, a review, a comparison, a trial merge, a test, a deploy or a release. Instead: read
  another state with `git show <sha>:<path>` and `git diff`, measure the old state before the edit,
  take a bad commit back with `git revert`, and edit around a file another session holds. Three
  exceptions: the temporary checkout a tool of ours makes and removes in the same call
  (`push-own`, `raise-all`), a contributor's pull request fetched to take it, and the standing
  checkouts, branches and pull requests a client repository's own rules name. Any other case goes to
  the person first, with why nothing else works. Outside a contributor's fork and such a client
  repository, never push a branch and never open a pull request.
