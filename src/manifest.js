// The Slack app definition. The setup page fills in each person's own site address,
// so nobody has to edit JSON by hand.
export const BOT_SCOPES = [
  'commands',
  'chat:write',
  'chat:write.public',
  'files:read',
  'users:read',
  'reactions:read',
  'reactions:write',
  'channels:history',
  'groups:history',
];

export function buildManifest(origin) {
  const base = origin.replace(/\/$/, '');
  const url = `${base}/slack`;
  return {
    display_information: {
      name: 'Solo Kit',
      description: 'Send Slack messages and files to Buffer Ideas, and track monthly retainers.',
      background_color: '#231f20',
    },
    features: {
      app_home: {
        home_tab_enabled: false,
        messages_tab_enabled: true,
        messages_tab_read_only_enabled: true,
      },
      bot_user: { display_name: 'Solo Kit', always_online: true },
      shortcuts: [
        {
          name: 'Send to Buffer',
          type: 'message',
          callback_id: 'send_to_buffer',
          description: 'Save this message and its files as a Buffer idea',
        },
      ],
      slash_commands: [
        {
          command: '/buffer',
          url,
          description: 'Save an idea or upload files to Buffer',
          usage_hint: '[your idea] | last | help',
          should_escape: false,
        },
        {
          command: '/retainer',
          url,
          description: 'Posts delivered vs. promised this month',
          usage_hint: '[client] [recap] [last]',
          should_escape: false,
        },
      ],
    },
    oauth_config: {
      // Used by "Add to Slack" when this copy runs as a shared, hosted bot.
      redirect_urls: [`${base}/slack/oauth`],
      scopes: { bot: BOT_SCOPES },
    },
    settings: {
      event_subscriptions: { request_url: url, bot_events: ['reaction_added', 'app_uninstalled', 'tokens_revoked'] },
      interactivity: { is_enabled: true, request_url: url },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}

export function createAppLink(origin) {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(buildManifest(origin)))}`;
}
