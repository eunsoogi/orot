import {
  classifyOverviewReadError,
  reportOverviewRead,
} from '../../storage/overviewReadDiagnostics';
import { UnlinkedSummary } from './overviewNewestSavedSummary';
import { SummaryProtectionError } from '../../storage/recoverSummaryCompletion';
import { readSavedOverviewSummary } from './readSavedOverviewSummary';
import type {
  OverviewSummaryStorage,
  OverviewSummaryCandidate,
} from './overviewHealthSummaryRead';
// Only an exact lookup or comparison can distinguish absence from a failed read.
class SummarySelectionError extends Error {
  constructor(
    readonly messageKey:
      | 'overview.widget.summary.unrecoverable'
      | 'overview.widget.summary.missing'
      | 'overview.widget.summary.stale',
  ) {
    super(messageKey);
  }
}
export function summaryReadMessage(
  denied: boolean,
  error: unknown,
): import('../../i18n').TranslationKey | undefined {
  if (denied || error instanceof SummaryProtectionError)
    return 'overview.widget.summary.access';
  if (error instanceof UnlinkedSummary)
    return 'overview.widget.summary.unrecoverable';
  if (classifyOverviewReadError(error) === 'owner_retired')
    return 'overview.widget.summary.stale';
  return error instanceof SummarySelectionError ? error.messageKey : undefined;
}
type Lease = { readonly id: string; readonly version: number };
type Located = { readonly id: string; readonly lease: Lease };
export async function selectOverviewSummary(
  open: () => Promise<OverviewSummaryStorage>,
  lease: Lease,
  candidate: OverviewSummaryCandidate | undefined,
  current: () => boolean,
) {
  if (!current()) return;
  // An unsaved Summary has no stored copy to read. Its known save outcome is
  // not a read failure, and no older Summary stands in for the newest one.
  if (lease && candidate?.unsaved)
    return { status: 'unsaved', reason: candidate.unsaved } as const;
  const storage = await open();
  if (!current()) return;
  // A bounded page can be older than the newest committed Summary,
  // including one saved from another model's conversation.
  const locate = storage.newestSummary;
  const located = locate
    ? await locate(lease)
    : candidate && { id: candidate.id, lease };
  if (!current()) return;
  // Only the authoritative locator can certify absence despite a stale hint.
  if (located === null) {
    if (candidate && !candidate.revision)
      throw new SummarySelectionError('overview.widget.summary.missing');
    return null;
  }
  if (!located) return candidate ? undefined : null;
  let previous = 'unlinked' in located && located.unlinked === true;
  let unrecoverable = previous;
  const ordered: readonly Located[] = [
    located,
    ...(('older' in located && located.older) || []),
  ];
  for (const { id: selected, lease: owner } of ordered) {
    const expected = candidate?.id === selected ? candidate : undefined;
    const read = () =>
      readSavedOverviewSummary(storage, selected, owner, expected, current);
    if (!current()) return;
    let shown = await read();
    if (!current()) return;
    // Only the newest turn can require repair. Never write from a startup preview.
    if (!shown && !previous && selected === located.id && storage.recover) {
      const result = await storage.recover(
        { id: selected, lease: owner },
        lease,
        current,
        expected,
      );
      if (!current()) return;
      unrecoverable = result === 'unavailable';
      if (result === 'repaired') shown = await read();
      if (!current()) return;
    }
    if (shown === 'mismatch')
      throw new SummarySelectionError('overview.widget.summary.stale');
    if (shown)
      return { ...shown, ...(previous && { previous: true, unrecoverable }) };
    previous = true;
  }
  // Saved Summaries exist but none can be shown: a failure, never "none".
  reportOverviewRead('summary_read', 'no_displayable');
  if (unrecoverable)
    throw new SummarySelectionError('overview.widget.summary.unrecoverable');
  return undefined;
}
