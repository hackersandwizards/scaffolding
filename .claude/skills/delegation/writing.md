# Writing

## Human writing -> Neon

A text that leaves the session for a reader (a mail, a chat message, a post, a comment, a document
a person outside the session reads) is written by Neon, in every mailbox and channel. The session
writes itself: its own conversation
with the person, records, run reports, pre-reads, a reply of one or two sentences, and a text a
template fixes; a quote's prices, scope and terms come from the records.

One writer per run, on Neon high, every later text sent to the same thread or conversation, in T3
Code with `t3_thread_send`. Where the current session itself runs on Neon at high with a clean
context (not after a long coding session), it writes those texts and runs public web research
directly after loading `voice` and the channel skill, without spawning a separate Neon child
thread. Non-Neon sessions (such as Opus schedules) and Neon sessions carrying heavy coding context
still delegate to one dedicated Neon high writer per run. Never use Helium for human-facing prose
or unverified factual research. The brief
tells it to write no file and to read itself the `voice` skill, the channel's skill and any approved
example text that skill points to; the session does not summarise them. What the person says about the text, dictation, answers and feedback on a draft included, is
context, never copy, except a sentence he marks as wording to keep: the session joins it with what
the records, the thread and public sources hold and hands over what results, never his sentences.
The brief gives the reader's situation before the facts: who reads, what they know of the subject
and what last passed between them and the sender, and what they will use the text for: a question
asked before a conversation with a third person asks for points that hold against that person's
likely answer, and the review then reads the text as that person too; then what the sender wants to learn or get, per
ask with his reason, each ask traced to his own words or a record and none derived by the session;
and for each fact about the reader's side whether the sender knows it first-hand or by hearsay.
Rank the facts and mark which the text may drop, with a length cap where the reader asked for a
size ("a few points"): a writer handed every fact as content uses them all.
Then every text the run already knows under `=== <id> ===`, each with sender and signature, names,
dates, links, recipients, language, must and must-not facts, new message or reply with its thread,
for a mail subject and body; it asks for the texts only, under their ids. It
carries no phrasing, tone, style, structure, example sentence or word list of the session's: where
a skill holds the rule, the brief names that skill. Every later text
and every revision goes to the same writer. A revision hands over the reader findings and the
facts that change, never the current text, a draft or an order of sentences: the writer holds its
own last version, and a new writer gets the brief again without the old draft. A wish of the
person about tone or order reaches the writer as what the reader should take from the text. On the command line, every call carries the same
`pi --print --session-id <id>`, an id the session picks for the writer. Measured: about 30 s
for the first text and 25 s for each later one.

Check facts (names, dates, links, recipients, language, signature), content correctness, length,
and for a text published without release the standing approval's bans. Never phrasing or tone. Then
read the text as its recipient, holding only what they hold: they can place it from its first
sentence, each question has one referent, and what they would answer is what the sender wants to
learn. `blind-review` sizes any review beyond that, and its reviewer speaks for the reader, never
for the sender: a finding that the reader cannot place, misreads or stumbles over goes back to the
writer as the concrete finding; one that asks for a fact, a position or a question the sender did
not give is dropped, and reaches him as a question only where the text cannot go out without it. Deliver the output verbatim,
without the id lines: no rewording, no dropped or added sentences, no re-casing, no polish. Any
text change goes through the writer.

Where Neon does not answer (no provider offers it, not signed in, a capacity error after one
retry), the session writes the text itself after loading `voice`, and its report says so.

Public web research (companies, events, tools, vendors) goes to Neon high the same way, through
its web search; before a result reaches a person, the session checks its version numbers and
dates against the cited source.
