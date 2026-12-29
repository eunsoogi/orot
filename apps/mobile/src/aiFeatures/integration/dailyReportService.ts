import { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import { createDailyScopedSnapshotOwner } from '../../healthEvidence/healthContext/dailyReportScopedSnapshot';
import {
  createDailyReportWarmCheckpoint,
  prepareDailyReportWarmCheckpointSchema,
} from '../../storage/dailyReportPreDispatchCheckpoint';
import { carriedReportSaved } from '../../carriedSummary/carriedSummaryRuns';
import { fingerprint } from './evidenceUtils';
import { dailyReportWarmPause } from './dailyReportWarmPause';
import { createDailyReportSnapshotRefresh } from './dailyReportSnapshotRefresh';
import { createDailyReportRecoveryBridge } from './dailyReportRecoveryBridge';
import { conversationConsentScope } from './conversationBackgroundProvider';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import {
  boundedDailyReport,
  createDailyReportDeadlineContext,
  dailyReportDeadlineFailure,
} from './dailyReportDeadline';
import { runDailyReport } from './dailyReportServiceRun';
import type {
  DailyReportDeadlineContext,
  DailyReportServiceInput,
  DailyReportServiceRequest,
} from './dailyReportTypes';

/** One explicit operation shares identity, source validation and storage for both entry points. */
export function createDailyReportService(
  input: DailyReportServiceInput,
  sharedDeadlineContext?: DailyReportDeadlineContext,
) {
  const data = createLocalEvidenceData(input.database);
  const storage = createDailyReportStorage(
    input.database,
    input.calendarReader,
  );
  return (request: DailyReportServiceRequest) => {
    // Explicit finite callers share stage diagnostics; interactive work is only cancelled by its owner.
    const deadlineContext =
      sharedDeadlineContext ?? createDailyReportDeadlineContext();
    return boundedDailyReport(
      request.signal,
      input.timeoutMs ?? null,
      async signal => {
        const lifetime = new ScopedHealthRun(signal);
        const warmMetadata =
          !!input.isWarmDayCurrent &&
          !!request.observer?.retentionSession &&
          !!request.observer?.retentionRequestId &&
          !!request.observer.onWorkflowPauseController &&
          !!request.observer.onWorkflowPaused;
        const scopeOwner = createDailyScopedSnapshotOwner(
          input.database,
          lifetime,
          warmMetadata,
        );
        try {
          return await runDailyReport(
            {
              ...input,
              links: !request.scope.sourceIds
                ? { database: input.database }
                : undefined,
              consent: conversationConsentScope(
                input.consent,
                request.observer,
              ),
              data,
              readScopedInitialSnapshot: async (
                calendar,
                scope,
                readSignal,
              ) => {
                if (warmMetadata)
                  await prepareDailyReportWarmCheckpointSchema(input.database);
                return scopeOwner.read(calendar, scope, readSignal);
              },
              prepareSnapshotRefresh: (original, calendar, scope) =>
                createDailyReportSnapshotRefresh(
                  input.database,
                  original,
                  calendar,
                  scope,
                  scopeOwner,
                ),
              pauseBeforeOpening: input.isWarmDayCurrent
                ? (turn, selected, initial, calendar, runId, supplement) =>
                    dailyReportWarmPause({
                      request: turn,
                      selected,
                      initial,
                      checkpoint: identity =>
                        createDailyReportWarmCheckpoint(
                          input.database,
                          identity,
                        ),
                      supplement,
                      inspect: () =>
                        createDailyReportSnapshotRefresh(
                          input.database,
                          initial,
                          calendar,
                          turn.scope,
                        ).inspect(turn.signal),
                      dayCurrent: () =>
                        input.isWarmDayCurrent?.(calendar.identity) === true,
                      fingerprint: fingerprint({
                        runId,
                        day: calendar.identity,
                        mode: turn.mode,
                        provider: selected.provider.id,
                        model: selected.modelId,
                        recipient: selected.recipient,
                        scope: turn.scope,
                        source: initial.sourceSnapshot.revision,
                        deletion: initial.sourceSnapshot.deletionGeneration,
                      }),
                    })
                : undefined,
              storage,
              onReportSaved: runId =>
                carriedReportSaved(input.database, {
                  kind: 'daily',
                  id: runId,
                  revision: '',
                }),
              deadlineContext,
              stageRecovery: createDailyReportRecoveryBridge(
                input.database,
                input.calendarReader,
              ),
            },
            { ...request, signal },
          );
        } finally {
          await lifetime.dispose();
        }
      },
      () => dailyReportDeadlineFailure(deadlineContext),
      deadlineContext,
    );
  };
}
