// Rendering helpers for Sparta Ad Lines v2 (zero-CLS, zero-spoiler DOM).
import { getSlotWindowLabel } from "./game.js";

export function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatOffLabel(rev) {
  if (rev.correct) return "";
  if (rev.offDirection === "same" || rev.offByYears === 0) return "Same year • wrong month";
  if (rev.offByYears == null) return "";
  const unit = rev.offByYears === 1 ? "yr" : "yrs";
  return `${rev.offByYears} ${unit} ${rev.offDirection}`;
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

export function renderStagePanel(panelEl, state, { onOpenLightbox, canDrag }) {
  if (state.status === "playing" && state.activeCard) {
    const kicker =
      state.mode === "daily"
        ? `Clipping ${state.turnsTaken + 1} of ${state.totalTurns}`
        : state.mode === "classic"
          ? `Hand Card • ${state.hand.length} Left`
          : `Clipping #${state.turnsTaken + 1}`;
    const prompt =
      state.mode === "classic" ? "Where does this card go?" : "When did this ad run?";

    panelEl.innerHTML = `
      <span class="panel-kicker">${esc(kicker)}</span>
      <h2 class="panel-prompt">${esc(prompt)}</h2>
      <p class="panel-hint">Check typography, prices, phone format, and art style for era clues.</p>
      <div class="panel-tip-list">
        <button class="panel-btn" id="btn-panel-zoom" type="button">Inspect Closely (Z)</button>
        ${canDrag ? '<div class="drag-hint">Or drag clipping straight onto a slot</div>' : ""}
      </div>
    `;
    panelEl.querySelector("#btn-panel-zoom")?.addEventListener("click", () => onOpenLightbox(state.activeCard, true));
    return;
  }

  if (state.status === "revealing" && state.lastReveal) {
    const c = state.lastReveal.card;
    panelEl.innerHTML = `
      <div class="rev-meta-row">
        <span class="rev-year">${esc(c.dateDisplay)}</span>
        <span class="rev-cat">${esc(c.category)}</span>
      </div>
      <h3 class="rev-title">${esc(c.advertiser)} — ${esc(c.title)}</h3>
      <div class="rev-source">${esc(c.newspaper)}${c.page ? ` • Page ${c.page}` : ""}</div>
      <div class="rev-clue-scroll"><strong>Curator&rsquo;s Note:</strong> ${esc(c.clueNote)}</div>
      <a class="rev-scan-link" href="${esc(c.sourceUrl)}" target="_blank" rel="noopener noreferrer">Original Archival Scan &nearr;</a>
    `;
    return;
  }

  if (state.status === "finished") {
    const span =
      state.timeline.length >= 2
        ? `${state.timeline[0].year}–${state.timeline[state.timeline.length - 1].year}`
        : `${state.timeline[0]?.year ?? ""}`;
    panelEl.innerHTML = `
      <span class="panel-kicker">Press Run Complete</span>
      <h2 class="panel-prompt">Archive Locked</h2>
      <p class="panel-hint">Spanning ${esc(span)} across ${state.timeline.length} framed clippings. Click any card below to inspect it up close.</p>
      <div class="panel-tip-list">
        <button class="panel-btn" id="btn-panel-summary" type="button">Open Summary</button>
      </div>
    `;
    panelEl.querySelector("#btn-panel-summary")?.addEventListener("click", () => {
      document.dispatchEvent(new CustomEvent("adlines:open-summary"));
    });
  }
}

export function renderFulcrum(barEl, leftEl, ctaBtn, state, selectedSlot) {
  barEl.classList.remove("is-hit", "is-miss");
  ctaBtn.classList.remove("is-hit", "is-brass");

  if (state.status === "playing") {
    const hasSel = selectedSlot !== null && selectedSlot >= 0 && selectedSlot <= state.timeline.length;
    if (hasSel) {
      const win = getSlotWindowLabel(state.timeline, selectedSlot);
      leftEl.innerHTML = `<span class="fulcrum-prompt">Placing in: <strong>${esc(win)}</strong></span><span class="fulcrum-note">Click slot again or lock in</span>`;
      ctaBtn.disabled = false;
      ctaBtn.textContent = "LOCK IN ↵";
    } else {
      leftEl.innerHTML = `<span class="fulcrum-prompt">Pick a dashed slot along the timeline below</span>`;
      ctaBtn.disabled = true;
      ctaBtn.textContent = "LOCK IN";
    }
    return;
  }

  if (state.status === "revealing" && state.lastReveal) {
    const rev = state.lastReveal;
    barEl.classList.add(rev.correct ? "is-hit" : "is-miss");
    const badge = rev.correct
      ? `<span class="fulcrum-badge hit">✓ Spot On • ${rev.card.year}</span>`
      : `<span class="fulcrum-badge miss">✕ Missed • ${rev.card.year}</span>`;
    const offLbl = formatOffLabel(rev);
    const offPill = offLbl ? `<span class="fulcrum-off">${esc(offLbl)}</span>` : "";

    let extra = "";
    if (state.mode === "classic" && !rev.correct) {
      extra = rev.drawnReplacement ? "Discarded • +1 penalty card" : "Discarded • deck empty";
    } else if (state.mode === "endless" && !rev.correct) {
      extra = `${state.lives} Pass${state.lives === 1 ? "" : "es"} left`;
    } else if (rev.correct) {
      extra = `Correctly in ${rev.chosenWindow}`;
    } else {
      extra = `Belongs in ${rev.trueWindow}`;
    }

    leftEl.innerHTML = `${badge}${offPill}<span class="fulcrum-note">${esc(extra)}</span>`;

    const isLast =
      (state.mode === "daily" && state.queue.length === 0) ||
      (state.mode === "classic" && state.hand.length === 0) ||
      (state.mode === "endless" && ((state.lives ?? 0) <= 0 || state.queue.length === 0));

    ctaBtn.disabled = false;
    ctaBtn.textContent = isLast ? "VIEW RESULTS →" : "NEXT CLIPPING →";
    if (rev.correct) ctaBtn.classList.add("is-hit");
    return;
  }

  if (state.status === "finished") {
    const summaryText =
      state.mode === "daily"
        ? `Edition #${state.editionNumber} Complete • ${state.score}/${state.totalTurns}`
        : state.mode === "classic"
          ? `Hand Cleared in ${state.turnsTaken} Turns`
          : `Run Ended • ${state.score} Ads Placed`;
    leftEl.innerHTML = `<span class="fulcrum-prompt"><strong>${esc(summaryText)}</strong></span>`;
    ctaBtn.disabled = false;
    ctaBtn.classList.add("is-brass");
    ctaBtn.textContent = "VIEW SUMMARY";
  }
}

export function slotGhostHtml(activeCard) {
  if (!activeCard) return "";
  return `
    <div class="slot-ghost" aria-hidden="true">
      <span class="slot-ghost-year">?</span>
      <img src="${esc(activeCard.image)}" alt="">
    </div>
  `;
}

export function setDropSlotVisual(btn, selected, activeCard, labelText) {
  btn.classList.toggle("is-selected", selected);
  btn.setAttribute("aria-pressed", String(selected));
  if (selected && activeCard) {
    btn.innerHTML = `
      ${slotGhostHtml(activeCard)}
      <span class="slot-label">${esc(labelText)}</span>
      <span class="slot-action">Tap again ↵</span>
    `;
  } else {
    btn.innerHTML = `
      <span class="slot-plus" aria-hidden="true">+</span>
      <span class="slot-label">${esc(labelText)}</span>
      <span class="slot-action">Place</span>
    `;
  }
}

export function renderTimelineTrack(trackEl, hintEl, state, selectedSlot, { onSelectSlot, onDropSlot, onOpenLightbox }) {
  const showSlots = state.status === "playing";
  const rev = state.status === "revealing" ? state.lastReveal : null;
  const revealId = rev?.card?.id ?? null;

  if (hintEl) {
    const isNarrow = typeof window !== "undefined" && window.innerWidth < 768;
    hintEl.textContent = showSlots
      ? (isNarrow ? "Tap slot to preview" : "Click slot to preview • click again or Lock In")
      : (isNarrow ? "Tap card to zoom" : "Click any card to magnify");
  }

  const parts = ['<div class="timeline-track-line" aria-hidden="true"></div>'];

  const buildSlot = (idx) => {
    const label = getSlotWindowLabel(state.timeline, idx);
    const isSel = selectedSlot === idx;
    const inner = isSel && state.activeCard
      ? `${slotGhostHtml(state.activeCard)}<span class="slot-label">${esc(label)}</span><span class="slot-action">Tap again ↵</span>`
      : `<span class="slot-plus" aria-hidden="true">+</span><span class="slot-label">${esc(label)}</span><span class="slot-action">Place</span>`;
    return `
      <button
        class="drop-slot${isSel ? " is-selected" : ""}"
        type="button"
        data-slot="${idx}"
        data-label="${esc(label)}"
        aria-label="Place clipping ${esc(label)}"
        aria-pressed="${isSel}"
      >${inner}</button>
    `;
  };

  // On a miss during reveal, show a compact "Your guess" pin at the player's chosen slot
  // Adjust index if the card was inserted earlier than the guessed slot on the timeline
  let missPinPos = null;
  if (rev && !rev.correct) {
    missPinPos = rev.chosenSlot;
    if (rev.insertedOnTimeline && rev.trueIndex <= rev.chosenSlot) {
      missPinPos += 1;
    }
  }

  const pushGap = (idx) => {
    if (showSlots) {
      parts.push(buildSlot(idx));
    } else if (missPinPos === idx) {
      parts.push(`<div class="miss-pin" data-miss-pin="1" title="Where you guessed"><span class="miss-pin-x">✕</span><span>Your guess</span></div>`);
    } else if (state.status === "revealing") {
      parts.push('<div class="rail-tick" aria-hidden="true"></div>');
    }
  };

  pushGap(0);

  state.timeline.forEach((card, i) => {
    const isNew = card.id === revealId;
    const isAnchor = card.id === state.anchorId;
    let cls = "timeline-card";
    let badge = "";
    if (isNew && rev) {
      cls += rev.correct ? " is-new-hit" : " is-new-miss";
      badge = `<span class="tc-badge">${rev.correct ? "Hit" : "Moved"}</span>`;
    } else if (isAnchor) {
      cls += " is-anchor";
      badge = `<span class="tc-badge">Anchor</span>`;
    }

    parts.push(`
      <article class="${cls}" data-card-id="${esc(card.id)}">
        <div class="tc-year-banner">${card.year}${badge}</div>
        <div class="tc-img-box" role="button" tabindex="0" data-zoom-id="${esc(card.id)}" aria-label="Magnify ${esc(card.advertiser)} (${card.year})">
          <img src="${esc(card.image)}" alt="${esc(card.advertiser)} — ${esc(card.title)} (${card.year})">
        </div>
        <div class="tc-caption">
          <div class="tc-title">${esc(card.title)}</div>
          <div class="tc-sub">${esc(card.advertiser)} • ${esc(card.dateDisplay)}</div>
        </div>
      </article>
    `);

    pushGap(i + 1);
  });

  trackEl.innerHTML = parts.join("");

  if (showSlots) {
    trackEl.querySelectorAll(".drop-slot").forEach((btn) => {
      const idx = Number(btn.dataset.slot);
      btn.addEventListener("click", () => onSelectSlot(idx));
      btn.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (!btn.classList.contains("is-drag-over")) {
          btn.classList.add("is-drag-over");
        }
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      });
      btn.addEventListener("dragleave", () => {
        btn.classList.remove("is-drag-over");
      });
      btn.addEventListener("drop", (e) => {
        e.preventDefault();
        btn.classList.remove("is-drag-over");
        const droppedId = e.dataTransfer?.getData("text/plain") || null;
        onDropSlot(idx, droppedId);
      });
    });
  }

  trackEl.querySelectorAll("[data-zoom-id]").forEach((box) => {
    const card = state.timeline.find((c) => c.id === box.dataset.zoomId);
    if (!card) return;
    box.addEventListener("click", () => onOpenLightbox(card, false));
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onOpenLightbox(card, false);
      }
    });
  });
}

export function renderHandDock(el, state, canDrag, { onSelectHand, onHandDragStart }) {
  if (state.mode !== "classic") {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  const activeId = state.activeCard?.id;
  const disabled = state.status !== "playing";

  if (state.hand.length === 0) {
    el.innerHTML = `<span style="font-family:var(--font-mono);font-size:0.74rem;color:var(--hit-bright);">Hand cleared — you win!</span>`;
    return;
  }

  el.innerHTML = state.hand
    .map(
      (card, idx) => `
      <button
        class="hand-card${card.id === activeId ? " is-selected" : ""}"
        type="button"
        data-hand-id="${esc(card.id)}"
        ${canDrag && !disabled ? 'draggable="true"' : ""}
        ${disabled ? "disabled" : ""}
        aria-label="Select hand card ${idx + 1}"
        aria-pressed="${card.id === activeId}"
      >
        <span class="hand-card-key">${idx + 1}</span>
        <img src="${esc(card.image)}" alt="Mystery advertisement card ${idx + 1}" draggable="false">
      </button>
    `
    )
    .join("");

  el.querySelectorAll(".hand-card").forEach((btn) => {
    const id = btn.dataset.handId;
    btn.addEventListener("click", () => onSelectHand(id));
    if (canDrag && !disabled) {
      btn.addEventListener("dragstart", (e) => {
        e.dataTransfer?.setData("text/plain", id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        onHandDragStart?.(id);
      });
    }
  });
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
      <h3>How to Play</h3>
      <p>Every clipping is a real vintage display advertisement from Sparta, Michigan&rsquo;s <em>The Sentinel Leader</em> (1906–1971) and <em>North Kent Leader</em> (1977–1978). Look closely at typography, illustrations, prices, phone formats, and phrasing — then place each ad on the timeline.</p>
    </div>
    <div class="rules-block">
      <h3>Three Game Modes</h3>
      <ul>
        <li><strong>Daily</strong> (<em>Laugh Lines</em>-inspired): Same anchor + 5 mystery ads for everyone each day, with shareable spoiler-free results and streaks.</li>
        <li><strong>Classic</strong> (<em>Timeline</em> board-game rules): Start with 5 cards in hand. Play whichever card you choose! A hit adds it to the timeline; a miss discards it and draws a replacement penalty card. Empty your hand to win.</li>
        <li><strong>Endless</strong>: Keep placing ads with 3 Press Passes (lives) to chase your best run.</li>
      </ul>
    </div>
    <div class="rules-block">
      <h3>Controls &amp; Shortcuts</h3>
      <ul>
        <li><strong>Click any dashed slot</strong> to preview your card inside it; <strong>click it again</strong> or press <strong>Lock In</strong> to submit.</li>
        <li><strong>Mouse wheel</strong> over the timeline scrolls horizontally. Click any clipping (or press <kbd>Z</kbd>) to magnify.</li>
        <li>Keys: <kbd>&larr;</kbd> <kbd>&rarr;</kbd> move slot &bull; <kbd>Enter</kbd> lock in / next &bull; <kbd>Z</kbd> zoom &bull; <kbd>1</kbd>–<kbd>5</kbd> pick hand card &bull; <kbd>Esc</kbd> close modal.</li>
      </ul>
    </div>
    <div class="rules-block">
      <h3>Archival Credits</h3>
      <p>Scans courtesy of the <strong>Sparta Township Historical Commission</strong> (<a href="https://spartahistory.org/newspaper_splits/" target="_blank" rel="noopener noreferrer">spartahistory.org/newspaper_splits/</a>). Inspired by <em>The New Yorker</em>&rsquo;s Laugh Lines and the board game Timeline. Curated for <a href="https://shangle.me/" target="_blank" rel="noopener noreferrer">shangle.me</a>.</p>
    </div>
  `;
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

export function renderArchiveDialog(bodyEl, ads, store, filterDecade, filterCat, { onFilterChange, onInspect }) {
  const discovered = new Set(store.discoveredIds);
  const decades = [...new Set(ads.map((a) => `${Math.floor(a.year / 10) * 10}s`))].sort();
  const categories = [...new Set(ads.map((a) => a.category))].sort();

  const filtered = ads
    .filter((ad) => {
      const dec = `${Math.floor(ad.year / 10) * 10}s`;
      if (filterDecade !== "all" && dec !== filterDecade) return false;
      if (filterCat !== "all" && ad.category !== filterCat) return false;
      return true;
    })
    .sort((a, b) => a.sortKey - b.sortKey);

  const gridHtml = filtered
    .map((ad) => {
      if (!discovered.has(ad.id)) {
        return `
          <div class="archive-item is-locked">
            <span style="font-size:1.15rem" aria-hidden="true">&#128274;</span>
            <div class="archive-item-meta">Undiscovered</div>
          </div>
        `;
      }
      return `
        <button class="archive-item is-unlocked" type="button" data-archive-id="${esc(ad.id)}">
          <img class="archive-thumb" src="${esc(ad.image)}" alt="${esc(ad.advertiser)} (${ad.year})" loading="lazy">
          <div class="archive-year">${ad.year}</div>
          <div class="archive-item-title">${esc(ad.title)}</div>
          <div class="archive-item-meta">${esc(ad.advertiser)}</div>
        </button>
      `;
    })
    .join("");

  bodyEl.innerHTML = `
    <div class="archive-filters">
      <div style="font-family:var(--font-mono);font-size:0.78rem;">
        Discovered: <strong>${discovered.size} / ${ads.length}</strong> clippings
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <select class="archive-filter-select" id="arch-decade">
          <option value="all"${filterDecade === "all" ? " selected" : ""}>All Decades</option>
          ${decades.map((d) => `<option value="${d}"${filterDecade === d ? " selected" : ""}>${d}</option>`).join("")}
        </select>
        <select class="archive-filter-select" id="arch-cat">
          <option value="all"${filterCat === "all" ? " selected" : ""}>All Categories</option>
          ${categories.map((c) => `<option value="${esc(c)}"${filterCat === c ? " selected" : ""}>${esc(c)}</option>`).join("")}
        </select>
      </div>
    </div>
    <div class="archive-grid">${gridHtml}</div>
  `;

  bodyEl.querySelector("#arch-decade")?.addEventListener("change", (e) => {
    onFilterChange(e.target.value, filterCat);
  });
  bodyEl.querySelector("#arch-cat")?.addEventListener("change", (e) => {
    onFilterChange(filterDecade, e.target.value);
  });
  bodyEl.querySelectorAll("[data-archive-id]").forEach((btn) => {
    const ad = ads.find((a) => a.id === btn.dataset.archiveId);
    if (ad) btn.addEventListener("click", () => onInspect(ad));
  });
}
