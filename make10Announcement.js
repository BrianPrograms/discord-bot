const axios = require("axios");
const fs = require("node:fs/promises");
const path = require("node:path");
const { PermissionFlagsBits } = require("discord.js");

const API_URL = "https://www.brians-projects.com/api/make-10/daily";
const STATE_PATH = path.join(__dirname, "data", "make10-state.json");
const instances = new WeakMap();
const clock = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function sydneyTime(now = new Date()) {
  const parts = Object.fromEntries(clock.formatToParts(now).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + "T00:00:00Z")) &&
    new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
}

function validatePuzzle(data) {
  if (!data || !validDate(data.date) || typeof data.puzzle !== "string" ||
      !/^\d{4}$/.test(data.puzzle) || data.ruleset !== "basic-v1") {
    throw new Error("Invalid Make 10 API response: expected a real YYYY-MM-DD date, four-digit string and basic-v1 ruleset");
  }
  return { date: data.date, puzzle: data.puzzle, ruleset: data.ruleset };
}

async function fetchDaily() {
  const response = await axios.get(API_URL, { timeout: 10000 });
  return validatePuzzle(response.data);
}

function announcementHeading(date) {
  const [year, month, day] = date.split("-");
  return `🧮 **Daily Make 10** | ${day}/${month}/${year.slice(-2)}`;
}

function playUrl(date) {
  return `https://www.brians-projects.com/projects/make-10/?date=${date}`;
}

function formatAnnouncement(data) {
  validatePuzzle(data);
  return `${announcementHeading(data.date)}\nToday's puzzle is \`${data.puzzle.split("").join(" ")}\`\n` +
    `Use each digit once, in order, to make 10.\n\n${playUrl(data.date)}`;
}

function isDue(now, state, channelId, ignoreTime = false) {
  const today = sydneyTime(now);
  return (ignoreTime || today.minutes >= 5) &&
    !(state && state.channelId === channelId && state.lastAnnouncedDate === today.date);
}

function findAnnouncement(messages, botId, date) {
  return Array.from(messages.values()).find(message => {
    if (message.author.id !== botId) return false;
    const lines = (message.content || "").split(/\r?\n/).map(line => line.trim());
    if (lines[0] === announcementHeading(date) && lines.includes(playUrl(date))) return true;
    // Recognise messages sent before the formatting update, without adding new markers.
    return lines.some(line => line === `-# Make10:${date}` || line === `Make10:${date}`);
  });
}

async function readState(file = STATE_PATH) {
  try {
    const state = JSON.parse(await fs.readFile(file, "utf8"));
    if (!state || !validDate(state.lastAnnouncedDate) || !/^\d{4}$/.test(state.puzzle) ||
        typeof state.puzzle !== "string" || !state.channelId || !state.messageId ||
        !Number.isFinite(Date.parse(state.postedAt))) throw new Error("Invalid Make 10 state file");
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function writeState(state, file = STATE_PATH) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = file + ".tmp";
  const handle = await fs.open(temporary, "w", 0o600);
  try {
    await handle.writeFile(JSON.stringify(state, null, 2) + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(temporary, file);
}

function createRunner(client, options = {}) {
  const channelId = options.channelId ?? process.env.MAKE10_CHANNEL_ID;
  const now = options.now || (() => new Date());
  const load = options.readState || readState;
  const save = options.writeState || writeState;
  const fetch = options.fetchDaily || fetchDaily;
  const logger = options.logger || console;
  const warnings = new Map();
  let busy = false;
  let pendingState = null;
  const enabled = typeof channelId === "string" && /^[1-9]\d{16,19}$/.test(channelId);
  function warn(key, message) {
    const timestamp = now().getTime();
    if (!warnings.has(key) || timestamp - warnings.get(key) >= 15 * 60 * 1000) {
      warnings.set(key, timestamp);
      logger.warn("[Make10] " + message);
    }
  }
  if (!enabled) warn("config", "MAKE10_CHANNEL_ID is missing or invalid; Make 10 scheduler disabled.");

  async function run({ ignoreTime = false } = {}) {
    if (!enabled) return { status: "disabled" };
    if (busy) return { status: "busy" };
    busy = true;
    try {
      // Retain successful sends in memory if a disk write fails, and retry persisting first.
      if (pendingState) {
        await save(pendingState);
        pendingState = null;
      }
      const state = await load();
      if (!isDue(now(), state, channelId, ignoreTime)) return { status: "not-due" };
      const data = validatePuzzle(await fetch());
      // Recheck after the request in case it crossed Sydney midnight.
      if (data.date !== sydneyTime(now()).date) {
        warn("stale", `API date ${data.date} differs from today's Sydney date; retrying later.`);
        return { status: "stale-api" };
      }
      if (!isDue(now(), state, channelId, ignoreTime)) return { status: "not-due" };
      const channel = await client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased() || !channel.isSendable() || !channel.guild) {
        throw new Error("MAKE10_CHANNEL_ID must resolve to a sendable server text channel");
      }
      const member = channel.guild.members.me || await channel.guild.members.fetchMe();
      const permissions = channel.permissionsFor(member);
      const sendPermission = channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
      if (!permissions || !permissions.has(PermissionFlagsBits.ViewChannel) || !permissions.has(sendPermission)) {
        throw new Error("Make 10 channel requires View Channel and Send Messages (Send Messages in Threads for threads)");
      }
      let recovered;
      if (!permissions.has(PermissionFlagsBits.ReadMessageHistory)) {
        warn("history", "Read Message History is missing; using local state only. Crash-window duplicate recovery is unavailable.");
      } else {
        try {
          recovered = findAnnouncement(await channel.messages.fetch({ limit: 100 }), client.user.id, data.date);
        } catch (error) {
          if (error.code === 50013) {
            warn("history", "Cannot read channel history; using local state only. Crash-window duplicate recovery is unavailable.");
          } else {
            throw new Error("Could not reconcile channel history; will retry before sending: " + error.message);
          }
        }
      }
      if (data.date !== sydneyTime(now()).date) return { status: "stale-api" };
      const message = recovered || await channel.send({ content: formatAnnouncement(data), allowedMentions: { parse: [] } });
      pendingState = {
        channelId, lastAnnouncedDate: data.date, puzzle: data.puzzle,
        messageId: message.id, postedAt: new Date(message.createdTimestamp).toISOString()
      };
      await save(pendingState);
      pendingState = null;
      logger.info(`[Make10] ${recovered ? "Recovered" : "Announced"} ${data.date} in channel ${channelId}.`);
      return { status: recovered ? "recovered" : "sent" };
    } catch (error) {
      warn("failure", `${error.message}; no new day marked announced. Will retry on a later tick.`);
      return { status: "error" };
    } finally {
      busy = false;
    }
  }
  return { enabled, run };
}

function startMake10Scheduler(client, options = {}) {
  if (instances.has(client)) return instances.get(client);
  const runner = createRunner(client, options);
  instances.set(client, runner);
  if (runner.enabled) {
    runner.initialCheck = runner.run();
    runner.timer = (options.setInterval || setInterval)(() => { void runner.run(); }, 60000);
  }
  return runner;
}

module.exports = { API_URL, STATE_PATH, sydneyTime, validatePuzzle, fetchDaily, formatAnnouncement,
  isDue, findAnnouncement, readState, writeState, createRunner, startMake10Scheduler };
