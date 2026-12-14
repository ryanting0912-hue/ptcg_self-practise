/**
 * 牌組讀取、正規化、統計與本機紀錄模組
 */
(function (global) {
  'use strict';

  const RECENT_STORAGE_KEY = 'ptcg_self_practise_recent_decks_v1';
  const MAX_RECENT_DECKS = 8;

  const CATEGORY_ORDER = ['寶可夢', '物品', '裝備', '寶可夢道具', '支援者', '競技場', '能量'];

  function extractDeckCode(rawInput) {
    if (!rawInput || typeof rawInput !== 'string') return '';
    const trimmed = rawInput.trim();
    if (!trimmed) return '';

    if (trimmed.includes('ptcgtw.shop') || trimmed.includes('?s=') || trimmed.includes('&s=')) {
      try {
        const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        const parsed = new URL(normalized);
        const code = parsed.searchParams.get('s') || parsed.searchParams.get('code') || parsed.searchParams.get('deck');
        if (code) return code.trim();
      } catch (_) {
        const match = trimmed.match(/[?&]s=([A-Za-z0-9_-]+)/);
        if (match) return match[1].trim();
      }
    }
    return trimmed;
  }

  function normalizeCard(raw, idx) {
    const count = Math.max(1, parseInt(raw['張數'] ?? raw.count ?? 1, 10) || 1);
    const primaryImg = raw.image_url || raw.imgur_url || raw.image_normal || '';
    const fallbackImg = raw.image_normal && raw.image_normal !== primaryImg ? raw.image_normal : (raw.imgur_url || '');

    return {
      variant_id: raw.variant_id ?? raw.id ?? `card_${idx}`,
      card_type: raw.card_type || '其他',
      color: raw.color || '',
      set_name: raw.set_name || '',
      set_no: raw.set_no || '',
      name_tw: raw.name_tw || raw.name || '未命名卡片',
      name_jp: raw.name_jp || '',
      name_en: raw.name_en || '',
      image_url: primaryImg,
      image_fallback: fallbackImg,
      evo_from: raw.evo_from || '',
      card_text: raw.card_text || '',
      ability_name: raw.ability_name || '',
      ability_text: raw.ability_text || '',
      attacks: Array.isArray(raw.attacks) ? raw.attacks.filter((a) => a && (a.n || a.t || a.d)) : [],
      description: raw.description || '',
      rarity: raw.rarity || '',
      set_stand: raw.set_stand || '',
      variant_type: raw.variant_type || '',
      count,
    };
  }

  /**
   * 幫 <img> 加上穩健的圖片備援（直連失敗 → image_normal → /api/image 代理）
   */
  function attachImageFallback(imgEl, card) {
    let stage = 0;
    imgEl.referrerPolicy = 'no-referrer';
    imgEl.loading = 'lazy';
    imgEl.src = card.image_url || card.image_fallback || '';
    imgEl.alt = card.name_tw || '';

    imgEl.onerror = function () {
      stage += 1;
      if (stage === 1 && card.image_fallback && imgEl.src !== card.image_fallback) {
        imgEl.src = card.image_fallback;
      } else if (stage === 2 && card.image_url) {
        imgEl.src = `/api/image?url=${encodeURIComponent(card.image_url)}`;
      } else if (stage === 3 && card.image_fallback) {
        imgEl.src = `/api/image?url=${encodeURIComponent(card.image_fallback)}`;
      } else {
        imgEl.onerror = null;
      }
    };
  }

  function computeDeckStats(cards) {
    const countsByType = {};
    let totalCount = 0;

    cards.forEach((card) => {
      const c = card.count || 1;
      totalCount += c;
      const type = card.card_type || '其他';
      countsByType[type] = (countsByType[type] || 0) + c;
    });

    const orderedTypes = Object.keys(countsByType).sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a);
      const ib = CATEGORY_ORDER.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b, 'zh-Hant');
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });

    return {
      totalCount,
      uniqueCount: cards.length,
      countsByType,
      orderedTypes,
    };
  }

  /**
   * 將牌組展開成逐張實例陣列（例如 60 張，每張有獨立 uid 供單人桌面操作）
   */
  function expandDeckToInstances(cards) {
    const instances = [];
    let seq = 1;
    cards.forEach((card) => {
      const copies = card.count || 1;
      for (let i = 0; i < copies; i += 1) {
        instances.push({
          uid: `c_${seq}_${card.variant_id}_${i}`,
          card,
        });
        seq += 1;
      }
    });
    return instances;
  }

  /**
   * 透過代理 API 從奶爸工作室讀取牌組
   */
  async function fetchDeck(rawInput) {
    const code = extractDeckCode(rawInput);
    if (!code) {
      throw new Error('請輸入奶爸工作室牌組連結（如 https://ptcgtw.shop/?s=LA85986）或牌組代碼。');
    }

    const response = await fetch('/api/deck', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({ url: rawInput, code }),
    });

    let payload;
    try {
      payload = await response.json();
    } catch (_) {
      throw new Error('無法連線至牌組讀取服務（/api/deck）。請確認伺服器已啟動（node server.js）。');
    }

    if (!response.ok || !payload.success || !Array.isArray(payload.deck)) {
      throw new Error(payload.message || '讀取牌組失敗，請確認連結或代碼是否正確。');
    }

    const cards = payload.deck.map(normalizeCard);
    const stats = computeDeckStats(cards);

    const deckBundle = {
      code: payload.code || code,
      source: payload.source || 'ptcgtw',
      sourceUrl: payload.sourceUrl || `https://ptcgtw.shop/?s=${encodeURIComponent(payload.code || code)}`,
      loadedAt: new Date().toISOString(),
      cards,
      stats,
    };

    saveRecentDeck(deckBundle);
    return deckBundle;
  }

  /**
   * 從使用者匯入的 JSON 物件建立牌組資料
   */
  function parseImportedJson(rawJson) {
    let deckArray = null;
    let code = 'LOCAL';
    let sourceUrl = null;

    if (Array.isArray(rawJson)) {
      deckArray = rawJson;
    } else if (rawJson && Array.isArray(rawJson.cards)) {
      deckArray = rawJson.cards;
      code = rawJson.code || 'LOCAL';
      sourceUrl = rawJson.sourceUrl || null;
    } else if (rawJson && Array.isArray(rawJson.deck)) {
      deckArray = rawJson.deck;
      code = rawJson.code || 'LOCAL';
      sourceUrl = rawJson.sourceUrl || null;
    }

    if (!deckArray || deckArray.length === 0) {
      throw new Error('JSON 檔案中找不到有效的牌組卡片資料。');
    }

    const cards = deckArray.map(normalizeCard);
    const stats = computeDeckStats(cards);

    return {
      code,
      source: 'json',
      sourceUrl,
      loadedAt: new Date().toISOString(),
      cards,
      stats,
    };
  }

  function formatDeckAsText(deckBundle) {
    const lines = [`=== PTCG 牌組：${deckBundle.code}（共 ${deckBundle.stats.totalCount} 張）===`];
    if (deckBundle.sourceUrl) {
      lines.push(`來源連結：${deckBundle.sourceUrl}`);
    }
    lines.push('');

    deckBundle.stats.orderedTypes.forEach((type) => {
      const group = deckBundle.cards.filter((c) => (c.card_type || '其他') === type);
      lines.push(`【${type}：${deckBundle.stats.countsByType[type]} 張】`);
      group.forEach((card) => {
        const setInfo = [card.set_name, card.set_no].filter(Boolean).join(' ');
        lines.push(`${card.count} × ${card.name_tw}${setInfo ? ` (${setInfo})` : ''}`);
      });
      lines.push('');
    });

    return lines.join('\n').trim();
  }

  function getRecentDecks() {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveRecentDeck(deckBundle) {
    try {
      const existing = getRecentDecks().filter((item) => item.code !== deckBundle.code);
      existing.unshift({
        code: deckBundle.code,
        totalCount: deckBundle.stats.totalCount,
        sourceUrl: deckBundle.sourceUrl,
        loadedAt: deckBundle.loadedAt,
        leadName: deckBundle.cards[0] ? deckBundle.cards[0].name_tw : '',
      });
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(existing.slice(0, MAX_RECENT_DECKS)));
    } catch (_) {
      // 忽略 localStorage 空間不足或隱私模式限制
    }
  }

  global.DeckLoader = {
    CATEGORY_ORDER,
    extractDeckCode,
    normalizeCard,
    attachImageFallback,
    computeDeckStats,
    expandDeckToInstances,
    fetchDeck,
    parseImportedJson,
    formatDeckAsText,
    getRecentDecks,
  };
})(window);
