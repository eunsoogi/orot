import { withConversationReadOperation } from './conversationReadOperation';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { ConversationCaptureOwner } from './evidenceCaptureBatch';
import {
  readOwnedCaptureRows,
  refuseCapturePreparation,
  type CaptureFinalStatus,
} from './captureFinalStatus';
import { ownsConversationStrictReaders } from '../../storage/conversationStrictReadOwner';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { createConversationPageHydration } from './conversationPageHydration';
import { fingerprint } from './evidenceUtils';
import type { restoreConversationArtifact } from './restoreConversationArtifact';

type Hydrated = NonNullable<
  Awaited<ReturnType<typeof restoreConversationArtifact>>
>;
export function conversationCaptureDetail(saved: Hydrated) {
  return {
    metadata: {
      type: 'conversation_turn' as const,
      id: saved.id,
      originFeature: 'record_conversation',
      originSession: saved.sessionId,
      createdAt: saved.createdAt,
      eventTime: null,
      revision: saved.revision,
      providerId: saved.providerId,
      modelId: saved.modelId,
      completion: saved.status,
      review: 'unreviewed' as const,
    },
    content: { question: saved.question, answer: saved.answer },
    sources: saved.sources,
    sourceStatus: saved.sourceStatus,
  };
}

/** A fresh graph per operation, not a reusable validity cache. Hydration still
 * executes summary/research/native checks; only database ancestry checks share a
 * transaction. Unsupported native/treatment roots retain the complete strict read. */
export function createConversationCaptureOwner(input: {
  storage: ReturnType<typeof createConversationArtifactStorage>;
  data: AiFeatureLocalData;
  registry: LocalEvidenceReferenceRegistry;
  boundCaptureOwner?: ConversationCaptureOwner;
}): ConversationCaptureOwner {
  const originalReadMany = input.storage.readMany;
  const originalReadAncestry = input.storage.readManyWithAncestry;
  const originalSessionVersion = input.storage.activeSessionVersion;
  const owned = () =>
    ownsConversationStrictReaders(input.storage) &&
    input.storage.readMany === originalReadMany &&
    input.storage.readManyWithAncestry === originalReadAncestry &&
    input.storage.activeSessionVersion === originalSessionVersion;
  // Legacy custom readers can still positively prove a source, but cannot
  // classify their own exceptions as a retryable stock database failure.
  const current = () => true;
  return {
    registry: input.registry,
    async prepare(requests, signal, reads) {
      if (requests.some(request => request.bound))
        throw new Error('Unexpected bound authority.');
      const sessionsCurrent = async () => {
        for (const request of requests)
          if (
            request.session &&
            (await input.storage.activeSessionVersion(request.session.id)) !==
              request.session.version
          )
            return false;
        return !signal.aborted;
      };
      const sessionStatus = async (): Promise<CaptureFinalStatus> => {
        const result = await readOwnedCaptureRows(
          signal,
          current,
          owned,
          sessionsCurrent,
        );
        return result.status === 'current'
          ? result.rows
            ? 'current'
            : 'changed'
          : result.status;
      };
      const before = await sessionStatus();
      if (before !== 'current')
        return refuseCapturePreparation(requests.length, before);
      const reader = reads?.forStorage(input.storage) ?? input.storage;
      const snapshot = await readOwnedCaptureRows(signal, current, owned, () =>
        reader.readManyWithAncestry(requests.map(item => item.id)),
      );
      if (snapshot.status !== 'current')
        return refuseCapturePreparation(requests.length, snapshot.status);
      const snapshots = snapshot.rows;

      const results: EvidenceSourceReadResult[] = [];
      // If any native-owned ancestor occurs, avoid inferring its freshness from a DB snapshot.
      const strict = [...snapshots.ancestry.values()].some(
        row =>
          row.submittedInput ||
          row.treatmentContext ||
          row.sources.some(
            source => 'kind' in source && source.kind === 'conversation_photo',
          ),
      );
      await withConversationReadOperation(
        input.data,
        async data => {
          const hydrate = createConversationPageHydration(
            { ...input, data, signal },
            snapshots.ancestry,
          );
          for (const [index, request] of requests.entries()) {
            if (signal.aborted) throw new Error('Capture cancelled.');
            const saved = snapshots.items[index];
            if (!saved) {
              results.push({ status: 'missing' });
              continue;
            }
            if (
              fingerprint(saved) !== request.revision ||
              (request.session && saved.sessionId !== request.session.id)
            ) {
              results.push({ status: 'changed' });
              continue;
            }
            if (
              fingerprint(snapshots.ancestry.get(request.id)) !==
              fingerprint(saved)
            )
              throw new Error('Conversation ancestry changed.');
            if (strict) {
              results.push({ status: 'unavailable' });
              continue;
            }
            const restored = await hydrate(request.id).then(value =>
              value ? conversationCaptureDetail(value) : null,
            );
            results.push(
              restored && restored.metadata.revision === request.revision
                ? {
                    status: 'available',
                    document: {
                      sourceKind: 'generated_artifact',
                      metadata: restored.metadata,
                      conversation: restored.content,
                      sources: restored.sources,
                      sourceStatus: restored.sourceStatus,
                    },
                  }
                : { status: 'unavailable' },
            );
          }
        },
        signal,
        reads?.forStorage(input.storage)?.healthContextReportScope,
      );
      return {
        results,
        strict: strict ? requests.map((_, index) => index) : undefined,
        finish: async () => {
          const finalBefore = await sessionStatus();
          if (finalBefore !== 'current') return finalBefore;
          const finalReader = reads?.forStorage(input.storage) ?? input.storage;
          const latest = await readOwnedCaptureRows(
            signal,
            current,
            owned,
            () => finalReader.readMany(requests.map(item => item.id)),
          );
          if (latest.status !== 'current') return latest.status;
          if (signal.aborted) return 'cancelled';
          if (
            latest.rows.length !== requests.length ||
            !latest.rows.every((row, index) =>
              Boolean(row && fingerprint(row) === requests[index]!.revision),
            )
          )
            return 'changed';
          return sessionStatus();
        },
      };
    },
  };
}
