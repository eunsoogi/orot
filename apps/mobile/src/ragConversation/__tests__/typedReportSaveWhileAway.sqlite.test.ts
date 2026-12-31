import { mockDevice } from '../../storage/testSupport/mockStoredSaveServices';
import { act, waitFor } from '@testing-library/react-native';
import { removeKeptMemory } from '../../memory/removeKeptMemory';
import { readSavedBookmarkRemovalCatalog } from '../../memory/savedBookmarkRemoval';
import {
  readConversationChanges,
  undoConversationChange,
} from '../../storage/conversationChangeLines';
import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import { shownChangeLines } from '../testSupport/shownChangeLines';
import { typedSave } from '../testSupport/typedStoredSave';

const command = 'Save this report.';

describe.each([
  ['remember-daily-report', 'bookmarkDailyReport'],
  ['remember-health-summary', 'bookmarkHealthSummary'],
  ['remember-possibilities-report', 'bookmarkConversationPossibility'],
] as const)('typed %s', (tool, writer) => {
  test('a save already asked for is written once after the app goes to the background', () =>
    typedSave(tool, async save => {
      let answer = (_available: boolean) => {};
      save.protection.mockImplementationOnce(
        () =>
          new Promise<boolean>(resolve => {
            answer = resolve;
          }),
      );
      save.send();
      await waitFor(() => expect(save.protection).toHaveBeenCalledTimes(1));
      expect(await save.rows()).toBe(0);
      await act(async () => {
        save.app.move('inactive');
        save.app.move('background');
        answer(true);
      });
      await save.settled(['done']);
      expect(await save.original.saved()).toEqual([save.original.id]);
      await act(async () => save.app.move('active'));
      expect(await save.rows()).toBe(1);
      expect(await save.told()).toEqual(['done']);
      expect(save.draft()).toBe('');
    }));

  test.each(['inactive', 'background'] as const)(
    'no new save starts while the app is %s',
    phase =>
      typedSave(tool, async save => {
        await act(async () => save.app.move(phase));
        await act(async () => {
          save.send();
        });
        expect(save.alert).not.toHaveBeenCalled();
        expect(save.protection).not.toHaveBeenCalled();
        expect(await save.rows()).toBe(0);
        expect(save.draft()).toBe(command);
      }),
  );

  test.each([
    ['reports locked', async () => false],
    [
      'fails',
      async () => {
        throw new Error('Synthetic native failure');
      },
    ],
  ])(
    'nothing is written when the protected-data check %s, and sending again saves once',
    (_, answer) =>
      typedSave(tool, async save => {
        const { storage } = save.original;
        const write = jest.fn(storage[writer] as (input: never) => unknown);
        mockDevice.bookmarks = { ...storage, [writer]: write };
        save.protection.mockImplementation(answer);
        save.send();
        await save.settled(['failed']);
        expect(write).not.toHaveBeenCalled();
        expect(await save.rows()).toBe(0);
        expect(save.draft()).toBe(command);

        save.protection.mockResolvedValue(true);
        save.send();
        await save.settled(['failed', 'done']);
        expect(await save.rows()).toBe(1);
        expect(save.draft()).toBe('');
      }),
  );

  test('a lock between the check and the end of the write leaves nothing partly saved', () =>
    typedSave(tool, async save => {
      let locked = false;
      // The device locks once the link row is written but not yet committed.
      save.protection.mockImplementation(async () => {
        locked ||= (await save.rows()) > 0;
        return !locked;
      });
      save.send();
      await save.settled(['failed']);
      expect(locked).toBe(true);
      expect(await save.rows()).toBe(0);
      expect(save.draft()).toBe(command);

      save.protection.mockReset().mockResolvedValue(true);
      save.send();
      await save.settled(['failed', 'done']);
      expect(await save.original.saved()).toEqual([save.original.id]);
      expect(await save.rows()).toBe(1);
    }));

  test('the undo in the bubble removes the link and keeps the report', () =>
    typedSave(tool, async save => {
      save.send();
      await save.settled(['done']);
      const { database, storage, id } = save.original;
      mockDevice.bookmarks = {
        ...storage,
        listSavedBookmarkRemovalCatalog: () =>
          readSavedBookmarkRemovalCatalog(
            database,
            () => true,
            storage.listSavedGeneratedReportReferences,
            storage.listSavedConversationAnswers,
            () => true,
          ),
      };
      const [line] = (await readConversationChanges(database, [id])).get(id)!;
      expect(line).toMatchObject({ undoable: true });
      expect(
        await undoConversationChange(database, line!.id, removeKeptMemory),
      ).toBe(true);
      expect(await save.told()).toEqual(['undone']);
      expect(await save.rows()).toBe(0);
      const { rows } = await database.execute(
        'SELECT 1 FROM conversation_artifacts WHERE id = ?',
        [id],
      );
      expect(rows).toHaveLength(1);
    }));

  test('an undo in the bubble after seven days says that it failed', () =>
    typedSave(tool, async save => {
      save.send();
      await save.settled(['done']);
      const { database, id } = save.original;
      const bubble = await shownChangeLines(database, [id]);
      expect(bubble.lines()).toEqual(['기억에 저장했어요 | 실행 취소']);
      const later = Date.now() + conversationChangeUndoMs + 1;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
      await bubble.press('실행 취소');
      expect(bubble.lines()).toEqual(['실행 취소하지 못했어요']);
      expect(await save.rows()).toBe(1);
      await bubble.close();
      clock.mockRestore();
    }));
});
