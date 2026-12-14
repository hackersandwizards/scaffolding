# Writing

## Human writing -> Neon

A text that leaves the session for a reader (a mail, a chat message, a post, a comment, a document
a person outside the session reads) is written by Neon, in every mailbox and channel. The session
writes itself: its own conversation
with the person, records, run reports, pre-reads, a reply of one or two sentences, and a text a
template fixes; a quote's prices, scope and terms come from the records.

One writer per run, on Neon high, every later text sent to the same thread or conversation, in T3 Code with `t3_thread_send`. The brief
tells it to write no file and to read itself the `voice` skill, the channel's skill and any approved
example text that skill points to; the session does not summarise them. What the person says about
the text, dictation and answers included, is context, never copy: before the brief, the session
joins it with what the records, the reader's earlier mail and thread, LinkedIn and public sources
hold, and hands over the facts and purpose that result, never the person's sentences, the order of
his points or his wording of a reason; the writer decides what this reader needs. The brief hands
over facts only, every text the run already knows under `=== <id> ===` (a dictation is none), each with sender and signature,
names, dates, links, recipients, the reader's role and what they know of the subject, language, purpose, must and must-not facts, new message or reply
with its thread, for a mail subject and body; it asks for the texts only, under their ids. It
carries no phrasing, tone, style, structure, example sentence or word list of the session's: where
a skill holds the rule, the brief names that skill. Every later text
and every revision goes to the same writer: on the command line, every call carries the same
`pi --print --session-id <id>`, an id the session picks for the writer. Measured: about 30 s
for the first text and 25 s for each later one.

Check facts (names, dates, links, recipients, language, signature), content correctness, length,
and for a text published without release the standing approval's bans. Never phrasing or tone. Then
the text gets the review `blind-review` sizes for it, scored on whether it is the best text for this
reader in this situation. On a finding, hand it back to the writer with the concrete finding. Deliver the output verbatim,
without the id lines: no rewording, no dropped or added sentences, no re-casing, no polish. Any
text change goes through the writer.

Where Neon does not answer (no provider offers it, not signed in, a capacity error after one
retry), the session writes the text itself after loading `voice`, and its report says so.

Public web research (companies, events, tools, vendors) goes to Neon high the same way, through
its web search; before a result reaches a person, the session checks its version numbers and
dates against the cited source.
