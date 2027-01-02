import type { ExecutionConsentPort } from '@orot/agent-runtime';
import {
  cacheRecapResult,
  createVisitQuestionRecordRepository,
  loadCurrentRecapInput,
  commitRecapResult,
  readCurrentRecapResult,
  readRecapBinding,
} from '@orot/storage';
import {
  recapResultSourceState,
  type RecapResult,
  type TranscriptEvidenceSegment,
} from '@orot/domain';
import type { SqlDatabase } from '@orot/storage';
import { carriedReportSaved } from '../carriedSummary/carriedSummaryRuns';
import { carriedRevision } from '../storage/carriedSummaryRevision';
import { createRecapCompletion } from './recapCompletion';
import type { RecapCompletionPorts } from './recapCompletion';
import { createAutomaticRecapWorkflow } from './automaticRecapWorkflow';
import { publishRecapUpdate } from './recapUpdates';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import {
  canReuseConsent,
  consentRevision,
} from '../agent/execution/consentRevision';

/** Compose the real extractor and official writer with the same durable source reader. */
export function createAutomaticRecapService(
  database: SqlDatabase,
  consent: ExecutionConsentPort,
  resolveSelected?: RecapCompletionPorts['resolveSelected'],
) {
  const loadCurrent = (sourceId: string) =>
    loadCurrentRecapInput(database, sourceId);
  const official = createVisitQuestionRecordRepository(database);
  return (
    initialSourceId: string,
    segments: readonly TranscriptEvidenceSegment[],
    signal: AbortSignal,
  ) => {
    // A write-time correction restarts in this invocation, not whichever
    // provider or recipient the person may have selected meanwhile.
    let owner: string | undefined;
    let ownerCurrent: (() => boolean) | undefined;
    const extract = createRecapCompletion({
      loadInput: sourceId => loadCurrent(sourceId),
      loadCurrent: sourceId =>
        ownerCurrent?.() === false
          ? Promise.resolve(null)
          : loadCurrent(sourceId),
      consent,
      resolveSelected: async () => {
        const selected = await (resolveSelected ?? resolveSelectedAiProvider)();
        if (selected.status !== 'ready') return selected;
        const key = JSON.stringify([
          selected.selection,
          selected.recipient,
          selected.remoteProcessing,
        ]);
        if (
          owner !== undefined &&
          (owner !== key || ownerCurrent?.() === false)
        )
          return { status: 'unavailable' };
        if (owner === undefined) {
          owner = key;
          const selection = resolveSelected
            ? undefined
            : providerSelectionStore.liveWitness();
          const revision = consentRevision();
          ownerCurrent = () =>
            selection?.() !== false &&
            selected.onDeviceSelectionWitness?.isCurrent() !== false &&
            (!selected.remoteProcessing ||
              (consentRevision() === revision && canReuseConsent()));
        }
        return selected;
      },
      onOutcome: async () => {},
    });
    return createAutomaticRecapWorkflow({
      bindingKey: async sourceId =>
        JSON.stringify(await readRecapBinding(database, sourceId)),
      readCurrent: sourceId => readCurrentRecapResult(database, sourceId),
      extract,
      cache: result => cacheRecapResult(database, result, true),
      async restartSource(result, reason) {
        if (ownerCurrent?.() === false) return null;
        const current = await loadCurrent(result.recordingSourceId);
        if (!current) return null;
        const state = recapResultSourceState(result, current);
        if (state === 'corrected') return current.segments;
        if (
          reason !== 'questions-retired' ||
          state !== 'current' ||
          !current.questions.length
        )
          return null;
        return result.preparedQuestions.some(question =>
          current.questions.some(
            item =>
              item.id === question.id &&
              item.questionText === question.questionText &&
              item.revision === question.revision,
          ),
        )
          ? null
          : current.segments;
      },
      async beginStatus(sourceId) {
        const rows = await database.execute(
          'SELECT version FROM recap_bindings WHERE recording_id = ? AND appointment_id IS NOT NULL',
          [sourceId],
        );
        const version = rows.rows[0]?.version;
        return async status => {
          if (typeof version !== 'number') return;
          // A late outcome belongs to the old selection, never to its replacement.
          await database.execute(
            'UPDATE recap_bindings SET work_status = ? WHERE recording_id = ? AND version = ? AND appointment_id IS NOT NULL',
            [status, sourceId, version],
          );
          publishRecapUpdate();
        };
      },
      async saveOfficial(result) {
        const committed: { value: RecapResult | null } = { value: null };
        await official.saveAutomatic(result, {
          loadCurrentInput: async sql => {
            const current = await loadCurrentRecapInput(
              sql,
              result.recordingSourceId,
            );
            if (!current) throw new Error('The recording is no longer linked.');
            return current;
          },
          async finishRecap(sql, current) {
            if (current) await commitRecapResult(sql, result, current);
            committed.value = current;
          },
        });
        if (!committed.value) return 'no_questions' as const;
        const saved = committed.value;
        await carriedReportSaved(database, {
          kind: 'recap',
          id: result.recordingSourceId,
          revision: carriedRevision.recap(JSON.stringify(saved)),
        });
        publishRecapUpdate();
        return 'saved' as const;
      },
    })(initialSourceId, segments, signal);
  };
}
