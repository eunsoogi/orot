import { useCallback, useLayoutEffect, useState } from 'react';
import type { RecentRecordEntry } from './RecordsRecentTimeline';

const limit = 5;
export const recentRecordIdentity = (record: RecentRecordEntry) =>
  `${record.kind}:${record.id}`;

/** The certified stock prefix remains first. Retain only rows actually painted
 * as preliminary in this presentation and still in the authorized projection. */
export function mergeRecentVisibleRows(
  records: readonly RecentRecordEntry[],
  certified: readonly RecentRecordEntry[],
  preview: readonly RecentRecordEntry[],
  exposed: ReadonlySet<string>,
) {
  const first = (preview.length ? preview : certified).slice(0, limit);
  const visible = new Set([...first.map(recentRecordIdentity), ...exposed]);
  return records.filter(row => visible.has(recentRecordIdentity(row)));
}

export function useRecentVisibleMerge(
  records: readonly RecentRecordEntry[],
  certified: readonly RecentRecordEntry[],
  preview: readonly RecentRecordEntry[],
) {
  const [exposed, setExposed] = useState<ReadonlySet<string>>(() => new Set());
  const reset = useCallback(() => setExposed(new Set()), []);
  useLayoutEffect(() => {
    setExposed(current => {
      const available = new Set(records.map(recentRecordIdentity));
      const next = new Set([...current].filter(id => available.has(id)));
      for (const row of preview.slice(0, limit))
        next.add(recentRecordIdentity(row));
      return next.size === current.size &&
        [...next].every(id => current.has(id))
        ? current
        : next;
    });
  }, [records, preview]);
  return {
    visible: mergeRecentVisibleRows(records, certified, preview, exposed),
    reset,
  };
}
