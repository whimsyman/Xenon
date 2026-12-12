'use strict';

// Setup stores Discord IDs. On an existing server, only accept an unambiguous
// name, ignoring cosmetic emoji and separators, never "staff-announcements".
const matches = name => String(name).normalize('NFKC').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase() === 'announcements';

function announcementTarget(g, config, types) {
  const channelId = config.channels?.[g.id]?.announcements;
  const roleId = config.roles?.[g.id]?.Announcements;
  const channels = [...g.channels.cache.values()].filter(c => c.type === types.GuildAnnouncement || c.type === types.GuildText);
  const roles = [...g.roles.cache.values()].filter(r => !r.managed && r.id !== g.id);
  const namedChannels = channels.filter(c => matches(c.name));
  const namedRoles = roles.filter(r => matches(r.name));
  const channel = channels.find(c => c.id === channelId) || (namedChannels.length === 1 && namedChannels[0]);
  const role = roles.find(r => r.id === roleId) || (namedRoles.length === 1 && namedRoles[0]);
  const permissions = channel && g.members.me && channel.permissionsFor(g.members.me);
  const issue = !channel ? (namedChannels.length > 1 ? 'Multiple announcement channels found. Give the intended channel a unique announcements name.' : 'Create a text or announcement channel named announcements.')
    : !permissions?.has(['ViewChannel', 'SendMessages', 'EmbedLinks']) ? 'Arc needs View Channel, Send Messages and Embed Links in the announcements channel.' : '';
  const pingIssue = !role ? (namedRoles.length > 1 ? 'Multiple Announcements roles found. Give the intended role a unique name.' : 'Create an Announcements role on this server to notify subscribers.')
    : !role.mentionable && !permissions?.has('MentionEveryone') ? 'Arc cannot mention this role. Check its Mention Everyone permission in the announcements channel.' : '';
  return { channelId: channel?.id, channel: channel?.name, roleId: role?.id, role: role?.name, issue, pingIssue };
}

async function announce({ guildId, channelId, roleId, title, body, url, ping }) {
  const g = this.guild();
  if (guildId && guildId !== g.id) throw new Error('The server changed. Review the destination and try again.');
  const { EmbedBuilder, ChannelType } = require('discord.js');
  const target = announcementTarget(g, this.config, ChannelType);
  const notify = ping === true;
  if (target.issue) throw new Error(target.issue);
  if (notify && target.pingIssue) throw new Error(target.pingIssue);
  if ((channelId && channelId !== target.channelId) || (notify && roleId && roleId !== target.roleId)) {
    throw new Error('The Discord destination changed. Review the channel and role before posting.');
  }
  const channel = g.channels.cache.get(target.channelId);
  const heading = String(title || '').trim().replace(/\*\*([^*]+)\*\*/g, '$1');
  if (!heading) throw new Error('Add an announcement title.');
  const embed = new EmbedBuilder().setTitle(heading.slice(0, 256)).setColor(0x6b9ef7)
    .setFooter({ text: 'Xenon announcements' }).setTimestamp();
  if (String(body || '').trim()) embed.setDescription(String(body).slice(0, 4000));
  if (url) embed.setURL(url);
  const message = await channel.send({
    content: notify ? `<@&${target.roleId}>` : undefined,
    embeds: [embed],
    allowedMentions: { parse: [], roles: notify ? [target.roleId] : [], repliedUser: false },
  });
  // A failed crosspost must never turn an already delivered ping into a retry.
  let warning = '';
  if (channel.type === ChannelType.GuildAnnouncement) {
    try { await message.crosspost(); }
    catch { warning = 'Posted in Discord. Publishing to servers that follow the channel failed.'; }
  }
  this.log(`Posted "${heading}" in ${channel.name}${notify ? ' with @' + target.role : ''}.`);
  if (warning) this.log(warning, 'error');
  return { messageId: message.id, channelId: channel.id, notifiedRoleId: notify ? target.roleId : null, warning };
}

module.exports = { announcementTarget, announce };
