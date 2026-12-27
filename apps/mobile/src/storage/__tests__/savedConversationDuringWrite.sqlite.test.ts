import { createRecordRepository } from '@orot/storage';
import { openAttestedMemoryProbe } from '../../generatedReports/attestedRecentMemoryProjection';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { openedSessionId } from '../testSupport/screenReadsDuringHealthKitCommit';
import { screenReaderStorePerTest } from '../testSupport/screenReadWorkload';

jest.mock('@op-engineering/op-sqlite', () => ({}));

const context = screenReaderStorePerTest();

/** Keep one write open on the writer until `run` has finished. A read that
 * waits for the writer never finishes, so the test times out. */
async function whileWriting<T>(run: () => Promise<T>) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => (release = resolve));
  let entered!: () => void;
  const inside = new Promise<void>(resolve => (entered = resolve));
  const write = context.store.database.transaction(async tx => {
    await tx.execute(
      'UPDATE conversation_artifact_sessions SET hidden = 1, version = version + 1 WHERE id = ?',
      [openedSessionId],
    );
    entered();
    await gate;
  });
  await inside;
  context.served.length = 0;
  const value = await run();
  release();
  await write;
  return value;
}

test('a saved conversation opens with its committed rows while a write is open', async () => {
  await context.open();
  const { conversation } = context.store;
  const open = conversationSavedHistoryDisplayOption(async () => conversation);
  const signal = new AbortController().signal;
  const before = await open(openedSessionId, 0, signal);
  expect(before.rows).toHaveLength(5);
  await whileWriting(async () => {
    expect(await conversation.activeSessionVersion(openedSessionId, true)).toBe(
      0,
    );
    expect((await open(openedSessionId, 0, signal)).rows).toEqual(before.rows);
    expect(
      await conversation.readTaskCards(openedSessionId, 0, [], true),
    ).toEqual([]);
  });
  expect(new Set(context.served)).toEqual(new Set(['reader']));
  // The write hid the conversation, so its next opening is refused.
  expect(
    await conversation.activeSessionVersion(openedSessionId, true),
  ).toBeNull();
  await expect(open(openedSessionId, 0, signal)).rejects.toThrow();
});

test('the saved-material page of recent records is read while a write is open', async () => {
  await context.open();
  const { database } = context.store;
  await completeCanonicalLocalStorageSetup(
    database,
    createRecordRepository(database),
    () => true,
  );
  const page = async () => {
    const probe = openAttestedMemoryProbe(
      database,
      () => true,
      new AbortController().signal,
    );
    try {
      return {
        ordinary: await probe.ordinary(),
        memories: (await probe.read()).entries.map(entry => entry.admitted?.id),
      };
    } finally {
      probe.close();
    }
  };
  const before = await page();
  expect(before.memories).toHaveLength(20);
  expect(await whileWriting(page)).toEqual(before);
  expect(new Set(context.served)).toEqual(new Set(['reader']));
});
