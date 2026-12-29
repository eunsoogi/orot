import {
  openPausedReportDay,
  pauseReportDay,
  type PausedReport,
  type PausedReportDay,
  type PausedReportModel,
} from './pausedReportDay';
import { t } from '../../../i18n';
import {
  recordsReadAgain,
  watchClaim,
  type PausedReportChange,
} from './pausedReportChanges';
import { warmCheckpoints } from './pauseDailyConversation';

export type RefusalCase = {
  readonly change: PausedReportChange;
  readonly photo?: boolean;
  readonly meal?: boolean;
  readonly claimed?: boolean;
};
/** The recorded texts for a refused resume, and the text of a stop. */
export const resumeTexts = {
  stale: t('ragConversation.failureStaleEvidence'),
  consent: t('ragConversation.failureConsentRequired'),
  overseasRow: t('ragConversation.failureOverseasTransferUnselected'),
  general: t('ragConversation.unavailable'),
  readFailed: t('ragConversation.failureRetrieval'),
  stopped: t('ragConversation.progressCancelled'),
};

export async function withPausedReport<T>(
  kind: PausedReportModel,
  materials: Pick<RefusalCase, 'photo' | 'meal'>,
  run: (
    day: PausedReportDay,
    report: PausedReport,
    claim: ReturnType<typeof watchClaim>,
  ) => Promise<T>,
  beforePause?: (day: PausedReportDay) => unknown,
) {
  const day = await openPausedReportDay(kind, materials);
  try {
    await beforePause?.(day);
    const claim = watchClaim();
    const report = await pauseReportDay(day, { shortcut: true });
    return await run(day, report, claim);
  } finally {
    jest.restoreAllMocks();
    day.photos.close();
  }
}
export const calls = (day: PausedReportDay) => [
  day.reports.length,
  day.openings.length,
];

/** Presses Continue twice after the change and expects one refusal, no request
 * to a model, no usable saved point and an accepted new request. */
async function pressAfter(
  day: PausedReportDay,
  report: PausedReport,
  { change, claimed }: RefusalCase,
  claim: ReturnType<typeof watchClaim>,
) {
  const press = report.resume()!;
  if (claimed) claim.change = () => change(day, report);
  else await change(day, report);
  press();
  await report.pending;
  press();
  const { error, messages, draft } = report.session();
  const shown = messages.flatMap(message => message.activity ?? []);
  expect(calls(day)).toEqual([0, 0]);
  expect(report.output()?.status).toBe('failed');
  expect(report.resume()).toBeUndefined();
  const phases = (await warmCheckpoints(day.database)).map(row => row.phase);
  expect(phases).not.toContain('dispatch_possible');
  claim.change = undefined;
  recordsReadAgain();
  report.recover();
  await report.ask();
  expect(report.output()).toBeDefined();
  return { error, shown, draft, next: report.output()?.status };
}
export const refusal = (
  kind: PausedReportModel,
  test: RefusalCase,
  beforePause?: (day: PausedReportDay) => unknown,
) =>
  withPausedReport(
    kind,
    test,
    (day, report, claim) => pressAfter(day, report, test, claim),
    beforePause,
  );
