// "Add to Slack" (hosted mode): start the install, and finish it when Slack sends people back.
import { slackInstall, slackOAuthCallback } from '../../src/web.js';
import { openInstallations } from '../../src/stores.js';
import { isHosted } from '../../src/tenant.js';

export default async (req, context) => {
  if (!isHosted()) return Response.redirect(new URL('/', req.url), 302);
  const env = process.env;
  if (new URL(req.url).pathname === '/slack/install') return slackInstall({ req, env });
  return slackOAuthCallback({ req, env, installations: openInstallations(), waitUntil: (p) => context.waitUntil(p) });
};

export const config = { path: ['/slack/install', '/slack/oauth'] };
