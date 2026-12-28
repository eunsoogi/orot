import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { finishStoppedDeletions } from '../memory/finishStoppedDeletions';
import {
  isDeletionStopped,
  noteStoppedRows,
  subscribeStoppedDeletion,
} from '../storage/stoppedSourceDeletions';
import type { RecordsRecentSourcesProps } from './RecordsRecentSources';
import type { RecentRecordEntry } from './RecordsRecentTimeline';
import { loadRecentSourceMaterial } from './recentSourceReader';
import { loadRecentSourceStorage } from './recentSourceStorage';

type Load = typeof loadRecentSourceMaterial;

/** Opening the recent records finishes stopped deletions first, as opening the
 * library does. A later page belongs to the same opening. */
async function load(...[before, options]: Parameters<Load>) {
  if (!before) await finishStoppedDeletions();
  return loadRecentSourceMaterial(
    before,
    options && { ...options, noteStopped: true },
  );
}
export const loadRecentRecordsMedia = Object.assign(load, {
  cursorForPageRow: loadRecentSourceMaterial.cursorForPageRow,
});

/** After a deletion that did not finish, the rows already on the screen name
 * it. They are not read again: that would start another attempt. */
export function useRecentStoppedDeletions(
  rows: readonly { readonly id: string }[],
) {
  const latest = useRef(rows);
  latest.current = rows;
  const [, setNoted] = useState(0);
  useEffect(() => {
    let mounted = true;
    const stop = subscribeStoppedDeletion(() => {
      if (!latest.current.length) return;
      loadRecentSourceStorage()
        .then(storage => storage.openLocalAgentMemoryDatabase())
        .then(database => noteStoppedRows(database, latest.current))
        .then(() => mounted && setNoted(count => count + 1))
        .catch(() => undefined);
    });
    return () => {
      mounted = false;
      stop();
    };
  }, []);
}

/** The failure text of its kind, for a row whose deletion did not finish. */
export function recentDeletionFailure(
  record: RecentRecordEntry,
  { recordings, documents }: RecordsRecentSourcesProps,
) {
  if (record.kind !== 'recording' && record.kind !== 'medical_document')
    return undefined;
  const recording = record.kind === 'recording';
  const listed: readonly { readonly id: string }[] = recording
    ? recordings
    : documents;
  const row = record.source ?? listed.find(({ id }) => id === record.id);
  if (!row || !isDeletionStopped(row)) return undefined;
  return recording
    ? t('recording.library.deleteError')
    : t('medicalDocument.delete.failed');
}
