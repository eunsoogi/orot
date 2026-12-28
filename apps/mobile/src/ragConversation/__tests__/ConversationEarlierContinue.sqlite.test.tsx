import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { markSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import { createColdConversationServices } from '../../aiFeatures/integration/coldConversationServices';
import { coldPausedConversationFixture } from '../../aiFeatures/integration/testSupport/coldPausedConversationFixture';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { conversationExecutionNative } from '../conversationExecutionNative';
import {
  cloud,
  joinedScreen,
  selectModel,
} from '../testSupport/joinedScreenFixture';

const answer = '어떤 점이 궁금하신가요?';
const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
});
afterEach(() => {
  AppState.currentState = phase;
});

/** A request that paused in the first conversation of model A. Model B and A
 * were selected after it, so it belongs to an earlier conversation. */
async function paused(
  change: (
    f: Awaited<ReturnType<typeof coldPausedConversationFixture>>,
  ) => Promise<void> = async () => {},
) {
  const f = await coldPausedConversationFixture();
  const { database } = f.connection;
  const selected = await f.dependencies.selectedAi();
  const own = {
    ...apple,
    provider: selected.provider,
    modelId: selected.modelId,
  };
  await f.storage.interruptRequest(
    'request',
    'session',
    0,
    'interrupted',
    'background-paused',
  );
  const at = '2026-11-15T00:00:00.000Z';
  expect((await selectModel(f.storage, own, 'unused', at)).id).toBe('session');
  await selectModel(f.storage, cloud, 'other-model', at);
  await selectModel(f.storage, own, 'current', at);
  await change(f);
  const cold = createColdConversationServices(
    f.dependencies,
    async () => database,
  );
  const shown = joinedScreen(database, own, cold);
  const view = await shown.mount();
  await screen.findByText(f.options.request);
  return {
    ...f,
    ...shown,
    storage: f.storage,
    question: f.options.request,
    pausedOptions: f.options,
    selected,
    async close() {
      await view.unmount();
      f.connection.close();
    },
  };
}
/** The request as its row holds it. */
const tapped = {
  requestId: 'request',
  conversation: { id: 'session', version: 0 },
  question: 'Synthetic question',
  createdAt: '2026-11-14T00:00:00.000Z',
  questionId: -1,
  answerId: -2,
};
const button = () => screen.queryByTestId('conversation-earlier-continue');

test('Continue goes once to the model it began with, and its answer stays with its question', async () => {
  const f = await paused();
  try {
    await waitFor(() => expect(button()).not.toBeNull());
    expect(f.generate).not.toHaveBeenCalled();
    const active = f.store().getSnapshot().activeId;
    await fireEvent.press(button()!);
    expect(await screen.findByText(answer)).toBeTruthy();
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(f.send).not.toHaveBeenCalled();
    expect(button()).toBeNull();
    expect(screen.getAllByText(f.question)).toHaveLength(1);
    expect(await f.storage.read('request')).toMatchObject({
      sessionId: 'session',
      question: f.question,
    });
    // The current conversation stays the shown one and received nothing.
    expect(f.store().getSnapshot().activeId).toBe(active);
    expect(f.store().toolSourceSessionId(active)).toBe('current');
    expect(
      f
        .store()
        .getSnapshot()
        .sessions.find(item => item.id === active)?.messages,
    ).toEqual([]);
    const { rows } = await f.connection.database.execute(
      "SELECT 1 FROM conversation_requests WHERE session_id <> 'session'",
    );
    expect(rows).toEqual([]);
  } finally {
    await f.close();
  }
});

test('with the approval saved in Settings the button is offered, and only that approval is asked', async () => {
  const f = await paused(async ({ dependencies }) => {
    markSettingsOnlyExecutionConsent(dependencies.consent);
  });
  try {
    f.authorize.mockClear();
    await waitFor(() => expect(button()).not.toBeNull());
    const { provider, modelId, recipient } = f.selected;
    for (const [asked] of f.authorize.mock.calls as unknown as [object][])
      expect(asked).toMatchObject({
        providerId: provider.id,
        modelId,
        recipient,
        consentScope: f.pausedOptions.execution.consentScope,
        allowedScope: f.pausedOptions.execution.allowedScope,
        payload: { messages: [] },
      });
    expect(f.generate).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

test('two taps at once start one run', async () => {
  const f = await paused();
  try {
    await act(async () => {
      expect(
        await Promise.all([
          f.store().continueEarlierRequest(tapped),
          f.store().continueEarlierRequest(tapped),
        ]),
      ).toEqual([true, false]);
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});

test.each(['model', 'provider', 'recipient', 'unavailable', 'approval'])(
  'the button is not offered and nothing is sent when the original model cannot take it: %s',
  async reason => {
    const f = await paused(async ({ dependencies }) => {
      const selected = await dependencies.selectedAi();
      if (reason === 'unavailable')
        dependencies.selectedAi.mockRejectedValue(new Error('Signed out.'));
      else if (reason === 'approval') {
        dependencies.consent.authorize.mockResolvedValue('renewal_required');
        markSettingsOnlyExecutionConsent(dependencies.consent);
      } else
        dependencies.selectedAi.mockResolvedValue({
          ...selected,
          ...(reason === 'model' ? { modelId: 'another-model' } : {}),
          ...(reason === 'recipient' ? { recipient: 'Another recipient' } : {}),
          ...(reason === 'provider'
            ? { provider: { ...selected.provider, id: 'another-provider' } }
            : {}),
        });
    });
    try {
      await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      expect(button()).toBeNull();
      expect(
        screen.getByText(
          '확인이 필요해 응답을 잠시 중단했어요. 앱에서 내용을 검토하고 이어가 주세요.',
        ),
      ).toBeVisible();
      // A tap that was already on its way starts nothing either.
      expect(await f.store().continueEarlierRequest(tapped)).toBe(false);
      expect(f.generate).not.toHaveBeenCalled();
      expect(await f.storage.read('request')).toBeNull();
    } finally {
      await f.close();
    }
  },
);
