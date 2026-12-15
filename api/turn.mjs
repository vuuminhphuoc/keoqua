import { corsHeaders, originAllowed, getIceServers } from '../turn-core.mjs';

export default async function handler(req, res) {
  const origin = req.headers.origin;
  for (const [k, v] of Object.entries(corsHeaders(origin))) res.setHeader(k, v);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!originAllowed(origin)) return res.status(403).send(JSON.stringify({ error: 'origin' }));
  const ice = await getIceServers(process.env);
  if (!ice) return res.status(503).send(JSON.stringify({ error: 'not-configured' }));
  return res.status(200).send(JSON.stringify(ice));
}
