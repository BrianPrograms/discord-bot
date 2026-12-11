require("dotenv").config();

const { Client, GatewayIntentBits, Partials } = require("discord.js");
const OpenAI = require("openai");
const axios = require("axios");
const { startMake10Scheduler } = require("./make10Announcement");
const { Conversation } = require("./conversation");

console.log("[Startup] DISCORD_BOT_TOKEN present:", !!process.env.DISCORD_BOT_TOKEN);
console.log("[Startup] OPENAI_API_KEY present:", !!process.env.OPENAI_API_KEY);
console.log("[Startup] SERPAPI_KEY present:", !!process.env.SERPAPI_KEY);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Channel, Partials.Message]
});

const token = process.env.DISCORD_BOT_TOKEN;
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const conversation = new Conversation(client, openai);
conversation.loaded.catch(err => console.error("[Conversation] Could not load memory:", err.message));

client.on("error", function (err) {
  console.error("[Discord client error]", err);
});

client.on("warn", function (info) {
  console.warn("[Discord warning]", info);
});

client.on("shardError", function (err) {
  console.error("[Discord shard error]", err);
});

process.on("unhandledRejection", function (reason) {
  console.error("[Unhandled rejection]", reason);
});

process.on("uncaughtException", function (err) {
  console.error("[Uncaught exception]", err);
});

const sixtySevenTenors = [
  "https://tenor.com/ecUoBs2k3YQ.gif",
  "https://tenor.com/q0WNC9BA9Cr.gif",
  "https://tenor.com/6ztZ4qv7oX.gif",
  "https://tenor.com/t5PGB8YJaQM.gif",
  "https://tenor.com/qHKanqrTdUm.gif",
  "https://tenor.com/ehldEDLdfrF.gif",
  "https://tenor.com/fRF2bMR4rFG.gif",
  "https://tenor.com/uPLqSij9pKo.gif",
  "https://tenor.com/gCKCmFqqO2q.gif",
  "https://tenor.com/d9Asl0NPkvp.gif",
  "https://tenor.com/ldYgbZKRlr4.gif",
  "https://tenor.com/gzNLZCiMWRe.gif",
  "https://tenor.com/qmWsC7lUdfj.gif",
  "https://tenor.com/mMuG95keAmU.gif",
  "https://tenor.com/jx3n6J7zl5i.gif",
  "https://tenor.com/h24pKY5HZ1N.gif",
  "https://tenor.com/g0exGauI9hH.gif",
  "https://tenor.com/cLQYrY4wk9h.gif",
  "https://tenor.com/skEpe7lQI0T.gif",
  "https://tenor.com/ej3ZE5RYKzV.gif",
  "https://tenor.com/oWvtx1fMDEU.gif"
];

const userMemory = {};
const MAX_TURNS = 20;
const SUMMARY_TARGET = 500;

function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function delay(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

function randomDelay(min, max) {
  const low = typeof min === "number" ? min : 700;
  const high = typeof max === "number" ? max : 1800;
  return Math.floor(Math.random() * (high - low + 1)) + low;
}

function humanDelay(text, min, max) {
  const value = typeof text === "string" ? text : "";
  const low = typeof min === "number" ? min : 600;
  const high = typeof max === "number" ? max : 2200;
  const estimated = 500 + value.length * 18;
  return Math.max(low, Math.min(high, estimated));
}

function containsSixtySeven(text) {
  const lower = (text || "").toLowerCase();
  const patterns = [
    /\b67\b/,
    /\b6\s*7\b/,
    /\b6\s*,\s*7\b/,
    /\b6\s*\/\s*7\b/,
    /\b6\s*-\s*7\b/,
    /\b6\s*or\s*7\b/,
    /\b6\s*and\s*7\b/,
    /\bsix\s+seven\b/,
    /\bsix,\s*seven\b/,
    /\bsix\s*-\s*seven\b/,
    /\bsix\s*or\s*seven\b/,
    /\bsix\s*and\s*seven\b/,
    /\bsixty\s+seven\b/,
    /\bsixty-\s*seven\b/,
    /\bsixtyseven\b/,
    /\bsixseven\b/
  ];
  return patterns.some(function (r) {
    return r.test(lower);
  });
}

function isSearchNeeded(text) {
  const normalised = (text || "")
    .trim()
    .toLowerCase()
    .replace(/^[`"'“”‘’\s]+|[`"'“”‘’\s]+$/g, "")
    .replace(/\.$/, "");
  return normalised === "search_needed";
}

async function replyInChunks(message, text, chunkSize) {
  const size = typeof chunkSize === "number" ? chunkSize : 1900;
  for (let i = 0; i < text.length; i += size) {
    await message.channel.send(text.slice(i, i + size));
  }
}

async function summariseConversation(userId) {
  const history = userMemory[userId];
  if (!history || history.length <= MAX_TURNS) return;

  try {
    const summaryPrompt = [
      {
        role: "system",
        content:
          "Summarise the following conversation in under " +
          String(SUMMARY_TARGET) +
          " tokens. Keep important details, tasks, and facts, but remove filler. " +
          "The summary should read like notes to remind the assistant of context."
      },
      { role: "user", content: JSON.stringify(history) }
    ];

    const completion = await openai.chat.completions.create({
      model: "gpt-5",
      messages: summaryPrompt
    });

    const summaryText =
      completion.choices &&
      completion.choices[0] &&
      completion.choices[0].message &&
      completion.choices[0].message.content
        ? completion.choices[0].message.content.trim()
        : "Summary unavailable.";

    const lastFew = history.slice(-5);
    userMemory[userId] = [{ role: "system", content: "Conversation summary: " + summaryText }].concat(lastFew);

    console.log("[Memory] Summarised history for user " + userId);
  } catch (err) {
    console.error("[Memory error]", err);
  }
}

async function serpSearch(query) {
  try {
    const res = await axios.get("https://serpapi.com/search", {
      params: {
        q: query,
        api_key: process.env.SERPAPI_KEY,
        hl: "en",
        gl: "us"
      }
    });

    const results = [];
    if (res.data && res.data.organic_results) {
      for (const r of res.data.organic_results.slice(0, 5)) {
        results.push(r.title + ": " + r.snippet + " (" + r.link + ")");
      }
    }

    return results.join("\n") || "No results found.";
  } catch (err) {
    console.error("[SerpAPI error]", err.response ? err.response.data : err.message);
    return "Error fetching from SerpAPI.";
  }
}

client.once("ready", async function () {
  console.log("[Discord] Client initiated as " + client.user.username);
  console.log("[Discord] Logged in as " + client.user.tag);
  console.log("[Discord] Guild count: " + String(client.guilds.cache.size));
  startMake10Scheduler(client);
  conversation.start();
});

client.on("messageCreate", async function (message) {
  try {
    if (message.author.bot) {
      if (message.author.id === client.user.id) {
        await conversation.loaded;
        conversation.record(message);
      }
      return;
    }

    const content = (message.content || "").trim();
    if (!content) {
      await conversation.context(message);
      return;
    }

    const lower = content.toLowerCase();

    try {
      if (await conversation.handle(message)) return;
    } catch (err) {
      console.error("[Conversation] Reply failed:", err.message);
    }

    if (containsSixtySeven(content)) {
      const tenor = randomItem(sixtySevenTenors);
      await message.channel.sendTyping();
      await delay(randomDelay(800, 1600));
      await message.channel.send(tenor);
      return;
    }

    if (lower === "test") {
      await message.channel.send("Test successful!");
      return;
    }

    if (lower === "!roll") {
      const roll = Math.floor(Math.random() * 6) + 1;
      await message.channel.send("🎲 You rolled a " + String(roll));
      return;
    }

    if (lower.startsWith("!ping")) {
      await message.channel.send("🏓 Pong!");
      return;
    }

    if (lower.startsWith("!echo ")) {
      await message.channel.send(content.slice("!echo ".length));
      return;
    }

    if (lower.startsWith("!ask ")) {
      const userId = message.author.id;
      const userPrompt = content.slice("!ask ".length).trim();

      if (!userPrompt) {
        await message.channel.send("Ask me something like: !ask how do I center a div?");
        return;
      }

      if (!userMemory[userId]) userMemory[userId] = [];
      userMemory[userId].push({ role: "user", content: userPrompt });

      const context = [
        {
          role: "system",
          content:
            "You are a concise, helpful assistant in a Discord server. Keep answers short unless asked for detail. " +
            "If you are missing important or recent information, respond with exactly: search_needed"
        }
      ].concat(userMemory[userId]);

      await message.channel.sendTyping();

      let completion = await openai.chat.completions.create({
        model: "gpt-5",
        messages: context
      });

      let answer =
        completion.choices &&
        completion.choices[0] &&
        completion.choices[0].message &&
        completion.choices[0].message.content
          ? completion.choices[0].message.content
          : "";

      if (isSearchNeeded(answer)) {
        const searchResults = await serpSearch(userPrompt);

        const secondContext = [
          {
            role: "system",
            content:
              "You now have real Google search results. Always use them to answer the user, and include relevant links in your reply. Do NOT reply with search_needed in this turn."
          },
          { role: "system", content: "Web results:\n" + searchResults }
        ].concat(userMemory[userId].slice(-6)).concat([{ role: "user", content: userPrompt }]);

        completion = await openai.chat.completions.create({
          model: "gpt-5",
          messages: secondContext
        });

        answer =
          completion.choices &&
          completion.choices[0] &&
          completion.choices[0].message &&
          completion.choices[0].message.content
            ? completion.choices[0].message.content.trim()
            : "Sorry, I could not find anything.";
      }

      await replyInChunks(message, answer);
      userMemory[userId].push({ role: "assistant", content: answer });

      if (userMemory[userId].length > MAX_TURNS) {
        await summariseConversation(userId);
      }

      return;
    }

  } catch (err) {
    console.error("[messageCreate handler error]", err);
    try {
      await message.channel.send("Oops, I had trouble handling your request.");
    } catch (replyErr) {
      console.error("[Reply failure]", replyErr);
    }
  }
});

client.login(token).then(function () {
  console.log("[Login] client.login() resolved");
}).catch(function (err) {
  console.error("[Login error]", err);
});
