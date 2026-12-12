'use strict';

const { createHash, randomUUID } = require('node:crypto');
const delays = [60000, 300000, 900000];
const iso = ms => new Date(ms).toISOString();
const sendable = ch => typeof ch?.send === 'function';
const active = (bot, s) => bot.delivering?.has(s);

function problem(err) {
  if (err?.code === 10003 || err?.code === 'CHANNEL') return 'Channel unavailable. Choose a different channel.';
  if (err?.code === 50001 || err?.code === 50013 || err?.status === 403) return 'Missing channel access or Send Messages permission.';
  if (err?.status >= 400 && err.status < 500 && err.status !== 429) return 'Discord declined this message. Review it before retrying.';
  return '';
}

const schedule = {
  async scheduleMessage({ channelId, content, at, repeat }) {
    const g = this.guild(), a = this.auto(g.id), when = new Date(at);
    if (!(when > new Date())) throw new Error('Pick a time in the future.');
    if (!sendable(g.channels.cache.get(channelId))) throw new Error('Pick a text channel.');
    if (typeof content !== 'string' || !content.trim() || content.length > 2000) throw new Error('Write a message of up to 2,000 characters.');
    const entry = { id: randomUUID(), channelId, content, at: when.toISOString(), repeat: ['daily', 'weekly'].includes(repeat) ? repeat : 'once' };
    a.schedule.push(entry);
    try { this.save(); } catch (err) { a.schedule.pop(); throw err; }
    this.log(`Scheduled a message for ${when.toLocaleString()}.`);
    return this.automations();
  },

  async cancelScheduled({ id }) {
    const a = this.auto(), old = a.schedule;
    if (active(this, old.find(s => s.id === id))) throw new Error('This message is already being sent.');
    a.schedule = old.filter(s => s.id !== id);
    try { this.save(); } catch (err) { a.schedule = old; throw err; }
    return this.automations();
  },

  async retryScheduled({ id, channelId }) {
    const g = this.guild(), a = this.auto(g.id);
    const entry = a.schedule.find(s => s.id === id);
    if (!entry?.issue || active(this, entry)) throw new Error('Refresh the queue. This message is no longer waiting for a retry.');
    if (!sendable(g.channels.cache.get(channelId))) throw new Error('Pick an available text channel.');
    const old = { ...entry };
    Object.assign(entry, { channelId, next: iso(Date.now()), attempts: 0, paused: false, issue: 'Retry queued.' });
    try { this.save(); } catch (err) { Object.assign(entry, old); throw err; }
    return this.automations();
  },

  async tick() {
    if (!this.client || !this.ready || this.ticking) return;
    const client = this.client;
    this.ticking = true;
    this.delivering ||= new Set();
    try {
      for (const [guildId, a] of Object.entries(this.config.auto || {})) {
        if (this.service && guildId !== this.service.guildId) continue;
        const guild = client.guilds.cache.get(guildId);
        if (!guild || !Array.isArray(a.schedule)) continue;
        for (const entry of [...a.schedule]) {
          if (!this.ready || this.client !== client) return;
          const now = Date.now();
          if (!a.schedule.includes(entry) || entry.paused || Date.parse(entry.next || entry.at) > now) continue;
          const channel = guild.channels.cache.get(entry.channelId);
          this.delivering.add(entry);
          try {
            if (!sendable(channel) || !Number.isFinite(Date.parse(entry.at))) throw { code: 'CHANNEL' };
            const nonce = createHash('sha256').update(guildId + entry.id + entry.at).digest('hex').slice(0, 24);
            await channel.send({ content: entry.content, allowedMentions: { parse: [] }, nonce, enforceNonce: true });
          } catch (err) {
            const reason = problem(err);
            const attempt = (entry.attempts || 0) + 1;
            entry.attempts = attempt;
            entry.paused = !!reason || attempt > delays.length;
            entry.next = entry.paused ? null : iso(Date.now() + delays[attempt - 1]);
            entry.issue = reason || 'Delivery could not be confirmed.';
            this.log(`Scheduled message ${entry.paused ? 'paused' : 'will retry'}. ${entry.issue}`, 'error');
            this.save();
            this.emit({ type: 'automations', guildId });
            continue;
          } finally { this.delivering.delete(entry); }
          if (!['daily', 'weekly'].includes(entry.repeat)) a.schedule = a.schedule.filter(s => s !== entry);
          else {
            const step = entry.repeat === 'daily' ? 86400000 : 604800000;
            const at = Date.parse(entry.at);
            entry.at = iso(at + Math.max(1, Math.floor((Date.now() - at) / step) + 1) * step);
            delete entry.issue; delete entry.attempts; delete entry.next; delete entry.paused;
          }
          this.save();
          this.log('Sent a scheduled message in ' + channel.name + '.');
          this.emit({ type: 'automations', guildId });
        }
      }
    } finally { this.ticking = false; }
  },
};
module.exports = { schedule };
