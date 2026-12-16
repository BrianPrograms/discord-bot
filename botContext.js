const DIRECT_WINDOW = 5 * 60_000;
const CASUAL_WINDOW = 2 * 60_000;
const CACHE_LIMIT = 5;
const DISCUSSION_LIMIT = 8;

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

function asksAboutBotOutput(text) {
  return /\bbots?\b/.test(text) &&
    /\b(messages?|msgs?|embeds?|posts?|posted|said|say|sent|send|wrote|output|results?|repl(?:y|ies|ied)|responses?|see|read|show)\b/.test(text);
}

function refersToPreviousMessage(text) {
  return /\b(?:see|read|saw|understand|explain) (?:this|that|it)$/.test(text) ||
    /\b(?:(?:last|previous|above) (?:message|msg|embed)|(?:message|msg|embed) (?:above|before))\b/.test(text);
}

function matchingResults(source, recent, terms) {
  const named = recent.filter(row =>
    source.text.includes(`<@${row.user}>`) || source.text.includes(`<@!${row.user}>`) ||
    words([row.name, row.username].join(' ')).some(word => terms.has(word)));
  const candidates = named.length ? named : recent;
  const scores = candidates.map(row => new Set(words(row.text).filter(word => terms.has(word))).size);
  const best = Math.max(...scores);
  if (best || named.length) return candidates.filter((_, i) => scores[i] === best);
  return [];
}

function continuesDiscussion(text, tokens, previousTokens) {
  if (tokens.length > 12) return false;
  if (/\b(?:rigged|lucky|luck|unfair|rare|odds|chances|worth|deserved|unreal|wild|jealous|robbed|congrats|surely not|same here)\b/.test(text)) return true;
  if (/^(?:this|that) (?:guy|one|dude|man|thing)\b|^(?:he|she|they|it|that|this) (?:is|was|got|gets|has|always|never|really|just)\b/.test(text)) return true;
  if (/\b(?:that|this|it|him|her|them|those|these)$/.test(text)) return true;
  // Repeating an addressee or mention alone is weak evidence of a shared topic.
  return tokens.some((word, i) => word.length >= 4 && !common.has(word) && !/^\d+$/.test(word) &&
    previousTokens.includes(word) && (i !== 0 || word !== previousTokens[0]));
}

function isReaction(turn, text, tokens) {
  if (refersToPreviousMessage(text)) return true;
  const resultComment = /\b(?:this|that) (?:song|track|roll|result|pull|score|drop|win|loss|pick|one)\b/.test(text);
  return tokens.length <= 7 && (resultComment || reaction.test(turn.text) || followUp.test(turn.text)) &&
    !/\bthoughts (?:on|about) (?!this\b|that\b)/i.test(turn.text);
}

class BotContext {
  constructor(now, extractImages) {
    this.now = now;
    this.extractImages = extractImages;
    this.channels = new Map();
  }

  recent(channelId) {
    const cutoff = this.now() - DIRECT_WINDOW;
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
    if (!message.guild || message.createdTimestamp < this.now() - DIRECT_WINDOW) return;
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

  select(channelId, history, sourceId, reference, direct = false) {
    // A fetched reply can be older than the cache. Use it for this turn only.
    if (reference?.channel.id === channelId) {
      const row = botRow(reference, this.extractImages);
      return row ? [{ ...row, discussionMatch: true }] : [];
    }
    const index = history.findIndex(row => row.id === sourceId);
    const source = history[index];
    if (!source || source.bot) return [];
    const cached = this.recent(channelId).filter(row => row.at <= source.at);
    if (source.replyTo) {
      const exact = cached.find(row => row.id === source.replyTo);
      if (exact) return [{ ...exact, discussionMatch: true }];
      // Never stand in for a deleted or inaccessible reference with another result.
      if (!history.some(row => row.id === source.replyTo)) return [];
    }
    const cutoff = this.now() - (direct ? DIRECT_WINDOW : CASUAL_WINDOW);
    const limit = direct ? 3 : 2;
    const recent = cached.filter(row => row.at >= cutoff).slice(-limit);
    if (!recent.length) return [];
    const matches = this.discussionMatches(history, index, recent);
    return recent.map(row => ({ ...row, discussionMatch: matches.includes(row) }));
  }

  discussionMatches(history, index, recent) {
    // Reconstruct the discussion only when generating a response. A message we
    // skipped can establish the subject, but our own responses never establish it.
    let start = index;
    let humans = 1;
    while (start > 0 && humans < DISCUSSION_LIMIT && !history[start - 1].chainBreakAfter) {
      start--;
      if (!history[start].bot) humans++;
    }
    const linked = new Map();
    let active = [];
    let previousTokens = [];
    for (let i = start; i <= index; i++) {
      const turn = history[i];
      if (turn.bot) continue;
      const available = recent.filter(row => row.at <= turn.at);
      if (!available.length) continue;
      const latest = available.at(-1);
      const newResult = i === 0 || latest.at > history[i - 1].at;
      const tokens = words(turn.text);
      const text = tokens.join(' ');
      const terms = new Set(tokens.filter(word => word.length >= 3 && !common.has(word)));
      const exact = available.find(row => row.id === turn.replyTo);
      if (exact) {
        active = [exact];
      } else if (turn.replyTo && !history.some(row => row.id === turn.replyTo)) {
        // Never substitute a different result for an inaccessible reference.
        active = [];
      } else {
        const matches = matchingResults(turn, available, terms);
        if (matches.length) active = matches;
        else if (asksAboutBotOutput(text)) active = available;
        else if (/\b(?:anyways?|btw|unrelated|by the way|changing topics?)\b/.test(text)) active = [];
        else if (turn.replyTo) active = linked.get(turn.replyTo) || [];
        else if (isReaction(turn, text, tokens)) {
          if (newResult) active = [latest];
        } else if (!continuesDiscussion(text, tokens, previousTokens)) active = [];
      }
      if (active.length) linked.set(turn.id, active);
      previousTokens = tokens;
    }
    return active;
  }
}

module.exports = { BotContext, botText };
