import { waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
} from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/featureServiceFixtures';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import type { LiveCommonConversationPort } from '../liveCommonConversationRun';
import { fixture } from '../testSupport/liveResponsesProtectedFixture';
import { witness } from '../testSupport/fakeLiveCommonNative';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import {
  liveResponsesCommonToolsV4Permissions,
  liveResponsesCommonToolsV5Permissions,
  liveResponsesPermissions,
} from '../../voiceSettings/liveResponsesSettingsIdentity';
import { observeRegisteredReads } from '../testSupport/liveRegisteredReadProbe';

const mockState = jest.fn();
const mockReceipt = jest.fn();
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: () => ({ reviewState: mockState }),
}));
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: async () => ({ readReviewGrant: mockReceipt }),
}));

type Input = Parameters<typeof createLiveCommonHealthPort>[0];
const catalog = ['local-health-context', 'local-personal-records'];

/** A two-tool registration built from the canonical text declarations. */
function twoToolRegistration(v5: boolean) {
  const policy = v5 ? 'common-tools-v5' : witness.policy;
  const { data } = localData([]);
  const registry = new LocalEvidenceReferenceRegistry();
  const { tools } = createConversationToolBundle({
    data: { ...data, readHealthContext: jest.fn() },
    registry,
    researchInputs: createResearchInputTracker(registry),
    publicSearchSucceeded: false,
  });
  const declarations = createLiveToolManifest(
    catalog.map(id =>
      conversationNativeToolDefinition(tools.find(tool => tool.id === id)!),
    ),
  )!.declarations;
  const base = canonicalLiveCommonRegistration({ ...witness, policy });
  return { ...base, tools: declarations };
}

// The selected tool must not narrow the catalog visible to the graph.
test.each([
  'allowed',
  'allowed-v5',
  'missing',
  'revoked',
  'other-revocation',
  'cancel-during-protection',
  'expire-during-protection',
  'insufficient',
  'mismatch',
  'model',
  'recipient',
  'unreadable',
  'unavailable',
  'cancelled',
  'locked',
  'expired',
] as const)(
  'a Live turn offers the whole catalog and checks the selected read (%s)',
  async mode => {
    const data = await fixture();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const v5 = mode === 'allowed-v5';
    const registration = twoToolRegistration(v5);
    const controller = new AbortController();
    let current = true;
    let protectedData = true;
    let missing = mode === 'missing';
    const { reviewed, refresh, expectAllowedRead, restore } =
      observeRegisteredReads(data);
    mockState.mockReset().mockImplementation(async () => {
      if (mode === 'cancelled') controller.abort();
      return {
        kind: ['revoked', 'other-revocation', 'cancelled'].includes(mode)
          ? 'revoked'
          : 'active',
        generation:
          mode === 'other-revocation' ? 'other' : registration.generation,
        current: () => true,
      };
    });
    mockReceipt.mockReset().mockImplementation(async () => {
      if (mode === 'unavailable') throw new Error('synthetic read failure');
      if (mode === 'expired') current = false;
      if (mode === 'locked') protectedData = false;
      if (missing || mode.endsWith('-during-protection'))
        return { status: 'unset' };
      if (mode === 'unreadable') return { status: 'unreadable' };
      return {
        status: 'present',
        grant: {
          version: 1,
          catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
          identity: {
            providerId: registration.providerId,
            recipient: mode === 'recipient' ? 'other' : registration.recipient,
            modelId: mode === 'model' ? 'other' : registration.backendModel,
            authorityGeneration: registration.generation,
            credentialEpoch:
              mode === 'mismatch' ? 'other' : registration.credentialEpoch,
          },
          permissions:
            mode === 'insufficient'
              ? liveResponsesPermissions
              : v5
                ? liveResponsesCommonToolsV5Permissions
                : liveResponsesCommonToolsV4Permissions,
        },
      };
    });
    const owner = {
      callId: 'owned-call',
      sessionId: 'native-session',
      socketEpoch: 'native-socket',
      delegationId: 'owned-delegation',
      responseId: 'completed-response',
    };
    const call = {
      ...owner,
      challengeId: 'challenge',
      toolCallId: 'function-call',
      name: 'local-health-context',
      args: '{"topics":["measurements"],"days":7}',
    };
    const accepted = jest.fn<
      void,
      Parameters<Parameters<LiveCommonConversationPort['subscribe']>[1]>
    >();
    const native = {
      challenge: (candidate: typeof call) => candidate === call,
      attestTurn: jest.fn(() => true),
      subscribe: jest.fn<
        ReturnType<Input['native']['subscribe']>,
        Parameters<Input['native']['subscribe']>
      >((_id, _registration, acceptsArguments, onBatch) => {
        if (acceptsArguments(call.name, call.args))
          onBatch({ owner, calls: [call] });
        return () => {};
      }),
    } as unknown as Input['native'];
    try {
      const port = createLiveCommonHealthPort({
        native,
        registration,
        settings: {
          kind: 'active',
          commonToolsPolicy: registration.policy,
          credentialEpoch: witness.credentialEpoch,
          nativeGrant: registration,
          current: () => current,
          subscribe: () => () => {},
        },
        current: () => true,
        toolOwnerCurrent: () => true,
        protectedDataAvailable: jest.fn(async () => {
          if (mockReceipt.mock.calls.length) {
            if (mode === 'cancel-during-protection') controller.abort();
            if (mode === 'expire-during-protection') current = false;
          }
          return protectedData;
        }),
        openData: jest.fn(data.openData),
      });
      const detach = port.subscribe(owner.callId, accepted);
      try {
        await waitFor(() => expect(accepted).toHaveBeenCalledTimes(1));
        expect(
          accepted.mock.calls[0]?.[0].workflow.tools.map(tool => tool.id),
        ).toEqual(catalog);
        const turn = accepted.mock.calls[0]![0];
        expect(turn.utterance.kind).toBe('context-free');
        expect(turn.workflow.request).toBe('');
        const tool = turn.workflow.tools[0]!;
        const request = {
          operationRunId: owner.responseId,
          operationKey: 'synthetic-operation',
          input: tool.parseInput(JSON.parse(call.args))!,
          allowedScope: turn.workflow.execution.allowedScope,
          resultLimit: 4,
          maxPayloadBytes: 8192,
          signal: controller.signal,
        };
        const search = jest.fn((input: typeof request) => tool.search(input));
        const result = await search(request);
        expect(search).toHaveBeenCalledTimes(1);
        expect(reviewed).toHaveBeenCalledTimes(1);
        const expected: Partial<Record<typeof mode, string>> = {
          'allowed-v5': 'allowed',
          recipient: 'mismatch',
          model: 'mismatch',
          'other-revocation': 'mismatch',
          'cancel-during-protection': 'cancelled',
          'expire-during-protection': 'expired',
          unreadable: 'unavailable',
        };
        await expect(reviewed.mock.results[0]!.value).resolves.toMatchObject({
          status: expected[mode] ?? mode,
        });
        if (mode === 'other-revocation')
          expect(mockReceipt).not.toHaveBeenCalled();
        if (mode === 'allowed' || v5) {
          expect(result).not.toHaveProperty('status');
          expectAllowedRead(request);
        } else {
          expect(result).toEqual({ status: 'consent_required' });
          expect(data.read).not.toHaveBeenCalled();
          expect(refresh).not.toHaveBeenCalled();
          expect(reviewed.mock.calls[0]![1].request).toBe(request);
          if (missing) {
            // With a current receipt a separate read gets its own decision.
            missing = false;
            const next = { ...request, operationKey: 'independent-read' };
            reviewed.mockClear();
            search.mockClear();
            const followUp = await search(next);
            expect(search).toHaveBeenCalledTimes(1);
            expect(followUp).not.toHaveProperty('status');
            expectAllowedRead(next);
          }
        }
      } finally {
        detach();
      }
    } finally {
      restore();
      AppState.currentState = phase;
      data.close();
    }
  },
);
