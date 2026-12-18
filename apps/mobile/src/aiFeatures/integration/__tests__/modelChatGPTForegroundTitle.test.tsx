import '../../../../test-support/mocks/hiddenSymbols';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import * as credentials from '../../../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import * as native from '../../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';
import { AiProviderSelectorRow } from '../AiProviderSelectorRow';
import {
  resolveSelectedAiProvider,
  type ResolveConversationModelDisplay,
} from '../provider';

import { syntheticPlanCatalog } from '../testSupport/syntheticPlanCatalog';

const account = {
  issuedClientID: 'exact-account',
  requiresSignIn: false,
  hasDirectPlanAccess: true,
};
const selection = {
  modelId: 'opaque-selected-model',
  providerId: 'chatgpt-plan:exact-account:opaque-selected-model',
};
const nativeCredential = {
  epoch: 'synthetic-credential-generation',
  isCurrent: () => true,
  subscribe: () => () => {},
};
const stored = 'Synthetic private title snapshot';
const fresh = 'Synthetic fresh saved title';
const verified = 'Synthetic verified catalog title';

async function setup() {
  let event = (_event: ConversationExecutionEvent) => {};
  let protectedData: Promise<boolean> = Promise.resolve(true);
  const selected = jest
    .spyOn(providerSelectionStore, 'load')
    .mockResolvedValue(selection);
  jest.spyOn(providerSelectionStore, 'liveWitness').mockReturnValue(() => true);
  const title = jest
    .spyOn(providerSelectionStore, 'loadTitle')
    .mockResolvedValue(stored);
  let previousCurrent = true;
  const credential = jest
    .spyOn(credentials, 'readChatGPTConsentCredential')
    .mockResolvedValue({
      ...nativeCredential,
      isCurrent: () => previousCurrent,
    });
  const listAccounts = jest.fn(async () => [account]);
  const listModels = jest.fn();
  syntheticPlanCatalog(
    account.issuedClientID,
    () => [{ slug: selection.modelId, displayName: verified }],
    nativeCredential.epoch,
  );
  const protection = jest.fn(() => protectedData);
  jest.spyOn(native, 'conversationExecutionNative').mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: jest.fn(async () => true),
    end: jest.fn(),
    isActive: jest.fn(async () => true),
    protectedDataAvailable: protection,
    subscribe(listener) {
      event = listener;
      return () => {};
    },
  });
  const resolve: ResolveConversationModelDisplay = observer =>
    resolveSelectedAiProvider(
      {
        chatGPTServices: {
          listAccounts,
          listModels,
          signIn: jest.fn(),
          signOut: jest.fn(),
          cancelSignIn: jest.fn(),
        },
      },
      observer,
    );
  await render(
    <AiProviderSelectorRow
      onPress={jest.fn()}
      revision={0}
      resolveSelectedAi={resolve}
    />,
  );
  await screen.findByText(verified);
  await waitFor(() => expect(title).toHaveBeenCalledTimes(1));
  expect(
    screen.getByTestId('ai-feature-select-provider').props.accessibilityState
      .busy,
  ).toBe(false);
  title.mockResolvedValue(fresh);
  return {
    selected,
    credential,
    title,
    listAccounts,
    listModels,
    protection,
    revokePrevious() {
      previousCurrent = false;
      credential.mockResolvedValue(nativeCredential);
    },
    setProtection(next: Promise<boolean>) {
      protectedData = next;
    },
    emit: (value: ConversationExecutionEvent) => act(() => event(value)),
  };
}

afterEach(() => jest.restoreAllMocks());

test.each([
  ['inactive and return', [{ kind: 'phase' }, { kind: 'foreground' }]],
  ['lock', [{ kind: 'protectedData', available: false }]],
  [
    'lock and unlock',
    [
      { kind: 'phase' },
      { kind: 'protectedData', available: false },
      { kind: 'protectedData', available: true },
      { kind: 'foreground' },
    ],
  ],
] as const)(
  'same mounted ChatGPT row keeps its displayed title on %s without rereading',
  async (_case, events) => {
    const f = await setup();
    f.setProtection(Promise.resolve(false));
    for (const event of events) await f.emit(event);
    expect(screen.getByText(verified)).toBeTruthy();
    const row = screen.getByTestId('ai-feature-select-provider');
    expect(row.props.accessibilityState.busy).toBe(false);
    expect(f.title).toHaveBeenCalledTimes(1);
    expect(f.listModels).not.toHaveBeenCalled();
    expect(f.listAccounts).toHaveBeenCalledTimes(1);
    expect(f.protection).not.toHaveBeenCalled();
  },
);
