import { reportedAs } from '../../storage/overviewReadDiagnostics';
import { traceStartupCard } from '../../storage/overviewCardTrace';
import {
  createStartupReportHandoff,
  type StartupPossibility,
  type StartupPossibilityStamp,
} from './startupReportHandoff';
import type { ReadSummary } from './OverviewHealthSummaryResult';
import type { GeneratedReportDetail } from '../../generatedReports/types';
import { observeColdOverview } from '../../appEntry/coldOverviewTrace';
import type { SqlDatabase } from '@orot/storage';
import { createConversationProjectionReaders } from '../../storage/conversationHistoryPresentation';
import { readStartupOverviewSavedSession } from '../../storage/startupOverviewSavedSession';
import {
  createOverviewHealthSummaryStorage,
  readOverviewHealthSummary,
  summaryReadMessage,
} from './overviewHealthSummaryRead';
import { readOverviewPossibilitySelection } from './readOverviewPossibilitySelection';
import { shownReportPresence } from './shownReportPresence';
import type {
  StartupOverviewReportProgress,
  StartupOverviewReports,
} from './startupOverviewReportTypes';
export type { StartupOverviewReportProgress, StartupOverviewReports };

type Options = Parameters<typeof readStartupOverviewSavedSession>[0] & {
  readonly selected: ReadonlySet<'summary' | 'possibility'>;
  /** Each settled read, so a slow report never holds its sibling. */
  readonly onProgress?: (progress: StartupOverviewReportProgress) => void;
};

const unavailable = { status: 'unavailable' } as const;
const empty = { status: 'verified-empty' } as const;
function failedReports(): StartupOverviewReports {
  return {
    summary: unavailable,
    possibility: unavailable,
    current: () => false,
    confirm: async () => false,
    retire: () => {},
  };
}

/** Preview only. No archive setup, live attachment or send authority. */
export async function readStartupOverviewReports(
  input: Options,
): Promise<StartupOverviewReports> {
  const { selected, database } = input;
  if (!selected.size || input.signal.aborted) return failedReports();
  const controller = new AbortController();
  const abort = () => controller.abort();
  const signal = controller.signal;
  input.signal.addEventListener('abort', abort, { once: true });
  const dispose = () => {
    input.signal.removeEventListener('abort', abort);
    abort();
  };
  let selectionRetired = false;
  const shown = shownReportPresence(database);
  const checked = await observeColdOverview(
    'savedReports',
    'admission',
    () =>
      readStartupOverviewSavedSession({
        ...input,
        signal,
        sourceDeletionAffects: shown.affects,
        onRetired: () => {
          dispose();
          input.onRetired?.();
        },
      }),
    value => (value.status === 'admitted' ? 'completed' : 'unavailable'),
  );
  if (checked.status === 'none') {
    // A verified absent session has no saved reports to show. Keep following
    // visibility events until retired, so an undo shows the report again.
    const retireNone = () => {
      checked.retire();
      dispose();
    };
    return {
      summary: empty,
      possibility: empty,
      current: () => !input.signal.aborted,
      confirm: async () => !input.signal.aborted,
      retire: retireNone,
    };
  }
  if (checked.status !== 'admitted') {
    dispose();
    return failedReports();
  }
  const current = (owner: SqlDatabase = database) =>
    owner === database && !selectionRetired && checked.current();
  const retire = () => {
    selectionRetired = true;
    checked.retire();
    dispose();
  };
  let summaryOriginal: ReadSummary | null | undefined;
  let possibilityOriginal: StartupPossibility | undefined;
  let possibilityStamp: StartupPossibilityStamp | undefined;
  let possibilityArtifactId: string | undefined;
  const exactGuard = async () => {
    if (!current()) throw new Error('Startup report display owner retired.');
  };
  const openSummary = async () =>
    createOverviewHealthSummaryStorage(
      database,
      createConversationProjectionReaders(database, exactGuard),
      current,
      'preview',
    );
  const readSummary = async (): Promise<StartupOverviewReports['summary']> => {
    const value = await readOverviewHealthSummary(
      openSummary,
      checked.lease,
      undefined,
      current,
    );
    if (value === null) {
      summaryOriginal = null;
      return empty;
    }
    if (value?.status !== 'saved') return unavailable;
    if (!value.previous) summaryOriginal = value;
    shown.showArtifact(value.target.turnId);
    shown.showSummary(value.target.summary?.id);
    // Only the live widget may act on saved sources.
    const { reference, analysis, archivedSectionCitations } = value.result;
    return {
      status: 'ready',
      result: { reference, analysis, archivedSectionCitations },
      ...(value.previous && {
        previous: true,
        unrecoverable: value.unrecoverable,
      }),
    };
  };
  const readPossibility = async (): Promise<
    StartupOverviewReports['possibility']
  > => {
    const value = await readOverviewPossibilitySelection({
      database,
      activeLease: checked.lease,
      signal,
      stamp: undefined,
      isCurrentDatabase: current,
      // The At a Glance display owner never retires this read on a write.
      // Handoff freshness is tracked by the startup session instead.
      retireSelection: () => {},
      overviewContinuity: { owns: current },
      observeExactOriginal: (_raw, stamp) => {
        possibilityStamp = stamp;
      },
      observeShown: (sessionId, artifactId) => {
        shown.showArtifact(artifactId);
        possibilityArtifactId = artifactId;
        // An earlier conversation's report follows that session's hiding.
        if (sessionId !== checked.lease.id) checked.watchSession(sessionId);
      },
    });
    if (value === null) {
      possibilityOriginal = null;
      return empty;
    }
    possibilityOriginal = value;
    const { paragraphs, conversationPossibility, possibilityOriginalCurrent } =
      value;
    const { conversationSources, documentNotices }: GeneratedReportDetail =
      value;
    return {
      status: 'ready',
      result: {
        paragraphs,
        ...(conversationPossibility ? { conversationPossibility } : {}),
        possibilityOriginalCurrent,
        savedReportCreatedAt: value.savedReportCreatedAt,
        ...(conversationSources ? { conversationSources } : {}),
        ...(documentNotices ? { documentNotices } : {}),
      },
    };
  };
  const confirm = async () =>
    current() && (await checked.confirm()) && current();
  // Reads stay concurrent; only the handoff below waits for both.
  let progress: StartupOverviewReportProgress = { current };
  const settle =
    <K extends 'summary' | 'possibility'>(lane: K) =>
    (value: StartupOverviewReports[K]) => {
      if (!signal.aborted && current())
        input.onProgress?.((progress = { ...progress, [lane]: value }));
      return value;
    };
  try {
    // Failures remain scoped: an unavailable sibling is never positive empty.
    const [summary, possibility] = await Promise.all([
      selected.has('summary')
        ? observeColdOverview(
            'healthSummary',
            'read',
            traceStartupCard('health_summary', readSummary, database),
            value => value.status,
          )
            .catch(error => ({
              ...reportedAs('startup_summary', unavailable)(error),
              message: summaryReadMessage(false, error),
            }))
            .then(settle('summary'))
        : unavailable,
      selected.has('possibility')
        ? observeColdOverview(
            'possibility',
            'read',
            traceStartupCard('possibility', readPossibility, database),
            value => value.status,
          )
            .catch(reportedAs('startup_possibility', unavailable))
            .then(settle('possibility'))
        : unavailable,
    ]);
    // A deletion counts as a change until source discovery succeeds.
    shown.settle().catch(() => {});
    if (!(await confirm())) {
      retire();
      return failedReports();
    }
    // Never adopt a previous body as the latest selection.
    const handoff = current()
      ? createStartupReportHandoff(
          database,
          checked.lease,
          () => current() && checked.unchanged(),
          {
            summary: summaryOriginal,
            possibility: possibilityOriginal,
            possibilityStamp,
            possibilityArtifactId,
          },
        )
      : undefined;
    return { summary, possibility, current, confirm, retire, handoff };
  } catch (error) {
    reportedAs('startup_reports', undefined)(error);
    retire();
    return failedReports();
  }
}
