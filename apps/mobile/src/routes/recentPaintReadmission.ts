import type { SettledRecentReceipt } from './recentSavedMaterialPageTypes';
type Attempt = { current: () => boolean };

/** Hold tentative paint while no fresh authority exists. A covering transition
 * invalidates concurrent reveals without treating revocation as ordinary cover. */
export function createRecentPaintReadmission() {
  let pending = false;
  let generation = 0;
  let attempt: Attempt | undefined;
  const revoke = () => {
    pending = false;
    generation++;
    attempt = undefined;
  };
  return {
    cover() {
      revoke();
      pending = true;
    },
    revoke,
    async admit(options: {
      ready: () => boolean;
      prove: (current: () => boolean, reveal: () => void) => Promise<boolean>;
      reveal: () => void;
      reject: () => void;
    }) {
      if (!pending || attempt?.current() || !options.ready()) return;
      const ticket = generation;
      const owned: Attempt = {
        current: () =>
          attempt === owned && generation === ticket && options.ready(),
      };
      attempt = owned;
      let accepted = false;
      try {
        await options.prove(owned.current, () => {
          if (!owned.current()) return;
          accepted = true;
          pending = false;
          options.reveal();
        });
      } catch {
        // Settle an exceptional proof under the same attempt fence.
      } finally {
        if (owned.current() && !accepted) {
          pending = false;
          options.reject();
        }
        if (attempt === owned) attempt = undefined;
      }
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
