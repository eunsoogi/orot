import { mockDevice } from '../../storage/testSupport/mockStoredSaveServices';
import { act, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { t } from '../../i18n';
import { storedSaveOriginal } from '../../storage/testSupport/storedSaveOriginals';
import { createConversationSessions } from '../conversationSessions';
import { handleExplicitDailyReportBookmark } from '../explicitDailyReportBookmark';

const command = 'Save this report.';
const saved = [t('savedMemory.generatedReportSaved')];
const unavailable = [t('savedMemory.generatedReportUnavailable')];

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
  const notices = () =>
    alert.mock.calls.filter(call => !call[2]).map(([title]) => title);
  return {
    original,
    app,
    protection,
    notices,
    alert,
    draft: () => snapshot().sessions.find(row => row.id === id)!.draft,
    send: () => handleExplicitDailyReportBookmark({ store, id }),
    /** Send the command; only a Daily Summary asks before it saves. */
    async sendAndConfirm() {
      alert.mockClear();
      expect(handleExplicitDailyReportBookmark({ store, id })).toBe(true);
      if (tool === 'remember-daily-report') await pressAlertButton(alert, 1);
    },
    settled: (expected: string[]) =>
      waitFor(() => expect(notices()).toEqual(expected)),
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
      await save.sendAndConfirm();
      await waitFor(() => expect(save.protection).toHaveBeenCalledTimes(1));
      expect(await save.rows()).toBe(0);
      await act(async () => {
        save.app.move('inactive');
        save.app.move('background');
        answer(true);
      });
      await save.settled(saved);
      expect(await save.original.saved()).toEqual([save.original.id]);
      await act(async () => save.app.move('active'));
      expect(await save.rows()).toBe(1);
      expect(save.notices()).toEqual(saved);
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
        await save.sendAndConfirm();
        await save.settled(unavailable);
        expect(write).not.toHaveBeenCalled();
        expect(await save.rows()).toBe(0);
        expect(save.draft()).toBe(command);

        save.protection.mockResolvedValue(true);
        await save.sendAndConfirm();
        await save.settled(saved);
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
      await save.sendAndConfirm();
      await save.settled(unavailable);
      expect(locked).toBe(true);
      expect(await save.rows()).toBe(0);
      expect(save.draft()).toBe(command);

      save.protection.mockReset().mockResolvedValue(true);
      await save.sendAndConfirm();
      await save.settled(saved);
      expect(await save.original.saved()).toEqual([save.original.id]);
      expect(await save.rows()).toBe(1);
    }));
});
