import { prepareConversationContext } from '@orot/agent-runtime';
import type { SqlDatabase, SqlTransaction } from '@orot/storage';
import { createConversationPromptCheckpoints } from '../../../storage/conversationPromptSession';
import { conversationProcess } from '../../../storage/conversationSessionStarts';
import { createConversationContextPorts } from '../conversationContextPorts';
import {
  checkpointCount,
  publishPrefix,
  route,
  sessionFixture,
  selectForModel,
  signal,
} from '../../../storage/testSupport/promptCheckpointSessions';

type SessionFixture = Awaited<ReturnType<typeof sessionFixture>>;
async function selectedPrefix({ storage, session, append }: SessionFixture) {
  for (let n = 1; n <= 6; n++) await append(`turn-${n}`, n);
  const selection = {
    sessionId: session.id,
    version: session.version,
    routeKey: route,
  };
  const generation = (await storage.selectPromptRoute(selection, signal))!;
  expect(await publishPrefix(storage, session, 2, route, generation)).toBe(
    'published',
  );
  return { selection, generation };
}
// Simulate an older retained row whose source no longer matches on read.
const obsolete = (database: SqlDatabase) =>
  database.execute(
    "UPDATE conversation_prompt_checkpoints SET covered_json=json_set(covered_json, '$[0].digest', 'obsolete')",
  );

test.each(['current', 'stale', 'tail-deletion'] as const)(
  'measuring the full eligible dialogue validates its stored checkpoint: %s',
  async mode => {
    const f = await sessionFixture();
    const { fixture, storage, session } = f;
    try {
      const { selection, generation } = await selectedPrefix(f);
      if (mode === 'stale') await obsolete(fixture.database);
      if (mode === 'tail-deletion')
        await fixture.database.execute(
          "DELETE FROM conversation_artifacts WHERE id='turn-6'",
        );
      const expected = mode === 'tail-deletion' ? 5 : 6;
      const { rows: originalRows } = await fixture.database.execute(
        'SELECT * FROM conversation_prompt_checkpoints',
      );
      const summarize = jest.fn(async () => ({
        status: 'summary' as const,
        text: 'Not needed',
      }));
      const ports = createConversationContextPorts({
        storage,
        session,
        routeKey: route,
        fullSession: true,
        fits: () => true,
        summarize,
      });
      const result = await prepareConversationContext(ports, signal);
      expect(result).toMatchObject({
        status: 'ready',
        mode: 'full',
        summaryRequests: 0,
        context: {
          turns: Array.from({ length: expected }, (_, n) =>
            expect.objectContaining({
              id: `turn-${n + 1}`,
              question: `Synthetic question turn-${n + 1}`,
            }),
          ),
        },
      });
      expect(summarize).not.toHaveBeenCalled();
      if (mode === 'stale')
        expect(await checkpointCount(fixture.database)).toBe(0);
      else
        expect(
          (
            await fixture.database.execute(
              'SELECT * FROM conversation_prompt_checkpoints',
            )
          ).rows,
        ).toEqual(originalRows);
      expect(await storage.promptRouteIsCurrent(selection, generation)).toBe(
        true,
      );
    } finally {
      fixture.close();
    }
  },
);

test('an earlier process checkpoint remains available to its own original request', async () => {
  const f = await sessionFixture();
  const process = conversationProcess.id;
  const model = { providerId: 'synthetic', modelId: 'synthetic' };
  try {
    await selectForModel(f.fixture.database, f.session.id, model);
    await f.storage.continuousSession(
      model,
      'next',
      new Date().toISOString(),
      signal,
    );
    const { generation } = await selectedPrefix(f);
    conversationProcess.id += '+';
    await f.storage.continuousSession(
      model,
      'next',
      new Date().toISOString(),
      signal,
    );
    await f.append('later', 7);
    const read = (requestId?: string) =>
      f.storage.readPromptCheckpoint(
        f.session.id,
        0,
        route,
        signal,
        requestId,
        { generation },
      );
    expect(await read()).toMatchObject({
      status: 'absent',
      turns: [{ id: 'later' }],
    });
    expect(await checkpointCount(f.fixture.database)).toBe(1);
    expect(await read('turn-6')).toMatchObject({
      status: 'current',
      fullSession: Array.from({ length: 6 }, (_, n) =>
        expect.objectContaining({ id: `turn-${n + 1}` }),
      ),
    });
  } finally {
    conversationProcess.id = process;
    f.fixture.close();
  }
});

test('a retired full-session route cannot delete the replacement generation after a route switch back', async () => {
  const f = await sessionFixture();
  const { fixture, storage, session } = f;
  try {
    const { selection: choice, generation: former } = await selectedPrefix(f);
    await storage.selectPromptRoute(
      { ...choice, routeKey: 'replacement-route' },
      signal,
    );
    const generation = (await storage.selectPromptRoute(choice, signal))!;
    expect(generation).not.toBe(former);
    expect(await publishPrefix(storage, session, 2, route, generation)).toBe(
      'published',
    );
    await obsolete(fixture.database);
    expect(
      await storage.readPromptCheckpoint(
        session.id,
        0,
        route,
        signal,
        undefined,
        { generation: former },
      ),
    ).toEqual({ status: 'owner_changed' });
    expect(await checkpointCount(fixture.database)).toBe(1);
    expect(
      await storage.readPromptCheckpoint(
        session.id,
        0,
        route,
        signal,
        undefined,
        { generation },
      ),
    ).toMatchObject({ status: 'stale' });
    expect(await checkpointCount(fixture.database)).toBe(0);
  } finally {
    fixture.close();
  }
});

test.each(['cancelled', 'owner_changed'] as const)(
  'losing a full-session read owner during stale retirement rolls back: %s',
  async expected => {
    const f = await sessionFixture();
    const { fixture, session } = f;
    try {
      const { generation } = await selectedPrefix(f);
      await obsolete(fixture.database);
      const controller = new AbortController();
      let current = true;
      let attempted = false;
      const database: SqlDatabase = {
        ...fixture.database,
        transaction: operation =>
          fixture.database.transaction(tx => {
            const wrapped: SqlTransaction = {
              ...tx,
              commit: () => tx.commit(),
              rollback: () => tx.rollback(),
              async execute(query, args) {
                const result = await tx.execute(query, args);
                if (
                  query.includes('DELETE FROM conversation_prompt_checkpoints')
                ) {
                  attempted = true;
                  if (expected === 'cancelled') controller.abort();
                  else current = false;
                }
                return result;
              },
            };
            return operation(wrapped);
          }),
      };
      const store = createConversationPromptCheckpoints(
        database,
        async () => {},
        () => current,
      );
      expect(
        await store.readPromptCheckpoint(
          session.id,
          0,
          route,
          controller.signal,
          undefined,
          { generation },
        ),
      ).toEqual({ status: expected });
      expect(attempted).toBe(true);
      expect(await checkpointCount(fixture.database)).toBe(1);
    } finally {
      fixture.close();
    }
  },
);
