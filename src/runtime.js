// Builds the shared pieces once per warm function instance.
import { WebClient } from '@slack/web-api';
import clientsFile from '../clients.json' with { type: 'json' };
import { loadClients } from './config.js';
import { createBufferClient } from './buffer.js';

let config;
let buffer;
let slack;

export const env = () => process.env;

export function getConfig() {
  if (!config) config = loadClients(clientsFile);
  return config;
}

export function getBuffer() {
  if (!buffer) {
    buffer = createBufferClient({
      apiKey: process.env.BUFFER_API_KEY,
      organizationId: process.env.BUFFER_ORG_ID || null, // optional: found automatically if blank
    });
  }
  return buffer;
}

export function getSlack() {
  if (!slack) slack = new WebClient(process.env.SLACK_BOT_TOKEN, { retryConfig: { retries: 1 } });
  return slack;
}
