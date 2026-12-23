// Main application controller for Sparta Ad Lines.
import {
  getLocalDateKey,
  getEditionNumber,
  createDailyState,
  createClassicState,
  createEndlessState,
  selectHandCard,
  placeCard,
  advanceTurn,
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
  renderStatusStrip,
  renderMysteryStage,
  renderRevealBanner,
  renderSummaryCard,
  renderTimeline,
  renderHandTray,
  renderRulesDialog,
  renderStatsDialog,
  renderArchiveDialog,
} from "./ui.js";

let allAds = [];
let adsById = new Map();
let store = loadStore();
let currentMode = "daily";
let state = null;
let selectedSlot = null;
let activeDialog = null; // 'rules' | 'stats' | 'archive' | null
let archiveFilterDecade = "all";
let archiveFilterCat = "all";

// Lightbox pan/zoom state
let lbZoom = 1;
let lbX = 0;
let lbY = 0;
let lbPanning = false;
let lbStartX = 0;
let lbStartY = 0;

// DOM refs
const loadingBox = document.getElementById("loading-box");
const gameRoot = document.getElementById("game-root");
const mastheadEdition = document.getElementById("masthead-edition");
const statusStrip = document.getElementById("status-strip");
const revealBanner = document.getElementById("reveal-banner");
const summaryCard = document.getElementById("summary-card");
const mysteryStage = document.getElementById("mystery-stage");
const timelineHint = document.getElementById("timeline-hint");
const timelineScroller = document.getElementById("timeline-scroller");
const timelineTrack = document.getElementById("timeline-track");
const confirmBar = document.getElementById("confirm-bar");
const handTray = document.getElementById("hand-tray");
const toastEl = document.getElementById("toast");

const lightboxModal = document.getElementById("lightbox-modal");
const lightboxImg = document.getElementById("lightbox-img");
const lightboxTitle = document.getElementById("lightbox-title");
const lightboxFooter = document.getElementById("lightbox-footer");
const lightboxViewport = document.getElementById("lightbox-viewport");

const dialogModal = document.getElementById("dialog-modal");
const dialogTitle = document.getElementById("dialog-title");
const dialogBody = document.getElementById("dialog-body");

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2400);
}

function updateSoundUi() {
  const btn = document.getElementById("btn-sound");
  const glyph = document.getElementById("sound-glyph");
  setSoundEnabled(store.soundEnabled);
  btn.setAttribute("aria-pressed", String(store.soundEnabled));
  glyph.textContent = store.soundEnabled ? "♪" : "✕";
}

function persistDailyIfNeeded() {
  if (state?.mode === "daily") {
    store.dailySessions[state.dateKey] = serializeDailyState(state);
    saveStore(store);
  }
}

function initMode(mode, forceFresh = false) {
  currentMode = mode;
  selectedSlot = null;

  document.querySelectorAll(".mode-tab").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.mode === mode);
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

  render();
  centerTimeline();
}

function centerTimeline(focusSelector = null) {
  requestAnimationFrame(() => {
    if (focusSelector) {
      const target = timelineTrack.querySelector(focusSelector);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
        return;
      }
    }
    const maxScroll = timelineScroller.scrollWidth - timelineScroller.clientWidth;
    if (maxScroll > 0) {
      timelineScroller.scrollLeft = maxScroll / 2;
    }
  });
}

function handleSelectSlot(idx) {
  if (state.status !== "playing") return;
  selectedSlot = idx;
  playPaperSlide();
  renderTimelineOnly();
  centerTimeline(`.drop-slot[data-slot="${idx}"]`);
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
  render();

  if (rev.insertedOnTimeline) {
    centerTimeline(`.timeline-card[data-card-id="${rev.card.id}"]`);
  }
  revealBanner.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
  } else {
    playPaperSlide();
  }

  persistDailyIfNeeded();
  render();
  if (state.status === "playing") {
    centerTimeline();
  }
}

function handleSelectHand(cardId) {
  if (state.mode !== "classic" || state.status !== "playing") return;
  state = selectHandCard(state, cardId);
  playPaperSlide();
  render();
}

function renderTimelineOnly() {
  renderTimeline(timelineTrack, confirmBar, timelineHint, state, selectedSlot, {
    onSelectSlot: handleSelectSlot,
    onConfirm: () => handleConfirmPlacement(),
    onDropSlot: (idx, droppedId) => handleConfirmPlacement(idx, droppedId),
    onOpenLightbox: openLightbox,
  });
}

function render() {
  const ed = getEditionNumber();
  mastheadEdition.textContent = `Edition #${ed} • ${allAds.length} Archival Ads (1906–1978)`;

  renderStatusStrip(statusStrip, state, store, () => initMode(currentMode, true));

  renderMysteryStage(mysteryStage, state, {
    onOpenLightbox: openLightbox,
    onDragStart: () => {},
    onDragEnd: () => {},
  });

  renderRevealBanner(revealBanner, state, {
    onNext: handleNextTurn,
    onOpenLightbox: openLightbox,
  });

  renderSummaryCard(summaryCard, state, store, {
    onShare: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast("Copied result to clipboard!");
      } catch {
        // Fallback prompt
        window.prompt("Copy your result:", text);
      }
    },
    onSwitchMode: (m) => initMode(m),
    onRestart: () => initMode(currentMode, true),
  });

  renderTimelineOnly();

  renderHandTray(handTray, state, {
    onSelectHand: handleSelectHand,
  });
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
  activeDialog = kind;
  if (kind === "rules") {
    dialogTitle.textContent = "How to Play Sparta Ad Lines";
    renderRulesDialog(dialogBody);
  } else if (kind === "stats") {
    dialogTitle.textContent = "Press Room Statistics";
    renderStatsDialog(dialogBody, store, allAds.length);
  } else if (kind === "archive") {
    dialogTitle.textContent = "The Morgue File — Discovered Ads";
    renderArchiveDialog(dialogBody, allAds, store, archiveFilterDecade, archiveFilterCat, {
      onFilterChange: (dec, cat) => {
        archiveFilterDecade = dec;
        archiveFilterCat = cat;
        openDialog("archive");
      },
      onInspect: (ad) => {
        closeDialog();
        openLightbox(ad, false);
      },
    });
  }
  dialogModal.hidden = false;
}

function closeDialog() {
  dialogModal.hidden = true;
  activeDialog = null;
}

/* EVENT BINDINGS */
function bindEvents() {
  document.querySelectorAll(".mode-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const m = tab.dataset.mode;
      if (m !== currentMode) {
        playPaperSlide();
        initMode(m);
      }
    });
  });

  document.getElementById("btn-help").addEventListener("click", () => openDialog("rules"));
  document.getElementById("btn-stats").addEventListener("click", () => openDialog("stats"));
  document.getElementById("btn-archive").addEventListener("click", () => openDialog("archive"));
  document.getElementById("btn-sound").addEventListener("click", () => {
    store.soundEnabled = !store.soundEnabled;
    saveStore(store);
    updateSoundUi();
    if (store.soundEnabled) playPaperSlide();
  });

  document.getElementById("btn-scroll-left").addEventListener("click", () => {
    timelineScroller.scrollBy({ left: -280, behavior: "smooth" });
  });
  document.getElementById("btn-scroll-right").addEventListener("click", () => {
    timelineScroller.scrollBy({ left: 280, behavior: "smooth" });
  });

  // Lightbox controls
  document.getElementById("btn-lightbox-close").addEventListener("click", closeLightbox);
  lightboxModal.addEventListener("click", (e) => {
    if (e.target === lightboxModal) closeLightbox();
  });
  document.querySelectorAll(".zoom-btn").forEach((b) => {
    b.addEventListener("click", () => setLightboxZoom(Number(b.dataset.zoom)));
  });
  lightboxViewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.35 : -0.35;
    setLightboxZoom(lbZoom + delta);
  }, { passive: false });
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

  // Dialog controls
  document.getElementById("btn-dialog-close").addEventListener("click", closeDialog);
  dialogModal.addEventListener("click", (e) => {
    if (e.target === dialogModal) closeDialog();
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!lightboxModal.hidden) {
        closeLightbox();
        return;
      }
      if (!dialogModal.hidden) {
        closeDialog();
        return;
      }
    }
    if (!lightboxModal.hidden || !dialogModal.hidden) return;
    if (!state) return;

    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.key === "z" || e.key === "Z") {
      const targetCard = state.activeCard || state.lastReveal?.card;
      if (targetCard) {
        e.preventDefault();
        openLightbox(targetCard, state.status === "playing");
      }
      return;
    }

    if (state.status === "playing") {
      const maxSlot = state.timeline.length;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        const next = selectedSlot === null ? 0 : Math.max(0, selectedSlot - 1);
        handleSelectSlot(next);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const next = selectedSlot === null ? maxSlot : Math.min(maxSlot, selectedSlot + 1);
        handleSelectSlot(next);
      } else if (e.key === "Enter" && selectedSlot !== null && tag !== "BUTTON" && tag !== "A") {
        e.preventDefault();
        handleConfirmPlacement();
      } else if (state.mode === "classic" && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < state.hand.length) {
          handleSelectHand(state.hand[idx].id);
        }
      }
    } else if (state.status === "revealing" && e.key === "Enter" && tag !== "A") {
      e.preventDefault();
      handleNextTurn();
    }
  });
}

async function boot() {
  updateSoundUi();
  bindEvents();

  try {
    const resp = await fetch("data/ads.json", { cache: "no-cache" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    allAds = await resp.json();
    adsById = new Map(allAds.map((a) => [a.id, a]));
    loadingBox.hidden = true;
    gameRoot.hidden = false;
    initMode("daily");
  } catch (err) {
    loadingBox.innerHTML = `<p style="color:var(--vermilion);">Unable to load archival clippings (${err.message}). Please refresh the page.</p>`;
  }
}

boot();
