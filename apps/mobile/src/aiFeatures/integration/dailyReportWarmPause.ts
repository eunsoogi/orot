import { resumedSelection } from './analysisInputOwner';
import { resumeDailyDocumentHandoff } from './dailyReportProviderSelection';
import { dailyReportWarmProviderGuard } from './dailyReportWarmProviderGuard';
import { readDailyReportWarmSettingsOwner } from '../../agent/execution/dailyReportWarmSettingsOwner';
import {
  dailyReportResumeProof,
  type DailyReportResumeSettings,
} from './dailyReportResumeProof';
import { fingerprint } from './evidenceUtils';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { DailyReportWarmCheckpointIdentity } from '../../storage/dailyReportPreDispatchCheckpoint';
import type { createDailyReportWarmCheckpoint } from '../../storage/dailyReportPreDispatchCheckpoint';
import type {
  DailyReportResume,
  DailyReportServiceRequest,
} from './dailyReportTypes';
import type { DailyReportSupplement } from './dailyReportSupplement';
import type { createDailyReportSnapshotRefresh } from './dailyReportSnapshotRefresh';
import type { SelectedAiResolution } from './provider';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';

type CheckpointFactory = (
  identity: DailyReportWarmCheckpointIdentity,
) => ReturnType<typeof createDailyReportWarmCheckpoint>;

/** Operates only before either report or opening owns a provider dispatch.
 * `true` means that nothing paused. A refusal carries its reason, never a stop. */
export async function dailyReportWarmPause(input: {
  readonly request: DailyReportServiceRequest;
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  readonly initial: DailyReportSnapshotResult;
  readonly checkpoint: CheckpointFactory | undefined;
  readonly inspect: () => ReturnType<
    ReturnType<typeof createDailyReportSnapshotRefresh>['inspect']
  >;
  readonly supplement?: DailyReportSupplement;
  readonly fingerprint: string;
  readonly dayCurrent: () => boolean;
}): Promise<true | DailyReportResume> {
  const { request, selected } = input;
  const observer = request.observer;
  const session = observer?.retentionSession;
  const requestId = observer?.retentionRequestId;
  if (
    !input.checkpoint ||
    observer?.photoInput ||
    !session ||
    !requestId ||
    !observer?.onWorkflowPauseController ||
    !observer.onWorkflowPaused
  )
    return true;
  const settings: DailyReportResumeSettings = {};
  const current = () =>
    !request.signal.aborted &&
    input.dayCurrent() &&
    (!settings.paused || settings.paused.isCurrent());
  let pauseRequested = false;
  observer.onWorkflowPauseController(() => {
    pauseRequested = true;
  });
  if (!pauseRequested) return true;

  const native = conversationExecutionNative();
  const unlocked = async () =>
    native?.bridgeAvailable === true &&
    (await native.protectedDataAvailable()) === true;
  const active = () => AppState.currentState === 'active';
  const proof = dailyReportResumeProof({
    ...input,
    settings,
    active,
    unlocked,
  });
  const refuse = async (
    ...known: Parameters<typeof proof.reason>
  ): Promise<DailyReportResume> => ({
    status: 'failed',
    code: await proof.reason(...known),
  });
  const eligible = async () => current() && (await unlocked()) && current();

  try {
    if (!(await eligible())) return await refuse();
    settings.paused =
      (await readDailyReportWarmSettingsOwner(selected, request.signal)) ??
      undefined;
    if (!settings.paused || !(await eligible())) return await refuse();
    const checkpoint = input.checkpoint({
      requestId,
      sessionId: session.id,
      sessionVersion: session.version,
      fingerprint: fingerprint([input.fingerprint, settings.paused.identity]),
    });
    if (
      !(await checkpoint.arm(current)) ||
      !(await checkpoint.pause(current)) ||
      !(await observer.onWorkflowPaused('background-paused'))
    )
      return await refuse();
    const foreground = () => current() && active();
    // An app that is not active when Continue is pressed is always refused. Its
    // other reasons are still checked first, because they come before it.
    const pressedActive = active();
    // The day waits for the settings read, because a changed consent comes first.
    if (
      request.signal.aborted ||
      !settings.paused.isCurrent() ||
      !(await unlocked())
    )
      return await refuse();
    settings.renewed = await readDailyReportWarmSettingsOwner(
      selected,
      request.signal,
    );
    if (proof.settingsChanged() || !(await eligible())) return await refuse();
    const sources = await proof.sources();
    if (sources.status !== 'current') return await refuse(sources);
    const refreshed = sources.snapshot;
    if (!pressedActive || !foreground() || !(await eligible()))
      return await refuse(sources);
    // The one-use SQLite claim is consumed before either opening/final may start;
    // a cloud model still passes independent current Settings consent at real dispatch.
    if (
      !(await checkpoint.claim(foreground)) ||
      !(await checkpoint.markDispatchPossible(
        foreground,
        refreshed.sourceSnapshot,
      )) ||
      !(await eligible()) ||
      !foreground()
    )
      return await refuse(undefined, refreshed);
    // Foreground is required to start Continue. Thereafter its own lifetime
    // signal and protected-data proof, not AppState, fence permitted background.
    const dispatch = async () =>
      (await eligible()) &&
      (await checkpoint.dispatchStillCurrent(
        current,
        refreshed.sourceSnapshot,
      )) &&
      (await eligible());
    const provider = dailyReportWarmProviderGuard(
      selected.provider,
      current,
      dispatch,
    );
    const resumed = resumedSelection(selected, provider);
    resumeDailyDocumentHandoff(selected, resumed);
    return {
      status: 'resumed',
      selected: resumed,
      refusal: () => proof.reason(undefined, refreshed),
    };
  } catch {
    return refuse();
  }
}
