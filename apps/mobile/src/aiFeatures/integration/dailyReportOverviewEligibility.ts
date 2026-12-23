import type { DailyReportIdentity } from '@orot/domain';
import { readDailyReportImports } from '../../healthEvidence/healthContext/dailyReportImports';
import { readDailyReportPrimarySources } from '../../healthEvidence/healthContext/dailyReportPrimarySources';
import {
  createDailyReportCalendarWindow,
  currentDailyReportContextRequest,
} from '../../healthEvidence/healthContext/dailyReportWindow';
import { hasMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlement,
} from '../../storage/protectedReadEpoch';
import { dailyReportLocalEligibility } from './dailyReportLocalEligibility';
import { openDailyReportPresentationOwner } from './openDailyReportDatabase';
import { deviceTimeZone } from '../../i18n/civilTime';

/** Only reads the sources that can make the current day eligible. It must not
 * install schema, reset TEMP state or compete with the report's model preparation. */
export async function readDailyOverviewEligibility(input: {
  identity: DailyReportIdentity;
  signal: AbortSignal;
  now: string;
  openOwner: typeof openDailyReportPresentationOwner;
  timeZone?: string;
}): Promise<boolean | undefined> {
  const { identity, signal } = input;
  const request = currentDailyReportContextRequest(
    input.now,
    input.timeZone ?? deviceTimeZone(),
  );
  if (request.status !== 'ready' || signal.aborted) return;
  const result = createDailyReportCalendarWindow(request.request);
  if (result.status !== 'ready' || result.context.identity.key !== identity.key)
    return;
  const day = result.context;
  if (!day.dataWindow) return;
  try {
    const owner = await input.openOwner();
    if (signal.aborted || !owner.current()) return;
    // Existing startup/import writes may still own the connection. Waiting
    // for their native settlement is not a new read or a time-based retry.
    if (
      !(await awaitIndependentReadSettlement(owner.database, undefined, signal))
    )
      return;
    let proof: ReturnType<typeof acquireIndependentReadEpoch>;
    const current = () =>
      !signal.aborted && owner.current() && proof?.current() === true;
    let eligible: boolean | undefined;
    try {
      await owner.database.transaction(async tx => {
        if (signal.aborted || !owner.current()) return;
        // The native transaction gate can admit a queued writer after the
        // settlement wait above. Capture only after this read owns the gate.
        proof = acquireIndependentReadEpoch(owner.database);
        if (!current()) return;
        // Canonical storage already sets memory-only sorting at open. Never
        // change connection state just to render the passive widget.
        const memoryOnly = await hasMemoryOnlyTempStore(tx);
        if (!current() || !memoryOnly) return;
        const primary = await readDailyReportPrimarySources(
          tx,
          day,
          {},
          signal,
          'eligibility',
        );
        if (!current()) return;
        if (primary.values.length) {
          eligible = true;
          return;
        }
        const imports = await readDailyReportImports(tx, day, {});
        if (current())
          eligible = dailyReportLocalEligibility(
            imports.values.length,
            [...primary.coverage, ...imports.coverage],
            true,
          );
      });
      return current() ? eligible : undefined;
    } finally {
      proof?.dispose();
    }
  } catch {
    return undefined;
  }
}

export function readCurrentDailyOverviewEligibility(
  identity: DailyReportIdentity,
  signal: AbortSignal,
) {
  return readDailyOverviewEligibility({
    identity,
    signal,
    now: new Date().toISOString(),
    openOwner: openDailyReportPresentationOwner,
  });
}
