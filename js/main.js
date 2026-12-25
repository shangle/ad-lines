// Main controller for Sparta Ad Lines v3:
// Book Wedge + Auto-Fit Single Row + Surrounding Confirmation Frame + FLIP handoffs.
import { decodeCatalog } from "./catalog.js";
import {
  getLocalDateKey,
  getDeckMeta,
  createDailyState,
  createClassicState,
  createEndlessState,
  selectHandCard,
  placeCard,
  advanceTurn,
  formatShareText,
} from "./game.js";
import {
  CARD_W,
  CARD_H,
  computeRestingLayout,
  computeActiveLayout,
  hitTestInsertionIndex,
} from "./timeline-engine.js";
import {
  loadStore,
  saveStore,
  dailySessionKey,
  markDiscovered,
  serializeDailyState,
  restoreDailyState,
  recordTurnStat,
  recordDailyCompletion,
  recordClassicCompletion,
  recordEndlessScore,
} from "./storage.js";
import {
  setSoundEnabled,
  playPickup,
  playBoundaryTick,
  playPerch,
  playSnapBack,
  playPaperSlide,
  playStampCorrect,
  playStampMiss,
  playFanfare,
} from "./audio.js";
import {
  esc,
  buildGameCardEl,
  renderHudStatus,
  renderStatusRibbon,
  renderRevealDock,
  renderSummarySheet,
  renderRulesDialog,
  renderDeckDialog,
  renderStatsDialog,
  renderArchiveDialog,
} from "./ui.js";

// Data & game state
let allAds = [];
let adsById = new Map();
let store = loadStore();
let currentMode = "daily";
let currentDeck = store.selectedDeck || "all";
let state = null;
let archiveFilterDeck = "all";
let archiveFilterDecade = "all";
let archiveFilterCat = "all";
const preloaded = new Set();

// Interaction state machine: 'IDLE' | 'DRAGGING' | 'PENDING_CONFIRM'
let placePhase = "IDLE";
let hoverIndex = null;
let pendingIndex = null;
let activeCardId = null; // card currently being dragged or perched
let restingLayout = { scaleUsed: 1, gap: 14, cards: [] };
let activeLayout = null;
const placedCardNodes = new Map(); // stable cardId -> DOM element

// Pointer drag tracking
let dragCtx = null;
let floatCardEl = null;

// Lightbox pan/zoom state
let lbZoom = 1;
let lbX = 0;
let lbY = 0;
let lbPanning = false;
let lbStartX = 0;
let lbStartY = 0;

// DOM refs
const gameShell = document.getElementById("game-shell");
const deckTriggerLabel = document.getElementById("deck-trigger-label");
const hudStatus = document.getElementById("hud-status");
const sequenceStage = document.getElementById("sequence-stage");
const loadingBox = document.getElementById("loading-box");
const sequenceLayer = document.getElementById("sequence-layer");
const wedgeGhost = document.getElementById("wedge-ghost");
const confirmFrame = document.getElementById("confirm-frame");
const confirmCardSlot = document.getElementById("confirm-card-slot");
const confirmTray = document.getElementById("confirm-tray");
const btnConfirmPlace = document.getElementById("btn-confirm-place");
const btnConfirmCancel = document.getElementById("btn-confirm-cancel");
const statusRibbon = document.getElementById("status-ribbon");
const ribbonInner = document.getElementById("ribbon-inner");
const dockInner = document.getElementById("dock-inner");
const dragGhostLayer = document.getElementById("drag-ghost-layer");
const summaryModal = document.getElementById("summary-modal");
const summarySheet = document.getElementById("summary-sheet");
const lightboxModal = document.getElementById("lightbox-modal");
const lightboxImg = document.getElementById("lightbox-img");
const lightboxTitle = document.getElementById("lightbox-title");
const lightboxFooter = document.getElementById("lightbox-footer");
const lightboxViewport = document.getElementById("lightbox-viewport");
const dialogModal = document.getElementById("dialog-modal");
const dialogTitle = document.getElementById("dialog-title");
const dialogBody = document.getElementById("dialog-body");
const toastEl = document.getElementById("toast");

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2200);
}

function preloadImages(cards) {
  for (const c of cards) {
    if (!c || !c.image || preloaded.has(c.image)) continue;
    preloaded.add(c.image);
    const img = new Image();
    img.src = c.image;
    img.decode?.().catch(() => {});
  }
}

function preloadUpcoming() {
  if (!state) return;
  const list = [...state.timeline];
  if (state.activeCard) list.push(state.activeCard);
  if (state.mode === "classic") {
    list.push(...state.hand);
    if (state.deck.length) list.push(state.deck[0]);
  } else {
    list.push(...state.queue.slice(0, 3));
  }
  preloadImages(list);
}

function stageSize() {
  const r = sequenceStage.getBoundingClientRect();
  return { w: r.width || 800, h: r.height || 360, rect: r };
}

function updateSoundUi() {
  const btn = document.getElementById("btn-sound");
  const iconOn = document.getElementById("sound-icon-on");
  const iconOff = document.getElementById("sound-icon-off");
  setSoundEnabled(store.soundEnabled);
  btn.setAttribute("aria-pressed", String(store.soundEnabled));
  iconOn.hidden = !store.soundEnabled;
  iconOff.hidden = store.soundEnabled;
}

function persistDailyIfNeeded() {
  if (state?.mode === "daily") {
    const sk = dailySessionKey(state.dateKey, state.deckId || "all");
    store.dailySessions[sk] = serializeDailyState(state);
    saveStore(store);
  }
}

function updateDeckUi() {
  const meta = getDeckMeta(currentDeck);
  if (deckTriggerLabel) deckTriggerLabel.textContent = meta.shortLabel;
}

function getCardById(id) {
  if (!id) return null;
  return adsById.get(id) || null;
}

function getPlacedTransform(item) {
  const tx = item.x - CARD_W / 2;
  const ty = item.y - CARD_H / 2;
  return `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${item.scale.toFixed(4)}) rotate(${item.rotate.toFixed(2)}deg)`;
}

function syncPlacedCards({ flipCardId = null, flipFromRect = null, instant = false } = {}) {
  if (!state) return;
  const { w, h } = stageSize();

  // Always refresh cached resting layout for zero-jitter hit testing
  restingLayout = computeRestingLayout(state.timeline, w, h);

  let layout = restingLayout;
  if (placePhase === "DRAGGING" && hoverIndex !== null) {
    layout = computeActiveLayout(state.timeline, w, h, hoverIndex, "dragging");
  } else if (placePhase === "PENDING_CONFIRM" && pendingIndex !== null) {
    layout = computeActiveLayout(state.timeline, w, h, pendingIndex, "pending");
  }
  activeLayout = layout;

  const validIds = new Set(state.timeline.map((c) => c.id));
  for (const [id, node] of placedCardNodes.entries()) {
    if (!validIds.has(id)) {
      node.remove();
      placedCardNodes.delete(id);
    }
  }

  const revId = state.status === "revealing" ? state.lastReveal?.card?.id : null;
  const revHit = state.status === "revealing" ? state.lastReveal?.correct : null;

  layout.cards.forEach((item, idx) => {
    const card = state.timeline[idx];
    let node = placedCardNodes.get(card.id);
    if (!node) {
      node = buildGameCardEl(card, {
        revealed: true,
        badge: card.id === state.anchorId ? "Anchor" : "",
        extraClass: `is-placed${card.id === state.anchorId ? " is-anchor" : ""}`,
        showZoomFab: false,
      });
      node.addEventListener("click", () => {
        if (placePhase !== "IDLE") return;
        openLightbox(card, false);
      });
      sequenceLayer.appendChild(node);
      placedCardNodes.set(card.id, node);
    }

    // Refresh hit/miss/anchor styling cleanly without recreating node
    node.classList.toggle("is-anchor", card.id === state.anchorId && card.id !== revId);
    node.classList.toggle("is-new-hit", card.id === revId && revHit === true);
    node.classList.toggle("is-new-miss", card.id === revId && revHit === false);
    node.classList.toggle("is-wedge-neighbor", Boolean(item.isNeighbor));

    const banner = node.querySelector(".card-year-banner");
    if (banner) {
      let badgeText = "";
      if (card.id === revId && revHit !== null) badgeText = revHit ? "Hit" : "Moved";
      else if (card.id === state.anchorId) badgeText = "Anchor";
      banner.innerHTML = `${card.year}${badgeText ? `<span class="card-badge">${esc(badgeText)}</span>` : ""}`;
    }

    node.style.zIndex = item.isNeighbor ? "8" : String(2 + idx);
    const targetTransform = getPlacedTransform(item);

    if (flipCardId === card.id && flipFromRect && !prefersReducedMotion()) {
      // True FLIP Confirm -> Placed: start at exact perched card screen rect, settle flush into row
      const stageRect = sequenceStage.getBoundingClientRect();
      const fromCx = flipFromRect.left - stageRect.left + flipFromRect.width / 2;
      const fromCy = flipFromRect.top - stageRect.top + flipFromRect.height / 2;
      const fromScale = flipFromRect.width / CARD_W;
      node.classList.add("is-flip-instant");
      node.style.transform = `translate3d(${(fromCx - CARD_W / 2).toFixed(1)}px, ${(fromCy - CARD_H / 2).toFixed(1)}px, 0) scale(${fromScale.toFixed(4)}) rotate(0deg)`;
      void node.offsetWidth;
      node.classList.remove("is-flip-instant");
      requestAnimationFrame(() => {
        node.style.transform = targetTransform;
      });
    } else if (instant) {
      node.classList.add("is-flip-instant");
      node.style.transform = targetTransform;
      void node.offsetWidth;
      node.classList.remove("is-flip-instant");
    } else {
      node.style.transform = targetTransform;
    }
  });

  // Spotlight state
  sequenceStage.classList.toggle("is-pending", placePhase === "PENDING_CONFIRM");

  // Wedge ghost outline (DRAGGING)
  if (placePhase === "DRAGGING" && hoverIndex !== null) {
    wedgeGhost.hidden = false;
    wedgeGhost.style.width = `${layout.ghostW.toFixed(1)}px`;
    wedgeGhost.style.height = `${layout.ghostH.toFixed(1)}px`;
    wedgeGhost.style.transform = `translate3d(${(layout.pocketX - layout.ghostW / 2).toFixed(1)}px, ${(layout.pocketY - layout.ghostH / 2).toFixed(1)}px, 0)`;
  } else {
    wedgeGhost.hidden = true;
  }

  // Surrounding Confirmation Frame (PENDING_CONFIRM)
  if (placePhase === "PENDING_CONFIRM" && pendingIndex !== null && activeCardId) {
    confirmFrame.hidden = false;
    confirmFrame.style.width = `${layout.frameW.toFixed(1)}px`;
    confirmFrame.style.height = `${layout.frameH.toFixed(1)}px`;
    confirmFrame.style.transform = `translate3d(${(layout.pocketX - layout.frameW / 2).toFixed(1)}px, ${(layout.pocketY - layout.frameH / 2).toFixed(1)}px, 0)`;
    const perched = confirmCardSlot.querySelector(".game-card");
    if (perched) {
      perched.style.transform = `scale(${layout.pendingScale.toFixed(4)})`;
    }
  } else {
    confirmFrame.hidden = true;
  }
}

function mountConfirmCard(card, flipFromRect = null, fromRotate = 0) {
  confirmCardSlot.innerHTML = "";
  const perched = buildGameCardEl(card, {
    revealed: false,
    extraClass: "is-perched",
    showZoomFab: true,
    onZoom: (c, hide) => openLightbox(c, hide),
  });
  perched.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    beginPointerSession(e, card, { source: "perched" });
  });
  confirmCardSlot.appendChild(perched);

  // Measure target scale & sync frame geometry first
  syncPlacedCards();

  if (flipFromRect && !prefersReducedMotion()) {
    const targetRect = perched.getBoundingClientRect();
    const dx = flipFromRect.left + flipFromRect.width / 2 - (targetRect.left + targetRect.width / 2);
    const dy = flipFromRect.top + flipFromRect.height / 2 - (targetRect.top + targetRect.height / 2);
    const s = activeLayout.pendingScale;
    const relScale = flipFromRect.width / Math.max(1, targetRect.width);
    perched.style.transition = "none";
    perched.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${(s * relScale).toFixed(4)}) rotate(${fromRotate.toFixed(1)}deg)`;
    void perched.offsetWidth;
    perched.style.transition = "transform 280ms cubic-bezier(0.34, 1.45, 0.64, 1)";
    perched.style.transform = `scale(${s.toFixed(4)})`;
    setTimeout(() => {
      perched.style.transition = "";
    }, 320);
  }
}

function renderDock({ flipReturnCardId = null, flipFromRect = null } = {}) {
  if (state.status === "revealing" && state.lastReveal) {
    renderRevealDock(dockInner, state, {
      onNext: handleNextTurn,
      onOpenLightbox: openLightbox,
    });
    return;
  }

  if (state.status === "finished") {
    dockInner.innerHTML = `
      <div class="finished-dock">
        <span>Press run complete — click any card above to inspect its full ad.</span>
        <button class="dock-action-btn" id="btn-dock-summary" type="button">View Summary</button>
        <button class="dock-action-btn" id="btn-dock-new" type="button">${state.mode === "daily" ? "Play Classic" : "New Deal"}</button>
      </div>
    `;
    dockInner.querySelector("#btn-dock-summary")?.addEventListener("click", openSummaryModal);
    dockInner.querySelector("#btn-dock-new")?.addEventListener("click", () => {
      initMode(state.mode === "daily" ? "classic" : state.mode, true);
    });
    return;
  }

  // Playing state
  const isOut = (placePhase === "DRAGGING" || placePhase === "PENDING_CONFIRM") && activeCardId;

  if (state.mode === "classic") {
    const row = document.createElement("div");
    row.className = "hand-row";
    state.hand.forEach((card, idx) => {
      const slot = document.createElement("div");
      slot.className = "hand-slot";
      slot.dataset.handSlot = card.id;

      const isCardOut = isOut && activeCardId === card.id;
      const cardEl = buildGameCardEl(card, {
        revealed: false,
        extraClass: `is-hand-card${state.activeCard?.id === card.id ? " is-selected" : ""}${isCardOut ? " is-source-hidden" : ""}`,
        showZoomFab: true,
        onZoom: (c, hide) => openLightbox(c, hide),
      });
      const keyPill = document.createElement("span");
      keyPill.className = "hand-key-pill";
      keyPill.textContent = String(idx + 1);
      cardEl.appendChild(keyPill);

      cardEl.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        if (placePhase === "PENDING_CONFIRM" && activeCardId !== card.id) {
          cancelPending(false);
        }
        if (state.activeCard?.id !== card.id) {
          state = selectHandCard(state, card.id);
        }
        beginPointerSession(e, card, { source: "dock" });
      });
      slot.appendChild(cardEl);

      if (isCardOut && placePhase === "PENDING_CONFIRM") {
        const retBtn = document.createElement("button");
        retBtn.type = "button";
        retBtn.className = "dock-return-slot";
        retBtn.innerHTML = `<span class="dock-return-arrow">&#8617;</span><span>Return</span>`;
        retBtn.addEventListener("click", () => cancelPending(true));
        slot.appendChild(retBtn);
      }

      row.appendChild(slot);

      if (flipReturnCardId === card.id && flipFromRect) {
        flipDockCardFrom(cardEl, flipFromRect);
      }
    });
    dockInner.innerHTML = "";
    dockInner.appendChild(row);
    return;
  }

  // Daily / Endless single active clipping dock
  const card = state.activeCard;
  if (!card) {
    dockInner.innerHTML = "";
    return;
  }

  const kicker =
    state.mode === "daily"
      ? `Clipping ${state.turnsTaken + 1} of ${state.totalTurns}`
      : `Clipping #${state.turnsTaken + 1}`;
  const isCardOut = isOut && activeCardId === card.id;

  dockInner.innerHTML = `
    <div class="dock-side">
      <span class="dock-kicker">${esc(kicker)}</span>
      <h2 class="dock-prompt">${esc(getDeckMeta(state.deckId || currentDeck).prompt)}</h2>
      <p class="dock-sub">Drag into the shelf above.</p>
      <button class="dock-action-btn" id="btn-dock-zoom" type="button">Inspect (Z)</button>
    </div>
    <div class="dock-slot" id="single-dock-slot"></div>
  `;

  const slot = dockInner.querySelector("#single-dock-slot");
  const cardEl = buildGameCardEl(card, {
    revealed: false,
    extraClass: `is-dock-card${isCardOut ? " is-source-hidden" : ""}`,
    showZoomFab: false,
  });
  cardEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    beginPointerSession(e, card, { source: "dock" });
  });
  slot.appendChild(cardEl);

  if (isCardOut && placePhase === "PENDING_CONFIRM") {
    const retBtn = document.createElement("button");
    retBtn.type = "button";
    retBtn.className = "dock-return-slot";
    retBtn.innerHTML = `<span class="dock-return-arrow">&#8617;</span><span>Return</span>`;
    retBtn.addEventListener("click", () => cancelPending(true));
    slot.appendChild(retBtn);
  }

  dockInner.querySelector("#btn-dock-zoom")?.addEventListener("click", () => openLightbox(card, true));

  if (flipReturnCardId === card.id && flipFromRect) {
    flipDockCardFrom(cardEl, flipFromRect);
  }
}

function flipDockCardFrom(cardEl, fromRect) {
  if (!cardEl || !fromRect || prefersReducedMotion()) return;
  requestAnimationFrame(() => {
    const toRect = cardEl.getBoundingClientRect();
    if (!toRect.width) return;
    const dx = fromRect.left + fromRect.width / 2 - (toRect.left + toRect.width / 2);
    const dy = fromRect.top + fromRect.height / 2 - (toRect.top + toRect.height / 2);
    const relScale = fromRect.width / toRect.width;
    cardEl.style.transition = "none";
    cardEl.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${relScale.toFixed(3)})`;
    void cardEl.offsetWidth;
    cardEl.style.transition = "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)";
    cardEl.style.transform = "translate3d(0, 0, 0) scale(1)";
    setTimeout(() => {
      cardEl.style.transition = "";
    }, 340);
  });
}

function renderChrome() {
  gameShell.dataset.mode = state.mode;
  gameShell.dataset.status = state.status;
  gameShell.dataset.phase = placePhase;
  renderHudStatus(hudStatus, state, store, () => initMode(currentMode, true));
  const idx = placePhase === "DRAGGING" ? hoverIndex : pendingIndex;
  renderStatusRibbon(statusRibbon, ribbonInner, state, placePhase, idx, {
    onOpenSummary: openSummaryModal,
  });
}

function renderAll({ instant = false, flipCardId = null, flipFromRect = null, flipReturnCardId = null } = {}) {
  renderChrome();
  syncPlacedCards({ flipCardId, flipFromRect, instant });
  renderDock({ flipReturnCardId, flipFromRect: flipReturnCardId ? flipFromRect : null });
}

/* UNIFIED POINTER DRAG SESSION (Desktop + Mobile Touch) */
function beginPointerSession(e, card, { source }) {
  if (state.status !== "playing") return;
  if (e.target.closest(".card-zoom-fab") || e.target.closest(".confirm-tray")) return;

  const isTouch = e.pointerType === "touch";
  const visualOffsetY = isTouch ? -54 : 0;
  const hitOffsetY = isTouch ? -46 : 0;

  dragCtx = {
    pointerId: e.pointerId,
    card,
    source,
    isTouch,
    visualOffsetY,
    hitOffsetY,
    startX: e.clientX,
    startY: e.clientY,
    lastX: e.clientX,
    lastT: performance.now(),
    sway: 0,
    started: false,
    prevHover: source === "perched" ? pendingIndex : null,
    originRect: e.currentTarget.getBoundingClientRect(),
  };

  window.addEventListener("pointermove", onPointerMove, { passive: false });
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
}

function enterDraggingMode(e) {
  if (!dragCtx) return;
  dragCtx.started = true;
  const fromSource = dragCtx.source;
  placePhase = "DRAGGING";
  activeCardId = dragCtx.card.id;
  hoverIndex = dragCtx.prevHover;
  playPickup();

  // Create floating card under pointer
  dragGhostLayer.innerHTML = "";
  floatCardEl = buildGameCardEl(dragCtx.card, {
    revealed: false,
    extraClass: "is-floating",
  });
  dragGhostLayer.appendChild(floatCardEl);
  dragGhostLayer.hidden = false;

  // Hide source in-place WITHOUT tearing down the DOM node (preserves touch/pointer capture!)
  if (fromSource === "dock") {
    const srcEl = dockInner.querySelector(`.game-card[data-card-id="${dragCtx.card.id}"]`);
    if (srcEl) srcEl.classList.add("is-source-hidden");
  } else if (fromSource === "perched") {
    confirmFrame.hidden = true;
  }

  // Refresh resting layout cache once at drag start (zero-jitter rule!)
  const { w, h } = stageSize();
  restingLayout = computeRestingLayout(state.timeline, w, h);

  renderChrome();
  updateFloatingDrag(e);
  syncPlacedCards();
}

function updateFloatingDrag(e) {
  if (!dragCtx || !floatCardEl) return;
  const now = performance.now();
  const dt = Math.max(8, now - dragCtx.lastT);
  const vx = (e.clientX - dragCtx.lastX) / dt; // px/ms
  dragCtx.lastX = e.clientX;
  dragCtx.lastT = now;

  // Exponentially smoothed velocity sway clamped to ±14°
  const rawSway = Math.max(-14, Math.min(14, vx * 12));
  dragCtx.sway = dragCtx.sway * 0.72 + rawSway * 0.28;

  const fx = e.clientX - CARD_W / 2;
  const fy = e.clientY + dragCtx.visualOffsetY - CARD_H / 2;
  floatCardEl.style.transform = `translate3d(${fx.toFixed(1)}px, ${fy.toFixed(1)}px, 0) scale(0.96) rotate(${dragCtx.sway.toFixed(2)}deg)`;

  // Hit-test pointer against stage bounds (with touch Y offset above thumb)
  const stageRect = sequenceStage.getBoundingClientRect();
  const hitY = e.clientY + dragCtx.hitOffsetY;
  const inside =
    hitY >= stageRect.top - 24 &&
    hitY <= stageRect.bottom + 24 &&
    e.clientX >= stageRect.left - 12 &&
    e.clientX <= stageRect.right + 12;

  const nextHover = inside
    ? hitTestInsertionIndex(restingLayout.cards, e.clientX - stageRect.left)
    : null;

  if (nextHover !== hoverIndex) {
    hoverIndex = nextHover;
    if (hoverIndex !== null) {
      playBoundaryTick();
    }
    syncPlacedCards();
    renderStatusRibbon(statusRibbon, ribbonInner, state, placePhase, hoverIndex, {
      onOpenSummary: openSummaryModal,
    });
  }
}

function onPointerMove(e) {
  if (!dragCtx || e.pointerId !== dragCtx.pointerId) return;
  if (!dragCtx.started) {
    const dist = Math.hypot(e.clientX - dragCtx.startX, e.clientY - dragCtx.startY);
    if (dist < 5) return;
    enterDraggingMode(e);
  }
  if (dragCtx.isTouch) e.preventDefault();
  updateFloatingDrag(e);
}

function onPointerUp(e) {
  if (!dragCtx || e.pointerId !== dragCtx.pointerId) return;
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
  window.removeEventListener("pointercancel", onPointerUp);

  const ctx = dragCtx;
  dragCtx = null;

  // Quick tap (no drag)
  if (!ctx.started) {
    if (ctx.source === "dock") {
      openLightbox(ctx.card, true);
    }
    return;
  }

  const floatRect = floatCardEl ? floatCardEl.getBoundingClientRect() : null;
  const floatSway = ctx.sway;
  dragGhostLayer.hidden = true;
  dragGhostLayer.innerHTML = "";
  floatCardEl = null;

  if (hoverIndex !== null) {
    // Drop -> PENDING_CONFIRM (Surrounding Confirmation Frame + FLIP!)
    pendingIndex = hoverIndex;
    hoverIndex = null;
    placePhase = "PENDING_CONFIRM";
    activeCardId = ctx.card.id;
    playPerch();
    renderChrome();
    renderDock();
    mountConfirmCard(ctx.card, floatRect, floatSway);
  } else {
    // Dropped outside stage -> Cancel & FLIP snap-back to dock
    hoverIndex = null;
    pendingIndex = null;
    placePhase = "IDLE";
    activeCardId = null;
    playSnapBack();
    renderAll({ flipReturnCardId: ctx.card.id, flipFromRect: floatRect });
  }
}

/* CONFIRM & CANCEL */
function confirmPending() {
  if (placePhase !== "PENDING_CONFIRM" || pendingIndex === null || !activeCardId) return;

  // Measure card FACE inside confirmation frame (not outer frame!) for true FLIP
  const perched = confirmCardSlot.querySelector(".game-card");
  const perchedRect = perched ? perched.getBoundingClientRect() : null;

  const slot = pendingIndex;
  const cid = activeCardId;
  confirmFrame.hidden = true;
  confirmCardSlot.innerHTML = "";
  placePhase = "IDLE";
  pendingIndex = null;
  hoverIndex = null;
  activeCardId = null;

  state = placeCard(state, slot, cid);
  const rev = state.lastReveal;
  recordTurnStat(store, rev.correct);
  markDiscovered(store, [rev.card.id]);
  if (state.mode === "endless") recordEndlessScore(store, state.score);
  if (rev.correct) playStampCorrect();
  else playStampMiss();

  persistDailyIfNeeded();
  renderAll({
    flipCardId: rev.insertedOnTimeline ? rev.card.id : null,
    flipFromRect: rev.insertedOnTimeline ? perchedRect : null,
  });
}

function cancelPending(animate = true) {
  if (placePhase !== "PENDING_CONFIRM") return;
  const perched = confirmCardSlot.querySelector(".game-card");
  const perchedRect = animate && perched ? perched.getBoundingClientRect() : null;
  const returnId = activeCardId;

  confirmFrame.hidden = true;
  confirmCardSlot.innerHTML = "";
  placePhase = "IDLE";
  pendingIndex = null;
  hoverIndex = null;
  activeCardId = null;
  if (animate) playSnapBack();
  renderAll({
    flipReturnCardId: animate ? returnId : null,
    flipFromRect: perchedRect,
  });
}

function handleNextTurn() {
  if (state.status !== "revealing") return;
  state = advanceTurn(state);
  placePhase = "IDLE";
  pendingIndex = null;
  hoverIndex = null;
  activeCardId = null;

  if (state.status === "finished") {
    if (state.mode === "daily") {
      recordDailyCompletion(store, state);
      state._countedInStats = true;
      playFanfare();
    } else if (state.mode === "classic" && state.won) {
      recordClassicCompletion(store, state);
      playFanfare();
    } else if (state.mode === "endless") {
      recordEndlessScore(store, state.score);
      if (state.won) playFanfare();
    }
    persistDailyIfNeeded();
    renderAll();
    openSummaryModal();
    return;
  }

  playPaperSlide();
  preloadUpcoming();
  persistDailyIfNeeded();
  renderAll();
}

function switchDeck(deckId) {
  currentDeck = deckId;
  store.selectedDeck = deckId;
  saveStore(store);
  updateDeckUi();
  dialogModal.hidden = true;
  playPaperSlide();
  initMode(currentMode, false);
  showToast(`Collection: ${getDeckMeta(deckId).label}`);
}

function initMode(mode, forceFresh = false) {
  currentMode = mode;
  placePhase = "IDLE";
  hoverIndex = null;
  pendingIndex = null;
  activeCardId = null;
  summaryModal.hidden = true;
  confirmFrame.hidden = true;
  confirmCardSlot.innerHTML = "";
  wedgeGhost.hidden = true;

  // Clear placed card nodes for fresh board
  sequenceLayer.innerHTML = "";
  placedCardNodes.clear();

  updateDeckUi();
  document.querySelectorAll(".mode-pill").forEach((pill) => {
    pill.classList.toggle("is-active", pill.dataset.mode === mode);
  });

  if (mode === "daily") {
    const today = getLocalDateKey();
    const sk = dailySessionKey(today, currentDeck);
    if (!forceFresh && store.dailySessions[sk]) {
      const restored = restoreDailyState(store.dailySessions[sk], adsById);
      state = restored || createDailyState(allAds, today, currentDeck);
    } else {
      state = createDailyState(allAds, today, currentDeck);
    }
    markDiscovered(store, state.timeline.map((c) => c.id));
    persistDailyIfNeeded();
  } else if (mode === "classic") {
    state = createClassicState(allAds, Math.random, currentDeck);
    markDiscovered(store, state.timeline.map((c) => c.id));
  } else {
    state = createEndlessState(allAds, Math.random, currentDeck);
    markDiscovered(store, state.timeline.map((c) => c.id));
  }

  preloadUpcoming();
  renderAll({ instant: true });
  if (state.status === "finished") {
    openSummaryModal();
  }
}

/* MODALS & LIGHTBOX */
function openSummaryModal() {
  renderSummarySheet(summarySheet, state, store, {
    onShare: async () => {
      const text = formatShareText(state);
      try {
        await navigator.clipboard.writeText(text);
        showToast("Copied result to clipboard!");
      } catch {
        window.prompt("Copy your result:", text);
      }
    },
    onSwitchMode: (m) => initMode(m),
    onRestart: () => initMode(currentMode, true),
    onInspectBoard: () => {
      summaryModal.hidden = true;
    },
  });
  summaryModal.hidden = false;
}

function applyLightboxTransform() {
  lightboxImg.style.transform = `translate(${lbX}px, ${lbY}px) scale(${lbZoom})`;
  lightboxViewport.classList.toggle("is-zoomed", lbZoom > 1);
  document.querySelectorAll(".zoom-btn").forEach((b) => {
    b.classList.toggle("is-active", Math.abs(Number(b.dataset.zoom) - lbZoom) < 0.05);
  });
}

function setLightboxZoom(z) {
  lbZoom = Math.min(4, Math.max(1, z));
  if (lbZoom === 1) { lbX = 0; lbY = 0; }
  applyLightboxTransform();
}

function openLightbox(card, hideDate = false) {
  lbZoom = 1; lbX = 0; lbY = 0;
  lightboxImg.src = card.image;
  lightboxImg.alt = hideDate
    ? "Archival Sparta history clipping — date hidden"
    : `${card.advertiser} — ${card.title} (${card.dateDisplay})`;
  lightboxTitle.textContent = hideDate
    ? "Mystery Clipping — Archival Magnifier"
    : `${card.year} • ${card.advertiser} — ${card.title}`;
  if (hideDate) {
    lightboxFooter.textContent = "Drag to pan when zoomed • Scroll wheel or double-click to inspect fine print";
  } else {
    const srcMeta = `${card.newspaper}${card.page ? ` • Page ${card.page}` : ""} • ${card.dateDisplay}`;
    lightboxFooter.innerHTML = `${esc(srcMeta)}${card.clueNote ? ` &mdash; <span>${esc(card.clueNote)}</span>` : ""} <a class="lb-source-link" href="${esc(card.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source &nearr;</a>`;
  }
  lightboxModal.hidden = false;
  applyLightboxTransform();
}

function closeLightbox() {
  lightboxModal.hidden = true;
  lbPanning = false;
}

function openDialog(kind) {
  if (kind === "rules") {
    dialogTitle.textContent = "Rules & Archival Credits";
    renderRulesDialog(dialogBody);
  } else if (kind === "decks") {
    dialogTitle.textContent = "Explore Sparta History";
    renderDeckDialog(dialogBody, allAds, currentDeck, store, {
      onSelectDeck: (dk) => switchDeck(dk),
    });
  } else if (kind === "stats") {
    dialogTitle.textContent = "Press Room Statistics";
    renderStatsDialog(dialogBody, store, allAds.length);
  } else if (kind === "archive") {
    dialogTitle.textContent = "The Morgue File";
    renderArchiveDialog(dialogBody, allAds, store, archiveFilterDeck, archiveFilterDecade, archiveFilterCat, {
      onFilterChange: (dk, dec, cat) => {
        archiveFilterDeck = dk;
        archiveFilterDecade = dec;
        archiveFilterCat = cat;
        openDialog("archive");
      },
      onInspect: (ad) => {
        dialogModal.hidden = true;
        openLightbox(ad, false);
      },
    });
  }
  dialogModal.hidden = false;
}

function bindEvents() {
  // Confirmation tray buttons (stop pointerdown so tapping never initiates re-drag)
  confirmTray.addEventListener("pointerdown", (e) => e.stopPropagation());
  btnConfirmPlace.addEventListener("click", (e) => {
    e.stopPropagation();
    confirmPending();
  });
  btnConfirmCancel.addEventListener("click", (e) => {
    e.stopPropagation();
    cancelPending(true);
  });

  // Tap on empty sequence stage space in IDLE to perch active card directly at that gap
  sequenceStage.addEventListener("click", (e) => {
    if (!state || state.status !== "playing" || placePhase !== "IDLE") return;
    if (e.target.closest(".game-card") || e.target.closest(".confirm-frame")) return;
    if (!state.activeCard) return;
    const rect = sequenceStage.getBoundingClientRect();
    const idx = hitTestInsertionIndex(restingLayout.cards, e.clientX - rect.left);
    pendingIndex = idx;
    activeCardId = state.activeCard.id;
    placePhase = "PENDING_CONFIRM";
    playPerch();
    renderChrome();
    renderDock();
    mountConfirmCard(state.activeCard);
  });

  // Mode switcher pills
  document.querySelectorAll(".mode-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      const m = pill.dataset.mode;
      if (m !== currentMode) {
        playPaperSlide();
        initMode(m);
      }
    });
  });

  // Header utility buttons
  document.getElementById("btn-deck").addEventListener("click", () => openDialog("decks"));
  document.getElementById("btn-archive").addEventListener("click", () => {
    archiveFilterDeck = currentDeck;
    openDialog("archive");
  });
  document.getElementById("btn-stats").addEventListener("click", () => openDialog("stats"));
  document.getElementById("btn-help").addEventListener("click", () => openDialog("rules"));
  document.getElementById("btn-sound").addEventListener("click", () => {
    store.soundEnabled = !store.soundEnabled;
    saveStore(store);
    updateSoundUi();
    if (store.soundEnabled) playPaperSlide();
  });

  // Summary / Lightbox / Dialog backdrops
  summaryModal.addEventListener("click", (e) => {
    if (e.target === summaryModal) summaryModal.hidden = true;
  });
  document.getElementById("btn-lightbox-close").addEventListener("click", closeLightbox);
  lightboxModal.addEventListener("click", (e) => {
    if (e.target === lightboxModal) closeLightbox();
  });
  document.querySelectorAll(".zoom-btn").forEach((b) => {
    b.addEventListener("click", () => setLightboxZoom(Number(b.dataset.zoom)));
  });
  lightboxViewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    setLightboxZoom(lbZoom + (e.deltaY < 0 ? 0.35 : -0.35));
  }, { passive: false });
  lightboxViewport.addEventListener("dblclick", () => setLightboxZoom(lbZoom > 1.2 ? 1 : 2.1));
  lightboxViewport.addEventListener("pointerdown", (e) => {
    if (lbZoom <= 1) return;
    lbPanning = true;
    lbStartX = e.clientX - lbX;
    lbStartY = e.clientY - lbY;
    lightboxViewport.classList.add("is-panning");
    lightboxViewport.setPointerCapture?.(e.pointerId);
  });
  lightboxViewport.addEventListener("pointermove", (e) => {
    if (!lbPanning) return;
    lbX = e.clientX - lbStartX;
    lbY = e.clientY - lbStartY;
    applyLightboxTransform();
  });
  const endPan = () => { lbPanning = false; lightboxViewport.classList.remove("is-panning"); };
  lightboxViewport.addEventListener("pointerup", endPan);
  lightboxViewport.addEventListener("pointercancel", endPan);

  document.getElementById("btn-dialog-close").addEventListener("click", () => { dialogModal.hidden = true; });
  dialogModal.addEventListener("click", (e) => { if (e.target === dialogModal) dialogModal.hidden = true; });

  // Keyboard support
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!lightboxModal.hidden) return closeLightbox();
      if (!dialogModal.hidden) { dialogModal.hidden = true; return; }
      if (!summaryModal.hidden) { summaryModal.hidden = true; return; }
      if (placePhase === "PENDING_CONFIRM") { cancelPending(true); return; }
    }
    if (!lightboxModal.hidden || !dialogModal.hidden || !summaryModal.hidden) return;
    if (!state) return;

    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.key === "z" || e.key === "Z") {
      const card =
        state.status === "playing"
          ? (getCardById(activeCardId) || state.activeCard)
          : state.status === "revealing"
            ? state.lastReveal?.card
            : state.timeline[state.timeline.length - 1];
      if (card) {
        e.preventDefault();
        openLightbox(card, state.status === "playing");
      }
      return;
    }

    if (state.status === "playing") {
      if (placePhase === "PENDING_CONFIRM") {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          const next = Math.max(0, (pendingIndex ?? 0) - 1);
          if (next !== pendingIndex) {
            pendingIndex = next;
            playBoundaryTick();
            syncPlacedCards();
            renderStatusRibbon(statusRibbon, ribbonInner, state, placePhase, pendingIndex, { onOpenSummary: openSummaryModal });
          }
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          const next = Math.min(state.timeline.length, (pendingIndex ?? 0) + 1);
          if (next !== pendingIndex) {
            pendingIndex = next;
            playBoundaryTick();
            syncPlacedCards();
            renderStatusRibbon(statusRibbon, ribbonInner, state, placePhase, pendingIndex, { onOpenSummary: openSummaryModal });
          }
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          confirmPending();
        }
        return;
      }

      if (placePhase === "IDLE") {
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && state.activeCard) {
          e.preventDefault();
          pendingIndex = e.key === "ArrowLeft" ? 0 : state.timeline.length;
          activeCardId = state.activeCard.id;
          placePhase = "PENDING_CONFIRM";
          playPerch();
          renderChrome();
          renderDock();
          mountConfirmCard(state.activeCard);
        } else if (state.mode === "classic" && /^[1-9]$/.test(e.key)) {
          const idx = Number(e.key) - 1;
          if (idx < state.hand.length) {
            state = selectHandCard(state, state.hand[idx].id);
            playPaperSlide();
            renderDock();
          }
        }
      }
      return;
    }

    if (state.status === "revealing" && (e.key === "Enter" || e.key === " ") && tag !== "A" && tag !== "BUTTON") {
      e.preventDefault();
      handleNextTurn();
    }
  });

  // Responsive relayout without jumping
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => {
      if (state) syncPlacedCards({ instant: true });
    });
    ro.observe(sequenceStage);
  }
  window.addEventListener("resize", () => {
    if (state) syncPlacedCards({ instant: true });
  });
}

async function boot() {
  updateSoundUi();
  bindEvents();

  try {
    const resp = await fetch("data/catalog.json", { cache: "no-cache" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const envelope = await resp.json();
    allAds = decodeCatalog(envelope);
    adsById = new Map(allAds.map((a) => [a.id, a]));
    loadingBox.hidden = true;
    initMode("daily");
  } catch (err) {
    loadingBox.innerHTML = `<p style="color:var(--miss-bright);">Unable to load archival clippings (${err.message}). Please refresh.</p>`;
  }
}

boot();
