import { AppState } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { awaitInitialProtectedForeground } from '../../storage/nativeProtectedData';
import {
  bindDailyReportSceneAdmission,
  type ConfirmDailyReportScene,
  type DailyReportScenePhase,
} from './dailyReportSceneAdmission';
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

type Publication = { report: Saved; confirm: ConfirmDailyReportScene };

/** The single successful root read is also the only source of saved detail data. */
export function createOverviewDailyPublication() {
  let staged: AbortController | undefined;
  let shown: Publication | undefined;
  let lifecycle = 0;
  let completed = 0;
  let reads = 0;
  let stop: (() => void) | undefined;
  let scene: ReturnType<typeof bindDailyReportSceneAdmission>;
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
    scene = undefined;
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
    subscribeScene(listener: (phase: DailyReportScenePhase) => void) {
      return scene?.subscribePhase(listener) ?? (() => {});
    },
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
    beginRead(routeCurrent: () => boolean, attempt: AbortSignal) {
      const identity = new AbortController();
      const sequence = ++reads;
      staged?.abort();
      staged = identity;
      // A suspended attempt is not an empty/deleted report. The same read
      // resumes (or only its admission resumes) without retiring the last body.
      const cancel = () => {
        if (staged !== identity) return;
        identity.abort();
        staged = undefined;
      };
      attempt.addEventListener('abort', cancel, { once: true });
      const fail = (withdraw = false) => {
        if (staged !== identity) return;
        identity.abort();
        staged = undefined;
        completed = sequence;
        if (withdraw) shown = undefined;
        notify();
      };
      try {
        if (!scene) {
          scene = bindDailyReportSceneAdmission(retire);
          if (!scene) return { fail, publish: async () => fail() };
          const admission = scene;
          stop = admission.dispose;
        }
      } catch {
        fail();
        return undefined;
      }
      const { confirm } = scene;
      const inPhase = () => AppState.currentState === 'active';
      const admitted = awaitInitialProtectedForeground(identity.signal)
        .then(
          active =>
            active &&
            !identity.signal.aborted &&
            routeCurrent() &&
            confirm(identity.signal, routeCurrent),
        )
        .catch(() => false);
      return {
        fail,
        async publish(report: OverviewDailyReportState) {
          try {
            if (
              report.status !== 'saved' ||
              !(await admitted) ||
              staged !== identity ||
              !routeCurrent() ||
              !inPhase() ||
              !(await confirm(identity.signal, routeCurrent)) ||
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
            fail(
              report.status === 'empty' ||
                report.status === 'unavailable' ||
                report.presentationOwner?.() === false,
            );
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
  | 'dailyReportScopeUpgrade'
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
