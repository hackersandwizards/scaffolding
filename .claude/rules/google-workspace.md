# Google Workspace

Gmail, Calendar, Drive and Chat are reached through `gws` under the Company OS skills `google-api`
and `email` (`.claude/skills/` in the Company OS repository, `hackersandwizards/os`), from any
repository.
Read their `SKILL.md` before the first call. A browser reads a mailbox only while `gws` is
unavailable, and never writes a draft: Gmail's web editor saves its own model, so a DOM edit shows
"Draft saved" and is gone after a reload.

Slack is reached the same way, through the Company OS skills `slack` and `slack-api`. A Slack draft
cannot be edited, so a message is agreed in chat first, every pending one in one block, and created
in the DM or thread only once its text is final. Where the `slack` skill says the sender corrects
drafts in Slack, an attended run creates the draft at once instead.
