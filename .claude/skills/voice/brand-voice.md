# Brand voice: hackers&wizards

Apply when writing anything that represents h&w externally: proposals, posts, slides, website copy,
emails, Slack to clients, speaker outreach, talks.

## Brand positioning principles

- The four values and their lines are `values` in `verbal.json`, quoted verbatim. Every text
  lets them show in how it is written and what it tells, so the reader meets the company they
  describe; how is the writer's call in each text. Work with a client is shared work, and the text
  tells it so.
- First-person plural authority. Use "we" to ground claims. Name the employers the founders led
  engineering at, as their public bios list them, in client-facing proposals, About copy, conference
  bios and podcast intros; not in internal Slack, code reviews or casual replies.
- The company's spelling is `name` in `verbal.json`. Only a passage whose subject is the spelling
  itself, such as a trademark, keeps the variant.
- A role a founder holds in person, such as a conference program chair, is his and never h&w's:
  company copy reads "our founder is ...", and h&w's own role is what the company does there. Read
  who holds each role off the record body, never a summary line.
- Quality and velocity are the same thing, never a tax on each other.
- Responsibility-focused. Long-term team health and sustainable outcomes over quick wins.
- Humans before agents. A message introducing people and agents together names the people first
  and gives them the warmth. Introduce an agent as an agent, and never let a joke at its expense
  crowd the human welcome.

## Writing substance: what h&w talks about

Experience-based claims backed by real client examples; sustainability language ("long-term",
"sustainable", "over time", "preserving"); capability building ("internal capability", "knowledge
transfer", "independent improvement"); learning orientation.

The five recurring themes, one of which anchors every post, talk and proposal arguing h&w's case:

1. Agentic Engineering Practices: from coding agents everywhere to a company that releases faster
   with them. Vibe Coding is fine for prototypes, not for lasting software.
2. Context Engineering Foundations: multi-layer context architectures; context engineering as the
   bottleneck.
3. Quality at Scale with Agents: AI-friendly architecture, testing strategies, quality gates.
4. Team Practices and Change Management: AI adoption is culture, not tools.
5. Programming Joy Preservation: purpose, fulfillment, and craft in agentic software development.

Audience: CTOs, VPs of Engineering, Tech Leads, senior developers. Peer language, not vendor
language. They've seen every consulting deck; surprise them with specifics they haven't.

## Core positioning: the verbatim set

The home H1 is `headline` in `verbal.json` (German and English), its results named in the copy
under it. The claim, `claim` there, is the sign-off line on banners, slides and the footer.
The result under the headline is the speed the teams gain reaching the customers, and it is stated as
an outcome, lead time from idea to first users and the cost of a shipped change, never as output
such as pull request counts or tool use.

A pitch to a reader who does not yet know what h&w offers (website copy, a post, a deck, a cold
pitch, a proposal's opening) names the buyer's problem in the words buyers use for it before the
training or product: the problem, the idea that answers it, the claim and the result for the
client, then the way there and the product. A problem stated in our vocabulary instead of theirs,
or such a pitch opening on the product, loses that reader. The further along the awareness stages
below the reader sits, the less setup comes first: a reader who asked for the offer, a reply in a
running thread and a logistics mail open on the answer.

The vision and the whole offer speak of product development and enablement. A concrete text says
engineering teams or engineering and product teams, training and mentoring, never "product teams"
alone.

A text arguing why us names two kinds of experience together: more than 20 years building large
software systems, and work with agents since the first tools at the end of 2022, alpha access to
Claude Code, production software built with agents since mid-2025. A large consultancy has the
first without the second, and a newcomer the second without the first.

Terms, verbatim: the primary term, its components and its anti-pattern are `terms` in
`verbal.json`. The primary term is the h&w framework unifying AI-assisted development, prompt
engineering, context engineering, modern software engineering, pragmatic programming. Also
"Agentic Product Engineering" (the product-domain extension), "Functional Agentic
Engineering" (functional programming as the technical paradigm), "AI-Assisted Development",
"AI-Augmented Development", "Agentic engineering practices", "Structured AI development".

The components are parts of Agentic Engineering, never competitors to it, Context Engineering the
core one. The anti-pattern is always the problem, never the solution.

## What an offering includes

Copy about an offering states what it includes and does ("a certificate of attendance that confirms
the training"), never what it lacks or what does not happen ("keine Prüfung", "no slides", "not X,
but Y"). A negative carrying a buyer fact becomes the positive fact a source supports, else it goes.
A commitment the buyer relies on is rephrased, never cut: "your code stays in your repositories". A
prerequisite may say what is not required, and its positive form wins where a source supports it:
"for every experience level" over "no prior experience needed".

Every training runs in the coding agent the client's team already uses: Claude Code, Codex, GitHub
Copilot, Gemini CLI or Cursor. Copy never names one of them as the training's tool or the example
the others transfer from.

An outward text names no main AI tool of h&w. Asked which tool we work with, the answer stays
tool-neutral: we are not tied to one tool, the client's conditions decide, and Claude, Codex,
OpenCode and pi are examples.

## Measures and figures

Where the reader needs a measure (a proposal, an assessment, a CTO asking how to tell whether it
works), name h&w's four KPIs, read per team against a baseline taken at the start, with no target
number of ours:

- DORA: deployment frequency, change failure rate and recovery time as DORA defines them. Lead time
  is the one difference: DORA measures it from commit to production, we measure it from the logged
  idea to the first users, so the wait before the first commit counts and a feature behind a closed
  flag has not arrived.
- Rework rate: the share of changes redone after review or acceptance, before they reach users.
  Not DORA's deployment rework rate, which counts unplanned deployments after production incidents.
- Use: the share of target users active with what shipped, 30 days later.
- Cost per change: tokens, agent time and review time per shipped change.

The client names its own business outcome per engagement, with its data source.

Until a pilot team has a baseline and a second measurement point, copy states no figure of our own
as evidence of what h&w achieves. After that, a figure from an engagement may stand as evidence
only as one of the four KPIs, with its baseline, period, team, source and the client's written
approval. An activity count (pull requests, merges, commits, diffs, lines of code, tokens, AI-tool
usage, share of AI-assisted work) is never proof of progress, ours or a third party's: it measures
output. A third-party research finding that is not an activity count may be quoted with its
source, fetched in the session, and never as h&w's result.

The reasoning to give when the reader asks why:

- A count that becomes a target stops measuring (Goodhart), and agents make output cheap: DORA's
  2025 report finds AI adoption raising throughput while lowering delivery stability.
- A throughput figure is read only against an opposing measure, never set as a target or reward,
  and never used to compare teams or rate individuals (DX Core 4, DORA).
- Usage and pull request counts stay observability of adoption and cost, never the result.

Default phrasing: *"measurable in how long an idea takes to reach your users, how much work comes
back, whether what ships gets used and what each change costs, against a baseline we take together
at the start."*

## Developer well-being language

AI preserves programming joy, never recovers it. Good: "programming joy", "programming spark",
"developer confidence and fulfillment", "sustainable engineering practices", "cognitive load
reduction", "long-term career health", "preserve the craft". Never "burnout recovery", "therapy" or
other psychological terms, "enjoy programming again", "rediscover joy".

## Messaging by awareness stage

Website, content marketing, posts and cold-channel copy open where the reader sits; direct mail to
a known contact does not need this.

1. Unaware: open with the friction, no mention of AI yet. *"Declining team velocity. Code-quality
   drift. Tech debt nobody's tracking."*
2. Problem-aware: amplify the specific pain (longer review cycles, junior outputs, morale drift)
   before naming the cause.
3. Solution-aware: position the category, context engineering vs prompt engineering vs vibe
   coding, before pitching h&w.
4. Product-aware: differentiate with proof: client names where the client-name rule below allows them,
   sourced research findings, testimonials, an FAQ for the evaluator's objections.
5. Most aware: scarcity ("3 Q4 spots remaining"), a clear next step, a time-bounded offer.

On the website every page serves one stage: the homepage stage 1, the Work together page stages
4-5.

## Numbers and status claims

When citing performance, name the metric, the target, and the source. All three. Banned without
them: "10x improvements", "2x faster", any bare multiplier, "order of magnitude", "50% faster"
without what was measured, "I've helped many companies", any percentage without metric, target and
origin.

Booked and forecast revenue stay separate numbers, and a partner or certification status is claimed
at the tier granted, never at the tier applied for.

## Client names: anonymize by default

A client name stands only where a public URL showing h&w and that client together can be cited, and
that URL then belongs in the sources list. Our own documents license nothing: a release note in a
record or a reference line in one of our onepagers is not public coverage. Trainer feedback,
attendee surveys and assignment records yield their anonymized statement and never their origin.

A description can function as a name: sector plus two or three technical specifics often identifies
one company. Drop the sector first and describe the situation at one notch of abstraction. Where a
name would visibly strengthen a case and public coverage is likely but unproven, write it anonymized
and name that case in the report for the founder to decide. A third-party publisher cited as a
source is a citation, not a client name.

## Documents written for one client

A client document is prose beside a drawing, not a report template. Cut a table that repeats the
graphic next to it; draw a timeline rather than tabulating it. Open points and preconditions are
the writer's own checklist: they belong in the mail or in the record, never in the document.

Say what we saw: the situation, what we did, what happened. Leave out citations, borrowed
benchmarks, and any passage about what is or is not published on a topic. The client's own
published figures stay.

A claim a founder confirms and the records do not evidence stays in the document at full strength,
written as our reading. Raise the record gap once and take the answer as the decision.

## Voice exemplars: verbatim only

Every "voice anchor" or "real exemplar" line in any voice rule is an exact quote from a confirmed
real source. Where none exists, leave a gap-note.

## Banned words

Corporate buzzwords, with the replacement:

| Word | Use instead |
|------|-------------|
| Transform / Transformation ("transformation" stays as the name of a multi-step program, never for one training or event) | "convert", "shift", "rebuild", or name the change |
| Evolve / Evolution | name the specific change |
| Systematic (allowed in website and marketing copy: "Systematic thinking", "Systematic practices") | "structured", "organized" |
| Methodology / Method / Methodical | "framework", "practices", "way of working" |
| Approach | name the specific thing being done |
| Collaboration | name what is shared |
| Partnership | "working together", "joint engagement" |
| Communication | name the channel or message |
| Workflow | name the sequence |
| Guide (verb) | "show", "walk through" |
| Discipline | "practice", "habit" |
| Chaos | name the actual disorder |
| Tool (alone) | name the product |
| AI (generic) | "Claude Code", "agentic engineering", or the specific product |
| AI coding tools / assistants | "agentic engineering tools" |
| AI augmentation | "AI-assisted development" |
| Master / Mastery | "proficiency", "competence", "excellence" |
| Proven / Proved | "tested", "validated", "established" |
| Insatiable | "relentless" |
| Expert / Expertise | "mentor", "practitioner", "knowledge" |
| Externe / Berater / consultants, for the people h&w puts into a client's teams | "Praktiker" / "practitioners", who build software agentically every day |
| Individual (redundant qualifier) | drop it |
| Maintain / Maintaining in business contexts (technical contexts stay: "maintaining code") | "preserve", "sustain", "keep" |
| Turn (as overused action) | "convert", "empower" |
| Synergies | name the overlap |
| Leverage | "use", "build on", "apply" |
| Battle-tested | name the production track record |
| Force multiplier / Disproportionate (gains, returns) | name the ratio |
| Real talk: | drop the frame, lead with the claim |
| Pre-training state / post-training state | a concrete time anchor: "first hour", "week six" |

Hype: "Revolutionary", "Disruptive / Disruption" (describe what is replaced), "Best practices"
(*"what works in this context"*, *"in my experience"*, name the constraint), "Never" / "Always" as
universal claims (name the condition: *"on a tight deadline,"*; literal accuracy stays: *"never use
eval()"*).

Corporate sentence frames: "I just wanted to follow up" -> the signer's opener, then "wie sieht's
aus mit [topic]?"; "I am writing to inquire" -> state the question; "I hope this email finds you
well" -> the opener alone; "Please find attached" -> "Hier wie besprochen: [link]"; "As per our
conversation" -> "Wie gestern besprochen".

## No decorative punctuation

Customer-facing text (LinkedIn posts, emails, website
copy, proposals) is plain ASCII punctuation only, and a dash is not punctuation in it.

| Banned | Use instead |
|--------|-------------|
| any dash setting off a phrase or clause, whether em-dash (`—`), en-dash (`–`) or ASCII hyphen (`-`) | period, comma, or colon. The hyphen keeps its two other jobs, joining a compound (`hand-drawn`) and opening a bullet |
| curly/smart quotes (`'` `'` `"` `"`) | straight quotes (`'` `"`) |
| ellipsis (`…`) | three periods (`...`) |
| arrows (`→` `←`) | `->`, `<-`, or words ("then", "to") |
| bullets (`•` `·`) in prose | ASCII hyphen-space (`- `), and only for enumerated concrete items |
| math letters (Unicode 𝗯𝗼𝗹𝗱 / 𝑖𝑡𝑎𝑙𝑖𝑐) | normal text |

Carve-outs: pictograph emojis (📅 ✅ 🚀) stay out of customer-facing copy, since ASCII smileys
outnumber emoji in Benedikt's writing (`personal-voice.md`, Emoji and ASCII). German Umlaute (`ä ö ü ß`) are language characters. ASCII
emoticons (`:)` `;)` `xD`) where a real Slack message would land them.

## Sender identity

Two facts, and they are not the same one: the envelope is the authenticated account the draft is
created in, whatever `gws` is authenticated as, never a name written into a template. The
signature is whoever signs under `personal-voice.md`, read off the signer's own record for the
first name and the booking link.
