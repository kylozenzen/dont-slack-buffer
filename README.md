# dont-slack-buffer

A Slack bot for solo creators and freelancers who run social on Buffer. When something worth posting lands in Slack, like a client's photos, a launch date or a good idea, you can get it into Buffer without downloading and re-uploading anything.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/kylozenzen/dont-slack-buffer)

**Two ways to use it**

- **Add to Slack (easiest).** If someone runs a shared copy, you click *Add to Slack*, sign in to Buffer, and you're done. No Netlify, no API keys. Running that shared copy is covered in [HOSTING.md](HOSTING.md).
- **Run your own copy (advanced).** Deploy it to your own Netlify with the button above. Your Slack messages and Buffer key never touch anyone else's server, and you get comment alerts (they need a personal Buffer API key). Free on Netlify's free plan. Steps below.

## What it does

| In Slack | What happens |
|---|---|
| React **📌** to any message | It's saved to Buffer Ideas with its photos/video/PDF. The bot adds ✅ when it's done. |
| `/buffer` | A form where you upload files straight to Buffer. Nothing gets posted in the channel. |
| `/buffer your idea here` | Saves a text idea right away. Use `/buffer acme your idea` to pick a client. |
| `/buffer last` | Saves the newest file you posted in that channel. |
| **⋯ → Send to Buffer** on a message | Same as 📌, but you can edit the title, date and platforms first. |
| `/retainer` | Posts delivered vs. promised this month, per client. `/retainer acme recap` gives an invoice-ready list. |
| `/buffer setup` | Choose which Slack channel gets **new comments on your social posts**, with a default plus one per Buffer account if you like. |
| `/buffer comments here` | Quick version: send comments to this channel. `/buffer comments off` stops them. *(Own copy only, for now.)* |
| `/buffer clients` · `/buffer client add` | *(Shared bot)* Set up clients right in Slack: their Slack channels, Buffer channels or tag, and posts per month. |
| `/buffer connect` · `/buffer org` | *(Shared bot)* Connect or reconnect Buffer, and pick which Buffer organization to use. |

Ideas are tagged by client (based on the Slack channel) and link back to the original Slack message.

**Comments:** every 5 minutes the bot checks Buffer for new comments and posts each as a card (who, which network, the comment, which post, a link, and Buffer's suggested reply). This uses Buffer's engagement API, which is marked experimental, so Buffer may change it. Comments only appear for networks and plans where Buffer itself shows them in its Community tab.

---

## Run your own copy (about 15 minutes, all in the browser)

1. **Click "Deploy to Netlify"** above. Netlify copies this project to your GitHub and asks for:
   - `BUFFER_API_KEY`: create one at publish.buffer.com/settings/api.
   - `CHECK_KEY`: make up a password (letters and numbers) for your setup check page.
2. **Open your new site** (`https://your-site.netlify.app`). It's a setup page with your own links filled in:
   - **Create the Slack app** with one button (the manifest is filled in for your site), then install it to your workspace.
   - Copy the **Bot User OAuth Token** and **Signing Secret** into Netlify as `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET`, then trigger a deploy.
   - **Run the check.** It confirms Slack, Buffer and your clients are all connected.
3. **In Slack**, run `/invite @Solo Kit` in a channel and react 📌 to something.

The setup page is a live checklist: it tests each step (Buffer key, Slack token, Slack app permissions, Slack reaching the bot) and ticks it off while you work, with links straight to your own Slack app's pages. It never shows your keys or tokens.

## Your clients (`clients.json`)

Out of the box there's one client, "My own brand", which covers every channel in your Buffer. To add clients, open `clients.json` **in your GitHub copy**, click the pencil, edit, and commit. Netlify redeploys on its own.

```json
{
  "timezone": "America/Chicago",
  "reaction": "pushpin",
  "defaultClient": "me",
  "clients": {
    "me": { "name": "My own brand", "bufferChannelIds": "all" },
    "acme": {
      "name": "Acme Coffee",
      "slackChannels": ["C0123ABCDEF"],
      "bufferTag": "Acme",
      "postsPerMonth": 12
    }
  }
}
```

| Field | What it's for |
|---|---|
| `timezone` | Your time zone, used for month boundaries in `/retainer` and planned dates. Use an IANA name like `America/New_York` or `Europe/London`. |
| `reaction` | Which emoji saves to Buffer. Default `pushpin` (📌), or a custom emoji's name. |
| `defaultClient` | Used when you save from a channel that isn't linked to any client. |
| `allowedUsers` | Optional list of Slack user IDs who can use the bot. Leave it out and **every full member of your workspace** can. People from other companies in shared channels, guests and bots never can. |
| `allowGuests` | `true` lets guest accounts use the bot too. Off by default. |
| client key (`"acme"`) | What you type in `/retainer acme` or `/buffer acme …`. Lowercase letters, numbers and dashes. |
| `slackChannels` | Slack channel IDs for this client. In Slack, click the channel name; the ID is at the bottom of the About tab. |
| `bufferTag` | The Buffer tag for this client's posts and ideas. |
| `bufferChannelIds` | This client's Buffer channel IDs, or `"all"`. |
| `postsPerMonth` | Retainer target. Leave it out to just see counts. |

More examples are in `clients.example.json`.

## Settings (Netlify → Site configuration → Environment variables)

| Key | Needed? | What |
|---|---|---|
| `BUFFER_API_KEY` | yes | Your Buffer API key |
| `SLACK_BOT_TOKEN` | yes | Slack app → OAuth & Permissions → Bot User OAuth Token (`xoxb-…`) |
| `SLACK_SIGNING_SECRET` | yes | Slack app → Basic Information → Signing Secret |
| `CHECK_KEY` | optional | Password for `/check?key=…` |
| `BUFFER_ORG_ID` | only if your Buffer login has several organizations | The check page lists them with their IDs |
| `CLIENTS_JSON` | optional | Paste a client list here instead of editing `clients.json` |

After changing a setting, go to **Deploys → Trigger deploy**. Settings only apply after a deploy.

## Something not working?

| What you see | Fix |
|---|---|
| "I can't read that channel yet" | Run `/invite @Solo Kit` in that channel. |
| "Buffer rejected the API key" | Make a new key at publish.buffer.com/settings/api, update `BUFFER_API_KEY` in Netlify, trigger a deploy. |
| "This Buffer key isn't allowed to upload files" | Your key is missing file (asset) access. Make a new key that includes it. |
| "This channel isn't linked to a client" | Add the channel ID to a client in `clients.json`, set `defaultClient`, or use `/buffer client-name …`. |
| `/buffer` or 📌 does nothing at all | In your Slack app, open **App Manifest**, paste the manifest from your setup page, save, and reinstall if asked. |
| "only works for members" | That person is a guest or from another company. See `allowGuests` / `allowedUsers`. |
| No comment cards showing up | Run `/buffer comments` to see if alerts are on and where they go. Only comments posted *after* you switched alerts on appear. The check page shows whether Buffer is returning comments at all. |
| "I couldn't post in" a channel | It's private: run `/invite @Solo Kit` there. |
| Anything else | Check Netlify → Logs → Functions → slack, and run `/check?key=…`. |

To test every feature once, follow `TESTING.md`.

## Good to know

- **Bot access.** It can only read channels it's been invited to (`/invite @Solo Kit`).
- **Timing.** Slack needs an answer within 3 seconds. The bot answers right away, then finishes uploads in the background, and Netlify allows up to 30 seconds for that. Photos, PDFs and short clips are fine. Files you upload in the `/buffer` form are capped at 10 MB each by Slack, so for a bigger video, post it in a channel and react 📌.
- **What counts as a post.** `/retainer` counts Buffer posts, so one update sent to three networks counts as three. Failed posts are flagged and not counted.
- **Updating your copy.** Your GitHub copy doesn't update itself. To get new features, use GitHub's "Sync fork" if you forked it, or redeploy from this repo.
- **Testing.** It's tested with mocked Slack and Buffer, and the 96 tests run on every deploy, so a broken edit to `clients.json` won't go live. See `TESTING.md` for the live checklist.
- **Reliability.** If Slack resends an event, the bot uses Netlify's built-in storage to make sure a save is never lost or doubled.
- **Logs.** If something fails, look in Netlify → **Logs → Functions → slack**.

## Files
```
netlify/functions/slack.mjs  Slack's endpoint (/slack): checks the signature, replies, then does the work
netlify/functions/setup.mjs  The guided setup page (/)
netlify/functions/status.mjs Live setup checks behind the page (/status)
netlify/functions/check.mjs  /check?key=… setup report
netlify/functions/comments-check.mjs  Every 5 minutes: new comments → Slack
netlify/functions/slack-install.mjs   Shared bot: Add to Slack (/slack/install, /slack/oauth)
netlify/functions/buffer-connect.mjs  Shared bot: Connect Buffer (/buffer/connect, /buffer/callback)
netlify/functions/privacy.mjs         Privacy page (/privacy)
src/slack-entry.js           Finds the workspace for each Slack request (shared bot) or uses env vars (own copy)
src/tenant.js, src/hosted.js Per-workspace tools, and the shared bot's extra commands + client form
src/web.js, src/pages.js     Install / connect flows and the public pages
src/buffer-oauth.js          Buffer sign-in and token refresh
src/crypto.js, src/installations.js  Token encryption and per-workspace records
src/router.js                What happens for each kind of Slack request
src/commands.js              /buffer
src/reactions.js             📌 reactions
src/comments.js              Comment checker + comment cards
src/settings.js              Settings chosen in Slack (stored in Netlify Blobs)
src/setup-modal.js           The /buffer setup form
src/catcher.js               Send to Buffer form, Slack → plain text, file download/upload, idea
src/retainer.js              /retainer
src/buffer.js                Buffer API client (GraphQL + uploads)
src/manifest.js              The Slack app definition (manifest.json is generated from it)
clients.json                 Your clients
```
