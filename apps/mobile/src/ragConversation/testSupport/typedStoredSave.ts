import { mockDevice } from '../../storage/testSupport/mockStoredSaveServices';
import { act, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { installConversationExecution } from '../../../test-support/installConversationExecution';
import type { GeneratedSaveToolId } from '../../conversationTools/generatedSaveDeclarations';
import {
  archivedVisitRevision,
  bindArchivedVisitBookmark,
  bindDisplayedArchivedVisitBookmark,
} from '../../storage/archivedVisitBookmarkIdentity';
import { readConversationChanges } from '../../storage/conversationChangeLines';
import {
  storedSaveOriginal,
  type StoredSaveOriginal,
} from '../../storage/testSupport/storedSaveOriginals';
import { composerSendWithReportBookmark } from '../composerReportBookmarkSend';
import { createConversationSessions } from '../conversationSessions';
import type { ConversationSession } from '../conversationSessionTypes';

const generation = '00000000-0000-4000-8000-000000000001';
type Options = {
  /** The visit questions come from the stored history, not from this run. */
  readonly archived?: boolean;
};

/** The typed save command over a stored original in a real database, with the
 * app phase and the native protected-data answer under the test's control. */
export async function typedSave(
  tool: GeneratedSaveToolId,
  run: (
    save: Awaited<ReturnType<typeof openTypedSave>>,
  ) => Promise<void> | void,
  options?: Options,
) {
  const save = await openTypedSave(tool, options);
  try {
    await run(save);
  } finally {
    save.close();
  }
}

/** The card of stored questions, as the history shows it. `hide` is what the
 * card does when its screen closes. */
async function archivedCard(original: StoredSaveOriginal) {
  const { rows } = await original.connection.execute(
    'SELECT result_json, created_at FROM conversation_artifacts WHERE id = ?',
    [original.id],
  );
  const createdAt = String(rows[0]!.created_at);
  const marker = bindArchivedVisitBookmark(
    {
      id: original.id,
      sessionId: original.session.id,
      createdAt,
      revision: archivedVisitRevision(rows[0]!.result_json)!,
    },
    original.session.version,
  );
  return {
    hide: bindDisplayedArchivedVisitBookmark(
      marker,
      { questions: [1] },
      { current: () => true },
    )!,
    shown: {
      messages: [],
      savedHistoryDisplay: [
        {
          questionId: 1,
          answerId: 2,
          row: {
            kind: 'answer',
            id: original.id,
            createdAt,
            question: 'Synthetic question',
            answer: 'Synthetic reply',
            archivedVisitBookmark: marker,
          },
        },
      ],
    } satisfies Partial<ConversationSession>,
  };
}

async function openTypedSave(
  tool: GeneratedSaveToolId,
  { archived }: Options = {},
) {
  const visit = tool === 'remember-visit-questions';
  const command = visit ? '이 진료 질문을 기억해 줘.' : 'Save this report.';
  const original = await storedSaveOriginal(tool);
  const card = archived ? await archivedCard(original) : undefined;
  const app = captureDisplayTransitions();
  const protection = mockDevice.protection.mockReset();
  protection.mockResolvedValue(true);
  // As on iOS, the generation has a name only while the app is in front.
  const restoreNative = installConversationExecution(() => protection(), {
    encounterProtectedDataGeneration: async () =>
      AppState.currentState === 'active' ? generation : null,
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, command);
  jest.spyOn(store, 'savedReportLease').mockReturnValue(original.session);
  const snapshot = store.getSnapshot;
  let shown: Partial<ConversationSession> = card?.shown ?? {
    messages: original.messages,
  };
  jest.spyOn(store, 'getSnapshot').mockImplementation(() => {
    const now = snapshot();
    return {
      ...now,
      sessions: now.sessions.map(row =>
        row.id === id ? { ...row, ...shown } : row,
      ),
    };
  });
  let visible = true;
  const hidden = new Set<() => void>();
  const current = Object.assign(() => visible, {
    route: {
      isCurrent: () => visible,
      subscribe(listener: () => void) {
        hidden.add(listener);
        return () => hidden.delete(listener);
      },
    },
    subscribeRoot(listener: (now: boolean) => void) {
      const hide = () => listener(visible);
      hidden.add(hide);
      return () => hidden.delete(hide);
    },
  });
  const asked = jest.fn();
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
    send() {
      composerSendWithReportBookmark(store, id, current, asked, undefined)();
      // The app keeps the link itself: no model gets the command.
      expect(asked).not.toHaveBeenCalled();
    },
    /** Runs `event` right before the writer starts, or right after it ended. */
    during(moment: 'before the write' | 'after the commit', event: () => void) {
      const { storage } = original;
      const held = <Input, Result>(write: (input: Input) => Promise<Result>) =>
        jest.fn(async (input: Input) => {
          if (moment === 'before the write') await act(async () => event());
          const result = await write(input);
          if (moment === 'after the commit') await act(async () => event());
          return result;
        });
      mockDevice.bookmarks = {
        ...storage,
        bookmarkDailyReport: held(storage.bookmarkDailyReport),
        bookmarkHealthSummary: held(storage.bookmarkHealthSummary),
        bookmarkConversationPossibility: held(
          storage.bookmarkConversationPossibility,
        ),
        bookmarkVisitQuestions: held(storage.bookmarkVisitQuestions),
        bookmarkArchivedVisitQuestions: held(
          storage.bookmarkArchivedVisitQuestions,
        ),
      };
    },
    leave: {
      'another app'() {
        app.move('inactive');
        app.move('background');
      },
      'another conversation'() {
        store.create();
        expect(snapshot().activeId).not.toBe(id);
      },
      'another screen'() {
        visible = false;
        card?.hide();
        for (const tell of [...hidden]) tell();
      },
    },
    returnToScreen(modelSelectionFailed = false) {
      visible = true;
      shown = {
        ...shown,
        modelSelectionFailed,
        modelSelectionPending: !modelSelectionFailed,
      };
    },
    type: (text: string) => store.setDraft(id, text),
    attachPhoto() {
      const photo = { ...store.photoDrafts.get(id), status: 'ready' };
      jest.spyOn(store.photoDrafts, 'get').mockReturnValue(photo as never);
      store.setDraft(id, 'About this photo');
    },
    sendNext() {
      const { messages = [] } = shown;
      const next = { id: 9, role: 'user' as const, content: 'Next question' };
      shown = { ...shown, messages: [...messages, next], busy: true };
      store.setDraft(id, '');
    },
    /** The app tells the result in the bubble and never in a dialog. */
    async settled(expected: string[]) {
      await waitFor(async () => expect(await told()).toEqual(expected));
      expect(alert).not.toHaveBeenCalled();
    },
    /** Every link row, also one that no list would show. */
    async rows() {
      const { rows } = await original.connection.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('saved_generated_report_refs','saved_health_summary_refs','saved_conversation_possibility_refs','saved_visit_question_refs')",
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
      restoreNative();
      app.restore();
      original.close();
    },
  };
}
