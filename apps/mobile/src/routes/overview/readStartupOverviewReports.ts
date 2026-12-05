import {
  createStartupReportHandoff,
  type StartupPossibility,
  type StartupPossibilityStamp,
  type StartupReportHandoff,
} from './startupReportHandoff';
import type { ReadSummary } from './OverviewHealthSummaryResult';
import { observeColdOverview } from '../../appEntry/coldOverviewTrace';
import type { SqlDatabase } from '@orot/storage';
import { createConversationProjectionReaders } from '../../storage/conversationHistoryPresentation';
import { readStartupOverviewSavedSession } from '../../storage/startupOverviewSavedSession';
import type { HealthSummaryResult } from '../../ragConversation/healthSummary';
import type { GeneratedReportDetail } from '../../generatedReports/types';
import {
  createOverviewHealthSummaryStorage,
  readOverviewHealthSummary,
} from './overviewHealthSummaryRead';
import { readOverviewPossibilitySelection } from './readOverviewPossibilitySelection';
import { shownReportPresence } from './shownReportPresence';

type State<T> =
  | { readonly status: 'ready'; readonly result: T }
  | { readonly status: 'verified-empty' | 'unavailable' };

export type StartupOverviewReports = Readonly<{
  summary: State<HealthSummaryResult>;
  possibility: State<GeneratedReportDetail>;
  current: () => boolean;
  confirm: () => Promise<boolean>;
  retire: () => void;
  handoff?: StartupReportHandoff;
}>;

/** One widget's settled read, published before its sibling finishes. It is
 * renderable only while `current()` holds; the final result supersedes it. */
export type StartupOverviewReportProgress = Readonly<{
  summary?: State<HealthSummaryResult>;
  possibility?: State<GeneratedReportDetail>;
  current: () => boolean;
}>;

type Options = Parameters<typeof readStartupOverviewSavedSession>[0] & {
  readonly selected: ReadonlySet<'summary' | 'possibility'>;
  /** Called as each selected widget's read settles on the admitted owner, so
   * one slow report never holds its sibling's first content. */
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

/** Reuse the stock validated projections, with no archive setup or live
 * conversation attachment. Consumers can display text but cannot open sources,
 * change selected models, generate, or turn a receipt into send authority. */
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
        sessionAffects: shown.dependsOnSession,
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
    );
  const readSummary = async (): Promise<State<HealthSummaryResult>> => {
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
    summaryOriginal = value;
    shown.showArtifact(value.target.turnId);
    shown.showSummary(value.target.summary?.id);
    // The preview shows the saved source labels as inert chips; source
    // actions stay with the canonically admitted widget.
    const { reference, analysis, archivedSectionCitations } = value.result;
    return {
      status: 'ready',
      result: { reference, analysis, archivedSectionCitations },
    };
  };
  const readPossibility = async (): Promise<State<GeneratedReportDetail>> => {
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
        // A predecessor conversation's report follows that session's hiding.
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
        // Saved labels and notices only; the preview's chips are inert.
        ...(conversationSources ? { conversationSources } : {}),
        ...(documentNotices ? { documentNotices } : {}),
      },
    };
  };
  const confirm = async () =>
    current() && (await checked.confirm()) && current();
  let progress: StartupOverviewReportProgress = { current };
  const settle =
    <K extends 'summary' | 'possibility'>(lane: K) =>
    (value: NonNullable<StartupOverviewReportProgress[K]>) => {
      // Publish each widget as soon as its own read settles. The reads stay
      // concurrent; only the handoff below waits for both.
      if (!signal.aborted && current()) {
        progress = { ...progress, [lane]: value };
        input.onProgress?.(progress);
      }
      return value;
    };
  try {
    // Failures remain scoped: an unavailable sibling is never positive empty.
    const [summary, possibility] = await Promise.all([
      selected.has('summary')
        ? observeColdOverview(
            'healthSummary',
            'read',
            readSummary,
            value => value.status,
          )
            .catch(() => unavailable)
            .then(settle('summary'))
        : unavailable,
      selected.has('possibility')
        ? observeColdOverview(
            'possibility',
            'read',
            readPossibility,
            value => value.status,
          )
            .catch(() => unavailable)
            .then(settle('possibility'))
        : unavailable,
    ]);
    // Learn the shown reports' sources off the display path. Until then a
    // deletion counts as a change; a failure leaves it that way.
    shown.settle().catch(() => {});
    if (!(await confirm())) {
      retire();
      return failedReports();
    }
    // Hand off only a result with no write since admission; otherwise the
    // live widget reads once more. The preview itself keeps its result.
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
  } catch {
    retire();
    return failedReports();
  }
}
