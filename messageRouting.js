function isCommandLike(content, botId) {
  const text = (content || '').trimStart();
  const mention = text.match(/^<@!?([^>]+)>/);
  if (botId && mention?.[1] === botId) return false;
  // Emoji are common conversational reactions, not command prefixes.
  if (/^\p{Extended_Pictographic}/u.test(text)) return false;
  return /^[\p{P}\p{S}]/u.test(text);
}

function isOwnCommand(content) {
  return /^!(?:roll$|ping|echo\s|ask(?:\s|$))/i.test((content || '').trim());
}

module.exports = { isCommandLike, isOwnCommand };
