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

jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: () => ({
    authorize: () => Promise.resolve('renewal_required'),
  }),
}));

type Input = Parameters<typeof createLiveCommonHealthPort>[0];
const catalog = ['local-health-context', 'local-personal-records'];

/** A two-tool registration built from the canonical text declarations. */
function twoToolRegistration() {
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
  return { ...canonicalLiveCommonRegistration(witness), tools: declarations };
}

// With one registered tool the called tool and the whole catalog coincide.
// Two tools show that the Live graph sees every registered tool (#1131).
test('a Live turn offers the whole registered catalog, not only the called tool', async () => {
  const data = await fixture();
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const registration = twoToolRegistration();
  const owner = {
    callId: 'owned-call',
    sessionId: 'native-session',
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
        commonToolsPolicy: 'common-tools-v4',
        current: () => true,
      } as Input['settings'],
      current: () => true,
      toolOwnerCurrent: () => true,
      protectedDataAvailable: jest.fn(async () => true),
      openData: jest.fn(data.openData),
    });
    const detach = port.subscribe(owner.callId, accepted);
    try {
      await waitFor(() => expect(accepted).toHaveBeenCalledTimes(1));
      expect(
        accepted.mock.calls[0]?.[0].workflow.tools.map(tool => tool.id),
      ).toEqual(catalog);
    } finally {
      detach();
    }
  } finally {
    AppState.currentState = phase;
    data.close();
  }
});
