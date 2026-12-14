/**
 * 卡片詳情檢視燈箱模組
 * 顯示高解析卡圖、繁中/日文/英文卡名、系列編號、特性、招式費用與效果文字。
 */
(function (global) {
  'use strict';

  const ENERGY_LABELS = {
    G: '草',
    R: '火',
    W: '水',
    L: '雷',
    P: '超',
    F: '鬥',
    D: '惡',
    M: '鋼',
    N: '龍',
    Y: '妖',
    C: '無',
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderEnergySymbols(costStr) {
    if (!costStr) return '';
    return escapeHtml(costStr).replace(/\[([A-Za-z])\]/g, (_, sym) => {
      const key = sym.toUpperCase();
      const label = ENERGY_LABELS[key] || key;
      return `<span class="energy-pip energy-pip--${key}" title="${label}能量">${label}</span>`;
    });
  }

  function initCardModal() {
    const backdrop = document.getElementById('card-detail-modal');
    const closeBtn = document.getElementById('btn-close-card-modal');
    const imgEl = document.getElementById('card-modal-img');
    const typeEl = document.getElementById('card-modal-type');
    const setEl = document.getElementById('card-modal-set');
    const titleEl = document.getElementById('card-modal-title');
    const altEl = document.getElementById('card-modal-alt-names');
    const bodyEl = document.getElementById('card-modal-body');

    function close() {
      backdrop.hidden = true;
    }

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !backdrop.hidden) close();
    });

    function open(card) {
      if (!card) return;
      global.DeckLoader.attachImageFallback(imgEl, card);

      const colorHtml = card.color ? ` ${renderEnergySymbols(card.color)}` : '';
      typeEl.innerHTML = `${escapeHtml(card.card_type || '卡片')}${colorHtml}`;

      const metaParts = [card.set_name, card.set_no, card.rarity].filter(Boolean);
      if (card.set_stand) metaParts.push(`賽制標記 ${card.set_stand}`);
      setEl.textContent = metaParts.join(' · ');

      titleEl.textContent = card.name_tw || '未命名卡片';
      altEl.textContent = [card.name_jp, card.name_en].filter(Boolean).join(' / ');

      const blocks = [];

      if (card.ability_name || card.ability_text) {
        blocks.push(`
          <div class="detail-block">
            <div class="detail-block__label">特性 · ${escapeHtml(card.ability_name)}</div>
            <div>${escapeHtml(card.ability_text).replace(/\n/g, '<br>')}</div>
          </div>
        `);
      }

      if (Array.isArray(card.attacks) && card.attacks.length > 0) {
        card.attacks.forEach((atk) => {
          blocks.push(`
            <div class="detail-block">
              <div class="attack-row">
                <div>
                  ${renderEnergySymbols(atk.c || '')}
                  <span class="attack-name">${escapeHtml(atk.n || '')}</span>
                </div>
                ${atk.d ? `<span class="attack-dmg">${escapeHtml(atk.d)}</span>` : ''}
              </div>
              ${atk.t ? `<div>${escapeHtml(atk.t).replace(/\n/g, '<br>')}</div>` : ''}
            </div>
          `);
        });
      }

      if (card.card_text) {
        blocks.push(`
          <div class="detail-block">
            <div class="detail-block__label">效果說明</div>
            <div>${escapeHtml(card.card_text).replace(/\n/g, '<br>')}</div>
          </div>
        `);
      }

      if (card.evo_from && card.card_type === '寶可夢') {
        const evoDisplay = card.evo_from.replace(/※/g, ' → ');
        blocks.push(`
          <div class="detail-block">
            <div class="detail-block__label">進化路線</div>
            <div>${escapeHtml(evoDisplay)}</div>
          </div>
        `);
      }

      if (card.description) {
        blocks.push(`
          <div class="detail-block">
            <div class="detail-block__label">圖鑑資訊</div>
            <div>${escapeHtml(card.description).replace(/\n/g, '<br>')}</div>
          </div>
        `);
      }

      bodyEl.innerHTML = blocks.length > 0
        ? blocks.join('')
        : '<div class="detail-block">無額外文字資料（請直接檢視左側卡面）。</div>';

      backdrop.hidden = false;
    }

    return { open, close };
  }

  global.CardModal = { initCardModal, renderEnergySymbols };
})(window);
