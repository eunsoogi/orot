import '../../storage/testSupport/mockStoredSaveServices';
import { act, waitFor } from '@testing-library/react-native';
import { createConversationChangeWrites } from '../../aiFeatures/integration/conversationChangeWrites';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import { readConversationChanges } from '../../storage/conversationChangeLines';
import { installFirstWriteSchema } from '../../storage/firstWriteSchema';
import { callRequestId } from '../liveSaveAdmission';
import {
  heldWrite,
  interruptStoredWrite,
} from '../testSupport/aroundLiveSaveWrite';
import { liveSaveInterruptions } from '../testSupport/liveSaveInterruptions';
import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import { mockServices } from '../testSupport/mockLiveSaveServices';

const tools = generatedSaveDeclarations.map(({ name }) => name);
type Call = Parameters<Parameters<typeof liveStoredSaveCall>[1]>[0];

/** Use the shipping writer and refuse protected transactions while locked. */
async function useStoredLines(call: Call) {
  const { database, connection } = call.original;
  await database.transaction(installFirstWriteSchema);
  let locked = false;
  const writer = createConversationChangeWrites({
    ...database,
    async transaction(operation) {
      if (locked) throw new Error('Protected data is locked.');
      return database.transaction(operation);
    },
  });
  const recordLine = jest.fn(writer.recordKeptMemory);
  const data = {
    ...(await mockServices.openData()),
    ...writer,
    recordKeptMemory: recordLine,
  };
  mockServices.openData.mockResolvedValue(data);
  const requestId = callRequestId(call.callId);
  return {
    data,
    recordLine,
    lock: () =>
      act(() => {
        locked = true;
        call.lock();
      }),
    unlock: () =>
      act(() => {
        locked = false;
        call.unlock();
      }),
    lines: async () =>
      (await readConversationChanges(connection, [requestId])).get(requestId) ??
      [],
  };
}

describe.each(tools)('%s', tool => {
  test.each(['muted', 'call ended', 'superseded', 'another run', 'locked'])(
    'records one failure when interrupted by %s while opening storage',
    async reason => {
      await liveStoredSaveCall(tool, async call => {
        const rows = await useStoredLines(call);
        const opening = heldWrite();
        mockServices.openData.mockImplementationOnce(async () => {
          await opening.hold();
          return rows.data;
        });
        await call.ask('first');
        await opening.started;
        try {
          if (reason === 'locked') await rows.lock();
          else await liveSaveInterruptions[reason]![0](call);
        } finally {
          await act(() => opening.release());
        }
        if (reason === 'locked') {
          expect(await rows.lines()).toEqual([]);
          await rows.unlock();
        }
        await waitFor(async () => {
          expect(await rows.lines()).toMatchObject([
            { item: 'memory', action: 'save', state: 'failed' },
          ]);
        });
        expect(await call.original.saved()).toEqual([]);
      });
    },
  );

  test.each(['before the commit', 'before the request'] as const)(
    'records only the failure after unlocking when locked %s',
    async when => {
      await liveStoredSaveCall(tool, async call => {
        const rows = await useStoredLines(call);
        if (when === 'before the commit') {
          const write = heldWrite();
          interruptStoredWrite(
            call.original.storage,
            tool,
            'before the commit',
            write.hold,
          );
          await call.ask('first');
          await write.started;
          try {
            await rows.lock();
          } finally {
            await act(() => write.release());
          }
        } else {
          await rows.lock();
          await call.ask('first');
        }
        expect(await rows.lines()).toEqual([]);
        await rows.unlock();
        await waitFor(async () => {
          expect(await rows.lines()).toMatchObject([
            { item: 'memory', action: 'save', state: 'failed' },
          ]);
        });
        expect(await call.original.saved()).toEqual([]);
      });
    },
  );
});

test('unlocking cannot add a failure line to an expired conversation', () =>
  liveStoredSaveCall('remember-conversation-answer', async call => {
    const rows = await useStoredLines(call);
    await rows.lock();
    await call.ask('first');
    await call.original.expireSession();
    await rows.unlock();
    await waitFor(() => expect(rows.recordLine).toHaveBeenCalledTimes(1));
    await expect(rows.recordLine.mock.results[0]!.value).rejects.toThrow(
      'The call conversation is no longer stored.',
    );
    expect(await rows.lines()).toEqual([]);
    expect(await call.original.saved()).toEqual([]);
  }));
