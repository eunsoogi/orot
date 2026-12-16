import { useEffect, useState } from 'react';
import type { ReadySavedMemoryRead } from './savedMemoryReadOwnership';
import {
  eligibleMemoryShares,
  hasMemoryShareList,
  type SavedMemoryShareTarget,
} from './savedMemoryShare';
import type { SavedMemory } from './unifiedSavedMemories';

export const savedMemoryPageSize = 20;

type Page = {
  read: ReadySavedMemoryRead;
  offset: number;
  targets: Map<SavedMemory, SavedMemoryShareTarget>;
};

/** Page independently of the list's first paint. Loading more does not
 * replace an existing row's native attachment or reuse a prior read's proof. */
export function useSavedMemoryShareRows(
  read: ReadySavedMemoryRead | null,
  visible: number,
) {
  const [page, setPage] = useState<Page>();
  const prior = page?.read === read ? page : undefined;
  const offset = prior?.offset ?? 0;
  const end = Math.min(
    offset + savedMemoryPageSize,
    visible,
    read?.rows.length ?? 0,
  );
  useEffect(() => {
    if (!read || !hasMemoryShareList(read.rows)) {
      if (page) setPage(undefined);
      return;
    }
    if (end <= offset) return;
    let live = true;
    const current = () => live && read.canDisplay();
    eligibleMemoryShares(read.rows, offset, end, current)
      .catch(() => [])
      .then(admitted => {
        if (!current()) return;
        const targets = new Map(prior?.targets);
        for (const target of admitted) targets.set(target.row, target);
        setPage({ read, targets, offset: end });
      });
    return () => {
      live = false;
    };
  }, [end, offset, page, prior, read]);
  return prior?.targets;
}
