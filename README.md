# Slack Solo Kit (working name)

Two Slack tools for solo creators who run client social on Buffer.

**Send to Buffer** (message shortcut). Use it on any message, like a client dropping photos with "we launch Friday". You get a short form:
the client is pre-picked from the channel, the title and notes are filled in from the message, and you choose which files to attach.
When you save, the files go up to Buffer and a Buffer **Idea** is created, tagged for that client, with a link back to the Slack message.
You get a private receipt in the channel.

**/retainer** (slash command). Shows posts delivered vs. promised this month.

```
/retainer                  every client, this month
/retainer acme             one client
/retainer acme recap       invoice-ready list of what went out
/retainer acme recap last  same, for last month
```

Each client gets one status:

| Status | Meaning |
|---|---|
| ✅ Delivered | Target hit |
| 🟢 Covered | Everything else is scheduled |
| 🟡 On pace | Within one post of where you should be, with *N still to schedule* |
| 🔴 Behind | More than one post behind pace |

Runs on Bolt for JavaScript in Socket Mode, so you don't need a public URL or server to try it.

---

## Quick start in the browser (GitHub Codespaces)
1. On this repo's page: **Code → Codespaces → Create codespace on main**.
2. Wait for the setup to finish. It installs everything and opens `.env` and `clients.json` for you.
3. Fill those two files in (steps 1–3 below explain where each value comes from).
4. In the terminal at the bottom, run `npm run check` and then `npm start`.

The bot runs only while the codespace is open. After a stretch of inactivity it stops. Reopen it and run `npm start` again.

## Setup (about 15 minutes)

### 1. Create the Slack app
1. Go to api.slack.com/apps → **Create New App** → **From an app manifest**. Pick your workspace, then paste `manifest.json`.
2. **Basic Information → App-Level Tokens** → generate a token with the `connections:write` scope. That's your `SLACK_APP_TOKEN` (`xapp-…`).
3. **Install App** → install to your workspace. Copy the **Bot User OAuth Token**. That's your `SLACK_BOT_TOKEN` (`xoxb-…`).

### 2. Get a Buffer API key
1. At publish.buffer.com/settings/api, create a key that can read posts and tags, write ideas, and write assets. File uploads need `assets:write`.
2. Get your organization ID. If you already use it elsewhere, use the same ID.

### 3. Configure
```bash
cp .env.example .env              # paste the tokens + Buffer key/org ID
cp clients.example.json clients.json
npm install
```
In `clients.json`, add one entry per client:

| Field | What it's for |
|---|---|
| key (`"acme"`) | What you type after `/retainer`. Lowercase letters, numbers and dashes. |
| `slackChannels` | Channel IDs that pre-select this client. To find one, open the channel → name at top → ID at the bottom. |
| `bufferTag` | Name of the Buffer tag you put on this client's posts and ideas. Not case-sensitive. |
| `bufferChannelIds` | Use these instead of a tag, or with one, when a client has their own Buffer channels. Both together means "tagged AND on these channels". |
| `postsPerMonth` | The retainer target. Leave it out to just see counts. |

### 4. Check, then run
```bash
npm run check   # confirms the Buffer key works and every client's tag/channel resolves
npm start
```

### 5. Use it
- Invite the bot to each client channel (`/invite @Solo Kit`). Without that it can't download files from there.
- On any message, open **⋯ → Send to Buffer**. If it isn't listed, find it under "More message shortcuts".

---

## Good to know
- **Testing so far.** Field names come from Buffer's public API reference. The test suite (`npm test`, 30 tests) uses mocked Slack and Buffer, so it hasn't run against a live account yet. Run `npm run check` first; it reads real data and changes nothing.
- **Slack Connect channels.** Some client orgs don't allow outside apps in shared channels. If the bot can't be added, forward the message into one of your own channels and run Send to Buffer there.
- **What counts as a post.** `/retainer` counts Buffer posts. One update sent to three networks counts as three. Failed posts are flagged and not counted.
- **Files.** Images (10 MB), GIFs (15 MB), videos and PDFs (up to 100 MB here). Anything else is listed as skipped in the form. Buffer deletes uploaded files that aren't attached within 7 days, but this attaches them right away.
- **Plan limits.** If your Buffer plan caps ideas, the receipt shows Buffer's message. If tags aren't on your plan, use `bufferChannelIds`.

## Files
```
src/app.js       Slack wiring (shortcut, modal, /retainer)
src/catcher.js   Send to Buffer: form, Slack→plain text, file download/upload, idea
src/retainer.js  /retainer: month filter, pace math, status + recap messages
src/buffer.js    Buffer GraphQL + uploads client
src/dates.js     Time-zone-aware month ranges (handles DST)
src/check.js     npm run check
```
