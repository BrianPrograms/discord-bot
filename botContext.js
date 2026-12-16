const WINDOW = 5 * 60_000;
const CACHE_LIMIT = 5;
const PROMPT_LIMIT = 3;

function botText(message) {
  const parts = [message.content];
  for (const embed of message.embeds || []) {
    parts.push(embed.author?.name, embed.title, embed.description);
    for (const field of embed.fields || []) parts.push(`${field.name}: ${field.value}`);
    parts.push(embed.footer?.text);
  }
  return parts.filter(Boolean).join('\n').trim().slice(0, 2000);
}

function botRow(message, extractImages) {
  const text = botText(message);
  const images = extractImages(message);
  if (!text && !images.length) return null;
  return {
    id: message.id, user: message.author.id, name: message.member?.displayName || message.author.username,
    username: message.author.username, at: message.createdTimestamp, text, images
  };
}

const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const common = new Set(('the and but for are was were has had have you your they their them who what when where why ' +
  'how can did does this that those these with from about any anyone someone just now here there its his she ' +
  'out all get got some really like one would should could good bad think thoughts bot').split(' '));
const reaction = /\b(wtf|wow|omg|bruh|lmao|lol|yikes|huh|nah|damn|insane|crazy|no way)\b|^\p{Extended_Pictographic}/iu;
const followUp = /\b(thoughts|look at (?:this|that)|what just happened|what do you think|(?:this|that) (?:good|bad|rare)|what(?:'s| is) (?:this|that)|(?:my|that|this|last) (?:roll|result|pull)|what did \w+ (?:get|roll|pull))\b/i;

class BotContext {
  constructor(now, extractImages) {
    this.now = now;
    this.extractImages = extractImages;
    this.channels = new Map();
  }

  recent(channelId) {
    const cutoff = this.now() - WINDOW;
    const rows = (this.channels.get(channelId) || []).filter(row => row.at >= cutoff);
    if (rows.length) this.channels.set(channelId, rows);
    else this.channels.delete(channelId);
    return rows;
  }

  remove(channelId, id) {
    const rows = this.recent(channelId).filter(row => row.id !== id);
    if (rows.length) this.channels.set(channelId, rows);
    else this.channels.delete(channelId);
    return rows;
  }

  record(message) {
    if (!message.guild || message.createdTimestamp < this.now() - WINDOW) return;
    const rows = this.remove(message.channel.id, message.id);
    const row = botRow(message, this.extractImages);
    if (!row) return;
    rows.push(row);
    rows.sort((a, b) => a.at - b.at);
    this.channels.set(message.channel.id, rows.slice(-CACHE_LIMIT));
  }

  async update(message, selfId) {
    if (!message.guild) return;
    if (message.partial) {
      // Only refetch partial edits for messages already in our short-lived buffer.
      if (!this.recent(message.channel.id).some(row => row.id === message.id)) return;
      try { message = await message.fetch(); }
      catch {
        this.remove(message.channel.id, message.id);
        return;
      }
    }
    if (message.author?.bot && message.author.id !== selfId) this.record(message);
  }

  select(channelId, history, sourceId, reference) {
    // A fetched reply can be older than the cache. Use it for this turn only.
    if (reference?.channel.id === channelId) {
      const row = botRow(reference, this.extractImages);
      return row ? [row] : [];
    }
    const index = history.findIndex(row => row.id === sourceId);
    const source = history[index];
    if (!source || source.bot || this.now() - source.at > WINDOW) return [];
    const recent = this.recent(channelId).filter(row => row.at <= source.at);
    if (source.replyTo) return recent.filter(row => row.id === source.replyTo);
    if (!recent.length) return [];

    const tokens = words(source.text);
    const terms = new Set(tokens.filter(word => word.length >= 3 && !common.has(word)));
    const named = recent.filter(row =>
      source.text.includes(`<@${row.user}>`) || source.text.includes(`<@!${row.user}>`) ||
      words([row.name, row.username].join(' ')).some(word => terms.has(word)));
    const candidates = named.length ? named : recent;
    const scores = candidates.map(row => new Set(words(row.text).filter(word => terms.has(word))).size);
    const best = Math.max(...scores);
    if (best || named.length) return candidates.filter((_, i) => scores[i] === best).slice(-PROMPT_LIMIT);

    // A short reaction can refer to the immediately preceding result without naming it.
    const latest = recent.at(-1);
    const previous = history[index - 1];
    if (tokens.length > 7 || /\bthoughts (?:on|about) (?!this\b|that\b)/i.test(source.text)) return [];
    if (!reaction.test(source.text) && !followUp.test(source.text)) return [];
    // Let a short human reaction bridge the result and a follow-up question.
    if (previous && previous.at > latest.at) {
      if (previous.bot || previous.chainBreakAfter || words(previous.text).length > 3 ||
          !reaction.test(previous.text) || history[index - 2]?.at > latest.at) return [];
    }
    return [latest];
  }
}

module.exports = { BotContext, botText };
