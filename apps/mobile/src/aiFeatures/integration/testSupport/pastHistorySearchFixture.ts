import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { installConsentFingerprint } from '../../../../test-support/consentFingerprint';
import { openMigratedMemoryDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  evidenceSpan,
  sourceRecord,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { localE5NativeBackend } from '../../../rag/localE5NativeBackend';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { earlierConversationNote } from '../../../storage/testSupport/earlierConversationNote';
import * as secureDatabase from '../../../storage/secureDatabase';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { openAiFeatureLocalData } from '../localData';
import { createPrivateEvidenceRag } from '../privateEvidenceRag';

export const pastHistoryWords = {
  /** Said in Conversation and confirmed there, without a date. */
  confirmed: '합성 천식 진단을 받았어요.',
  /** Typed by the person with a known date. */
  typed: '합성 맹장 수술',
  typedDate: '2026-10-02',
  /** Records of other kinds. */
  note: evidenceSpan.text,
  measurement: 'heart_rate',
} as const;

/** One confirmed and one typed past health history entry with records of other
 * kinds, written by the app's own writers. The data is opened as the app opens
 * it, over the real encrypted-index adapter and its deletion guard; only the
 * native database, digest and embedding ports are synthetic. The calling test
 * mocks `ownedRepositories` and `localE5Backend`. */
export async function pastHistorySearchFixture() {
  const restoreFingerprint = installConsentFingerprint();
  // Equal vectors, so ranking never hides a record the search may return.
  const { dimension } = LOCAL_EMBEDDING_IDENTITY;
  const vector = Array.from({ length: dimension }, () =>
    Math.sqrt(1 / dimension),
  );
  jest
    .mocked(localE5NativeBackend.embedBatch)
    .mockImplementation(async texts => texts.map(() => vector));
  // This adapter queues transactions, as the app's connection does.
  const { database, close } = await openMigratedMemoryDatabase();
  const records = createRecordRepository(database);
  const secure = jest.mocked(secureDatabase);
  secure.openLocalAgentMemoryDatabase.mockResolvedValue(database);
  secure.openLocalStorage.mockResolvedValue(records);
  secure.isCurrentLocalAgentMemoryDatabase.mockImplementation(
    owner => owner === database,
  );
  secure.isCurrentLocalRecordRepository.mockImplementation(
    owner => owner === records,
  );

  await records.put('source_record', sourceRecord as never);
  await records.put('evidence_span', evidenceSpan as never);
  await records.put(
    'health_observation',
    healthObservation(
      'synthetic-heart-rate',
      pastHistoryWords.measurement,
      '2026-10-01T01:00:00Z',
    ),
  );

  return {
    database,
    records,
    async saveHistory() {
      const typed = await records.manualHistory.create({
        kind: 'procedure',
        title: pastHistoryWords.typed,
        details: 'Synthetic typed details',
        effectiveDate: { status: 'known', date: pastHistoryWords.typedDate },
      });
      const storage = createConversationArtifactStorage(
        database,
        owner => owner === database,
      );
      const request = {
        sessionId: 'synthetic-session',
        sessionVersion: 0,
        question: '과거 건강 기록으로 저장해 줘: ' + pastHistoryWords.confirmed,
      };
      await storage.createSession(
        request.sessionId,
        await storage.currentGeneration(),
      );
      await storage.startRequest({
        id: 'synthetic-request',
        ...request,
        createdAt: '2026-10-03T00:00:00.000Z',
      });
      const confirmed = await earlierConversationNote(database, {
        requestId: 'synthetic-request',
        sessionId: request.sessionId,
        text: pastHistoryWords.confirmed,
        kind: 'record',
      });
      return { typed: typed.id, confirmed };
    },
    /** What one turn of a feature gets: the index holds stored identities and
     * the model sees aliases. */
    async openTurn() {
      const local = await openAiFeatureLocalData();
      const registry = new LocalEvidenceReferenceRegistry();
      return {
        registry,
        data: { ...local, rag: createPrivateEvidenceRag(local.rag, registry) },
      };
    },
    close() {
      restoreFingerprint();
      close();
    },
  };
}
