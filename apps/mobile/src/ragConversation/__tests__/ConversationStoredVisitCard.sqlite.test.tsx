// Synthetic data only: what the card for reading only says and offers in
// Conversation after the database file was closed and opened again.
import '../../../test-support/mocks/conversationExecution';
import { act, screen, waitFor } from '@testing-library/react-native';
import { AppState, StyleSheet } from 'react-native';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  appointment,
  now,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { sha256 } from '../../aiFeatures/integration/testSupport/storedVisitTurn';
import { t } from '../../i18n';
import { watchAppSwitches } from '../../routes/overview/testSupport/overviewAppSwitches';
import { installExecutionPhases } from '../../routes/overview/testSupport/syntheticExecutionPhases';
import { deletePreparedVisitQuestions } from '../../storage/deletePreparedVisitQuestions';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  cloud,
  joinedScreen,
  selectModel,
} from '../testSupport/joinedScreenFixture';
import {
  cardQuestion,
  readySentence,
  reopenedVisitCards,
  saveStoredQuestions,
  writeVisitCard,
  type VisitLaunch,
} from '../testSupport/storedVisitCards';

jest.mock('../../memory/openSavedGeneratedReportReferences');

const setFingerprint = mockNativeModulePerTest('OrotConsentFingerprint');
const offer =
  '이 질문은 지금 저장할 수 없어요. 질문을 다시 만들면 선택해서 저장할 수 있어요.';
const closed = '이 질문은 지금 저장할 수 없어요.';
const regenerate = t('visitQuestions.conversation.actions.regenerate');
const saved = t('visitQuestions.inline.question.origin.saved');
const priorState = AppState.currentState;
let emit: ReturnType<typeof installExecutionPhases>;

beforeEach(() => {
  AppState.currentState = 'active';
  emit = installExecutionPhases();
  jest.useFakeTimers({ now: new Date(now) });
  setFingerprint({ sha256: async (text: string) => sha256(text) });
});
afterEach(() => {
  AppState.currentState = priorState;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const count = (text: string) => screen.queryAllByText(text).length;
/** The old sentence never shows, and nothing on the card can be saved. */
const expectCards = (texts: Record<'offer' | 'closed' | 'saved', number>) => {
  expect(count(readySentence)).toBe(0);
  expect({
    offer: count(offer),
    closed: count(closed),
    saved: count(saved),
  }).toEqual(texts);
  expect(count(regenerate)).toBe(texts.offer);
  expect(screen.queryByTestId('inline-visit-save')).toBeNull();
};
const open = async (launch: VisitLaunch, ...shown: string[]) => {
  const view = await joinedScreen(launch.database).mount();
  for (const id of shown) await screen.findByText(cardQuestion(id));
  return view;
};

test('the newest card of a visit ahead offers a new generation, the older one does not', () =>
  reopenedVisitCards(['one', 'two'], async launch => {
    const expectShownThroughout = watchAppSwitches();
    const view = await open(launch, 'one', 'two');
    expectCards({ offer: 1, closed: 1, saved: 0 });
    // Read in this order: the text, the questions, then the action.
    const tree = JSON.stringify(screen.toJSON());
    const places = [
      cardQuestion('one'),
      offer,
      cardQuestion('two'),
      cardQuestion('two', 2),
      regenerate,
    ].map(text => tree.lastIndexOf(text));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    const button = screen.getByRole('button', { name: regenerate });
    expect(button).toBeEnabled();
    expect(
      StyleSheet.flatten(button.props.style).minHeight,
    ).toBeGreaterThanOrEqual(44);
    await expectShownThroughout(
      [closed, offer, cardQuestion('one'), cardQuestion('two'), regenerate],
      emit,
    );
    await view.unmount();
  }));

test.each([
  ['is past', { effectiveAt: '2026-10-06T09:00:00+09:00' }],
  ['was cancelled', { status: 'cancelled' }],
  [
    'has no calendar event',
    {
      calendarEventIdentifier: undefined,
      calendarEventSnapshot: undefined,
    },
  ],
  ['was deleted', undefined],
])('a card offers nothing when its visit %s', (_name, change) =>
  reopenedVisitCards(['one'], async launch => {
    if (change)
      await launch.records.put('appointment', {
        ...appointment,
        ...change,
      } as never);
    else await launch.records.delete('appointment', appointment.id);
    const view = await open(launch, 'one');
    expectCards({ offer: 0, closed: 1, saved: 0 });
    await view.unmount();
  }),
);

test('a card of an earlier conversation and of another model follows the same rules', () =>
  reopenedVisitCards(['one', 'two'], async launch => {
    const later = new Date(Date.parse(now) + 3_600_000).toISOString();
    await selectModel(launch.storage, cloud, 'next', later);
    const view = await joinedScreen(launch.database, cloud).mount();
    await screen.findByText(cardQuestion('two'));
    expectCards({ offer: 1, closed: 1, saved: 0 });
    await view.unmount();
  }));

test('the newest card is found across conversations', () =>
  reopenedVisitCards(
    async launch => {
      await writeVisitCard(launch, 'one', 0);
      const at = new Date(Date.parse(now) + 60_000).toISOString();
      const next = await selectModel(launch.storage, cloud, 'next', at);
      await writeVisitCard(launch, 'two', 2, readySentence, next.id);
    },
    async launch => {
      const view = await joinedScreen(launch.database, cloud).mount();
      await screen.findByText(cardQuestion('two'));
      await screen.findByText(cardQuestion('one'));
      expectCards({ offer: 1, closed: 1, saved: 0 });
      const tree = JSON.stringify(screen.toJSON());
      expect(tree.indexOf(closed)).toBeLessThan(tree.indexOf(offer));
      await view.unmount();
    },
  ));

test('notices of the answer stay without the old sentence', () =>
  reopenedVisitCards(
    launch =>
      writeVisitCard(launch, 'one', 0, `${readySentence}\n\n합성 안내예요.`),
    async launch => {
      const view = await open(launch, 'one');
      expect(count('합성 안내예요.')).toBe(1);
      expectCards({ offer: 1, closed: 0, saved: 0 });
      await view.unmount();
    },
  ));

describe('saved questions', () => {
  test.each([
    ['some', [1], { offer: 1, closed: 0, saved: 1 }],
    ['all', [1, 2], { offer: 0, closed: 0, saved: 2 }],
  ] as const)('%s of the card are saved', (_name, parts, texts) =>
    reopenedVisitCards(['one'], async launch => {
      await saveStoredQuestions(launch, 'one', parts);
      const view = await open(launch, 'one');
      expectCards(texts);
      expect(screen.getByTestId('inline-visit-saved-mark-0')).toBeVisible();
      await view.unmount();
    }),
  );

  test('a question that was saved and then deleted is not marked', () =>
    reopenedVisitCards(['one'], async launch => {
      await saveStoredQuestions(launch, 'one', [1, 2]);
      const before = await open(launch, 'one');
      expectCards({ offer: 0, closed: 0, saved: 2 });
      await launch.records.delete('visit_question', 'question-one-1');
      // The card on screen follows the deletion.
      await act(async () => notifyLocalSourceDeleted());
      await waitFor(() => expectCards({ offer: 1, closed: 0, saved: 1 }));
      await before.unmount();
    }));

  test.each([
    ['not saved', [1], { offer: 1, closed: 0, saved: 0 }],
    ['saved', [1, 2], { offer: 0, closed: 0, saved: 1 }],
  ] as const)(
    'an answer that lost one deleted question keeps the other, which is %s',
    (_name, parts, texts) =>
      reopenedVisitCards(['one'], async launch => {
        await saveStoredQuestions(launch, 'one', parts);
        await launch.database.transaction(async tx => {
          await deletePreparedVisitQuestions(tx, appointment.id, [
            'question-one-1',
          ]);
          await tx.commit();
        });
        const view = await joinedScreen(launch.database).mount();
        await screen.findByText(cardQuestion('one', 2));
        expect(count(cardQuestion('one'))).toBe(0);
        expectCards(texts);
        await view.unmount();
      }),
  );
});

test.each(['before the screen opens', 'while the screen is open'])(
  'an answer closed by another rewrite shows nothing of its card: %s',
  when =>
    reopenedVisitCards(['one', 'two'], async launch => {
      await saveStoredQuestions(launch, 'two', [1]);
      const close = () =>
        launch.database.execute(
          "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.answer', 'Rewritten') WHERE id = 'two'",
        );
      const shown = when.startsWith('while');
      if (!shown) await close();
      const view = await joinedScreen(launch.database).mount();
      await screen.findByText(cardQuestion('one'));
      if (shown) {
        await screen.findByText(cardQuestion('two'));
        await act(async () => {
          await close();
          notifyLocalSourceDeleted();
        });
      }
      await waitFor(() => expect(count(cardQuestion('two'))).toBe(0));
      expect(count('Rewritten')).toBe(0);
      // The card that can still be read is now the newest one of the visit.
      await waitFor(() => expectCards({ offer: 1, closed: 0, saved: 0 }));
      expect(count(cardQuestion('one'))).toBe(1);
      await view.unmount();
    }),
);
