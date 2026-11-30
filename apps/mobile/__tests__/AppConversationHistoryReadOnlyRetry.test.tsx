import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import App from '../App';
import * as sessionOptions from '../src/aiFeatures/integration/conversationSessionOptions';
import * as featureServices from '../src/aiFeatures/integration/featureServices';
import { t } from '../src/i18n';
import {
  requireSelectedAi,
  resolveSelectedAiProvider,
} from '../src/aiFeatures/integration/provider';
import type { ConversationHistoryPage } from '../src/ragConversation/conversationHistoryPage';
import { setup } from '../src/ragConversation/testSupport/continuousSessionFixture';

jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('the Overview History fail/retry restores the same local conversation without dispatch', async () => {
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const fixture = await setup();
  const send = jest.fn(async () => {
    throw new Error('Read-only History must never send.');
  });
  const previousCreate = featureServices.createAiFeatureServices;
  jest
    .spyOn(featureServices, 'createAiFeatureServices')
    .mockImplementation((...args) => ({
      ...previousCreate(...args),
      sendRagMessage: send,
      prepareVisitQuestionTurn: send,
    }));
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  let allowRead = false;
  const response = 'Synthetic response from the same local transcript';
  const restoreSessionPage = jest.fn(
    async (
      _sessionId: string,
      _signal: AbortSignal,
    ): Promise<ConversationHistoryPage> => {
      if (!allowRead) throw new Error('Synthetic local storage interruption');
      return {
        turns: [
          {
            question: 'Synthetic retained question',
            answer: response,
            citations: [],
          },
        ],
        taskCards: [],
        nextCursor: null,
      };
    },
  );
  jest
    .spyOn(sessionOptions, 'createConversationSessionOptions')
    .mockReturnValue({
      ...fixture.options,
      restoreSessionPage,
    });
  const app = await render(<App />);
  try {
    await waitFor(() => expect(restoreSessionPage).toHaveBeenCalled());
    const draft = 'Synthetic unsent Overview draft';
    // A real route retains the root-owned draft. It never sends it from History.
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      draft,
    );
    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    expect(
      await screen.findByTestId('conversation-read-only-transcript'),
    ).toBeVisible();
    const label = t('ragConversation.history.retryRestore');
    const retry = await screen.findByText(label);
    const callsBeforeRetry = restoreSessionPage.mock.calls.length;
    expect(screen.queryByTestId('rag-conversation-input')).toBeNull();
    expect(screen.queryByTestId('ai-feature-select-provider')).toBeNull();
    expect(screen.queryByText(response)).toBeNull();

    allowRead = true;
    await fireEvent.press(retry);
    expect(await screen.findByText(response)).toBeVisible();
    expect(screen.queryByText(label)).toBeNull();
    expect(restoreSessionPage).toHaveBeenCalledTimes(callsBeforeRetry + 1);
    expect(
      new Set(restoreSessionPage.mock.calls.map(([sessionId]) => sessionId))
        .size,
    ).toBe(1);
    expect(send).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(
      await screen.findByTestId('rag-conversation-input'),
    ).toHaveDisplayValue(draft);
    expect(screen.queryByText(response)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await app.unmount();
    fixture.store.dispose();
    fixture.close();
    AppState.currentState = originalPhase;
    jest.restoreAllMocks();
  }
});

test('History neither reopens model selection nor exposes its remote catalog retry', async () => {
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const fixture = await setup();
  const listModels = jest.fn(async () => {
    throw new Error('Synthetic failed ChatGPT model catalog');
  });
  const synchronize = jest.fn(async () => {
    // The actual selected-model resolver runs; only native account/catalog ports
    // are inert doubles, so a mistakenly retriggered lookup is observable.
    requireSelectedAi(
      await resolveSelectedAiProvider({
        selectionStore: {
          load: async () => ({
            providerId: 'chatgpt-plan:synthetic-account:model-a',
            modelId: 'model-a',
          }),
          save: jest.fn(),
          clear: jest.fn(),
        },
        chatGPTServices: {
          listAccounts: async () => [
            {
              issuedClientID: 'synthetic-account',
              requiresSignIn: false,
              hasDirectPlanAccess: true,
            },
          ],
          listModels,
          signIn: jest.fn(),
          signOut: jest.fn(),
          cancelSignIn: jest.fn(),
        },
      }),
    );
    throw new Error('Fixture requires resolution failure.');
  });
  const read = jest.fn();
  jest
    .spyOn(sessionOptions, 'createConversationSessionOptions')
    .mockReturnValue({
      ...fixture.options,
      continuousSession: synchronize,
      restoreSession: read,
    });
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  const app = await render(<App />);
  try {
    await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    expect(
      await screen.findByTestId('conversation-read-only-transcript'),
    ).toBeVisible();
    expect(
      screen.queryByText(t('ragConversation.history.retryRestore')),
    ).toBeNull();
    expect(screen.queryByTestId('ai-feature-select-provider')).toBeNull();
    expect(
      screen.getByText(t('ragConversation.history.restoreFailed')),
    ).toBeVisible();
    expect(synchronize).toHaveBeenCalledTimes(1);
    expect(listModels).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
  } finally {
    await app.unmount();
    fixture.store.dispose();
    fixture.close();
    AppState.currentState = originalPhase;
    jest.restoreAllMocks();
  }
});
