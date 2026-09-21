# Discord bot

Single-instance Node.js bot, run with `npm start` (Node 22 recommended).
Copy `.env.example` to `.env` only for a new installation; preserve existing secrets.
Existing features use `DISCORD_BOT_TOKEN`, `OPENAI_API_KEY`, and `SERPAPI_KEY`.
`BOT_NAME` belongs to the currently disabled dad-joke feature.

## Make 10 announcements

Set `MAKE10_CHANNEL_ID` to the destination server channel's Discord ID.
Missing or malformed IDs disable only this scheduler; inaccessible channels log a
warning and retry. Grant View Channel, Send Messages, and Read Message History.
Threads additionally need Send Messages in Threads and appropriate thread access.
No embed or slash-command permissions are needed for this feature.

The ready event starts one immediate check and a 60-second interval. Explicit
`Australia/Sydney` time handling makes a day due at 00:05, including daylight saving.
Startup catches up today's missed announcement; earlier days are not backfilled.
The production API supplies the date, four-digit string and `basic-v1` ruleset.
An outdated date, invalid response or request failure is retried later. Requests
time out after 10 seconds. Repeated warnings are limited to once per category per
15 minutes. Existing message commands and AI behaviour are unchanged.

Example message:

```text
🧮 **Daily Make 10** | 22/09/26
Today's puzzle is `0 1 2 3`
Use each digit once, in order, to make 10.

https://www.brians-projects.com/projects/make-10/?date=2026-09-22
```

`data/make10-state.json` is relative to the module location, independent of PM2's
working directory. It and its temporary file are Git-ignored. Example state:

```json
{
  "channelId": "<configured channel ID>",
  "lastAnnouncedDate": "2026-09-22",
  "puzzle": "0123",
  "messageId": "<Discord message ID>",
  "postedAt": "2026-09-21T14:05:00.000Z"
}
```

State is written to a temporary file, flushed, then renamed. Keep `data/` on the
VM's persistent disk and writable by the PM2 user. A malformed or unreadable state
file blocks sending and logs a warning; investigate/restore it rather than blindly
deleting it. If saving a sent message fails, the running process retains the record
and retries saving before doing further work.

When state does not confirm today, the bot checks the latest 100 channel messages
for its own matching heading/date and exact date-specific URL on a separate line,
and repairs state from a matching message. Old bot-authored date markers are still
recognised for compatibility, but new announcements contain no marker. This
covers a crash after Discord accepts a send but before state is saved, provided
the message remains within that bounded history. Deleted messages, more than 100
newer messages, or missing Read Message History limit this recovery. Without that
permission the bot warns and proceeds using durable state alone. Other history
fetch failures defer sending. This is a single-process design: never run multiple
PM2 instances or a manual sender alongside the scheduled process.

## Tests and manual checks

`npm test` runs Node's built-in runner with fake Discord/API clients and temporary
state files. It does not log in to Discord or send real messages.

Safe preview (fetches the public API, reads local state, no Discord login/write):

```sh
npm run make10:check
```

Only when you intend to send a real announcement, stop the PM2 process first,
then run the one-shot sender from the same checkout and as the same OS user:

```sh
pm2 stop <bot-name>
npm run make10:check -- --send
pm2 restart <bot-name> --update-env
```

Sending respects the 00:05 threshold, API date, local state and history checks.
For an explicit development test before 00:05, use
`npm run make10:check -- --send --ignore-time`. This bypasses only the time of day;
it never bypasses duplicate protection or the requirement that the API date match
today in Sydney. There is no force-duplicate option. A preview cannot verify
Discord permissions or history. Do not delete state to force a test announcement.

## Google Cloud VM / PM2 deployment

1. Stop the existing bot, pull the update into the existing checkout and run `npm ci`.
2. Add `MAKE10_CHANNEL_ID` to the existing `.env` (or PM2 environment). Do not commit
   secrets. Use the repository as PM2's working directory so dotenv finds `.env`.
3. Ensure `data/` is on persistent storage and writable by the bot user. Preserve
   this directory across deployments; never reset it as part of pulling updates.
4. Confirm channel permissions, run `npm test`, then `npm run make10:check` for preview.
5. When ready for live delivery, run `pm2 restart <bot-name> --update-env` and check
   `pm2 logs <bot-name>`. Restarting after 00:05 can immediately send today's puzzle.
6. Keep exactly one instance in fork mode. Keep the existing PM2 startup setup;
   use `pm2 save` if you changed the process configuration.

Replace `<bot-name>` with the actual process name from `pm2 list`. No VM timezone
change or new scheduling/database dependency is required.
