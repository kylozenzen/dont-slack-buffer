# dont-slack-buffer

Two Slack tools for solo creators who run client social on Buffer. It's hosted on Netlify, so it's always on and nothing runs on your computer.

**Send to Buffer** (message shortcut). On any message, like a client dropping photos with "we launch Friday", choose **⋯ → Send to Buffer**.
The form that opens has the client pre-picked from the channel and the title and notes filled in, and you choose which files to attach.
When you save, the files upload to Buffer and a Buffer **Idea** is created, tagged for that client, with a link back to the Slack message.
You get a private receipt in the channel.

**📌 React to save** (fastest). React to any message with 📌 and it goes straight to Buffer Ideas with its photos/files, no form.
The bot adds ✅ when it's saved (or ❌ if it couldn't) and sends you a private note. Reacting 📌 again on a ✅ message does nothing, so you can't double-save.

**/retainer** (slash command). Shows posts delivered vs. promised this month.

```
/retainer                  every client, this month
/retainer acme             one client
/retainer acme recap       invoice-ready list of what went out
/retainer acme recap last  same, for last month
```

---

## Setup (all in the browser, about 20 minutes)

### 1. Deploy to Netlify
1. In Netlify, go to **Add new site → Import an existing project → GitHub** and pick **dont-slack-buffer**.
2. Leave the build settings as they are (`netlify.toml` fills them in), then click **Deploy**.
3. Note your site address, like `something-random.netlify.app`. You can rename it under **Site configuration → Change site name**.

### 2. Create the Slack app
1. Copy `manifest.json`. It already points at https://dontslackbuffer.netlify.app/slack (if you ever rename the site, change both URLs in it).
2. Go to api.slack.com/apps → **Create New App** → **From an app manifest**. Pick your workspace and paste the edited manifest.
   - Already made the app earlier? Open it → **App Manifest**, paste the new one over the old, and save.
3. **Install App → Install to Workspace → Allow.** Copy the **Bot User OAuth Token** (`xoxb-…`).
4. **Basic Information → App Credentials** → copy the **Signing Secret**.

### 3. Get the Buffer key
Create a key at publish.buffer.com/settings/api. It needs to read posts and tags, write ideas, and upload assets. You'll also need your organization ID.

### 4. Add the settings in Netlify
Go to **Site configuration → Environment variables → Add a variable**. Tick "Contains secret values" for the secret ones.

| Key | Value |
|---|---|
| `SLACK_BOT_TOKEN` | the `xoxb-…` token |
| `SLACK_SIGNING_SECRET` | the Signing Secret |
| `BUFFER_API_KEY` | your Buffer key |
| `BUFFER_ORG_ID` | your Buffer organization ID |
| `CHECK_KEY` | any password you make up (it unlocks the check page) |

Then go to **Deploys → Trigger deploy → Deploy site**. New settings only apply after a deploy.

### 5. Add your clients
Edit `clients.json` right on GitHub: open the file, click the pencil, change it, then **Commit changes**. Netlify redeploys on its own.

```json
{
  "timezone": "America/Chicago",
  "clients": {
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
| key (`"acme"`) | What you type after `/retainer`. Lowercase letters, numbers and dashes. |
| `slackChannels` | Channel IDs that pre-select this client. In Slack, click the channel name; the ID is at the bottom of the About tab. |
| `bufferTag` | The Buffer tag you put on this client's posts and ideas. Not case-sensitive. |
| `bufferChannelIds` | Use these instead of a tag (or with one) when the client has their own Buffer channels. |
| `postsPerMonth` | The retainer target. Leave it out to just see counts. |

Top-level settings (next to `timezone`):

| Field | What it's for |
|---|---|
| `reaction` | Which emoji saves to Buffer. Default `pushpin` (📌). Use a custom emoji's name, like `buffer`, if you add one. |
| `defaultClient` | Client used when you 📌 in a channel that isn't listed under any client. With only one client, it's used automatically. |
| `reactionUsers` | Optional list of Slack user IDs allowed to trigger saves by reacting. Set this before using 📌 in shared client channels, so a client's 📌 doesn't save to your Buffer. |

See `clients.example.json` for more examples.

### 6. Check it
Open `https://YOUR-SITE.netlify.app/check?key=YOUR_CHECK_KEY`. The page lists any missing setting, whether the Buffer key works, and each client's numbers for this month. It's read-only.

### 7. Use it
- In Slack, run `/invite @Solo Kit` in each client channel. The bot can't download files from channels it isn't in.
- React to any message with 📌 to save it straight to Buffer.
- Or, to edit the title, date or platforms first: open **⋯ → Send to Buffer**. If it isn't listed, look under "More message shortcuts".
- Type `/retainer`.

---

## Good to know
- **Timing.** Slack needs an answer within 3 seconds. The bot answers right away, then finishes uploads and Buffer lookups in the next few seconds (Netlify allows 30). Photos, GIFs, PDFs and short clips fit easily. A very large video can run out of time, and the receipt will say if that happens.
- **Testing.** It's tested with mocked Slack and Buffer (40 tests, run on every deploy, so a broken change won't go live). The first real run against your account is the check page.
- **Slack Connect.** Some client orgs block outside apps in shared channels. If the bot can't be added, forward the message into a channel of your own and run Send to Buffer there.
- **What counts as a post.** `/retainer` counts Buffer posts, so one update sent to three networks counts as three. Failed posts are flagged and not counted.
- **Plan limits.** If your Buffer plan caps ideas, the receipt shows Buffer's message. If tags aren't on your plan, use `bufferChannelIds`.
- **Logs.** If something fails, look in Netlify → **Logs → Functions → slack**.

## Files
```
netlify/functions/slack.mjs  Slack's endpoint (/slack): checks the signature, replies, then does the work
netlify/functions/check.mjs  /check?key=… setup report
src/router.js                What happens for each kind of Slack request
src/catcher.js               Send to Buffer: form, Slack→plain text, file download/upload, idea
src/retainer.js              /retainer: month filter, pace math, status + recap messages
src/buffer.js                Buffer GraphQL + uploads client
src/dates.js                 Time-zone-aware month ranges (handles DST)
clients.json                 Your clients
```
