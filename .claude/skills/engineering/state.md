# A change to stored or sent data

For each value whose meaning, use or refresh the change alters, search who else writes it and what
its readers decide from it. Where the name is too common or finds nothing useful, follow one
affected case from the write to the decision instead.

Then use the table to find the cases that can go wrong here. Write down only those, before you
build, each starting with the row's word: "Valid: after a withdrawal the waiting job sends nothing."
Rows that raise no case get no answer. Each written case gets a test, at the lowest level that can
show it, that plays the events in the harmful order. The table names what a sound solution does, in
whatever form this repository already uses. Where existing code lacks it outside your task, report
that and leave it. Where the repository and the task do not say what should happen, ask whoever gave
you the task.

| Look at       | Holds when                                                                                                                                                                                                                                                                                          | Play                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **Authority** | one system is right for each shared field. Work that depends on its answer stays pending until the answer is there, and no database transaction waits for it                                                                                                                                        | the answer comes late, or differs from what was expected   |
| **Version**   | an edit keeps the version it began from through checks and retries, and the save refuses it when a newer one is stored. A repeat of a save that already succeeded gets its first answer again, checked by key and content before the versions are compared. The clocks of two devices give no order | a newer value is saved between read and save               |
| **Send**      | the change and its send job are saved together. A receiver that recognises a repeat gets the same key and content again. With any other, look there first, and if that does not settle it, a person decides on what is known now                                                                    | the answer is lost, the record changes, the job runs again |
| **Valid**     | permission, recipient and purpose are read again when data is shown and before every send, a retry included. Where permission or consent cannot be read, the data is withheld and the check reported as unavailable                                                                                 | withdraw or reassign between save and send                 |
| **Partial**   | independent items go on. A result already there stays while the reader may still see it. A check without an answer is shown as unanswered, never as "no"                                                                                                                                            | the second of three calls fails                            |
| **Input**     | what a person typed is kept apart from the data a reload replaces                                                                                                                                                                                                                                   | hold the response, type, release it                        |

Where a second harmful order turns up on the same stored value, in a review, in its git history or
after landing, or a design for it was dropped because of one, do not patch the next single case.
Write down which end states are allowed, then let a program search the orders: a small model within
tight bounds while the design is open, generated orders against the real code once it stands. Each
new failure it finds gets a fixed test that plays the harmful order. The model is deleted
afterwards, and the search runs on demand, never in a hook, CI or the gate.
