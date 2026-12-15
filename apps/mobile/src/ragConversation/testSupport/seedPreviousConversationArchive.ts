import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';

export const plan = {
  ...apple,
  provider: { ...apple.provider, id: 'chatgpt-plan:synthetic:previous' },
  modelId: 'previous',
};
export const selectionOf = (option: typeof apple) => ({
  providerId: option.provider.id,
  modelId: option.modelId,
});

const at = '2026-11-16T00:00:00.000Z';
export const final = 'Synthetic committed final reply';
export const oldQuestion = 'Synthetic prior authored question';

type ModelSelection = { providerId: string; modelId: string };

/** Write a completed prior turn and replace its owner before the test reopens the file. */
export async function seedPreviousConversationArchive(
  database: SqlDatabase,
  {
    previous,
    current,
    opening,
    includeSources,
    signal,
  }: {
    previous: ModelSelection;
    current: ModelSelection;
    opening?: string;
    includeSources: boolean;
    signal: AbortSignal;
  },
) {
  await prepareBorrowedDatabase(database);
  const repository = createRecordRepository(database);
  const observedAt = '2026-10-01T01:00:00Z';
  const related = healthObservation('related', 'heart_rate', observedAt);
  const unrelated = healthObservation('unrelated', 'heart_rate', observedAt);
  const revision = fingerprint(related);
  if (includeSources) {
    await repository.put('health_observation', related);
    await repository.put('health_observation', unrelated);
  }
  const oldStorage = createConversationArtifactStorage(database);
  const original = await oldStorage.continuousSession(
    previous,
    'prior',
    at,
    signal,
  );
  const request = {
    id: 'prior-turn',
    sessionId: original.id,
    sessionVersion: original.version,
    question: oldQuestion,
    createdAt: at,
  };
  await oldStorage.startRequest(request);
  if (opening !== undefined)
    await oldStorage.writeReviewedOpening({
      ...request,
      version: original.version,
      opening: { callId: 'approved', text: opening },
      current: () => true,
      signal,
    });
  await oldStorage.append({
    ...request,
    ...previous,
    status: 'complete',
    answer: final,
    sources: includeSources
      ? [
          {
            reference: {
              sourceKind: 'personal_record',
              sourceId: related.id,
              evidenceId: related.id,
              sourceRevision: revision,
              evidenceRevision: revision,
              reviewState: 'unreviewed',
              locator: null,
              effectiveTime: null,
            },
            records: [{ kind: 'health_observation', id: related.id, revision }],
          },
        ]
      : [],
  });
  const chosen = await oldStorage.continuousSession(
    current,
    'new-owner',
    at,
    signal,
  );
  return { original, chosen, related, unrelated };
}
