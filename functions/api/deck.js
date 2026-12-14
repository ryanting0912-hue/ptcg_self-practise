/**
 * Cloudflare Pages Function: /api/deck
 * 讓專案直接部署到 Cloudflare Pages 時也能無縫讀取奶爸工作室牌組。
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

const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export async function onRequest(context) {
  const { request } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  let rawInput = '';
  if (request.method === 'GET') {
    const u = new URL(request.url);
    rawInput = u.searchParams.get('code') || u.searchParams.get('url') || u.searchParams.get('s') || '';
  } else if (request.method === 'POST') {
    try {
      const body = await request.json();
      rawInput = body.url || body.code || body.input || '';
    } catch (_) {
      rawInput = '';
    }
  }

  const code = extractDeckCode(String(rawInput || ''));
  if (!code || !/^[A-Za-z0-9_-]{3,32}$/.test(code)) {
    return new Response(
      JSON.stringify({ success: false, message: '牌組連結或代碼格式不正確，請輸入奶爸工作室連結或代碼。' }),
      { status: 400, headers: CORS_HEADERS }
    );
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
        return new Response(
          JSON.stringify({
            success: true,
            code,
            source: ep.source,
            sourceUrl: ep.source.startsWith('ptcgtw') ? `https://ptcgtw.shop/?s=${encodeURIComponent(code)}` : null,
            message: data.message || '讀取成功',
            deck: data.deck,
          }),
          { status: 200, headers: CORS_HEADERS }
        );
      }
      if (data && data.message) lastMessage = data.message;
    } catch (err) {
      lastMessage = err.message || lastMessage;
    }
  }

  return new Response(JSON.stringify({ success: false, code, message: lastMessage }), {
    status: 404,
    headers: CORS_HEADERS,
  });
}
