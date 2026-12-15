import { corsHeaders, originAllowed, getIceServers } from '../../turn-core.mjs';

export default async (req) => {
  const origin = req.headers.get('origin');
  const headers = corsHeaders(origin);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (!originAllowed(origin)) return new Response(JSON.stringify({ error: 'origin' }), { status: 403, headers });
  const ice = await getIceServers(process.env);
  if (!ice) return new Response(JSON.stringify({ error: 'not-configured' }), { status: 503, headers });
  return new Response(JSON.stringify(ice), { status: 200, headers });
};

export const config = { path: '/api/turn' };
