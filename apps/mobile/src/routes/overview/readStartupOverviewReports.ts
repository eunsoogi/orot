import { reportedAs } from '../../storage/overviewReadDiagnostics';
import { traceStartupCard } from '../../storage/overviewCardTrace';
import {
  createStartupReportHandoff,
  type StartupPossibility,
  type StartupPossibilityStamp,
} from './startupReportHandoff';
import type { GeneratedReportDetail } from '../../generatedReports/types';
import { observeColdOverview } from '../../appEntry/coldOverviewTrace';
import type { SqlDatabase } from '@orot/storage';
import { readStartupOverviewSavedSession } from '../../storage/startupOverviewSavedSession';
import { readOverviewPossibilitySelection } from './readOverviewPossibilitySelection';
import { shownReportPresence } from './shownReportPresence';
import type {
  StartupOverviewReportProgress,
  StartupOverviewReports,
} from './startupOverviewReportTypes';
export type { StartupOverviewReportProgress, StartupOverviewReports };

type Options = Parameters<typeof readStartupOverviewSavedSession>[0] & {
  readonly selected: ReadonlySet<'possibility'>;
  /** Each settled read, so a slow report never holds its sibling. */
  readonly onProgress?: (progress: StartupOverviewReportProgress) => void;
};

const unavailable = { status: 'unavailable' } as const;
const empty = { status: 'verified-empty' } as const;
function failedReports(): StartupOverviewReports {
  return {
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
    value =>
      value.status === 'admitted' || value.status === 'deleted-selection'
        ? 'completed'
        : 'unavailable',
  );
  if (checked.status === 'none') {
    const current = () => !signal.aborted && input.isCurrentDatabase(database);
    const retireNone = () => {
      checked.retire();
      dispose();
    };
    return {
      possibility: empty,
      current,
      confirm: async () => current(),
      retire: retireNone,
    };
  }
  if (checked.status !== 'admitted' && checked.status !== 'deleted-selection') {
    dispose();
    return failedReports();
  }
  const lease = checked.status === 'admitted' ? checked.lease : undefined;
  const current = (owner: SqlDatabase = database) =>
    owner === database && !selectionRetired && checked.current();
  const retire = () => {
    selectionRetired = true;
    checked.retire();
    dispose();
  };
  let possibilityOriginal: StartupPossibility | undefined;
  let possibilityStamp: StartupPossibilityStamp | undefined;
  let possibilityArtifactId: string | undefined;
  const readPossibility = async (): Promise<
    StartupOverviewReports['possibility']
  > => {
    const value = await readOverviewPossibilitySelection({
      database,
      activeLease: lease,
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
        if (sessionId !== lease?.id) checked.watchSession(sessionId);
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
  // Each settled read is published at once; the handoff below waits for it.
  let progress: StartupOverviewReportProgress = { current };
  const settle =
    <K extends 'possibility'>(lane: K) =>
    (value: StartupOverviewReports[K]) => {
      if (!signal.aborted && current())
        input.onProgress?.((progress = { ...progress, [lane]: value }));
      return value;
    };
  try {
    // A failed read is unavailable, never a positive empty.
    const possibility = selected.has('possibility')
      ? await observeColdOverview(
          'possibility',
          'read',
          traceStartupCard('possibility', readPossibility, database),
          value => value.status,
        )
          .catch(reportedAs('startup_possibility', unavailable))
          .then(settle('possibility'))
      : unavailable;
    // A deletion counts as a change until source discovery succeeds.
    shown.settle().catch(() => {});
    if (!(await confirm())) {
      retire();
      return failedReports();
    }
    // Never adopt a previous body as the latest selection.
    const handoff =
      lease && current()
        ? createStartupReportHandoff(
            database,
            lease,
            () => current() && checked.unchanged(),
            {
              possibility: possibilityOriginal,
              possibilityStamp,
              possibilityArtifactId,
            },
          )
        : undefined;
    return { possibility, current, confirm, retire, handoff };
  } catch (error) {
    reportedAs('startup_reports', undefined)(error);
    retire();
    return failedReports();
  }
}
