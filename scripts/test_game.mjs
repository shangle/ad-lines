// Automated unit tests for Sparta Ad Lines core engine (js/game.js) & catalog decoder (js/catalog.js).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeCatalog } from "../js/catalog.js";
import {
  CARD_W,
  computeRestingLayout,
  computeActiveLayout,
  hitTestInsertionIndex,
} from "../js/timeline-engine.js";
import {
  DECKS,
  getDeckMeta,
  filterByDeck,
  createDailyState,
  createClassicState,
  createEndlessState,
  selectHandCard,
  placeCard,
  advanceTurn,
  findTrueInsertIndex,
  isPlacementCorrect,
  formatShareText,
  mulberry32,
  DAILY_MYSTERY_COUNT,
  CLASSIC_HAND_SIZE,
  ENDLESS_LIVES,
} from "../js/game.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const catalogPath = path.resolve(__dirname, "../data/catalog.json");

// 0. Real encoded catalog round-trip, multi-deck coverage & anti-spoiler checks
const envelope = JSON.parse(fs.readFileSync(catalogPath, "utf-8"));
const realAds = decodeCatalog(envelope);
assert.ok(realAds.length >= 95, `Expected >=95 real items, got ${realAds.length}`);
const validDecks = new Set(["ads", "sports", "milestones", "town"]);
for (const ad of realAds) {
  assert.ok(!/(18|19)\d\d/.test(ad.id), `Card ID leaks year: ${ad.id}`);
  assert.ok(!/(18|19)\d\d/.test(ad.image), `Image path leaks year: ${ad.image}`);
  assert.match(ad.image, /^assets\/ads\/[0-9a-f]{10}\.webp$/);
  assert.ok(validDecks.has(ad.deck), `Invalid deck: ${ad.deck}`);
}
const yearSeq = realAds.map((a) => a.year);
assert.notDeepEqual(yearSeq, [...yearSeq].sort((a, b) => a - b), "Catalog must be shuffled");

// 0b. Multi-deck engine checks against real catalog
assert.equal(DECKS.length, 5);
for (const dk of DECKS) {
  const meta = getDeckMeta(dk.id);
  assert.equal(meta.id, dk.id);
  const subset = filterByDeck(realAds, dk.id);
  assert.ok(subset.length >= 15, `Deck ${dk.id} too small: ${subset.length}`);
  const dd1 = createDailyState(realAds, "2026-12-25", dk.id);
  const dd2 = createDailyState(realAds, "2026-12-25", dk.id);
  assert.equal(dd1.deckId, dk.id);
  assert.equal(dd1.timeline[0].id, dd2.timeline[0].id, `Daily anchor determinism failed for ${dk.id}`);
  assert.deepEqual(dd1.queue.map((c) => c.id), dd2.queue.map((c) => c.id));
  const dyrs = new Set([dd1.timeline[0].year, ...dd1.queue.map((c) => c.year)]);
  assert.equal(dyrs.size, 1 + dd1.totalTurns, `Distinct years required for ${dk.id}`);
  if (dk.id !== "all") {
    assert.ok([dd1.timeline[0], ...dd1.queue].every((c) => c.deck === dk.id), `All cards in ${dk.id} must match deck`);
  } else {
    const deckSpread = new Set([dd1.timeline[0], ...dd1.queue].map((c) => c.deck));
    assert.ok(deckSpread.size >= 3, `All Sparta Daily should span >=3 collections, got ${[...deckSpread]}`);
  }
  const dc = createClassicState(realAds, mulberry32(7), dk.id);
  assert.equal(dc.hand.length, CLASSIC_HAND_SIZE);
  const de = createEndlessState(realAds, mulberry32(11), dk.id);
  assert.equal(de.lives, ENDLESS_LIVES);
}

const mockAds = [
  1906, 1908, 1911, 1915, 1919, 1923, 1926, 1929,
  1932, 1936, 1939, 1943, 1947, 1951, 1955, 1959,
  1962, 1966, 1969, 1971, 1977, 1978,
].map((year, i) => ({
  id: `c_mock_${i}`,
  year,
  month: (i % 12) + 1,
  sortKey: year * 10000 + ((i % 12) + 1) * 100 + 1,
  title: `Ad ${year}`,
  advertiser: `Merchant ${year}`,
  category: "Groceries & Food",
  dateDisplay: `${year}`,
  newspaper: year >= 1977 ? "North Kent Leader" : "The Sentinel Leader",
  page: 2,
  sourceUrl: `https://spartahistory.org/newspaper_splits/test/${year}.pdf`,
  clueNote: `Clue for ${year}`,
  image: `assets/ads/000000000${i % 10}.webp`,
}));

// 1. Daily determinism, anchorId & distinct years
const d1 = createDailyState(mockAds, "2026-12-23");
const d2 = createDailyState(mockAds, "2026-12-23");
assert.equal(d1.timeline.length, 1);
assert.equal(d1.anchorId, d1.timeline[0].id);
assert.equal(d1.queue.length, DAILY_MYSTERY_COUNT);
assert.equal(d1.timeline[0].id, d2.timeline[0].id);
assert.deepEqual(d1.queue.map((c) => c.id), d2.queue.map((c) => c.id));
const dYears = new Set([d1.timeline[0].year, ...d1.queue.map((c) => c.year)]);
assert.equal(dYears.size, 1 + DAILY_MYSTERY_COUNT);

const d3 = createDailyState(mockAds, "2026-12-24");
assert.notEqual(
  [d1.timeline[0].id, ...d1.queue.map((c) => c.id)].join(","),
  [d3.timeline[0].id, ...d3.queue.map((c) => c.id)].join(",")
);
assert.equal(d3.editionNumber, d1.editionNumber + 1);

// 2. Daily gameplay + offByYears / offDirection checks
let ds = d1;
for (let i = 0; i < DAILY_MYSTERY_COUNT; i++) {
  const trueSlot = findTrueInsertIndex(ds.timeline, ds.activeCard);
  const chosenSlot = i === 1 ? (trueSlot === 0 ? ds.timeline.length : 0) : trueSlot;
  ds = placeCard(ds, chosenSlot);
  assert.equal(ds.status, "revealing");
  assert.equal(ds.lastReveal.correct, i !== 1);
  if (i === 1) {
    assert.ok(ds.lastReveal.offByYears > 0, "Miss should report positive offByYears");
    assert.ok(["earlier", "later"].includes(ds.lastReveal.offDirection));
  } else {
    assert.equal(ds.lastReveal.offByYears, null);
    assert.equal(ds.lastReveal.offDirection, null);
  }
  for (let j = 1; j < ds.timeline.length; j++) {
    assert.ok(ds.timeline[j - 1].year < ds.timeline[j].year, "timeline must stay strictly sorted");
  }
  ds = advanceTurn(ds);
}
assert.equal(ds.status, "finished");
assert.equal(ds.score, DAILY_MYSTERY_COUNT - 1);
const share = formatShareText(ds);
assert.ok(share.includes("4/5"));
assert.ok(share.includes("🟩🟥🟩🟩🟩"));

// 3. Explicit earlier/later offByYears direction checks
const baseTL = [{ id: "a", year: 1940, sortKey: 19400101 }];
const fakeStateEarly = {
  mode: "daily", status: "playing", timeline: baseTL,
  activeCard: { id: "e", year: 1922, sortKey: 19220101 },
  queue: [{ id: "e", year: 1922, sortKey: 19220101 }],
  hand: [], deck: [], discarded: [], results: [], score: 0,
  turnsTaken: 0, streak: 0, lives: null, history: [],
};
const revEarly = placeCard(fakeStateEarly, 1).lastReveal;
assert.equal(revEarly.correct, false);
assert.equal(revEarly.offByYears, 18);
assert.equal(revEarly.offDirection, "earlier");

const fakeStateLate = {
  ...fakeStateEarly,
  activeCard: { id: "l", year: 1955, sortKey: 19550101 },
  queue: [{ id: "l", year: 1955, sortKey: 19550101 }],
};
const revLate = placeCard(fakeStateLate, 0).lastReveal;
assert.equal(revLate.correct, false);
assert.equal(revLate.offByYears, 15);
assert.equal(revLate.offDirection, "later");

// 4. Placement edge checks
const sampleTL = [{ year: 1920, sortKey: 19200101 }, { year: 1950, sortKey: 19500101 }];
assert.equal(isPlacementCorrect(sampleTL, { year: 1910, sortKey: 19100101 }, 0), true);
assert.equal(isPlacementCorrect(sampleTL, { year: 1935, sortKey: 19350101 }, 1), true);
assert.equal(isPlacementCorrect(sampleTL, { year: 1970, sortKey: 19700101 }, 2), true);

// 5. Timeline Classic
let cs = createClassicState(mockAds, mulberry32(42));
assert.equal(cs.hand.length, CLASSIC_HAND_SIZE);
assert.equal(cs.anchorId, cs.timeline[0].id);
const thirdCard = cs.hand[2];
cs = selectHandCard(cs, thirdCard.id);
const wrongSlot = findTrueInsertIndex(cs.timeline, thirdCard) === 0 ? cs.timeline.length : 0;
cs = placeCard(cs, wrongSlot, thirdCard.id);
assert.equal(cs.lastReveal.correct, false);
assert.equal(cs.discarded.length, 1);
assert.equal(cs.hand.length, CLASSIC_HAND_SIZE);
cs = advanceTurn(cs);

let safety = 0;
while (cs.status === "playing" && safety++ < 20) {
  const card = cs.activeCard;
  cs = advanceTurn(placeCard(cs, findTrueInsertIndex(cs.timeline, card), card.id));
}
assert.equal(cs.status, "finished");
assert.equal(cs.won, true);

// 6. Endless Streak
let es = createEndlessState(mockAds, mulberry32(99));
assert.equal(es.lives, ENDLESS_LIVES);
assert.equal(es.anchorId, es.timeline[0].id);
for (let i = 0; i < 2; i++) {
  es = advanceTurn(placeCard(es, findTrueInsertIndex(es.timeline, es.activeCard)));
}
for (let i = 0; i < ENDLESS_LIVES; i++) {
  const ts = findTrueInsertIndex(es.timeline, es.activeCard);
  es = advanceTurn(placeCard(es, ts === 0 ? es.timeline.length : 0));
}
assert.equal(es.status, "finished");
assert.equal(es.lives, 0);
assert.equal(es.score, 2);

// 7. Timeline Engine: Auto-Fit (1, 7, 12 cards), Zero-Jitter hit test, Book Wedge & Neighbor Zoom
for (const count of [1, 7, 12]) {
  const cards = mockAds.slice(0, count);
  for (const [w, h] of [[1280, 468], [390, 466]]) {
    const rest = computeRestingLayout(cards, w, h);
    assert.equal(rest.cards.length, count);
    // Centers strictly increasing -> zero jitter hit test
    for (let i = 1; i < rest.cards.length; i++) {
      assert.ok(rest.cards[i].x > rest.cards[i - 1].x, `Resting centers must ascend (${count} @ ${w}x${h})`);
    }
    assert.equal(hitTestInsertionIndex(rest.cards, -50), 0);
    assert.equal(hitTestInsertionIndex(rest.cards, w + 50), count);
    if (count >= 2) {
      const mid = (rest.cards[0].x + rest.cards[1].x) / 2;
      assert.equal(hitTestInsertionIndex(rest.cards, mid - 1), 1);
      assert.equal(hitTestInsertionIndex(rest.cards, rest.cards[0].x - 1), 0);
    }

    // Active PENDING_CONFIRM layout at start, middle, end must keep frame inside stage bounds
    for (const gap of [0, Math.floor(count / 2), count]) {
      const act = computeActiveLayout(cards, w, h, gap, "pending");
      assert.ok(act.pocketX - act.frameW / 2 >= 0, `Frame clipped left (${count} @ ${w}x${h} gap=${gap})`);
      assert.ok(act.pocketX + act.frameW / 2 <= w + 0.5, `Frame clipped right (${count} @ ${w}x${h} gap=${gap})`);
      assert.ok(act.pocketY - act.frameH / 2 >= 0, `Frame clipped top (${count} @ ${w}x${h} gap=${gap})`);
      assert.ok(act.pocketY + act.frameH / 2 <= h + 0.5, `Frame clipped bottom (${count} @ ${w}x${h} gap=${gap})`);
      // Immediate neighbor tilts outward like parting books
      if (gap > 0) assert.equal(act.cards[gap - 1].rotate, -7.5);
      if (gap < count) assert.equal(act.cards[gap].rotate, 7.5);
    }
  }
}
// Neighbor zoom activates when dense (7 cards @ 1280 -> scaleUsed < 0.88 or 12 cards @ 1280)
const dense12 = computeActiveLayout(mockAds.slice(0, 12), 1280, 468, 6, "pending");
assert.ok(dense12.scaleUsed < 0.88, "12 cards should compress below 0.88");
assert.ok(dense12.cards[5].scale > dense12.cards[0].scale, "Left wedge neighbor should zoom above far cards");
assert.ok(dense12.cards[6].scale > dense12.cards[11].scale, "Right wedge neighbor should zoom above far cards");
assert.ok(dense12.cards[5].isNeighbor && dense12.cards[6].isNeighbor);
assert.ok(CARD_W > 0);

console.log(`ALL GAME ENGINE, MULTI-DECK, CATALOG & TIMELINE PHYSICS TESTS PASSED (${realAds.length} obfuscated items verified).`);
