import { NativeModules } from 'react-native';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import {
  closeLocalAgentMemory,
  openLocalAgentMemory,
} from '../localAgentMemory';
import { localMemoryProvider } from '../localMemoryProvider';
import {
  enqueueExistingHistoryMemories,
  processStatementMemoryJobs,
} from '../userStatementMemoryProcessing';

/** One synthetic word per memory kind. Each word occurs only in its own
 * original, so finding it anywhere proves which stored memory arrived. */
export const memoryMarkers = {
  statement: '라일락',
  history: '수국',
  question: '은방울',
} as const;

const sessionId = 'synthetic-statement-session';

/** Everything the lookups below may ask for. Its words are in no memory. */
export const memoryLookupQuery = '이전에 남긴 내용';

/** The on-device embedder alone is replaced. A statement is always the closest
 * match, so an unfiltered lookup returns statements first. */
export function statementFirstEmbedding() {
  return {
    prepare: async (_id: string, progress: (a: number, b: number) => void) =>
      progress(1, 1),
    embedBatch: async (texts: readonly string[]) =>
      texts.map(text => {
        const away =
          text.includes(memoryMarkers.history) ||
          text.includes(memoryMarkers.question);
        return Array.from({ length: 384 }, (_, index) =>
          index === 0 ? (away ? 0.6 : 1) : index === 1 && away ? 0.8 : 0,
        );
      }),
    cancel: () => {},
  };
}

/** Stores the three kinds through the writers the app uses: a completed
 * Conversation turn, the past health history form, and a reviewed visit
 * question. `own` hands the database to the test's storage module mock. */
export async function openStoredMemoryKinds(
  own: (database: SqlDatabase | undefined) => void,
  statements = 1,
) {
  const priorDigest = NativeModules.OrotConsentFingerprint;
  installFingerprint();
  const visit = await visitHealthFixture('measurements');
  const { database } = visit;
  own(database);
  const close = async () => {
    await closeLocalAgentMemory();
    own(undefined);
    visit.close();
    NativeModules.OrotConsentFingerprint = priorDigest;
  };
  try {
    const memory = await openLocalAgentMemory(localMemoryProvider());
    const answers = createConversationArtifactStorage(database);
    await answers.createSession(sessionId, await answers.currentGeneration());
    for (let index = 0; index < statements; index += 1)
      await answers.append({
        id: `synthetic-statement-${index}`,
        sessionId,
        createdAt: '2026-10-02T10:00:00.000Z',
        providerId: 'synthetic',
        modelId: 'synthetic',
        status: 'complete',
        question: `저는 ${memoryMarkers.statement} 향을 ${index + 1}번째로 선호합니다`,
        answer: 'Synthetic answer',
        sources: [],
      });
    await createManualHistoryRepository(database).create({
      kind: 'note',
      title: '합성 과거력',
      details: `${memoryMarkers.history} 꽃가루로 진료를 받은 적이 있어요.`,
      effectiveDate: { status: 'unknown' },
    });
    await enqueueExistingHistoryMemories(database);
    // One drain is bounded; the app repeats it until the queue is empty.
    for (let drained = 0; drained <= statements; drained += 10)
      await processStatementMemoryJobs(database, memory);
    await visit.save({
      memory,
      questions: [
        {
          ...visit.question,
          questionText: `${memoryMarkers.question} 기록의 변화를 다음 진료에서 어떻게 확인할까요?`,
        },
      ],
    });
  } catch (error) {
    await close();
    throw error;
  }
  const storage = new SqlCipherAgentMemoryStorage(database);
  return {
    database,
    storage,
    close,
    /** Every stored memory byte, to compare before and after a lookup. */
    stored: async () =>
      (
        await database.execute(
          'SELECT id, record_json FROM agent_memory_records ORDER BY id',
        )
      ).rows,
    record: async (kind: keyof typeof memoryMarkers) => {
      const found = (await storage.listRecords()).find(row =>
        row.text.includes(memoryMarkers[kind]),
      );
      if (!found) throw new Error('Missing stored memory: ' + kind);
      return found;
    },
  };
}

/** The kinds whose word occurs in what a lookup or a request carried. */
export function memoryKindsIn(value: unknown) {
  const text = JSON.stringify(value);
  return (Object.keys(memoryMarkers) as (keyof typeof memoryMarkers)[]).filter(
    kind => text.includes(memoryMarkers[kind]),
  );
}
