// Rendering helpers for Sparta Ad Lines (DOM-safe escaping, crisp cards, modals).
import { getSlotWindowLabel, formatShareText } from "./game.js";

export function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderStatusStrip(el, state, store, onRestart) {
  const groups = [];
  if (state.mode === "daily") {
    const dots = [];
    for (let i = 0; i < state.totalTurns; i++) {
      let cls = "p-dot";
      if (i < state.results.length) {
        cls += state.results[i] === "hit" ? " hit" : " miss";
      } else if (i === state.results.length && state.status === "playing") {
        cls += " current";
      }
      dots.push(`<span class="${cls}" aria-hidden="true"></span>`);
    }
    groups.push(`
      <div class="status-group">
        <span class="status-pill"><strong>Edition #${state.editionNumber}</strong> (${esc(state.dateKey)})</span>
        <span class="status-pill">Score: <strong>${state.score}/${state.totalTurns}</strong></span>
        <span class="progress-dots" aria-label="Progress">${dots.join("")}</span>
      </div>
      <div class="status-group">
        <span class="status-pill">Streak: <strong>${store.stats.dailyStreak}</strong></span>
      </div>
    `);
  } else if (state.mode === "classic") {
    groups.push(`
      <div class="status-group">
        <span class="status-pill">In Hand: <strong>${state.hand.length}</strong></span>
        <span class="status-pill">Deck: <strong>${state.deck.length}</strong></span>
        <span class="status-pill">Turns: <strong>${state.turnsTaken}</strong></span>
        <span class="status-pill">Discarded: <strong>${state.discarded.length}</strong></span>
      </div>
      <div class="status-group">
        <button class="btn-link-subtle" id="btn-mode-restart" type="button">New Deal</button>
      </div>
    `);
  } else {
    const passes = [];
    for (let i = 0; i < state.maxLives; i++) {
      const live = i < state.lives;
      passes.push(`<span class="${live ? "pass-live" : "pass-lost"}" title="${live ? "Press Pass remaining" : "Press Pass used"}">${live ? "●" : "○"}</span>`);
    }
    groups.push(`
      <div class="status-group">
        <span class="status-pill">Placed: <strong>${state.score}</strong></span>
        <span class="status-pill">Best: <strong>${store.stats.endlessBest}</strong></span>
        <span class="status-pill">Passes: <span class="press-pass" aria-label="${state.lives} passes left">${passes.join("")}</span></span>
      </div>
      <div class="status-group">
        <button class="btn-link-subtle" id="btn-mode-restart" type="button">Restart</button>
      </div>
    `);
  }
  el.innerHTML = groups.join("");
  const restartBtn = el.querySelector("#btn-mode-restart");
  if (restartBtn && onRestart) {
    restartBtn.addEventListener("click", onRestart);
  }
}

export function renderMysteryStage(el, state, { onOpenLightbox, onDragStart, onDragEnd }) {
  if (state.status !== "playing" || !state.activeCard) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  const card = state.activeCard;
  const turnLabel =
    state.mode === "daily"
      ? `Mystery Clipping ${state.turnsTaken + 1} of ${state.totalTurns}`
      : state.mode === "classic"
        ? `Selected Card from Hand`
        : `Clipping #${state.turnsTaken + 1}`;

  const prompt =
    state.mode === "classic"
      ? "Choose where this ad ran — or pick another card below"
      : "When was this advertisement printed in Sparta?";

  el.innerHTML = `
    <article class="mystery-card" draggable="true" id="active-mystery-card">
      <div class="mystery-img-wrap" id="mystery-img-trigger" role="button" tabindex="0" aria-label="Magnify advertisement clipping">
        <img src="${esc(card.image)}" alt="Vintage newspaper advertisement clipping — date hidden">
        <span class="magnify-badge" aria-hidden="true">&#128269; Magnify (Z)</span>
      </div>
      <div class="mystery-meta">
        <span class="kicker-tag">${esc(turnLabel)}</span>
        <h2 class="mystery-prompt">${esc(prompt)}</h2>
        <p class="mystery-desc">Inspect typography, prices, illustrations, and slogans for clues. Tap a slot on the timeline below, then lock it in.</p>
        <div class="mystery-actions">
          <button class="btn-secondary" id="btn-magnify-active" type="button">&#128269; Inspect Closely</button>
          <div class="drag-pill" aria-hidden="true">&#10021; Drag clipping to any slot</div>
        </div>
      </div>
    </article>
  `;

  const imgTrigger = el.querySelector("#mystery-img-trigger");
  const magBtn = el.querySelector("#btn-magnify-active");
  const openFn = () => onOpenLightbox(card, true);
  imgTrigger?.addEventListener("click", openFn);
  imgTrigger?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openFn();
    }
  });
  magBtn?.addEventListener("click", openFn);

  const dragCard = el.querySelector("#active-mystery-card");
  dragCard?.addEventListener("dragstart", (e) => {
    dragCard.classList.add("is-dragging");
    e.dataTransfer?.setData("text/plain", card.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    onDragStart?.(card.id);
  });
  dragCard?.addEventListener("dragend", () => {
    dragCard.classList.remove("is-dragging");
    onDragEnd?.();
  });
}

export function renderRevealBanner(el, state, { onNext, onOpenLightbox }) {
  if (state.status !== "revealing" || !state.lastReveal) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const rev = state.lastReveal;
  const c = rev.card;
  el.hidden = false;
  el.className = `reveal-banner ${rev.correct ? "is-hit" : "is-miss"}`;

  const stampText = rev.correct
    ? "✓ Correct Placement"
    : `✕ Misfiled — Actual: ${c.year}`;

  const windowExplain = rev.correct
    ? `You placed it in <strong>${esc(rev.chosenWindow)}</strong>.`
    : `You guessed <strong>${esc(rev.chosenWindow)}</strong>; it belongs in <strong>${esc(rev.trueWindow)}</strong>.`;

  const penaltyLine =
    state.mode === "classic" && !rev.correct
      ? `<div class="reveal-penalty">Classic penalty: discarded to morgue${rev.drawnReplacement ? " and 1 replacement card drawn." : "."}</div>`
      : state.mode === "endless" && !rev.correct
        ? `<div class="reveal-penalty">${state.lives} Press ${state.lives === 1 ? "Pass" : "Passes"} remaining.</div>`
        : "";

  const isLastStep =
    (state.mode === "daily" && state.queue.length === 0) ||
    (state.mode === "classic" && state.hand.length === 0) ||
    (state.mode === "endless" && ((state.lives ?? 0) <= 0 || state.queue.length === 0));

  const nextLabel = isLastStep ? "View Final Edition →" : "Next Clipping →";

  el.innerHTML = `
    <div class="reveal-thumb" id="reveal-thumb-btn" role="button" tabindex="0" aria-label="Magnify revealed advertisement">
      <img src="${esc(c.image)}" alt="${esc(c.advertiser)} — ${esc(c.title)}">
    </div>
    <div class="reveal-body">
      <div class="reveal-top-row">
        <span class="stamp ${rev.correct ? "hit" : "miss"}">${esc(stampText)}</span>
        <span class="reveal-date">${esc(c.dateDisplay)}</span>
        <span class="reveal-category">${esc(c.category)}</span>
      </div>
      <h3 class="reveal-headline">${esc(c.advertiser)} — ${esc(c.title)}</h3>
      <div class="reveal-source-line">
        ${esc(c.newspaper)}${c.page ? ` &bull; Page ${c.page}` : ""} &bull; ${windowExplain}
      </div>
      <p class="reveal-clue"><strong>Curator&rsquo;s Note:</strong> ${esc(c.clueNote)}</p>
      ${penaltyLine}
      <div class="reveal-actions">
        <button class="btn-primary ${rev.correct ? "btn-emerald" : ""}" id="btn-next-turn" type="button">${esc(nextLabel)}</button>
        <a class="archive-ext-link" href="${esc(c.sourceUrl)}" target="_blank" rel="noopener noreferrer">Inspect Original Archival Scan &nearr;</a>
      </div>
    </div>
  `;

  el.querySelector("#reveal-thumb-btn")?.addEventListener("click", () => onOpenLightbox(c, false));
  el.querySelector("#btn-next-turn")?.addEventListener("click", onNext);
}

export function renderSummaryCard(el, state, store, { onShare, onSwitchMode, onRestart }) {
  if (state.status !== "finished") {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;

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
      <div class="summary-stat"><span class="summary-stat-val">${store.stats.dailyStreak}</span><span class="summary-stat-lbl">Daily Streak</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${store.stats.dailyMaxStreak}</span><span class="summary-stat-lbl">Best Streak</span></div>
    `;
    extraButtons = `
      <button class="btn-secondary" id="btn-sum-classic" type="button">Play Timeline Classic</button>
      <button class="btn-secondary" id="btn-sum-endless" type="button">Try Endless Streak</button>
    `;
  } else if (state.mode === "classic") {
    kicker = "Timeline Classic";
    title = "Hand Cleared — You Win!";
    const pct = state.turnsTaken ? Math.round((state.score / state.turnsTaken) * 100) : 0;
    statsHtml = `
      <div class="summary-stat"><span class="summary-stat-val">${state.turnsTaken}</span><span class="summary-stat-lbl">Turns</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${pct}%</span><span class="summary-stat-lbl">Accuracy</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${store.stats.classicWins}</span><span class="summary-stat-lbl">Total Wins</span></div>
    `;
    extraButtons = `<button class="btn-secondary" id="btn-sum-restart" type="button">Deal Another Hand</button>`;
  } else {
    kicker = "Endless Streak — The Long Press";
    title = state.won ? "You Cleared the Entire Archive!" : "Out of Press Passes";
    statsHtml = `
      <div class="summary-stat"><span class="summary-stat-val">${state.score}</span><span class="summary-stat-lbl">Ads Placed</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${store.stats.endlessBest}</span><span class="summary-stat-lbl">Best Run</span></div>
      <div class="summary-stat"><span class="summary-stat-val">${state.timeline.length}</span><span class="summary-stat-lbl">Timeline Size</span></div>
    `;
    extraButtons = `<button class="btn-secondary" id="btn-sum-restart" type="button">Start New Run</button>`;
  }

  el.innerHTML = `
    <div class="summary-kicker">${esc(kicker)}</div>
    <h2 class="summary-title">${esc(title)}</h2>
    <div class="summary-score-row">${statsHtml}</div>
    <div class="summary-emoji-bar" aria-label="Results sequence">${squares}</div>
    <div class="summary-actions">
      <button class="btn-primary btn-emerald" id="btn-share-result" type="button">Copy Share Result</button>
      ${extraButtons}
    </div>
  `;

  el.querySelector("#btn-share-result")?.addEventListener("click", () => {
    onShare(formatShareText(state));
  });
  el.querySelector("#btn-sum-classic")?.addEventListener("click", () => onSwitchMode("classic"));
  el.querySelector("#btn-sum-endless")?.addEventListener("click", () => onSwitchMode("endless"));
  el.querySelector("#btn-sum-restart")?.addEventListener("click", onRestart);
}

export function renderTimeline(trackEl, confirmEl, hintEl, state, selectedSlot, { onSelectSlot, onConfirm, onDropSlot, onOpenLightbox }) {
  const showSlots = state.status === "playing";
  const revealId = state.status === "revealing" ? state.lastReveal?.card?.id : null;
  const revealHit = state.status === "revealing" ? state.lastReveal?.correct : null;

  if (hintEl) {
    hintEl.textContent = showSlots
      ? "Tap a slot (or use ← → keys) then lock in, or drag the clipping directly"
      : "Click any framed clipping to inspect it at full magnification";
  }

  const parts = ['<div class="timeline-track-line" aria-hidden="true"></div>'];

  const slotHtml = (idx) => {
    const label = getSlotWindowLabel(state.timeline, idx);
    const isSel = selectedSlot === idx;
    return `
      <button
        class="drop-slot${isSel ? " is-selected" : ""}"
        type="button"
        data-slot="${idx}"
        aria-label="Place card in window ${esc(label)}"
        aria-pressed="${isSel}"
      >
        <span class="slot-plus" aria-hidden="true">${isSel ? "✓" : "+"}</span>
        <span class="slot-label">${esc(label)}</span>
        <span class="slot-action">${isSel ? "Selected" : "Place Here"}</span>
      </button>
    `;
  };

  if (showSlots) parts.push(slotHtml(0));

  state.timeline.forEach((card, i) => {
    const isNew = card.id === revealId;
    const isAnchor = state.timeline.length === 1 || (i === 0 && !revealId && state.turnsTaken === 0);
    let cls = "timeline-card";
    let badge = "";
    if (isNew) {
      cls += revealHit ? " is-new-hit" : " is-new-miss";
      badge = `<span class="tc-badge">${revealHit ? "Hit" : "Moved"}</span>`;
    } else if (state.turnsTaken === 0 && i === 0) {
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
          <div class="tc-sub">${esc(card.advertiser)} &bull; ${esc(card.dateDisplay)}</div>
        </div>
      </article>
    `);

    if (showSlots) parts.push(slotHtml(i + 1));
  });

  trackEl.innerHTML = parts.join("");

  // Bind drop slots
  if (showSlots) {
    trackEl.querySelectorAll(".drop-slot").forEach((btn) => {
      const idx = Number(btn.dataset.slot);
      btn.addEventListener("click", () => onSelectSlot(idx));
      btn.addEventListener("dragover", (e) => {
        e.preventDefault();
        btn.classList.add("is-drag-over");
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

  // Bind image zoom on timeline cards
  trackEl.querySelectorAll("[data-zoom-id]").forEach((box) => {
    const id = box.dataset.zoomId;
    const card = state.timeline.find((c) => c.id === id);
    if (!card) return;
    box.addEventListener("click", () => onOpenLightbox(card, false));
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onOpenLightbox(card, false);
      }
    });
  });

  // Confirm bar
  if (showSlots) {
    const hasSel = selectedSlot !== null && selectedSlot >= 0 && selectedSlot <= state.timeline.length;
    const winLabel = hasSel ? getSlotWindowLabel(state.timeline, selectedSlot) : "";
    confirmEl.innerHTML = `
      <span class="confirm-window-text">
        ${hasSel ? `Candidate window: <strong>${esc(winLabel)}</strong>` : "Pick a dashed slot along the timeline to lock in your prediction."}
      </span>
      <button class="btn-primary" id="btn-confirm-place" type="button" ${hasSel ? "" : "disabled"}>
        Lock In Placement
      </button>
    `;
    confirmEl.querySelector("#btn-confirm-place")?.addEventListener("click", onConfirm);
  } else {
    confirmEl.innerHTML = "";
  }
}

export function renderHandTray(el, state, { onSelectHand }) {
  if (state.mode !== "classic" || state.status === "finished" || state.hand.length === 0) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  const activeId = state.activeCard?.id;
  const disabled = state.status !== "playing";

  el.innerHTML = `
    <div class="hand-header">
      <h3 class="hand-title">Your Hand (${state.hand.length} remaining)</h3>
      <span class="hand-meta">Pick a card you feel confident about first (keys 1–${state.hand.length})</span>
    </div>
    <div class="hand-grid">
      ${state.hand
        .map(
          (card, idx) => `
        <button
          class="hand-card${card.id === activeId ? " is-selected" : ""}"
          type="button"
          data-hand-id="${esc(card.id)}"
          ${disabled ? "disabled" : ""}
          aria-pressed="${card.id === activeId}"
        >
          <span class="hand-card-key">${idx + 1}</span>
          <img src="${esc(card.image)}" alt="Hand advertisement card ${idx + 1}">
          <span class="hand-card-foot">${card.id === activeId ? "Active Card" : "Select Card"}</span>
        </button>
      `
        )
        .join("")}
    </div>
  `;

  el.querySelectorAll(".hand-card").forEach((btn) => {
    btn.addEventListener("click", () => onSelectHand(btn.dataset.handId));
  });
}

export function renderRulesDialog(bodyEl) {
  bodyEl.innerHTML = `
    <div class="rules-block">
      <h3>How to Play</h3>
      <p>Every clipping is a real vintage display advertisement scanned from Sparta, Michigan&rsquo;s <em>The Sentinel Leader</em> (1906–1971) and <em>North Kent Leader</em> (1977–1978). Look closely at typography, illustrations, products, prices, phone formats, and phrasing — then place each ad along the chronological timeline.</p>
    </div>
    <div class="rules-block">
      <h3>Three Game Modes</h3>
      <ul>
        <li><strong>Daily Edition</strong> (<em>Laugh Lines</em>-inspired): Everyone gets the same 1 anchor card and 5 mystery ads each day. Score up to 5/5 and share your spoiler-free grid.</li>
        <li><strong>Timeline Classic</strong> (<em>Timeline</em> board-game rules): Start with 5 cards in your hand. Play whichever card you choose! A correct placement puts it on the timeline; a miss discards it and draws a replacement penalty card. Empty your hand to win.</li>
        <li><strong>Endless Streak</strong> (<em>The Long Press</em>): Keep placing ads with 3 Press Passes (lives). How deep into the Sparta morgue file can you go?</li>
      </ul>
    </div>
    <div class="rules-block">
      <h3>Controls &amp; Shortcuts</h3>
      <ul>
        <li><strong>Click a slot</strong> on the timeline (or drag the clipping directly) and press <strong>Lock In Placement</strong>.</li>
        <li><strong>Click any clipping</strong> (or press <kbd>Z</kbd>) to open the high-res pan &amp; zoom magnifier.</li>
        <li>Keyboard: <kbd>&larr;</kbd> / <kbd>&rarr;</kbd> move slot &bull; <kbd>Enter</kbd> lock in / next &bull; <kbd>1</kbd>–<kbd>5</kbd> pick hand card &bull; <kbd>Esc</kbd> close modal.</li>
      </ul>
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
      <div class="stats-kpi"><div class="stats-kpi-val">${pct}%</div><div class="stats-kpi-lbl">Overall Accuracy</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${s.classicWins}</div><div class="stats-kpi-lbl">Classic Wins</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${s.endlessBest}</div><div class="stats-kpi-lbl">Endless Best</div></div>
      <div class="stats-kpi"><div class="stats-kpi-val">${store.discoveredIds.length}/${totalAds}</div><div class="stats-kpi-lbl">Morgue Found</div></div>
    </div>
    <div class="rules-block">
      <h3>Daily Edition Score Distribution</h3>
      <div class="dist-chart">${distRows}</div>
    </div>
  `;
}

export function renderArchiveDialog(bodyEl, ads, store, filterDecade, filterCat, { onFilterChange, onInspect }) {
  const discovered = new Set(store.discoveredIds);
  const decades = [...new Set(ads.map((a) => `${Math.floor(a.year / 10) * 10}s`))].sort();
  const categories = [...new Set(ads.map((a) => a.category))].sort();

  const filtered = ads.filter((ad) => {
    const dec = `${Math.floor(ad.year / 10) * 10}s`;
    if (filterDecade !== "all" && dec !== filterDecade) return false;
    if (filterCat !== "all" && ad.category !== filterCat) return false;
    return true;
  });

  const gridHtml = filtered
    .map((ad) => {
      if (!discovered.has(ad.id)) {
        return `
          <div class="archive-item is-locked">
            <span style="font-size:1.3rem" aria-hidden="true">&#128274;</span>
            <div class="archive-item-meta">Undiscovered Clipping</div>
            <div class="archive-item-meta">${esc(ad.category)}</div>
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
