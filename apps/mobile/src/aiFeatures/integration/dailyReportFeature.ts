import { askDailyLink } from './dailyLinkConsent';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/useInferenceConsent';
import { createDailyReportRecoveryActions } from './dailyReportRecoveryActions';
import { createDailyReportIdentity } from '@orot/domain';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { currentDailyReportContextRequest } from '../../healthEvidence/healthContext/dailyReportWindow';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { dailyDocumentOwner } from './dailyDocumentOwner';
import { createDailyReportService } from './dailyReportService';
import { createDailyReportRequests } from './dailyReportRequests';
import {
  boundedDailyReport,
  createDailyReportDeadlineContext,
  dailyReportDeadlineFailure,
} from './dailyReportDeadline';
import { previewDailyReport } from './dailyReportPreview';
import {
  openDailyReportDatabase,
  openDailyReportPresentationOwner,
} from './openDailyReportDatabase';
import { operationRunId } from './featureRunIdentity';
import { resolveSelectedAiProvider } from './provider';
import type { AiFeatureServiceDependencies } from './featureServiceDependencies';
import { reportDailyModelDiagnostic } from './dailyReportFailureDiagnostics';
import { deviceTimeZone } from '../../i18n/civilTime';

export function dailyReportDeviceIdentity(now = new Date().toISOString()) {
  // A changed device timezone requires a new explicit today selection.
  const current = currentDailyReportContextRequest(now, deviceTimeZone());
  return current.status === 'ready'
    ? createDailyReportIdentity(
        current.request.localDate,
        current.request.timeZone,
      )
    : null;
}

/** Reuses the encrypted store and consent-aware generator across all report entries. */
export function createDailyReportFeature(
  consent: ExecutionConsentPort,
  dependencies: AiFeatureServiceDependencies,
) {
  const currentIdentity = (_timeZone?: string, now?: string) =>
    dailyReportDeviceIdentity(now);
  const requests = createDailyReportRequests({
    currentIdentity,
    lookup: async (identity, signal, mode) => {
      try {
        if (mode === 'overview-presentation') {
          // Saved values only. If the store owner changes during the read,
          // read the new owner's saved values instead (never a check).
          let owner = await openDailyReportPresentationOwner();
          let result = await createDailyReportStorage(owner.database).lookup(
            identity,
            signal,
            mode,
          );
          if (!owner.current() && !signal?.aborted) {
            owner = await openDailyReportPresentationOwner();
            result = await createDailyReportStorage(owner.database).lookup(
              identity,
              signal,
              mode,
            );
          }
          if (!owner.current()) return { status: 'error' as const };
          return result.status === 'saved' ||
            result.status === 'missing' ||
            result.status === 'deleted' ||
            result.status === 'stale'
            ? { ...result, presentationOwner: owner.current }
            : result;
        }
        if (mode === 'saved-source') {
          let current: (() => boolean) | undefined;
          const database = await openDailyReportDatabase(owner => {
            current = owner;
          });
          const result = await createDailyReportStorage(database).lookup(
            identity,
            signal,
            mode,
          );
          if (current?.() === false || signal?.aborted)
            return { status: 'error' as const };
          // Only the bound stock opener can add supplemental display authority.
          // Existing ordinary citation adapters need not mint that capability.
          return result.status === 'saved' && current
            ? { ...result, presentationOwner: current }
            : result;
        }
        return await createDailyReportStorage(
          await openDailyReportDatabase(),
        ).lookup(identity, signal, mode);
      } catch {
        reportDailyModelDiagnostic('persistence', 'failed');
        return { status: 'error' as const };
      }
    },
    run: (identity, mode, signal, observer, interactive) => {
      // Share cancellation and stage diagnostics from storage opening through generation.
      // Interactive reports have no app-imposed wall-clock deadline.
      const deadlineContext = createDailyReportDeadlineContext('report_read');
      return boundedDailyReport(
        signal,
        null,
        async operationSignal => {
          let db: SqlDatabase;
          let databaseCurrent: (() => boolean) | undefined;
          try {
            db = await openDailyReportDatabase(current => {
              databaseCurrent = current;
            });
          } catch {
            if (operationSignal.aborted)
              return {
                status: 'failed' as const,
                code: 'cancelled' as const,
              };
            // The saved-report lookup cannot run until the encrypted store opens.
            reportDailyModelDiagnostic('persistence', 'failed');
            return {
              status: 'failed' as const,
              code: 'report_read_failed' as const,
            };
          }
          if (operationSignal.aborted)
            return {
              status: 'failed' as const,
              code: 'cancelled' as const,
            };
          try {
            // Capture the cutoff after the database opens, and bind generation to that same day.
            const cutoff = new Date().toISOString();
            if (
              currentIdentity(identity.timeZone, cutoff)?.key !== identity.key
            )
              return {
                status: 'failed' as const,
                code: 'day_changed' as const,
              };
            let first = true;
            const run = createDailyReportService(
              {
                database: db,
                askDailyLink: interactive ? askDailyLink : undefined,
                openNativeDailyDocumentOwner: dailyDocumentOwner(
                  day =>
                    databaseCurrent?.() === true &&
                    currentIdentity()?.key === day.key,
                ),
                consent,
                isWarmDayCurrent: isSettingsOnlyExecutionConsent(consent)
                  ? admitted =>
                      dailyReportDeviceIdentity()?.key === admitted.key
                  : undefined,
                now: () => {
                  if (first) {
                    first = false;
                    return cutoff;
                  }
                  return new Date().toISOString();
                },
                createRunId:
                  dependencies.createOperationRunId ?? operationRunId,
                resolveSelected: (selectionSignal, isCurrent) =>
                  resolveSelectedAiProvider(
                    dependencies.selectedAi,
                    undefined,
                    {
                      kind: 'report',
                      signal: selectionSignal,
                      isCurrent,
                    },
                  ),
                captureSelectionCurrent: dependencies.selectedAi
                  ? undefined
                  : () => {
                      const selected = providerSelectionStore.liveWitness();
                      const credential = chatGPTCredentialMutation.capture();
                      if (selected && credential)
                        return () => selected() && credential();
                    },
              },
              deadlineContext,
            );
            return await run({
              timeZone: identity.timeZone,
              scope: {},
              mode,
              signal: operationSignal,
              observer,
            });
          } catch {
            if (operationSignal.aborted)
              return {
                status: 'failed' as const,
                code: 'cancelled' as const,
              };
            reportDailyModelDiagnostic('workflow', 'other');
            return {
              status: 'failed' as const,
              code: 'error' as const,
            };
          }
        },
        () => dailyReportDeadlineFailure(deadlineContext),
        deadlineContext,
      );
    },
  });
  return {
    ...requests,
    ...createDailyReportRecoveryActions({
      database: openDailyReportDatabase,
      currentIdentity,
    }),
    preview: (
      identity: Parameters<typeof previewDailyReport>[0]['identity'],
      signal: AbortSignal,
    ) =>
      previewDailyReport({
        identity,
        signal,
        now: new Date().toISOString(),
        openDatabase: openDailyReportDatabase,
      }),
  };
}
