const { randomInt, randomUUID } = require('crypto');

// Simulated bets never touch the wallet or the crash point generator.
function normalizeBots(value) {
  if (!Array.isArray(value) || value.length > 50) throw new Error('Provide up to 50 simulated players.');
  const ids = new Set();
  return value.map(bot => {
    if (!bot || typeof bot.name !== 'string' || !/^[\p{L}\p{N} _.-]{2,24}$/u.test(bot.name.trim()))
      throw new Error('Names must contain 2–24 letters, numbers, spaces, dots, dashes or underscores.');
    const id = typeof bot.id === 'string' && /^[a-f0-9-]{36}$/i.test(bot.id) ? bot.id : randomUUID();
    if (ids.has(id)) throw new Error('Duplicate simulated player ID.');
    ids.add(id);
    const ranges = ['minStake', 'maxStake', 'minExit', 'maxExit'];
    const result = { id, name: bot.name.trim(), enabled: bot.enabled === true };
    for (const key of ranges) {
      const n = Number(bot[key]);
      const min = key.endsWith('Exit') ? 1.01 : 0.01;
      const max = key.endsWith('Exit') ? 1000 : 100000;
      if (!Number.isFinite(n) || n < min || n > max || Math.abs(n * 100 - Math.round(n * 100)) > 1e-7)
        throw new Error('Invalid ' + key + ' range. Use at most two decimal places.');
      result[key] = n;
    }
    if (result.minStake > result.maxStake || result.minExit > result.maxExit)
      throw new Error('Range minimum cannot exceed maximum.');
    return result;
  });
}

function sample(min, max) {
  return randomInt(Math.round(min * 100), Math.round(max * 100) + 1) / 100;
}

function createSimulatedRound(bots) {
  return bots.filter(bot => bot.enabled).map(bot => ({
    name: bot.name, stake: sample(bot.minStake, bot.maxStake),
    target: sample(bot.minExit, bot.maxExit), state: 'live', exit: 0
  }));
}

module.exports = { normalizeBots, createSimulatedRound };
