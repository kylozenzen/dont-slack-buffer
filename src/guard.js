// Who may use the bot. By default: full members of the workspace it's installed in.
// Not: people from other companies in shared (Slack Connect) channels, guests, or bots.
// `allowedUsers` in clients.json narrows it to a list; `allowGuests: true` lets guests in.

export function createGuard(slack, { log = console } = {}) {
  let home = null; // { teamId, enterpriseId }
  const cache = new Map(); // userId -> { ok, reason }

  async function homeTeam() {
    if (!home) {
      const a = await slack.auth.test();
      home = { teamId: a.team_id, enterpriseId: a.enterprise_id || null };
    }
    return home;
  }

  return {
    // → { ok: boolean, reason: string|null }
    async check(userId, config) {
      if (!userId) return { ok: false, reason: 'no user' };
      if (config.allowedUsers.length) {
        return config.allowedUsers.includes(userId)
          ? { ok: true, reason: null }
          : { ok: false, reason: 'not in allowedUsers' };
      }
      if (cache.has(userId)) return cache.get(userId);

      let user;
      try {
        user = (await slack.users.info({ user: userId })).user;
      } catch (e) {
        const code = e.data?.error;
        if (code === 'user_not_found' || code === 'user_not_visible') {
          return remember(userId, { ok: false, reason: 'outside this workspace' });
        }
        log.error?.('guard: users.info failed, allowing', e);
        return { ok: true, reason: null }; // Slack hiccup: don't block your own team
      }

      let h;
      try {
        h = await homeTeam();
      } catch (e) {
        log.error?.('guard: auth.test failed, allowing', e);
        return { ok: true, reason: null };
      }
      return remember(userId, decide(user, h, config));
    },
  };

  function remember(id, v) {
    cache.set(id, v);
    return v;
  }
}

export function decide(user, home, config) {
  if (!user) return { ok: false, reason: 'unknown user' };
  if (user.is_bot) return { ok: false, reason: 'bot' };
  if (user.is_stranger) return { ok: false, reason: 'outside this workspace' };
  const sameTeam = user.team_id === home.teamId
    || (home.enterpriseId && user.enterprise_user?.enterprise_id === home.enterpriseId);
  if (!sameTeam) return { ok: false, reason: 'outside this workspace' };
  if ((user.is_restricted || user.is_ultra_restricted) && !config.allowGuests) {
    return { ok: false, reason: 'guest' };
  }
  return { ok: true, reason: null };
}

export const allowEveryone = { async check() { return { ok: true, reason: null }; } };

export const NOT_ALLOWED = "This bot only works for members of the workspace that set it up.";
