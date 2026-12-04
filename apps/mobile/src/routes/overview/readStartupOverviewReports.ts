import { readOverviewNativeSceneIdentity } from '../../navigation/overviewNativeSceneAdmission';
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

type Options = Parameters<typeof readStartupOverviewSavedSession>[0] & {
  readonly selected: ReadonlySet<'summary' | 'possibility'>;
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
  const checked = await observeColdOverview(
    'savedReports',
    'admission',
    () =>
      readStartupOverviewSavedSession({
        ...input,
        signal,
        onRetired: () => {
          dispose();
          input.onRetired?.();
        },
      }),
    value => (value.status === 'admitted' ? 'completed' : 'unavailable'),
  );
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
  // Stamp the same scene before and after the projection. Missing scene
  // identity can still allow preview-only text, never a live handoff.
  const scene = await readOverviewNativeSceneIdentity();
  let summaryOriginal: ReadSummary | null | undefined;
  let possibilityOriginal: StartupPossibility | undefined;
  let possibilityStamp: StartupPossibilityStamp | undefined;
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
    // Omit archived source actions from the preview. The private projection
    // below can only be used by the canonically admitted widget.
    const { reference, analysis } = value.result;
    return { status: 'ready', result: { reference, analysis } };
  };
  const readPossibility = async (): Promise<State<GeneratedReportDetail>> => {
    const value = await readOverviewPossibilitySelection({
      database,
      activeLease: checked.lease,
      signal,
      stamp: undefined,
      confirmProtected: checked.confirm,
      isCurrentDatabase: current,
      retireSelection: retire,
      observeExactOriginal: (_raw, stamp) => {
        possibilityStamp = stamp;
      },
    });
    if (value === null) {
      possibilityOriginal = null;
      return empty;
    }
    if (value.possibilityOriginalCurrent?.() !== true) return unavailable;
    possibilityOriginal = value;
    const { paragraphs, conversationPossibility, possibilityOriginalCurrent } =
      value;
    return {
      status: 'ready',
      result: {
        paragraphs,
        ...(conversationPossibility ? { conversationPossibility } : {}),
        possibilityOriginalCurrent,
      },
    };
  };
  const confirm = async () =>
    current() && (await checked.confirm()) && current();
  try {
    // Failures remain scoped: an unavailable sibling is never positive empty.
    const [summary, possibility] = await Promise.all([
      selected.has('summary')
        ? observeColdOverview(
            'healthSummary',
            'read',
            readSummary,
            value => value.status,
          ).catch(() => unavailable)
        : unavailable,
      selected.has('possibility')
        ? observeColdOverview(
            'possibility',
            'read',
            readPossibility,
            value => value.status,
          ).catch(() => unavailable)
        : unavailable,
    ]);
    if (!(await confirm())) {
      retire();
      return failedReports();
    }
    const last = scene && (await readOverviewNativeSceneIdentity());
    if (
      scene &&
      last &&
      (last.window !== scene.window ||
        last.lock !== scene.lock ||
        last.active !== scene.active)
    ) {
      retire();
      return failedReports();
    }
    const handoff =
      scene && last && current()
        ? createStartupReportHandoff(
            database,
            checked.lease,
            scene,
            current,
            confirm,
            {
              summary: summaryOriginal,
              possibility: possibilityOriginal,
              possibilityStamp,
            },
          )
        : undefined;
    return { summary, possibility, current, confirm, retire, handoff };
  } catch {
    retire();
    return failedReports();
  }
}
