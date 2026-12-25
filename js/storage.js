// localStorage persistence for Sparta Lines.

const STORAGE_KEY = "sparta_ad_lines_v2";

function defaultData() {
  return {
    soundEnabled: true,
    seenIntro: false,
    selectedDeck: "all",
    stats: {
      dailyPlayed: 0,
      dailyPerfect: 0,
      dailyStreak: 0,
      dailyMaxStreak: 0,
      lastDailyCompleted: null,
      dailyScoreDist: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      classicWins: 0,
      classicBestTurns: null,
      endlessBest: 0,
      totalCorrect: 0,
      totalAttempts: 0,
    },
    discoveredIds: [],
    dailySessions: {}, // keyed by YYYY-MM-DD (for 'all') or YYYY-MM-DD:<deckId>
  };
}

export function dailySessionKey(dateKey, deckId = "all") {
  return !deckId || deckId === "all" ? dateKey : `${dateKey}:${deckId}`;
}

export function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultData();
    const parsed = JSON.parse(raw);
    const base = defaultData();
    return {
      ...base,
      ...parsed,
      stats: {
        ...base.stats,
        ...(parsed.stats || {}),
        dailyScoreDist: {
          ...base.stats.dailyScoreDist,
          ...(parsed.stats?.dailyScoreDist || {}),
        },
      },
      discoveredIds: Array.isArray(parsed.discoveredIds) ? parsed.discoveredIds : [],
      dailySessions: parsed.dailySessions && typeof parsed.dailySessions === "object" ? parsed.dailySessions : {},
    };
  } catch {
    return defaultData();
  }
}

export function saveStore(data) {
  try {
    // Keep only the most recent 30 daily sessions so storage stays tiny
    const keys = Object.keys(data.dailySessions || {}).sort();
    if (keys.length > 30) {
      for (const k of keys.slice(0, keys.length - 30)) {
        delete data.dailySessions[k];
      }
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage quota or private mode — fail gracefully
  }
}

export function markDiscovered(store, cardIds) {
  const set = new Set(store.discoveredIds);
  let changed = false;
  for (const id of cardIds) {
    if (id && !set.has(id)) {
      set.add(id);
      changed = true;
    }
  }
  if (changed) {
    store.discoveredIds = [...set];
    saveStore(store);
  }
}

function prevDateKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function serializeDailyState(state) {
  return {
    deckId: state.deckId || "all",
    dateKey: state.dateKey,
    editionNumber: state.editionNumber,
    anchorId: state.anchorId ?? null,
    timelineIds: state.timeline.map((c) => c.id),
    queueIds: state.queue.map((c) => c.id),
    activeCardId: state.activeCard?.id ?? null,
    results: state.results.slice(),
    score: state.score,
    totalTurns: state.totalTurns,
    turnsTaken: state.turnsTaken,
    streak: state.streak,
    status: state.status,
    won: state.won,
    history: state.history.slice(),
    lastRevealCardId: state.lastReveal?.card?.id ?? null,
    lastReveal: state.lastReveal
      ? {
          correct: state.lastReveal.correct,
          chosenSlot: state.lastReveal.chosenSlot,
          chosenWindow: state.lastReveal.chosenWindow,
          trueIndex: state.lastReveal.trueIndex,
          trueWindow: state.lastReveal.trueWindow,
          offByYears: state.lastReveal.offByYears ?? null,
          offDirection: state.lastReveal.offDirection ?? null,
          insertedOnTimeline: state.lastReveal.insertedOnTimeline,
          turnNumber: state.lastReveal.turnNumber,
        }
      : null,
    countedInStats: Boolean(state._countedInStats),
  };
}

export function restoreDailyState(snap, adsById) {
  if (!snap || !snap.dateKey) return null;
  const timeline = (snap.timelineIds || []).map((id) => adsById.get(id)).filter(Boolean);
  const queue = (snap.queueIds || []).map((id) => adsById.get(id)).filter(Boolean);
  const activeCard = snap.activeCardId ? adsById.get(snap.activeCardId) || null : null;
  if (!timeline.length) return null;
  if (snap.status === "playing" && !activeCard) return null;

  let lastReveal = null;
  if (snap.lastReveal && snap.lastRevealCardId && adsById.has(snap.lastRevealCardId)) {
    lastReveal = {
      ...snap.lastReveal,
      offByYears: snap.lastReveal.offByYears ?? null,
      offDirection: snap.lastReveal.offDirection ?? null,
      card: adsById.get(snap.lastRevealCardId),
      drawnReplacement: null,
    };
  }

  return {
    mode: "daily",
    deckId: snap.deckId || "all",
    dateKey: snap.dateKey,
    editionNumber: snap.editionNumber,
    anchorId: snap.anchorId ?? timeline[0]?.id ?? null,
    timeline,
    queue,
    hand: [],
    deck: [],
    discarded: [],
    activeCard,
    results: snap.results || [],
    score: snap.score || 0,
    totalTurns: snap.totalTurns || 5,
    turnsTaken: snap.turnsTaken || 0,
    streak: snap.streak || 0,
    lives: null,
    maxLives: null,
    status: snap.status || "playing",
    won: snap.won ?? null,
    lastReveal,
    history: snap.history || [],
    _countedInStats: Boolean(snap.countedInStats),
  };
}

export function recordTurnStat(store, correct) {
  store.stats.totalAttempts += 1;
  if (correct) store.stats.totalCorrect += 1;
  saveStore(store);
}

export function recordDailyCompletion(store, state) {
  if (state.mode !== "daily" || state.status !== "finished") return;
  if (store.stats.lastDailyCompleted === state.dateKey) return;

  store.stats.dailyPlayed += 1;
  const key = String(Math.min(5, Math.max(0, state.score)));
  store.stats.dailyScoreDist[key] = (store.stats.dailyScoreDist[key] || 0) + 1;
  if (state.score === state.totalTurns) {
    store.stats.dailyPerfect += 1;
  }

  const yesterday = prevDateKey(state.dateKey);
  if (store.stats.lastDailyCompleted === yesterday) {
    store.stats.dailyStreak += 1;
  } else {
    store.stats.dailyStreak = 1;
  }
  if (store.stats.dailyStreak > store.stats.dailyMaxStreak) {
    store.stats.dailyMaxStreak = store.stats.dailyStreak;
  }
  store.stats.lastDailyCompleted = state.dateKey;
  saveStore(store);
}

export function recordClassicCompletion(store, state) {
  if (state.mode !== "classic" || state.status !== "finished" || !state.won) return;
  store.stats.classicWins += 1;
  if (store.stats.classicBestTurns === null || state.turnsTaken < store.stats.classicBestTurns) {
    store.stats.classicBestTurns = state.turnsTaken;
  }
  saveStore(store);
}

export function recordEndlessScore(store, score) {
  if (score > store.stats.endlessBest) {
    store.stats.endlessBest = score;
    saveStore(store);
  }
}
