// Home page: a setup guide with this site's own Slack links filled in.
// Shows only whether settings exist (✓ / ○), never their values.
import { setupPage } from '../../src/setup-page.js';
import pkg from '../../package.json' with { type: 'json' };

export default async (req) => {
  const origin = new URL(req.url).origin;
  return new Response(setupPage({ origin, env: process.env, version: pkg.version }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
};

export const config = { path: ['/', '/setup'] };
