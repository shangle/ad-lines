// Pure, DOM-free game engine for Sparta Lines.
// Supports five archival collections across three modes:
//   - daily: Deterministic daily edition (1 anchor + 5 mystery clippings, Laugh Lines style)
//   - classic: Timeline board game rules (1 anchor + 5-card hand, discard + draw penalty on miss)
//   - endless: The Long Press (1 anchor + 3 Press Passes / lives, play through deck)

export const DAILY_EPOCH = "2026-12-23";
export const DAILY_MYSTERY_COUNT = 5;
export const CLASSIC_HAND_SIZE = 5;
export const ENDLESS_LIVES = 3;

export const DECKS = [
  {
    id: "all",
    label: "All Sparta History",
    shortLabel: "All Sparta",
    prompt: "When in Sparta history?",
    tagline: "Ads, sports, weddings, babies & town life (1882–1978)",
  },
  {
    id: "ads",
    label: "Vintage Ads",
    shortLabel: "Vintage Ads",
    prompt: "When did this ad run?",
    tagline: "Main Street merchants & classic display ads",
  },
  {
    id: "sports",
    label: "Sparta Spartans & Sports",
    shortLabel: "Sparta Sports",
    prompt: "When was this sports moment?",
    tagline: "Varsity teams, sports stars & local leagues",
  },
  {
    id: "milestones",
    label: "Weddings, Babies & Milestones",
    shortLabel: "Milestones",
    prompt: "When was this milestone?",
    tagline: "Bridal portraits, anniversaries, births & tributes",
  },
  {
    id: "town",
    label: "Town Life & Community",
    shortLabel: "Town Life",
    prompt: "When was this captured?",
    tagline: "Schools, Main Street, orchards & Sparta neighbors",
  },
];

export function getDeckMeta(deckId = "all") {
  return DECKS.find((d) => d.id === deckId) || DECKS[0];
}

export function filterByDeck(cards, deckId = "all") {
  if (!Array.isArray(cards)) return [];
  if (!deckId || deckId === "all") return cards.slice();
  return cards.filter((c) => (c.deck || "ads") === deckId);
}

export function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getEditionNumber(dateKey = getLocalDateKey()) {
  const parse = (k) => {
    const [y, m, d] = k.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const diffDays = Math.floor((parse(dateKey) - parse(DAILY_EPOCH)) / 86_400_000);
  return Math.max(1, diffDays + 1);
}

// Hash string -> 32-bit unsigned seed
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Mulberry32 deterministic PRNG
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleWithRng(arr, rng = Math.random) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function compareAds(a, b) {
  if (a.year !== b.year) return a.year - b.year;
  return (a.sortKey ?? a.year * 10000) - (b.sortKey ?? b.year * 10000);
}

export function findTrueInsertIndex(timeline, card) {
  for (let i = 0; i < timeline.length; i++) {
    if (compareAds(card, timeline[i]) < 0) {
      return i;
    }
  }
  return timeline.length;
}

export function isPlacementCorrect(timeline, card, slotIndex) {
  if (slotIndex < 0 || slotIndex > timeline.length) return false;
  const left = slotIndex > 0 ? timeline[slotIndex - 1] : null;
  const right = slotIndex < timeline.length ? timeline[slotIndex] : null;
  if (left && compareAds(card, left) < 0) return false;
  if (right && compareAds(card, right) > 0) return false;
  return true;
}

export function getSlotWindowLabel(timeline, slotIndex) {
  if (!timeline.length) return "Any Year";
  if (slotIndex <= 0) return `Before ${timeline[0].year}`;
  if (slotIndex >= timeline.length) return `After ${timeline[timeline.length - 1].year}`;
  const leftY = timeline[slotIndex - 1].year;
  const rightY = timeline[slotIndex].year;
  return leftY === rightY ? `${leftY}` : `${leftY} – ${rightY}`;
}

/**
 * Select `count` cards with distinct years, balanced across decades (and decks when requested).
 */
export function selectDistinctYearCards(
  ads,
  count,
  rng = Math.random,
  preferDecadeSpread = true,
  preferDeckSpread = false
) {
  if (!Array.isArray(ads) || ads.length === 0) return [];
  const shuffled = shuffleWithRng(ads, rng);

  if (!preferDecadeSpread && !preferDeckSpread) {
    const out = [];
    const usedYears = new Set();
    for (const ad of shuffled) {
      if (usedYears.has(ad.year)) continue;
      usedYears.add(ad.year);
      out.push(ad);
      if (out.length === count) break;
    }
    return out;
  }

  const picked = [];
  const usedYears = new Set();
  const usedDecades = new Set();

  // Optional pass 0: cover distinct archival decks first so "All Sparta" Daily feels like a tour
  if (preferDeckSpread) {
    const byDeck = new Map();
    for (const ad of shuffled) {
      const dk = ad.deck || "ads";
      if (!byDeck.has(dk)) byDeck.set(dk, []);
      byDeck.get(dk).push(ad);
    }
    const deckKeys = shuffleWithRng([...byDeck.keys()], rng);
    for (const dk of deckKeys) {
      if (picked.length >= count) break;
      const bucket = byDeck.get(dk);
      // Prefer a card from an unused decade as well as an unused year
      const cand =
        bucket.find((a) => !usedYears.has(a.year) && !usedDecades.has(Math.floor(a.year / 10) * 10)) ||
        bucket.find((a) => !usedYears.has(a.year));
      if (cand) {
        picked.push(cand);
        usedYears.add(cand.year);
        usedDecades.add(Math.floor(cand.year / 10) * 10);
      }
    }
  }

  // Group remaining shuffled ads by decade
  if (preferDecadeSpread && picked.length < count) {
    const byDecade = new Map();
    for (const ad of shuffled) {
      const dec = Math.floor(ad.year / 10) * 10;
      if (!byDecade.has(dec)) byDecade.set(dec, []);
      byDecade.get(dec).push(ad);
    }

    const decades = shuffleWithRng([...byDecade.keys()], rng);
    for (const dec of decades) {
      if (picked.length >= count) break;
      if (usedDecades.has(dec)) continue;
      const bucket = byDecade.get(dec);
      const candidate = bucket.find((a) => !usedYears.has(a.year));
      if (candidate) {
        picked.push(candidate);
        usedYears.add(candidate.year);
        usedDecades.add(dec);
      }
    }
  }

  // Fill any remainder randomly from unused years
  if (picked.length < count) {
    for (const ad of shuffled) {
      if (picked.length >= count) break;
      if (!usedYears.has(ad.year)) {
        picked.push(ad);
        usedYears.add(ad.year);
      }
    }
  }

  return shuffleWithRng(picked, rng);
}

/**
 * Create a new Daily Edition game state (deterministic by dateKey & deckId).
 */
export function createDailyState(ads, dateKey = getLocalDateKey(), deckId = "all") {
  const pool = filterByDeck(ads, deckId);
  const activePool = pool.length >= 2 ? pool : ads;
  const seedKey = deckId === "all"
    ? `sparta-ad-lines-daily:${dateKey}`
    : `sparta-ad-lines-daily:${deckId}:${dateKey}`;
  const rng = mulberry32(hashString(seedKey));
  const totalCards = Math.min(1 + DAILY_MYSTERY_COUNT, new Set(activePool.map((c) => c.year)).size);
  const selected = selectDistinctYearCards(activePool, totalCards, rng, true, deckId === "all");

  // Pick a balanced middle-ish anchor so the player gets both earlier & later slots quickly
  const sorted = selected.slice().sort(compareAds);
  const anchorIdx = Math.floor(sorted.length / 2);
  const anchor = sorted[anchorIdx];
  const remaining = selected.filter((c) => c.id !== anchor.id);

  return {
    mode: "daily",
    deckId,
    dateKey,
    editionNumber: getEditionNumber(dateKey),
    anchorId: anchor.id,
    timeline: [anchor],
    queue: remaining,
    activeCard: remaining[0] ?? null,
    hand: [],
    deck: [],
    discarded: [],
    results: [], // 'hit' | 'miss'
    score: 0,
    totalTurns: remaining.length,
    turnsTaken: 0,
    streak: 0,
    lives: null,
    maxLives: null,
    status: remaining.length > 0 ? "playing" : "finished",
    won: null,
    lastReveal: null,
    history: [], // detailed per-turn log
  };
}

/**
 * Create a new Timeline Classic game state.
 */
export function createClassicState(ads, rng = Math.random, deckId = "all") {
  const pool = filterByDeck(ads, deckId);
  const activePool = pool.length >= 2 ? pool : ads;
  // Build distinct-year deck so placement is always crisp and unambiguous
  const distinctDeck = selectDistinctYearCards(activePool, activePool.length, rng, false, false);
  // Pick a mid-span anchor if available
  const sorted = distinctDeck.slice().sort(compareAds);
  const anchorPool = sorted.slice(
    Math.floor(sorted.length * 0.25),
    Math.max(Math.floor(sorted.length * 0.75), 1)
  );
  const anchor = anchorPool[Math.floor(rng() * anchorPool.length)] || sorted[0];
  const remaining = distinctDeck.filter((c) => c.id !== anchor.id);
  const hand = remaining.slice(0, Math.min(CLASSIC_HAND_SIZE, remaining.length));
  const deck = remaining.slice(hand.length);

  return {
    mode: "classic",
    deckId,
    dateKey: null,
    editionNumber: null,
    anchorId: anchor.id,
    timeline: [anchor],
    queue: [],
    hand,
    deck,
    discarded: [],
    activeCard: hand[0] ?? null,
    results: [],
    score: 0,
    totalTurns: null,
    turnsTaken: 0,
    streak: 0,
    lives: null,
    maxLives: null,
    status: hand.length > 0 ? "playing" : "finished",
    won: null,
    lastReveal: null,
    history: [],
  };
}

/**
 * Create a new Endless Streak ("The Long Press") game state.
 */
export function createEndlessState(ads, rng = Math.random, deckId = "all") {
  const pool = filterByDeck(ads, deckId);
  const activePool = pool.length >= 2 ? pool : ads;
  const distinctDeck = selectDistinctYearCards(activePool, activePool.length, rng, false, false);
  const sorted = distinctDeck.slice().sort(compareAds);
  const anchorPool = sorted.slice(
    Math.floor(sorted.length * 0.25),
    Math.max(Math.floor(sorted.length * 0.75), 1)
  );
  const anchor = anchorPool[Math.floor(rng() * anchorPool.length)] || sorted[0];
  const queue = distinctDeck.filter((c) => c.id !== anchor.id);

  return {
    mode: "endless",
    deckId,
    dateKey: null,
    editionNumber: null,
    anchorId: anchor.id,
    timeline: [anchor],
    queue,
    hand: [],
    deck: [],
    discarded: [],
    activeCard: queue[0] ?? null,
    results: [],
    score: 0,
    totalTurns: null,
    turnsTaken: 0,
    streak: 0,
    lives: ENDLESS_LIVES,
    maxLives: ENDLESS_LIVES,
    status: queue.length > 0 ? "playing" : "finished",
    won: null,
    lastReveal: null,
    history: [],
  };
}

/**
 * Select a card in the player's hand (Timeline Classic only).
 */
export function selectHandCard(state, cardId) {
  if (state.mode !== "classic" || state.status !== "playing") return state;
  const card = state.hand.find((c) => c.id === cardId);
  if (!card) return state;
  return { ...state, activeCard: card };
}

/**
 * Submit a placement decision for `cardId` (or `state.activeCard`) at `slotIndex`.
 * Returns a new state object with `lastReveal` populated.
 * Call `advanceTurn(state)` after the player dismisses the reveal banner.
 */
export function placeCard(state, slotIndex, cardId = null) {
  if (state.status !== "playing") return state;
  const targetId = cardId ?? state.activeCard?.id;
  if (!targetId) return state;

  let card = null;
  if (state.mode === "classic") {
    card = state.hand.find((c) => c.id === targetId) ?? null;
  } else {
    card = state.activeCard && state.activeCard.id === targetId ? state.activeCard : null;
  }
  if (!card) return state;

  const clampedSlot = Math.max(0, Math.min(state.timeline.length, slotIndex));
  const correct = isPlacementCorrect(state.timeline, card, clampedSlot);
  const trueIndex = findTrueInsertIndex(state.timeline, card);
  const chosenWindow = getSlotWindowLabel(state.timeline, clampedSlot);
  const trueWindow = getSlotWindowLabel(state.timeline, trueIndex);

  let offByYears = null;
  let offDirection = null;
  if (!correct) {
    const left = clampedSlot > 0 ? state.timeline[clampedSlot - 1] : null;
    const right = clampedSlot < state.timeline.length ? state.timeline[clampedSlot] : null;
    if (left && compareAds(card, left) < 0) {
      offByYears = Math.max(0, left.year - card.year);
      offDirection = "earlier";
    } else if (right && compareAds(card, right) > 0) {
      offByYears = Math.max(0, card.year - right.year);
      offDirection = "later";
    } else {
      offByYears = 0;
      offDirection = "same";
    }
  }

  const nextTimeline = state.timeline.slice();
  const nextResults = state.results.concat(correct ? "hit" : "miss");
  const nextTurns = state.turnsTaken + 1;
  let nextScore = state.score + (correct ? 1 : 0);
  let nextStreak = correct ? state.streak + 1 : 0;
  let nextLives = state.lives;
  let nextQueue = state.queue.slice();
  let nextHand = state.hand.slice();
  let nextDeck = state.deck.slice();
  let nextDiscarded = state.discarded.slice();
  let drawnReplacement = null;
  let insertedOnTimeline = false;

  if (state.mode === "daily" || state.mode === "endless") {
    // Always insert card at its true chronological position so the player learns
    // and the timeline stays strictly sorted for future turns.
    nextTimeline.splice(trueIndex, 0, card);
    insertedOnTimeline = true;
    nextQueue = nextQueue.slice(1);
    if (state.mode === "endless" && !correct) {
      nextLives = Math.max(0, (state.lives ?? ENDLESS_LIVES) - 1);
    }
  } else if (state.mode === "classic") {
    const handIdx = nextHand.findIndex((c) => c.id === card.id);
    if (handIdx >= 0) nextHand.splice(handIdx, 1);

    if (correct) {
      nextTimeline.splice(trueIndex, 0, card);
      insertedOnTimeline = true;
    } else {
      nextDiscarded.push(card);
      if (nextDeck.length > 0) {
        drawnReplacement = nextDeck.shift();
        nextHand.push(drawnReplacement);
      }
    }
  }

  const reveal = {
    card,
    correct,
    chosenSlot: clampedSlot,
    chosenWindow,
    trueIndex,
    trueWindow,
    offByYears,
    offDirection,
    insertedOnTimeline,
    drawnReplacement,
    turnNumber: nextTurns,
  };

  const nextHistory = state.history.concat({
    cardId: card.id,
    year: card.year,
    correct,
    chosenWindow,
    trueWindow,
  });

  // Keep state in "revealing" phase until player clicks Next / Continue
  return {
    ...state,
    timeline: nextTimeline,
    queue: nextQueue,
    hand: nextHand,
    deck: nextDeck,
    discarded: nextDiscarded,
    activeCard: card,
    results: nextResults,
    score: nextScore,
    turnsTaken: nextTurns,
    streak: nextStreak,
    lives: nextLives,
    status: "revealing",
    lastReveal: reveal,
    history: nextHistory,
  };
}

/**
 * Advance from "revealing" into either the next turn ("playing") or "finished".
 */
export function advanceTurn(state) {
  if (state.status !== "revealing") return state;

  if (state.mode === "daily") {
    if (state.queue.length === 0) {
      return {
        ...state,
        activeCard: null,
        status: "finished",
        won: state.score === state.totalTurns,
      };
    }
    return {
      ...state,
      activeCard: state.queue[0],
      status: "playing",
    };
  }

  if (state.mode === "endless") {
    if ((state.lives ?? 0) <= 0 || state.queue.length === 0) {
      return {
        ...state,
        activeCard: null,
        status: "finished",
        won: state.queue.length === 0 && (state.lives ?? 0) > 0,
      };
    }
    return {
      ...state,
      activeCard: state.queue[0],
      status: "playing",
    };
  }

  if (state.mode === "classic") {
    if (state.hand.length === 0) {
      return {
        ...state,
        activeCard: null,
        status: "finished",
        won: true,
      };
    }
    return {
      ...state,
      activeCard: state.hand[0],
      status: "playing",
    };
  }

  return state;
}

export function formatShareText(state, baseUrl = "https://shangle.me/ad-lines/") {
  const squares = state.results.map((r) => (r === "hit" ? "🟩" : "🟥")).join("");
  const deckMeta = getDeckMeta(state.deckId || "all");
  const noun = state.deckId === "ads" ? "vintage ads" : "Sparta clippings";
  if (state.mode === "daily") {
    const accuracy = state.totalTurns ? `${state.score}/${state.totalTurns}` : `${state.score}`;
    return [
      `📰 Sparta Lines — Daily #${state.editionNumber} • ${deckMeta.shortLabel} (${state.dateKey})`,
      `Score: ${accuracy}  ${squares}`,
      baseUrl,
    ].join("\n");
  }
  if (state.mode === "classic") {
    const pct = state.turnsTaken ? Math.round((state.score / state.turnsTaken) * 100) : 0;
    return [
      `📰 Sparta Lines — Timeline Classic • ${deckMeta.shortLabel}`,
      `Cleared hand in ${state.turnsTaken} turns (${pct}% accurate)`,
      squares,
      baseUrl,
    ].join("\n");
  }
  return [
    `📰 Sparta Lines — The Long Press • ${deckMeta.shortLabel}`,
    `Placed ${state.score} ${noun} on the timeline!`,
    squares,
    baseUrl,
  ].join("\n");
}
