// Request handlers for the hosted bot's web pages and the two sign-in flows.
// Plain Request → Response functions, so tests can call them directly.
import { randomId, sign, verify, pkcePair } from './crypto.js';
import { slackInstallUrl, exchangeSlackCode, saveSlackInstall, welcome } from './slack-oauth.js';
import { authorizeUrl, exchangeCode } from './buffer-oauth.js';
import { createBufferClient } from './buffer.js';
import { landingPage, resultPage, privacyPage } from './pages.js';
import { slackFor } from './tenant.js';

const html = (body, status = 200, headers = {}) => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const redirect = (location, headers = {}) => new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store', ...headers } });
const cookie = (name, value, maxAge) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === name)?.[1] || null;
const origin = (req) => new URL(req.url).origin;

export const homePage = ({ env }) => html(landingPage({ env }));
export const privacy = ({ env }) => html(privacyPage({ env }));

const failPage = (env, heading, lines, status = 400) => html(resultPage({ env, title: heading, ok: false, heading, lines, action: { href: '/', label: 'Back to start' } }), status);

// ---- Slack ----------------------------------------------------------------
export function slackInstall({ req, env }) {
  const nonce = randomId(16);
  const state = sign({ n: nonce }, env.ENCRYPTION_KEY, { ttlSeconds: 900 });
  return redirect(
    slackInstallUrl({ clientId: env.SLACK_CLIENT_ID, redirectUri: `${origin(req)}/slack/oauth`, state }),
    { 'Set-Cookie': cookie('ds_slack', nonce, 900) },
  );
}

export async function slackOAuthCallback({ req, env, installations, fetchImpl = globalThis.fetch, slackClient = slackFor, waitUntil = (p) => p }) {
  const url = new URL(req.url);
  if (url.searchParams.get('error')) {
    return failPage(env, 'Install cancelled', ['Nothing was installed. You can try again any time.'], 200);
  }
  const state = verify(url.searchParams.get('state'), env.ENCRYPTION_KEY);
  if (!state || state.n !== readCookie(req, 'ds_slack')) {
    return failPage(env, 'That link expired', ['Start the install again from the home page (same browser, within 15 minutes).']);
  }
  let oauth;
  try {
    oauth = await exchangeSlackCode({
      clientId: env.SLACK_CLIENT_ID, clientSecret: env.SLACK_CLIENT_SECRET, code: url.searchParams.get('code'),
      redirectUri: `${origin(req)}/slack/oauth`, fetchImpl,
    });
  } catch (e) {
    return failPage(env, "Couldn't finish installing", [e.message]);
  }
  const slack = slackClient(oauth.access_token);
  const { inst } = await saveSlackInstall({ oauth, installations, slack });
  waitUntil(welcome({ inst, slack, origin: origin(req), env }));

  const clear = { 'Set-Cookie': cookie('ds_slack', '', 0) };
  if (inst.buffer?.accessToken) {
    return html(resultPage({
      env, title: 'Installed', heading: `Installed in ${inst.teamName}`,
      lines: ['Buffer is already connected, so you’re all set. Head back to Slack and react 📌 to something.'],
      action: { href: `https://slack.com/app_redirect?app=${encodeURIComponent(inst.appId)}&team=${encodeURIComponent(inst.teamId)}`, label: 'Open Slack' },
    }), 200, clear);
  }
  // Straight on to Buffer: one less step to remember.
  const t = sign({ teamId: inst.teamId, userId: inst.installedBy }, env.ENCRYPTION_KEY, { ttlSeconds: 1800 });
  return html(resultPage({
    env, title: 'Installed', heading: `Installed in ${inst.teamName}`,
    lines: ['One more step: connect your Buffer account so saved messages have somewhere to go.', 'I also sent you a DM in Slack with the same button, in case you want to do this later.'],
    action: { href: `/buffer/connect?t=${encodeURIComponent(t)}`, label: 'Connect Buffer', accent: true },
  }), 200, clear);
}

// Slack tells us when the app is removed: delete everything for that workspace.
export function isUninstallEvent(body) {
  const type = body?.event?.type;
  return type === 'app_uninstalled' || (type === 'tokens_revoked' && (body.event.tokens?.bot || []).length > 0);
}

// ---- Buffer ---------------------------------------------------------------
const PENDING = (state) => `pending/${state}`;

export async function bufferConnect({ req, env, pending }) {
  const t = new URL(req.url).searchParams.get('t');
  const who = verify(t, env.ENCRYPTION_KEY);
  if (!who?.teamId) {
    return failPage(env, 'That link expired', ['Run <code>/buffer connect</code> in Slack for a fresh one.']);
  }
  const { verifier, challenge } = pkcePair();
  const state = randomId(24);
  await pending.setJSON(PENDING(state), { teamId: who.teamId, userId: who.userId || null, verifier, at: Date.now() });
  return redirect(
    authorizeUrl({ clientId: env.BUFFER_CLIENT_ID, redirectUri: `${origin(req)}/buffer/callback`, state, challenge }),
    { 'Set-Cookie': cookie('ds_buffer', state, 900) },
  );
}

export async function bufferCallback({ req, env, pending, installations, fetchImpl = globalThis.fetch, slackClient = slackFor, waitUntil = (p) => p, now = Date.now() }) {
  const url = new URL(req.url);
  const state = url.searchParams.get('state') || '';
  if (url.searchParams.get('error')) {
    return failPage(env, 'Buffer wasn’t connected', ['You cancelled on Buffer’s side, so nothing changed. Run <code>/buffer connect</code> in Slack to try again.'], 200);
  }
  const p = state ? await pending.get(PENDING(state), { type: 'json' }) : null;
  if (state) await pending.delete(PENDING(state));
  if (!p || p.at < now - 15 * 60_000 || state !== readCookie(req, 'ds_buffer')) {
    return failPage(env, 'That link expired', ['Run <code>/buffer connect</code> in Slack and finish within 15 minutes, in the same browser.']);
  }
  const inst = await installations.get(p.teamId);
  if (!inst) return failPage(env, 'Add the bot to Slack first', ['This workspace doesn’t have the bot installed anymore.'], 404);

  let tokens;
  try {
    tokens = await exchangeCode({
      clientId: env.BUFFER_CLIENT_ID, clientSecret: env.BUFFER_CLIENT_SECRET, code: url.searchParams.get('code'),
      redirectUri: `${origin(req)}/buffer/callback`, verifier: p.verifier, fetchImpl, now,
    });
  } catch (e) {
    return failPage(env, 'Buffer sign-in didn’t finish', [String(e.message)]);
  }

  // Which Buffer organization? The only one, or the first (switch with /buffer org).
  let organizations = [];
  try {
    organizations = await createBufferClient({ apiKey: tokens.accessToken, fetchImpl }).listOrganizations();
  } catch (e) {
    return failPage(env, 'Connected, but Buffer didn’t answer', [`Try <code>/buffer connect</code> again in a minute. (${e.message})`], 502);
  }
  if (!organizations.length) return failPage(env, 'No Buffer organization found', ['This Buffer login has no organization to save ideas to.']);
  const keepOrg = organizations.find((o) => o.id === inst.buffer?.organizationId) || organizations[0];

  await installations.update(p.teamId, (cur) => ({
    ...cur,
    buffer: {
      ...tokens,
      status: 'ok',
      organizationId: keepOrg.id,
      organizationName: keepOrg.name,
      organizations: organizations.map((o) => ({ id: o.id, name: o.name })),
      connectedBy: p.userId,
      connectedAt: new Date(now).toISOString(),
    },
  }));

  const many = organizations.length > 1 ? ` You have ${organizations.length} Buffer organizations; switch with \`/buffer org\`.` : '';
  if (p.userId) {
    waitUntil((async () => {
      try {
        await slackClient(inst.botToken).chat.postMessage({
          channel: p.userId,
          text: `:white_check_mark: Buffer connected (*${keepOrg.name}*).${many}\nTry it: react :pushpin: to a message, or run \`/buffer\`.`,
        });
      } catch { /* the page says it too */ }
    })());
  }
  return html(resultPage({
    env, title: 'Buffer connected', heading: 'Buffer connected',
    lines: [
      `Saving to <b>${keepOrg.name.replace(/[<>&]/g, '')}</b>.${organizations.length > 1 ? ' You can switch organizations in Slack with <code>/buffer org</code>.' : ''}`,
      'You’re done. Go back to Slack and react 📌 to any message or photo.',
    ],
    action: { href: `https://slack.com/app_redirect?app=${encodeURIComponent(inst.appId || '')}&team=${encodeURIComponent(inst.teamId)}`, label: 'Open Slack' },
  }), 200, { 'Set-Cookie': cookie('ds_buffer', '', 0) });
}
