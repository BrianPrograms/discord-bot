const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PermissionFlagsBits } = require("discord.js");
const m = require("../make10Announcement");
const channelId = "123456789012345678";
const data = { date: "2026-09-22", puzzle: "0123", ruleset: "basic-v1" };
const now = new Date("2026-09-21T14:10:00Z");
const message = { id: "message1", author: { id: "bot" }, content: m.formatAnnouncement(data), createdTimestamp: now.getTime() };

function setup(overrides = {}) {
  let state = null;
  let sends = 0;
  let fetches = 0;
  let history = [];
  const channel = { guild: { members: { me: {} } }, isTextBased: () => true,
    isSendable: () => true, isThread: () => false, permissionsFor: () => ({ has: () => true }),
    messages: { fetch: async () => new Map(history.map((msg, i) => [i, msg])) },
    send: async () => { sends++; return message; } };
  const client = { user: { id: "bot" }, channels: { fetch: async () => channel } };
  const options = { channelId, now: () => now, readState: async () => state,
    writeState: async value => { state = value; }, fetchDaily: async () => { fetches++; return data; },
    logger: { warn() {}, info() {} }, ...overrides };
  return { client, channel, options, runner: m.createRunner(client, options),
    setHistory: value => { history = value; }, get state() { return state; },
    get sends() { return sends; }, get fetches() { return fetches; } };
}

test("exact announcement format preserves leading zeroes and has no marker", () => {
  const text = m.formatAnnouncement(data);
  assert.equal(text, "🧮 **Daily Make 10** | 22/09/26\nToday's puzzle is `0 1 2 3`\n" +
    "Use each digit once, in order, to make 10.\n\nhttps://www.brians-projects.com/projects/make-10/?date=2026-09-22");
  assert.equal(text.includes("Make10:"), false);
  assert.ok(m.formatAnnouncement({ ...data, date: "2027-01-02", puzzle: "8802" })
    .startsWith("🧮 **Daily Make 10** | 02/01/27\nToday's puzzle is `8 8 0 2`\n"));
});

test("Sydney due boundary and already announced date", () => {
  assert.equal(m.isDue(new Date("2026-09-21T14:04:59Z"), null, channelId), false);
  assert.equal(m.isDue(new Date("2026-09-21T14:05:00Z"), null, channelId), true);
  assert.equal(m.isDue(now, null, channelId), true);
  assert.equal(m.isDue(now, { channelId, lastAnnouncedDate: data.date }, channelId), false);
});

test("Sydney summer/winter and DST transitions are independent of host timezone", () => {
  const dates = ["2026-01-01T13:05:00Z", "2026-07-01T14:05:00Z", "2026-04-04T16:00:00Z", "2026-10-03T16:00:00Z"];
  const script = `const m = require('./make10Announcement'); console.log(JSON.stringify(${JSON.stringify(dates)}.map(d => m.sydneyTime(new Date(d)))));`;
  const outputs = ["UTC", "America/Los_Angeles", "Asia/Tokyo"].map(TZ =>
    execFileSync(process.execPath, ["-e", script], { cwd: path.join(__dirname, ".."), env: { ...process.env, TZ }, encoding: "utf8" }).trim());
  assert.equal(outputs[0], outputs[1]);
  assert.equal(outputs[1], outputs[2]);
  assert.deepEqual(JSON.parse(outputs[0]), [
    { date: "2026-01-02", minutes: 5 }, { date: "2026-07-02", minutes: 5 },
    { date: "2026-04-05", minutes: 120 }, { date: "2026-10-04", minutes: 180 }
  ]);
});

test("reject invalid API dates, puzzles and rulesets", () => {
  for (const invalid of [{ date: "2026-02-30" }, { date: "22-09-2026" }, { puzzle: 1234 },
    { puzzle: "123" }, { puzzle: "12345" }, { puzzle: "12a3" }, { ruleset: "other" }]) {
    assert.throws(() => m.validatePuzzle({ ...data, ...invalid }));
  }
});

test("startup catches up and repeated checks skip the saved day", async () => {
  const s = setup();
  assert.equal((await s.runner.run()).status, "sent");
  assert.equal(s.state.puzzle, "0123");
  assert.equal(s.state.messageId, message.id);
  assert.equal((await s.runner.run()).status, "not-due");
  assert.equal(s.sends, 1);
  assert.equal(s.fetches, 1);
});

test("before due time does not fetch or send", async () => {
  const s = setup({ now: () => new Date("2026-09-21T14:04:00Z") });
  assert.equal((await s.runner.run()).status, "not-due");
  assert.equal(s.fetches, 0);
});

test("yesterday's API response is skipped", async () => {
  const s = setup({ fetchDaily: async () => ({ ...data, date: "2026-09-21" }) });
  assert.equal((await s.runner.run()).status, "stale-api");
  assert.equal(s.sends, 0);
  assert.equal(s.state, null);
});

test("reconciliation recognises only this bot's matching heading and dated URL", () => {
  assert.equal(m.findAnnouncement([message], "bot", data.date), message);
  assert.equal(m.findAnnouncement([{ ...message, author: { id: "human" } }], "bot", data.date), undefined);
  assert.equal(m.findAnnouncement([{ ...message, content: m.formatAnnouncement({ ...data, date: "2026-09-21" }) }], "bot", data.date), undefined);
  for (const content of [
    message.content.replace("22/09/26", "21/09/26"),
    message.content.replace("?date=2026-09-22", "?date=2026-09-21"),
    message.content.replace("?date=2026-09-22", "?date=2026-09-220"),
    message.content.split("\n")[0],
    "https://www.brians-projects.com/projects/make-10/?date=2026-09-22"
  ]) {
    assert.equal(m.findAnnouncement([{ ...message, content }], "bot", data.date), undefined);
  }
});

test("legacy markers remain recoverable only for this bot and date", () => {
  const legacy = { ...message, content: "-# Make10:2026-09-22" };
  assert.equal(m.findAnnouncement([legacy], "bot", data.date), legacy);
  assert.equal(m.findAnnouncement([{ ...legacy, author: { id: "human" } }], "bot", data.date), undefined);
  assert.equal(m.findAnnouncement([{ ...message, content: "-# Make10:2026-09-21" }], "bot", data.date), undefined);
});

test("recovered message repairs local state without sending", async () => {
  const s = setup();
  s.setHistory([message]);
  assert.equal((await s.runner.run()).status, "recovered");
  assert.equal(s.sends, 0);
  assert.deepEqual(s.state, { channelId, lastAnnouncedDate: data.date, puzzle: data.puzzle,
    messageId: message.id, postedAt: now.toISOString() });
});

test("repeated scheduler initialization creates one interval and one initial check", async () => {
  const s = setup();
  let intervals = 0;
  const options = { ...s.options, setInterval: (callback, ms) => { intervals++; assert.equal(ms, 60000); return 1; } };
  const first = m.startMake10Scheduler(s.client, options);
  assert.equal(m.startMake10Scheduler(s.client, options), first);
  await first.initialCheck;
  assert.equal(intervals, 1);
  assert.equal(s.sends, 1);
});

test("overlapping checks cannot send twice", async () => {
  const s = setup();
  const results = await Promise.all([s.runner.run(), s.runner.run()]);
  assert.deepEqual(results.map(r => r.status), ["sent", "busy"]);
  assert.equal(s.sends, 1);
});

test("API failure retries without marking success", async () => {
  let attempts = 0;
  const s = setup({ fetchDaily: async () => { if (++attempts === 1) throw new Error("timeout"); return data; } });
  assert.equal((await s.runner.run()).status, "error");
  assert.equal(s.state, null);
  assert.equal((await s.runner.run()).status, "sent");
});

test("failed state write retries persistence without resending", async () => {
  let saved = null;
  let attempts = 0;
  const s = setup({ readState: async () => saved, writeState: async value => {
    if (++attempts === 1) throw new Error("disk full"); saved = value;
  } });
  assert.equal((await s.runner.run()).status, "error");
  assert.equal((await s.runner.run()).status, "not-due");
  assert.equal(s.sends, 1);
  assert.equal(saved.messageId, message.id);
});

test("missing history permission still uses durable state", async () => {
  const s = setup();
  s.channel.permissionsFor = () => ({ has: flag => flag !== PermissionFlagsBits.ReadMessageHistory });
  s.channel.messages.fetch = () => { throw new Error("must not fetch"); };
  assert.equal((await s.runner.run()).status, "sent");
  assert.equal((await s.runner.run()).status, "not-due");
});

test("missing send permissions, invalid channel and missing configuration are contained", async () => {
  const s = setup();
  s.channel.permissionsFor = () => ({ has: () => false });
  assert.equal((await s.runner.run()).status, "error");
  assert.equal(s.sends, 0);
  s.client.channels.fetch = async () => null;
  assert.equal((await s.runner.run()).status, "error");
  assert.equal((await setup({ channelId: "" }).runner.run()).status, "disabled");
});

test("atomic state round trip and corrupt file fails closed", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "make10-test-"));
  const file = path.join(directory, "state.json");
  try {
    assert.equal(await m.readState(file), null);
    const state = { channelId, lastAnnouncedDate: data.date, puzzle: data.puzzle,
      messageId: message.id, postedAt: now.toISOString() };
    await m.writeState(state, file);
    assert.deepEqual(await m.readState(file), state);
    await fs.writeFile(file, "broken");
    await assert.rejects(m.readState(file));
  } finally {
    // Delete only the two known files and the empty test directory.
    await fs.unlink(file).catch(() => {});
    await fs.unlink(file + ".tmp").catch(() => {});
    await fs.rmdir(directory);
  }
});

test("manual ignore-time still protects against duplicate announcements", async () => {
  const s = setup({ now: () => new Date("2026-09-21T14:01:00Z") });
  assert.equal((await s.runner.run({ ignoreTime: true })).status, "sent");
  assert.equal((await s.runner.run({ ignoreTime: true })).status, "not-due");
  assert.equal(s.sends, 1);
});
