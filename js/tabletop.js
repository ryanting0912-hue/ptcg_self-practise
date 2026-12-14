/**
 * PTCG 單人／雙邊模擬對戰桌面模組
 *
 * 核心能力：
 * - 單人練習模式（1P）與雙邊模擬對戰模式（2P：我方 P1 vs 對手 P2）
 * - 牌庫 8 項完整操作（比照奶爸對戰網紅框）：
 *   1. 抽一張牌  2. 看牌庫  3. 洗牌  4. 放一張獎賞卡
 *   5. 抽一張卡到正面展示區  6. 抽一張卡到背面展示區
 *   7. 從牌庫底抽一張到正面展示區  8. 從牌庫底抽一張到背面展示區
 * - 雙邊獨立展示區（正面／背面展示、單張翻轉、偷看、移至任意區域、批次處理）
 * - 共用競技場（替換時自動歸還原持有者棄牌區）
 * - 完整場上操作：戰鬥區／備戰區（5或8格）、進化覆蓋、附加卡、傷害、異常狀態、撤退、復原與紀錄
 */
(function (global) {
  'use strict';

  const SPECIAL_CONDITIONS = ['中毒', '灼傷', '睡眠', '麻痺', '混亂'];
  const MAX_UNDO_STEPS = 50;
  const MAX_PRIZES = 6;
  const PRIZE_LIMIT_MSG = '已放置6張獎賞卡！！';

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function cloneState(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createEmptyPlayer(side, deckBundle) {
    return {
      side,
      label: side === 'p1' ? '我方 P1' : '對手 P2',
      deckCode: deckBundle ? deckBundle.code : '',
      deck: [],
      hand: [],
      prizes: [],
      showcase: [],
      discard: [],
      lost: [],
      active: null,
      benchSize: 5,
      bench: Array(8).fill(null),
      peekPrizes: false,
      flags: { energy: false, supporter: false, retreat: false, vstar: false },
    };
  }

  function buildPlayerInstances(side, deckBundle) {
    if (!deckBundle) return [];
    const base = global.DeckLoader.expandDeckToInstances(deckBundle.cards);
    return base.map((item) => ({
      uid: `${side}_${item.uid}`,
      card: item.card,
    }));
  }

  function createTabletop(options) {
    const { cardModal, showToast } = options;

    let deckBundles = { p1: null, p2: null };
    let state = null;
    let undoStack = [];
    let dragPayload = null;
    let currentBrowserContext = null;
    let activeDeckMenuSide = null;

    // 頂部工具列與手牌 DOM
    const elTurnCounter = document.getElementById('turn-counter');
    const elPlaymatRoot = document.getElementById('playmat-root');
    const elHandTray = document.getElementById('hand-tray');
    const elHandOwnerBadge = document.getElementById('hand-owner-badge');
    const elCountHand = document.getElementById('count-hand');
    const elOtherHandSummary = document.getElementById('other-hand-summary');
    const elZoneHand = document.getElementById('zone-hand');

    const btnTableModeSolo = document.getElementById('btn-table-mode-solo');
    const btnTableModeDual = document.getElementById('btn-table-mode-dual');
    const elDualPerspectiveGroup = document.getElementById('dual-perspective-group');
    const btnControlP1 = document.getElementById('btn-control-p1');
    const btnControlP2 = document.getElementById('btn-control-p2');
    const btnSwitchHandSide = document.getElementById('btn-switch-hand-side');
    const btnToggleBenchSize = document.getElementById('btn-toggle-bench-size');
    const btnUndo = document.getElementById('btn-undo');
    const btnNextTurn = document.getElementById('btn-next-turn');

    // 牌庫 8 項操作選單 DOM
    const elDeckMenu = document.getElementById('deck-action-menu');
    const elDeckMenuTitle = document.getElementById('deck-menu-title');
    const btnCloseDeckMenu = document.getElementById('btn-close-deck-menu');

    // Popover / Browser Modal / Alert Modal / Log Drawer
    const elPopover = document.getElementById('card-action-popover');
    const elBrowserBackdrop = document.getElementById('zone-browser-modal');
    const elBrowserTitle = document.getElementById('zone-modal-title');
    const elBrowserSubtitle = document.getElementById('zone-modal-subtitle');
    const elBrowserSearch = document.getElementById('zone-browser-search');
    const elBrowserFilters = document.getElementById('zone-browser-filters');
    const elBrowserGrid = document.getElementById('zone-browser-grid');
    const btnBrowserShuffleClose = document.getElementById('btn-browser-shuffle-close');
    const btnCloseBrowser = document.getElementById('btn-close-zone-modal');
    const elAlertBackdrop = document.getElementById('alert-modal');
    const elAlertMessage = document.getElementById('alert-modal-message');
    const btnCloseAlert = document.getElementById('btn-close-alert-modal');
    const elLogDrawer = document.getElementById('log-drawer');
    const elLogList = document.getElementById('action-log-list');

    function showAlert(message) {
      elAlertMessage.textContent = message;
      elAlertBackdrop.hidden = false;
      btnCloseAlert.focus();
      showToast(message);
    }

    function closeAlert() {
      elAlertBackdrop.hidden = true;
    }

    function getPlayer(side) {
      return state ? state.players[side] : null;
    }

    function getActiveSide() {
      return state ? state.activePlayer : 'p1';
    }

    function pushUndo() {
      if (!state) return;
      undoStack.push(cloneState(state));
      if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
      btnUndo.disabled = undoStack.length === 0;
    }

    function addLog(message) {
      if (!state) return;
      const time = new Date().toLocaleTimeString('zh-TW', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      state.logs.unshift(`[T${state.turn} ${time}] ${message}`);
      if (state.logs.length > 160) state.logs.pop();
    }

    function closePopover() {
      elPopover.hidden = true;
      elPopover.innerHTML = '';
    }

    function closeDeckMenu() {
      elDeckMenu.hidden = true;
      activeDeckMenuSide = null;
    }

    function positionFloatingEl(el, anchorEvent) {
      const pad = 12;
      const rect = el.getBoundingClientRect();
      let left = anchorEvent.clientX - rect.width * 0.5;
      let top = anchorEvent.clientY + 10;

      if (left + rect.width > window.innerWidth - pad) {
        left = window.innerWidth - rect.width - pad;
      }
      if (left < pad) left = pad;
      if (top + rect.height > window.innerHeight - pad) {
        top = Math.max(pad, anchorEvent.clientY - rect.height - 10);
      }

      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    }

    function openPopover(anchorEvent, title, actions) {
      anchorEvent.stopPropagation();
      closeDeckMenu();
      elPopover.innerHTML = '';

      const titleEl = document.createElement('div');
      titleEl.className = 'action-popover__title';
      titleEl.textContent = title;
      elPopover.appendChild(titleEl);

      actions.forEach((act) => {
        if (act.divider) {
          const div = document.createElement('div');
          div.className = 'action-popover__divider';
          elPopover.appendChild(div);
          return;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `action-popover__btn${act.danger ? ' action-popover__btn--danger' : ''}`;
        btn.textContent = act.label;
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closePopover();
          act.onClick();
        });
        elPopover.appendChild(btn);
      });

      elPopover.hidden = false;
      positionFloatingEl(elPopover, anchorEvent);
    }

    function openDeckMenu(anchorEvent, side) {
      anchorEvent.stopPropagation();
      closePopover();
      const player = getPlayer(side);
      if (!player) return;

      activeDeckMenuSide = side;
      elDeckMenuTitle.textContent = `${player.label} 牌庫（剩餘 ${player.deck.length} 張）`;
      elDeckMenu.hidden = false;
      positionFloatingEl(elDeckMenu, anchorEvent);
    }

    // =====================================================================
    // 初始化與開局
    // =====================================================================
    function initMatch({ p1Deck, p2Deck = null, mode = 'solo', autoSetup = true }) {
      deckBundles.p1 = p1Deck;
      deckBundles.p2 = p2Deck || p1Deck;
      undoStack = [];
      btnUndo.disabled = true;

      const effectiveMode = mode === 'dual' && deckBundles.p2 ? 'dual' : 'solo';

      state = {
        mode: effectiveMode,
        activePlayer: 'p1',
        turn: 1,
        stadium: null,
        players: {
          p1: createEmptyPlayer('p1', deckBundles.p1),
          p2: createEmptyPlayer('p2', deckBundles.p2),
        },
        logs: [],
      };

      if (effectiveMode === 'dual') {
        addLog(`建立雙邊對戰：我方 P1 (${deckBundles.p1.code}) vs 對手 P2 (${deckBundles.p2.code})`);
      } else {
        addLog(`建立單人練習：我方 P1 (${deckBundles.p1.code})`);
      }

      if (autoSetup) {
        setupStandardGame(false);
      } else {
        resetAllToDeck(false);
      }
    }

    function dealPlayerOpening(side) {
      const bundle = deckBundles[side];
      const prevBenchSize = state && state.players[side] ? state.players[side].benchSize : 5;
      const p = createEmptyPlayer(side, bundle);
      p.benchSize = prevBenchSize;
      const all = shuffleArray(buildPlayerInstances(side, bundle));
      p.hand = all.splice(0, 7);
      p.prizes = all.splice(0, 6).map((it) => ({ ...it, faceUp: false }));
      p.deck = all;
      state.players[side] = p;
    }

    function setupStandardGame(recordUndo = true) {
      if (!state || !deckBundles.p1) return;
      if (recordUndo) pushUndo();

      dealPlayerOpening('p1');
      if (state.mode === 'dual' && deckBundles.p2) {
        dealPlayerOpening('p2');
      } else {
        state.players.p2 = createEmptyPlayer('p2', deckBundles.p2);
        state.players.p2.deck = shuffleArray(buildPlayerInstances('p2', deckBundles.p2));
      }

      state.stadium = null;
      state.turn = 1;
      state.activePlayer = 'p1';

      if (state.mode === 'dual') {
        addLog('雙邊標準開局：P1 與 P2 皆洗牌、發 7 張手牌與 6 張獎賞卡');
        showToast('雙邊已開局：P1 與 P2 各發 7 張起手牌與 6 張獎賞卡');
      } else {
        addLog('標準開局：洗牌後發 7 張起手牌與 6 張獎賞卡');
        showToast('已洗牌並發放 7 張起手牌與 6 張獎賞卡');
      }

      render();
    }

    function resetAllToDeck(recordUndo = true) {
      if (!state || !deckBundles.p1) return;
      if (recordUndo) pushUndo();

      ['p1', 'p2'].forEach((side) => {
        const bundle = deckBundles[side];
        const prevBenchSize = state.players[side] ? state.players[side].benchSize : 5;
        const p = createEmptyPlayer(side, bundle);
        p.benchSize = prevBenchSize;
        p.deck = shuffleArray(buildPlayerInstances(side, bundle));
        state.players[side] = p;
      });

      state.stadium = null;
      state.turn = 1;
      state.activePlayer = 'p1';
      addLog('所有卡片已重洗回各自牌庫');
      render();
      if (recordUndo) showToast('全部卡片已重洗回牌庫');
    }

    function setTableMode(newMode) {
      if (!state) return;
      if (newMode === state.mode) return;
      if (newMode === 'dual' && !deckBundles.p2) {
        deckBundles.p2 = deckBundles.p1;
      }
      pushUndo();
      state.mode = newMode;
      if (newMode === 'solo') {
        state.activePlayer = 'p1';
        addLog('切換為單人 1P 模式');
      } else {
        // 若 P2 尚未發牌，自動幫 P2 開局發 7+6
        const p2 = state.players.p2;
        if (p2.hand.length === 0 && p2.prizes.length === 0 && p2.deck.length === 0 && deckBundles.p2) {
          dealPlayerOpening('p2');
        } else if (p2.hand.length === 0 && p2.prizes.length === 0 && p2.deck.length > 0) {
          dealPlayerOpening('p2');
        }
        addLog(`切換為雙邊 2P 模擬對戰（P1 ${deckBundles.p1.code} vs P2 ${deckBundles.p2.code}）`);
      }
      render();
    }

    function setActivePlayer(side) {
      if (!state || state.mode !== 'dual') return;
      if (state.activePlayer === side) return;
      state.activePlayer = side;
      render();
    }

    // =====================================================================
    // 牌庫 8 項動作（對應附圖紅框）+ 進階抽牌／看頂部
    // =====================================================================
    function drawCards(side, count = 1) {
      const p = getPlayer(side);
      if (!p) return;
      if (p.deck.length === 0) {
        showToast(`${p.label} 牌庫已經沒有卡片了`);
        return;
      }
      pushUndo();
      const actual = Math.min(count, p.deck.length);
      const drawn = p.deck.splice(0, actual);
      p.hand.push(...drawn);
      addLog(`[${p.label}] 從牌庫抽了 ${actual} 張牌${actual === 1 ? `（${drawn[0].card.name_tw}）` : ''}`);
      render();
    }

    function shuffleDeck(side, silent = false) {
      const p = getPlayer(side);
      if (!p) return;
      pushUndo();
      p.deck = shuffleArray(p.deck);
      addLog(`[${p.label}] 洗牌完成（剩餘 ${p.deck.length} 張）`);
      render();
      if (!silent) showToast(`${p.label} 牌庫已重新洗牌`);
    }

    function deckTopToPrize(side) {
      const p = getPlayer(side);
      if (!p) return;
      if (p.prizes.length >= MAX_PRIZES) {
        showAlert(PRIZE_LIMIT_MSG);
        return;
      }
      if (p.deck.length === 0) {
        showToast(`${p.label} 牌庫沒有卡片可放獎賞卡`);
        return;
      }
      pushUndo();
      const top = p.deck.shift();
      p.prizes.push({ ...top, faceUp: false });
      addLog(`[${p.label}] 從牌庫頂放一張獎賞卡（${p.prizes.length}/${MAX_PRIZES}）`);
      render();
      showToast(`${p.label} 已放一張獎賞卡（${p.prizes.length}/${MAX_PRIZES}）`);
    }

    function drawToShowcase(side, { fromBottom = false, faceUp = true }) {
      const p = getPlayer(side);
      if (!p || p.deck.length === 0) {
        showToast(`${p ? p.label : ''}牌庫已經沒有卡片了`);
        return;
      }
      pushUndo();
      const drawn = fromBottom ? p.deck.pop() : p.deck.shift();
      p.showcase.push({ ...drawn, faceUp });

      const originLabel = fromBottom ? '牌庫底' : '牌庫頂';
      const faceLabel = faceUp ? '正面展示區' : '背面展示區';
      const cardInfo = faceUp ? `（${drawn.card.name_tw}）` : '';
      addLog(`[${p.label}] 從${originLabel}抽一張卡到${faceLabel}${cardInfo}`);
      render();
      showToast(`${p.label}：已從${originLabel}抽 1 張至${faceLabel}${cardInfo}`);
    }

    function executeDeckAction(side, action) {
      const p = getPlayer(side);
      if (!p) return;

      if (action === 'draw_1') {
        drawCards(side, 1);
      } else if (action === 'view_deck') {
        openBrowserModal({
          side,
          type: 'deck',
          title: `${p.label} 牌庫（剩餘 ${p.deck.length} 張）`,
          subtitle: '點擊卡片可移至手牌、戰鬥區、備戰區、展示區、棄牌區或放逐區；檢索完可點「完成並洗牌」。',
          showShuffleClose: true,
        });
      } else if (action === 'shuffle_deck') {
        shuffleDeck(side, false);
      } else if (action === 'draw_to_prize') {
        deckTopToPrize(side);
      } else if (action === 'draw_to_showcase_faceup') {
        drawToShowcase(side, { fromBottom: false, faceUp: true });
      } else if (action === 'draw_to_showcase_facedown') {
        drawToShowcase(side, { fromBottom: false, faceUp: false });
      } else if (action === 'draw_bottom_to_showcase_faceup') {
        drawToShowcase(side, { fromBottom: true, faceUp: true });
      } else if (action === 'draw_bottom_to_showcase_facedown') {
        drawToShowcase(side, { fromBottom: true, faceUp: false });
      } else if (action === 'draw_n') {
        const raw = window.prompt(`要從 ${p.label} 牌庫抽幾張牌？（例如：4、6、7）`, '4');
        const n = parseInt(raw || '', 10);
        if (n > 0) drawCards(side, n);
      } else if (action === 'peek_top_n') {
        if (p.deck.length === 0) {
          showToast(`${p.label} 牌庫已空`);
          return;
        }
        const raw = window.prompt(`要檢視 ${p.label} 牌庫頂幾張牌？（例如：2、5、7）`, '5');
        const n = parseInt(raw || '', 10);
        if (n > 0) {
          openBrowserModal({
            side,
            type: 'deck-top-n',
            limit: n,
            title: `${p.label} 牌庫頂前 ${Math.min(n, p.deck.length)} 張`,
            subtitle: '由左至右為牌庫頂第 1 張開始。點擊卡片可選擇去向。',
            showShuffleClose: false,
          });
        }
      }
    }

    // =====================================================================
    // 展示區批次與翻面操作（支援正面／背面兩區獨立操作）
    // =====================================================================
    function toggleShowcaseCardFace(side, uid) {
      const p = getPlayer(side);
      if (!p) return;
      const target = p.showcase.find((c) => c.uid === uid);
      if (!target) return;
      pushUndo();
      target.faceUp = !target.faceUp;
      addLog(`[${p.label}] 展示區卡片${target.faceUp ? `翻轉至正面展示區（${target.card.name_tw}）` : '蓋回至背面展示區'}`);
      render();
    }

    function flipShowcaseGroup(side, targetFaceUp) {
      const p = getPlayer(side);
      if (!p) return;
      const targets = p.showcase.filter((c) => c.faceUp !== targetFaceUp);
      if (targets.length === 0) return;
      pushUndo();
      targets.forEach((c) => {
        c.faceUp = targetFaceUp;
      });
      addLog(`[${p.label}] 將${targetFaceUp ? '背面' : '正面'}展示區全部 ${targets.length} 張${targetFaceUp ? '翻至正面展示區' : '蓋回背面展示區'}`);
      render();
    }

    function moveShowcaseGroup(side, dest, faceFilter) {
      const p = getPlayer(side);
      if (!p) return;
      const matched = [];
      const remaining = [];
      p.showcase.forEach((c) => {
        if (c.faceUp === faceFilter) matched.push({ uid: c.uid, card: c.card });
        else remaining.push(c);
      });
      if (matched.length === 0) return;
      pushUndo();
      p.showcase = remaining;
      const zoneName = faceFilter ? '正面展示區' : '背面展示區';
      if (dest === 'hand') {
        p.hand.push(...matched);
        addLog(`[${p.label}] ${zoneName}全部 ${matched.length} 張加入手牌`);
      } else if (dest === 'discard') {
        p.discard.push(...matched);
        addLog(`[${p.label}] ${zoneName}全部 ${matched.length} 張丟入棄牌區`);
      } else if (dest === 'deck-shuffle') {
        p.deck = shuffleArray(p.deck.concat(matched));
        addLog(`[${p.label}] ${zoneName}全部 ${matched.length} 張洗回牌庫`);
      }
      render();
    }

    // =====================================================================
    // 回合與手牌批次動作
    // =====================================================================
    function nextTurn() {
      if (!state) return;
      pushUndo();
      state.turn += 1;
      if (state.mode === 'dual') {
        state.activePlayer = state.activePlayer === 'p1' ? 'p2' : 'p1';
      }
      const p = getPlayer(state.activePlayer);
      p.flags.energy = false;
      p.flags.supporter = false;
      p.flags.retreat = false;

      if (p.deck.length > 0) {
        const card = p.deck.shift();
        p.hand.push(card);
        addLog(`第 ${state.turn} 回合（${p.label}），自動抽 1 張（${card.card.name_tw}）`);
        showToast(`第 ${state.turn} 回合 — ${p.label} 抽到「${card.card.name_tw}」`);
      } else {
        addLog(`第 ${state.turn} 回合（${p.label}，牌庫已空）`);
        showToast(`第 ${state.turn} 回合 — ${p.label}（牌庫已空）`);
      }
      render();
    }

    function mulliganActiveHand() {
      const side = getActiveSide();
      const p = getPlayer(side);
      if (!p) return;
      pushUndo();
      const returned = p.hand.splice(0);
      p.deck = shuffleArray(p.deck.concat(returned));
      const drawn = p.deck.splice(0, 7);
      p.hand.push(...drawn);
      addLog(`[${p.label}] 重抽手牌（Mulligan）：洗回 ${returned.length} 張並重抽 ${drawn.length} 張`);
      render();
      showToast(`${p.label} 已重抽 ${drawn.length} 張起手牌`);
    }

    function sortActiveHand() {
      const p = getPlayer(getActiveSide());
      if (!p || p.hand.length < 2) return;
      pushUndo();
      const order = global.DeckLoader.CATEGORY_ORDER;
      p.hand.sort((a, b) => {
        const ia = order.indexOf(a.card.card_type);
        const ib = order.indexOf(b.card.card_type);
        const wa = ia === -1 ? 99 : ia;
        const wb = ib === -1 ? 99 : ib;
        if (wa !== wb) return wa - wb;
        return (a.card.name_tw || '').localeCompare(b.card.name_tw || '', 'zh-Hant');
      });
      render();
      showToast(`${p.label} 手牌已依類別排序`);
    }

    function discardActiveHand() {
      const p = getPlayer(getActiveSide());
      if (!p || p.hand.length === 0) return;
      pushUndo();
      const count = p.hand.length;
      p.discard.push(...p.hand.splice(0));
      addLog(`[${p.label}] 將全部手牌（${count} 張）丟入棄牌區`);
      render();
      showToast(`${p.label} 已將 ${count} 張手牌丟入棄牌區`);
    }

    function shuffleActiveHandIntoDeck() {
      const p = getPlayer(getActiveSide());
      if (!p || p.hand.length === 0) return;
      pushUndo();
      const count = p.hand.length;
      p.deck = shuffleArray(p.deck.concat(p.hand.splice(0)));
      addLog(`[${p.label}] 將 ${count} 張手牌洗回牌庫`);
      render();
      showToast(`${p.label} 已將 ${count} 張手牌洗回牌庫`);
    }

    // =====================================================================
    // 卡片移動核心引擎（支援雙方各自區域 + 共用競技場）
    // =====================================================================
    function findFirstEmptyBench(side) {
      const p = getPlayer(side);
      if (!p) return -1;
      for (let i = 0; i < p.benchSize; i += 1) {
        if (!p.bench[i]) return i;
      }
      return -1;
    }

    function removeCardFromSource(side, source, uid) {
      const p = getPlayer(side);
      if (source === 'stadium') {
        if (state.stadium && state.stadium.uid === uid) {
          const item = { uid: state.stadium.uid, card: state.stadium.card };
          state.stadium = null;
          return item;
        }
        return null;
      }
      if (!p) return null;

      if (source === 'hand') {
        const idx = p.hand.findIndex((c) => c.uid === uid);
        return idx >= 0 ? p.hand.splice(idx, 1)[0] : null;
      }
      if (source === 'deck') {
        const idx = p.deck.findIndex((c) => c.uid === uid);
        return idx >= 0 ? p.deck.splice(idx, 1)[0] : null;
      }
      if (source === 'discard') {
        const idx = p.discard.findIndex((c) => c.uid === uid);
        return idx >= 0 ? p.discard.splice(idx, 1)[0] : null;
      }
      if (source === 'lost') {
        const idx = p.lost.findIndex((c) => c.uid === uid);
        return idx >= 0 ? p.lost.splice(idx, 1)[0] : null;
      }
      if (source === 'prizes') {
        const idx = p.prizes.findIndex((c) => c.uid === uid);
        if (idx < 0) return null;
        const [item] = p.prizes.splice(idx, 1);
        return { uid: item.uid, card: item.card };
      }
      if (source === 'showcase') {
        const idx = p.showcase.findIndex((c) => c.uid === uid);
        if (idx < 0) return null;
        const [item] = p.showcase.splice(idx, 1);
        return { uid: item.uid, card: item.card };
      }
      if (source === 'active-attached' && p.active) {
        const idx = p.active.attached.findIndex((c) => c.uid === uid);
        return idx >= 0 ? p.active.attached.splice(idx, 1)[0] : null;
      }
      if (source.startsWith('bench-attached-')) {
        const slotIdx = parseInt(source.replace('bench-attached-', ''), 10);
        const unit = p.bench[slotIdx];
        if (!unit) return null;
        const idx = unit.attached.findIndex((c) => c.uid === uid);
        return idx >= 0 ? unit.attached.splice(idx, 1)[0] : null;
      }
      return null;
    }

    function moveSingleCard(side, source, uid, target) {
      if (!state) return;
      const p = getPlayer(side);
      if (!p) return;

      if (target === 'prizes' && source !== 'prizes' && p.prizes.length >= MAX_PRIZES) {
        showAlert(PRIZE_LIMIT_MSG);
        return;
      }

      pushUndo();
      const item = removeCardFromSource(side, source, uid);
      if (!item) {
        undoStack.pop();
        return;
      }

      const name = item.card.name_tw;
      let logText = '';

      if (target === 'hand') {
        p.hand.push(item);
        logText = `[${p.label}] 「${name}」加入手牌`;
      } else if (target === 'discard') {
        p.discard.push(item);
        logText = `[${p.label}] 「${name}」送入棄牌區`;
      } else if (target === 'lost') {
        p.lost.push(item);
        logText = `[${p.label}] 「${name}」送入放逐區`;
      } else if (target === 'deck-top') {
        p.deck.unshift(item);
        logText = `[${p.label}] 「${name}」放回牌庫頂`;
      } else if (target === 'deck-bottom') {
        p.deck.push(item);
        logText = `[${p.label}] 「${name}」放回牌庫底`;
      } else if (target === 'prizes') {
        p.prizes.push({ ...item, faceUp: false });
        logText = `[${p.label}] 「${name}」放入獎賞卡區`;
      } else if (target === 'showcase-faceup') {
        p.showcase.push({ ...item, faceUp: true });
        logText = `[${p.label}] 「${name}」移至正面展示區`;
      } else if (target === 'showcase-facedown') {
        p.showcase.push({ ...item, faceUp: false });
        logText = `[${p.label}] 1 張卡片移至背面展示區`;
      } else if (target === 'stadium') {
        if (state.stadium) {
          const prevOwner = getPlayer(state.stadium.owner || side);
          if (prevOwner) {
            prevOwner.discard.push({ uid: state.stadium.uid, card: state.stadium.card });
          }
        }
        state.stadium = { ...item, owner: side };
        logText = `[${p.label}] 打出競技場「${name}」`;
      } else if (target === 'active' || target === 'active-attach' || target === 'active-evolve') {
        if (!p.active) {
          p.active = { main: item, attached: [], damage: 0, statuses: [] };
          logText = `[${p.label}] 「${name}」放置於戰鬥區`;
        } else if (target === 'active-evolve' || (target === 'active' && item.card.card_type === '寶可夢')) {
          p.active.attached.unshift(p.active.main);
          p.active.main = item;
          p.active.statuses = [];
          logText = `[${p.label}] 戰鬥區進化：以「${name}」覆蓋`;
        } else {
          p.active.attached.push(item);
          logText = `[${p.label}] 「${name}」附加至戰鬥區（${p.active.main.card.name_tw}）`;
        }
      } else if (target.startsWith('bench-attach-')) {
        const idx = parseInt(target.replace('bench-attach-', ''), 10);
        if (!p.bench[idx]) {
          p.bench[idx] = { main: item, attached: [], damage: 0 };
          logText = `[${p.label}] 「${name}」放置於備戰區 ${idx + 1}`;
        } else {
          p.bench[idx].attached.push(item);
          logText = `[${p.label}] 「${name}」附加至備戰 ${idx + 1}（${p.bench[idx].main.card.name_tw}）`;
        }
      } else if (target.startsWith('bench-evolve-')) {
        const idx = parseInt(target.replace('bench-evolve-', ''), 10);
        if (!p.bench[idx]) {
          p.bench[idx] = { main: item, attached: [], damage: 0 };
          logText = `[${p.label}] 「${name}」放置於備戰區 ${idx + 1}`;
        } else {
          p.bench[idx].attached.unshift(p.bench[idx].main);
          p.bench[idx].main = item;
          logText = `[${p.label}] 備戰 ${idx + 1} 進化：以「${name}」覆蓋`;
        }
      } else if (target.startsWith('bench-')) {
        const idx = parseInt(target.replace('bench-', ''), 10);
        if (!p.bench[idx]) {
          p.bench[idx] = { main: item, attached: [], damage: 0 };
          logText = `[${p.label}] 「${name}」放置於備戰區 ${idx + 1}`;
        } else if (item.card.card_type === '寶可夢') {
          p.bench[idx].attached.unshift(p.bench[idx].main);
          p.bench[idx].main = item;
          logText = `[${p.label}] 備戰 ${idx + 1} 進化：以「${name}」覆蓋`;
        } else {
          p.bench[idx].attached.push(item);
          logText = `[${p.label}] 「${name}」附加至備戰 ${idx + 1}（${p.bench[idx].main.card.name_tw}）`;
        }
      }

      if (logText) addLog(logText);
      render();
      if (!elBrowserBackdrop.hidden && currentBrowserContext) {
        refreshBrowserModal();
      }
    }

    function swapActiveWithBench(side, benchIdx) {
      const p = getPlayer(side);
      if (!p || !p.bench[benchIdx]) return;
      pushUndo();
      const incoming = p.bench[benchIdx];
      const outgoing = p.active;

      p.active = {
        main: incoming.main,
        attached: incoming.attached,
        damage: incoming.damage,
        statuses: [],
      };
      p.bench[benchIdx] = outgoing
        ? { main: outgoing.main, attached: outgoing.attached, damage: outgoing.damage }
        : null;

      addLog(`[${p.label}] 交換上場：「${incoming.main.card.name_tw}」進入戰鬥區`);
      render();
    }

    function moveUnitAllCards(side, zoneType, benchIdx, dest) {
      const p = getPlayer(side);
      if (!p) return;
      const unit = zoneType === 'active' ? p.active : p.bench[benchIdx];
      if (!unit) return;

      pushUndo();
      const all = [unit.main, ...unit.attached];
      if (zoneType === 'active') p.active = null;
      else p.bench[benchIdx] = null;

      if (dest === 'discard') {
        p.discard.push(...all);
        addLog(`[${p.label}] 「${unit.main.card.name_tw}」連同附加卡共 ${all.length} 張送入棄牌區`);
      } else if (dest === 'hand') {
        p.hand.push(...all);
        addLog(`[${p.label}] 「${unit.main.card.name_tw}」連同附加卡共 ${all.length} 張收回手牌`);
      } else if (dest === 'lost') {
        p.lost.push(...all);
        addLog(`[${p.label}] 「${unit.main.card.name_tw}」連同附加卡共 ${all.length} 張送入放逐區`);
      } else if (dest === 'deck-shuffle') {
        p.deck = shuffleArray(p.deck.concat(all));
        addLog(`[${p.label}] 「${unit.main.card.name_tw}」連同附加卡共 ${all.length} 張洗回牌庫`);
      }
      render();
    }

    function adjustDamage(side, zoneType, benchIdx, delta) {
      const p = getPlayer(side);
      if (!p) return;
      const unit = zoneType === 'active' ? p.active : p.bench[benchIdx];
      if (!unit) return;
      pushUndo();
      unit.damage = delta === 0 ? 0 : Math.max(0, unit.damage + delta);
      render();
    }

    function toggleStatus(side, cond) {
      const p = getPlayer(side);
      if (!p || !p.active) return;
      pushUndo();
      const idx = p.active.statuses.indexOf(cond);
      if (idx >= 0) p.active.statuses.splice(idx, 1);
      else p.active.statuses.push(cond);
      render();
    }

    function buildCardMoveActions(side, source, item, extra = {}) {
      const p = getPlayer(side);
      const actions = [];

      if (source === 'showcase') {
        actions.push({
          label: extra.faceUp ? '🔄 蓋回背面' : '👁️ 翻轉為正面',
          onClick: () => toggleShowcaseCardFace(side, item.uid),
        });
      }

      actions.push({
        label: source === 'showcase' && !extra.faceUp ? '🔍 偷看卡片詳情' : '🔍 放大檢視卡片詳情',
        onClick: () => cardModal.open(item.card),
      });
      actions.push({ divider: true });

      if (source !== 'hand') {
        actions.push({ label: '加入手牌', onClick: () => moveSingleCard(side, source, item.uid, 'hand') });
      }

      if (!p.active) {
        actions.push({ label: '放置到戰鬥區', onClick: () => moveSingleCard(side, source, item.uid, 'active') });
      } else {
        actions.push({
          label: `附加到戰鬥區（${p.active.main.card.name_tw}）`,
          onClick: () => moveSingleCard(side, source, item.uid, 'active-attach'),
        });
        if (item.card.card_type === '寶可夢') {
          actions.push({
            label: `進化覆蓋戰鬥區（${p.active.main.card.name_tw}）`,
            onClick: () => moveSingleCard(side, source, item.uid, 'active-evolve'),
          });
        }
      }

      const emptyBench = findFirstEmptyBench(side);
      if (emptyBench !== -1) {
        actions.push({
          label: `放置到備戰區（空位 ${emptyBench + 1}）`,
          onClick: () => moveSingleCard(side, source, item.uid, `bench-${emptyBench}`),
        });
      }

      for (let i = 0; i < p.benchSize; i += 1) {
        if (p.bench[i]) {
          const bName = p.bench[i].main.card.name_tw;
          actions.push({
            label: `附加到備戰 ${i + 1}（${bName}）`,
            onClick: () => moveSingleCard(side, source, item.uid, `bench-attach-${i}`),
          });
          if (item.card.card_type === '寶可夢') {
            actions.push({
              label: `進化覆蓋備戰 ${i + 1}（${bName}）`,
              onClick: () => moveSingleCard(side, source, item.uid, `bench-evolve-${i}`),
            });
          }
        }
      }

      if (source !== 'stadium') {
        actions.push({ label: '打出到競技場', onClick: () => moveSingleCard(side, source, item.uid, 'stadium') });
      }

      if (source !== 'showcase') {
        actions.push({ label: '放到正面展示區', onClick: () => moveSingleCard(side, source, item.uid, 'showcase-faceup') });
        actions.push({ label: '放到背面展示區', onClick: () => moveSingleCard(side, source, item.uid, 'showcase-facedown') });
      }

      actions.push({ divider: true });
      if (source !== 'discard') {
        actions.push({ label: '丟到棄牌區', onClick: () => moveSingleCard(side, source, item.uid, 'discard') });
      }
      if (source !== 'lost') {
        actions.push({ label: '送到放逐區', onClick: () => moveSingleCard(side, source, item.uid, 'lost') });
      }
      actions.push({ label: '放回牌庫頂', onClick: () => moveSingleCard(side, source, item.uid, 'deck-top') });
      actions.push({ label: '放回牌庫底', onClick: () => moveSingleCard(side, source, item.uid, 'deck-bottom') });

      return actions;
    }

    function openUnitPopover(ev, side, zoneType, benchIdx) {
      const p = getPlayer(side);
      if (!p) return;
      const unit = zoneType === 'active' ? p.active : p.bench[benchIdx];
      if (!unit) return;
      const label = unit.main.card.name_tw;

      const actions = [
        { label: '🔍 放大檢視主卡詳情', onClick: () => cardModal.open(unit.main.card) },
      ];

      if (unit.attached.length > 0) {
        actions.push({
          label: `📎 管理附加 / 進化前卡片（${unit.attached.length} 張）`,
          onClick: () => openBrowserModal({
            side,
            type: zoneType === 'active' ? 'active-attached' : `bench-attached-${benchIdx}`,
            title: `${p.label} — ${label} 的附加與進化前卡片`,
            subtitle: '點擊任一張卡片可移至手牌、棄牌區、放逐區或牌庫。',
            showShuffleClose: false,
          }),
        });
      }

      actions.push({ divider: true });

      if (zoneType === 'bench') {
        actions.push({
          label: '⇄ 交換上場（移至戰鬥區）',
          onClick: () => swapActiveWithBench(side, benchIdx),
        });
      } else {
        const emptyBench = findFirstEmptyBench(side);
        if (emptyBench !== -1) {
          actions.push({
            label: `↓ 撤退到備戰區（空位 ${emptyBench + 1}）`,
            onClick: () => {
              pushUndo();
              p.bench[emptyBench] = {
                main: p.active.main,
                attached: p.active.attached,
                damage: p.active.damage,
              };
              p.active = null;
              addLog(`[${p.label}] 「${label}」撤退至備戰區 ${emptyBench + 1}`);
              render();
            },
          });
        }
      }

      actions.push({ divider: true });
      actions.push({ label: '整組收回手牌', onClick: () => moveUnitAllCards(side, zoneType, benchIdx, 'hand') });
      actions.push({ label: '整組洗回牌庫', onClick: () => moveUnitAllCards(side, zoneType, benchIdx, 'deck-shuffle') });
      actions.push({ label: '整組送入放逐區', onClick: () => moveUnitAllCards(side, zoneType, benchIdx, 'lost') });
      actions.push({
        label: '氣絕 / 整組送入棄牌區',
        danger: true,
        onClick: () => moveUnitAllCards(side, zoneType, benchIdx, 'discard'),
      });

      openPopover(ev, `${p.label} ${zoneType === 'active' ? '戰鬥區' : `備戰 ${benchIdx + 1}`}：${label}`, actions);
    }

    // =====================================================================
    // 區域瀏覽 Modal
    // =====================================================================
    let browserFilterType = 'ALL';

    function openBrowserModal(context) {
      currentBrowserContext = context;
      browserFilterType = 'ALL';
      elBrowserSearch.value = '';
      elBrowserTitle.textContent = context.title;
      elBrowserSubtitle.textContent = context.subtitle || '';
      btnBrowserShuffleClose.hidden = !context.showShuffleClose;
      elBrowserBackdrop.hidden = false;
      refreshBrowserModal();
    }

    function closeBrowserModal() {
      elBrowserBackdrop.hidden = true;
      currentBrowserContext = null;
      closePopover();
    }

    function getItemsForBrowserContext(ctx) {
      if (!state || !ctx) return [];
      const p = getPlayer(ctx.side);
      if (!p) return [];
      if (ctx.type === 'deck') return p.deck;
      if (ctx.type === 'deck-top-n') return p.deck.slice(0, ctx.limit || 5);
      if (ctx.type === 'discard') return p.discard.slice().reverse();
      if (ctx.type === 'lost') return p.lost.slice().reverse();
      if (ctx.type === 'prizes') return p.prizes;
      if (ctx.type === 'active-attached') return p.active ? p.active.attached : [];
      if (ctx.type.startsWith('bench-attached-')) {
        const idx = parseInt(ctx.type.replace('bench-attached-', ''), 10);
        return p.bench[idx] ? p.bench[idx].attached : [];
      }
      return [];
    }

    function refreshBrowserModal() {
      if (!currentBrowserContext) return;
      const items = getItemsForBrowserContext(currentBrowserContext);
      const sourceKey = currentBrowserContext.type === 'deck-top-n' ? 'deck' : currentBrowserContext.type;

      const typeSet = new Set(items.map((it) => it.card.card_type || '其他'));
      const types = ['ALL', ...global.DeckLoader.CATEGORY_ORDER.filter((t) => typeSet.has(t))];
      typeSet.forEach((t) => {
        if (!types.includes(t)) types.push(t);
      });

      elBrowserFilters.innerHTML = '';
      types.forEach((t) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `cat-pill${browserFilterType === t ? ' is-active' : ''}`;
        btn.textContent = t === 'ALL' ? `全部 (${items.length})` : t;
        btn.addEventListener('click', () => {
          browserFilterType = t;
          refreshBrowserModal();
        });
        elBrowserFilters.appendChild(btn);
      });

      const keyword = elBrowserSearch.value.trim().toLowerCase();
      const filtered = items.filter((it) => {
        if (browserFilterType !== 'ALL' && (it.card.card_type || '其他') !== browserFilterType) return false;
        if (keyword) {
          const hay = `${it.card.name_tw} ${it.card.card_type} ${it.card.card_text} ${it.card.ability_name}`.toLowerCase();
          return hay.includes(keyword);
        }
        return true;
      });

      elBrowserGrid.innerHTML = '';
      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.style.gridColumn = '1 / -1';
        empty.style.padding = '36px 10px';
        empty.style.textAlign = 'center';
        empty.style.color = '#7b8681';
        empty.textContent = items.length === 0 ? '此區域目前沒有卡片。' : '找不到符合篩選條件的卡片。';
        elBrowserGrid.appendChild(empty);
        return;
      }

      filtered.forEach((item, idx) => {
        const cardEl = document.createElement('div');
        cardEl.className = 'browser-card';

        const img = document.createElement('img');
        img.className = 'browser-card__img';
        global.DeckLoader.attachImageFallback(img, item.card);

        const meta = document.createElement('div');
        meta.className = 'browser-card__meta';
        meta.textContent = item.card.name_tw;
        meta.title = item.card.name_tw;

        cardEl.appendChild(img);
        cardEl.appendChild(meta);

        if (currentBrowserContext.type === 'deck-top-n') {
          const badge = document.createElement('span');
          badge.className = 'browser-card__index';
          badge.textContent = `頂 #${idx + 1}`;
          cardEl.appendChild(badge);
        }

        cardEl.addEventListener('click', (ev) => {
          const actions = buildCardMoveActions(currentBrowserContext.side, sourceKey, item);
          openPopover(ev, item.card.name_tw, actions);
        });

        cardEl.addEventListener('contextmenu', (ev) => {
          ev.preventDefault();
          cardModal.open(item.card);
        });

        elBrowserGrid.appendChild(cardEl);
      });
    }

    // =====================================================================
    // UI 建構輔助
    // =====================================================================
    function bindDropTarget(el, targetSide, targetZoneKey) {
      el.addEventListener('dragover', (ev) => {
        if (!dragPayload) return;
        if (targetZoneKey !== 'stadium' && dragPayload.side !== targetSide) return;
        ev.preventDefault();
        el.classList.add('is-drop-target');
      });
      el.addEventListener('dragleave', () => {
        el.classList.remove('is-drop-target');
      });
      el.addEventListener('drop', (ev) => {
        ev.preventDefault();
        el.classList.remove('is-drop-target');
        if (!dragPayload) return;
        if (targetZoneKey !== 'stadium' && dragPayload.side !== targetSide) return;
        const { side, source, uid } = dragPayload;
        dragPayload = null;
        if (source === targetZoneKey) return;
        moveSingleCard(side, source, uid, targetZoneKey);
      });
    }

    function createPokemonUnitEl(side, unit, zoneType, benchIdx) {
      const wrapper = document.createElement('div');
      wrapper.className = `pokemon-unit${zoneType === 'bench' ? ' pokemon-unit--bench' : ''}`;

      const cardWrap = document.createElement('div');
      cardWrap.className = 'pokemon-card-wrap';

      const img = document.createElement('img');
      img.className = 'pokemon-card-img';
      global.DeckLoader.attachImageFallback(img, unit.main.card);
      cardWrap.appendChild(img);

      if (unit.damage > 0) {
        const dmgBadge = document.createElement('span');
        dmgBadge.className = 'damage-badge';
        dmgBadge.textContent = String(unit.damage);
        cardWrap.appendChild(dmgBadge);
      }

      if (unit.attached.length > 0) {
        const attPill = document.createElement('span');
        attPill.className = 'attached-pill';
        attPill.textContent = `附加 ${unit.attached.length}`;
        cardWrap.appendChild(attPill);
      }

      cardWrap.addEventListener('click', (ev) => openUnitPopover(ev, side, zoneType, benchIdx));
      cardWrap.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        cardModal.open(unit.main.card);
      });

      const controls = document.createElement('div');
      controls.className = 'pokemon-controls';

      const nameEl = document.createElement('div');
      nameEl.className = 'pokemon-name-label';
      nameEl.textContent = unit.main.card.name_tw;
      nameEl.title = unit.main.card.name_tw;
      controls.appendChild(nameEl);

      const dmgBar = document.createElement('div');
      dmgBar.className = 'damage-bar';
      [
        { label: '-10', delta: -10 },
        { label: '+10', delta: 10 },
        { label: '+50', delta: 50 },
        { label: '歸0', delta: 0 },
      ].forEach((d) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'dmg-btn';
        b.textContent = d.label;
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          adjustDamage(side, zoneType, benchIdx, d.delta);
        });
        dmgBar.appendChild(b);
      });
      controls.appendChild(dmgBar);

      if (unit.attached.length > 0) {
        const strip = document.createElement('div');
        strip.className = 'attached-strip';
        unit.attached.slice(0, 6).forEach((att) => {
          const thumb = document.createElement('div');
          thumb.className = 'attached-mini-thumb';
          thumb.title = `${att.card.name_tw}（點擊管理附加卡）`;
          const tImg = document.createElement('img');
          global.DeckLoader.attachImageFallback(tImg, att.card);
          thumb.appendChild(tImg);
          thumb.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const p = getPlayer(side);
            openBrowserModal({
              side,
              type: zoneType === 'active' ? 'active-attached' : `bench-attached-${benchIdx}`,
              title: `${p.label} — ${unit.main.card.name_tw} 的附加與進化前卡片`,
              subtitle: '點擊任一張卡片可移至手牌、棄牌區或牌庫。',
              showShuffleClose: false,
            });
          });
          strip.appendChild(thumb);
        });
        controls.appendChild(strip);
      }

      wrapper.appendChild(cardWrap);
      wrapper.appendChild(controls);
      return wrapper;
    }

    /**
     * 建構單一玩家半場（我方 P1 或對手 P2）
     * mirrorVertical=true 時（對手在上方）將備戰區置於最上、戰鬥區與展示區靠近中央分界線
     */
    function buildPlayerHalfEl(side, mirrorVertical = false) {
      const p = getPlayer(side);
      const isActiveSide = state.activePlayer === side;

      const section = document.createElement('section');
      section.className = `player-half${isActiveSide ? ' is-active-side' : ''}`;
      section.dataset.playerHalf = side;

      // 半場頂部資訊列（名稱、代碼、手牌數、每回合標記、切換操控鈕）
      const bar = document.createElement('div');
      bar.className = 'player-half__bar';

      const identity = document.createElement('div');
      identity.className = 'player-half__identity';

      const tag = document.createElement('span');
      tag.className = `slot-tag ${side === 'p1' ? 'slot-tag--mat-p1' : 'slot-tag--mat-p2'}`;
      tag.textContent = p.label;

      const deckText = document.createElement('span');
      deckText.textContent = `牌組 ${p.deckCode}`;

      const statText = document.createElement('span');
      statText.className = 'player-half__stat';
      statText.textContent = `手牌 ${p.hand.length} · 牌庫 ${p.deck.length} · 獎賞 ${p.prizes.length} · 棄牌 ${p.discard.length} · 放逐 ${p.lost.length}`;

      identity.appendChild(tag);
      identity.appendChild(deckText);
      identity.appendChild(statText);

      if (state.mode === 'dual') {
        const ctrlBtn = document.createElement('button');
        ctrlBtn.type = 'button';
        ctrlBtn.className = `mini-btn${isActiveSide ? ' is-active' : ''}`;
        ctrlBtn.textContent = isActiveSide ? '目前操控中' : `切換操控 ${p.label}`;
        ctrlBtn.addEventListener('click', () => setActivePlayer(side));
        identity.appendChild(ctrlBtn);
      }

      const flagsWrap = document.createElement('div');
      flagsWrap.className = 'side-flags';
      [
        { key: 'energy', label: '能量', cls: 'mat-flag-btn--energy' },
        { key: 'supporter', label: '支援者', cls: 'mat-flag-btn--supporter' },
        { key: 'retreat', label: '撤退', cls: 'mat-flag-btn--retreat' },
        { key: 'vstar', label: 'VSTAR/GX', cls: 'mat-flag-btn--vstar' },
      ].forEach((f) => {
        const fb = document.createElement('button');
        fb.type = 'button';
        fb.className = `mat-flag-btn ${f.cls}${p.flags[f.key] ? ' is-used' : ''}`;
        fb.textContent = f.label;
        fb.title = `切換 ${p.label} 本回合已使用「${f.label}」`;
        fb.addEventListener('click', () => {
          p.flags[f.key] = !p.flags[f.key];
          render();
        });
        flagsWrap.appendChild(fb);
      });

      bar.appendChild(identity);
      bar.appendChild(flagsWrap);
      section.appendChild(bar);

      // 三欄主體
      const grid = document.createElement('div');
      grid.className = 'side-grid';

      // --- 左欄：獎賞卡 ---
      const colLeft = document.createElement('div');
      colLeft.className = 'side-col';
      const prizesPanel = document.createElement('div');
      prizesPanel.className = 'zone-panel';
      bindDropTarget(prizesPanel, side, 'prizes');

      const prizesHead = document.createElement('div');
      prizesHead.className = 'zone-panel__head';
      prizesHead.innerHTML = `<span class="zone-panel__title">獎賞卡 <strong>${p.prizes.length}</strong>/${MAX_PRIZES}</span>`;
      const prizesActions = document.createElement('div');
      prizesActions.className = 'zone-panel__head-actions';

      const peekBtn = document.createElement('button');
      peekBtn.type = 'button';
      peekBtn.className = `mini-btn${p.peekPrizes ? ' is-active' : ''}`;
      peekBtn.textContent = p.peekPrizes ? '蓋回' : '偷看';
      peekBtn.addEventListener('click', () => {
        p.peekPrizes = !p.peekPrizes;
        render();
      });

      const browsePrizeBtn = document.createElement('button');
      browsePrizeBtn.type = 'button';
      browsePrizeBtn.className = 'mini-btn';
      browsePrizeBtn.textContent = '檢視';
      browsePrizeBtn.addEventListener('click', () => {
        openBrowserModal({
          side,
          type: 'prizes',
          title: `${p.label} 獎賞卡（剩餘 ${p.prizes.length}/${MAX_PRIZES} 張）`,
          subtitle: '點擊卡片可拿取至手牌或移至其他區域。',
          showShuffleClose: false,
        });
      });

      prizesActions.appendChild(peekBtn);
      prizesActions.appendChild(browsePrizeBtn);
      prizesHead.appendChild(prizesActions);
      prizesPanel.appendChild(prizesHead);

      const prizesGrid = document.createElement('div');
      prizesGrid.className = 'prizes-grid';
      if (p.prizes.length === 0) {
        const ph = document.createElement('div');
        ph.className = 'slot-placeholder';
        ph.style.gridColumn = '1 / -1';
        ph.textContent = '無獎賞卡';
        prizesGrid.appendChild(ph);
      } else {
        p.prizes.forEach((pr, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'prize-card-btn';
          btn.title = p.peekPrizes ? `${pr.card.name_tw}（點擊拿取）` : `獎賞卡 #${idx + 1}（點擊拿取至手牌）`;

          if (p.peekPrizes || pr.faceUp) {
            const img = document.createElement('img');
            global.DeckLoader.attachImageFallback(img, pr.card);
            btn.appendChild(img);
          } else {
            const back = document.createElement('div');
            back.className = 'card-back-art card-back-art--prize';
            btn.appendChild(back);
          }

          const num = document.createElement('span');
          num.className = 'prize-num';
          num.textContent = `#${idx + 1}`;
          btn.appendChild(num);

          btn.addEventListener('click', () => {
            moveSingleCard(side, 'prizes', pr.uid, 'hand');
            showToast(`${p.label} 已拿取獎賞卡：「${pr.card.name_tw}」`);
          });
          btn.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            if (p.peekPrizes || pr.faceUp) cardModal.open(pr.card);
          });
          prizesGrid.appendChild(btn);
        });
      }
      prizesPanel.appendChild(prizesGrid);
      colLeft.appendChild(prizesPanel);

      // --- 中欄：左正面展示區 + 中戰鬥區 + 右背面展示區 + 備戰區 ---
      const colCenter = document.createElement('div');
      colCenter.className = 'side-col';

      const activeShowcaseRow = document.createElement('div');
      activeShowcaseRow.className = 'active-and-showcase';

      function buildShowcasePanel(isFaceUp) {
        const cards = p.showcase.filter((sc) => sc.faceUp === isFaceUp);
        const panel = document.createElement('div');
        panel.className = 'zone-panel';
        panel.dataset[isFaceUp ? 'showcaseFaceup' : 'showcaseFacedown'] = side;
        bindDropTarget(panel, side, isFaceUp ? 'showcase-faceup' : 'showcase-facedown');

        const head = document.createElement('div');
        head.className = 'zone-panel__head';
        head.innerHTML = `<span class="zone-panel__title">${isFaceUp ? '正面展示區' : '背面展示區'} <strong>${cards.length}</strong></span>`;

        if (cards.length > 0) {
          const actions = document.createElement('div');
          actions.className = 'zone-panel__head-actions';
          const batchBtns = isFaceUp
            ? [
                { label: '全蓋背', fn: () => flipShowcaseGroup(side, false) },
                { label: '全進手', fn: () => moveShowcaseGroup(side, 'hand', true) },
                { label: '全棄牌', fn: () => moveShowcaseGroup(side, 'discard', true) },
                { label: '全洗回', fn: () => moveShowcaseGroup(side, 'deck-shuffle', true) },
              ]
            : [
                { label: '全翻正', fn: () => flipShowcaseGroup(side, true) },
                { label: '全進手', fn: () => moveShowcaseGroup(side, 'hand', false) },
                { label: '全棄牌', fn: () => moveShowcaseGroup(side, 'discard', false) },
                { label: '全洗回', fn: () => moveShowcaseGroup(side, 'deck-shuffle', false) },
              ];
          batchBtns.forEach((a) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'mini-btn';
            b.textContent = a.label;
            b.addEventListener('click', a.fn);
            actions.appendChild(b);
          });
          head.appendChild(actions);
        }
        panel.appendChild(head);

        const strip = document.createElement('div');
        strip.className = 'showcase-strip';
        if (cards.length === 0) {
          const ph = document.createElement('div');
          ph.className = 'slot-placeholder';
          ph.innerHTML = isFaceUp
            ? '<strong>正面展示區</strong><span>正面公開卡片</span>'
            : '<strong>背面展示區</strong><span>蓋牌展示卡片</span>';
          strip.appendChild(ph);
        } else {
          cards.forEach((sc) => {
            const cardEl = document.createElement('div');
            cardEl.className = 'showcase-card';
            cardEl.title = isFaceUp ? `${sc.card.name_tw}（正面展示・點擊操作）` : '背面展示卡（點擊翻開或移動）';

            if (isFaceUp) {
              const img = document.createElement('img');
              global.DeckLoader.attachImageFallback(img, sc.card);
              cardEl.appendChild(img);
            } else {
              const back = document.createElement('div');
              back.className = 'card-back-art card-back-art--prize';
              cardEl.appendChild(back);
            }

            const scTag = document.createElement('span');
            scTag.className = 'showcase-tag';
            scTag.textContent = isFaceUp ? '正面' : '背面';
            cardEl.appendChild(scTag);

            cardEl.addEventListener('click', (ev) => {
              const titleText = isFaceUp ? `正面展示區：${sc.card.name_tw}` : '背面展示區（蓋牌）';
              openPopover(ev, titleText, buildCardMoveActions(side, 'showcase', sc, { faceUp: isFaceUp }));
            });
            cardEl.addEventListener('contextmenu', (ev) => {
              ev.preventDefault();
              cardModal.open(sc.card);
            });
            strip.appendChild(cardEl);
          });
        }
        panel.appendChild(strip);
        return panel;
      }

      // 戰鬥區面板（置於正、反面展示區正中央）
      const activePanel = document.createElement('div');
      activePanel.className = 'zone-panel';
      bindDropTarget(activePanel, side, 'active');

      const activeHead = document.createElement('div');
      activeHead.className = 'zone-panel__head';
      activeHead.innerHTML = '<span class="zone-panel__title">戰鬥區</span>';

      if (p.active) {
        const chips = document.createElement('div');
        chips.className = 'status-chips';
        SPECIAL_CONDITIONS.forEach((cond) => {
          const cb = document.createElement('button');
          cb.type = 'button';
          cb.className = `status-chip${p.active.statuses.includes(cond) ? ' is-active' : ''}`;
          cb.textContent = cond;
          cb.addEventListener('click', () => toggleStatus(side, cond));
          chips.appendChild(cb);
        });
        activeHead.appendChild(chips);
      }
      activePanel.appendChild(activeHead);

      const activeSlot = document.createElement('div');
      activeSlot.className = 'active-slot';
      if (!p.active) {
        const ph = document.createElement('div');
        ph.className = 'slot-placeholder';
        ph.innerHTML = '<strong>戰鬥區空位</strong><span>拖曳或點擊手牌放置寶可夢</span>';
        activeSlot.appendChild(ph);
      } else {
        activeSlot.appendChild(createPokemonUnitEl(side, p.active, 'active', -1));
      }
      activePanel.appendChild(activeSlot);

      // 左：正面展示區 | 中：戰鬥區 | 右：背面展示區
      activeShowcaseRow.appendChild(buildShowcasePanel(true));
      activeShowcaseRow.appendChild(activePanel);
      activeShowcaseRow.appendChild(buildShowcasePanel(false));

      // 備戰區面板
      const benchPanel = document.createElement('div');
      benchPanel.className = 'zone-panel';
      const benchHead = document.createElement('div');
      benchHead.className = 'zone-panel__head';
      benchHead.innerHTML = `<span class="zone-panel__title">備戰區（${p.benchSize}格）</span>`;
      benchPanel.appendChild(benchHead);

      const benchGrid = document.createElement('div');
      benchGrid.className = `bench-grid${p.benchSize === 8 ? ' is-expanded' : ''}`;
      for (let i = 0; i < p.benchSize; i += 1) {
        const slot = document.createElement('div');
        slot.className = 'bench-slot';
        bindDropTarget(slot, side, `bench-${i}`);
        const unit = p.bench[i];
        if (!unit) {
          const ph = document.createElement('div');
          ph.className = 'slot-placeholder';
          ph.style.minHeight = '126px';
          ph.textContent = `備戰 ${i + 1}`;
          slot.appendChild(ph);
        } else {
          slot.appendChild(createPokemonUnitEl(side, unit, 'bench', i));
        }
        benchGrid.appendChild(slot);
      }
      benchPanel.appendChild(benchGrid);

      if (mirrorVertical) {
        colCenter.appendChild(benchPanel);
        colCenter.appendChild(activeShowcaseRow);
      } else {
        colCenter.appendChild(activeShowcaseRow);
        colCenter.appendChild(benchPanel);
      }

      // --- 右欄：牌庫（點擊開啟紅框 8 項選單）+ 棄牌區 + 放逐區 ---
      const colRight = document.createElement('div');
      colRight.className = 'side-col';

      const deckPanel = document.createElement('div');
      deckPanel.className = 'zone-panel';
      bindDropTarget(deckPanel, side, 'deck-top');

      const deckHead = document.createElement('div');
      deckHead.className = 'zone-panel__head';
      deckHead.innerHTML = `<span class="zone-panel__title">牌庫 <strong>${p.deck.length}</strong></span>`;
      deckPanel.appendChild(deckHead);

      const deckBox = document.createElement('div');
      deckBox.className = 'deck-box-wrap';

      const deckTrigger = document.createElement('button');
      deckTrigger.type = 'button';
      deckTrigger.className = 'deck-card-trigger';
      deckTrigger.dataset.deckTrigger = side;
      deckTrigger.title = `點擊開啟 ${p.label} 牌庫 8 項操作選單`;
      deckTrigger.innerHTML = `
        <div class="pokeball-deck-back${side === 'p2' ? ' pokeball-deck-back--p2' : ''}">
          <span class="deck-count-badge">${p.deck.length}</span>
          <span class="deck-quick-hint">牌庫選單</span>
        </div>
      `;
      deckTrigger.addEventListener('click', (ev) => openDeckMenu(ev, side));

      const sideQuick = document.createElement('div');
      sideQuick.className = 'deck-side-quick';

      const btnMenu = document.createElement('button');
      btnMenu.type = 'button';
      btnMenu.className = 'pile-btn pile-btn--menu';
      btnMenu.dataset.openDeckMenu = side;
      btnMenu.textContent = '牌庫動作 ▾';
      btnMenu.addEventListener('click', (ev) => openDeckMenu(ev, side));

      const btnDrawQuick = document.createElement('button');
      btnDrawQuick.type = 'button';
      btnDrawQuick.className = 'pile-btn pile-btn--primary';
      btnDrawQuick.textContent = '抽一張牌';
      btnDrawQuick.addEventListener('click', () => drawCards(side, 1));

      const btnViewQuick = document.createElement('button');
      btnViewQuick.type = 'button';
      btnViewQuick.className = 'pile-btn';
      btnViewQuick.textContent = '看牌庫';
      btnViewQuick.addEventListener('click', () => executeDeckAction(side, 'view_deck'));

      const btnShuffleQuick = document.createElement('button');
      btnShuffleQuick.type = 'button';
      btnShuffleQuick.className = 'pile-btn';
      btnShuffleQuick.textContent = '洗牌';
      btnShuffleQuick.addEventListener('click', () => shuffleDeck(side, false));

      sideQuick.appendChild(btnMenu);
      sideQuick.appendChild(btnDrawQuick);
      sideQuick.appendChild(btnViewQuick);
      sideQuick.appendChild(btnShuffleQuick);

      deckBox.appendChild(deckTrigger);
      deckBox.appendChild(sideQuick);
      deckPanel.appendChild(deckBox);

      // 棄牌區與放逐區
      const lowerPiles = document.createElement('div');
      lowerPiles.className = 'piles-lower';

      const discardPanel = document.createElement('div');
      discardPanel.className = 'zone-panel';
      bindDropTarget(discardPanel, side, 'discard');
      discardPanel.innerHTML = `<div class="zone-panel__head"><span class="zone-panel__title">棄牌 <strong>${p.discard.length}</strong></span></div>`;
      const discardPrev = document.createElement('div');
      discardPrev.className = `pile-preview${p.discard.length > 0 ? ' has-card' : ''}`;
      if (p.discard.length === 0) {
        discardPrev.textContent = '空';
      } else {
        const img = document.createElement('img');
        global.DeckLoader.attachImageFallback(img, p.discard[p.discard.length - 1].card);
        discardPrev.appendChild(img);
      }
      discardPrev.addEventListener('click', () => {
        openBrowserModal({
          side,
          type: 'discard',
          title: `${p.label} 棄牌區（共 ${p.discard.length} 張）`,
          subtitle: '最新棄掉的卡排在最前面。點擊卡片可回收至手牌、牌庫或場上。',
          showShuffleClose: false,
        });
      });
      discardPanel.appendChild(discardPrev);

      const lostPanel = document.createElement('div');
      lostPanel.className = 'zone-panel';
      bindDropTarget(lostPanel, side, 'lost');
      lostPanel.innerHTML = `<div class="zone-panel__head"><span class="zone-panel__title">放逐 <strong>${p.lost.length}</strong></span></div>`;
      const lostPrev = document.createElement('div');
      lostPrev.className = `pile-preview${p.lost.length > 0 ? ' has-card' : ''}`;
      if (p.lost.length === 0) {
        lostPrev.textContent = '空';
      } else {
        const img = document.createElement('img');
        global.DeckLoader.attachImageFallback(img, p.lost[p.lost.length - 1].card);
        lostPrev.appendChild(img);
      }
      lostPrev.addEventListener('click', () => {
        openBrowserModal({
          side,
          type: 'lost',
          title: `${p.label} 放逐區（共 ${p.lost.length} 張）`,
          subtitle: '點擊卡片可檢視詳情或移回其他區域。',
          showShuffleClose: false,
        });
      });
      lostPanel.appendChild(lostPrev);

      lowerPiles.appendChild(discardPanel);
      lowerPiles.appendChild(lostPanel);

      colRight.appendChild(deckPanel);
      colRight.appendChild(lowerPiles);

      grid.appendChild(colLeft);
      grid.appendChild(colCenter);
      grid.appendChild(colRight);
      section.appendChild(grid);

      return section;
    }

    function buildCenterDividerBar() {
      const bar = document.createElement('div');
      bar.className = 'center-divider-bar';
      bindDropTarget(bar, getActiveSide(), 'stadium');

      const stadWrap = document.createElement('div');
      stadWrap.className = 'stadium-inline';

      const slot = document.createElement('div');
      slot.className = `stadium-inline__slot${state.stadium ? ' has-card' : ''}`;
      if (!state.stadium) {
        slot.textContent = '競技場';
      } else {
        const img = document.createElement('img');
        global.DeckLoader.attachImageFallback(img, state.stadium.card);
        slot.appendChild(img);
        slot.addEventListener('click', (ev) => {
          const ownerSide = state.stadium.owner || 'p1';
          const ownerLabel = getPlayer(ownerSide).label;
          openPopover(ev, `競技場：${state.stadium.card.name_tw}（${ownerLabel}）`, [
            { label: '🔍 放大檢視詳情', onClick: () => cardModal.open(state.stadium.card) },
            { label: `送回 ${ownerLabel} 棄牌區`, danger: true, onClick: () => moveSingleCard(ownerSide, 'stadium', state.stadium.uid, 'discard') },
            { label: `收回 ${ownerLabel} 手牌`, onClick: () => moveSingleCard(ownerSide, 'stadium', state.stadium.uid, 'hand') },
          ]);
        });
        slot.addEventListener('contextmenu', (ev) => {
          ev.preventDefault();
          cardModal.open(state.stadium.card);
        });
      }

      const info = document.createElement('div');
      info.className = 'stadium-inline__info';
      const ownerNote = state.stadium ? `（${getPlayer(state.stadium.owner || 'p1').label}打出）` : '拖曳或點擊手牌打出競技場';
      info.innerHTML = `
        <span class="stadium-inline__label">場上共用競技場</span>
        <span class="stadium-inline__name">${state.stadium ? state.stadium.card.name_tw : '尚未打出競技場'} ${state.stadium ? `<small style="opacity:0.75;font-weight:500;">${ownerNote}</small>` : ''}</span>
      `;
      stadWrap.appendChild(slot);
      stadWrap.appendChild(info);
      bar.appendChild(stadWrap);

      if (state.mode === 'dual') {
        const rightActions = document.createElement('div');
        rightActions.className = 'divider-center-actions';

        const switchBtn = document.createElement('button');
        switchBtn.type = 'button';
        switchBtn.className = 'mini-btn';
        switchBtn.textContent = `切換操控：${state.activePlayer === 'p1' ? '對手 P2' : '我方 P1'} (Tab)`;
        switchBtn.addEventListener('click', () => {
          setActivePlayer(state.activePlayer === 'p1' ? 'p2' : 'p1');
        });

        const endTurnBtn = document.createElement('button');
        endTurnBtn.type = 'button';
        endTurnBtn.className = 'btn btn--primary btn--sm';
        endTurnBtn.textContent = `結束回合 → 換${state.activePlayer === 'p1' ? '對手 P2' : '我方 P1'}抽 1 張`;
        endTurnBtn.addEventListener('click', nextTurn);

        rightActions.appendChild(switchBtn);
        rightActions.appendChild(endTurnBtn);
        bar.appendChild(rightActions);
      }

      return bar;
    }

    // =====================================================================
    // 主渲染
    // =====================================================================
    function render() {
      if (!state) return;
      const activeSide = state.activePlayer;
      const activePlayerObj = getPlayer(activeSide);
      const isDual = state.mode === 'dual';

      elTurnCounter.textContent = isDual
        ? `第 ${state.turn} 回合 · ${activePlayerObj.label}`
        : `第 ${state.turn} 回合`;
      btnNextTurn.textContent = isDual
        ? `結束回合 → 換${activeSide === 'p1' ? 'P2' : 'P1'} (+抽1)`
        : '下一回合 (+抽1)';

      btnTableModeSolo.classList.toggle('is-active', !isDual);
      btnTableModeDual.classList.toggle('is-active', isDual);
      elDualPerspectiveGroup.hidden = !isDual;
      btnControlP1.classList.toggle('is-active', activeSide === 'p1');
      btnControlP2.classList.toggle('is-active', activeSide === 'p2');
      btnToggleBenchSize.textContent = `${activePlayerObj.label} 備戰：${activePlayerObj.benchSize}格`;
      btnUndo.disabled = undoStack.length === 0;

      // 渲染牌桌
      elPlaymatRoot.innerHTML = '';
      const stack = document.createElement('div');
      stack.className = 'playmat-stack';

      if (isDual) {
        stack.appendChild(buildPlayerHalfEl('p2', true));
        stack.appendChild(buildCenterDividerBar());
        stack.appendChild(buildPlayerHalfEl('p1', false));
      } else {
        stack.appendChild(buildCenterDividerBar());
        stack.appendChild(buildPlayerHalfEl('p1', false));
      }

      elPlaymatRoot.appendChild(stack);

      // 渲染底部手牌區（目前操控方）
      elHandOwnerBadge.textContent = activePlayerObj.label;
      elHandOwnerBadge.className = `slot-tag ${activeSide === 'p1' ? 'slot-tag--p1' : 'slot-tag--p2'}`;
      elCountHand.textContent = String(activePlayerObj.hand.length);

      if (isDual) {
        const otherSide = activeSide === 'p1' ? 'p2' : 'p1';
        const otherPlayer = getPlayer(otherSide);
        elOtherHandSummary.textContent = `${otherPlayer.label} 手牌：${otherPlayer.hand.length} 張`;
        elOtherHandSummary.hidden = false;
        btnSwitchHandSide.textContent = `切換至 ${otherPlayer.label} 手牌`;
        btnSwitchHandSide.hidden = false;
      } else {
        elOtherHandSummary.hidden = true;
        btnSwitchHandSide.hidden = true;
      }

      elZoneHand.innerHTML = '';
      if (activePlayerObj.hand.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'hand-empty';
        empty.textContent = `${activePlayerObj.label} 目前沒有手牌 — 點擊牌庫抽牌，或按「標準開局」發放 7 張起手牌。`;
        elZoneHand.appendChild(empty);
      } else {
        activePlayerObj.hand.forEach((item) => {
          const cardEl = document.createElement('div');
          cardEl.className = 'hand-card';
          cardEl.draggable = true;
          cardEl.title = `${item.card.name_tw}（點擊操作 / 右鍵放大 / 拖曳放置）`;

          const img = document.createElement('img');
          global.DeckLoader.attachImageFallback(img, item.card);
          cardEl.appendChild(img);

          cardEl.addEventListener('dragstart', () => {
            dragPayload = { side: activeSide, source: 'hand', uid: item.uid };
            cardEl.classList.add('is-dragging');
            closePopover();
            closeDeckMenu();
          });
          cardEl.addEventListener('dragend', () => {
            cardEl.classList.remove('is-dragging');
            dragPayload = null;
          });
          cardEl.addEventListener('click', (ev) => {
            openPopover(ev, `${activePlayerObj.label} 手牌：${item.card.name_tw}`, buildCardMoveActions(activeSide, 'hand', item));
          });
          cardEl.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            cardModal.open(item.card);
          });
          elZoneHand.appendChild(cardEl);
        });
      }

      // 操作紀錄
      elLogList.innerHTML = '';
      state.logs.forEach((line) => {
        const li = document.createElement('li');
        li.textContent = line;
        elLogList.appendChild(li);
      });
    }

    // =====================================================================
    // 事件綁定
    // =====================================================================
    function bindEvents() {
      document.addEventListener('click', (ev) => {
        closePopover();
        if (!elDeckMenu.hidden && !elDeckMenu.contains(ev.target)) {
          closeDeckMenu();
        }
      });

      btnCloseDeckMenu.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeDeckMenu();
      });

      elDeckMenu.querySelectorAll('[data-deck-action]').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const side = activeDeckMenuSide || getActiveSide();
          const action = btn.dataset.deckAction;
          closeDeckMenu();
          executeDeckAction(side, action);
        });
      });

      btnCloseAlert.addEventListener('click', closeAlert);
      elAlertBackdrop.addEventListener('click', (ev) => {
        if (ev.target === elAlertBackdrop) closeAlert();
      });

      document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') {
          if (!elAlertBackdrop.hidden) closeAlert();
          closePopover();
          closeDeckMenu();
          if (!elBrowserBackdrop.hidden) closeBrowserModal();
          if (!elLogDrawer.hidden) elLogDrawer.hidden = true;
          return;
        }
        const tableVisible = document.getElementById('view-table').classList.contains('is-visible');
        if (!tableVisible || !state) return;
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;

        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
          ev.preventDefault();
          undo();
        } else if (ev.key === 'Tab' && state.mode === 'dual') {
          ev.preventDefault();
          setActivePlayer(state.activePlayer === 'p1' ? 'p2' : 'p1');
        } else if (ev.key.toLowerCase() === 'd' && !ev.ctrlKey && !ev.metaKey) {
          drawCards(getActiveSide(), 1);
        } else if (ev.key.toLowerCase() === 's' && !ev.ctrlKey && !ev.metaKey) {
          shuffleDeck(getActiveSide(), false);
        }
      });

      elHandTray.addEventListener('dragover', (ev) => {
        if (!dragPayload || dragPayload.side !== getActiveSide()) return;
        ev.preventDefault();
        elHandTray.classList.add('is-drop-target');
      });
      elHandTray.addEventListener('dragleave', () => {
        elHandTray.classList.remove('is-drop-target');
      });
      elHandTray.addEventListener('drop', (ev) => {
        ev.preventDefault();
        elHandTray.classList.remove('is-drop-target');
        if (!dragPayload || dragPayload.side !== getActiveSide()) return;
        const { side, source, uid } = dragPayload;
        dragPayload = null;
        if (source === 'hand') return;
        moveSingleCard(side, source, uid, 'hand');
      });

      btnTableModeSolo.addEventListener('click', () => setTableMode('solo'));
      btnTableModeDual.addEventListener('click', () => setTableMode('dual'));
      btnControlP1.addEventListener('click', () => setActivePlayer('p1'));
      btnControlP2.addEventListener('click', () => setActivePlayer('p2'));
      btnSwitchHandSide.addEventListener('click', () => {
        if (!state || state.mode !== 'dual') return;
        setActivePlayer(state.activePlayer === 'p1' ? 'p2' : 'p1');
      });

      document.getElementById('btn-setup-game').addEventListener('click', () => setupStandardGame(true));
      document.getElementById('btn-mulligan').addEventListener('click', mulliganActiveHand);
      btnNextTurn.addEventListener('click', nextTurn);
      document.getElementById('btn-reset-table').addEventListener('click', () => resetAllToDeck(true));

      document.getElementById('btn-flip-coin').addEventListener('click', () => {
        const isHeads = Math.random() < 0.5;
        const resultText = isHeads ? '正面（Heads）' : '反面（Tails）';
        addLog(`[${getPlayer(getActiveSide()).label}] 擲硬幣：${resultText}`);
        render();
        showToast(`擲硬幣：${resultText}`);
      });

      btnToggleBenchSize.addEventListener('click', () => {
        const side = getActiveSide();
        const p = getPlayer(side);
        if (!p) return;
        pushUndo();
        if (p.benchSize === 5) {
          p.benchSize = 8;
          showToast(`${p.label} 已切換為 8 格備戰區（大空洞模式）`);
        } else {
          if (p.bench.slice(5, 8).some(Boolean)) {
            showToast(`請先清空 ${p.label} 備戰區 6–8 格再切回 5 格模式`);
            undoStack.pop();
            return;
          }
          p.benchSize = 5;
          showToast(`${p.label} 已切換為 5 格標準備戰區`);
        }
        render();
      });

      function undo() {
        if (undoStack.length === 0) return;
        state = undoStack.pop();
        render();
        showToast('已復原上一步');
      }
      btnUndo.addEventListener('click', undo);

      document.getElementById('btn-sort-hand').addEventListener('click', sortActiveHand);
      document.getElementById('btn-discard-hand').addEventListener('click', discardActiveHand);
      document.getElementById('btn-shuffle-hand-deck').addEventListener('click', shuffleActiveHandIntoDeck);

      btnCloseBrowser.addEventListener('click', closeBrowserModal);
      elBrowserBackdrop.addEventListener('click', (ev) => {
        if (ev.target === elBrowserBackdrop) closeBrowserModal();
      });
      btnBrowserShuffleClose.addEventListener('click', () => {
        const side = currentBrowserContext ? currentBrowserContext.side : getActiveSide();
        closeBrowserModal();
        shuffleDeck(side, false);
      });
      elBrowserSearch.addEventListener('input', refreshBrowserModal);

      document.getElementById('btn-open-log').addEventListener('click', () => {
        elLogDrawer.hidden = !elLogDrawer.hidden;
      });
      document.getElementById('btn-close-log').addEventListener('click', () => {
        elLogDrawer.hidden = true;
      });
    }

    bindEvents();

    return {
      initMatch,
      hasActiveMatch: () => Boolean(state && deckBundles.p1),
      getLoadedSignature: () => {
        if (!state || !deckBundles.p1) return '';
        return `${state.mode}:${deckBundles.p1.code}:${deckBundles.p2 ? deckBundles.p2.code : ''}`;
      },
    };
  }

  global.Tabletop = { createTabletop };
})(window);
