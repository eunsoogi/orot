// Synthetic visit, questions and outcomes. No model is called.
import './testSupport/OverviewConversationSurface.testHarness';
import '../../../test-support/mocks/conversationExecution';
import { act, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import type { RagConversationFailureKind } from '../../ragConversation/outcome';
import {
  newQuestion,
  previousQuestion,
  visitFailureScene,
} from './testSupport/overviewVisitFailureScene';

type Scene = Awaited<ReturnType<typeof visitFailureScene>>;

const unverified = t('overview.widget.visit.answerUnverified');
const notMade = t('ragConversation.unavailable');

/** Card and bubble state one cause, and the previous questions stay. */
async function expectFailure(scene: Scene, text: string) {
  expect(scene.shown()).toEqual({ card: text, bubble: text });
  expect(screen.queryByText(t('ragConversation.closeNotice'))).toBeNull();
  expect(screen.getByText(previousQuestion)).toBeVisible();
  expect(screen.queryByText(newQuestion)).toBeNull();
}

let scene: Scene;
beforeEach(async () => {
  scene = await visitFailureScene();
});
afterEach(() => scene.close());

const own = (kind: RagConversationFailureKind) =>
  [kind, getRagConversationFailureCopy(kind)] as const;

test.each([
  ['validation_failed', unverified],
  ['provider_response_malformed', unverified],
  ['retrieval_failed', t('overview.widget.visit.recordsUnread')],
  own('provider_authentication'),
  own('provider_rate_limited'),
  own('provider_configuration'),
  own('provider_catalog_refresh_required'),
  own('provider_output_length'),
  own('provider_refused'),
  own('provider_unavailable'),
  own('apple_model_not_ready'),
  own('provider_internal'),
  own('provider_context_limit'),
  own('required_evidence_tool_missing'),
  own('consent_required'),
  own('overseas_transfer_unselected'),
  own('stale_evidence'),
  own('visit_no_appointment'),
  own('visit_saved_unavailable'),
  own('budget_exceeded'),
  own('unavailable'),
  // Ended without a person's Stop: an interruption, not a failed answer.
  ['cancelled', t('ragConversation.progressInterrupted')],
] as const)(
  'a %s outcome reads the same in both places',
  async (kind, text) => {
    scene.f.prepare.mockResolvedValueOnce({ status: 'failure', kind });
    await scene.press();
    await expectFailure(scene, text);
  },
);

test('an unavailable outcome reads the same in both places', async () => {
  scene.f.prepare.mockResolvedValueOnce({ status: 'unavailable' });
  await scene.press();
  await expectFailure(scene, notMade);
});

test('a preparation that throws reads the same in both places', async () => {
  scene.f.prepare.mockRejectedValueOnce(new Error('synthetic failure'));
  await scene.press();
  await expectFailure(scene, notMade);
});

test('an appointment read that throws is told in both places', async () => {
  scene.f.loadAppointment.mockRejectedValueOnce(new Error('synthetic read'));
  await scene.press();
  await expectFailure(
    scene,
    getRagConversationFailureCopy('visit_no_appointment'),
  );
  expect(scene.f.prepare).not.toHaveBeenCalled();
});

test('questions that the card refuses to show are told in both places', async () => {
  scene.f.sourceValid.mockResolvedValue(false);
  await scene.press();
  await expectFailure(scene, unverified);
});

test('an answer that could not be saved is told as a save error', async () => {
  const answer = scene.f.prepare.getMockImplementation()!;
  scene.f.prepare.mockImplementationOnce(
    (question, history, signal, _observer, context) =>
      answer(question, history, signal, undefined, context),
  );
  await scene.press();
  await expectFailure(
    scene,
    t('ragConversation.conversation.answerSaveSourceUnavailable'),
  );
});

test.each(['provider-failed', 'process-interrupted', 'expired'] as const)(
  'a turn that ended as %s with blank progress is told in both places',
  async reason => {
    const { store, prepare } = scene.f;
    // A continued turn starts with blank progress and keeps it when it stops.
    jest.spyOn(store, 'sendQuickPrompt').mockImplementationOnce(async id => {
      (scene.session().messages as DisplayMessage[]).push({
        id: 9_001,
        role: 'assistant',
        content: '',
        activity: '',
        incomplete: true,
        interruptionReason: reason,
      });
      store.setDraft(id, '');
    });
    await scene.press();
    expect(prepare).not.toHaveBeenCalled();
    await expectFailure(
      scene,
      reason === 'provider-failed'
        ? notMade
        : reason === 'expired'
          ? t('conversationInterruption.expired')
          : t('ragConversation.progressInterrupted'),
    );
  },
);

test('a retry that succeeds clears both errors and replaces the previous questions', async () => {
  scene.f.prepare.mockResolvedValueOnce({
    status: 'failure',
    kind: 'provider_unavailable',
  });
  await scene.press();
  await expectFailure(
    scene,
    getRagConversationFailureCopy('provider_unavailable'),
  );
  await scene.press();
  expect(scene.shown()).toEqual({ card: undefined, bubble: undefined });
  expect(screen.getByText(newQuestion)).toBeVisible();
  expect(screen.queryByText(previousQuestion)).toBeNull();
});

test('a person can put the bubble away while the card keeps the cause', async () => {
  scene.f.sourceValid.mockResolvedValue(false);
  await scene.press();
  await act(async () => scene.f.store.dismissError(scene.session().id));
  expect(scene.shown()).toEqual({ card: unverified, bubble: undefined });
});
