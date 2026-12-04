import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import type { SettledRecentReceipt } from './recentSavedMaterialPageTypes';
/** A covered route may reveal its settled receipt once the same owner returns. */
export function createRecentPaintReadmission() {
  let pending = false;
  let generation = 0;
  return {
    cover() {
      generation++;
      pending = true;
    },
    revoke() {
      generation++;
      pending = false;
    },
    take() {
      const covered = pending;
      pending = false;
      const ticket = generation;
      return covered ? () => generation === ticket : undefined;
    },
  };
}

function matchesRecentPaintRows(
  receipt: SettledRecentReceipt,
  rows: readonly { key: string; createdAt: string }[],
) {
  const { positions } = receipt.frontier;
  return (
    positions.length === rows.length &&
    rows.every((row, index) => {
      const position = positions[index];
      return position?.key === row.key && position.createdAt === row.createdAt;
    })
  );
}

export function captureRecentPaintReceipt(
  role: SettledRecentReceipt['role'],
  clear: () => void,
  receipt?: SettledRecentReceipt,
) {
  if (!receipt) {
    clear();
    return;
  }
  const release = receipt.beforeRetire(clear);
  if (!release || role !== receipt.role) {
    release?.();
    receipt.dispose();
    clear();
    return;
  }
  return { receipt, release };
}

export type RecentReceiptSlot = {
  receipt: SettledRecentReceipt;
  release: () => void;
};
export function releaseRecentPaintReceipt(slot?: RecentReceiptSlot) {
  slot?.release();
  slot?.receipt.dispose();
}

export type RecentReceiptSlots = Partial<
  Record<'media' | 'material', RecentReceiptSlot>
>;
export type RecentPaint<T> = {
  routeIdentity: object;
  value: T;
  media: RecentReceiptSlot;
  material: RecentReceiptSlot;
};

/** A repeated cover can happen after the readers have dropped their cursors.
 * Keep the settled pixels only while the original route and receipts own them. */
export function suspendedRecentPaint<T>(
  paint: RecentPaint<T> | undefined,
  routeIdentity: object,
  eligible: boolean,
  ownership?: NavigationRouteOwnership,
) {
  return eligible &&
    (AppState.currentState === 'inactive' ||
      AppState.currentState === 'background') &&
    (ownership?.isCurrent() ?? true) &&
    paint?.routeIdentity === routeIdentity &&
    paint.media.receipt.current() &&
    paint.material.receipt.current()
    ? paint.value
    : undefined;
}

type RecentPosition = Readonly<{ key: string; createdAt: string }>;
export type RecentPaintFrame<T> = [
  value: T,
  firstPage: boolean,
  mediaRows: readonly RecentPosition[],
  materialRows: readonly RecentPosition[],
];

/** Only a complete pair matching the displayed rows can become retained paint. */
function matchingRecentPaintPair(
  { media, material }: RecentReceiptSlots,
  mediaRows: readonly RecentPosition[],
  materialRows: readonly RecentPosition[],
) {
  if (
    media?.receipt.current() &&
    material?.receipt.current() &&
    matchesRecentPaintRows(media.receipt, mediaRows) &&
    matchesRecentPaintRows(material.receipt, materialRows)
  )
    return { media, material };
}

export function captureSettledRecentPaint<T>(
  latest: RecentReceiptSlots,
  previous: RecentPaint<T> | undefined,
  value: T,
  routeIdentity: object,
  mediaRows: readonly RecentPosition[],
  materialRows: readonly RecentPosition[],
  release: (slot?: RecentReceiptSlot) => void,
) {
  const pair = matchingRecentPaintPair(latest, mediaRows, materialRows);
  if (
    !pair ||
    (previous?.media === pair.media && previous.material === pair.material)
  )
    return;
  if (previous?.media !== pair.media) release(previous?.media);
  if (previous?.material !== pair.material) release(previous?.material);
  return { routeIdentity, value, ...pair };
}
