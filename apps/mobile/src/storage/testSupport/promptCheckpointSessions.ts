import type { SqlDatabase } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  setupConversationActiveModel,
  type ConversationModelIdentity,
} from '../continuousConversationStorage';
import { promptPrefixWitness } from '../conversationPromptSession';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';

/** Synthetic Conversation sessions for prompt checkpoint storage tests. */
export const signal = new AbortController().signal;
export const route = 'synthetic-route:model-a:account-a';
const createdAt = '2026-12-15T00:00:00.000Z';

/** Each test can close every connection and reopen the same SQLite file. */
export async function withPromptCheckpointFile(
  run: (path: string) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), 'orot-prompt-checkpoint-'));
  try {
    await run(join(dir, 'synthetic.db'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Make a stored conversation the one that the app uses with this model. */
export const selectForModel = (
  database: SqlDatabase,
  sessionId: string,
  { providerId, modelId }: ConversationModelIdentity,
) =>
  database.transaction(async tx => {
    await setupConversationActiveModel(tx);
    await tx.execute(
      `INSERT INTO conversation_active_model (singleton, provider_id, model_id, session_id, generation, created_at)
        SELECT 1, ?, ?, ?, generation, ? FROM conversation_artifact_generation`,
      [providerId, modelId, sessionId, createdAt],
    );
  });

export async function sessionFixture(
  databasePath?: string,
  /** Follows every answer, for turns of some length. */
  padding = '',
) {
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
      answer: `Synthetic answer ${id}${padding}`,
      sources: [],
    });
  };
  return { fixture, storage, session, append };
}

export type PromptSession = Pick<
  Awaited<ReturnType<typeof sessionFixture>>,
  'storage' | 'session'
>;
/** Two connections share one synthetic session. Tests can nest a second
 * request inside a pending summary, then verify the result after a full close. */
export async function withPromptSessionConnections(
  exercise: (
    first: Awaited<ReturnType<typeof sessionFixture>>,
    second: PromptSession,
    db: SqlDatabase,
  ) => Promise<void>,
  reopen?: (target: PromptSession, db: SqlDatabase) => Promise<void>,
  openConnection: (
    path: string,
  ) => ReturnType<
    typeof createHealthEvidenceTestDatabase
  > = createHealthEvidenceTestDatabase,
  padding?: string,
) {
  await withPromptCheckpointFile(async path => {
    const first = await sessionFixture(path, padding);
    const second = openConnection(path);
    const { session } = first;
    try {
      for (let n = 1; n <= 20; n++) await first.append(`turn-${n}`, n);
      const storage = createConversationArtifactStorage(second.database);
      await exercise(first, { storage, session }, second.database);
    } finally {
      second.close();
      first.fixture.close();
    }
    if (!reopen) return;
    const opened = openConnection(path);
    try {
      const storage = createConversationArtifactStorage(opened.database);
      await reopen({ storage, session }, opened.database);
    } finally {
      opened.close();
    }
  });
}

export async function publishPrefix(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  session: { id: string; version: number },
  count: number,
  routeKey = route,
  generation?: string,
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
    generation
      ? {
          generation,
          previous: null,
          tail: promptPrefixWitness(turns!.slice(count), turns!.length - count)
            .entries,
        }
      : undefined,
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
