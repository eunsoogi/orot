import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../src/agent/visitQuestions/testing/persistenceFixtures';
import { notifyLocalSourceDeleted } from '../src/storage/localDataClearEvents';
import { create } from '../src/routes/overview/testSupport/overviewVisitContinuityFixture';
import {
  mountVisitDeletionScope,
  unrelatedObservationId,
  type VisitMode,
} from '../test-support/overviewVisitDeletionScopeFixture';

jest.mock(
  '../src/appointmentReminders/appointmentReminderDefaultLoader',
  () => ({ defaultReminderAppointmentLoader: jest.fn() }),
);
jest.mock('../src/ragConversation/conversationExecutionNative');
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

type Change =
  | 'none'
  | 'unrelated'
  | 'unrelated with failing check'
  | 'cited observation'
  | 'cited text source';
const cases: readonly [VisitMode, Change, boolean][] = [
  ['saved', 'none', false],
  ['generated', 'none', false],
  ['saved', 'unrelated', false],
  ['generated', 'unrelated', false],
  ['generated', 'unrelated', true],
  ['generated', 'unrelated with failing check', false],
  ['saved', 'cited observation', false],
  ['generated', 'cited observation', true],
  ['generated', 'cited text source', false],
];

let originalPhase = AppState.currentState;
beforeEach(() => {
  originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = originalPhase;
  jest.useRealTimers();
});

async function showVisit(mode: VisitMode, f: { body: () => unknown }) {
  if (mode === 'generated') {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
  }
  await waitFor(() => expect(f.body()).not.toBeNull());
}

test.each(cases)(
  'a %s Visit across a background return with %s change (period citation: %s)',
  async (mode, change, periodCitation) => {
    const f = await mountVisitDeletionScope(mode, { periodCitation });
    try {
      await showVisit(mode, f);
      const before = f.reads();
      await act(async () => f.app.move('inactive'));
      await act(async () => f.app.move('background'));
      if (change === 'unrelated with failing check')
        f.generated.sourceValid.mockRejectedValueOnce(
          new Error('Synthetic transient read failure'),
        );
      if (change === 'cited text source')
        await act(async () =>
          notifyLocalSourceDeleted('healthkit', new Set(['source-1'])),
        );
      else if (change === 'cited observation')
        await act(async () => f.remove(f.saved.observation.id));
      else if (change !== 'none')
        await act(async () => f.remove(unrelatedObservationId));
      await act(async () => f.app.move('active'));
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      if (mode === 'saved' && change === 'cited observation') {
        // #3142: the saved questions cite only the period aggregate; deleting
        // a row inside it keeps the saved question rows.
        expect(await f.saved.records.list('visit_question')).toHaveLength(1);
        return;
      }
      if (change.startsWith('cited')) {
        // A deletion that the generated turn cites withdraws it.
        await waitFor(() => expect(f.body()).toBeNull());
        return;
      }
      if (periodCitation) {
        // The cited period and its aggregate are unchanged by the deletion.
        expect(
          await f.saved.records.get(
            'health_observation',
            f.saved.observation.id,
          ),
        ).toEqual(f.saved.observation);
      }
      expect(f.body()).toBeVisible();
      // No display read or check after an unchanged or unrelated return.
      expect(f.reads()).toEqual(before);
    } finally {
      await f.close();
    }
  },
);

test('an unrelated deletion while a Visit is generating does not block it', async () => {
  const f = await mountVisitDeletionScope('generated', {
    afterPrepare: remove => remove(unrelatedObservationId),
  });
  try {
    await showVisit('generated', f);
    expect(
      await f.saved.records.get('health_observation', unrelatedObservationId),
    ).toBeNull();
    expect(f.body()).toBeVisible();
  } finally {
    await f.close();
  }
});

test.each(['records tab', 'chart settings'] as const)(
  'a saved Visit keeps its rows after an in-period deletion and reflects a review edit made while %s covers it',
  async cover => {
    for (const change of ['deletion', 'edit'] as const) {
      const f = await mountVisitDeletionScope('saved');
      try {
        await showVisit('saved', f);
        const tab = cover === 'records tab';
        if (!tab)
          await waitFor(() =>
            expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
          );
        await fireEvent.press(
          screen.getByTestId(
            tab ? 'navigation-tab-records' : 'overview-metrics-edit',
          ),
        );
        await screen.findByTestId(
          tab ? 'records-title' : 'overview-metric-selection-screen',
        );
        const edited = '합성 질문을 저장한 뒤 어떻게 확인할까요?';
        if (change === 'deletion')
          await act(async () => f.remove(f.saved.observation.id));
        else
          await act(async () => {
            await f.saved.save({
              questions: [{ ...f.saved.question, questionText: edited }],
            });
          });
        await fireEvent.press(
          screen.getByTestId(
            tab ? 'navigation-tab-overview' : 'navigation-back',
          ),
        );
        if (change === 'edit') {
          await waitFor(() => expect(f.body()).toBeNull());
          expect(await screen.findByText(edited)).toBeVisible();
        } else {
          // #3142: deleting a row inside the cited period keeps the saved rows.
          expect(await f.saved.records.list('visit_question')).toHaveLength(1);
        }
      } finally {
        await f.close();
      }
    }
  },
);
