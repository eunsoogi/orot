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

export function matchesRecentPaintRows(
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
