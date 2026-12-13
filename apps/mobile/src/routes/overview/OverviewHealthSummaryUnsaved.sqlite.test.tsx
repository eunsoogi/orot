import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { entryIntentSender } from '../../ragConversation/entryIntentSender';
import { selectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');
// Each case runs real file-backed SQLite generation and archive reads.
jest.setTimeout(30000);

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}
const create = 'overview-artifact-health-summary-create';
const retrySave = 'overview-artifact-health-summary-retry-save';
const unsaved = 'overview-artifact-health-summary-unsaved';
const card = 'health-summary-card';
const readError = '저장한 건강 기록 요약을 불러오지 못했어요.';
const phase = AppState.currentState;

// Inject a single boundary failure while keeping real SQLite and the stock reader.
async function setup() {
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
  const f = await overviewHealthSummaryFixture();
  // Each synthetic generation needs its own operation run.
  let run = 0;
  const services = createAiFeatureServices(consent, {
    ...f.dependencies,
    createOperationRunId: () => `summary-${++run}`,
  });
  const append = jest.spyOn(
    f.storage as never as { append: () => Promise<void> },
    'append',
  );
  const store = createConversationSessions(
    services.conversationSessionOptions!(),
  );
  await store.synchronizeModel();
  const open = jest.fn(async () =>
    createOverviewHealthSummaryStorage(
      f.database,
      f.artifactStorage,
      owner => owner === f.database,
    ),
  );
  const props = {
    active: true,
    store,
    services,
    openStorage: open,
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  return { f, append, store, open, props, services };
}

async function generate() {
  await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
  await fireEvent.press(screen.getByTestId(create));
}

function savedStatus(store: ReturnType<typeof createConversationSessions>) {
  const { activeId, sessions } = store.getSnapshot();
  return sessions
    .find(s => s.id === activeId)!
    .messages.filter(m => m.healthSummary)
    .at(-1)?.healthSummary?.analysis.savedSummary?.status;
}

async function expectUnsavedNotReadError() {
  expect(await screen.findByTestId(unsaved)).toHaveTextContent(
    '최근 요약을 저장하지 못했어요.',
  );
  expect(screen.queryByText(readError)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByTestId(card)).toBeNull();
}

test('an unsaved newest Summary shows its save outcome and retries the save into the saved card', async () => {
  const { f, append, store, props } = await setup();
  append.mockRejectedValueOnce(new Error('synthetic summary write failure'));
  let view = await render(<Mounted {...props} />);
  try {
    await generate();
    await waitFor(() => expect(savedStatus(store)).toBe('failed'));
    await expectUnsavedNotReadError();
    await view.unmount();
    view = await render(<Mounted {...props} />);
    await expectUnsavedNotReadError();
    expect(screen.getByTestId(create)).toBeEnabled();
    const native = conversationExecutionNative()!;
    jest.spyOn(native, 'protectedDataAvailable').mockResolvedValueOnce(false);
    await fireEvent.press(screen.getByTestId(retrySave));
    expect(await screen.findByText(/잠금을 해제/)).toBeVisible();
    expect(append).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId(retrySave));
    await screen.findByTestId(card);
    expect(savedStatus(store)).toBe('saved');
    expect(screen.queryByTestId(unsaved)).toBeNull();
    expect(await f.storage.list()).toHaveLength(1);
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    store.dispose();
    AppState.currentState = phase;
    f.close();
  }
});

test('an unsaved newest Summary is reported over an older saved Summary instead of a read error', async () => {
  const { f, append, store, props, services } = await setup();
  let view = await render(<Mounted {...props} />);
  try {
    await generate();
    await screen.findByTestId(card);
    await view.unmount();
    // The newer Summary is asked from Conversation while At a Glance is away.
    append.mockRejectedValueOnce(new Error('synthetic summary write failure'));
    const id = store.getSnapshot().activeId;
    expect(selectConversationChoice(store, 'health-summary', () => true)).toBe(
      true,
    );
    const selected = store.getSnapshot().sessions.find(s => s.id === id)!;
    await store.sendQuickPrompt(
      id,
      selected.entryPrompt!,
      entryIntentSender(store, id, services.sendRagMessage),
    );
    await waitFor(() => expect(savedStatus(store)).toBe('failed'));
    expect(f.synthesize).toHaveBeenCalledTimes(2);
    view = await render(<Mounted {...props} />);
    await expectUnsavedNotReadError();
    expect(screen.getByTestId(retrySave)).toBeEnabled();
    // The older saved Summary is still stored; it does not stand in.
    expect(await f.storage.list()).toHaveLength(1);
  } finally {
    await view.unmount();
    store.dispose();
    AppState.currentState = phase;
    f.close();
  }
});

test('a genuine read failure of a saved Summary still shows the read error', async () => {
  const { f, store, open, props } = await setup();
  let view = await render(<Mounted {...props} />);
  try {
    await generate();
    await screen.findByTestId(card);
    await view.unmount();
    open.mockRejectedValueOnce(new Error('synthetic archive read failure'));
    view = await render(<Mounted {...props} />);
    expect(await screen.findByText(readError)).toBeVisible();
    expect(screen.queryByTestId(unsaved)).toBeNull();
    expect(screen.queryByTestId(retrySave)).toBeNull();
    await fireEvent.press(
      screen.getByTestId('overview-artifact-health-summary-retry'),
    );
    expect(await screen.findByTestId(card)).toBeVisible();
    expect(screen.queryByText(readError)).toBeNull();
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    store.dispose();
    AppState.currentState = phase;
    f.close();
  }
});

let restore: (() => void) | undefined;
beforeEach(() => {
  AppState.currentState = 'active';
  restore = installOverviewNativeSceneFixture().restore;
});
afterEach(() => restore?.());

test.each(['provider', 'validation'] as const)(
  'a %s failure does not start an archive reload or a save',
  async stage => {
    const { f, store, open, props, append } = await setup();
    const view = await render(<Mounted {...props} />);
    try {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      const before = open.mock.calls.length;
      if (stage === 'provider') f.failNextProvider();
      else {
        const original = f.synthesize.getMockImplementation()!;
        f.synthesize.mockImplementationOnce(async (...args) => {
          const outcome = await original(...args);
          if (
            outcome.status !== 'workflow' ||
            outcome.result.status !== 'result'
          )
            throw new Error('Missing synthetic result');
          return {
            ...outcome,
            result: {
              ...outcome.result,
              checkpoint: {
                ...outcome.result.checkpoint,
                evidenceReferences: [],
              },
            },
          };
        });
      }
      open.mockRejectedValueOnce(new Error('Unrelated archive outage'));
      await generate();
      expect(f.synthesize).toHaveBeenCalledTimes(1);
      expect(append).not.toHaveBeenCalled();
      expect(await f.storage.list()).toHaveLength(0);
      expect(screen.queryByText(readError)).toBeNull();
      expect(open).toHaveBeenCalledTimes(before);
      expect(screen.getByRole('alert')).toHaveTextContent(
        stage === 'provider' ? /AI 서비스/ : /분석 결과를 확인하지 못했어요/,
      );
    } finally {
      await view.unmount();
      store.dispose();
      AppState.currentState = phase;
      f.close();
    }
  },
);
