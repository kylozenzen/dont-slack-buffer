// Live setup status for the setup page. Without ?key= it only says what works;
// with the right CHECK_KEY it also names the Slack workspace and Buffer account.
import { timingSafeEqual } from 'node:crypto';
import { setupStatus } from '../../src/health.js';
import { getBuffer, getSlack } from '../../src/runtime.js';
import { openStores } from '../../src/stores.js';
import { isHosted } from '../../src/tenant.js';
import pkg from '../../package.json' with { type: 'json' };

const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export default async (req) => {
  if (isHosted()) {
    return new Response(JSON.stringify({ hosted: true, version: pkg.version }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
  const given = new URL(req.url).searchParams.get('key') || '';
  const detailed = Boolean(process.env.CHECK_KEY) && same(given, process.env.CHECK_KEY);
  const { settings, health } = openStores();
  const body = await setupStatus({
    env: process.env, getBuffer, slack: getSlack(), health, settings, version: pkg.version, detailed,
  });
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
};

export const config = { path: '/status' };
