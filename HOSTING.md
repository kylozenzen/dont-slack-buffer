# Running the shared bot (for the owner)

This is how you run **one** copy that anyone can add to their Slack with a button. People who install it never see Netlify, GitHub or an API key: they click **Add to Slack**, sign in to Buffer, and they're done.

If you just want the bot in your own workspace, you don't need this page. See "Set up your own" in the README.

## What people see

1. Your home page → **Add to Slack** → pick a workspace → **Allow**
2. "Installed" page → **Connect Buffer** → Buffer's own sign-in → **Approve**
3. "Buffer connected" page → back to Slack. The bot has already DM'd them the basics.

## One-time setup (about 15 minutes, all in the browser)

### 1. Slack app: turn on public distribution
1. Open your app at api.slack.com/apps.
2. **App Manifest**: paste the latest `manifest.json` from this repo, with `YOUR-SITE` replaced by your site address. It adds the install redirect and the uninstall events. Save.
3. **OAuth & Permissions → Redirect URLs**: confirm `https://YOUR-SITE/slack/oauth` is listed.
4. **Manage Distribution**: work through the checklist and click **Activate Public Distribution**. (You'll need the privacy page: `https://YOUR-SITE/privacy`.)
5. **Basic Information**: copy the **Client ID** and **Client Secret**.

### 2. Buffer app client
1. publish.buffer.com → Settings → API → **App Clients** → new client (or open the one you made).
2. Type: **private** (it gets a client secret).
3. Redirect URI, exactly: `https://YOUR-SITE/buffer/callback`
4. Copy the **Client ID** and **Client Secret**.

### 3. Netlify environment variables
Site configuration → Environment variables. Mark the secret ones "Contains secret values".

| Name | What |
|---|---|
| `SLACK_CLIENT_ID` | From Slack, Basic Information |
| `SLACK_CLIENT_SECRET` | From Slack, Basic Information (secret) |
| `SLACK_SIGNING_SECRET` | From Slack, Basic Information (secret); you already have this |
| `BUFFER_CLIENT_ID` | From your Buffer app client |
| `BUFFER_CLIENT_SECRET` | From your Buffer app client (secret) |
| `ENCRYPTION_KEY` | 40+ random characters (secret). **Never change it**: it locks every saved login, so changing it signs everyone out. |
| `CHECK_KEY` | Any password; lets you open `/check?key=…` |
| `APP_NAME` | Optional. Display name on the pages (default "Solo Kit"). |
| `CONTACT_EMAIL` | Optional. Shown on the privacy page. |
| `REPO_URL` | Optional. "Source" link in the page footer. |

`SLACK_BOT_TOKEN` and `BUFFER_API_KEY` aren't used in hosted mode. You can delete them once your own workspace is reinstalled through the button.

Setting `SLACK_CLIENT_ID` + `SLACK_CLIENT_SECRET` + `ENCRYPTION_KEY` is what switches the site into hosted mode. Remove any of them to go back to single-workspace mode.

### 4. Deploy, then install it yourself
Trigger a deploy, open your home page, click **Add to Slack** for your own workspace, connect Buffer, and run through TESTING.md.

### 5. Keep an eye on it
`https://YOUR-SITE/check?key=YOUR_CHECK_KEY` lists every workspace, whether Buffer is connected, and their client count. It never shows tokens.

## Limits to know

- **Comment alerts**: Buffer doesn't let app clients use the comments (engagements) scopes yet, so the shared bot can't read comments. `/buffer setup` says "coming soon". Self-hosted copies with a personal API key still get comment alerts.
- **Slack's reading limit for apps outside the Slack Marketplace**: Slack only lets the bot read about one message a minute per workspace. Fine for normal 📌 use. If someone pins several things within a minute, the bot tells them to wait a minute and react again. Getting listed in the Slack Marketplace lifts this.
- **Org-wide (Enterprise Grid) installs** aren't supported yet; workspace installs are.

## Security notes

- Slack bot tokens and Buffer tokens are encrypted (AES-256-GCM) before they're stored in Netlify Blobs.
- Buffer refresh tokens rotate. Only one refresh runs at a time per workspace, because reusing an old one signs the workspace out.
- Install and connect links are signed, expire, and check a browser cookie, so a link can't be replayed from another browser.
- Uninstalling from Slack deletes that workspace's tokens, clients and settings.
- Messages and files are never stored: they pass straight through to Buffer.
