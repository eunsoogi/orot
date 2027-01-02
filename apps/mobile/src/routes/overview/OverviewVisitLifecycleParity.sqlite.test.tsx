import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { installOverviewVisitReplyLifecycle } from './testSupport/overviewVisitReplyLifecycle';
import { openOverviewVisitScene } from './testSupport/overviewVisitTakeoverHarness';
import { questions, read } from './testSupport/visitReplyScripts';

jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));
installOverviewVisitReplyLifecycle();
jest.setTimeout(60000);

async function countArtifacts(
  scene: Awaited<ReturnType<typeof openOverviewVisitScene>>,
) {
  const rows = await scene.f.database.execute(
    'SELECT id FROM conversation_artifacts',
  );
  return rows.rows.length;
}

describe('At a Glance visit lifecycle during edit, switch, and deletion', () => {
  test('keeps and saves the draft when the same visit is edited during generation', async () => {
    const scene = await openOverviewVisitScene({ model: 'anthropic-api' });
    try {
      let edited = false;
      scene.fault.onModel = async () => {
        if (edited) return;
        edited = true;
        const next = {
          ...scene.f.prepared.appointment,
          reason: '수정된 합성 진료 사유',
        };
        await scene.f.records.put('appointment', next as never);
        await scene.setCard({ appointment: next });
      };
      const result = await scene.press([read, questions()]);
      expect(result.hasDraft).toBe(true);
      expect(result.cardStatus).toBe('');
      await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
      await fireEvent.press(screen.getByTestId('inline-visit-save'));
      await waitFor(async () =>
        expect(
          (await scene.f.records.list('visit_question')).length,
        ).toBeGreaterThan(0),
      );
    } finally {
      await scene.close();
    }
  });

  test('hides the draft on another visit card and restores it when the original visit returns', async () => {
    const scene = await openOverviewVisitScene({ model: 'anthropic-api' });
    try {
      const original = scene.f.prepared.appointment;
      const other = {
        ...original,
        id: 'other-appointment',
        calendarEventIdentifier: 'other-calendar-event',
        reason: '다른 합성 진료',
      };
      let switched = false;
      scene.fault.onModel = async () => {
        if (switched) return;
        switched = true;
        await scene.setCard({ appointment: other });
      };
      const away = await scene.press([read, questions()]);
      expect(away.hasDraft).toBe(false);
      await scene.setCard({ appointment: original });
      await waitFor(() =>
        expect(screen.queryByTestId('inline-visit-save')).toBeTruthy(),
      );
    } finally {
      await scene.close();
    }
  });

  test.each(['during_generation', 'after_answer_before_settle'] as const)(
    'shows and stores nothing when the visit is deleted %s',
    async timing => {
      const scene = await openOverviewVisitScene({ model: 'anthropic-api' });
      try {
        const remove = async () => {
          await scene.f.database.execute(
            'DELETE FROM appointments WHERE id = ?',
            [scene.f.prepared.appointment.id],
          );
        };
        if (timing === 'during_generation') {
          let removed = false;
          scene.fault.onModel = async () => {
            if (removed) return;
            removed = true;
            await remove();
          };
        } else {
          scene.fault.afterAnswer = remove;
        }
        const result = await scene.press([read, questions()]);
        expect(result.hasDraft).toBe(false);
        expect(result.cardStatus).toBe('');
        expect(result.bubble).toBeUndefined();
        expect(await countArtifacts(scene)).toBe(0);
      } finally {
        await scene.close();
      }
    },
  );
});
