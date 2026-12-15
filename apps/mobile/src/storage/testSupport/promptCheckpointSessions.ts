import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { promptPrefixWitness } from '../conversationPromptSession';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';

/** Synthetic Conversation sessions for prompt checkpoint storage tests. */
export const signal = new AbortController().signal;
export const route = 'synthetic-route:model-a:account-a';
const createdAt = '2026-12-15T00:00:00.000Z';

export async function sessionFixture(databasePath?: string) {
  const fixture = await healthContextFixture(undefined, databasePath);
  const storage = createConversationArtifactStorage(fixture.database);
  const session = { id: 'synthetic-session', version: 0 };
  const generation = await storage.currentGeneration();
  await storage.createSession(session.id, generation);
  await storage.createSession('synthetic-other', generation);
  const append = async (
    id: string,
    minute: number,
    options: { status?: 'complete' | 'partial'; sessionId?: string } = {},
  ) => {
    const row = {
      id,
      sessionId: options.sessionId ?? session.id,
      createdAt: `2026-12-01T00:${String(minute).padStart(2, '0')}:00.000Z`,
      question: `Synthetic question ${id}`,
    };
    const status = options.status ?? 'complete';
    if (status === 'complete')
      await storage.startRequest({ ...row, sessionVersion: 0 });
    await storage.append({
      ...row,
      providerId: apple.provider.id,
      modelId: apple.modelId,
      status,
      answer: `Synthetic answer ${id}`,
      sources: [],
    });
  };
  return { fixture, storage, session, append };
}

export async function publishPrefix(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  session: { id: string; version: number },
  count: number,
  routeKey = route,
) {
  const turns = await storage.readEligiblePromptSession(
    session.id,
    session.version,
    signal,
  );
  return storage.publishPromptCheckpoint(
    {
      sessionId: session.id,
      version: session.version,
      routeKey,
      prefix: promptPrefixWitness(turns!, count),
      payloadKind: 'local_summary',
      payload: 'Synthetic summary of the covered prefix.',
      createdAt,
    },
    signal,
  );
}

export const checkpointCount = async (
  database: Awaited<ReturnType<typeof healthContextFixture>>['database'],
) =>
  (
    await database.execute(
      'SELECT COUNT(*) AS n FROM conversation_prompt_checkpoints',
    )
  ).rows[0]?.n;
