# Arc, the Xenon Discord bot: setting it up

Arc normally runs inside the Xenon desktop app. The optional [standalone service](#standalone-service) can keep schedules running on another host. You control desktop Arc from
the **Bot** page of the site (your account menu, or Admin > Open bot panel). Only the owner account sees it.

## 1. Make the bot on Discord (once)

1. Go to https://discord.com/developers/applications and press **New Application**. Name it `Arc`, accept, **Create**.
   (A separate app from the "Xenon" one used for "Continue with Discord" keeps the two apart.)
2. **General Information**: give it Arc's picture (`desktop/bot/arc-avatar.png`) and a short description, such as
   "The Xenon community bot". (Once Arc is connected, the panel's **Give Arc its name and picture** button sets the
   bot's own name and picture too.)
3. **Bot** in the left menu:
   - Set the **Username** to `Arc` and the same picture (or let the panel's button do it).
   - Under **Privileged Gateway Intents**, switch on **Server Members Intent** (lets Arc list and manage members).
     Also switch on **Message Content Intent** if you want to read other people's messages in the panel and use
     the console's message tools fully (Arc works without it; Arc's own messages always show). Presence is not needed.
   - Switch **Public Bot** off, so only you can add Arc to servers.
   - Press **Reset Token**, confirm, and **Copy** the token. Treat it like a password: anyone with it controls the bot.

## 2. Make the server (once)

In Discord, press **+** in the server list, **Create My Own**, **For me and my friends**, name it `Xenon`.

## 3. Connect Arc

1. Open the **Xenon desktop app** (update to 2.7.1 or later), sign in, open your account menu and choose **Bot**.
2. Paste the token and press **Save and connect**. It is kept encrypted on this computer only.
3. Press **Add Arc to a server** and choose your server. The invitation requests basic channel and messaging access. Grant **Manage Roles** for role tools. Assign moderation or server setup permissions separately for the features you use. Back in the panel, pick the server.

## 4. Build the server

- **Set up** builds everything: roles, the START HERE, COMMUNITY, XENON, MINECRAFT and STAFF categories and their
  channels, the right permissions, the welcome/rules/FAQ posts, Community, the welcome screen, onboarding (new members
  pick their courses and pings) and the server icon. Watch it in the temporary channel at the top, or in Activity.
- **Nuke** deletes every channel and role first (type the server's name to confirm). A copy of the roles and channels
  is saved in the app's data folder (`arc-backups`) first; messages cannot be saved or brought back.
- **Nuke and rebuild** does both.

Arc can only delete or change roles below its own. In a brand-new server that is all of them. If you add roles by hand
later, keep Arc above the roles it should manage and below staff roles.

Afterwards, give yourself the **👑 Owner** role in the panel's Members list.

## 5. Announcements

Run `supabase/announcements.sql` once in the Supabase SQL Editor. Then write announcements in the panel: each one goes
on the site's Announcements page and, while Arc is connected, in the server's #announcements channel (pinging the
📣 Announcements role if you tick it).

## Slash commands in Discord

- `/xenon`: anyone; what Xenon is and where to start.
- `/arc setup`, `/arc nuke`, `/arc rebuild`: the server's owner only (nuke and rebuild ask for the server's name).

## The console (desktop app 2.7.0)

The Bot page is laid out like a developer console:

- **Left: the server's channels**, folded by category. **+ Channel** and **+ Category** make new ones: type a name and
  pick an emoji, and it comes out in the server's own style (`💬┃name` for text, `📁 NAME` for a category). The `+` on a
  category adds a channel inside it; the sliders open the category's settings.
- **Middle: what you opened.** A channel has *Messages* (read, pin, react, delete, clear the last few, and post as Arc:
  a message, an embed, a poll, or **files**, each with its own name and description, up to 10 files and 10 MB),
  *Settings* (name, topic, slow mode, age-restricted, category, lock, hide, sync, move, copy, delete), *Permissions*
  (allow / neutral / deny per role) and *Invites*.
- **Right: members and roles.** A member: roles, nickname, a DM from Arc, voice (move, mute, deafen, disconnect),
  time-out, kick, ban. A role: name, colour, shown separately, mentionable, its place, permissions, give to everyone.
- **Tools along the top:** *Server* (stats, name, description, icon and banner, safety settings, emergency lockdown,
  backup), *Moderation* (AutoMod filters for words, spam and mentions, the audit log, bans), *Automations* (welcome
  and goodbye messages, roles on join, button role pickers, your own slash commands, scheduled and repeating
  messages, Arc's status), *Emoji & events*, *Announcements*, *Build* (set up, nuke, rebuild) and *Connection*.
- **Bottom: the console.** Everything Arc does, as it happens, and a command line. Type `help` for the commands
  (`send #general hi`, `purge #memes 20`, `lock #general`, `create channel news 📰 in COMMUNITY`, `timeout @name 10`,
  `schedule #general 2026-12-01 18:00 Study time!`, …). Up and Down go back through earlier commands. Commands that destroy
  something (`delete`, `kick`, `ban`) need `--yes` at the end.

## Earned roles

Use the updated desktop app and site together. The owner controls this per server in **Automations → Earned roles**. The default is off.

1. Create a decorative role below Arc. Leave permissions empty and avoid channel overrides. Choose a separate role from automatic joins or buttons.
2. Enable opt-in. Each member runs `/xenon` and chooses **Opt in to earned roles**. The private reply explains the link. Verify ownership of the Xenon account separately. Names are never matched automatically.
3. Select a consenting Discord ID and the verified Xenon account, then confirm the link. Choose a publicly earned achievement or course certificate and a role. Secret achievements stay private. Certificates require an issuance record even if progress is 100%.
4. **Refresh and preview** checks membership and progress. **Grant roles** adds only the reviewed matches. A preview expires after two minutes. Review again after an interrupted sync. Already-held roles are skipped.

Member IDs, linked account IDs and rules stay in local settings. Arc does not store names, signatures, certificate numbers or full learner records. Profile awards are self-reported, so use these roles for recognition only. Sync is owner-initiated in the panel. The standalone service has no Xenon account credentials.

Members can opt out through `/xenon`. Leaving the server also clears their link when Arc receives the leave event. Enable Server Members Intent for reliable updates. Disabling earned roles clears links, opt-ins and rules on this server. A moderator can remove previously granted roles.

## Delivery and moderation

Scheduled text has pings disabled. Arc checks every 30 seconds. Daily and weekly repeats keep the same UTC time. A missed series sends once on reconnection. Transient failures retry after 1, 5 and 15 minutes, then pause. Missing channels and permission errors pause immediately. Check whether an unconfirmed message already arrived before retrying. Choose a replacement channel if needed. Long outages can result in duplicate deliveries.

Arc checks role order, guild privileges and channel overrides before giving joining and self-service roles. Review filter terms, alerts and timeouts under Moderation.

## Standalone service

The Node launcher ships in the source checkout. Use a supported Node 22 release compatible with the desktop dependencies. Install with `npm ci --omit=dev` in `desktop`. The service uses the existing discord.js dependency. It has no HTTP listener.

1. Stop the desktop bot. Run one process per bot and schedule. Use a private directory outside the checkout and separate from Electron's settings. Restrict access to the service account.
2. Create `arc.json` there. Replace the sample IDs and choose a future UTC time. An empty schedule array is also valid.

```json
{
  "guildId": "100000000000000001",
  "auto": {
    "100000000000000001": {
      "schedule": [
        {
          "id": "weekly-check-in",
          "channelId": "100000000000000002",
          "content": "What did you build this week?",
          "at": "2030-01-07T18:00:00.000Z",
          "repeat": "weekly"
        }
      ]
    }
  }
}
```

3. To migrate settings, copy only the selected `guildId` and matching `auto[guildId]` while stopped. Ensure a schedule array exists. The launcher rejects a stored token or multiple servers.
4. Set `ARC_GUILD_ID` and an absolute `ARC_DATA_DIR` in the service manager. Run `node desktop/arc-headless.cjs --check` from the repository root to validate the configuration offline.
5. Supply `ARC_TOKEN` through the protected service environment. Keep it out of command lines, logs and files. Start with `node desktop/arc-headless.cjs --run`. The bot must already belong to this server. Register commands in the desktop app first if needed. The service cannot set up or reset the server.
6. Stop via SIGINT or SIGTERM. Schedule changes and consent are saved locally. Desktop and service settings do not sync automatically. Stop before copying changes between hosts. After a crash, verify the process is gone before clearing a stale `.arc-service.lock`.

## Offline checks

Run `node tools/arc-operations-selftest.cjs` for consent, permissions, previews, scheduler retries and service isolation. Run `node tools/admin-insights-selftest.cjs` for the admin report. Neither check connects to Discord.
