/**
 * PTCG 單人練習室 — 本機開發與 API 代理伺服器
 * 零外部依賴，直接使用 Node.js 內建模組啟動。
 *
 * 用途：
 * 1. 提供靜態網頁檔案 (index.html / styles.css / js/*)
 * 2. 提供 /api/deck 代理端點，解決瀏覽器直接呼叫 ptcgtw.shop API 的 CORS 限制
 * 3. 提供 /api/image 圖片代理備援，處理部分圖床 Referer 或跨域載入問題
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT_DIR = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const ALLOWED_IMAGE_HOSTS = new Set([
  'v1.imagehub.cc',
  'i.imgur.com',
  'ptcgtw.shop',
  'asia.pokemon-card.com',
  'www.pokemon-card.com',
]);

/**
 * 從完整網址或純代碼字串中萃取牌組代碼
 */
function extractDeckCode(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return '';
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  // 嘗試解析為 URL（支援有無協定前綴）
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

/**
 * 發送 POST JSON 請求至 ptcgtw.shop API
 */
function postJsonToPtcgtw(endpointPath, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request(
      {
        hostname: 'ptcgtw.shop',
        port: 443,
        path: endpointPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          'User-Agent': 'PTCG-Self-Practise/1.0',
          'Origin': 'https://ptcgtw.shop',
          'Referer': 'https://ptcgtw.shop/',
        },
        timeout: 15000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8');
          try {
            const json = JSON.parse(text);
            resolve({ status: res.statusCode, data: json });
          } catch (err) {
            reject(new Error(`上游回傳非 JSON 格式 (HTTP ${res.statusCode})`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('連線至奶爸工作室逾時，請稍後再試'));
    });
    req.on('error', (err) => reject(err));
    req.write(body);
    req.end();
  });
}

/**
 * 依代碼格式向奶爸工作室取得牌組資料
 */
async function fetchDeckFromPtcgtw(rawInput) {
  const code = extractDeckCode(rawInput);

  if (!code || !/^[A-Za-z0-9_-]{3,32}$/.test(code)) {
    return {
      status: 400,
      body: {
        success: false,
        message: '牌組連結或代碼格式不正確，請貼上奶爸工作室連結（例如 https://ptcgtw.shop/?s=LA85986）或牌組代碼。',
      },
    };
  }

  // 含連字號（如官方代碼 xxxxxx-xxxxxx-xxxxxx）先查台灣官網再查日本官網
  const isOfficialFormat = code.includes('-') && code.length >= 12;
  const endpoints = isOfficialFormat
    ? [
        { path: '/index_function/api/23_02_load_deck_tw_official_api.php', source: 'tw_official' },
        { path: '/index_function/api/23_03_load_deck_jp_official_api.php', source: 'jp_official' },
        { path: '/battle_v5/api/deck.php', source: 'ptcgtw' },
      ]
    : [
        { path: '/battle_v5/api/deck.php', source: 'ptcgtw' },
        { path: '/index_function/api/23_01_load_deck_ptcgtw_api.php', source: 'ptcgtw_main' },
      ];

  let lastMessage = '找不到此牌組代碼，請確認連結或代碼是否正確。';

  for (const ep of endpoints) {
    try {
      const result = await postJsonToPtcgtw(ep.path, { code });
      if (result.data && result.data.success && Array.isArray(result.data.deck) && result.data.deck.length > 0) {
        return {
          status: 200,
          body: {
            success: true,
            code,
            source: ep.source,
            sourceUrl: ep.source.startsWith('ptcgtw') ? `https://ptcgtw.shop/?s=${encodeURIComponent(code)}` : null,
            message: result.data.message || '讀取成功',
            deck: result.data.deck,
          },
        };
      }
      if (result.data && result.data.message) {
        lastMessage = result.data.message;
      }
    } catch (err) {
      lastMessage = err.message || lastMessage;
    }
  }

  return {
    status: 404,
    body: {
      success: false,
      code,
      message: lastMessage,
    },
  };
}

/**
 * 讀取請求 Body (限制 64KB)
 */
function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 65536) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

/**
 * 圖片代理（僅限白名單網域）
 */
function handleImageProxy(res, imageUrlRaw) {
  let targetUrl;
  try {
    targetUrl = new URL(imageUrlRaw);
  } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Invalid image URL');
    return;
  }

  if (targetUrl.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(targetUrl.hostname)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Host not allowed');
    return;
  }

  const upstreamReq = https.get(
    targetUrl.toString(),
    {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Referer': 'https://ptcgtw.shop/',
      },
      timeout: 12000,
    },
    (upstreamRes) => {
      if (upstreamRes.statusCode >= 300 && upstreamRes.statusCode < 400 && upstreamRes.headers.location) {
        handleImageProxy(res, upstreamRes.headers.location);
        return;
      }
      res.writeHead(upstreamRes.statusCode || 200, {
        'Content-Type': upstreamRes.headers['content-type'] || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      });
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Image fetch failed');
    }
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // CORS Preflight
  if (req.method === 'OPTIONS' && pathname.startsWith('/api/')) {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  // API: 讀取牌組
  if (pathname === '/api/deck') {
    try {
      let rawInput = '';
      if (req.method === 'GET') {
        rawInput = parsedUrl.searchParams.get('code') || parsedUrl.searchParams.get('url') || parsedUrl.searchParams.get('s') || '';
      } else if (req.method === 'POST') {
        const bodyText = await readRequestBody(req);
        const bodyJson = bodyText ? JSON.parse(bodyText) : {};
        rawInput = bodyJson.url || bodyJson.code || bodyJson.input || '';
      } else {
        sendJson(res, 405, { success: false, message: 'Method not allowed' });
        return;
      }

      const result = await fetchDeckFromPtcgtw(rawInput);
      sendJson(res, result.status, result.body);
    } catch (err) {
      sendJson(res, 500, {
        success: false,
        message: err.message || '伺服器讀取牌組時發生錯誤',
      });
    }
    return;
  }

  // API: 圖片代理備援
  if (pathname === '/api/image' && req.method === 'GET') {
    const imgUrl = parsedUrl.searchParams.get('url') || '';
    handleImageProxy(res, imgUrl);
    return;
  }

  // 靜態檔案服務
  let filePath = pathname === '/' ? '/index.html' : pathname;
  try {
    filePath = decodeURIComponent(filePath);
  } catch (_) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const resolvedPath = path.resolve(ROOT_DIR, '.' + filePath);
  if (!resolvedPath.startsWith(ROOT_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  // 阻擋存取伺服器原始碼與隱藏檔
  const baseName = path.basename(resolvedPath);
  if (baseName.startsWith('.') || baseName === 'server.js' || resolvedPath.includes(`${path.sep}api${path.sep}`) || resolvedPath.includes(`${path.sep}functions${path.sep}`)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(resolvedPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(resolvedPath).pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`PTCG 單人練習室伺服器已啟動：http://localhost:${PORT}`);
});
