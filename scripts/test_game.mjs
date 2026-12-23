// Automated unit tests for Sparta Ad Lines core engine (js/game.js).
import assert from "node:assert/strict";
import {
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

const mockAds = [
  1906, 1908, 1911, 1915, 1919, 1923, 1926, 1929,
  1932, 1936, 1939, 1943, 1947, 1951, 1955, 1959,
  1962, 1966, 1969, 1971, 1977, 1978,
].map((year, i) => ({
  id: `ad_${year}`,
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
  image: `assets/ads/ad_${year}.webp`,
}));

// 1. Daily determinism & distinct years
const d1 = createDailyState(mockAds, "2026-12-23");
const d2 = createDailyState(mockAds, "2026-12-23");
assert.equal(d1.timeline.length, 1);
assert.equal(d1.queue.length, DAILY_MYSTERY_COUNT);
assert.equal(d1.timeline[0].id, d2.timeline[0].id);
assert.deepEqual(d1.queue.map((c) => c.id), d2.queue.map((c) => c.id));
const dYears = new Set([d1.timeline[0].year, ...d1.queue.map((c) => c.year)]);
assert.equal(dYears.size, 1 + DAILY_MYSTERY_COUNT);

// Different date yields a different edition
const d3 = createDailyState(mockAds, "2026-12-24");
assert.notEqual(
  [d1.timeline[0].id, ...d1.queue.map((c) => c.id)].join(","),
  [d3.timeline[0].id, ...d3.queue.map((c) => c.id)].join(",")
);
assert.equal(d3.editionNumber, d1.editionNumber + 1);

// 2. Daily gameplay: mix of hits and misses, timeline stays sorted
let ds = d1;
for (let i = 0; i < DAILY_MYSTERY_COUNT; i++) {
  const trueSlot = findTrueInsertIndex(ds.timeline, ds.activeCard);
  const chosenSlot = i === 1 ? (trueSlot === 0 ? ds.timeline.length : 0) : trueSlot;
  ds = placeCard(ds, chosenSlot);
  assert.equal(ds.status, "revealing");
  assert.equal(ds.lastReveal.correct, i !== 1);
  // Timeline always sorted
  for (let j = 1; j < ds.timeline.length; j++) {
    assert.ok(ds.timeline[j - 1].year < ds.timeline[j].year, "timeline must stay strictly sorted");
  }
  ds = advanceTurn(ds);
}
assert.equal(ds.status, "finished");
assert.equal(ds.score, DAILY_MYSTERY_COUNT - 1);
assert.equal(ds.timeline.length, 1 + DAILY_MYSTERY_COUNT);
const share = formatShareText(ds);
assert.ok(share.includes("4/5"));
assert.ok(share.includes("🟩🟥🟩🟩🟩"));
assert.ok(share.includes("https://shangle.me/ad-lines/"));

// 3. Placement edge checks
const sampleTL = [{ year: 1920, sortKey: 19200101 }, { year: 1950, sortKey: 19500101 }];
assert.equal(isPlacementCorrect(sampleTL, { year: 1910, sortKey: 19100101 }, 0), true);
assert.equal(isPlacementCorrect(sampleTL, { year: 1910, sortKey: 19100101 }, 1), false);
assert.equal(isPlacementCorrect(sampleTL, { year: 1935, sortKey: 19350101 }, 1), true);
assert.equal(isPlacementCorrect(sampleTL, { year: 1970, sortKey: 19700101 }, 2), true);
assert.equal(isPlacementCorrect(sampleTL, { year: 1970, sortKey: 19700101 }, 1), false);

// 4. Timeline Classic: miss discards & draws penalty; hitting all clears hand and wins
let cs = createClassicState(mockAds, mulberry32(42));
assert.equal(cs.hand.length, CLASSIC_HAND_SIZE);
assert.equal(cs.timeline.length, 1);

// Select 3rd card in hand and place it WRONG intentionally
const thirdCard = cs.hand[2];
cs = selectHandCard(cs, thirdCard.id);
assert.equal(cs.activeCard.id, thirdCard.id);
const wrongSlot = findTrueInsertIndex(cs.timeline, thirdCard) === 0 ? cs.timeline.length : 0;
cs = placeCard(cs, wrongSlot, thirdCard.id);
assert.equal(cs.lastReveal.correct, false);
assert.equal(cs.discarded.length, 1);
assert.equal(cs.discarded[0].id, thirdCard.id);
assert.ok(cs.lastReveal.drawnReplacement !== null);
assert.equal(cs.hand.length, CLASSIC_HAND_SIZE, "penalty card keeps hand size same");
assert.equal(cs.timeline.length, 1, "missed card is NOT added to timeline in Classic");
cs = advanceTurn(cs);

// Now play every remaining card correctly to win
let safety = 0;
while (cs.status === "playing" && safety++ < 20) {
  const card = cs.activeCard;
  const slot = findTrueInsertIndex(cs.timeline, card);
  cs = placeCard(cs, slot, card.id);
  assert.equal(cs.lastReveal.correct, true);
  cs = advanceTurn(cs);
}
assert.equal(cs.status, "finished");
assert.equal(cs.won, true);
assert.equal(cs.hand.length, 0);
assert.equal(cs.turnsTaken, CLASSIC_HAND_SIZE + 1);

// 5. Endless Streak: loses after 3 misses
let es = createEndlessState(mockAds, mulberry32(99));
assert.equal(es.lives, ENDLESS_LIVES);
// 2 hits
for (let i = 0; i < 2; i++) {
  const slot = findTrueInsertIndex(es.timeline, es.activeCard);
  es = advanceTurn(placeCard(es, slot));
}
assert.equal(es.score, 2);
assert.equal(es.lives, ENDLESS_LIVES);
// 3 misses
for (let i = 0; i < ENDLESS_LIVES; i++) {
  const trueSlot = findTrueInsertIndex(es.timeline, es.activeCard);
  const badSlot = trueSlot === 0 ? es.timeline.length : 0;
  es = advanceTurn(placeCard(es, badSlot));
}
assert.equal(es.status, "finished");
assert.equal(es.lives, 0);
assert.equal(es.score, 2);

console.log("ALL GAME ENGINE TESTS PASSED.");
