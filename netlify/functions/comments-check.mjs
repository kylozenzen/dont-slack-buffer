// Every 5 minutes: look for new comments on your social posts and post them in Slack.
// Does nothing until comment alerts are switched on with /buffer setup or /buffer comments here.
import { checkComments } from '../../src/comments.js';
import { getBuffer, getSlack } from '../../src/runtime.js';
import { openStores } from '../../src/stores.js';

export default async () => {
  if (!process.env.BUFFER_API_KEY || !process.env.SLACK_BOT_TOKEN) return;
  const { settings, commentState } = openStores();
  try {
    const result = await checkComments({ buffer: getBuffer(), slack: getSlack(), settings, state: commentState });
    if (result.status !== 'off') console.log('comments check', JSON.stringify(result));
  } catch (e) {
    console.error('comments check failed:', e.message);
  }
};

export const config = { schedule: '*/5 * * * *' };
