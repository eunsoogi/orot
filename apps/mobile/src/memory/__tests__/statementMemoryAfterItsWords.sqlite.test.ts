import '../../../test-support/mocks/conversationExecution';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { earlierConversationNote } from '../../storage/testSupport/earlierConversationNote';
import { launch } from '../../storage/testSupport/deletedMemoryText';
import { starts } from '../../storage/testSupport/freshStarts';
import {
  insertMemory,
  listedMemories,
  memoryOver,
  storedMemories,
} from '../../storage/testSupport/memoriesOverSources';
import { openMemory } from '../../storage/testSupport/memoryMadeFromRecord';
import { enqueueExistingHistoryMemories } from '../userStatementMemoryProcessing';
import { processAsEarlier } from '../testSupport/earlierStatementCopies';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const at = '2026-11-01T10:00:00.000Z';
const words = '저는 짧은 설명을 선호합니다';
const turn = (id: string, sessionId = 'session') => ({
  ...{ id, sessionId, createdAt: at, question: words, answer: 'Synthetic' },
  ...{ providerId: 'synthetic', modelId: 'synthetic', sources: [] },
  status: 'complete' as const,
});

async function world(db: SqlDatabase, ...sessions: string[]) {
  await launch(db);
  const chat = createConversationArtifactStorage(db);
  const generation = await chat.currentGeneration();
  for (const id of sessions) await chat.createSession(id, generation);
  const w = {
    ...{ db, chat, history: createManualHistoryRepository(db) },
    engine: await openMemory(db),
    async drain() {
      await enqueueExistingHistoryMemories(db);
      await processAsEarlier(db, w.engine);
    },
    /** How many memories AI reads, and how each one is listed. */
    async state() {
      const read = await w.engine.recall('x', { minSimilarity: 0 });
      const list = await listedMemories(db);
      for (const row of list)
        expect(row.unavailableReason ? row.historicalSnapshot : true).toBe(
          true,
        );
      return {
        read: read.length,
        listed: list.map(row => row.unavailableReason ?? 'usable').sort(),
      };
    },
  };
  return w;
}
type World = Awaited<ReturnType<typeof world>>;
const usable = { read: 1, listed: ['usable'] };
const past = { read: 0, listed: ['source_removed'] };

const change = (w: World, path: string, value: string) =>
  w.db.execute(
    "UPDATE conversation_artifacts SET result_json = json_set(result_json, ?, ?) WHERE id = 'turn'",
    [path, value],
  );
const lost: Record<string, (w: World) => Promise<unknown>> = {
  'the message is deleted': w =>
    w.db.execute("DELETE FROM conversation_artifacts WHERE id = 'turn'"),
  'the message is edited': w => change(w, '$.question', 'Other words'),
  'the conversation is deleted': w => w.chat.hideSession('session', 0),
  'the deletion of the conversation is undone': async w => {
    await w.chat.hideSession('session', 0);
    await w.chat.undoHiddenSession('session', 1);
  },
  'the conversation is removed': w => w.chat.deleteSession('session'),
};

test.each(Object.keys(lost))(
  'the memory of a message stays for the person once %s',
  async name => {
    let stored: Awaited<ReturnType<typeof storedMemories>>;
    await starts(
      async db => {
        const w = await world(db, 'session');
        await w.chat.append(turn('turn'));
        await w.drain();
        expect(await w.state()).toEqual(usable);
        stored = await storedMemories(db);
        await lost[name]!(w);
        expect(await w.state()).toEqual(past);
        // An engine that closes writes its records back and must keep the row.
        await w.engine.close();
        expect(await storedMemories(db)).toEqual(stored);
      },
      async db => {
        const w = await world(db, 'later');
        expect(await w.state()).toEqual(past);
        // The same words said again are new. The old memory stays as it is.
        await w.chat.append(turn('again', 'later'));
        await w.drain();
        await w.drain();
        expect(await w.state()).toEqual({
          read: 1,
          listed: ['source_removed', 'usable'],
        });
        const rows = await storedMemories(db);
        expect(rows).toHaveLength(2);
        expect(rows).toEqual(expect.arrayContaining(stored));
        // A repeat of words that a usable memory holds still makes no other one.
        await w.chat.append(turn('repeat', 'later'));
        await w.drain();
        expect(await storedMemories(db)).toHaveLength(2);
      },
    );
  },
);

test('a rewritten answer leaves the memory of what the person said in use', () =>
  starts(async db => {
    const w = await world(db, 'session');
    await w.chat.append(turn('turn'));
    await w.drain();
    const stored = await storedMemories(db);
    await change(w, '$.answer', 'Another synthetic answer');
    expect(await w.state()).toEqual(usable);
    expect(await storedMemories(db)).toEqual(stored);
  }));

const note = {
  kind: 'note' as const,
  effectiveDate: { status: 'unknown' as const },
};
const noteChanges: Record<string, (w: World, id: string) => Promise<unknown>> =
  {
    deleted: (w, id) => w.history.delete(id),
    corrected: (w, id) =>
      w.history.correct(id, { ...note, title: 'New', details: 'Corrected' }),
  };
test.each(Object.keys(noteChanges))(
  'the memories of a typed note stay for the person once it is %s',
  async name => {
    let stored: Awaited<ReturnType<typeof storedMemories>>;
    await starts(
      async db => {
        const w = await world(db);
        const { id } = await w.history.create({
          ...{ ...note, title: 'Synthetic', details: 'Uncertain history' },
        });
        await w.drain();
        await insertMemory(
          db,
          memoryOver('reviewed', [{ id, kind: 'manual_history' }]),
        );
        w.engine = await openMemory(db);
        expect(await w.state()).toEqual({
          read: 2,
          listed: ['usable', 'usable'],
        });
        stored = await storedMemories(db);
        await noteChanges[name]!(w, id);
        expect(await w.state()).toEqual({
          read: 0,
          listed: ['source_removed', 'source_removed'],
        });
        expect(await storedMemories(db)).toEqual(stored);
        expect(await w.history.get(id)).toEqual(
          name === 'deleted' ? null : expect.objectContaining({ id }),
        );
      },
      async db => {
        const w = await world(db);
        await w.drain();
        // The corrected note is a note of its own and gets its own memory.
        const read = name === 'corrected' ? 1 : 0;
        expect((await w.state()).read).toBe(read);
        const rows = await storedMemories(db);
        expect(rows).toHaveLength(2 + read);
        expect(rows).toEqual(expect.arrayContaining(stored));
      },
    );
  },
);

test('the memory of a note saved from a conversation does not return with it', () =>
  starts(async db => {
    const w = await world(db, 'session');
    const request = {
      ...{ sessionId: 'session', sessionVersion: 0 },
      question: '기억해 줘: 합성 메모예요.',
    };
    await w.chat.startRequest({ ...request, id: 'remember', createdAt: at });
    await earlierConversationNote(db, {
      requestId: 'remember',
      sessionId: 'session',
      text: '합성 메모예요.',
    });
    await w.drain();
    expect(await w.state()).toEqual(usable);
    // Nothing reads the memory between the deletion and its undo.
    await w.chat.hideSession('session', 0);
    await w.chat.undoHiddenSession('session', 1);
    expect(await w.state()).toEqual(past);
    await w.chat.hideSession('session', 2);
    expect(await w.state()).toEqual(past);
    await w.chat.undoHiddenSession('session', 3);
    await w.drain();
    expect(await w.state()).toEqual(past);
  }));
