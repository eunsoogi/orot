import type { CalendarAccessState } from '../calendar/types';
import type { SharedCalendarSyncOutcome } from '../calendar/sharedCalendarAutoSync';
import type { HealthKitAutoSyncResult } from '../healthkit/autoSync';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { HealthKitAuthorizationFailure } from '../healthkit/autoSyncSettings';
import type { RecordSyncOnboardingPort } from './recordSyncOnboardingPort';

export type SelectPhase =
  | { readonly status: 'idle' | 'saving' | 'saveFailed' }
  | {
      readonly status: 'retryable';
      readonly authorizationFailure?: HealthKitAuthorizationFailure;
    };

export type ProgressStage =
  'preparing' | 'syncing' | 'completed' | 'partialFailure';

export interface SyncProgressViewState {
  readonly stage: ProgressStage;
  readonly slow: boolean;
  readonly succeeded: number;
  readonly total: number;
  readonly attempt: number;
}

export type RecordSyncScreenPort = Pick<
  RecordSyncOnboardingPort,
  | 'configure'
  | 'writeMark'
  | 'writeCalendarMark'
  | 'retryHealthKitSync'
  | 'requestCalendarAccessAndSync'
  | 'syncCalendarOnly'
  | 'getHealthKitProgress'
  | 'subscribeHealthKitProgress'
>;

export type CalendarUnitState = 'none' | 'pending' | 'synced' | 'failed';

export type AuthorizationOutcome =
  | { readonly kind: 'aborted' }
  | { readonly kind: 'failed'; readonly phase: SelectPhase }
  | {
      readonly kind: 'ready';
      readonly healthPromise: Promise<HealthKitAutoSyncResult> | null;
      readonly calendarTracked: boolean;
      readonly initialCalendarState: CalendarUnitState;
      readonly calendarPromise: Promise<SharedCalendarSyncOutcome> | null;
    };

/**
 * Runs OS permission requests strictly sequentially (HealthKit standard +
 * medications first, then EventKit Calendar) so the medication picker's
 * `presentedViewController == nil` gate is never blocked by a Calendar alert.
 */
export async function authorizeRecordSyncSelection({
  port,
  selectedHealth,
  wantsCalendar,
  isAlive,
}: {
  readonly port: RecordSyncScreenPort;
  readonly selectedHealth: readonly HealthKitAutoSyncFeature[];
  readonly wantsCalendar: boolean;
  readonly isAlive: () => boolean;
}): Promise<AuthorizationOutcome> {
  let healthPromise: Promise<HealthKitAutoSyncResult> | null = null;
  if (selectedHealth.length > 0) {
    try {
      await port.writeMark('pending');
    } catch {
      return isAlive()
        ? { kind: 'failed', phase: { status: 'saveFailed' } }
        : { kind: 'aborted' };
    }

    let markHealthAuthorized!: () => void;
    const healthAuthorized = new Promise<void>(resolve => {
      markHealthAuthorized = resolve;
    });
    const configurePromise = port
      .configure(selectedHealth, () => markHealthAuthorized())
      .catch(() => ({
        status: 'selection_save_failed' as const,
        attemptedFeatures: [] as const,
      }));

    const first = await Promise.race([
      healthAuthorized.then(() => ({ kind: 'authorized' as const })),
      configurePromise.then(result => ({ kind: 'settled' as const, result })),
    ]);

    if (!isAlive()) return { kind: 'aborted' };
    if (first.kind === 'settled') {
      if (first.result.status === 'selection_save_failed') {
        return { kind: 'failed', phase: { status: 'saveFailed' } };
      }
      if (first.result.status === 'retryable') {
        return {
          kind: 'failed',
          phase: {
            status: 'retryable',
            authorizationFailure:
              'authorizationFailure' in first.result
                ? first.result.authorizationFailure
                : undefined,
          },
        };
      }
    }
    healthPromise = configurePromise.then(res =>
      res.status === 'selection_save_failed'
        ? { status: 'retryable', attemptedFeatures: [] }
        : res,
    );
  }

  let calendarTracked = false;
  let initialCalendarState: CalendarUnitState = 'none';
  let calendarPromise: Promise<SharedCalendarSyncOutcome> | null = null;
  if (wantsCalendar) {
    let resolveAccess!: (access: CalendarAccessState | null) => void;
    const accessResolved = new Promise<CalendarAccessState | null>(resolve => {
      resolveAccess = resolve;
    });
    const reqPromise = port
      .requestCalendarAccessAndSync(access => resolveAccess(access))
      .catch(() => ({ status: 'failed' as const }));

    const access = await Promise.race([
      accessResolved,
      reqPromise.then(outcome =>
        outcome.status === 'failed' ? null : outcome.access,
      ),
    ]);

    if (!isAlive()) return { kind: 'aborted' };
    if (access === 'fullAccess') {
      calendarTracked = true;
      initialCalendarState = 'pending';
      calendarPromise = reqPromise;
    } else if (access === null) {
      // Calendar permission request itself errored: count as a failed unit.
      calendarTracked = true;
      initialCalendarState = 'failed';
    }
  }

  return {
    kind: 'ready',
    healthPromise,
    calendarTracked,
    initialCalendarState,
    calendarPromise,
  };
}
