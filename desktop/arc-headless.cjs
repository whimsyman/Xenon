'use strict';

// Opt-in CLI, kept outside the Electron package. No HTTP listener, no desktop
// secrets, no command registration and no server reset/setup actions.
const fs = require('node:fs');
const path = require('node:path');
const { Arc } = require('./bot/arc');

function configuration(env) {
  const guildId = env.ARC_GUILD_ID, dir = env.ARC_DATA_DIR;
  if (!/^\d{15,22}$/.test(guildId || '') || !dir || !path.isAbsolute(dir)) throw new Error('Set ARC_GUILD_ID and an absolute ARC_DATA_DIR.');
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(dir, 'arc.json'), 'utf8')); }
  catch { throw new Error('Create the service arc.json in ARC_DATA_DIR and check its JSON syntax.'); }
  if (!data || Object.hasOwn(data, 'token') || data.guildId !== guildId || Object.keys(data.auto || {}).length !== 1 || !data.auto[guildId]) {
    throw new Error('Use a token-free configuration for exactly the selected server.');
  }
  const settings = data.auto[guildId];
  if (!Array.isArray(settings.schedule) || settings.schedule.some(s => !s || typeof s.id !== 'string' || !s.id ||
    !/^\d{15,22}$/.test(s.channelId) || typeof s.content !== 'string' || !s.content.trim() || s.content.length > 2000 ||
    !Number.isFinite(Date.parse(s.at)) || !['once','daily','weekly'].includes(s.repeat)) ||
    new Set(settings.schedule.map(s => s.id)).size !== settings.schedule.length) {
    throw new Error('Check the schedule array, message IDs, channels, dates and repeat values.');
  }
  return { dir, guildId, data };
}

async function start(env, args) {
  if (args.length !== 1 || !['--run', '--check'].includes(args[0])) {
    console.log('Use --check to validate the service configuration offline or --run to connect.');
    return;
  }
  let config;
  try { config = configuration(env); }
  catch (err) { console.error(err.message); process.exitCode = 1; return; }
  if (args[0] === '--check') { console.log('Service configuration checked offline.'); return; }
  const token = env.ARC_TOKEN?.trim();
  if (!token) { console.error('Supply ARC_TOKEN in the service environment.'); process.exitCode = 1; return; }
  const { dir, guildId, data } = config;
  const lock = path.join(dir, '.arc-service.lock');
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); }
  catch { console.error('Another service may be running. Check the lock file and directory permissions.'); process.exitCode = 1; return; }
  const bot = new Arc({ dir, service: { guildId, token: () => token }, emit: event => {
    if (event.type === 'log' && event.line.level === 'error') console.error('Arc reported an error. Review scheduled items and permissions.');
  } });
  bot.config = data;
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await bot.disconnect();
    while (bot.ticking) await new Promise(resolve => setTimeout(resolve, 50));
    try { fs.unlinkSync(lock); } catch { console.error('Check the service lock after shutdown.'); }
  };
  try {
    await bot.connect();
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    console.log('Arc is online. Member events ' + (bot.membersIntent ? 'enabled.' : 'unavailable.'));
  } catch {
    await shutdown();
    console.error('Arc could not connect. Verify the service token, Discord access and server ID.');
    process.exitCode = 1;
  }
}

module.exports = { configuration, start };
if (require.main === module) start(process.env, process.argv.slice(2)).catch(() => {
  console.error('Arc could not start. Check the service configuration.');
  process.exitCode = 1;
});
