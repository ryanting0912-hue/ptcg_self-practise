/**
 * Vercel Serverless Function: /api/image
 * 僅限白名單網域的 PTCG 卡圖備援代理。
 */

const ALLOWED_IMAGE_HOSTS = new Set([
  'v1.imagehub.cc',
  'i.imgur.com',
  'ptcgtw.shop',
  'asia.pokemon-card.com',
  'www.pokemon-card.com',
]);

module.exports = async function handler(req, res) {
  const imageUrlRaw = (req.query && req.query.url) || '';
  let targetUrl;
  try {
    targetUrl = new URL(String(imageUrlRaw));
  } catch (_) {
    return res.status(400).send('Invalid image URL');
  }

  if (targetUrl.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(targetUrl.hostname)) {
    return res.status(403).send('Host not allowed');
  }

  try {
    const upstream = await fetch(targetUrl.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Referer': 'https://ptcgtw.shop/',
      },
    });
    if (!upstream.ok) {
      return res.status(upstream.status).send('Image fetch failed');
    }
    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(200).send(buf);
  } catch (_) {
    return res.status(502).send('Image fetch failed');
  }
};
