require("dotenv").config();
const { Client, GatewayIntentBits } = require("discord.js");
const { fetchDaily, formatAnnouncement, sydneyTime, readState, isDue, createRunner } = require("../make10Announcement");

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => !["--send", "--ignore-time"].includes(arg))) {
    throw new Error("Usage: npm run make10:check -- [--send] [--ignore-time]");
  }
  const ignoreTime = args.includes("--ignore-time");
  if (!args.includes("--send")) {
    const data = await fetchDaily();
    const now = new Date();
    const state = await readState();
    console.log("PREVIEW ONLY — no Discord login, message, or state write.");
    console.log(formatAnnouncement(data));
    console.log({ sydney: sydneyTime(now), apiMatchesToday: data.date === sydneyTime(now).date,
      due: isDue(now, state, process.env.MAKE10_CHANNEL_ID, ignoreTime) });
    return;
  }
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const runner = createRunner(client);
  if (!runner.enabled) { process.exitCode = 1; return; }
  try {
    const ready = new Promise(resolve => client.once("ready", resolve));
    await client.login(process.env.DISCORD_BOT_TOKEN);
    await ready;
    const result = await runner.run({ ignoreTime });
    console.log(result);
    if (result.status === "error") process.exitCode = 1;
  } finally {
    client.destroy();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
