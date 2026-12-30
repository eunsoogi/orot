import { mockDevice } from '../../storage/testSupport/mockStoredSaveServices';
import { act, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { removeKeptMemory } from '../../memory/removeKeptMemory';
import { readSavedBookmarkRemovalCatalog } from '../../memory/savedBookmarkRemoval';
import {
  readConversationChanges,
  undoConversationChange,
} from '../../storage/conversationChangeLines';
import { storedSaveOriginal } from '../../storage/testSupport/storedSaveOriginals';
import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import { shownChangeLines } from '../testSupport/shownChangeLines';
import { createConversationSessions } from '../conversationSessions';
import { handleExplicitDailyReportBookmark } from '../explicitDailyReportBookmark';

const command = 'Save this report.';

/** The typed save command over a stored original in a real database, with the
 * app phase and the native protected-data answer under the test's control. */
async function typedSave(
  tool: Parameters<typeof storedSaveOriginal>[0],
  run: (
    save: Awaited<ReturnType<typeof openTypedSave>>,
  ) => Promise<void> | void,
) {
  const save = await openTypedSave(tool);
  try {
    await run(save);
  } finally {
    save.close();
  }
}

async function openTypedSave(tool: Parameters<typeof storedSaveOriginal>[0]) {
  const original = await storedSaveOriginal(tool);
  const app = captureDisplayTransitions();
  const protection = mockDevice.protection.mockReset();
  protection.mockResolvedValue(true);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, command);
  jest.spyOn(store, 'savedReportLease').mockReturnValue(original.session);
  const snapshot = store.getSnapshot;
  jest.spyOn(store, 'getSnapshot').mockImplementation(() => {
    const now = snapshot();
    return {
      ...now,
      sessions: now.sessions.map(row => ({
        ...row,
        messages: original.messages,
      })),
    };
  });
  /** The status lines in the bubble of the report, oldest first. */
  const told = async () => {
    const { rows } = await original.database.execute(
      "SELECT 1 FROM sqlite_master WHERE name = 'conversation_changes'",
    );
    if (!rows.length) return [];
    const lines = await readConversationChanges(original.database, [
      original.id,
    ]);
    return (lines.get(original.id) ?? []).map(line => line.state);
  };
  return {
    original,
    app,
    protection,
    told,
    alert,
    draft: () => snapshot().sessions.find(row => row.id === id)!.draft,
    send: () =>
      expect(handleExplicitDailyReportBookmark({ store, id })).toBe(true),
    /** The app tells the result in the bubble and never in a dialog. */
    async settled(expected: string[]) {
      await waitFor(async () => expect(await told()).toEqual(expected));
      expect(alert).not.toHaveBeenCalled();
    },
    /** Every link row, also one that no list would show. */
    async rows() {
      const { rows } = await original.connection.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('saved_generated_report_refs','saved_health_summary_refs','saved_conversation_possibility_refs')",
      );
      let count = 0;
      for (const { name } of rows)
        count += Number(
          (
            await original.connection.execute(
              `SELECT COUNT(*) AS n FROM ${String(name)}`,
            )
          ).rows[0]?.n,
        );
      return count;
    },
    close() {
      store.dispose();
      alert.mockRestore();
      app.restore();
      original.close();
    },
  };
}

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
