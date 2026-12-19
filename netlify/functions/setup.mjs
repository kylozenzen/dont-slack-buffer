// Home page. Hosted: "Add to Slack". Self-hosted: a guided setup that checks each step live.
import { setupPage } from '../../src/setup-page.js';
import { setupStatus } from '../../src/health.js';
import { getBuffer, getSlack } from '../../src/runtime.js';
import { openStores } from '../../src/stores.js';
import pkg from '../../package.json' with { type: 'json' };
import { isHosted } from '../../src/tenant.js';
import { homePage } from '../../src/web.js';

export default async (req) => {
  // Shared bot: the public home page with "Add to Slack".
  if (isHosted()) return homePage({ env: process.env });
  // Your own copy: the guided setup that checks each step live.
  const origin = new URL(req.url).origin;
  let status = null;
  try {
    const { settings, health } = openStores();
    status = await setupStatus({ env: process.env, getBuffer, slack: getSlack(), health, settings, version: pkg.version });
  } catch (e) {
    console.error('setup status failed', e.message); // the page fetches /status itself as a fallback
  }
  return new Response(setupPage({ origin, env: process.env, version: pkg.version, status }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
};

export const config = { path: ['/', '/setup'] };
