---
name: blind-review
description: >-
  Decide how much review a result a person will see deserves, from none to a large blind panel, and
  run it blind (personas, criteria, scoring, noise, stop rules, screenshots, the reviewer commands).
  Use before handing over or shipping anything a person will read or see, a design variant or a
  value set for a shared brand element included.
---

# Blind review

Every result a person will see gets the review it deserves, and you judge how much, none included.
Ask: who is hurt and how much if this is wrong, and how hard is it to take back?

## How much

Examples, not triggers:

- **None:** a thank-you or receipt mail, an internal note.
- **Small:** one persona from the real recipient or audience, one model that did not author, one run.
- **Medium:** 2 to 3 personas, two model families, the current state scored against the new one.
- **Large:** 4 to 6 personas, two or three model families, two runs, noise measured, an independent
  counter-draft from another family than the author's scored alongside.

Cadence: a review per batch. Time pressure shortens a review (fewer rounds, parallel reviewers) and
never drops it; a version handed over before its review says so in the same message.

A visible asset changed to conform to a rule gets a review like any new version: the rendered
result scored against the version it replaces. Check: the report gives both scores and the noise.

End your report with your choice in one line: "Review: small, because first contact" or "Review:
none, because receipt".

## From an open topic to a result

- A larger topic still open (several serious answers, or a costly choice), an idea the person raises
  as a possibility included, runs in this order without their asking: research, analysis of every
  finding, assessment against what we already do, recommendations, a review of those as
  "How much" sizes it, then the real integration of what held, built in full where it makes
  sense, scored in a blind review and improved from its findings. The person discusses the built
  result, shown with the findings, the options and why this one was built. A small matter, a clear
  order and a scheduled run skip this order.
- A request for a review, an analysis or a concept runs the same order up to the reviewed
  recommendation and gets findings, options and that recommendation. The change itself waits for the
  person's pick, unless the request or the skill it runs says to fix.

## Whenever a review runs

A review of code takes only "Reviewer commands" from this file: its reviewer gets the commit range,
the expected behaviour and the check results, and its rounds end as the development job sets them.

1. Before the first draft, or before the first round where a draft exists, fix the medium, the
   audience and the real display size. Check: every reviewer prompt names all three.
2. Take the personas from the real target audience. Fix the criteria before scoring; for visual
   work "breathing room, not cramped", "visual calm" and "ours: made for this company, could not be
   any other's" are criteria of their own. Check: the criteria list is written before any score
   exists.
3. Brief blind: each reviewer gets only its persona (the role, with the traits and questions that
   role brings), the situation in which it meets the artifact (why the artifact exists and how it
   reaches the reader, such as a mail answering a request), the artifacts and the same criteria.
   Nothing of how the result came about: no conversation, decision, ruling or discussion, no score,
   rationale, hypothesis, preference, rule text under test, or hint of which version is current, new or whose.
   Use neutral labels, in file paths and names too, and a shuffled order per reviewer. An artifact carrying such content itself (a decision log,
   a review record, the reasons for a ruling) goes to the reviewer as a copy without it. Score the unchanged current state
   alongside, where one exists. Quote one reviewer prompt verbatim in the report. Check: no prompt names an author or
   a version's age.
   A reviewer of a text (a document, brief, plan or offer) opens with a paraphrase in its own words
   of what the text proposes and of the current state as the text describes it, before any finding.
   The author compares it with the intent: a wrong paraphrase is a must-fix. Check: the report
   quotes each paraphrase.
4. Show each visual at its real display size in its real context and at full size. A candidate on a
   third-party surface (a chat app, a phone, a booth wall) goes on a mock first checked against a
   real screenshot of that surface. Downscale a screenshot judged only on layout, content or
   presence to 1000 px on its long side (`bun -e 'await new Bun.Image(process.argv[1]).resize(1000, 1000, { fit: "inside", withoutEnlargement: true }).write(process.argv[2])' in.png out.png`); give one judged on
   legibility, typography or logo detail at full size or as a full-resolution crop of that detail.
   An image costs `⌈width / 28⌉ × ⌈height / 28⌉` tokens, up to 4,784 at a 2,576 px long edge.
   Check: every image is at its real display size in context, at 1000 px or at full resolution,
   and before any reviewer starts, no candidate's image of a view that candidate changes is
   pixel-identical at full resolution to the current state's or another candidate's: on a match,
   stop and fix the build or the shot.
   Score a design that depends on a platform's settings (a device background, a lock screen) in
   the platform's default state, each default taken from the vendor's documentation. Check: the
   report names the default state and its source.
   Where the artifact is one step on a reader's path, show the step before it and the one after (the
   link and the page it opens, the post and the profile behind it), and ask each reviewer which
   question the artifact leaves open. Check: the brief names the steps shown.
   A change to how a control is operated is judged on measured task runs (clicks, keystrokes,
   pointer travel per typical task) beside the screenshots, never on a count alone: where a variant
   adds a control that commits an answer or an action, the reviewer sees the screen at the moment
   of that click and says what they have read by then. Check: the brief carries those numbers and
   that screen.
   Build every candidate to the system's current rules for that ground and surface (the asset cut,
   the type allowed on it), except the one rule the comparison tests. Check: before scoring, each
   candidate is checked against those rules and the report names any it breaks.
5. For a shared brand element (logo, colour, lockup, frame), score one choice across every surface
   (assets, documents, slides, sites, apps) before the first surface, and once more after the last
   batch that changed a surface, beside the per-surface scores. Name the combinations you skipped.
   Check: the report lists the surfaces and the skipped combinations.
   A shared line (a claim, a headline) rolled out to a surface makes that surface's copy around it a
   candidate of its own: rewritten so the whole text fits the place, the brand's mission and vision
   and the rest of the appearance, and scored in that context against the current copy. The line
   pasted in unchanged is one candidate, never the default. Check: each surface reports both scores.
6. A person's preferred variant is a hypothesis the next round tests blind, never a score.
7. Between rounds, ask every reviewer what keeps each criterion below the maximum, group the reasons
   by element and fix one or two causes. Fix only what a real reader or user would notice.
   Sort each finding before fixing. Contest it only with evidence the reviewer could read in what
   it was given, named by file and line. Where that evidence lies outside, such as a ruling or a
   call, name the record holding it, which settles the finding; with none on record, it goes to the
   person among the bundled questions. A nit may stay unfixed. Never contest a gap in comprehension: the real reader
   misses the same context. Add context only where the real reader needs it, never for the
   reviewer alone. The author's wish to contest is no evidence, and the author changes no severity.
   Check: every contest names its evidence.
8. Noise is the score spread between two runs of the same reviewer. A lead inside the noise is a
   tie, and a tie goes to the variant with fewer exceptions. A surface keeps an exception to the
   shared standard only where its lead stands outside the noise in both runs and with both models
   (a lead of 0.75 at noise 0.58 on a 10-point scale counted); that exception goes to the person
   as the recommended option. A second-best variant that needs no exception may beat a best one
   that does. A value a brief or a consumer's override sets for one surface or scale of a shared
   element is such an exception, scored as in step 5 before it is built. Check: the report gives the
   noise next to the lead, or says it was not measured, and a per-surface value has its
   cross-surface score.
9. A round is clean when no reviewer raises a must-fix that is not settled. A finding is settled
   once contested with named evidence or accepted by the person, and raised again without new
   evidence it stays settled. A fixed finding is not settled: raised again at the same place, the
   fix failed. A reviewer that failed or returned nothing did not review: rerun it once, then
   report it as not run, never as zero findings, and its round is not clean. Long prose at any
   size, and a large review, end after two consecutive clean rounds; any other review ends on its
   first clean round, with no confirming review. Long prose counts as must-fix only the classes
   named before round one (contradiction, counts, a statement against its fetched source, language
   parity, a broken sentence); the rest is a list for the author. Stop instead at the fifth round, on a plateau, or on churn, a new finding at the
   place of an applied fix that reverting the fix would resolve, and report the open findings
   rather than start another round.

## Reviewer commands

Run each reviewer read-only, the prompt naming each artifact by absolute path. A persona reviewer
starts without any repository's instructions, which record rulings: through the command below,
pi with `--no-context-files`, Codex with `-C <scratch folder>`, since the harness's delegation tool
hands every child the session's `CLAUDE.md` and rules. Check: every persona reviewer
command carries one of the two flags. Start a reviewer of code or of a change against a repository's rules, whose
criteria those instructions are, fresh through the harness's own delegation tool where it reaches the reviewer's model
(`delegate_task` in T3 Code, the Agent tool in Claude Code, `spawn_agent` in Codex), told to change
no file, never a fork, which carries the conversation; the commands below only where none does,
Codex only where pi lacks the model. Codex takes images with `-i <file>`, placed
after the prompt: `-i` is variadic, and a prompt after it is read as an image and Codex answers "No
prompt provided via stdin". Pass each prompt in single quotes: backticks and `$` inside double
quotes run as shell. Write each reviewer to its own file, named with the run's prefix. Check: every
reviewer output file is non-empty.

```bash
pi --print --tools read,grep,find,ls --model <provider>/<model>:<effort> '<prompt>' < /dev/null > <scratch>/<run>-<reviewer>.md
codex exec -c model_reasoning_effort="high" --skip-git-repo-check --ephemeral -s read-only -o <scratch>/<run>-<reviewer>.md '<prompt>' < /dev/null
```

The reviewer is never the model that authored the work and never the same model family: code Sol or
Astra wrote goes, for a small review, to the Claude session that ordered it, which reads the diff
itself, else to a fresh Opus 5.6 at high, never to the other of the two (in interactive Neon
sessions Helium at xhigh may run alongside for fast edge-case and bug hunting, never for security or repo-rule compliance); code Neon or Helium wrote
(same Google family), and code a Claude model wrote, goes to Sol 6.2 at high for a small review
and to Astra 6.3 at high (or Opus 5.6 at high for Google-written code) for a medium or large review;
a change against this repository's rules goes to Opus 5.6 (or Astra 6.3 at high where
Claude authored the change); a text or a long document Claude wrote goes to Neon. Neon reviews nothing else, and neither Neon nor Helium reviews security. Unattended coding
runs never use Neon or Helium as reviewers. For non-security reviews, where every other family is
unavailable (not refusing), a fresh session of the author's reviews and the report says so. For
security, `claudeDefense` means that T3 provider instance with `claude-opus-5-6` at `high` (`xhigh`
for a full branch; `claudeAgent` where `claudeDefense` is not listed): routine security reviews of
non-Claude code go to `claudeDefense` and of Claude code to Astra 6.3 at high; dedicated security
audits and defensive reviews of erasure, concurrent writes or authorization that Codex stops go to
`claudeDefense` whoever wrote the code, in a fresh session the report names.
