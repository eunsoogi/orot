import { createDailyReportDispatchAuthority } from './dailyReportDispatchAuthority';
import { trackDailyReportHistoricalDispatch } from './dailyReportHistoricalDispatch';
import { prepareReportCalendar } from './dailyReportSystemCalendar';
import { observeInitialDailyReportSnapshot } from './dailyReportDataDiagnostics';
import { stableJson } from './evidenceUtils';
import { selectDailyReportProvider } from './dailyReportProviderSelection';
import { generateDailyReportWithCalendar } from './dailyReportGenerationRun';
import type { DailyReportSupplement } from './dailyReportSupplement';
import type {
  DailyReportRunInput,
  DailyReportServiceRequest,
} from './dailyReportTypes';
import type { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
type ReadyCalendar = Extract<
  ReturnType<typeof createDailyReportCalendarWindow>,
  { status: 'ready' }
>;

/** System calendars are a separate ephemeral input; an explicit local source scope never widens. */
export async function generateDailyReport(
  input: DailyReportRunInput,
  request: DailyReportServiceRequest,
  calendar: ReadyCalendar,
) {
  const dispatchAuthority = createDailyReportDispatchAuthority();
  let external: Awaited<ReturnType<typeof prepareReportCalendar>> | undefined;
  // The optional local calendar read does not authorize provider selection.
  // Keep projection and model dispatch behind both input results.
  const capture =
    request.scope.sourceIds || request.signal.aborted
      ? undefined
      : input.captureSelectionCurrent?.();
  const earlySelection = capture?.()
    ? selectDailyReportProvider(input, request, capture)
    : undefined;
  const identity =
    earlySelection && stableJson([calendar.context, request.scope]);
  const current = () =>
    !request.signal.aborted &&
    capture?.() === true &&
    stableJson([calendar.context, request.scope]) === identity;
  const readSnapshot = () =>
    observeInitialDailyReportSnapshot(request.signal, () =>
      input.data.readDailyReportSnapshot!(
        calendar.context,
        request.scope,
        request.signal,
      ),
    );
  // Only a resolved, current model can start the protected local read. The
  // Calendar sample is optional and does not authorize this independent input.
  // Neither result can leave the app before both inputs and later reproof pass.
  const earlySnapshot = earlySelection?.then(selected =>
    selected.status === 'ready' && current()
      ? {
          selected,
          result: readSnapshot().then(
            value => ({ ok: true as const, value }),
            error => ({ ok: false as const, error }),
          ),
        }
      : undefined,
  );
  const readInitial = async (
    selected: Awaited<ReturnType<typeof selectDailyReportProvider>>,
  ) => {
    const staged = current() ? await earlySnapshot : undefined;
    if (!staged || staged.selected !== selected || !current())
      return readSnapshot();
    const result = await staged.result;
    if (!current()) throw new Error('Daily Report initial snapshot retired.');
    if (!result.ok) throw result.error;
    return result.value;
  };
  const selection = async () => {
    if (!earlySelection || !capture?.())
      return selectDailyReportProvider(input, request);
    const candidate = await earlySelection;
    // A settings change during the calendar read invalidates this result.
    // Use the original late resolver then; never reuse stale model credentials.
    return capture() ? candidate : selectDailyReportProvider(input, request);
  };
  try {
    if (!request.scope.sourceIds && !request.signal.aborted) {
      try {
        external = await prepareReportCalendar(
          calendar.context,
          input.calendarReader,
          request.signal,
        );
      } catch {
        /* Missing permission or incomplete native coverage is not proof of no schedules. */
      }
    }
    // One resolution serves the image step and the report it feeds.
    let chosen: ReturnType<typeof selection> | undefined;
    const selectOnce = () => (chosen ??= selection());
    const run = (conversationSupplement?: DailyReportSupplement) =>
      generateDailyReportWithCalendar(
        trackDailyReportHistoricalDispatch(
          {
            ...input,
            dispatchAuthority,
            ...(conversationSupplement ? { conversationSupplement } : {}),
          },
          !!external,
        ),
        request,
        calendar,
        external,
        selectOnce,
        readInitial,
      );
    // An explicit source scope never widens to images or meals.
    if (request.scope.sourceIds || request.signal.aborted) return await run();
    const selected = await selectOnce();
    if (selected.status !== 'ready') return await run();
    // Loaded on use: the image route reads Settings consent stores that the
    // report's module graph does not need until a new report runs.
    const { runDailyReportWithSupplement } =
      require('./dailyReportSupplementRun') as typeof import('./dailyReportSupplementRun');
    return await runDailyReportWithSupplement({
      selected,
      day: calendar.context,
      includesSystemCalendar: !!external?.facts.length,
      signal: request.signal,
      run,
    });
  } finally {
    dispatchAuthority.dispose();
    external?.snapshot.dispose();
  }
}
