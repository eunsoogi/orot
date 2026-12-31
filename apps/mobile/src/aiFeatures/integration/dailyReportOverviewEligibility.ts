import type { DailyReportIdentity } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import { readDailyReportImports } from '../../healthEvidence/healthContext/dailyReportImports';
import { hasDailyReportRecordOfAnyDay } from '../../healthEvidence/healthContext/dailyReportRecordPresence';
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

/** Which records the app holds for the Daily Report: some of the asked day,
 * only some of other days, or none at all. Undefined means it was not
 * established, which is never a claim that records are missing. */
export type DailyRecordPresence = 'today' | 'other-day' | 'none';

/** Midnight itself is an empty data window, which cannot be told apart from a
 * day that was not read. Ask for the first millisecond of that day instead. */
export function eligibilityDay(now: string, timeZone: string) {
  for (const at of [now, new Date(Date.parse(now) + 1).toISOString()]) {
    const request = currentDailyReportContextRequest(at, timeZone);
    if (request.status !== 'ready') return;
    const result = createDailyReportCalendarWindow(request.request);
    if (result.status !== 'ready') return;
    if (result.context.dataWindow) return result.context;
  }
}

/** The answer of one snapshot. The first Overview asks it beside the charts. */
export async function readDailyRecordPresence(
  tx: SqlExecutor,
  day: NonNullable<ReturnType<typeof eligibilityDay>>,
  signal: AbortSignal,
  current = () => !signal.aborted,
): Promise<DailyRecordPresence | undefined> {
  const read = (purpose: 'any' | 'eligibility') =>
    readDailyReportPrimarySources(tx, day, {}, signal, purpose);
  let primary = await read('any');
  if (!current()) return;
  if (primary.opened && !primary.values.length)
    primary = await read('eligibility');
  if (!current()) return;
  if (primary.values.length) return 'today';
  const imports = await readDailyReportImports(tx, day, {});
  if (!current()) return;
  const eligible = dailyReportLocalEligibility(
    imports.values.length,
    [...primary.coverage, ...imports.coverage],
    true,
  );
  if (eligible) return 'today';
  if (eligible !== false) return;
  // Asked only for a day without records, so a day that has some never
  // pays for it.
  const any = await hasDailyReportRecordOfAnyDay(tx, current);
  if (any !== undefined) return any ? 'other-day' : 'none';
}

/** Only reads the sources that can make the current day eligible. It must not
 * install schema, reset TEMP state or compete with the report's model preparation. */
export async function readDailyOverviewEligibility(input: {
  identity: DailyReportIdentity;
  signal: AbortSignal;
  now: string;
  openOwner: typeof openDailyReportPresentationOwner;
  timeZone?: string;
}): Promise<DailyRecordPresence | undefined> {
  const { identity, signal } = input;
  if (signal.aborted) return;
  const day = eligibilityDay(input.now, input.timeZone ?? deviceTimeZone());
  if (day?.identity.key !== identity.key) return;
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
    let presence: DailyRecordPresence | undefined;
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
        presence = await readDailyRecordPresence(tx, day, signal, current);
      });
      return current() ? presence : undefined;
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
