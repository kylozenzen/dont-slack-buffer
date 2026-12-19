import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupStatus, stepStates, memoryHealthLog, createHealthLog, REQUIRED_SCOPES, resetStatusCache } from '../src/health.js';
import { memorySettings } from '../src/settings.js';
import { memoryStore } from '../src/event-log.js';
import { setupPage } from '../src/setup-page.js';

const fullEnv = { BUFFER_API_KEY: 'k', SLACK_BOT_TOKEN: 'xoxb', SLACK_SIGNING_SECRET: 's', CHECK_KEY: 'pw' };
const goodBuffer = () => ({ async org() { return 'o1'; }, async listOrganizations() { return [{ id: 'o1', name: 'Ben Campbell' }]; } });
const slackWith = (scopes, { error } = {}) => ({
  auth: {
    async test() {
      if (error) { const e = new Error('x'); e.data = { error }; throw e; }
      return { team: 'Hire Ben Campbell', user: 'solo_kit', bot_id: 'B1', response_metadata: { scopes } };
    },
  },
  bots: { async info() { return { bot: { app_id: 'A0CSY00770A' } }; } },
});

async function status(opts = {}) {
  resetStatusCache();
  return setupStatus({
    env: fullEnv, getBuffer: goodBuffer, slack: slackWith(REQUIRED_SCOPES), health: memoryHealthLog(), settings: memorySettings(),
    useCache: false, ...opts,
  });
}

test('nothing set → step 1 is current', async () => {
  const st = await status({ env: {} });
  const s = stepStates(st);
  assert.equal(s.current, 'buffer');
  assert.equal(s.count, 0);
  assert.equal(s.ready, false);
});

test('everything working with an up-to-date app → ready, only optional comments left', async () => {
  const health = memoryHealthLog();
  await health.slackReached();
  const st = await status({ health, detailed: true });
  assert.equal(st.buffer.orgName, 'Ben Campbell');
  assert.equal(st.slack.team, 'Hire Ben Campbell');
  assert.equal(st.slack.appId, 'A0CSY00770A');
  const s = stepStates(st);
  assert.equal(s.ready, true);
  assert.equal(s.current, 'comments');
});

test('an older Slack app shows exactly which permissions are missing', async () => {
  const old = REQUIRED_SCOPES.filter((x) => x !== 'chat:write.public');
  const st = await status({ slack: slackWith(old) });
  assert.deepEqual(st.slack.missingScopes, ['chat:write.public']);
  assert.equal(stepStates(st).current, 'upToDate');
});

test('bad Slack token and bad Buffer key give plain fixes', async () => {
  const st = await status({
    slack: slackWith([], { error: 'invalid_auth' }),
    getBuffer: () => ({ async org() { throw new Error('Buffer rejected the API key.'); } }),
    detailed: true,
  });
  assert.equal(st.buffer.ok, false);
  assert.match(st.buffer.error, /rejected/);
  assert.match(st.slack.error, /didn't accept the bot token/);
  assert.equal(stepStates(st).current, 'buffer');
});

test('public status hides workspace and Buffer account names', async () => {
  const st = await status({ detailed: false });
  assert.equal(st.slack.team, undefined);
  assert.equal(st.slack.botName, undefined);
  assert.equal(st.buffer.orgName, undefined);
  assert.equal(st.buffer.ok, true);
  assert.ok(!JSON.stringify(st).includes('Hire Ben Campbell'));
});

test('health log stores the last Slack visit', async () => {
  const log = createHealthLog(memoryStore());
  assert.equal((await log.get()).lastSlackAt, undefined);
  await log.slackReached(Date.parse('2026-12-18T20:00:00Z'));
  assert.equal((await log.get()).lastSlackAt, '2026-12-18T20:00:00.000Z');
});

test('setup page embeds status safely and links to Netlify when the site name is known', () => {
  const html = setupPage({
    origin: 'https://dontslackbuffer.netlify.app',
    env: { SITE_NAME: 'dontslackbuffer' },
    version: '0.6.0',
    status: { buffer: { set: true, ok: true }, slack: { tokenSet: true, secretSet: true, ok: true, missingScopes: [], team: '</script><b>x' }, reaching: {}, comments: {} },
  });
  assert.ok(html.includes('https://app.netlify.com/sites/dontslackbuffer/configuration/env'));
  assert.ok(!html.includes('</script><b>x'));
});
