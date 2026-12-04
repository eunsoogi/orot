import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import type { SettledRecentReceipt } from './recentSavedMaterialPageTypes';
/** A covered route may reveal its settled receipt once the same owner returns. */
export function createRecentPaintReadmission() {
  let pending = false;
  return {
    cover() {
      pending = true;
    },
    revoke() {
      pending = false;
    },
    take() {
      const covered = pending;
      pending = false;
      return covered;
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

/** Only a complete pair matching the displayed rows can become retained paint. */
export function matchingRecentPaintPair(
  {
    media,
    material,
  }: { media?: RecentReceiptSlot; material?: RecentReceiptSlot },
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
