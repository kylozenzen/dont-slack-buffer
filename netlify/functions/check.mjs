// Open https://YOUR-SITE.netlify.app/check?key=YOUR_CHECK_KEY to see whether everything is wired up.
// Read-only: it lists tags and counts posts, and changes nothing.
import { timingSafeEqual } from 'node:crypto';
import { checkReport } from '../../src/check-report.js';
import { getConfig, getBuffer } from '../../src/runtime.js';
import pkg from '../../package.json' with { type: 'json' };
import { openStores, openInstallations } from '../../src/stores.js';
import { isHosted } from '../../src/tenant.js';
import { hostedReport } from '../../src/hosted-report.js';

const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export default async (req) => {
  const key = process.env.CHECK_KEY;
  if (!key) {
    return new Response('The check page is off. Add a CHECK_KEY environment variable in Netlify (any password you like), redeploy, then visit /check?key=THAT_PASSWORD.', { status: 200 });
  }
  const given = new URL(req.url).searchParams.get('key') || '';
  if (!same(given, key)) return new Response('Wrong or missing ?key=', { status: 401 });

  const { ok, text } = isHosted()
    ? await hostedReport({ env: process.env, installations: openInstallations(), version: pkg.version })
    : await checkReport({ env: process.env, getConfig, getBuffer, version: pkg.version, settings: openStores().settings });
  return new Response(text, {
    status: ok ? 200 : 500,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
};

export const config = { path: '/check' };
