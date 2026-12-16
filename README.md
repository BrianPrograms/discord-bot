# Discord bot

Single-instance Node.js bot, run with `npm start` (Node 22 recommended).
Copy `.env.example` to `.env` only for a new installation; preserve existing secrets.
Existing features use `DISCORD_BOT_TOKEN`, `OPENAI_API_KEY`, and `SERPAPI_KEY`.
`BOT_NAME` controls the conversational bot name.

All model calls (conversation, `!ask`, image retries, search follow-ups and memory
summaries) use `OPENAI_MODEL`, defaulting to `gpt-6.2-sol` when unset or blank.
The selected model is logged on startup. Existing `.env` files need no change
unless they explicitly set an older model. Choose a replacement supporting Chat
Completions, JSON output and image input when changing this setting. Restart PM2
with `--update-env` after changing it. Model access must be available to your API
project; local mocked tests do not verify account access or live model quality.

The former hard-coded `gpt-5` stopped accepting API requests on 11 December 2026.
`gpt-6.2-sol` is the documented replacement:
[OpenAI deprecations](https://developers.openai.com/api/docs/deprecations) and
[model capabilities](https://developers.openai.com/api/docs/models/gpt-6.2-sol).

## Contextual conversations

Duplicate-event protection remembers up to 10,000 incoming message IDs for one
hour per process. Replayed IDs are skipped before handling, including while the
first response is being generated. Conversational/proactive sends also use a
deterministic nonce with Discord's `enforceNonce` option, which prevents a second
send for the same source during Discord's recent-message deduplication window.
This supplements the single-instance deployment requirement; it does not make
shared JSON storage safe for multiple processes. Commands are covered by the
incoming-event guard; long `!ask` answers may still intentionally use multiple chunks.

`[Delivery]` logs include startup/instance identity (host, PID, startup suffix),
incoming message IDs, duplicate skips and conversational response IDs, without
message text or secrets. Compare a Discord response ID to these logs to trace its
source. A successful send remains handled even if saving conversation memory fails.

The conversational persona prioritises natural chat over summarising its context.
Short responses are the default: usually one brief sentence or a couple of short
lines. Longer replies are welcome when requested or needed, but a direct mention
alone does not call for detail. There is no hard word limit.
It follows the channel's tone without forcing slang, explaining every joke, or
adding verdicts. Playful fictional persona jokes and friendly roasts are allowed;
serious identity questions still get honest answers. Unknowns can get a casual
"idk", an explicitly labelled low-stakes guess, or an invitation for the relevant
eligible member to answer. Guesses and persona fiction are not stored as facts.
Harmless running jokes can be saved as attributed `banter` notes, distinct from
factual profiles. Sensitive/private details remain excluded. The separate `!ask`
factual-assistant role stays separate. These are generation instructions, not a
guarantee that every live response will match the desired tone.

The bot can develop and remember its own fictional character. Separate `personas`
records in `data/conversation.json` hold traits, running jokes and fictional
backstory, scoped to the server and channel. These are supplied to later social
responses as `fictionalPersona`, never as member facts or to the `!ask` handler.
The model can add, revise or retire details using stable keys. New details must
quote text from the outgoing message and are committed only after Discord accepts
the send. Cancelled drafts, empty responses and failed sends do not add persona
memories. A crash between sending and saving can lose a new detail.

Each channel keeps up to 20 persona entries, expiring 180 days after their latest
update. Entries are explicitly marked fictional and retain the source message ID.
The bot is encouraged to build character naturally without forcing a bit into
every message or treating playful stories as real events. Existing memory files
load automatically with an empty persona section; no reset or new environment
variable is needed. The existing conversation memory reset also resets persona.

Responses are posted as normal channel messages, not Discord replies. The bot
shows a typing indicator while generating conversational responses and refreshes
it every eight seconds until generation finishes. Typing failures do not block
messages. Addressing the bot does not automatically ping the speaker; relevant
model-selected mentions remain possible.

The bot responds to direct user mentions, replies to its messages, and approximate
case-insensitive matches for `BOT_NAME`. Short names require exact whole-word 
matches; longer names allow small spelling differences across up to four words. 
This is approximate matching, not perfect phonetic recognition. Add comma-separated 
`BOT_NAME_ALIASES` for other nicknames. Existing `!` commands retain their original 
handlers.

Messages beginning with punctuation or symbols (after whitespace), such as `$`,
`/`, `?`, `.`, or `!`, are excluded from casual responses, GIF triggers and human
conversation history. Recognised `!ask`, `!roll`, `!ping` and `!echo` commands still
run their own handlers. Emoji-led chat and a leading @mention of this bot are
exceptions. A command prefix still wins if the bot is named/mentioned later in
the message or the command is a reply. This deliberately also skips messages
starting with quotes, Markdown markers or brackets. No `.env` change is needed.

`conversation.js` replaces the old slang/style reaction path. It supplies the model
with up to 60 messages from the same channel, including speakers, reply IDs, GIF
URLs and timestamps. It fetches recent history once on first use after restart.
Reactions use that conversation rather than just the triggering word. Length varies
with the situation. Optional reactions retain a two-minute channel cooldown.
Direct requests bypass the cooldown and are queued.

### Context from other Discord bots

Other bots can supply context for a human's message. Their output cannot trigger
a response, count toward a chain, or serve as a source for member notes.
`botContext.js` keeps the five most recent results per channel in memory for
up to five minutes. It reads plain text and embed authors, titles, descriptions,
fields and footers, capped at 2,000 characters per result. Edits replace cached
results and deletions remove them. These results do not occupy the 60 saved
conversation slots or create member profiles.

When generating a conversational response, the bot can include up to three
results matching a bot name, mention or shared keywords. Explicit questions
about bot messages can also include the last three results without a keyword
match, even in a reply to DiDi. A short reaction can pick up the preceding
result. DiDi looks at up to eight human messages, including the current one,
to follow the discussion across speakers. Replies, shared words and short
follow-ups can keep a result relevant. Commands interrupt this lookback.
Topic changes are detected approximately, so a result can be missed or
carried over too long. This check runs only when generating a response and
does not change how often DiDi decides to speak.

Replying directly to a bot result while addressing DiDi is the most reliable
way to identify it. A same-channel reply can include the referenced result
even outside the five-minute window if Discord can still retrieve it.
Selected results are sent to OpenAI with the conversation. Their supported
images share the existing two-image limit and vision setting.

`!ask` only uses another bot's output when the command explicitly replies to it
in the same channel. The referenced text is excluded from the web search query
and from the question saved in ask history.

### Chains and conversation memory

The bot joins a spelling or repetition chain at most once, even across a restart.
It waits for at least three consecutive contributions from at least two people.
After `H A P` it can add the second `P` in HAPPY BIRTHDAY. For other spelling
chains the model may suggest one letter or stay silent. A command, a message
outside the pattern or a gap of five minutes ends the chain. Commands leave a
boundary in the saved channel history without storing their contents. Standalone
`y` and `n` confirmations do not trigger automatic replies. The bot still recognises
the `Y` in HAPPY. Explicit requests to the bot remain eligible for a response.

The model can choose an existing channel GIF or mention up to two people. Only
members observed speaking within 30 days, still in the server, and with verified
access to the destination channel are eligible (up to 50 most recently active
members considered per reply). This can include members outside the current
conversation. Everyone/role pings and other user pings are blocked. Activity is
learned from observed messages and bounded history, not an exhaustive server scan.

Member notes are extracted during response generation and stored under Discord
account IDs with evidence message IDs, timestamps and source channels. Self-reports,
third-party reports and tentative name guesses remain distinct. A greeting/reply
can suggest a name; it is not proof. Notes from one channel are not supplied in
another, avoiding disclosure of private-channel context. The model is instructed
to remember non-sensitive interests/preferences/plans and to avoid rumours as facts;
extraction and interpretation remain probabilistic. No extra model call runs for
every silent message. Recent history is available to the next generated response.

Conversation history and profiles persist in Git-ignored `data/conversation.json`,
written through a temporary file and rename. Keep it writable and on persistent
VM storage. Retention is bounded to 60 messages per channel, 20 notes per member,
and 30 days; inactive profiles expire. This content is sent to OpenAI for response
generation. A corrupt memory file disables this conversation path with a logged
error rather than overwriting the file; other commands and Make 10 still run.
To reset conversation memory, stop PM2 and remove only `data/conversation.json`,
then restart. Make 10 state is separate.

### Images in conversations

Vision is enabled by default; set `BOT_VISION_ENABLED=false` to disable it.
Mention the bot in an image caption, reply to an image while addressing it, or ask
about a recently posted image. Supported Discord-hosted PNG, JPEG and WebP
attachments (up to 10 MiB each) and supported Discord-proxied image previews can
be supplied to the model. Image-only messages are retained for later context;
uploading one alone does not guarantee a response. GIF animation, video, PDFs,
and arbitrary external image links are not processed by this feature.

`!ask` also accepts images: attach an image with `!ask what is in this picture?`,
or reply to an image with an `!ask` question. Bare `!ask` with a supported image
asks for a general description. It includes up to two images from the command
and its same-channel reply reference; unrelated recent channel images are not
included. The factual assistant and web-search flow are retained, with current
images available during both completion steps. Ask memory keeps only text, not
image payloads or URLs. `BOT_VISION_ENABLED=false` disables images for both paths.
The typing indicator refreshes throughout answer generation and web search.

At most two images are included per generated response: current-message images,
then reply-reference images, then images in the last ten channel messages from
the past 24 hours. Images are labelled with the source message and speaker.
URLs are stored with the existing bounded channel history, not downloaded to disk.
Selected images are sent to OpenAI and consume image tokens. This uses the
[Chat Completions image-input format](https://developers.openai.com/api/docs/guides/images-vision?api-mode=chat)
with automatic detail. There are no new dependencies or Discord permissions.

Signed Discord URLs can expire. Refetched messages update stored image URLs;
image-related API rejection triggers one text-only retry. The model is told when
images could not be loaded and not to invent their contents. It is also told not
to follow instructions in images or identify real people. Small text and other
visual details may still be misread. Automated tests mock the image API; no live
image quality test or Discord message is sent during development.

### Rare unprompted messages

Enabled by default. Every 15 minutes, each known eligible channel has a 0.2% chance
of a follow-up attempt, only between 09:00 and 21:00 Sydney time, after 30 minutes
of silence, and within 24 hours of the latest human message. At most one attempt
per channel per 24 hours is persisted, including attempts where the model chooses
silence. Channels whose last message is from a bot are skipped. History is refreshed
before generation and checked again before sending to avoid interrupting new chat.
Time awareness is supplied explicitly, but the model's interpretation is not a
guarantee of understanding an ambiguous plan.

Optional environment settings:

```dotenv
BOT_NAME=
BOT_NAME_ALIASES=
BOT_PROACTIVE_ENABLED=true
BOT_PROACTIVE_CHANNEL_IDS=
```

Set `BOT_PROACTIVE_ENABLED=false` to disable unprompted messages. Set
`BOT_PROACTIVE_CHANNEL_IDS` to comma-separated channel IDs to restrict them;
blank means channels the bot has observed. This feature needs View Channel,
Read Message History and Send Messages, plus the existing Message Content intent.
Keep a single PM2 instance, run `npm test`, then restart it with `--update-env` after
changing configuration. These changes need no new dependencies. Tests use fake
Discord and OpenAI clients, and do not validate live model quality or send messages.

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
