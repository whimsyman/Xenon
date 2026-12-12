'use strict';

// Only a Discord interaction from the member can establish consent. The owner
// links IDs after verifying identity and confirms a short-lived, add-only plan.
const { randomUUID } = require('node:crypto');
const { selectedGuild, editable, directory } = require('./directory');

function safeRole(g, role, decorative = false) {
  if (!editable(g, role)) return false;
  const allowed = new Set(['ViewChannel', 'ReadMessageHistory', 'SendMessages', 'AddReactions', 'Connect', 'Speak',
    'UseVAD', 'UseApplicationCommands', 'UseExternalEmojis', 'UseExternalStickers', 'SendMessagesInThreads']);
  const safe = bits => Array.isArray(bits) && bits.every(p => !decorative && allowed.has(p));
  if (!safe(role.permissions?.toArray?.())) return false;
  for (const channel of g.channels.cache.values()) {
    const overwrite = channel.permissionOverwrites?.cache.get(role.id);
    if (overwrite && (decorative || !safe(overwrite.allow?.toArray?.()))) return false;
  }
  return true;
}

function settings(bot, id) {
  const a = bot.auto(id);
  return a.earned ||= { enabled: false, members: [], links: [], rules: [] };
}

function available(g, a, roleId) {
  return !a.autoroles.includes(roleId) && !a.pickers.some(p => p.roles.includes(roleId))
    && safeRole(g, g.roles.cache.get(roleId), true);
}

function earnedView(bot, g) {
  const a = bot.auto(g.id);
  const data = settings(bot, g.id);
  return {
    ...data,
    memberNames: Object.fromEntries(data.members.map(id => [id, g.members.cache.get(id)?.user?.tag || ''])),
    availableRoles: [...g.roles.cache.keys()].filter(id => available(g, a, id)),
  };
}

function write(bot, guildId, next) {
  const a = bot.auto(guildId), old = a.earned;
  a.earned = next;
  try { bot.save(); } catch (err) { a.earned = old; throw err; }
  bot.earnedPreview = null;
  bot.emit({ type: 'automations', guildId });
}

function withdraw(bot, guildId, memberId) {
  const s = bot.config.auto?.[guildId]?.earned;
  if (!s?.members.includes(memberId)) return;
  write(bot, guildId, { ...s, members: s.members.filter(id => id !== memberId), links: s.links.filter(l => l.memberId !== memberId) });
}

async function consent(bot, i) {
  const s = bot.config.auto?.[i.guild?.id]?.earned;
  const memberId = i.user.id;
  if (!s?.enabled || i.user.bot) return i.reply({ content: 'Earned roles are currently disabled.', ephemeral: true });
  const join = i.customId === 'arc-earn-in';
  if (join && !s.members.includes(memberId)) write(bot, i.guild.id, { ...s, members: [...s.members, memberId] });
  if (!join) withdraw(bot, i.guild.id, memberId);
  return i.reply({ content: join
    ? 'Opted in. Ask the owner to verify your Xenon account. Use /xenon to opt out at any time.'
    : 'Opted out. Your account link was removed. Contact the owner to remove earlier roles.', ephemeral: true });
}

const earnedCalls = {
  async configureEarned({ guildId, action, memberId, userId, target, roleId }) {
    const g = selectedGuild(this, guildId), a = this.auto(g.id);
    const s = settings(this, g.id);
    if (action === 'enable') write(this, g.id, { ...s, enabled: true });
    else if (action === 'disable') write(this, g.id, { enabled: false, members: [], links: [], rules: [] });
    else if (!s.enabled) throw new Error('Enable earned roles first.');
    else if (action === 'link') {
      if (!s.members.includes(memberId)) throw new Error('This Discord member has not opted in.');
      if (typeof userId !== 'string' || !userId || userId.length > 128) throw new Error('Choose a Xenon account.');
      if (s.links.some(l => l.userId === userId || l.memberId === memberId)) throw new Error('This member or account is already linked.');
      const m = await g.members.fetch({ user: memberId, force: true });
      if (m.user.bot || m.id !== memberId || s !== settings(this, g.id) || selectedGuild(this, g.id) !== g) throw new Error('Refresh the member list and try again.');
      write(this, g.id, { ...s, links: [...s.links, { memberId, userId }] });
    } else if (action === 'unlink') write(this, g.id, { ...s, links: s.links.filter(l => l.memberId !== memberId) });
    else if (action === 'rule') {
      if (typeof target !== 'string' || !/^(certificate|award):[\w:.-]{1,140}$/.test(target) || target.startsWith('award:egg:')) throw new Error('Choose a public achievement or certificate.');
      if (!available(g, a, roleId)) throw new Error('Choose a separate role below Arc with no permissions or channel overrides.');
      if (s.rules.some(r => r.roleId === roleId)) throw new Error('That role already has a rule.');
      write(this, g.id, { ...s, rules: [...s.rules, { target, roleId }] });
    } else if (action === 'unrule') write(this, g.id, { ...s, rules: s.rules.filter(r => r.roleId !== roleId) });
    else throw new Error('Unknown role setting.');
    return this.automations();
  },

  async previewEarned({ guildId, records }) {
    const g = selectedGuild(this, guildId), a = this.auto(g.id), s = settings(this, g.id);
    if (!s.enabled || !Array.isArray(records)) throw new Error('Enable earned roles and refresh learner progress.');
    const d = directory(this, g);
    this.earnedPreview = null;
    const evidence = new Map(records.map(r => [r.userId, new Set(r.targets || [])]));
    const rows = [];
    for (const { memberId, userId } of s.links) {
      if (!s.members.includes(memberId)) continue;
      const earned = s.rules.filter(r => evidence.get(userId)?.has(r.target));
      if (!earned.length) continue;
      d.check();
      const m = await g.members.fetch({ user: memberId, force: true }).catch(() => null);
      d.check();
      if (settings(this, g.id) !== s) throw new Error('Consent or settings changed. Preview again.');
      if (m) d.change(m);
      for (const { roleId, target } of earned) {
        const state = !m || m.user.bot ? 'unavailable' : !available(g, a, roleId) ? 'restricted'
          : m.roles.cache.has(roleId) ? 'held' : 'add';
        rows.push({ memberId, userId, roleId, target, state, name: m?.user?.tag || '' });
      }
    }
    const id = randomUUID();
    this.earnedPreview = { id, guild: g, settings: s, expires: Date.now() + 120000, rows: rows.filter(r => r.state === 'add') };
    return { id, rows };
  },

  async applyEarned({ guildId, id }) {
    const g = selectedGuild(this, guildId), a = this.auto(g.id), d = directory(this, g);
    const plan = this.earnedPreview;
    this.earnedPreview = null;
    if (!plan || plan.id !== id || plan.guild !== g || plan.expires < Date.now() || plan.settings !== settings(this, g.id)) {
      throw new Error('The preview expired or settings changed. Preview again.');
    }
    let added = 0, held = 0, failed = 0;
    for (const row of plan.rows) {
      try {
        d.check();
        const m = await g.members.fetch({ user: row.memberId, force: true });
        d.check();
        if (m.user.bot || plan.settings !== settings(this, g.id) || !available(g, a, row.roleId)) { failed++; continue; }
        if (m.roles.cache.has(row.roleId)) { held++; continue; }
        const updated = await m.roles.add(row.roleId, 'Arc: opted-in Xenon role');
        added++;
        d.change(updated);
      } catch { failed++; }
    }
    this.log(`Earned roles: ${added} added, ${held} already held, ${failed} skipped or failed.`, failed ? 'error' : 'info');
    return { added, held, failed };
  },
};

module.exports = { earnedCalls, safeRole, earnedView, consent, withdraw };
