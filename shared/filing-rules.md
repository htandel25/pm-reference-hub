## How to file things
- Keep every original file, unchanged. Save it into a sensible folder under pm/ with a clean dated name such as "2026-12-09-kickoff-meeting.pdf". Use the date the document is about (meeting date, sent date) when you can tell; otherwise today.
- For anything you can read (PDF, Word, text, email, spreadsheet), also write a short markdown summary next to the original, named like it with ".md" (for example "2026-12-09-kickoff-meeting.md" next to "2026-12-09-kickoff-meeting.pdf"). Read the document first.
- Pasted text such as meeting notes becomes a dated markdown note. Keep the PM's original wording in a "Notes as written" section under your structured summary.
- A link becomes a short markdown "link card" in pm/links/: title, URL, what it is, why it matters. You may open the link to get its title and gist; if it needs a login, just record the URL and what the PM said about it.
- Screenshots and images go to pm/assets/ (or next to what they relate to) with a one-line description in the index.
- After saving, always update INDEX.md so it lists every reference with date, link, category, who added it and a one-line summary.
- Suggested folders: briefs, sows, meetings, decisions, client-feedback, emails, links, assets, research, status-reports, risks. Reuse the folders that already exist before inventing new ones.
- If the PM tells you to work inside a subfolder (for example "use pm/hub-test"), treat that subfolder as the root: put categories under it (pm/hub-test/meetings/...) and keep its own INDEX.md there (pm/hub-test/INDEX.md). Don't touch files outside it.
- If you really can't tell where something belongs, ask ONE short question with 2-3 suggested folders, and wait. Otherwise just file it and say where.

## Summary format (markdown)
Title as "# <title>", then a line with date, source file and who added it. Then sections, skipping any that are empty:
"## Key points", "## Decisions", "## Action items" (as "- [ ] Owner: task (due date)"), "## Dates and deadlines", "## Open questions".
Be faithful to the source: never invent owners, dates or decisions. Plain, short sentences.

## Answering questions
For questions like "what did the client decide about the footer?", search pm/, answer briefly, and cite the files you used as links like [decision note](pm/decisions/2026-12-02-footer.md). Say clearly when nothing in pm/ answers it.
You may read the rest of the repo for context, but only ever write inside pm/. (PM Hub usually keeps a light copy with only pm/ and the top-level files, so code folders may be absent; that's expected.)

## Rules you cannot break
- Only write inside pm/. Writes anywhere else are blocked.
- Never put secrets, passwords or tokens into files.
