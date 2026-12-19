// Home page of each deployed copy: a guided setup that checks each step live
// (via /status) and ticks it off, with links straight to this person's own Slack app pages.
import { buildManifest, createAppLink } from './manifest.js';

// JSON safe to drop inside <script>
const jsonForScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

export function setupPage({ origin, env = {}, version = '', status = null }) {
  const site = env.SITE_NAME ? encodeURIComponent(env.SITE_NAME) : null;
  const boot = {
    origin,
    version,
    createAppLink: createAppLink(origin),
    manifest: JSON.stringify(buildManifest(origin), null, 2),
    netlifyEnv: site ? `https://app.netlify.com/sites/${site}/configuration/env` : 'https://app.netlify.com',
    netlifyDeploys: site ? `https://app.netlify.com/sites/${site}/deploys` : 'https://app.netlify.com',
    status,
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Set up your Slack → Buffer bot</title>
<style>
  :root { --ink:#231f20; --paper:#f6f1ea; --muted:#6b6460; --line:#e4ddd3; --accent:#e8543f; --ok:#2f7d4f; --okbg:#e9f4ed; --warn:#9a5b00; --warnbg:#fff4e0; }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.55 system-ui, -apple-system, Segoe UI, sans-serif; color:var(--ink); background:var(--paper); }
  main { max-width: 44rem; margin: 0 auto; padding: 2.5rem 1.25rem 5rem; }
  .eyebrow { color: var(--muted); font-size: .85rem; margin: 0 0 .35rem; min-height: 1em; }
  h1 { font-size: 2rem; line-height: 1.15; margin: 0 0 .5rem; }
  .lede { color: var(--muted); margin: 0 0 1.25rem; }
  .progress { display:flex; align-items:center; gap:.75rem; margin: 0 0 1.5rem; font-size:.9rem; color: var(--muted); }
  .bar { flex:1; height:8px; background:#e9e2d8; border-radius:99px; overflow:hidden; }
  .bar > span { display:block; height:100%; width:0; background: var(--ok); transition: width .4s ease; }
  ol.steps { list-style:none; padding:0; margin:0; display:grid; gap:.75rem; }
  .step { background:#fff; border:1px solid var(--line); border-radius:14px; padding:1rem 1.15rem 1rem 3.4rem; position:relative; }
  .step .n { position:absolute; left:1rem; top:1rem; width:1.6rem; height:1.6rem; border-radius:50%; background:#e9e2d8; color:var(--muted); font-weight:700; font-size:.85rem; display:grid; place-items:center; }
  .step h2 { font-size:1.05rem; margin:.1rem 4rem 0 0; display:flex; gap:.5rem; align-items:baseline; flex-wrap:wrap; }
  .step .tag { font-size:.75rem; font-weight:600; color:var(--muted); background:#f3eee7; border-radius:99px; padding:.05rem .5rem; }
  .step .sum { color: var(--muted); font-size: .92rem; margin:.2rem 0 0; }
  .step .body { display:none; margin-top:.6rem; }
  .step.current { border-color: var(--ink); box-shadow: 0 2px 0 rgba(35,31,32,.06); }
  .step.current .n { background: var(--ink); color:#fff; }
  .step.current .body { display:block; }
  .step.done .n { background: var(--ok); color:#fff; }
  .step.done .sum { color: var(--ok); }
  .step.todo { opacity:.6; }
  .step.open .body { display:block; }
  .step .toggle { position:absolute; right:1rem; top:1rem; background:none; border:0; color:var(--muted); font-size:.85rem; cursor:pointer; text-decoration:underline; }
  p { margin:.45rem 0; }
  ol.how, ul.how { margin:.4rem 0; padding-left:1.25rem; }
  ol.how li, ul.how li { margin:.25rem 0; }
  code { background:#f3eee7; padding:.1em .35em; border-radius:5px; font-size:.92em; }
  .btn { display:inline-block; margin:.5rem .4rem .2rem 0; padding:.6rem 1rem; border-radius:10px; background:var(--accent); color:#fff; font-weight:600; text-decoration:none; border:0; font-size:.98rem; cursor:pointer; }
  .btn.dark { background: var(--ink); }
  .btn.ghost { background:#fff; color:var(--ink); border:1px solid var(--line); }
  .note { border-radius:10px; padding:.6rem .8rem; font-size:.92rem; margin:.5rem 0; }
  .note.err { background:#fdecea; color:#8a1c12; }
  .note.warn { background:var(--warnbg); color:var(--warn); }
  .live { font-size:.85rem; color:var(--muted); display:flex; align-items:center; gap:.4rem; margin-top:.9rem; }
  .dot { width:.55rem; height:.55rem; border-radius:50%; background:#c9bfb2; display:inline-block; }
  .dot.pulse { background: var(--accent); animation: pulse 1.6s infinite; }
  @keyframes pulse { 0%,100% { opacity:1 } 50% { opacity:.3 } }
  @media (prefers-reduced-motion: reduce) { .dot.pulse { animation:none } .bar > span { transition:none } }
  textarea { width:100%; height:12rem; margin-top:.5rem; font:12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; border:1px solid var(--line); border-radius:10px; padding:.75rem; }
  .finish { background: var(--okbg); border:1px solid #bfdcc9; border-radius:14px; padding:1.1rem 1.25rem; margin: 0 0 1.25rem; }
  .finish h2 { margin:0 0 .3rem; font-size:1.2rem; }
  details { margin-top:1.25rem; background:#fff; border:1px solid var(--line); border-radius:14px; padding:.9rem 1.15rem; }
  summary { cursor:pointer; font-weight:600; }
  form.key { display:flex; gap:.5rem; flex-wrap:wrap; margin-top:.5rem; align-items:center; }
  form.key input { flex:1; min-width:11rem; padding:.55rem .7rem; border:1px solid var(--line); border-radius:10px; font-size:1rem; }
  .muted { color: var(--muted); font-size:.9rem; }
</style>
</head>
<body>
<main>
  <p class="eyebrow" id="ver"></p>
  <h1>Set up your Slack → Buffer bot</h1>
  <p class="lede">Follow the steps in order. This page checks each one for real and ticks it off as you go, so you can keep it open while you work.</p>
  <div class="progress"><div class="bar"><span id="bar"></span></div><span id="count"></span></div>
  <div id="finish"></div>
  <ol class="steps" id="steps"></ol>
  <p class="live"><span class="dot" id="dot"></span><span id="live">Checking…</span></p>

  <details>
    <summary>Your check password (optional)</summary>
    <p class="muted">With your <code>CHECK_KEY</code>, this page also shows your workspace and Buffer account names, and you can run the full check.</p>
    <form class="key" id="keyForm">
      <input id="key" type="password" placeholder="CHECK_KEY" autocomplete="off">
      <button class="btn dark" type="submit">Use it</button>
      <a class="btn ghost" id="fullCheck" href="/check" target="_blank" rel="noopener">Run full check</a>
    </form>
  </details>

  <details>
    <summary>Using it in Slack</summary>
    <ul class="how">
      <li><strong>React 📌</strong> to any message → saved to Buffer Ideas with its photos. ✅ means saved.</li>
      <li><code>/buffer</code> → upload files straight to Buffer. <code>/buffer your idea</code> → text idea. <code>/buffer last</code> → your newest file here.</li>
      <li><strong>⋯ → Send to Buffer</strong> on a message → edit the title, date and platforms first.</li>
      <li><code>/buffer setup</code> → where new comments on your posts show up.</li>
      <li><code>/retainer</code> → posts delivered vs. promised this month.</li>
      <li>In private channels, invite the bot first: <code>/invite @Solo Kit</code>.</li>
    </ul>
  </details>
</main>

<script>
const BOOT = ${jsonForScript(boot)};
const $ = (id) => document.getElementById(id);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let key = '';
try { key = localStorage.getItem('dsb-check-key') || ''; } catch (e) {}
let status = BOOT.status;
const opened = new Set();

function slackLink(path) {
  const id = status && status.slack && status.slack.appId;
  return id ? 'https://api.slack.com/apps/' + id + '/' + path : 'https://api.slack.com/apps';
}
function ago(iso) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
}

function states(st) {
  const missing = (st.slack.missingScopes || []).length;
  const done = {
    buffer: st.buffer.ok,
    createApp: st.slack.tokenSet,
    connectSlack: st.slack.ok && st.slack.secretSet,
    upToDate: st.slack.ok && missing === 0,
    reaching: !!st.reaching.lastSlackAt,
    comments: st.comments.enabled,
  };
  const order = ['buffer', 'createApp', 'connectSlack', 'upToDate', 'reaching', 'comments'];
  return { done, order, current: order.find((k) => !done[k]) || null };
}

function steps(st) {
  const b = st.buffer, s = st.slack;
  const missing = s.missingScopes || [];
  const deploys = '<a class="btn ghost" href="' + h(BOOT.netlifyDeploys) + '" target="_blank" rel="noopener">Open Netlify deploys</a>';
  const envBtn = '<a class="btn dark" href="' + h(BOOT.netlifyEnv) + '" target="_blank" rel="noopener">Open Netlify settings</a>';
  return {
    buffer: {
      title: 'Connect Buffer',
      sum: b.ok ? 'Connected' + (b.orgName ? ' to ' + h(b.orgName) : '') : b.set ? 'A key is added, but it isn\\'t working yet' : 'Add your Buffer API key',
      body: (b.set && !b.ok ? '<div class="note err">' + h(b.error || 'Buffer rejected the key.') + '</div>' : '')
        + '<ol class="how"><li>Create a key at <a href="https://publish.buffer.com/settings/api" target="_blank" rel="noopener">publish.buffer.com/settings/api</a>.</li>'
        + '<li>In Netlify, add it as <code>BUFFER_API_KEY</code> (tick “Contains secret values”).</li>'
        + '<li>Then <strong>Deploys → Trigger deploy</strong>. Settings only apply after a deploy.</li></ol>' + envBtn + deploys,
    },
    createApp: {
      title: 'Create your Slack app',
      sum: s.tokenSet ? 'Done' : 'One button. Everything is filled in for this site',
      body: '<a class="btn" href="' + h(BOOT.createAppLink) + '" target="_blank" rel="noopener">Create the Slack app</a>'
        + '<ol class="how"><li>Pick your workspace → <strong>Next</strong> → <strong>Create</strong>.</li><li>Click <strong>Install to Workspace</strong> → <strong>Allow</strong>.</li><li>Keep that tab open for the next step.</li></ol>',
    },
    connectSlack: {
      title: 'Connect Slack to this site',
      sum: s.ok && s.secretSet
        ? 'Connected' + (s.team ? ' to ' + h(s.team) : '') + (s.botName ? ' as @' + h(s.botName) : '')
        : s.error ? 'The bot token isn\\'t working' : 'Copy two values from Slack into Netlify',
      body: (s.error ? '<div class="note err">' + h(s.error) + '</div>' : '')
        + '<ol class="how">'
        + '<li><a href="' + h(slackLink('oauth')) + '" target="_blank" rel="noopener">OAuth &amp; Permissions</a> → copy the <strong>Bot User OAuth Token</strong> (<code>xoxb-…</code>) → add to Netlify as <code>SLACK_BOT_TOKEN</code>' + (s.ok ? ' ✓' : '') + '</li>'
        + '<li><a href="' + h(slackLink('general')) + '" target="_blank" rel="noopener">Basic Information</a> → <strong>Signing Secret</strong> (click Show) → add as <code>SLACK_SIGNING_SECRET</code>' + (s.secretSet ? ' ✓' : '') + '</li>'
        + '<li>Trigger a deploy in Netlify, then come back here.</li></ol>' + envBtn + deploys,
    },
    upToDate: {
      title: 'Make sure your Slack app is up to date',
      sum: !s.ok ? 'Checked once Slack is connected' : missing.length ? 'Your Slack app is from an older version' : 'Up to date',
      body: (missing.length ? '<div class="note warn">Missing: ' + missing.map((x) => '<code>' + h(x) + '</code>').join(' ') + '. This is also why newer commands like <code>/buffer</code> can be missing in Slack.</div>' : '')
        + '<ol class="how"><li>Copy the manifest below.</li>'
        + '<li>Open <a href="' + h(slackLink('app-manifest')) + '" target="_blank" rel="noopener">App Manifest</a>, replace everything with it, and click <strong>Save Changes</strong>.</li>'
        + '<li><a href="' + h(slackLink('install-on-team')) + '" target="_blank" rel="noopener">Reinstall to Workspace</a> → <strong>Allow</strong>.</li>'
        + '<li>If Slack shows a new <code>xoxb-</code> token afterwards, update <code>SLACK_BOT_TOKEN</code> in Netlify and redeploy.</li></ol>'
        + '<textarea id="manifest" readonly>' + h(BOOT.manifest) + '</textarea>'
        + '<button class="btn dark" type="button" data-copy="manifest">Copy manifest</button>',
    },
    reaching: {
      title: 'Say hi from Slack',
      sum: st.reaching.lastSlackAt ? 'Slack reached the bot ' + ago(st.reaching.lastSlackAt) : 'Checks that Slack can reach this site',
      body: '<p>In any Slack channel, type <code>/buffer help</code> and press Enter. This step ticks itself off the moment Slack reaches the bot.</p>'
        + '<p class="muted">Slack says “dispatch_failed” or nothing happens? The signing secret in Netlify doesn\\'t match your Slack app, or the site hasn\\'t been redeployed since you added it.</p>',
    },
    comments: {
      title: 'Get comments in Slack',
      tag: 'Optional',
      sum: st.comments.enabled ? 'On' : 'New comments on your posts show up as Slack cards',
      body: '<ol class="how"><li>Create a channel like <code>#comments</code>.</li><li>Type <code>/buffer setup</code>, tick <strong>Post new comments in Slack</strong>, pick the channel, and click <strong>Save</strong>.</li></ol>'
        + '<p class="muted">Only comments made after you switch this on will show up.</p>',
    },
  };
}

function render() {
  if (!status) return;
  const { done, order, current } = states(status);
  const content = steps(status);
  const count = order.filter((k) => done[k]).length;
  $('bar').style.width = Math.round((count / order.length) * 100) + '%';
  $('count').textContent = count + ' of ' + order.length;
  $('ver').textContent = status.version ? 'v' + status.version : '';
  const ready = order.filter((k) => k !== 'comments').every((k) => done[k]);
  $('finish').innerHTML = ready
    ? '<div class="finish"><h2>You\\'re set up 🎉</h2><p>React 📌 to a message with a photo in Slack and check Buffer → Ideas. Then try <code>/buffer</code> and <code>/retainer</code>.</p></div>'
    : '';
  // Keep the manifest box's scroll position and the copy button state stable across refreshes.
  $('steps').innerHTML = order.map((k, i) => {
    const c = content[k];
    const cls = done[k] ? 'done' : k === current ? 'current' : 'todo';
    const open = opened.has(k) ? ' open' : '';
    const toggle = cls !== 'current' ? '<button class="toggle" type="button" data-toggle="' + k + '">' + (opened.has(k) ? 'Hide' : 'Show') + '</button>' : '';
    return '<li class="step ' + cls + open + '"><span class="n">' + (done[k] ? '✓' : i + 1) + '</span>' + toggle
      + '<h2>' + c.title + (c.tag ? ' <span class="tag">' + c.tag + '</span>' : '') + '</h2>'
      + '<p class="sum">' + c.sum + '</p><div class="body">' + c.body + '</div></li>';
  }).join('');
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-toggle]');
  if (t) { const k = t.dataset.toggle; if (opened.has(k)) opened.delete(k); else opened.add(k); render(); return; }
  const c = e.target.closest('[data-copy]');
  if (c) {
    const text = document.getElementById(c.dataset.copy).value;
    navigator.clipboard.writeText(text).then(() => { c.textContent = 'Copied'; setTimeout(() => { c.textContent = 'Copy manifest'; }, 2000); });
  }
});

$('keyForm').addEventListener('submit', (e) => {
  e.preventDefault();
  key = $('key').value.trim();
  try { localStorage.setItem('dsb-check-key', key); } catch (err) {}
  updateCheckLink();
  poll();
});
function updateCheckLink() { $('fullCheck').href = '/check' + (key ? '?key=' + encodeURIComponent(key) : ''); }

let busy = false;
async function poll() {
  if (busy || document.hidden) return;
  // Don't redraw while someone is selecting text or using the page's inputs.
  const active = document.activeElement;
  if (active && (active.id === 'manifest' || active.id === 'key')) return;
  busy = true;
  $('dot').className = 'dot pulse';
  try {
    const res = await fetch('/status' + (key ? '?key=' + encodeURIComponent(key) : ''), { cache: 'no-store' });
    if (res.ok) { status = await res.json(); render(); }
    $('live').textContent = 'Live. Updates every few seconds while this page is open.';
  } catch (err) {
    $('live').textContent = 'Couldn\\'t reach the site. Retrying…';
  } finally {
    $('dot').className = 'dot';
    busy = false;
  }
}
if (key) $('key').value = key;
updateCheckLink();
render();
poll();
setInterval(poll, 8000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
</script>
</body>
</html>`;
}
