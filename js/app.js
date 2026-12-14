/**
 * 主應用程式控制器
 * 支援：
 * - 單副與雙邊（我方 P1 / 對手 P2）奶爸工作室連結讀取
 * - 一鍵測試載入範例（單副 LA85986 或 雙邊 QN93459 vs UH19340）
 * - 牌組檢視（展開 60 張 / 合併統計 / 類別篩選 / 縮放 / JSON 匯入匯出）
 * - 進入單人練習（1P）或雙邊模擬對戰（2P）
 */
(function () {
  'use strict';

  const toastContainer = document.getElementById('toast-container');

  function showToast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 2600);
  }

  const cardModal = window.CardModal.initCardModal();
  const tabletop = window.Tabletop.createTabletop({ cardModal, showToast });

  // 應用程式狀態
  const decks = { p1: null, p2: null };
  let importTargetSlot = 'p1'; // 'p1' | 'p2'
  let previewSlot = 'p1';      // 目前下方牌組預覽區顯示的槽位
  let displayMode = 'expanded';
  let activeCategoryFilter = 'ALL';

  // DOM 參考
  const tabDeck = document.getElementById('tab-deck');
  const tabTable = document.getElementById('tab-table');
  const navDeckBadge = document.getElementById('nav-deck-badge');
  const viewDeck = document.getElementById('view-deck');
  const viewTable = document.getElementById('view-table');

  const importForm = document.getElementById('deck-import-form');
  const deckInput = document.getElementById('deck-url-input');
  const btnClearInput = document.getElementById('btn-clear-input');
  const btnLoadDeck = document.getElementById('btn-load-deck');
  const btnTargetP1 = document.getElementById('btn-target-p1');
  const btnTargetP2 = document.getElementById('btn-target-p2');
  const btnTrySample = document.getElementById('btn-try-sample');
  const btnTryDualSample = document.getElementById('btn-try-dual-sample');
  const statusBanner = document.getElementById('import-status');

  // 雙邊槽位卡片 DOM
  const slotCardP1 = document.getElementById('slot-card-p1');
  const slotCardP2 = document.getElementById('slot-card-p2');
  const slotP1Count = document.getElementById('slot-p1-count');
  const slotP2Count = document.getElementById('slot-p2-count');
  const slotP1Name = document.getElementById('slot-p1-name');
  const slotP2Name = document.getElementById('slot-p2-name');
  const btnPreviewP1 = document.getElementById('btn-preview-p1');
  const btnPreviewP2 = document.getElementById('btn-preview-p2');
  const btnDeleteP1 = document.getElementById('btn-delete-p1');
  const btnDeleteP2 = document.getElementById('btn-delete-p2');
  const btnSwapSlots = document.getElementById('btn-swap-slots');
  const btnMirrorP1 = document.getElementById('btn-mirror-p1');
  const btnLaunchSolo = document.getElementById('btn-launch-solo');
  const btnLaunchDual = document.getElementById('btn-launch-dual');

  // 主題切換與刪除確認彈窗 DOM
  const btnThemeToggle = document.getElementById('btn-theme-toggle');
  const elThemeToggleLabel = document.getElementById('theme-toggle-label');
  const elConfirmBackdrop = document.getElementById('confirm-modal');
  const elConfirmMessage = document.getElementById('confirm-modal-message');
  const btnConfirmYes = document.getElementById('btn-confirm-yes');
  const btnConfirmNo = document.getElementById('btn-confirm-no');
  let pendingDeleteSlot = null;

  const THEME_STORAGE_KEY = 'ptcg_theme_mode_v1';

  function applyTheme(mode) {
    const isDark = mode === 'dark';
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    const iconEl = btnThemeToggle.querySelector('.theme-toggle-btn__icon');
    if (iconEl) iconEl.textContent = isDark ? '☀️' : '🌙';
    elThemeToggleLabel.textContent = isDark ? '切換淺色模式' : '切換深色模式';
    btnThemeToggle.setAttribute('aria-label', isDark ? '切換淺色模式' : '切換深色模式');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch (_) {
      // 忽略本機儲存限制
    }
  }

  function initTheme() {
    let saved = 'light';
    try {
      const raw = localStorage.getItem(THEME_STORAGE_KEY);
      if (raw === 'dark' || raw === 'light') saved = raw;
    } catch (_) {
      saved = 'light';
    }
    applyTheme(saved);
  }

  function openDeleteConfirm(slot) {
    if (!decks[slot]) return;
    pendingDeleteSlot = slot;
    elConfirmMessage.textContent = '是否刪除當前牌組？';
    elConfirmBackdrop.hidden = false;
    btnConfirmYes.focus();
  }

  function closeDeleteConfirm() {
    elConfirmBackdrop.hidden = true;
    pendingDeleteSlot = null;
  }

  function performDeleteSlot(slot) {
    if (!slot || !decks[slot]) return;
    const slotLabel = slot === 'p1' ? '我方 P1' : '對手 P2';
    decks[slot] = null;

    if (previewSlot === slot) {
      previewSlot = decks.p1 ? 'p1' : (decks.p2 ? 'p2' : 'p1');
    }

    if (typeof tabletop.clearMatch === 'function') {
      tabletop.clearMatch();
    }

    syncUrlParams();
    renderSlotsSummary();
    renderPreviewWorkspace(previewSlot);

    if (!decks.p1 && !decks.p2) {
      setStatus(null, '');
    } else {
      setStatus('info', `已刪除 ${slotLabel} 牌組。`);
    }
    showToast(`已刪除 ${slotLabel} 當前牌組`);
  }

  const recentBar = document.getElementById('recent-decks-bar');
  const recentList = document.getElementById('recent-decks-list');

  const emptyGuide = document.getElementById('deck-empty-state');
  const deckWorkspace = document.getElementById('deck-workspace');
  const deckPreviewOwnerTag = document.getElementById('deck-preview-owner-tag');
  const deckTitle = document.getElementById('deck-title');
  const deckCountPill = document.getElementById('deck-count-pill');
  const deckSourceLink = document.getElementById('deck-source-link');
  const categoryPillsEl = document.getElementById('deck-category-pills');
  const deckCardGrid = document.getElementById('deck-card-grid');

  const btnModeExpanded = document.getElementById('btn-mode-expanded');
  const btnModeGrouped = document.getElementById('btn-mode-grouped');
  const sizeSlider = document.getElementById('card-size-slider');

  const btnEnterTableSolo = document.getElementById('btn-enter-table-solo');
  const btnEnterTableDual = document.getElementById('btn-enter-table-dual');
  const btnBackToDeck = document.getElementById('btn-back-to-deck');
  const btnCopyDecklist = document.getElementById('btn-copy-decklist');
  const btnExportJson = document.getElementById('btn-export-json');
  const btnCopyShareLink = document.getElementById('btn-copy-share-link');
  const btnImportJsonNav = document.getElementById('btn-import-json-nav');
  const inputJsonFile = document.getElementById('input-json-file');

  function getPreviewDeck() {
    return decks[previewSlot] || decks.p1 || decks.p2 || null;
  }

  function setStatus(type, message) {
    if (!message) {
      statusBanner.hidden = true;
      return;
    }
    statusBanner.className = `status-banner status-banner--${type}`;
    statusBanner.textContent = message;
    statusBanner.hidden = false;
  }

  function setImportTargetSlot(slot) {
    importTargetSlot = slot;
    btnTargetP1.classList.toggle('is-active', slot === 'p1');
    btnTargetP2.classList.toggle('is-active', slot === 'p2');
    slotCardP1.classList.toggle('is-selected', slot === 'p1');
    slotCardP2.classList.toggle('is-selected', slot === 'p2');
    deckInput.placeholder =
      slot === 'p1'
        ? '貼上我方 P1 牌組連結（如 https://ptcgtw.shop/?s=QN93459）或代碼'
        : '貼上對手 P2 牌組連結（如 https://ptcgtw.shop/?s=UH19340）或代碼';
  }

  function syncUrlParams() {
    const nextUrl = new URL(window.location.href);
    if (decks.p1 && decks.p1.code && decks.p1.source !== 'json') {
      nextUrl.searchParams.set('s', decks.p1.code);
    } else {
      nextUrl.searchParams.delete('s');
    }
    if (decks.p2 && decks.p2.code && decks.p2.source !== 'json') {
      nextUrl.searchParams.set('p2', decks.p2.code);
    } else {
      nextUrl.searchParams.delete('p2');
    }
    window.history.replaceState({}, '', nextUrl.toString());
  }

  function renderSlotsSummary() {
    if (decks.p1) {
      const lead = decks.p1.cards[0] ? decks.p1.cards[0].name_tw : '';
      slotP1Count.textContent = `${decks.p1.stats.totalCount} 張 · ${decks.p1.stats.uniqueCount} 種`;
      slotP1Name.textContent = `${decks.p1.code}${lead ? `（${lead}…）` : ''}`;
      btnPreviewP1.disabled = false;
      btnDeleteP1.disabled = false;
    } else {
      slotP1Count.textContent = '尚未載入';
      slotP1Name.textContent = '請貼上奶爸工作室牌組連結';
      btnPreviewP1.disabled = true;
      btnDeleteP1.disabled = true;
    }

    if (decks.p2) {
      const lead = decks.p2.cards[0] ? decks.p2.cards[0].name_tw : '';
      slotP2Count.textContent = `${decks.p2.stats.totalCount} 張 · ${decks.p2.stats.uniqueCount} 種`;
      slotP2Name.textContent = `${decks.p2.code}${lead ? `（${lead}…）` : ''}`;
      btnPreviewP2.disabled = false;
      btnDeleteP2.disabled = false;
    } else {
      slotP2Count.textContent = '尚未載入';
      slotP2Name.textContent = '可載入另一副牌組進行雙邊對戰';
      btnPreviewP2.disabled = true;
      btnDeleteP2.disabled = true;
    }

    const hasP1 = Boolean(decks.p1);
    const hasBoth = Boolean(decks.p1 && decks.p2);
    btnSwapSlots.disabled = !hasP1 && !decks.p2;
    btnMirrorP1.disabled = !hasP1;
    btnLaunchSolo.disabled = !hasP1;
    btnLaunchDual.disabled = !hasP1;
    btnLaunchDual.textContent = hasBoth ? '開始雙邊對戰 →' : '雙邊對戰（鏡像）→';

    tabTable.disabled = !hasP1 && !decks.p2;
    if (hasBoth) {
      navDeckBadge.textContent = `${decks.p1.code} vs ${decks.p2.code}`;
      navDeckBadge.hidden = false;
    } else if (hasP1) {
      navDeckBadge.textContent = `${decks.p1.code} · ${decks.p1.stats.totalCount}張`;
      navDeckBadge.hidden = false;
    } else if (decks.p2) {
      navDeckBadge.textContent = `P2 ${decks.p2.code}`;
      navDeckBadge.hidden = false;
    } else {
      navDeckBadge.hidden = true;
    }
  }

  function switchView(targetView) {
    const hasAnyDeck = Boolean(decks.p1 || decks.p2);
    const showTable = targetView === 'table' && hasAnyDeck;
    viewDeck.classList.toggle('is-visible', !showTable);
    viewTable.classList.toggle('is-visible', showTable);

    tabDeck.classList.toggle('is-active', !showTable);
    tabDeck.setAttribute('aria-selected', String(!showTable));
    tabTable.classList.toggle('is-active', showTable);
    tabTable.setAttribute('aria-selected', String(showTable));

    if (showTable) {
      if (!tabletop.hasActiveMatch()) {
        const p1 = decks.p1 || decks.p2;
        const p2 = decks.p2 || p1;
        const mode = decks.p1 && decks.p2 ? 'dual' : 'solo';
        tabletop.initMatch({ p1Deck: p1, p2Deck: p2, mode, autoSetup: true });
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function launchBattle(mode) {
    const p1 = decks.p1 || decks.p2;
    if (!p1) {
      setStatus('error', '請先至少讀取一副牌組。');
      return;
    }
    const p2 = decks.p2 || p1;
    if (mode === 'dual' && !decks.p2) {
      decks.p2 = p1;
      renderSlotsSummary();
      showToast(`尚未指定對手 P2，已自動複製 ${p1.code} 進行雙邊鏡像對戰`);
    }
    tabletop.initMatch({ p1Deck: p1, p2Deck: p2, mode, autoSetup: true });
    switchView('table');
  }

  function renderRecentDecks() {
    const recents = window.DeckLoader.getRecentDecks();
    if (recents.length === 0) {
      recentBar.hidden = true;
      return;
    }
    recentBar.hidden = false;
    recentList.innerHTML = '';
    recents.forEach((item) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'recent-chip';
      chip.innerHTML = `<span>${item.code}</span><span class="recent-chip__meta">${item.totalCount}張${item.leadName ? ` · ${item.leadName}` : ''}</span>`;
      chip.addEventListener('click', () => {
        deckInput.value = item.sourceUrl || item.code;
        btnClearInput.hidden = false;
        handleLoadDeck(deckInput.value, importTargetSlot);
      });
      recentList.appendChild(chip);
    });
  }

  function renderCategoryPills() {
    const activeDeck = getPreviewDeck();
    if (!activeDeck) return;
    const { totalCount, countsByType, orderedTypes } = activeDeck.stats;
    categoryPillsEl.innerHTML = '';

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = `cat-pill${activeCategoryFilter === 'ALL' ? ' is-active' : ''}`;
    allBtn.textContent = `全部 ${totalCount}`;
    allBtn.addEventListener('click', () => {
      activeCategoryFilter = 'ALL';
      renderCategoryPills();
      renderDeckGrid();
    });
    categoryPillsEl.appendChild(allBtn);

    orderedTypes.forEach((type) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cat-pill${activeCategoryFilter === type ? ' is-active' : ''}`;
      btn.textContent = `${type}：${countsByType[type]}`;
      btn.addEventListener('click', () => {
        activeCategoryFilter = type;
        renderCategoryPills();
        renderDeckGrid();
      });
      categoryPillsEl.appendChild(btn);
    });
  }

  function renderDeckGrid() {
    const activeDeck = getPreviewDeck();
    if (!activeDeck) return;
    const cards = activeDeck.cards.filter((c) => {
      if (activeCategoryFilter === 'ALL') return true;
      return (c.card_type || '其他') === activeCategoryFilter;
    });

    deckCardGrid.innerHTML = '';
    const fragment = document.createDocumentFragment();

    if (displayMode === 'expanded') {
      cards.forEach((card) => {
        for (let i = 0; i < card.count; i += 1) {
          const item = document.createElement('div');
          item.className = 'deck-card-item';
          item.title = `${card.name_tw}（點擊檢視卡片詳情）`;

          const img = document.createElement('img');
          window.DeckLoader.attachImageFallback(img, card);

          const caption = document.createElement('div');
          caption.className = 'deck-card-item__caption';
          caption.textContent = card.name_tw;

          item.appendChild(img);
          item.appendChild(caption);
          item.addEventListener('click', () => cardModal.open(card));
          fragment.appendChild(item);
        }
      });
    } else {
      cards.forEach((card) => {
        const item = document.createElement('div');
        item.className = 'deck-card-item';
        item.title = `${card.name_tw} × ${card.count}（點擊檢視卡片詳情）`;

        const img = document.createElement('img');
        window.DeckLoader.attachImageFallback(img, card);

        const qty = document.createElement('span');
        qty.className = 'deck-card-item__qty';
        qty.textContent = `×${card.count}`;

        const caption = document.createElement('div');
        caption.className = 'deck-card-item__caption';
        caption.textContent = card.name_tw;

        item.appendChild(img);
        item.appendChild(qty);
        item.appendChild(caption);
        item.addEventListener('click', () => cardModal.open(card));
        fragment.appendChild(item);
      });
    }

    deckCardGrid.appendChild(fragment);
  }

  function renderPreviewWorkspace(slot) {
    if (slot && decks[slot]) {
      previewSlot = slot;
    }
    const activeDeck = getPreviewDeck();
    if (!activeDeck) {
      emptyGuide.hidden = false;
      deckWorkspace.hidden = true;
      return;
    }

    activeCategoryFilter = 'ALL';
    const actualSlot = decks[previewSlot] ? previewSlot : (decks.p1 ? 'p1' : 'p2');
    previewSlot = actualSlot;

    const { totalCount, uniqueCount } = activeDeck.stats;
    deckPreviewOwnerTag.textContent = actualSlot === 'p1' ? '我方 P1' : '對手 P2';
    deckPreviewOwnerTag.className = `slot-tag ${actualSlot === 'p1' ? 'slot-tag--p1' : 'slot-tag--p2'}`;
    deckTitle.textContent = `牌組 ${activeDeck.code}`;
    deckCountPill.textContent = `已選 ${totalCount}/60 張（${uniqueCount} 種卡片）`;
    deckCountPill.classList.toggle('is-warning', totalCount !== 60);

    if (activeDeck.sourceUrl) {
      deckSourceLink.href = activeDeck.sourceUrl;
      deckSourceLink.hidden = false;
    } else {
      deckSourceLink.hidden = true;
    }

    emptyGuide.hidden = true;
    deckWorkspace.hidden = false;
    renderCategoryPills();
    renderDeckGrid();
  }

  function applyLoadedDeck(deckBundle, slot, updateBrowserUrl = true) {
    decks[slot] = deckBundle;
    previewSlot = slot;

    const slotLabel = slot === 'p1' ? '我方 P1' : '對手 P2';
    const { totalCount, uniqueCount } = deckBundle.stats;

    if (totalCount === 60) {
      setStatus('success', `${slotLabel} 牌組讀取成功！代碼 ${deckBundle.code}，共 ${totalCount} 張卡片（${uniqueCount} 種）。`);
    } else {
      setStatus('warning', `${slotLabel} 牌組讀取完成（代碼 ${deckBundle.code}），共 ${totalCount} 張卡片。`);
    }

    if (updateBrowserUrl) syncUrlParams();
    renderSlotsSummary();
    renderPreviewWorkspace(slot);
    renderRecentDecks();
  }

  async function handleLoadDeck(rawInput, targetSlot = importTargetSlot) {
    const trimmed = (rawInput || '').trim();
    if (!trimmed) {
      setStatus('error', '請先貼上奶爸工作室的牌組連結（例如 https://ptcgtw.shop/?s=QN93459）或牌組代碼。');
      deckInput.focus();
      return null;
    }

    const detectedCode = window.DeckLoader.extractDeckCode(trimmed);
    const slotLabel = targetSlot === 'p1' ? '我方 P1' : '對手 P2';
    setStatus('info', `正在向奶爸工作室讀取 ${slotLabel} 牌組「${detectedCode}」...`);
    btnLoadDeck.disabled = true;
    btnLoadDeck.querySelector('.btn__label').textContent = '讀取中...';

    try {
      const bundle = await window.DeckLoader.fetchDeck(trimmed);
      applyLoadedDeck(bundle, targetSlot, true);
      showToast(`已載入 ${slotLabel}：${bundle.code}（${bundle.stats.totalCount} 張）`);
      return bundle;
    } catch (err) {
      setStatus('error', err.message || '讀取牌組失敗，請稍後再試。');
      return null;
    } finally {
      btnLoadDeck.disabled = false;
      btnLoadDeck.querySelector('.btn__label').textContent = '讀取牌組';
    }
  }

  async function loadDualSampleDecks() {
    btnTryDualSample.disabled = true;
    setStatus('info', '正在同時向奶爸工作室讀取雙方測試牌組：QN93459（我方 P1）與 UH19340（對手 P2）...');
    try {
      const [p1Bundle, p2Bundle] = await Promise.all([
        window.DeckLoader.fetchDeck('https://ptcgtw.shop/?s=QN93459'),
        window.DeckLoader.fetchDeck('https://ptcgtw.shop/?s=UH19340'),
      ]);
      decks.p1 = p1Bundle;
      decks.p2 = p2Bundle;
      previewSlot = 'p1';
      deckInput.value = 'https://ptcgtw.shop/?s=QN93459';
      btnClearInput.hidden = false;
      syncUrlParams();
      renderSlotsSummary();
      renderPreviewWorkspace('p1');
      renderRecentDecks();
      setStatus(
        'success',
        `雙邊牌組讀取成功！我方 P1：${p1Bundle.code}（${p1Bundle.stats.totalCount} 張）vs 對手 P2：${p2Bundle.code}（${p2Bundle.stats.totalCount} 張）。點擊「開始雙邊對戰」即可進入模擬對戰！`
      );
      showToast('已載入 QN93459 vs UH19340 雙方牌組');
    } catch (err) {
      setStatus('error', err.message || '載入雙邊測試牌組失敗');
    } finally {
      btnTryDualSample.disabled = false;
    }
  }

  // =========================================================================
  // 事件綁定
  // =========================================================================
  importForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    handleLoadDeck(deckInput.value, importTargetSlot);
  });

  btnTargetP1.addEventListener('click', () => setImportTargetSlot('p1'));
  btnTargetP2.addEventListener('click', () => setImportTargetSlot('p2'));
  slotCardP1.addEventListener('click', (ev) => {
    if (ev.target.closest('button')) return;
    setImportTargetSlot('p1');
    if (decks.p1) renderPreviewWorkspace('p1');
  });
  slotCardP2.addEventListener('click', (ev) => {
    if (ev.target.closest('button')) return;
    setImportTargetSlot('p2');
    if (decks.p2) renderPreviewWorkspace('p2');
  });

  btnPreviewP1.addEventListener('click', () => {
    setImportTargetSlot('p1');
    renderPreviewWorkspace('p1');
  });
  btnPreviewP2.addEventListener('click', () => {
    setImportTargetSlot('p2');
    renderPreviewWorkspace('p2');
  });

  btnDeleteP1.addEventListener('click', (ev) => {
    ev.stopPropagation();
    openDeleteConfirm('p1');
  });
  btnDeleteP2.addEventListener('click', (ev) => {
    ev.stopPropagation();
    openDeleteConfirm('p2');
  });

  btnConfirmYes.addEventListener('click', () => {
    const slot = pendingDeleteSlot;
    closeDeleteConfirm();
    performDeleteSlot(slot);
  });
  btnConfirmNo.addEventListener('click', closeDeleteConfirm);
  elConfirmBackdrop.addEventListener('click', (ev) => {
    if (ev.target === elConfirmBackdrop) closeDeleteConfirm();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !elConfirmBackdrop.hidden) {
      closeDeleteConfirm();
    }
  });

  btnThemeToggle.addEventListener('click', () => {
    const isDark = document.documentElement.dataset.theme === 'dark';
    applyTheme(isDark ? 'light' : 'dark');
  });

  btnSwapSlots.addEventListener('click', () => {
    const tmp = decks.p1;
    decks.p1 = decks.p2;
    decks.p2 = tmp;
    syncUrlParams();
    renderSlotsSummary();
    renderPreviewWorkspace(previewSlot);
    showToast('已互換 P1 與 P2 牌組');
  });

  btnMirrorP1.addEventListener('click', () => {
    if (!decks.p1) return;
    decks.p2 = decks.p1;
    syncUrlParams();
    renderSlotsSummary();
    showToast(`已將 ${decks.p1.code} 複製給對手 P2`);
  });

  deckInput.addEventListener('input', () => {
    btnClearInput.hidden = deckInput.value.trim().length === 0;
  });

  btnClearInput.addEventListener('click', () => {
    deckInput.value = '';
    btnClearInput.hidden = true;
    deckInput.focus();
  });

  btnTrySample.addEventListener('click', () => {
    deckInput.value = 'https://ptcgtw.shop/?s=LA85986';
    btnClearInput.hidden = false;
    handleLoadDeck(deckInput.value, importTargetSlot);
  });

  btnTryDualSample.addEventListener('click', loadDualSampleDecks);

  tabDeck.addEventListener('click', () => switchView('deck'));
  tabTable.addEventListener('click', () => switchView('table'));
  btnBackToDeck.addEventListener('click', () => switchView('deck'));

  btnLaunchSolo.addEventListener('click', () => launchBattle('solo'));
  btnLaunchDual.addEventListener('click', () => launchBattle('dual'));
  btnEnterTableSolo.addEventListener('click', () => launchBattle('solo'));
  btnEnterTableDual.addEventListener('click', () => launchBattle('dual'));

  // 檢視模式切換
  [btnModeExpanded, btnModeGrouped].forEach((btn) => {
    btn.addEventListener('click', () => {
      displayMode = btn.dataset.displayMode;
      btnModeExpanded.classList.toggle('is-active', displayMode === 'expanded');
      btnModeGrouped.classList.toggle('is-active', displayMode === 'grouped');
      renderDeckGrid();
    });
  });

  // 卡片縮放
  sizeSlider.addEventListener('input', () => {
    document.documentElement.style.setProperty('--card-width', `${sizeSlider.value}px`);
  });

  // 複製牌表文字
  btnCopyDecklist.addEventListener('click', async () => {
    const activeDeck = getPreviewDeck();
    if (!activeDeck) return;
    const text = window.DeckLoader.formatDeckAsText(activeDeck);
    try {
      await navigator.clipboard.writeText(text);
      showToast('已複製純文字牌表到剪貼簿');
    } catch (_) {
      showToast('瀏覽器不允許自動複製，請手動匯出 JSON');
    }
  });

  // 複製本站分享連結
  btnCopyShareLink.addEventListener('click', async () => {
    syncUrlParams();
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('已複製本站連結到剪貼簿');
    } catch (_) {
      showToast('複製失敗');
    }
  });

  // 匯出 JSON
  btnExportJson.addEventListener('click', () => {
    const activeDeck = getPreviewDeck();
    if (!activeDeck) return;
    const blob = new Blob([JSON.stringify(activeDeck, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ptcg-deck-${activeDeck.code}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已下載牌組檔案 ptcg-deck-${activeDeck.code}.json`);
  });

  // 匯入 JSON
  btnImportJsonNav.addEventListener('click', () => inputJsonFile.click());
  inputJsonFile.addEventListener('change', async () => {
    const file = inputJsonFile.files && inputJsonFile.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const bundle = window.DeckLoader.parseImportedJson(parsed);
      applyLoadedDeck(bundle, importTargetSlot, false);
      switchView('deck');
      showToast(`已從 JSON 載入至 ${importTargetSlot === 'p1' ? '我方 P1' : '對手 P2'}（${bundle.stats.totalCount} 張）`);
    } catch (err) {
      setStatus('error', `匯入 JSON 失敗：${err.message}`);
    } finally {
      inputJsonFile.value = '';
    }
  });

  // 初始化：主題（預設淺色）、渲染最近紀錄 + 檢查網址參數 (?s=P1代碼&p2=P2代碼)
  initTheme();
  renderSlotsSummary();
  renderRecentDecks();
  const initialParams = new URLSearchParams(window.location.search);
  const initP1 = initialParams.get('s') || initialParams.get('code');
  const initP2 = initialParams.get('p2');
  (async function bootstrapFromUrl() {
    if (initP1) {
      deckInput.value = `https://ptcgtw.shop/?s=${initP1}`;
      btnClearInput.hidden = false;
      await handleLoadDeck(deckInput.value, 'p1');
    }
    if (initP2) {
      await handleLoadDeck(`https://ptcgtw.shop/?s=${initP2}`, 'p2');
    }
  })();
})();
