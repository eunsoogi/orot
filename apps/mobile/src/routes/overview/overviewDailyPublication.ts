import { AppState } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import {
  awaitInitialProtectedForeground,
  createNativeProtectedDataWitness,
} from '../../storage/nativeProtectedData';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

export type SavedOverviewDailyReport = Extract<
  OverviewDailyReportState,
  { status: 'saved' }
>;
type Saved = SavedOverviewDailyReport;
export type OpenDailyReportDetail = (
  expected: Saved,
  current: () => boolean,
) => Promise<'opened' | 'legacy' | 'stale'>;

type Target = NonNullable<
  import('../../aiFeatures/integration/conversationIntent').ConversationEntryContext['dailyReport']
>;

type Publication = { report: Saved; confirm: () => Promise<boolean> };

/** The single successful root read is also the only source of saved detail data. */
export function createOverviewDailyPublication() {
  let staged: AbortController | undefined;
  let shown: Publication | undefined;
  let lifecycle = 0;
  let completed = 0;
  let reads = 0;
  let stop: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const retire = () => {
    lifecycle++;
    staged?.abort();
    staged = undefined;
    stop?.();
    stop = undefined;
    shown = undefined;
    notify();
  };
  const current = () => {
    try {
      return shown?.report.presentationOwner?.() === true ? shown : undefined;
    } catch {
      return undefined;
    }
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    retire,
    current,
    subscribe,
    epoch: () => lifecycle,
    readSequence: () => reads,
    waitFor(
      target: Target,
      signal: AbortSignal,
      epoch: number,
      after: number,
      valid: () => boolean,
    ) {
      return new Promise<Saved | undefined>(resolve => {
        const finish = (report?: Saved) => {
          detach();
          signal.removeEventListener('abort', inspect);
          resolve(report);
        };
        const inspect = () => {
          if (signal.aborted || lifecycle !== epoch || !valid())
            return finish();
          if (staged || completed <= after) return;
          const report = current()?.report;
          finish(
            report?.value.context.identity.key === target.identity.key &&
              report.value.runId === target.runId &&
              report.value.revision === target.revision
              ? report
              : undefined,
          );
        };
        const detach = subscribe(inspect);
        signal.addEventListener('abort', inspect, { once: true });
        inspect();
      });
    },
    beginRead(routeCurrent: () => boolean) {
      const identity = new AbortController();
      const sequence = ++reads;
      staged?.abort();
      staged = identity;
      const fail = () => {
        if (staged !== identity) return;
        identity.abort();
        staged = undefined;
        completed = sequence;
        shown = undefined;
        notify();
      };
      let native: ReturnType<typeof createNativeProtectedDataWitness>;
      let confirm: ReturnType<typeof bindLocalProtectedDataGeneration>;
      try {
        native = createNativeProtectedDataWitness();
        // A new revision keeps the original positive native generation.
        confirm = shown?.confirm ?? bindLocalProtectedDataGeneration();
        if (!stop && native) {
          const lock = native.subscribeToLoss(retire, false);
          const phase = AppState.addEventListener('change', state => {
            if (state !== 'active' && state !== 'unknown' && staged) {
              staged.abort();
              staged = undefined;
              notify();
            }
          });
          stop = () => {
            lock();
            phase.remove();
          };
        }
      } catch {
        fail();
        return undefined;
      }
      const inPhase = () => AppState.currentState === 'active';
      const admitted =
        native && confirm
          ? awaitInitialProtectedForeground(identity.signal)
              .then(
                active =>
                  active &&
                  !identity.signal.aborted &&
                  routeCurrent() &&
                  confirm(),
              )
              .catch(() => false)
          : undefined;
      return {
        fail,
        async publish(report: OverviewDailyReportState) {
          try {
            if (
              report.status !== 'saved' ||
              !native ||
              !confirm ||
              !admitted ||
              !(await admitted) ||
              staged !== identity ||
              !routeCurrent() ||
              !inPhase() ||
              !(await native.confirmAvailable()) ||
              !(await confirm()) ||
              staged !== identity ||
              !routeCurrent() ||
              !inPhase() ||
              report.presentationOwner?.() !== true
            )
              return;
            shown = { report, confirm };
            completed = sequence;
            staged = undefined;
            notify();
          } finally {
            fail();
          }
        },
      };
    },
  };
}

export type OverviewDailyPublication = ReturnType<
  typeof createOverviewDailyPublication
>;

type Service = Pick<
  AiFeatureServices,
  | 'dailyReport'
  | 'dailyReportSources'
  | 'overviewDailyEligibility'
  | 'sendRagMessage'
>;

export interface OverviewDailyReportOwner {
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly actionsCurrent?: () => boolean;
  readonly store: ConversationSessions;
  readonly services: Service;
  readonly detailPublication?: OverviewDailyPublication;
  readonly openDetail?: OpenDailyReportDetail;
  readonly onOpenSource?: (source: EvidenceReference) => void;
}
