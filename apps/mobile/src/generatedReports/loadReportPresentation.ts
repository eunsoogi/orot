import type { GeneratedReportReader, GeneratedReportRow } from './types';
import { pendingPresentationRead } from '../storage/pendingPresentationRead';

/**
 * A report's route signal also owns its citations and selected database.
 * Preserve it across suspension. Only an unfinished attempt is replaced,
 * and only the current attempt can publish a response or retire the route.
 */
export function loadReportPresentation(
  owner: AbortSignal,
  owns: () => boolean,
  read: (current: () => boolean) => Promise<void>,
  failed: () => void,
) {
  if (owner.aborted) return Promise.resolve();
  return new Promise<void>(resolve => {
    const stop = pendingPresentationRead(
      async signal => {
        const current = () => !signal.aborted && !owner.aborted && owns();
        if (current()) await read(current);
        if (!signal.aborted) resolve();
      },
      () => {
        if (!owner.aborted && owns()) failed();
        resolve();
      },
    );
    const retire = () => {
      stop();
      resolve();
    };
    if (owner.aborted) retire();
    else owner.addEventListener('abort', retire, { once: true });
  });
}

export async function readReportPage(
  open: () => Promise<GeneratedReportReader>,
  current: () => boolean,
  admit: (owner?: () => boolean) => boolean,
  last?: GeneratedReportRow,
) {
  const reader = await open();
  if (!current()) return;
  if (reader.catalogOwnerCurrent?.() === false)
    throw new Error('Catalog access unavailable.');
  if (!current()) return;
  const cursor = last && { createdAt: last.createdAt, key: last.key };
  const page = await (reader.catalogOwnerCurrent
    ? reader.list(cursor, current)
    : reader.list(cursor));
  if (!current()) return;
  if (!admit(reader.catalogOwnerCurrent))
    throw new Error('Catalog owner changed.');
  return page;
}

export async function readRetainedBody(
  reader: GeneratedReportReader,
  row: GeneratedReportRow,
  signal: AbortSignal,
  current: () => boolean,
  invalidate: () => void,
  verify?: () => Promise<boolean>,
) {
  if (!current() || (verify && (!(await verify()) || !current()))) return;
  const detail = await reader.read(
    row,
    signal,
    () => {
      if (current()) invalidate();
    },
    undefined,
    true,
  );
  if (!current() || (verify && (!(await verify()) || !current()))) return;
  return detail;
}
