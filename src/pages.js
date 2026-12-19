// Public pages for the hosted bot: home (Add to Slack), install/connect results, privacy.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const appName = (env = process.env) => env.APP_NAME || 'Solo Kit';

const CSS = `
  :root { --ink:#231f20; --paper:#f6f1ea; --muted:#6b6460; --line:#e4ddd3; --accent:#e8543f; --ok:#2f7d4f; --okbg:#e9f4ed; }
  * { box-sizing:border-box; }
  body { margin:0; font:16px/1.6 system-ui, -apple-system, Segoe UI, sans-serif; color:var(--ink); background:var(--paper); }
  main { max-width:44rem; margin:0 auto; padding:3rem 1.25rem 4rem; }
  .eyebrow { color:var(--muted); font-size:.85rem; font-weight:600; letter-spacing:.04em; text-transform:uppercase; margin:0 0 .5rem; }
  h1 { font-size:2.3rem; line-height:1.1; margin:0 0 .75rem; letter-spacing:-.01em; }
  h2 { font-size:1.15rem; margin:2.25rem 0 .6rem; }
  .lede { font-size:1.12rem; color:#423b38; margin:0 0 1.5rem; }
  p { margin:.5rem 0; }
  a { color:var(--ink); }
  .btn { display:inline-flex; align-items:center; gap:.55rem; padding:.75rem 1.15rem; border-radius:12px; background:var(--ink); color:#fff; font-weight:650; text-decoration:none; font-size:1rem; }
  .btn.accent { background:var(--accent); }
  .btn.ghost { background:#fff; color:var(--ink); border:1px solid var(--line); }
  .btn:focus-visible { outline:3px solid var(--accent); outline-offset:2px; }
  .cards { display:grid; gap:.75rem; grid-template-columns:repeat(auto-fit, minmax(12.5rem, 1fr)); margin-top:.5rem; }
  .card { background:#fff; border:1px solid var(--line); border-radius:14px; padding:1rem 1.1rem; }
  .card b { display:block; margin-bottom:.2rem; }
  .card span { color:var(--muted); font-size:.95rem; }
  ol.steps { padding-left:1.25rem; margin:.4rem 0; } ol.steps li { margin:.35rem 0; }
  code { background:#ece5db; padding:.1em .35em; border-radius:5px; font-size:.92em; }
  .result { background:#fff; border:1px solid var(--line); border-radius:16px; padding:1.5rem; margin-top:1rem; }
  .ok { color:var(--ok); } .bad { color:#8a1c12; }
  footer { margin-top:3rem; color:var(--muted); font-size:.88rem; border-top:1px solid var(--line); padding-top:1rem; display:flex; gap:1rem; flex-wrap:wrap; }
  footer a { color:var(--muted); }
`;

function shell({ title, env, body }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="noindex"><style>${CSS}</style></head>
<body><main>${body}
<footer><span>${esc(appName(env))} is an independent tool. Not made or endorsed by Buffer or Slack.</span><a href="/privacy">Privacy</a>${env.REPO_URL ? `<a href="${esc(env.REPO_URL)}">Source</a>` : ''}</footer>
</main></body></html>`;
}

const slackMark = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M6 15a2 2 0 1 1-2-2h2v2zm1 0a2 2 0 1 1 4 0v5a2 2 0 1 1-4 0v-5zM9 6a2 2 0 1 1 2-2v2H9zm0 1a2 2 0 1 1 0 4H4a2 2 0 1 1 0-4h5zm9 2a2 2 0 1 1 2 2h-2V9zm-1 0a2 2 0 1 1-4 0V4a2 2 0 1 1 4 0v5zm-2 9a2 2 0 1 1-2 2v-2h2zm0-1a2 2 0 1 1 0-4h5a2 2 0 1 1 0 4h-5z"/></svg>';

export function landingPage({ env }) {
  const name = appName(env);
  return shell({
    title: `${name}: save Slack to Buffer`,
    env,
    body: `
<p class="eyebrow">Slack bot for Buffer users</p>
<h1>Pin it in Slack. It's in Buffer.</h1>
<p class="lede">React 📌 to any photo, video or message and ${esc(name)} saves it to your Buffer Ideas, files and all. Built for solo creators, freelancers, and teams whose people post from the field.</p>
<p><a class="btn" href="/slack/install">${slackMark} Add to Slack</a></p>
<p style="color:var(--muted);font-size:.92rem">Free. Takes about a minute: add it to Slack, sign in to Buffer, done.</p>

<h2>What it does</h2>
<div class="cards">
  <div class="card"><b>📌 One-tap save</b><span>React to a message and it becomes a Buffer idea, with its photos and videos.</span></div>
  <div class="card"><b>/buffer</b><span>Upload files from your phone or computer, or type a quick text idea.</span></div>
  <div class="card"><b>/retainer</b><span>Posts delivered vs. promised this month, per client.</span></div>
  <div class="card"><b>Clients</b><span>Link each client's Slack channel to their Buffer channels or tag.</span></div>
</div>

<h2>How setup works</h2>
<ol class="steps">
  <li><b>Add to Slack.</b> Pick your workspace and allow the bot.</li>
  <li><b>Connect Buffer.</b> Sign in to Buffer and approve. Your password never touches this site.</li>
  <li><b>React 📌</b> to something in a channel. Private channels need <code>/invite</code> first.</li>
</ol>
<p style="color:var(--muted);font-size:.92rem">Comment alerts in Slack are coming once Buffer opens comments to apps.</p>
`,
  });
}

export function resultPage({ env, title, ok = true, heading, lines = [], action = null }) {
  return shell({
    title,
    env,
    body: `
<p class="eyebrow">${esc(appName(env))}</p>
<div class="result">
  <h1 class="${ok ? 'ok' : 'bad'}" style="font-size:1.8rem">${ok ? '✓ ' : ''}${esc(heading)}</h1>
  ${lines.map((l) => `<p>${l}</p>`).join('\n  ')}
  ${action ? `<p style="margin-top:1rem"><a class="btn ${action.accent ? 'accent' : ''}" href="${esc(action.href)}">${esc(action.label)}</a></p>` : ''}
</div>`,
  });
}

export function privacyPage({ env }) {
  const name = appName(env);
  const contact = env.CONTACT_EMAIL ? `<a href="mailto:${esc(env.CONTACT_EMAIL)}">${esc(env.CONTACT_EMAIL)}</a>` : 'the contact on the source page';
  return shell({
    title: `${name} privacy`,
    env,
    body: `
<p class="eyebrow">${esc(name)}</p>
<h1>Privacy</h1>
<p class="lede">Short version: ${esc(name)} only touches what you ask it to, and keeps as little as it can.</p>
<h2>What's stored</h2>
<ul>
  <li>Your Slack workspace name and ID, the bot's Slack token, and who installed it.</li>
  <li>Your Buffer sign-in tokens and organization name. Tokens are encrypted.</li>
  <li>Your client list and settings (names, linked channels, monthly targets).</li>
  <li>Short-lived event IDs so Slack retries don't save things twice.</li>
</ul>
<h2>What isn't stored</h2>
<ul>
  <li>Your messages and files. When you 📌 something, it's read once and sent straight to your Buffer. Nothing is kept here.</li>
  <li>Your Buffer password. You sign in on Buffer's own site.</li>
</ul>
<h2>What it reads</h2>
<p>Only the message you react to or pick, the files on it, and the names of people mentioned in it (so @mentions read naturally). In Buffer, it reads your channels, tags and posts to count retainers, and creates ideas and uploads.</p>
<h2>Removing it</h2>
<p>Uninstall the app from Slack and everything stored for your workspace is deleted. <code>/buffer disconnect</code> removes just the Buffer connection. You can also revoke access from Buffer's settings at any time.</p>
<h2>Questions</h2>
<p>Reach out at ${contact}.</p>
`,
  });
}
