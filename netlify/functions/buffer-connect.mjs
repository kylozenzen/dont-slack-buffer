// "Connect Buffer" (hosted mode): send people to Buffer's sign-in, then save the tokens.
import { bufferConnect, bufferCallback } from '../../src/web.js';
import { openInstallations, blobStore } from '../../src/stores.js';
import { isHosted } from '../../src/tenant.js';

export default async (req, context) => {
  if (!isHosted() || !process.env.BUFFER_CLIENT_ID) return Response.redirect(new URL('/', req.url), 302);
  const env = process.env;
  const pending = blobStore('installations');
  if (new URL(req.url).pathname === '/buffer/connect') return bufferConnect({ req, env, pending });
  return bufferCallback({ req, env, pending, installations: openInstallations(), waitUntil: (p) => context.waitUntil(p) });
};

export const config = { path: ['/buffer/connect', '/buffer/callback'] };
