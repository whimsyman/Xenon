'use strict';

// One in-memory view per Discord Guild object. Reconnecting creates new
// objects, and switching servers never reuses another server's requests.
const directories = new WeakMap();
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const byId = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
const byRole = (a, b) => b.position - a.position || byId(a.id, b.id);
const byName = (a, b) => collator.compare(a.displayName, b.displayName) || byId(a.id, b.id);
const text = value => String(value || '').normalize('NFKC').toLowerCase().trim();
const usable = m => !!m?.user && !m.partial;
const rolesOf = m => [...m.roles.cache.values()].filter(r => r.id !== m.guild.id).sort(byRole);

function selectedGuild(bot, guildId) {
  const g = bot.guild();
  if (guildId && guildId !== g.id) throw new Error('Pick the server again. The selection changed.');
  return g;
}

function editable(g, role) {
  const me = g.members.me;
  return !!(role && role.id !== g.id && !role.managed && me && role.editable && role.position < me.roles.highest.position);
}

function directory(bot, guild) {
  let d = directories.get(guild);
  if (!d || d.bot !== bot || d.client !== bot.client) {
    d = new Directory(bot, guild);
    directories.set(guild, d);
  }
  return d;
}

class Directory {
  constructor(bot, g) {
    this.bot = bot;
    this.client = bot.client;
    this.g = g;
    this.rows = new Map();
    this.known();
    this.complete = bot.membersIntent && this.rows.size === g.memberCount;
    this.expires = this.complete ? Date.now() + 120000 : 0;
    this.revision = 0;
    this.countsUntil = 0;
    this.lookups = new Map();
  }

  known() {
    for (const m of this.g.members.cache.values()) if (usable(m) && !this.rows.has(m.id)) this.rows.set(m.id, m);
  }

  active() {
    return this.bot.client === this.client && this.bot.ready && this.bot.config.guildId === this.g.id &&
      this.client.guilds.cache.get(this.g.id) === this.g;
  }

  check() {
    if (!this.active()) throw new Error('Pick the server again. The selection changed.');
  }

  // Member events often arrive in groups, especially during bulk role edits.
  notify(members = true) {
    if (!this.active()) return;
    this.peopleChanged ||= members;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const changed = this.peopleChanged;
      this.peopleChanged = false;
      if (!this.active()) return;
      if (changed) this.bot.emit({ type: 'members', guildId: this.g.id });
      this.bot.emit({ type: 'structure', guildId: this.g.id });
    }, 120);
    this.timer.unref?.();
  }

  rolesChanged() {
    this.revision++;
    this.countsUntil = 0;
    this.remote = null;
    this.counts = null;
    this.notify();
  }

  change(member, removed = false) {
    if (!removed && !usable(member)) {
      this.complete = false;
      this.expires = 0;
    } else {
      if (removed) this.rows.delete(member.id);
      else this.rows.set(member.id, member);
      // A join or leave can race an outstanding page of older results.
      this.changes?.set(member.id, removed ? null : member);
    }
    this.sorted = null;
    this.rolesChanged();
  }

  get issue() {
    return this.complete ? '' : !this.bot.membersIntent
      ? 'Only known members are shown. Enable Server Members Intent and reconnect Arc to see everyone.'
      : 'Discord returned an incomplete member list. Refresh to try again.';
  }

  async load(force = false) {
    if (this.loading) return this.loading;
    if (force) {
      this.lookups.clear();
      this.countsUntil = 0;
    }
    if (!this.bot.membersIntent) {
      this.known();
      this.sorted = this.counts = null;
      return;
    }
    if (this.complete && this.rows.size !== this.g.memberCount) {
      this.complete = false;
      this.expires = 0;
    }
    if (!force && this.expires > Date.now()) return;
    this.changes = new Map();
    this.loading = this.readAll().finally(() => { this.loading = this.changes = null; });
    return this.loading;
  }

  async readAll() {
    const g = this.g, rows = new Map();
    let ok = true;
    try {
      // REST pages avoid Discord's gateway member-chunk timeouts. Older
      // discord.js clients can request the entire guild through the gateway.
      if (typeof g.members.list === 'function') {
        let after;
        for (;;) {
          this.check();
          const page = await g.members.list({ limit: 1000, after });
          const previous = after;
          for (const m of page.values()) {
            if (!after || byId(m.id, after) > 0) after = m.id;
            if (usable(m)) rows.set(m.id, m);
          }
          if (!page.size || rows.size >= g.memberCount) break;
          if (after === previous) { ok = false; break; }
        }
      } else {
        for (const m of (await g.members.fetch()).values()) if (usable(m)) rows.set(m.id, m);
      }
    } catch {
      ok = false;
    }
    for (const [id, member] of this.changes) {
      if (member) rows.set(id, member); else rows.delete(id);
    }
    this.complete = ok && rows.size === g.memberCount;
    if (this.complete) this.rows = rows;
    else {
      // Keep cached members available during an outage, without reporting
      // unverified counts as exact or silently dropping successful pages.
      for (const [id, member] of rows) this.rows.set(id, member);
    }
    this.sorted = this.counts = null;
    this.expires = Date.now() + (this.complete ? 120000 : 20000);
    this.lookups.clear();
    this.notify(false);
  }

  // Without the privileged intent, Discord may still allow prefix searches
  // and fetching a single snowflake. Always label those results as partial.
  async find(query) {
    const old = this.lookups.get(query);
    if (old && old.until > Date.now()) return old.request;
    const request = (async () => {
      try {
        const matches = /^\d{15,22}$/.test(query)
          ? [await this.g.members.fetch(query)]
          : (await this.g.members.search({ query, limit: 1000 })).values();
        for (const m of matches) if (usable(m)) this.rows.set(m.id, m);
        this.sorted = this.counts = null;
      } catch {
        // Continue to search known names and IDs locally.
      }
    })();
    this.lookups.set(query, { until: Date.now() + 20000, request });
    if (this.lookups.size > 32) this.lookups.delete(this.lookups.keys().next().value);
    return request;
  }

  list() { return this.sorted ||= [...this.rows.values()].sort(byName); }

  async page(args) {
    const query = text(args.query).slice(0, 100).replace(/^<@!?(\d+)>$/, '$1').replace(/^[@#]/, '');
    await this.load(args.refresh === true);
    this.check();
    if (query && !this.complete) await this.find(query);
    this.check();
    const matches = this.list().filter(m => (!args.roleId || m.roles.cache.has(args.roleId)) &&
      (!query || [m.displayName, m.nickname, m.user.username, m.user.tag, m.user.globalName, m.id].some(s => text(s).includes(query))));
    const offset = Math.max(0, Math.min(matches.length, Math.floor(Number(args.offset) || 0)));
    // Older panels omit the paging arguments. They must still see everyone.
    const limit = args.limit == null ? matches.length : Math.max(1, Math.min(1000, Math.floor(Number(args.limit) || 50)));
    return {
      guildId: this.g.id, membersIntent: this.bot.membersIntent, memberCount: this.g.memberCount,
      total: matches.length, offset, limit, hasMore: offset + limit < matches.length, complete: this.complete, issue: this.issue,
      members: matches.slice(offset, offset + limit).map(m => ({
        id: m.id, name: m.displayName, tag: m.user.tag, avatar: m.displayAvatarURL({ size: 64 }), bot: m.user.bot, owner: m.id === this.g.ownerId,
        joined: m.joinedAt ? m.joinedAt.toISOString() : null, timedOut: !!(m.communicationDisabledUntil && m.communicationDisabledUntil > new Date()),
        roles: rolesOf(m).map(r => r.id),
      })),
    };
  }

  // A single Discord request gives exact role counts even when the member
  // list is restricted. Never derive "0 members" from an empty local cache.
  async fetchCounts() {
    if (this.complete || this.countsUntil > Date.now() || !this.g.roles.fetchMemberCounts) return;
    if (this.counting) return this.counting;
    const revision = this.revision;
    this.counting = this.g.roles.fetchMemberCounts().then(counts => {
      if (revision !== this.revision) return;
      this.remote = counts;
      this.countsUntil = Date.now() + 60000;
      this.notify(false);
    }).catch(() => {
      if (revision === this.revision) { this.remote = null; this.countsUntil = Date.now() + 20000; }
    }).finally(() => {
      this.counting = null;
      // If a role changed during the request, discard the old result and
      // schedule a single fresh structure read after the burst settles.
      if (revision !== this.revision && !this.complete) this.notify(false);
    });
    return this.counting;
  }

  count(id) {
    if (!this.complete && this.countsUntil > Date.now()) {
      const exact = this.remote?.get(id);
      if (Number.isInteger(exact)) return { members: exact, countsComplete: true };
    }
    if (!this.counts) {
      this.counts = new Map();
      for (const m of this.rows.values()) {
        for (const roleId of m.roles.cache.keys()) this.counts.set(roleId, (this.counts.get(roleId) || 0) + 1);
      }
    }
    return { members: this.counts.get(id) || 0, countsComplete: this.complete };
  }

  roleList() {
    // Console callers depend on structure() being synchronous. The fresh
    // counts signal one follow-up structure event when they arrive.
    if (this.active() && !this.loading) {
      if (this.bot.membersIntent && (this.expires <= Date.now() || (this.complete && this.rows.size !== this.g.memberCount))) {
        void this.load();
      } else void this.fetchCounts();
    }
    return [...this.g.roles.cache.values()].filter(r => r.id !== this.g.id).sort(byRole)
      .map(r => ({ id: r.id, name: r.name, color: r.hexColor, hoist: r.hoist, mentionable: r.mentionable,
        managed: r.managed, ...this.count(r.id), admin: r.permissions.has('Administrator'), editable: editable(this.g, r) }));
  }
}

module.exports = { directory, selectedGuild, editable, rolesOf };
