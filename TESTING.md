# Live test checklist

Run this once after setup, and again after any big update. It takes about 10 minutes. Use a test channel you've invited the bot to (`/invite @Solo Kit`) and keep Buffer → Ideas open in another tab.

Tick each box when the result matches.

## 0a. Shared bot (hosted mode only)
- [ ] Home page shows **Add to Slack**; `/privacy` loads
- [ ] Add to Slack → Allow → "Installed in …" page with **Connect Buffer**, and a DM from the bot
- [ ] Connect Buffer → Buffer sign-in → "Buffer connected" page, and a ✅ DM naming your Buffer organization
- [ ] `/buffer setup` says Buffer connected; `/buffer clients` lists one client; `/buffer client add` opens the form with your Buffer channels and saves
- [ ] Open the Connect Buffer link in a private window → "That link expired" (it's tied to your browser)
- [ ] `/check?key=…` lists your workspace with "Buffer: …"
- [ ] Uninstall from a test workspace → it disappears from `/check`

## 0. Setup (own copy)
- [ ] `https://YOUR-SITE.netlify.app` shows ✓ for Buffer key, Slack bot token and Slack signing secret
- [ ] `/check?key=…` ends with **All set.**

## 1. 📌 reaction
- [ ] Post a photo with a line of text → react 📌 → ✅ appears within ~5 seconds → the idea is in Buffer with the photo, a title from your text, and a "From Slack" link
- [ ] React 📌 again on the same message → nothing new in Buffer (no duplicate)
- [ ] Post **3 photos in one message** → 📌 → one idea with all 3
- [ ] Post a **PDF** → 📌 → idea with the PDF attached
- [ ] Post a **short video** (under ~50 MB) → 📌 → idea with the video. Buffer may take a moment to process it.
- [ ] Reply in a **thread** with a photo → 📌 the reply → saved
- [ ] Post a **.zip** → 📌 → private note says it was skipped (not an image, video, GIF or PDF)
- [ ] 📌 in a channel the bot **isn't in** → private note asks you to `/invite @Solo Kit`

## 2. /buffer
- [ ] `/buffer` → form opens → upload a photo, pick a client → Save → private ✅ note → idea in Buffer
- [ ] `/buffer New idea from Slack` → private ✅ note → text idea in Buffer
- [ ] `/buffer me Testing the client prefix` → saved for "My own brand"
- [ ] Post a photo, then `/buffer last` → saved with ✅ on the photo
- [ ] `/buffer last` again → says it's already saved
- [ ] `/buffer help` → shows the help text

## 3. ⋯ → Send to Buffer
- [ ] On a photo message → form shows the client, title and the file ticked → Save → idea in Buffer
- [ ] Untick the file → Save → idea saved without it

## 3b. Comments
- [ ] `/buffer setup` → form opens, shows each of your Buffer accounts → turn on comment alerts, pick a default channel → Save → a DM says "Setup saved" and the channel gets a "comments will show up here" note
- [ ] Have someone comment on one of your posts (or comment from a second account) → within ~5 minutes a card appears with their name, the comment, the post and a link
- [ ] Wait another 5 minutes → the same comment is **not** posted again
- [ ] `/buffer comments` → shows where comments go
- [ ] `/buffer comments off` → no more cards; `/buffer comments here` in another channel → cards go there from now on
- [ ] Pick a **private** channel the bot isn't in → the DM says to invite the bot

## 4. /retainer
- [ ] `/retainer` → this month for every client
- [ ] `/retainer me recap` → list of what went out this month
- [ ] `/retainer me recap last` → last month's list

## 5. Who can use it
- [ ] If you have a guest or a Slack Connect partner in a channel: their 📌 does nothing, and their `/retainer` gets "only works for members"

## If something fails
1. Copy the bot's message (the private note in Slack).
2. Open Netlify → **Logs → Functions → slack** and copy any red lines from that time.
3. Run `/check?key=…` and copy the result.

Those three things are enough to pin down almost any problem.
