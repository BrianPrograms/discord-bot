const { createHash, randomUUID } = require('node:crypto');
const { hostname } = require('node:os');
const instance = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

function logDelivery(event, fields = {}) {
  console.info('[Delivery]', JSON.stringify({ at: new Date().toISOString(), instance, event, ...fields }));
}

function createMessageGate({ now = Date.now, ttl = 3600000, maxEntries = 10000 } = {}) {
  const seen = new Map();
  return id => {
    const time = now();
    for (const [key, at] of seen) {
      if (time - at < ttl) break;
      seen.delete(key);
    }
    if (seen.has(id)) return false;
    seen.set(id, time);
    while (seen.size > maxEntries) seen.delete(seen.keys().next().value);
    return true;
  };
}

async function sendTracked(channel, payload, sourceId, kind = 'conversation') {
  const nonce = createHash('sha256').update(`${kind}:${channel.id}:${sourceId}`).digest('hex').slice(0, 24);
  const sent = await channel.send({ ...payload, nonce, enforceNonce: true });
  logDelivery('sent', { kind, channelId: channel.id, sourceId, responseId: sent.id });
  return sent;
}

module.exports = { createMessageGate, sendTracked, logDelivery };
