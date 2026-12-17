# Changelog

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
