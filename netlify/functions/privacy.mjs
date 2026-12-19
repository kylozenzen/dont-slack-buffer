import { privacy } from '../../src/web.js';

export default async () => privacy({ env: process.env });

export const config = { path: '/privacy' };
