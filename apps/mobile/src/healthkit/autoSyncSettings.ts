import { beginAggregateSyncStatus } from './aggregateSyncStatusOrder';
import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import type { RecordRepository } from '@orot/storage';
import type { HealthKitNativeModule } from './types';
import type { HealthKitAutoSyncResult } from './autoSync';
import { refreshHealthKitAutoSyncSelection } from './autoSync';
import { beginHealthKitAuthorizationProgress } from './syncProgress';
import {
  healthKitAutoSyncFeatures,
  saveHealthKitAutoSyncSelection,
  saveHealthKitAutoSyncStatus,
} from './autoSyncCheckpoint';
import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';

export type HealthKitAutoSyncConfigurationResult =
  | (HealthKitAutoSyncResult & {
      readonly authorizationFailure?: HealthKitAuthorizationFailure;
    })
  | {
      readonly status: 'selection_save_failed';
      readonly attemptedFeatures: readonly [];
    };

export interface HealthKitAuthorizationFailure {
  readonly stage:
    | 'availability'
    | 'standardRequest'
    | 'medicationRequest'
    | 'presentation'
    | 'authorization';
  readonly code:
    | 'healthDataUnavailable'
    | 'unsupportedFeature'
    | 'requestFailed'
    | 'presentationUnavailable';
}

/** The Settings screen keeps only a sanitized failure code, never native error text. */
export type HealthKitAutoSyncNotice = Pick<
  HealthKitAutoSyncConfigurationResult,
  'status'
> & {
  readonly authorizationFailure?: HealthKitAuthorizationFailure;
};

interface ConfigureHealthKitAutoSyncOptions {
  readonly repository: Pick<
    RecordRepository,
    'getSyncCheckpoint' | 'transaction'
  >;
  readonly healthKit: Pick<
    HealthKitNativeModule,
    'requestReadAuthorizations' | 'querySampleChanges'
  > &
    Partial<Pick<HealthKitNativeModule, 'queryMedicationDefinitions'>>;
  readonly now: () => string;
  /** Retires only this owner’s Settings progress presentation. */
  readonly progressOwnerCurrent?: () => boolean;
  readonly onSelectionCommitted?: () => void;
  readonly mayRequestAuthorization?: () => boolean;
  readonly mayRefreshAfterAuthorization?: () => boolean | Promise<boolean>;
  readonly onAuthorizationSettled?: () => void;
  /** Runs once the iOS read-access request returns available, before the first
   * refresh. iOS does not reveal which reads were allowed, so this marks only
   * that the request finished, never a grant. */
  readonly onAuthorizationCompleted?: () => void;
}

/** Saves opt-ins before consent so launch sync can retry if iOS access is unavailable. */
export async function configureHealthKitAutoSync(
  requested: readonly HealthKitAutoSyncFeature[],
  options: ConfigureHealthKitAutoSyncOptions,
): Promise<HealthKitAutoSyncConfigurationResult> {
  const selected = healthKitAutoSyncFeatures.filter(feature =>
    requested.includes(feature),
  );
  try {
    await saveHealthKitAutoSyncSelection(
      options.repository,
      selected,
      options.now,
    );
  } catch {
    // A failed preference write is not a sync retry; the requested selection is still unsaved.
    return { status: 'selection_save_failed', attemptedFeatures: [] };
  }

  // This receipt changes Settings presentation only. The explicit
  // authorization and first refresh still own their existing sequence.
  try {
    options.onSelectionCommitted?.();
  } catch {
    // A retired or broken observer must not change persisted settings or sync.
  }

  return requestAndRefreshHealthKitAutoSync(selected, options);
}

/** An explicit Settings Sync can authorize the durable opt-ins without rewriting
 * preferences. A native request completion is not an observable read grant. */
export async function requestAndRefreshHealthKitAutoSync(
  selected: readonly HealthKitAutoSyncFeature[],
  options: ConfigureHealthKitAutoSyncOptions,
): Promise<HealthKitAutoSyncConfigurationResult> {
  if (selected.length === 0 || options.mayRequestAuthorization?.() === false) {
    options.onAuthorizationSettled?.();
    return { status: 'skipped', attemptedFeatures: [] };
  }

  const settleStatus = beginAggregateSyncStatus(options.repository);
  const finishAuthorization = beginHealthKitAuthorizationProgress(
    options.progressOwnerCurrent,
  );
  let authorization;
  reportHealthImportDiagnostic('authorization_started');
  try {
    // Explicit authorization can revisit unchanged choices; automatic refresh never calls this path.
    authorization = await options.healthKit.requestReadAuthorizations(selected);
  } catch (error) {
    reportHealthImportDiagnostic('authorization_failed');
    options.onAuthorizationSettled?.();
    const eligible = (await options.mayRefreshAfterAuthorization?.()) !== false;
    if (eligible) await saveRetryableStatus(options, settleStatus);
    return finishAuthorization(
      {
        status: 'retryable',
        attemptedFeatures: [],
        authorizationFailure: mapAuthorizationFailure(error),
      } satisfies HealthKitAutoSyncConfigurationResult,
      eligible,
    );
  }

  options.onAuthorizationSettled?.();
  if (authorization.availability !== 'available') {
    reportHealthImportDiagnostic('authorization_failed');
    const eligible = (await options.mayRefreshAfterAuthorization?.()) !== false;
    if (eligible) await saveRetryableStatus(options, settleStatus);
    return finishAuthorization(
      {
        status: 'retryable',
        attemptedFeatures: [],
        authorizationFailure: {
          stage: 'availability',
          code:
            authorization.availability === 'unsupportedFeature'
              ? 'unsupportedFeature'
              : 'healthDataUnavailable',
        },
      } satisfies HealthKitAutoSyncConfigurationResult,
      eligible,
    );
  }

  if ((await options.mayRefreshAfterAuthorization?.()) === false)
    return { status: 'skipped', attemptedFeatures: [] };
  reportHealthImportDiagnostic('authorization_completed');
  try {
    options.onAuthorizationCompleted?.();
  } catch {
    // A caller that leaves early must not interrupt the first refresh.
  }

  // Reviewing workout or medication access may reveal existing samples the old
  // anchor didn't see. Explicit review can reread those pages; launch stays incremental.
  return refreshHealthKitAutoSyncSelection({
    ...options,
    refreshMedicationDoseHistory: selected.includes('medications'),
    replayWorkoutHistoryAfterReview:
      selected.includes('workouts') &&
      authorization.requestedFeatures.includes('workouts') &&
      !authorization.unsupportedFeatures.includes('workouts'),
  });
}

async function saveRetryableStatus(
  options: ConfigureHealthKitAutoSyncOptions,
  settleStatus: ReturnType<typeof beginAggregateSyncStatus>,
): Promise<void> {
  try {
    await saveHealthKitAutoSyncStatus(
      options.repository,
      'retryable',
      options.now,
      options.progressOwnerCurrent,
      settleStatus,
    );
  } catch {
    // The saved selection remains retryable even when its aggregate status cannot be stored.
  }
}

function mapAuthorizationFailure(
  error: unknown,
): HealthKitAuthorizationFailure {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined;
  switch (code) {
    case 'HEALTHKIT_AUTHORIZATION_STANDARD_REQUEST_FAILED':
      return { stage: 'standardRequest', code: 'requestFailed' };
    case 'HEALTHKIT_AUTHORIZATION_MEDICATION_REQUEST_FAILED':
      return { stage: 'medicationRequest', code: 'requestFailed' };
    case 'HEALTHKIT_AUTHORIZATION_PRESENTATION_UNAVAILABLE':
      return { stage: 'presentation', code: 'presentationUnavailable' };
    default:
      // Do not copy native descriptions into Settings, where they may vary by device or account.
      return { stage: 'authorization', code: 'requestFailed' };
  }
}
