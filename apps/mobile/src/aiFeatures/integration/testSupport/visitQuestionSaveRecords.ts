import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import type { SavedRecordSummarySource } from '../../../diseaseHypotheses/savedSummaries';
import { questions } from '../../../routes/overview/testSupport/visitReplyScripts';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';

export type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
export type Artifacts = ReturnType<typeof createConversationArtifactStorage>;

/** One cited period per topic, so that a question can cite up to three. */
export async function putThreeTopics(f: Fixture) {
  const { records } = f;
  await putHeartRate(f, 'heart-rate', 71, '2026-10-01T01:00:00Z');
  const { provenance, reviewState } = healthObservation('any', 'any', now);
  const at = '2026-10-02T01:00:00Z';
  await records.put('symptom_entry', {
    ...{ status: 'active', id: 'symptom', description: '합성 두통' },
    ...{ effectiveAt: at, recordedAt: at, ingestedAt: at, severity: 3 },
    ...{ provenance, reviewState },
  } as never);
}

/** One more heart rate in the period that a question about it cites. */
export const putHeartRate = (
  { records }: Fixture,
  id: string,
  amount: number,
  at: string,
) =>
  records.put('health_observation', {
    ...healthObservation(id, 'heart_rate', at),
    ingestedAt: now,
    value: { kind: 'quantity', amount, unit: 'count/min' },
  });

/** Earlier AI answers, each in a saved conversation of its own. */
export async function putEarlierAnswers(
  artifacts: Artifacts,
  count: number,
  /** What each answer cited. */
  sources: readonly SavedRecordSummarySource[] = [],
) {
  for (let index = 0; index < count; index += 1) {
    const sessionId = `earlier-${index}`;
    const generation = await artifacts.currentGeneration();
    await artifacts.createSession(sessionId, generation);
    await artifacts.append({
      ...{ id: `earlier-turn-${index}`, sessionId, status: 'complete' },
      createdAt: `2026-10-05T00:0${index}:00.000Z`,
      ...{ providerId: 'provider', modelId: 'model' },
      question: `합성 질문 ${index}`,
      answer: `합성 이전 정리 ${index}`,
      ...{ sources, citations: sources.map(({ reference }) => reference) },
    });
  }
}

export const questionTexts = [
  '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?',
  '심박수 기록은 다음 진료에서 어떻게 확인하면 좋을까요?',
  '두통 기록은 다음 진료에서 어떻게 이야기할까요?',
];

/** One reply with a question for each entry of `cites`. */
export function questionsReply(
  cites: readonly (readonly number[])[],
  texts: readonly string[] = questionTexts,
  rationale?: string,
) {
  const reply = JSON.parse(questions().text);
  const [template] = reply.value.questions;
  const ids = cites.map(entry => entry.map(number => `evidence-${number}`));
  reply.value.questions = ids.map((evidenceIds, index) => ({
    ...template,
    questionText: texts[index],
    ...(rationale ? { rationale } : {}),
    evidenceIds,
  }));
  reply.citations = [...new Set(ids.flat())];
  return { text: JSON.stringify(reply) };
}
