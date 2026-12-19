import { awaitInitialProtectedForeground } from '../storage/nativeProtectedData';
import { pendingPresentationRead } from '../storage/pendingPresentationRead';
import { openGeneratedReportReader } from './readers';
import type { GeneratedReportReader, SavedVisitSourceTarget } from './types';

type SavedVisitSource = Awaited<
  ReturnType<NonNullable<GeneratedReportReader['savedVisitSource']>>
>;

/** A permitted tap can outlive the foreground during the native push.
 * The child's first protected lookup follows the stock pending-read policy:
 * suspend the unfinished attempt, never observe/reload already settled content. */
export function loadSavedVisitRecordsSource(
  target: SavedVisitSourceTarget,
  ordinal: number,
  owner: AbortSignal,
  current: () => boolean,
  settle: (source: SavedVisitSource) => void,
) {
  if (owner.aborted || ordinal !== 0 || !current()) {
    settle(undefined);
    return;
  }
  const stop = pendingPresentationRead(
    async attempt => {
      const attemptCurrent = () => !attempt.aborted && !owner.aborted;
      const allowed = () => attemptCurrent() && current();
      const finish = (source?: SavedVisitSource) => {
        // A phase-canceled attempt cannot publish anything. But losing the
        // original owner in a still-live attempt must settle unavailable,
        // even if that write sent no notification to rerender the screen.
        if (attemptCurrent())
          settle(allowed() && source?.ownerCurrent() ? source : undefined);
      };
      // An unset startup phase is not a grant to open the protected catalog.
      if (!(await awaitInitialProtectedForeground(attempt))) return;
      if (!allowed()) return finish();
      const reader = await openGeneratedReportReader(allowed);
      if (!allowed()) return finish();
      finish(await reader.savedVisitSource?.(target, attempt, allowed));
    },
    () => {
      if (!owner.aborted) settle(undefined);
    },
    true,
  );
  if (owner.aborted) stop();
  else owner.addEventListener('abort', stop, { once: true });
}
