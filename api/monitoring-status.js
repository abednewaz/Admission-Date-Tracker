import { getMonitoringStatus } from './_admissionData.js';

export default async function handler(req, res) {
  res.setHeader('Allow', 'GET, HEAD');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const statusPayload = await getMonitoringStatus();
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
    if (req.method === 'HEAD') {
      return res.status(200).end();
    }
    return res.status(200).json(statusPayload);
  } catch (err) {
    console.error('Monitoring status error:', err);
    return res.status(500).json({ error: 'Could not load monitoring status.' });
  }
}
