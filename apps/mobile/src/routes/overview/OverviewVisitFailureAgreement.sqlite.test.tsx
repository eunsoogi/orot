// Synthetic visit, questions and outcomes. No model is called.
import './testSupport/OverviewConversationSurface.testHarness';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import type { RagConversationFailureKind } from '../../ragConversation/outcome';
import { create } from './testSupport/overviewVisitContinuityFixture';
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
  expect(screen.getByText(previousQuestion)).toBeVisible();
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

test('a tap puts the bubble away, and the card keeps the cause', async () => {
  const cause = getRagConversationFailureCopy('provider_unavailable');
  scene.f.prepare.mockResolvedValueOnce({
    status: 'failure',
    kind: 'provider_unavailable',
  });
  await scene.press();
  await act(async () => {
    await fireEvent.press(screen.getByRole('button', { name: cause }));
  });
  expect(scene.shown()).toEqual({ card: cause, bubble: undefined });
});

test('the next request puts the bubble away before it ends', async () => {
  scene.f.prepare.mockResolvedValueOnce({
    status: 'failure',
    kind: 'provider_unavailable',
  });
  await scene.press();
  let release!: () => void;
  const held = new Promise<void>(resolve => (release = resolve));
  scene.f.prepare.mockImplementationOnce(async () => {
    await held;
    return { status: 'failure', kind: 'provider_internal' };
  });
  await act(async () => {
    await fireEvent.press(screen.getByTestId(create));
    await waitFor(() => expect(scene.f.prepare).toHaveBeenCalledTimes(2));
  });
  expect(scene.shown()).toEqual({ card: undefined, bubble: undefined });
  await act(async () => release());
  await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
  await expectFailure(
    scene,
    getRagConversationFailureCopy('provider_internal'),
  );
});

test.each([
  ['the run ends', { status: 'failure', kind: 'cancelled' }],
  ['the model fails', { status: 'failure', kind: 'provider_internal' }],
] as const)(
  "the person's own Stop is told nowhere as a failure, also when %s after it",
  async (_after, result) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    scene.f.prepare.mockImplementationOnce(async () => {
      await held;
      return result;
    });
    await act(async () => {
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() => expect(scene.f.prepare).toHaveBeenCalledTimes(1));
    });
    const { store } = scene.f.props;
    await act(async () => {
      store.cancel(store.getSnapshot().activeId);
      release();
    });
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(scene.shown()).toEqual({
      card: t('overview.artifact.error'),
      bubble: undefined,
    });
    expect(screen.getByText(previousQuestion)).toBeVisible();
  },
);

test.each([
  ['provider_internal', getRagConversationFailureCopy('provider_internal')],
  ['cancelled', t('ragConversation.progressInterrupted')],
] as const)(
  'the card preserves the %s reason across a remount',
  async (kind, text) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    scene.f.prepare.mockImplementationOnce(async () => {
      await promise;
      return { status: 'failure', kind };
    });
    try {
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() => expect(scene.f.prepare).toHaveBeenCalledTimes(1));
      await scene.remountAfter(async () => {
        await act(async () => resolve());
      });
      await waitFor(() =>
        expect(scene.shown()).toEqual({ card: text, bubble: text }),
      );
      expect(screen.getByText(previousQuestion)).toBeVisible();
    } finally {
      resolve();
    }
  },
);
