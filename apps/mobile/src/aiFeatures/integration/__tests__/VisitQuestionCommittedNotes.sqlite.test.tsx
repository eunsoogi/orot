import '../../../../test-support/mocks/conversationExecution';
import { useSyncExternalStore } from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  expectLinesInOrder,
  mealNotice,
  photoNotice,
} from '../../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import { sameVisitAppointment } from '../../../agent/visitQuestions/visitAppointmentRevision';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { ConversationMessage } from '../../../ragConversation/ConversationMessage';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { OverviewVisitQuestionsEditor } from '../../../routes/overview/OverviewVisitQuestionsEditor';
import { installSavedVisitReturnFixture } from '../../../routes/overview/testSupport/savedVisitReturnFixture';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { ConversationVisitQuestionCard } from '../ConversationVisitQuestionCard';
import type { VisitQuestionEvidenceItem } from '../../../agent/visitQuestions/taskContract';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { restoreConversationVisitQuestions } from '../restoreConversationVisitQuestions';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import {
  answerDeletion,
  installSavedQuestionSave,
  press,
  pressSave,
} from '../testSupport/savedQuestionSaveFixture';

import {
  a,
  b,
  c,
  aNotice,
  allNotes,
  retainedNotes,
  bOnly,
  orderedRows,
  seed,
  showNotes,
} from '../testSupport/committedVisitNoteFixture';

describe.each(['Conversation', 'Overview'] as const)('%s', place => {
  const previous = AppState.currentState;
  beforeEach(() => {
    installFingerprint();
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
  });
  afterEach(() => {
    AppState.currentState = previous;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('a committed subset immediately shows only its own stored notes on the still-open card', async () => {
    const f = await visitHealthFixture('sleep');
    const lifecycle = installSavedVisitReturnFixture();
    const store = createConversationSessions();
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const before = await seed(f);
      const registry = new LocalEvidenceReferenceRegistry();
      const loadSaved = jest.fn((appointmentId: string) =>
        loadSavedVisitQuestionState({
          appointmentId,
          records: f.records,
          registry,
          readHealthContext: f.read,
        }),
      );
      const visit = await restoreConversationVisitQuestions({
        appointmentId: appointment.id,
        ownerKey: 'committed-notes-owner',
        loadSaved,
        registry,
        signal: new AbortController().signal,
        candidates: [],
        loadAppointment: async () =>
          (await f.records.get('appointment', appointment.id)) ?? null,
      });
      if (!visit) throw Error('Missing saved synthetic review');
      const sessionId = store.getSnapshot().activeId;
      const initialReply = jest.fn(async () => ({
        status: 'answer' as const,
        answer: '질문을 준비했어요.',
        citations: [],
        visitQuestions: visit,
      }));
      store.setDraft(sessionId, '합성 진료 질문');
      await store.send(sessionId, initialReply);
      const { save, alert } = await installSavedQuestionSave(f);
      const regenerate = jest.fn();
      const openSource = jest.fn();
      function View() {
        const session = useSyncExternalStore(
          store.subscribe,
          store.getSnapshot,
        ).sessions.find(row => row.id === sessionId)!;
        const message = session.messages.at(-1)!;
        const props = {
          message,
          sessionId,
          store,
          operations: defaultVisitQuestionRouteOperations,
          services: {
            resolveSource: registry.resolve.bind(registry),
            registerVisitQuestionSource: (
              reference: VisitQuestionEvidenceItem,
            ) => reference,
          },
          onOpenSource: openSource,
          onRegenerate: regenerate,
          theme,
        };
        return place === 'Overview' ? (
          <OverviewVisitQuestionsEditor
            {...props}
            current={() => store.getSnapshot().activeId === sessionId}
            revalidate={async () => {
              const row = await f.records.get('appointment', appointment.id);
              return Boolean(row && sameVisitAppointment(row, appointment));
            }}
          />
        ) : (
          <ConversationMessage
            message={message}
            onOpenSource={openSource}
            onLinkError={jest.fn()}
            renderVisitQuestions={item => (
              <ConversationVisitQuestionCard {...props} message={item} />
            )}
          />
        );
      }
      view = await render(<View />);
      expectLinesInOrder([a, b, c, ...allNotes]);
      showNotes(allNotes);
      expect(loadSaved).toHaveBeenCalledTimes(1);
      expect(initialReply).toHaveBeenCalledTimes(1);
      // Removing the second saved question is only a draft until explicit confirmation.
      await press('inline-visit-select-1');
      showNotes(allNotes);
      expect(await orderedRows(f)).toEqual(before);
      await pressSave();
      await answerDeletion(alert, 'cancel');
      expect(await orderedRows(f)).toEqual(before);
      showNotes(allNotes);
      expect(save).not.toHaveBeenCalled();
      await press('inline-visit-select-1');
      expect(await orderedRows(f)).toEqual(before);
      showNotes(allNotes);
      await press('inline-visit-select-1');
      await pressSave();
      await answerDeletion(alert, 'destructive');
      expect(save).toHaveBeenCalledTimes(1);
      const after = await orderedRows(f);
      expect(after).toEqual([before[0], { ...before[2], position: 2 }]);
      expect(screen.getByText(a)).toBeVisible();
      expect(screen.getByText(c)).toBeVisible();
      expect(screen.queryByText(b)).toBeNull();
      expect(loadSaved).toHaveBeenCalledTimes(1);
      expect(regenerate).not.toHaveBeenCalled();
      expect(initialReply).toHaveBeenCalledTimes(1);
      // A separate actual saved-row read proves the canonical notes independently.
      const settled = await loadSaved(appointment.id);
      expect(settled).toMatchObject({
        status: 'ready',
        localNotices: [mealNotice, aNotice],
        caveats: ['incomplete_coverage', 'public_search_failed'],
      });
      expectLinesInOrder([a, c, ...retainedNotes]);
      showNotes(retainedNotes);
      // Intended RED: committed card still owns the old B-only notes.
      expect([
        screen.queryByText(photoNotice) === null,
        screen.queryByText(bOnly) === null,
      ]).toEqual([true, true]);
      for (const phase of ['inactive', 'background', 'active'] as const) {
        await act(async () => {
          AppState.currentState = phase;
          for (const notify of lifecycle.app) notify(phase);
          for (const notify of lifecycle.native)
            notify({ kind: phase === 'active' ? 'foreground' : 'phase' });
        });
        expectLinesInOrder([a, c, ...retainedNotes]);
        expect(screen.queryByText(bOnly)).toBeNull();
        expect(screen.queryByText(photoNotice)).toBeNull();
      }
      for (const available of [false, true]) {
        lifecycle.setAuthorized(available);
        await act(async () => {
          for (const notify of lifecycle.native)
            notify({ kind: 'protectedData', available });
        });
        showNotes(retainedNotes);
        expect(screen.queryByText(bOnly)).toBeNull();
      }
      expect(await orderedRows(f)).toEqual(after);
      expect(loadSaved).toHaveBeenCalledTimes(2);
      expect(regenerate).not.toHaveBeenCalled();
      expect(initialReply).toHaveBeenCalledTimes(1);
      expect(openSource).not.toHaveBeenCalled();
    } finally {
      await view?.unmount();
      store.dispose();
      f.close();
      lifecycle.restore();
    }
  });
});
