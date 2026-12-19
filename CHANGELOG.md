# Changelog

## 0.7.0 — Add to Slack
- **One shared bot anyone can install.** A home page with an *Add to Slack* button, then *Connect Buffer* with Buffer's own sign-in. Installers never touch Netlify, GitHub or API keys. Owner setup is in HOSTING.md.
- **Buffer sign-in (OAuth with PKCE).** Tokens refresh on their own; only one refresh runs at a time, because reusing a spent refresh token signs the workspace out. If Buffer does sign a workspace out, every message says to run `/buffer connect`.
- **Every workspace is kept apart:** its own encrypted tokens, clients, settings and history.
- **Clients set up in Slack:** `/buffer clients`, `/buffer client add`, `/buffer client edit KEY`, `/buffer client remove KEY`. No JSON.
- `/buffer connect`, `/buffer disconnect`, `/buffer org` (pick a Buffer organization when you have several).
- Welcome DM after install, privacy page, and uninstalling deletes everything for that workspace.
- `/check?key=…` becomes an owner view: workspaces, Buffer status, client counts. No tokens shown.
- If Slack's per-minute reading limit is hit, 📌 now says to wait a minute instead of failing silently.
- Comment alerts aren't in the shared bot yet: Buffer doesn't give app clients comment access. Your own copy still has them.
- Running your own copy works exactly as before. Hosted mode only turns on when `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `ENCRYPTION_KEY` are all set.

## 0.6.0 — Guided setup
- **The setup page is now a guided, live checklist.** Each step is checked for real, not just "is a value set": the Buffer key works, the Slack token works (and which workspace it's in), the Slack app has every permission this version needs, and Slack has actually reached the bot. Steps tick themselves off while the page is open.
- **Spots an out-of-date Slack app.** If your Slack app was made from an older manifest, the page says exactly what's missing and links straight to *your* app's App Manifest and Reinstall pages.
- Links go to your own Slack app pages (OAuth, Basic Information, App Manifest) and your Netlify settings and deploys.
- New `/status` endpoint behind the page. Without your `CHECK_KEY` it only says what works; with it, it also shows your workspace and Buffer account names.

## 0.5.0 — Comments in Slack
- **New comments on your social posts show up in Slack.** Every 5 minutes the bot asks Buffer for new comments and posts each one as a card: who, which network, what they said, which post, a link, and Buffer's suggested reply. Uses Buffer's new engagement API (experimental). Read-only for now; Reply buttons are next.
- **`/buffer setup`**: pick where comments go, all inside Slack. One default channel, plus an optional channel per Buffer account (e.g. a client's comments to their own channel).
- **`/buffer comments here`**, **`/buffer comments off`**, **`/buffer comments`** for quick changes.
- Turning alerts on never floods Slack with old comments: only comments from that moment on are posted, and at most 15 cards per check (the rest become one summary line).
- New Slack permission `chat:write.public` so the bot can post comment cards in public channels without being invited. **Update your Slack app manifest and reinstall.**
- The check page now tests whether Buffer returns your comments and shows whether alerts are on.

## 0.4.0 — More reliable
- **No lost or doubled 📌 saves.** When Slack resends an event (it does this if the first reply was slow), the bot now remembers what it already handled using Netlify's built-in storage. A resend only runs if the first attempt failed.
- **Members only by default.** People from other companies in shared channels, guests, and bots can't use 📌, `/buffer`, `/retainer` or Send to Buffer. Set `allowGuests: true` to let guests in, or `allowedUsers` to name exactly who can use it. `reactionUsers` still works as the old name.
- **Clearer errors.** A wrong or revoked Buffer key, a key missing permissions, Buffer being busy or down: each now says what to do. Busy and briefly-down responses are retried automatically.
- **Big files handled honestly.** Files over 50 MB are flagged before anything starts. If a save runs short on time, the idea is still saved with what made it, and the note lists which files to add in Buffer.
- The version now shows on the setup and check pages. Added `TESTING.md`.

## 0.3.0
- `/buffer` (upload form, text idea, `last`). Deploy to Netlify button, setup page, optional `BUFFER_ORG_ID`.

## 0.2.0
- 📌 reaction saves. Runs on Netlify Functions.

## 0.1.0
- Send to Buffer message shortcut and `/retainer`.
