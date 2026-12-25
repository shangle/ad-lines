// Rendering helpers for Sparta Lines (unified .game-card, zero-spoiler unrevealed DOM, multi-collection explorer).
import { DECKS, getDeckMeta, getSlotWindowLabel } from "./game.js";

const DECK_ICONS = {
  all: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
  ads: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10"/><path d="M7 12h6"/><path d="M7 16h4"/></svg>`,
  sports: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`,
  milestones: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`,
  town: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v4"/><path d="M9 9h.01"/><path d="M15 9h.01"/></svg>`,
};

export function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const ZOOM_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/><path d="M11 8v6"/><path d="M8 11h6"/></svg>`;

function formatOffLabel(rev) {
  if (rev.correct) return "";
  if (rev.offDirection === "same" || rev.offByYears === 0) return "Same year • wrong month";
  if (rev.offByYears == null) return "";
  const unit = rev.offByYears === 1 ? "yr" : "yrs";
  return `${rev.offByYears} ${unit} ${rev.offDirection}`;
}

/**
 * Unified .game-card HTML builder.
 * When `revealed` is false, strictly emits zero year/title/advertiser metadata!
 */
export function buildGameCardEl(card, {
  revealed = false,
  badge = "",
  extraClass = "",
  showZoomFab = false,
  onZoom = null,
} = {}) {
  const el = document.createElement("div");
  el.className = `game-card${extraClass ? ` ${extraClass}` : ""}`;
  el.dataset.cardId = card.id;

  const yearHtml = revealed
    ? `${card.year}${badge ? `<span class="card-badge">${esc(badge)}</span>` : ""}`
    : `?`;

  const titleText = revealed ? card.title : "Mystery Clipping";
  const subText = revealed ? `${card.advertiser} • ${card.dateDisplay}` : "Drag onto timeline";
  const altText = revealed
    ? `${card.advertiser} — ${card.title} (${card.dateDisplay})`
    : "Archival Sparta history clipping — date hidden";

  el.innerHTML = `
    <div class="card-year-banner${revealed ? "" : " is-mystery"}">${yearHtml}</div>
    <div class="card-img-well">
      <img src="${esc(card.image)}" alt="${esc(altText)}" draggable="false" decoding="async">
    </div>
    <div class="card-caption">
      <div class="card-title">${esc(titleText)}</div>
      <div class="card-sub">${esc(subText)}</div>
    </div>
    ${showZoomFab ? `<button class="card-zoom-fab" type="button" aria-label="Magnify clipping" title="Magnify">${ZOOM_SVG}</button>` : ""}
  `;

  if (showZoomFab && onZoom) {
    const zbtn = el.querySelector(".card-zoom-fab");
    zbtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    zbtn.addEventListener("click", (e) => {
      e.stopPropagation();
      onZoom(card, !revealed);
    });
  }

  return el;
}

export function renderHudStatus(el, state, store, onRestart) {
  if (state.mode === "daily") {
    const pips = [];
    for (let i = 0; i < state.totalTurns; i++) {
      let cls = "p-pip";
      if (i < state.results.length) {
        cls += state.results[i] === "hit" ? " hit" : " miss";
      } else if (i === state.results.length && state.status === "playing") {
        cls += " current";
      }
      pips.push(`<span class="${cls}" aria-hidden="true"></span>`);
    }
    el.innerHTML = `
      <span class="hud-chip hud-hide-mobile">Ed. <strong>#${state.editionNumber}</strong></span>
      <span class="hud-pips" aria-label="Round progress">${pips.join("")}</span>
      <span class="hud-chip"><strong>${state.score}/${state.totalTurns}</strong></span>
      <span class="hud-chip hud-hide-mobile">Streak <strong>${store.stats.dailyStreak}</strong></span>
    `;
  } else if (state.mode === "classic") {
    el.innerHTML = `
      <span class="hud-chip">Hand <strong>${state.hand.length}</strong></span>
      <span class="hud-chip hud-hide-mobile">Deck <strong>${state.deck.length}</strong></span>
      <span class="hud-chip hud-hide-mobile">Turns <strong>${state.turnsTaken}</strong></span>
      <button class="hud-mini-btn" id="btn-mode-restart" type="button" title="Deal a fresh hand">Deal</button>
    `;
  } else {
    const passes = [];
    for (let i = 0; i < state.maxLives; i++) {
      const live = i < state.lives;
      passes.push(`<span class="pass-pip ${live ? "live" : "lost"}" aria-hidden="true">${live ? "●" : "○"}</span>`);
    }
    el.innerHTML = `
      <span class="hud-chip">Placed <strong>${state.score}</strong></span>
      <span class="hud-chip hud-hide-mobile">Best <strong>${store.stats.endlessBest}</strong></span>
      <span class="hud-pips" aria-label="${state.lives} Press Passes left">${passes.join("")}</span>
      <button class="hud-mini-btn" id="btn-mode-restart" type="button" title="Restart run">Reset</button>
    `;
  }
  el.querySelector("#btn-mode-restart")?.addEventListener("click", onRestart);
}

export function renderStatusRibbon(barEl, innerEl, state, placePhase, activeIndex, { onOpenSummary }) {
  barEl.classList.remove("is-hit", "is-miss");

  if (state.status === "playing") {
    if (placePhase === "DRAGGING" && activeIndex !== null) {
      const win = getSlotWindowLabel(state.timeline, activeIndex);
      innerEl.innerHTML = `<span>Gap: <strong>${esc(win)}</strong></span><span class="ribbon-hide-mobile">• Release to perch • Drag off stage to cancel</span>`;
      return;
    }
    if (placePhase === "PENDING_CONFIRM" && activeIndex !== null) {
      const win = getSlotWindowLabel(state.timeline, activeIndex);
      innerEl.innerHTML = `<span>Placing: <strong>${esc(win)}</strong></span><span class="ribbon-hide-mobile">• ← → nudge • Enter place • Esc cancel • Drag card to move</span>`;
      return;
    }
    const hint = state.mode === "classic"
      ? `Drag any hand card onto the timeline`
      : `Drag clipping onto the timeline • Tap to magnify`;
    innerEl.innerHTML = `<span>${esc(hint)}</span><span class="ribbon-hide-mobile">• ← → keys • Z zoom</span>`;
    return;
  }

  if (state.status === "revealing" && state.lastReveal) {
    const rev = state.lastReveal;
    barEl.classList.add(rev.correct ? "is-hit" : "is-miss");
    const badge = rev.correct
      ? `<span class="ribbon-badge hit">✓ Spot On • ${rev.card.year}</span>`
      : `<span class="ribbon-badge miss">✕ Missed • ${rev.card.year}</span>`;
    const offLbl = formatOffLabel(rev);
    const offPill = offLbl ? `<span class="ribbon-off">${esc(offLbl)}</span>` : "";

    let extra = "";
    if (state.mode === "classic" && !rev.correct) {
      extra = rev.drawnReplacement ? "Discarded • +1 penalty card" : "Discarded • deck empty";
    } else if (state.mode === "endless" && !rev.correct) {
      extra = `${state.lives} Pass${state.lives === 1 ? "" : "es"} left`;
    } else if (rev.correct) {
      extra = `In ${rev.chosenWindow}`;
    } else {
      extra = `Belongs in ${rev.trueWindow}`;
    }
    innerEl.innerHTML = `${badge}${offPill}<span class="ribbon-hide-mobile">${esc(extra)}</span>`;
    return;
  }

  if (state.status === "finished") {
    const label =
      state.mode === "daily"
        ? `Edition #${state.editionNumber} Complete • ${state.score}/${state.totalTurns}`
        : state.mode === "classic"
          ? `Hand Cleared in ${state.turnsTaken} Turns`
          : `Run Ended • ${state.score} Clippings Placed`;
    innerEl.innerHTML = `<strong>${esc(label)}</strong><button class="ribbon-btn" id="btn-ribbon-summary" type="button">View Summary</button>`;
    innerEl.querySelector("#btn-ribbon-summary")?.addEventListener("click", onOpenSummary);
  }
}

export function renderRevealDock(dockInner, state, { onNext, onOpenLightbox }) {
  const rev = state.lastReveal;
  const c = rev.card;
  const isLast =
    (state.mode === "daily" && state.queue.length === 0) ||
    (state.mode === "classic" && state.hand.length === 0) ||
    (state.mode === "endless" && ((state.lives ?? 0) <= 0 || state.queue.length === 0));

  const btnLabel = isLast ? "View Results →" : "Next Clipping →";
  const deckMeta = getDeckMeta(c.deck || "ads");

  dockInner.innerHTML = `
    <div class="reveal-dock">
      <div class="reveal-thumb-wrap ${rev.correct ? "is-hit" : "is-miss"}" id="rev-thumb-zoom" role="button" tabindex="0" aria-label="Magnify revealed clipping">
        <img src="${esc(c.image)}" alt="${esc(c.advertiser)} — ${esc(c.title)}">
        <span class="reveal-stamp ${rev.correct ? "hit" : "miss"}">${rev.correct ? "✓" : "✕"} ${c.year}</span>
      </div>
      <div class="reveal-copy">
        <div class="rev-meta-row">
          <span class="rev-year">${esc(c.dateDisplay)}</span>
          <span class="rev-deck-pill">${esc(deckMeta.shortLabel)}</span>
          <span class="rev-cat">${esc(c.category)}</span>
        </div>
        <h3 class="rev-title">${esc(c.advertiser)} — ${esc(c.title)}</h3>
        <div class="rev-source">${esc(c.newspaper)}${c.page ? ` • Page ${c.page}` : ""}</div>
        <div class="rev-clue-scroll"><strong>Curator&rsquo;s Note:</strong> ${esc(c.clueNote)}</div>
        <a class="rev-scan-link" href="${esc(c.sourceUrl)}" target="_blank" rel="noopener noreferrer">Original Archival Source &nearr;</a>
      </div>
      <div class="reveal-cta-col">
        <button class="btn-next-turn${rev.correct ? "" : " is-miss"}" id="btn-next-turn" type="button">${esc(btnLabel)}</button>
      </div>
    </div>
  `;

  dockInner.querySelector("#rev-thumb-zoom")?.addEventListener("click", () => onOpenLightbox(c, false));
  dockInner.querySelector("#btn-next-turn")?.addEventListener("click", onNext);
}

export function renderSummarySheet(sheetEl, state, store, { onShare, onSwitchMode, onRestart, onInspectBoard }) {
  const squares = state.results.map((r) => (r === "hit" ? "🟩" : "🟥")).join("");
  let kicker = "Edition Complete";
  let title = "Off the Press!";
  let statsHtml = "";
  let extraButtons = "";

  if (state.mode === "daily") {
    kicker = `Daily Edition #${state.editionNumber} • ${state.dateKey}`;
    title =
      state.score === 5
        ? "Master Archivist — Flawless!"
        : state.score >= 4
          ? "Sharp Editor's Eye!"
          : state.score >= 3
            ? "Solid Press Run"
            : "A Tough Trip Through the Morgue";
    statsHtml = `
      <div class="summary-stat"><span class="summary-stat-val">${state.score}/${state.totalTurns}</span><span class="summary-stat-lbl">Score</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${store.stats.dailyStreak}</span><span class="summary-stat-lbl">Streak</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${store.stats.dailyMaxStreak}</span><span class="summary-stat-lbl">Best</span></div>
    `;
    extraButtons = `
      <button class="sum-btn-sec" id="btn-sum-classic" type="button">Classic</button>
      <button class="sum-btn-sec" id="btn-sum-endless" type="button">Endless</button>
    `;
  } else if (state.mode === "classic") {
    kicker = "Timeline Classic";
    title = "Hand Cleared — You Win!";
    const pct = state.turnsTaken ? Math.round((state.score / state.turnsTaken) * 100) : 0;
    statsHtml = `
      <div class="summary-stat"><span class="summary-stat-val">${state.turnsTaken}</span><span class="summary-stat-lbl">Turns</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${pct}%</span><span class="summary-stat-lbl">Accuracy</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${store.stats.classicWins}</span><span class="summary-stat-lbl">Wins</span></div>
    `;
    extraButtons = `<button class="sum-btn-sec" id="btn-sum-restart" type="button">New Deal</button>`;
  } else {
    kicker = "Endless Streak";
    title = state.won ? "Archive Cleared!" : "Out of Press Passes";
    statsHtml = `
      <div class="summary-stat"><span class="summary-stat-val">${state.score}</span><span class="summary-stat-lbl">Placed</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${store.stats.endlessBest}</span><span class="summary-stat-lbl">Best</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${state.timeline.length}</span><span class="summary-stat-lbl">Timeline</span></div>
    `;
    extraButtons = `<button class="sum-btn-sec" id="btn-sum-restart" type="button">Play Again</button>`;
  }

  sheetEl.innerHTML = `
    <div class="summary-kicker">${esc(kicker)}</div>
    <h2 class="summary-title" id="summary-title">${esc(title)}</h2>
    <div class="summary-score-row">${statsHtml}</div>
    <div class="summary-emoji-bar" aria-label="Results sequence">${squares}</div>
    <div class="summary-actions">
      <button class="sum-btn-primary" id="btn-share-result" type="button">Copy Share Result</button>
      ${extraButtons}
      <button class="sum-btn-sec" id="btn-inspect-board" type="button">Inspect Board</button>
    </div>
  `;

  sheetEl.querySelector("#btn-share-result")?.addEventListener("click", onShare);
  sheetEl.querySelector("#btn-sum-classic")?.addEventListener("click", () => onSwitchMode("classic"));
  sheetEl.querySelector("#btn-sum-endless")?.addEventListener("click", () => onSwitchMode("endless"));
  sheetEl.querySelector("#btn-sum-restart")?.addEventListener("click", onRestart);
  sheetEl.querySelector("#btn-inspect-board")?.addEventListener("click", onInspectBoard);
}

export function renderRulesDialog(bodyEl) {
  bodyEl.innerHTML = `
    <div class="rules-block">
      <h3>Explore Sparta History</h3>
      <p>Every clipping and photograph comes from the <strong>Sparta Township Historical Commission</strong> archives — including <em>The Sentinel Leader</em> (1906–1971), <em>North Kent Leader</em> (1977–1978), and museum photo collections back to 1882.</p>
      <ul>
        <li><strong>All Sparta History:</strong> Mixed daily tour across ads, sports, milestones &amp; town life.</li>
        <li><strong>Vintage Ads:</strong> Main Street merchants, cars, appliances &amp; classic display typography.</li>
        <li><strong>Sparta Spartans &amp; Sports:</strong> Varsity teams, local athletes, wrestling, baseball &amp; homecoming.</li>
        <li><strong>Weddings, Babies &amp; Milestones:</strong> Bridal portraits, engagements, anniversaries, births &amp; veteran tributes.</li>
        <li><strong>Town Life &amp; Community:</strong> Schools, Main Street, orchards, parades &amp; Sparta neighbors.</li>
      </ul>
    </div>
    <div class="rules-block">
      <h3>Smooth Card Insertion</h3>
      <ul>
        <li><strong>Drag a card</strong> from the bottom dock into the sequence — placed cards part like books on a shelf and magnifying neighbors lean outward so you can compare details.</li>
        <li><strong>Drop to perch:</strong> the card settles inside a glowing confirmation frame. Drag it again by its face to nudge it, or press <strong>&#10003; Place</strong> to lock it in (or <strong>&times;</strong> / <strong>&#8617; Return</strong> to send it back).</li>
        <li>On touch screens, the card floats slightly above your thumb so you can always see the gap underneath.</li>
      </ul>
    </div>
    <div class="rules-block">
      <h3>Keyboard Shortcuts</h3>
      <ul>
        <li><kbd>&larr;</kbd> <kbd>&rarr;</kbd> move the perched card left/right &bull; <kbd>Enter</kbd> / <kbd>Space</kbd> confirm placement &bull; <kbd>Esc</kbd> cancel to dock</li>
        <li><kbd>Z</kbd> magnify active clipping &bull; <kbd>1</kbd>–<kbd>5</kbd> select hand card in Classic &bull; tap any placed card to inspect it.</li>
      </ul>
    </div>
    <div class="rules-block">
      <h3>Archival Credits</h3>
      <p>Scans &amp; photographs courtesy of the <strong>Sparta Township Historical Commission</strong> (<a href="https://spartahistory.org/" target="_blank" rel="noopener noreferrer">spartahistory.org</a>). Inspired by <em>The New Yorker</em>&rsquo;s Laugh Lines and the board game Timeline. Curated for <a href="https://shangle.me/" target="_blank" rel="noopener noreferrer">shangle.me</a>.</p>
    </div>
  `;
}

export function renderDeckDialog(bodyEl, allCards, currentDeckId, store, { onSelectDeck }) {
  const discovered = new Set(store.discoveredIds);
  const cardsHtml = DECKS.map((d) => {
    const subset = d.id === "all" ? allCards : allCards.filter((c) => (c.deck || "ads") === d.id);
    const years = subset.map((c) => c.year);
    const span = years.length ? `${Math.min(...years)}–${Math.max(...years)}` : "—";
    const found = subset.filter((c) => discovered.has(c.id)).length;
    const pct = subset.length ? Math.round((found / subset.length) * 100) : 0;
    const isActive = d.id === currentDeckId;

    return `
      <button class="deck-card${isActive ? " is-active" : ""}" type="button" data-deck-id="${esc(d.id)}">
        <div class="deck-card-top">
          <span class="deck-icon">${DECK_ICONS[d.id] || DECK_ICONS.all}</span>
          <span class="deck-span-badge">${esc(span)}</span>
        </div>
        <div class="deck-card-title">${esc(d.label)}</div>
        <div class="deck-card-desc">${esc(d.tagline)}</div>
        <div class="deck-progress-row">
          <div class="deck-progress-bar"><div class="deck-progress-fill" style="width:${pct}%"></div></div>
          <span class="deck-progress-text">${found}/${subset.length} explored</span>
        </div>
        ${isActive ? `<span class="deck-active-pill">Playing</span>` : ""}
      </button>
    `;
  }).join("");

  bodyEl.innerHTML = `
    <p class="deck-intro">Choose a collection to play in <strong>Daily</strong>, <strong>Classic</strong>, or <strong>Endless</strong> mode. Each collection has its own Daily Edition and tracks your exploration progress.</p>
    <div class="deck-grid">${cardsHtml}</div>
  `;

  bodyEl.querySelectorAll("[data-deck-id]").forEach((btn) => {
    btn.addEventListener("click", () => onSelectDeck(btn.dataset.deckId));
  });
}

export function renderStatsDialog(bodyEl, store, totalAds) {
  const s = store.stats;
  const pct = s.totalAttempts ? Math.round((s.totalCorrect / s.totalAttempts) * 100) : 0;
  const maxDist = Math.max(1, ...Object.values(s.dailyScoreDist || {}));

  const distRows = [5, 4, 3, 2, 1, 0]
    .map((score) => {
      const count = s.dailyScoreDist?.[String(score)] || 0;
      const width = count === 0 ? 0 : Math.max(8, Math.round((count / maxDist) * 100));
      return `
        <div class="dist-row">
          <span>${score}/5</span>
          <div class="dist-bar-bg">
            ${count > 0 ? `<div class="dist-bar-fill" style="width:${width}%">${count}</div>` : ""}
          </div>
        </div>
      `;
    })
    .join("");

  bodyEl.innerHTML = `
    <div class="stats-kpi-grid">
      <div class="stats-kpi"><div class="stats-kpi-val">${s.dailyPlayed}</div><div class="stats-kpi-lbl">Dailies Played</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${s.dailyStreak}</div><div class="stats-kpi-lbl">Current Streak</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${s.dailyMaxStreak}</div><div class="stats-kpi-lbl">Best Streak</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${pct}%</div><div class="stats-kpi-lbl">Accuracy</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${s.classicWins}</div><div class="stats-kpi-lbl">Classic Wins</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${s.endlessBest}</div><div class="stats-kpi-lbl">Endless Best</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${store.discoveredIds.length}/${totalAds}</div><div class="stats-kpi-lbl">Morgue Found</div></div>
    </div>
    <div class="rules-block">
      <h3>Daily Score Distribution</h3>
      <div class="dist-chart">${distRows}</div>
    </div>
  `;
}

export function renderArchiveDialog(bodyEl, ads, store, filterDeck, filterDecade, filterCat, { onFilterChange, onInspect }) {
  const discovered = new Set(store.discoveredIds);
  const deckSubset = filterDeck === "all" ? ads : ads.filter((a) => (a.deck || "ads") === filterDeck);
  const decades = [...new Set(deckSubset.map((a) => `${Math.floor(a.year / 10) * 10}s`))].sort();
  const categories = [...new Set(deckSubset.map((a) => a.category))].sort();
  const safeDec = filterDecade === "all" || decades.includes(filterDecade) ? filterDecade : "all";
  const safeCat = filterCat === "all" || categories.includes(filterCat) ? filterCat : "all";

  const filtered = deckSubset
    .filter((ad) => {
      const dec = `${Math.floor(ad.year / 10) * 10}s`;
      if (safeDec !== "all" && dec !== safeDec) return false;
      if (safeCat !== "all" && ad.category !== safeCat) return false;
      return true;
    })
    .sort((a, b) => a.sortKey - b.sortKey);

  const deckTabs = DECKS.map((d) => {
    const sub = d.id === "all" ? ads : ads.filter((a) => (a.deck || "ads") === d.id);
    const found = sub.filter((a) => discovered.has(a.id)).length;
    return `<button class="archive-deck-tab${filterDeck === d.id ? " is-active" : ""}" type="button" data-arch-deck="${esc(d.id)}">${esc(d.shortLabel)} <span class="tab-count">${found}/${sub.length}</span></button>`;
  }).join("");

  const gridHtml = filtered
    .map((ad) => {
      if (!discovered.has(ad.id)) {
        return `
          <div class="archive-item is-locked">
            <span style="font-size:1.15rem" aria-hidden="true">&#128274;</span>
            <div class="archive-item-meta">${esc(getDeckMeta(ad.deck || "ads").shortLabel)}</div>
          </div>
        `;
      }
      return `
        <button class="archive-item is-unlocked" type="button" data-archive-id="${esc(ad.id)}">
          <img class="archive-thumb" src="${esc(ad.image)}" alt="${esc(ad.advertiser)} (${ad.year})" loading="lazy">
          <div class="archive-year">${ad.year} &bull; <span class="archive-deck-tag">${esc(getDeckMeta(ad.deck || "ads").shortLabel)}</span></div>
          <div class="archive-item-title">${esc(ad.title)}</div>
          <div class="archive-item-meta">${esc(ad.advertiser)}</div>
        </button>
      `;
    })
    .join("");

  bodyEl.innerHTML = `
    <div class="archive-deck-tabs" role="tablist" aria-label="Filter by collection">${deckTabs}</div>
    <div class="archive-filters">
      <div style="font-family:var(--font-mono);font-size:0.78rem;">
        Explored: <strong>${discovered.size} / ${ads.length}</strong> Sparta clippings
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <select class="archive-filter-select" id="arch-decade">
          <option value="all"${safeDec === "all" ? " selected" : ""}>All Decades</option>
          ${decades.map((d) => `<option value="${d}"${safeDec === d ? " selected" : ""}>${d}</option>`).join("")}
        </select>
        <select class="archive-filter-select" id="arch-cat">
          <option value="all"${safeCat === "all" ? " selected" : ""}>All Categories</option>
          ${categories.map((c) => `<option value="${esc(c)}"${safeCat === c ? " selected" : ""}>${esc(c)}</option>`).join("")}
        </select>
      </div>
    </div>
    <div class="archive-grid">${gridHtml}</div>
  `;

  bodyEl.querySelectorAll("[data-arch-deck]").forEach((btn) => {
    btn.addEventListener("click", () => onFilterChange(btn.dataset.archDeck, "all", "all"));
  });
  bodyEl.querySelector("#arch-decade")?.addEventListener("change", (e) => {
    onFilterChange(filterDeck, e.target.value, safeCat);
  });
  bodyEl.querySelector("#arch-cat")?.addEventListener("change", (e) => {
    onFilterChange(filterDeck, safeDec, e.target.value);
  });
  bodyEl.querySelectorAll("[data-archive-id]").forEach((btn) => {
    const ad = ads.find((a) => a.id === btn.dataset.archiveId);
    if (ad) btn.addEventListener("click", () => onInspect(ad));
  });
}
