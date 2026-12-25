import { PUBLISH_REQUESTS } from './utils.js';
import { daFetch } from './api.js';

const REQUESTS_HREF = `${PUBLISH_REQUESTS}/api/access-requests`;

const send = (url, opts) => daFetch({ url, opts }).catch(() => new Response('', { status: 503 }));

const post = (url, json) => send(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(json),
});

// Helix 6 only: users who can only view a site can't write to it, so a worker keeps their requests.
export const accessRequests = {
  list: ({ org, site }) => send(`${REQUESTS_HREF}?org=${org}&site=${site}`),
  create: ({ org, site, role }) => post(REQUESTS_HREF, { org, site, role }),
  clear: ({ org, site, email }) => post(`${REQUESTS_HREF}/clear`, { org, site, email }),
};
