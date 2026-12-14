/**
 * Vercel Serverless Function: /api/deck
 * 讓專案直接部署到 Vercel 時也能無縫讀取奶爸工作室牌組連結與代碼。
 */

function extractDeckCode(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return '';
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.includes('ptcgtw.shop') || trimmed.includes('?s=') || trimmed.includes('&s=')) {
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(normalized);
      const sParam = parsed.searchParams.get('s') || parsed.searchParams.get('code') || parsed.searchParams.get('deck');
      if (sParam) return sParam.trim();
    } catch (_) {
      const match = trimmed.match(/[?&]s=([A-Za-z0-9_-]+)/);
      if (match) return match[1].trim();
    }
  }
  return trimmed;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const rawInput =
    req.method === 'GET'
      ? req.query.code || req.query.url || req.query.s || ''
      : (req.body && (req.body.url || req.body.code || req.body.input)) || '';

  const code = extractDeckCode(String(rawInput || ''));
  if (!code || !/^[A-Za-z0-9_-]{3,32}$/.test(code)) {
    return res.status(400).json({
      success: false,
      message: '牌組連結或代碼格式不正確，請輸入奶爸工作室連結或代碼。',
    });
  }

  const isOfficialFormat = code.includes('-') && code.length >= 12;
  const endpoints = isOfficialFormat
    ? [
        { url: 'https://ptcgtw.shop/index_function/api/23_02_load_deck_tw_official_api.php', source: 'tw_official' },
        { url: 'https://ptcgtw.shop/index_function/api/23_03_load_deck_jp_official_api.php', source: 'jp_official' },
        { url: 'https://ptcgtw.shop/battle_v5/api/deck.php', source: 'ptcgtw' },
      ]
    : [
        { url: 'https://ptcgtw.shop/battle_v5/api/deck.php', source: 'ptcgtw' },
        { url: 'https://ptcgtw.shop/index_function/api/23_01_load_deck_ptcgtw_api.php', source: 'ptcgtw_main' },
      ];

  let lastMessage = '找不到此牌組代碼，請確認連結或代碼是否正確。';

  for (const ep of endpoints) {
    try {
      const response = await fetch(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Origin': 'https://ptcgtw.shop',
          'Referer': 'https://ptcgtw.shop/',
        },
        body: JSON.stringify({ code }),
      });
      const data = await response.json();
      if (data && data.success && Array.isArray(data.deck) && data.deck.length > 0) {
        return res.status(200).json({
          success: true,
          code,
          source: ep.source,
          sourceUrl: ep.source.startsWith('ptcgtw') ? `https://ptcgtw.shop/?s=${encodeURIComponent(code)}` : null,
          message: data.message || '讀取成功',
          deck: data.deck,
        });
      }
      if (data && data.message) lastMessage = data.message;
    } catch (err) {
      lastMessage = err.message || lastMessage;
    }
  }

  return res.status(404).json({ success: false, code, message: lastMessage });
};
