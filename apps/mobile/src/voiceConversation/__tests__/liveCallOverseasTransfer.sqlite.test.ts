import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { storedOverseasSelection } from '../../privacy/testSupport/storedOverseasSelection';
import { liveConversationToolsAuthorization } from '../../voiceSettings/liveConversationToolsAuthorization';
import { loadLiveResponsesSettings } from '../../voiceSettings/liveResponsesSettings';
import {
  liveResponsesProviderId,
  liveResponsesRecipient,
} from '../../voiceSettings/liveResponsesSettingsIdentity';
import { prepareLiveConversationSearch } from '../liveConversationSearch';
import { witness } from '../testSupport/fakeLiveCommonNative';
import {
  allowLiveCommonTools,
  searchFixture,
} from '../testSupport/liveConversationSearchFixture';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
jest.mock('../../storage/settingsConsentRepository');
jest.mock('../../voiceSettings/liveResponsesSettings');

let overseas: ReturnType<typeof storedOverseasSelection>;
beforeEach(() => {
  overseas = storedOverseasSelection();
});
afterEach(() => {
  jest.restoreAllMocks();
  overseas.close();
});

const signal = () => new AbortController().signal;

test('a call sends no search it already registered until the row is selected', async () => {
  const f = searchFixture({ web: true, medical: true });
  const search = await prepareLiveConversationSearch(
    'common-tools-v6',
    () => true,
    f.deps,
  );
  expect(search?.tools).toHaveLength(2);
  const sent = async () => {
    for (const tool of search!.tools)
      await tool
        .search(
          {
            operationRunId: 'run',
            operationKey: 'key',
            input: { topics: ['sleep'] },
            allowedScope: { sourceKinds: ['external_medical'] },
            resultLimit: 3,
            maxPayloadBytes: 10_000,
            signal: signal(),
          } as never,
          undefined as never,
        )
        .catch(() => undefined);
    return [f.search.mock.calls.length, f.literature.mock.calls.length];
  };
  expect(await sent()).toEqual([0, 0]);
  await overseas.choose(true);
  expect(await sent()).toEqual([1, 1]);
});

test('a call hands no record it read to the voice service until the row is selected', async () => {
  const owner = { ...witness, policy: 'common-tools-v6' } as const;
  const settings = {
    kind: 'active',
    commonToolsPolicy: owner.policy,
    credentialEpoch: owner.credentialEpoch,
    nativeGrant: {
      backendModel: 'gpt-6-sol',
      generation: owner.generation,
      grantID: owner.grantID,
    },
    current: () => true,
    subscribe: () => () => {},
  } as Parameters<typeof liveConversationToolsAuthorization>[0];
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue(settings);
  allowLiveCommonTools(owner);
  const consent = liveConversationToolsAuthorization(settings, () => true);
  const result: OutboundProcessingRequest = {
    operationRunId: 'synthetic-current-call',
    providerId: liveResponsesProviderId,
    modelId: owner.backendModel,
    recipient: liveResponsesRecipient,
    remoteProcessing: true,
    consentScope: {
      purpose: 'record_conversation',
      policyVersion: 'local-artifacts-v1',
      dataCategories: ['conversation', 'generated_artifacts'],
    },
    allowedScope: { sourceKinds: ['generated_artifact'] },
    payload: { messages: [{ role: 'user', content: 'synthetic result' }] },
    signal: signal(),
  };
  expect(await consent.authorize(result)).toBe('renewal_required');
  expect(consent.isAuthorizationCurrent(result)).toBe(false);
  await overseas.choose(true);
  expect(await consent.authorize(result)).toBe('authorized');
  expect(consent.isAuthorizationCurrent(result)).toBe(true);
});
