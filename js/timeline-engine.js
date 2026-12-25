// Pure, DOM-free Auto-Fit Single Row + Book Wedge + Neighbor Zoom physics engine.
// Used by Sparta Ad Lines v3 for zero-jitter, 1..12+ card placement on desktop and mobile.

export const CARD_W = 156;
export const CARD_H = 212;
export const BASE_GAP = 14;
export const FRAME_PAD_X = 10; // left & right padding inside surrounding confirmation frame
export const FRAME_PAD_TOP = 24; // top badge ("PLACE HERE?") clearance above perched card
export const FRAME_PAD_BOTTOM = 56; // bottom button tray clearance below perched card

const STAGE_PAD_X = 16;
const STAGE_PAD_Y = 14;

/**
 * Compute uniform Auto-Fit single-row resting layout for all placed cards.
 * Returns { scaleUsed, gap, cards: [{ id, x, y, scale, rotate: 0 }] }
 * where (x, y) is the card CENTER in stage-local coordinates.
 */
export function computeRestingLayout(cards, stageW, stageH) {
  const n = cards.length;
  const safeW = Math.max(240, stageW || 800);
  const safeH = Math.max(180, stageH || 360);
  const centerY = safeH / 2;

  if (n === 0) {
    return { scaleUsed: 1, gap: BASE_GAP, cards: [] };
  }

  const availW = Math.max(160, safeW - STAGE_PAD_X * 2);
  const availH = Math.max(120, safeH - STAGE_PAD_Y * 2 - 14); // leave breathing room for edge labels

  const rawUnitW = n * CARD_W + Math.max(0, n - 1) * BASE_GAP;
  const scaleW = availW / rawUnitW;
  const scaleH = availH / CARD_H;

  // Desktop min ~0.40; narrow viewports (<640px) flex smoothly below 0.40 if needed for 9-12 cards
  const minFloor = safeW >= 640 ? 0.40 : 0.16;
  const scaleUsed = Math.max(minFloor, Math.min(1.0, Math.min(scaleW, scaleH)));
  const gap = Math.max(4, BASE_GAP * Math.max(scaleUsed, 0.45));
  const scaledW = CARD_W * scaleUsed;

  const totalW = n * scaledW + Math.max(0, n - 1) * gap;
  let cursorX = (safeW - totalW) / 2;

  const out = cards.map((card) => {
    const cx = cursorX + scaledW / 2;
    cursorX += scaledW + gap;
    return {
      id: card.id,
      x: cx,
      y: centerY,
      scale: scaleUsed,
      rotate: 0,
      isNeighbor: false,
      distance: 99,
    };
  });

  return { scaleUsed, gap, cards: out };
}

/**
 * Zero-jitter hit test: ALWAYS compare pointerLocalX against cached resting card centers.
 * Returns insertion index in [0 .. restingCards.length].
 */
export function hitTestInsertionIndex(restingCards, pointerLocalX) {
  for (let i = 0; i < restingCards.length; i++) {
    if (pointerLocalX < restingCards[i].x) {
      return i;
    }
  }
  return restingCards.length;
}

/**
 * Compute Book Wedge + Neighbor Zoom + Surrounding Confirmation Frame layout.
 * @param {Array} cards - placed timeline cards
 * @param {number} stageW - #sequence-stage width
 * @param {number} stageH - #sequence-stage height
 * @param {number} activeIndex - insertion gap index in [0 .. cards.length]
 * @param {'dragging'|'pending'} mode
 */
export function computeActiveLayout(cards, stageW, stageH, activeIndex, mode = "dragging") {
  const n = cards.length;
  const safeW = Math.max(240, stageW || 800);
  const safeH = Math.max(200, stageH || 360);
  const idx = Math.max(0, Math.min(n, activeIndex));
  const isPending = mode === "pending";

  const resting = computeRestingLayout(cards, safeW, safeH);
  const baseScale = resting.scaleUsed;
  const availW = Math.max(180, safeW - STAGE_PAD_X * 2);

  // Pending Readability Guarantee: keep perched card & buttons crisp and unobstructed
  const targetMinPending = safeW < 540 ? 0.78 : 0.88;
  let pendingScale = Math.min(1.02, Math.max(baseScale * 1.14, targetMinPending));

  // Vertical clamp so top badge + bottom action tray never clip outside #sequence-stage
  const maxVertPending = Math.max(0.45, (safeH - 18) / (CARD_H + FRAME_PAD_TOP + FRAME_PAD_BOTTOM));
  pendingScale = Math.min(pendingScale, maxVertPending);

  // Horizontal clamp on narrow screens so confirmation frame fits cleanly with flanking cards
  if (safeW < 540) {
    const maxHorizPending = Math.max(0.48, (safeW * 0.56 - FRAME_PAD_X * 2) / CARD_W);
    pendingScale = Math.min(pendingScale, maxHorizPending);
  } else {
    const maxHorizPending = Math.max(0.55, (safeW * 0.42 - FRAME_PAD_X * 2) / CARD_W);
    pendingScale = Math.min(pendingScale, maxHorizPending);
  }

  // Confirmation frame outer dimensions (padding scales gently so buttons stay tappable)
  const padX = FRAME_PAD_X;
  const padTop = FRAME_PAD_TOP;
  const padBottom = FRAME_PAD_BOTTOM;
  const frameW = Math.max(122, CARD_W * pendingScale + padX * 2);
  const frameH = CARD_H * pendingScale + padTop + padBottom;

  // Pocket width reserved in the parted row
  const pocketW = isPending
    ? frameW + (safeW >= 640 ? 14 : 8)
    : Math.max(54, CARD_W * baseScale * 0.68);

  // Check if non-pending cards need slight compression so pocket + cards fit inside stageW - 16
  let placedScale = baseScale;
  let gap = resting.gap;
  if (n > 0) {
    const maxRowW = safeW - 16;
    const minGap = safeW < 540 ? 3 : 5;
    const fixedPocketSpace = pocketW;
    const budgetForCards = Math.max(80, maxRowW - fixedPocketSpace - gap * n);
    const neededCardsW = n * CARD_W * placedScale;
    if (neededCardsW > budgetForCards) {
      // Tighten gap gently first, then compress placedScale smoothly
      gap = Math.max(minGap, Math.min(gap, (maxRowW - fixedPocketSpace - n * CARD_W * placedScale * 0.72) / Math.max(1, n)));
      const recomputedBudget = Math.max(60, maxRowW - fixedPocketSpace - gap * (n + (idx > 0 && idx < n ? 1 : 0)));
      const minFloor = safeW >= 640 ? 0.32 : 0.14;
      placedScale = Math.max(minFloor, Math.min(placedScale, recomputedBudget / (n * CARD_W)));
    }
  }

  // Build per-card modifiers (Neighbor Zoom Lens + Book Wedge Parting Tilt)
  const useNeighborZoom = placedScale < 0.88 && n >= 2;
  const tiltMag = isPending ? 7.5 : 6.5;
  const nudgeMag = isPending ? (safeW < 540 ? 4 : 7) : (safeW < 540 ? 3 : 5);
  const edgeBoostScale = (dist) => {
    if (!useNeighborZoom) return placedScale;
    if (dist === 0) return Math.min(0.96, placedScale * 1.24);
    if (dist === 1) return Math.min(0.92, placedScale * 1.09);
    return placedScale;
  };

  // Assemble slots left-to-right including the open pocket at `idx`
  const items = [];
  for (let i = 0; i < n; i++) {
    const isLeftNeighbor = i === idx - 1;
    const isRightNeighbor = i === idx;
    const isNeighbor = isLeftNeighbor || isRightNeighbor;
    const dist = i < idx ? idx - 1 - i : i - idx;
    const cardScale = edgeBoostScale(dist);
    const extraHalfW = ((cardScale - placedScale) * CARD_W) / 2;
    const baseFootW = CARD_W * placedScale;
    items.push({
      type: "card",
      i,
      card: cards[i],
      dist,
      isNeighbor,
      isLeftNeighbor,
      isRightNeighbor,
      scale: cardScale,
      footW: baseFootW + extraHalfW * (isNeighbor ? 1.15 : 0.65),
      rotate: isLeftNeighbor ? -tiltMag : isRightNeighbor ? tiltMag : 0,
      nudgeX: isLeftNeighbor ? -nudgeMag : isRightNeighbor ? nudgeMag : 0,
      nudgeY: (isNeighbor ? 4 : 0) + (useNeighborZoom ? (dist === 0 ? -8 : dist === 1 ? -3 : 0) : 0),
    });
  }

  // Sum width including pocket gap
  const leftCards = items.filter((it) => it.i < idx);
  const rightCards = items.filter((it) => it.i >= idx);

  const sumGroupW = (grp) =>
    grp.reduce((acc, it) => acc + it.footW, 0) + Math.max(0, grp.length - 1) * gap;

  const leftW = sumGroupW(leftCards);
  const rightW = sumGroupW(rightCards);
  const totalWithPocket =
    leftW + (leftCards.length ? gap : 0) + pocketW + (rightCards.length ? gap : 0) + rightW;

  // Final horizontal safety clamp if neighbor zoom slightly nudged total past stageW - 12
  const innerLimit = safeW - 12;
  const squeeze = totalWithPocket > innerLimit ? (innerLimit - pocketW) / Math.max(1, totalWithPocket - pocketW) : 1;

  const adjLeftW = leftW * squeeze;
  const adjRightW = rightW * squeeze;
  const adjGap = gap * squeeze;
  const finalTotalW =
    adjLeftW + (leftCards.length ? adjGap : 0) + pocketW + (rightCards.length ? adjGap : 0) + adjRightW;

  let cursorX = (safeW - finalTotalW) / 2;
  const centerY = safeH / 2;
  const cardLayouts = [];

  for (const it of leftCards) {
    const w = it.footW * squeeze;
    const cx = cursorX + w / 2 + it.nudgeX;
    cursorX += w + adjGap;
    cardLayouts.push({
      id: it.card.id,
      x: cx,
      y: centerY + it.nudgeY,
      scale: it.scale,
      rotate: it.rotate,
      isNeighbor: it.isNeighbor,
      distance: it.dist,
    });
  }

  const rawPocketX = cursorX + pocketW / 2;
  cursorX += pocketW + (rightCards.length ? adjGap : 0);

  for (const it of rightCards) {
    const w = it.footW * squeeze;
    const cx = cursorX + w / 2 + it.nudgeX;
    cursorX += w + adjGap;
    cardLayouts.push({
      id: it.card.id,
      x: cx,
      y: centerY + it.nudgeY,
      scale: it.scale,
      rotate: it.rotate,
      isNeighbor: it.isNeighbor,
      distance: it.dist,
    });
  }

  // Clamp pocket/confirmation frame strictly inside stage boundaries so buttons never clip
  const frameHalfW = (isPending ? frameW : CARD_W * baseScale * 0.68) / 2;
  const pocketX = Math.max(frameHalfW + 8, Math.min(safeW - frameHalfW - 8, rawPocketX));
  const pocketY = Math.max(
    frameH / 2 + 6,
    Math.min(safeH - frameH / 2 - 6, centerY - (isPending ? 2 : 0))
  );

  // Ghost rect inside pocket when dragging
  const ghostW = CARD_W * Math.min(baseScale, 0.92);
  const ghostH = CARD_H * Math.min(baseScale, 0.92);

  return {
    scaleUsed: placedScale,
    pendingScale,
    gap: adjGap,
    pocketX,
    pocketY,
    pocketW,
    frameW,
    frameH,
    padX,
    padTop,
    padBottom,
    ghostW,
    ghostH,
    cards: cardLayouts,
  };
}
