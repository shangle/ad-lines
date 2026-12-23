// Main application controller for Sparta Ad Lines v2 (0-CLS locked game board).
import { decodeCatalog } from "./catalog.js";
import {
  getLocalDateKey,
  createDailyState,
  createClassicState,
  createEndlessState,
  selectHandCard,
  placeCard,
  advanceTurn,
  formatShareText,
} from "./game.js";
import {
  loadStore,
  saveStore,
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
  playPaperSlide,
  playStampCorrect,
  playStampMiss,
  playFanfare,
} from "./audio.js";
import {
  renderHudStatus,
  renderStagePanel,
  renderFulcrum,
  renderTimelineTrack,
  renderHandDock,
  renderSummarySheet,
  renderRulesDialog,
  renderStatsDialog,
  renderArchiveDialog,
  setDropSlotVisual,
} from "./ui.js";

const canDragPointer =
  typeof window !== "undefined" &&
  window.matchMedia("(hover: hover) and (pointer: fine)").matches;

let allAds = [];
let adsById = new Map();
let store = loadStore();
let currentMode = "daily";
let state = null;
let selectedSlot = null;
let lastRenderedImgSrc = null;
let archiveFilterDecade = "all";
let archiveFilterCat = "all";
const preloaded = new Set();

// Lightbox pan/zoom state
let lbZoom = 1;
let lbX = 0;
let lbY = 0;
let lbPanning = false;
let lbStartX = 0;
let lbStartY = 0;

// DOM refs
const gameShell = document.getElementById("game-shell");
const hudStatus = document.getElementById("hud-status");
const loadingBox = document.getElementById("loading-box");
const stageDeck = document.getElementById("stage-deck");
const clippingWell = document.getElementById("clipping-well");
const stageImg = document.getElementById("stage-img");
const stageStamp = document.getElementById("stage-stamp");
const mobileTurnPill = document.getElementById("mobile-turn-pill");
const stagePanel = document.getElementById("stage-panel");
const actionFulcrum = document.getElementById("action-fulcrum");
const fulcrumLeft = document.getElementById("fulcrum-left");
const btnFulcrumCta = document.getElementById("btn-fulcrum-cta");
const timelineHint = document.getElementById("timeline-hint");
const timelineScroller = document.getElementById("timeline-scroller");
const timelineTrack = document.getElementById("timeline-track");
const btnScrollLeft = document.getElementById("btn-scroll-left");
const btnScrollRight = document.getElementById("btn-scroll-right");
const handDock = document.getElementById("hand-dock");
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
  const list = [];
  if (state.activeCard) list.push(state.activeCard);
  if (state.mode === "classic") {
    list.push(...state.hand);
    if (state.deck.length) list.push(state.deck[0]);
  } else {
    list.push(...state.queue.slice(0, 3));
  }
  preloadImages(list);
}

// Pure horizontal scroll helper — NEVER calls scrollIntoView (zero outer page jump!)
function centerTimelineOn(targetEl, behavior = "smooth") {
  requestAnimationFrame(() => {
    if (!timelineScroller) return;
    if (!targetEl) {
      const maxScroll = Math.max(0, timelineScroller.scrollWidth - timelineScroller.clientWidth);
      timelineScroller.scrollTo({ left: maxScroll / 2, behavior });
      updateScrollNav();
      return;
    }
    const sRect = timelineScroller.getBoundingClientRect();
    const tRect = targetEl.getBoundingClientRect();
    const delta = tRect.left - sRect.left - (sRect.width - tRect.width) / 2;
    const target = Math.max(
      0,
      Math.min(timelineScroller.scrollWidth - timelineScroller.clientWidth, timelineScroller.scrollLeft + delta)
    );
    timelineScroller.scrollTo({ left: target, behavior });
    setTimeout(updateScrollNav, 250);
  });
}

function updateScrollNav() {
  const max = timelineScroller.scrollWidth - timelineScroller.clientWidth;
  btnScrollLeft.disabled = timelineScroller.scrollLeft <= 2;
  btnScrollRight.disabled = max <= 2 || timelineScroller.scrollLeft >= max - 2;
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
    store.dailySessions[state.dateKey] = serializeDailyState(state);
    saveStore(store);
  }
}

function triggerDeckAnim(cls) {
  stageDeck.classList.remove("anim-shake", "anim-pulse");
  void stageDeck.offsetWidth;
  stageDeck.classList.add(cls);
}

function syncStageMedia(animateStamp = false) {
  const displayCard =
    state.status === "playing"
      ? state.activeCard
      : state.status === "revealing"
        ? state.lastReveal?.card
        : state.timeline[state.timeline.length - 1];

  if (!displayCard) return;

  // Update src ONLY when card actually changes so reveal keeps the exact same image mounted!
  if (lastRenderedImgSrc !== displayCard.image) {
    lastRenderedImgSrc = displayCard.image;
    stageImg.classList.add("is-loading");
    stageImg.src = displayCard.image;
    if (stageImg.complete && stageImg.naturalWidth > 0) {
      stageImg.classList.remove("is-loading");
    }
  }

  // Zero-spoiler alt text when playing
  stageImg.alt =
    state.status === "playing"
      ? "Vintage newspaper advertisement clipping — date hidden"
      : `${displayCard.advertiser} — ${displayCard.title} (${displayCard.dateDisplay})`;

  stageImg.draggable = Boolean(canDragPointer && state.status === "playing");

  if (state.status === "playing") {
    mobileTurnPill.textContent =
      state.mode === "daily"
        ? `${state.turnsTaken + 1} / ${state.totalTurns}`
        : state.mode === "classic"
          ? `Hand ${state.hand.length}`
          : `#${state.turnsTaken + 1}`;
  }

  // Rubber stamp on reveal
  stageDeck.classList.remove("is-hit", "is-miss");
  if (state.status === "revealing" && state.lastReveal) {
    const rev = state.lastReveal;
    stageDeck.classList.add(rev.correct ? "is-hit" : "is-miss");
    stageStamp.hidden = false;
    stageStamp.className = `stage-stamp ${rev.correct ? "hit" : "miss"}`;
    stageStamp.textContent = rev.correct ? `✓ ${rev.card.year}` : `✕ ${rev.card.year}`;
    if (animateStamp) {
      stageStamp.classList.remove("anim-slam");
      void stageStamp.offsetWidth;
      stageStamp.classList.add("anim-slam");
      triggerDeckAnim(rev.correct ? "anim-pulse" : "anim-shake");
    }
  } else {
    stageStamp.hidden = true;
    stageStamp.className = "stage-stamp";
  }
}

function initMode(mode, forceFresh = false) {
  currentMode = mode;
  selectedSlot = null;
  summaryModal.hidden = true;
  gameShell.dataset.mode = mode;

  document.querySelectorAll(".mode-pill").forEach((pill) => {
    pill.classList.toggle("is-active", pill.dataset.mode === mode);
  });

  if (mode === "daily") {
    const today = getLocalDateKey();
    if (!forceFresh && store.dailySessions[today]) {
      const restored = restoreDailyState(store.dailySessions[today], adsById);
      state = restored || createDailyState(allAds, today);
    } else {
      state = createDailyState(allAds, today);
    }
    markDiscovered(store, state.timeline.map((c) => c.id));
    persistDailyIfNeeded();
  } else if (mode === "classic") {
    state = createClassicState(allAds);
    markDiscovered(store, state.timeline.map((c) => c.id));
  } else {
    state = createEndlessState(allAds);
    markDiscovered(store, state.timeline.map((c) => c.id));
  }

  preloadUpcoming();
  renderAll(false);
  centerTimelineOn(null, "auto");

  if (state.status === "finished") {
    openSummaryModal();
  }
}

// NON-DESTRUCTIVE slot selection — NEVER re-renders timelineTrack.innerHTML!
function handleSelectSlot(idx) {
  if (state.status !== "playing") return;

  // Clicking the already-selected slot a second time locks it in!
  if (selectedSlot === idx) {
    handleConfirmPlacement(idx);
    return;
  }

  const prev = selectedSlot;
  selectedSlot = idx;
  playPaperSlide();

  if (prev !== null) {
    const prevBtn = timelineTrack.querySelector(`.drop-slot[data-slot="${prev}"]`);
    if (prevBtn) setDropSlotVisual(prevBtn, false, state.activeCard, prevBtn.dataset.label || "");
  }
  const nextBtn = timelineTrack.querySelector(`.drop-slot[data-slot="${idx}"]`);
  if (nextBtn) {
    setDropSlotVisual(nextBtn, true, state.activeCard, nextBtn.dataset.label || "");
    centerTimelineOn(nextBtn, "smooth");
  }

  renderFulcrum(actionFulcrum, fulcrumLeft, btnFulcrumCta, state, selectedSlot);
}

function handleConfirmPlacement(slotOverride = null, cardIdOverride = null) {
  if (state.status !== "playing") return;
  const slot = slotOverride !== null ? slotOverride : selectedSlot;
  if (slot === null || slot < 0 || slot > state.timeline.length) {
    showToast("Select a slot on the timeline first");
    return;
  }

  state = placeCard(state, slot, cardIdOverride);
  selectedSlot = null;

  const rev = state.lastReveal;
  recordTurnStat(store, rev.correct);
  markDiscovered(store, [rev.card.id]);
  if (state.mode === "endless") {
    recordEndlessScore(store, state.score);
  }
  if (rev.correct) {
    playStampCorrect();
  } else {
    playStampMiss();
  }

  persistDailyIfNeeded();
  renderAll(true);

  if (rev.insertedOnTimeline) {
    const insertedEl = timelineTrack.querySelector(`.timeline-card[data-card-id="${rev.card.id}"]`);
    centerTimelineOn(insertedEl, "smooth");
  } else {
    const pin = timelineTrack.querySelector("[data-miss-pin]");
    if (pin) centerTimelineOn(pin, "smooth");
  }
}

function handleNextTurn() {
  if (state.status !== "revealing") return;
  state = advanceTurn(state);
  selectedSlot = null;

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
    renderAll(false);
    openSummaryModal();
    return;
  }

  playPaperSlide();
  preloadUpcoming();
  persistDailyIfNeeded();
  renderAll(false);
}

function handleSelectHand(cardId) {
  if (state.mode !== "classic" || state.status !== "playing") return;
  state = selectHandCard(state, cardId);
  playPaperSlide();
  syncStageMedia(false);
  renderStagePanel(stagePanel, state, { onOpenLightbox: openLightbox, canDrag: canDragPointer });
  renderHandDock(handDock, state, canDragPointer, {
    onSelectHand: handleSelectHand,
    onHandDragStart: (id) => {
      if (state.activeCard?.id !== id) {
        state = selectHandCard(state, id);
        syncStageMedia(false);
      }
    },
  });
  // Update ghost thumbnail inside selected slot if one is open
  if (selectedSlot !== null) {
    const selBtn = timelineTrack.querySelector(`.drop-slot[data-slot="${selectedSlot}"]`);
    if (selBtn) setDropSlotVisual(selBtn, true, state.activeCard, selBtn.dataset.label || "");
  }
}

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

function renderAll(animateReveal = false) {
  gameShell.dataset.mode = state.mode;
  gameShell.dataset.status = state.status;

  renderHudStatus(hudStatus, state, store, () => initMode(currentMode, true));
  syncStageMedia(animateReveal);
  renderStagePanel(stagePanel, state, { onOpenLightbox: openLightbox, canDrag: canDragPointer });
  renderFulcrum(actionFulcrum, fulcrumLeft, btnFulcrumCta, state, selectedSlot);
  renderTimelineTrack(timelineTrack, timelineHint, state, selectedSlot, {
    onSelectSlot: handleSelectSlot,
    onDropSlot: (idx, droppedId) => handleConfirmPlacement(idx, droppedId),
    onOpenLightbox: openLightbox,
  });
  renderHandDock(handDock, state, canDragPointer, {
    onSelectHand: handleSelectHand,
    onHandDragStart: (id) => {
      if (state.activeCard?.id !== id) {
        state = selectHandCard(state, id);
        syncStageMedia(false);
      }
    },
  });
  requestAnimationFrame(updateScrollNav);
}

/* LIGHTBOX PAN & ZOOM */
function applyLightboxTransform() {
  lightboxImg.style.transform = `translate(${lbX}px, ${lbY}px) scale(${lbZoom})`;
  lightboxViewport.classList.toggle("is-zoomed", lbZoom > 1);
  document.querySelectorAll(".zoom-btn").forEach((b) => {
    b.classList.toggle("is-active", Math.abs(Number(b.dataset.zoom) - lbZoom) < 0.05);
  });
}

function setLightboxZoom(z) {
  lbZoom = Math.min(4, Math.max(1, z));
  if (lbZoom === 1) {
    lbX = 0;
    lbY = 0;
  }
  applyLightboxTransform();
}

function openLightbox(card, hideDate = false) {
  lbZoom = 1;
  lbX = 0;
  lbY = 0;
  lightboxImg.src = card.image;
  // Strictly zero metadata leak when hideDate is true
  lightboxImg.alt = hideDate
    ? "Vintage newspaper advertisement — date hidden"
    : `${card.advertiser} — ${card.title} (${card.dateDisplay})`;
  lightboxTitle.textContent = hideDate
    ? "Mystery Clipping — Archival Magnifier"
    : `${card.year} • ${card.advertiser} — ${card.title}`;
  lightboxFooter.textContent = hideDate
    ? "Drag to pan when zoomed • Scroll wheel or double-click to inspect fine print"
    : `${card.newspaper}${card.page ? ` • Page ${card.page}` : ""} • ${card.dateDisplay}`;
  lightboxModal.hidden = false;
  applyLightboxTransform();
}

function closeLightbox() {
  lightboxModal.hidden = true;
  lbPanning = false;
}

/* DIALOGS */
function openDialog(kind) {
  if (kind === "rules") {
    dialogTitle.textContent = "Rules & Archival Credits";
    renderRulesDialog(dialogBody);
  } else if (kind === "stats") {
    dialogTitle.textContent = "Press Room Statistics";
    renderStatsDialog(dialogBody, store, allAds.length);
  } else if (kind === "archive") {
    dialogTitle.textContent = "The Morgue File";
    renderArchiveDialog(dialogBody, allAds, store, archiveFilterDecade, archiveFilterCat, {
      onFilterChange: (dec, cat) => {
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
  stageImg.addEventListener("load", () => stageImg.classList.remove("is-loading"));
  stageImg.addEventListener("error", () => stageImg.classList.remove("is-loading"));

  if (canDragPointer) {
    stageImg.addEventListener("dragstart", (e) => {
      if (state?.status !== "playing" || !state.activeCard) {
        e.preventDefault();
        return;
      }
      stageImg.classList.add("is-dragging");
      e.dataTransfer?.setData("text/plain", state.activeCard.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    stageImg.addEventListener("dragend", () => {
      stageImg.classList.remove("is-dragging");
    });
  }

  // Click clipping well or zoom button to magnify
  clippingWell.addEventListener("click", (e) => {
    if (!state) return;
    const card =
      state.status === "playing"
        ? state.activeCard
        : state.status === "revealing"
          ? state.lastReveal?.card
          : state.timeline[state.timeline.length - 1];
    if (card && (e.target === clippingWell || e.target === stageImg || e.target.closest("#btn-stage-zoom"))) {
      openLightbox(card, state.status === "playing");
    }
  });

  // Fulcrum single stationary CTA button
  btnFulcrumCta.addEventListener("click", () => {
    if (!state) return;
    if (state.status === "playing") {
      handleConfirmPlacement();
    } else if (state.status === "revealing") {
      handleNextTurn();
    } else if (state.status === "finished") {
      openSummaryModal();
    }
  });

  document.addEventListener("adlines:open-summary", () => openSummaryModal());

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

  // Utility icons
  document.getElementById("btn-archive").addEventListener("click", () => openDialog("archive"));
  document.getElementById("btn-stats").addEventListener("click", () => openDialog("stats"));
  document.getElementById("btn-help").addEventListener("click", () => openDialog("rules"));
  document.getElementById("btn-sound").addEventListener("click", () => {
    store.soundEnabled = !store.soundEnabled;
    saveStore(store);
    updateSoundUi();
    if (store.soundEnabled) playPaperSlide();
  });

  // Timeline scroll arrows & wheel-to-horizontal
  btnScrollLeft.addEventListener("click", () => {
    timelineScroller.scrollBy({ left: -280, behavior: "smooth" });
  });
  btnScrollRight.addEventListener("click", () => {
    timelineScroller.scrollBy({ left: 280, behavior: "smooth" });
  });
  timelineScroller.addEventListener("scroll", updateScrollNav, { passive: true });
  timelineScroller.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const max = timelineScroller.scrollWidth - timelineScroller.clientWidth;
        if (max > 1) {
          e.preventDefault();
          timelineScroller.scrollLeft += e.deltaY;
        }
      }
    },
    { passive: false }
  );

  // Summary backdrop click to inspect board
  summaryModal.addEventListener("click", (e) => {
    if (e.target === summaryModal) summaryModal.hidden = true;
  });

  // Lightbox events
  document.getElementById("btn-lightbox-close").addEventListener("click", closeLightbox);
  lightboxModal.addEventListener("click", (e) => {
    if (e.target === lightboxModal) closeLightbox();
  });
  document.querySelectorAll(".zoom-btn").forEach((b) => {
    b.addEventListener("click", () => setLightboxZoom(Number(b.dataset.zoom)));
  });
  lightboxViewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      setLightboxZoom(lbZoom + (e.deltaY < 0 ? 0.35 : -0.35));
    },
    { passive: false }
  );
  lightboxViewport.addEventListener("dblclick", () => {
    setLightboxZoom(lbZoom > 1.2 ? 1 : 2.1);
  });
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
  const endPan = () => {
    lbPanning = false;
    lightboxViewport.classList.remove("is-panning");
  };
  lightboxViewport.addEventListener("pointerup", endPan);
  lightboxViewport.addEventListener("pointercancel", endPan);

  // Dialog close
  document.getElementById("btn-dialog-close").addEventListener("click", () => {
    dialogModal.hidden = true;
  });
  dialogModal.addEventListener("click", (e) => {
    if (e.target === dialogModal) dialogModal.hidden = true;
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!lightboxModal.hidden) return closeLightbox();
      if (!dialogModal.hidden) {
        dialogModal.hidden = true;
        return;
      }
      if (!summaryModal.hidden) {
        summaryModal.hidden = true;
        return;
      }
    }
    if (!lightboxModal.hidden || !dialogModal.hidden || !summaryModal.hidden) return;
    if (!state) return;

    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.key === "z" || e.key === "Z") {
      const card =
        state.status === "playing"
          ? state.activeCard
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
      const maxSlot = state.timeline.length;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleSelectSlot(selectedSlot === null ? 0 : Math.max(0, selectedSlot - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleSelectSlot(selectedSlot === null ? maxSlot : Math.min(maxSlot, selectedSlot + 1));
      } else if (e.key === "Enter" && selectedSlot !== null && tag !== "BUTTON" && tag !== "A") {
        e.preventDefault();
        handleConfirmPlacement();
      } else if (state.mode === "classic" && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < state.hand.length) handleSelectHand(state.hand[idx].id);
      }
    } else if (state.status === "revealing" && e.key === "Enter" && tag !== "A") {
      e.preventDefault();
      handleNextTurn();
    }
  });

  window.addEventListener("resize", () => requestAnimationFrame(updateScrollNav));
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
    stageDeck.hidden = false;
    initMode("daily");
  } catch (err) {
    loadingBox.innerHTML = `<p style="color:var(--miss-bright);">Unable to load archival clippings (${err.message}). Please refresh.</p>`;
  }
}

boot();
