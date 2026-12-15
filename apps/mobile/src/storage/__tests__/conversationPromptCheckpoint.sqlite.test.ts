import {
  mkdtempSync,
  rmSync,
  join,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES,
  promptPrefixWitness,
} from '../conversationPromptSession';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import {
  publishPrefix,
  route,
  sessionFixture,
  signal,
} from '../testSupport/promptCheckpointSessions';

const createdAt = '2026-12-15T00:00:00.000Z';

test('reads the whole eligible session in order beyond the four-turn window', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 1; n <= 12; n++) await append(`turn-${n}`, n);
    await append('partial', 13, { status: 'partial' });
    await append('foreign', 14, { sessionId: 'synthetic-other' });
    const turns = await storage.readEligiblePromptSession(
      session.id,
      session.version,
      signal,
    );
    expect(turns?.map(turn => turn.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `turn-${i + 1}`),
    );
    expect(turns?.[0]).toMatchObject({
      question: 'Synthetic question turn-1',
      answer: 'Synthetic answer turn-1',
    });
    expect(
      await storage.readEligiblePromptSession(session.id, 1, signal),
    ).toBeNull();
    const aborted = new AbortController();
    aborted.abort();
    expect(
      await storage.readEligiblePromptSession(
        session.id,
        session.version,
        aborted.signal,
      ),
    ).toBeNull();
  } finally {
    fixture.close();
  }
});

test('publishes an exact prefix and returns the verbatim tail after reopening', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orot-prompt-checkpoint-'));
  const path = join(dir, 'synthetic.db');
  try {
    const first = await sessionFixture(path);
    try {
      for (let n = 1; n <= 8; n++) await first.append(`turn-${n}`, n);
      expect(await publishPrefix(first.storage, first.session, 6)).toBe(
        'published',
      );
      // A suffix-only append keeps the covered prefix.
      await first.append('turn-9', 9);
    } finally {
      first.fixture.close();
    }
    const reopened = await healthContextFixture(undefined, path);
    try {
      const storage = createConversationArtifactStorage(reopened.database);
      const read = await storage.readPromptCheckpoint(
        'synthetic-session',
        0,
        route,
        signal,
      );
      expect(read).toMatchObject({
        status: 'current',
        payloadKind: 'local_summary',
        payload: 'Synthetic summary of the covered prefix.',
        prefix: { count: 6 },
      });
      if (read.status !== 'current') throw new Error('unreachable');
      expect(read.prefix.entries.map(entry => entry.id)).toEqual(
        Array.from({ length: 6 }, (_, i) => `turn-${i + 1}`),
      );
      expect(read.tail.map(turn => turn.id)).toEqual([
        'turn-7',
        'turn-8',
        'turn-9',
      ]);
      expect(read.tail[2]?.answer).toBe('Synthetic answer turn-9');
      expect(JSON.stringify(read.prefix)).not.toContain('Synthetic question');
      // Another route never reuses this route's checkpoint.
      expect(
        await storage.readPromptCheckpoint(
          'synthetic-session',
          0,
          'synthetic-route:model-b:account-a',
          signal,
        ),
      ).toMatchObject({ status: 'absent' });
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects publication when the prefix or owner changed after the read', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 2; n <= 6; n++) await append(`turn-${n}`, n);
    const turns = await storage.readEligiblePromptSession(
      session.id,
      session.version,
      signal,
    );
    const input = {
      sessionId: session.id,
      version: session.version,
      routeKey: route,
      prefix: promptPrefixWitness(turns!, 4),
      payloadKind: 'local_summary' as const,
      payload: 'Synthetic summary.',
      createdAt,
    };
    // A backdated insert inside the prefix changes its exact order.
    await append('backdated', 1);
    expect(await storage.publishPromptCheckpoint(input, signal)).toBe(
      'prefix_changed',
    );
    expect(
      await storage.publishPromptCheckpoint({ ...input, version: 1 }, signal),
    ).toBe('owner_changed');
    expect(
      await storage.publishPromptCheckpoint(
        {
          ...input,
          payload: 'x'.repeat(MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES + 1),
        },
        signal,
      ),
    ).toBe('invalid');
    expect(
      await storage.publishPromptCheckpoint({ ...input, routeKey: '' }, signal),
    ).toBe('invalid');
    const aborted = new AbortController();
    aborted.abort();
    expect(await storage.publishPromptCheckpoint(input, aborted.signal)).toBe(
      'cancelled',
    );
    expect(
      await storage.readPromptCheckpoint(session.id, 0, route, signal),
    ).toMatchObject({ status: 'absent' });
  } finally {
    fixture.close();
  }
});
