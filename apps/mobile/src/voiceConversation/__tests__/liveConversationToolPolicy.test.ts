import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
} from '@orot/agent-runtime';
import { conversationMutationExecution } from '../../aiFeatures/integration/conversationMutationExecution';
import { executionOptions } from '../../aiFeatures/integration/featureServiceExecution';
import { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { conversationToolLabelKeys } from '../../ragConversation/conversationToolLabels';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { fixture } from '../../aiFeatures/integration/testSupport/ownedLiveRuntimeToolParityFixture';
import {
  liveResponsesProviderId,
  liveResponsesRecipient,
} from '../../voiceSettings/liveResponsesSettingsIdentity';
import { canonicalLiveCommonRegistration } from '../ownedLiveConversationDeclarations';
import { conversationActionCatalog } from '../testSupport/conversationActionCatalogFixture';
import { createConversationHeartRateTool } from '../../aiFeatures/integration/conversationHeartRateTool';
import {
  conversationToolDeclarations,
  conversationToolIds,
} from '../../conversationTools/conversationToolDeclarations';
import {
  liveConversationToolPolicy,
  registeredLiveConversationTools,
  searchGatedLiveConversationTools,
  voiceCallToolRequest,
} from '../liveConversationToolPolicy';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';

const declared = Object.values(conversationToolDeclarations);
const policyIds = (kind: 'read' | 'action') =>
  declared
    .filter(tool => tool.kind === kind)
    .map(tool => tool.id)
    .sort();

/** The widest text catalog the fixtures can build: every discovery, the
 * recording selector, both external reads and the typed heart-rate read. */
function widestTextTools() {
  const base = fixture(true);
  const data = {
    ...base.data,
    conversationArtifactDiscovery: base.noIO,
    researchArtifactDiscovery: base.noIO,
  } as typeof base.data;
  const local = createConversationToolBundle({
    data,
    registry: base.registry,
    observer: base.observer,
    researchInputs: createResearchInputTracker(
      base.registry,
      data,
      'synthetic',
    ),
    publicSearchSucceeded: false,
  }).tools;
  // External tools appear only on an ordinary (not protected-local) input.
  const { selected, consent } = publicEvidenceFixture();
  const external = conversationExternalEvidence({
    selected,
    consent,
    observer: { inputOrigin: 'composer' },
    queryConsent: { authorize: base.noIO },
    externalEvidence: { search: base.noIO },
    loadLocalData: base.noIO,
    researchInputs: createResearchInputTracker(
      base.registry,
      data,
      'synthetic',
    ),
  }).tools;
  // The typed route only adds this tool behind an Apple local model owner and
  // a composer confirmation; synthetic owners build it without running it.
  const typedHeartRate = createConversationHeartRateTool({
    owner: {
      operationRunId: 'synthetic',
      signal: new AbortController().signal,
    },
    observer: {},
  } as never);
  return [...local, ...external, typedHeartRate];
}

test('names every text Conversation read tool with a Live state', () => {
  // Both ways: a builder read without a declaration, or a declared read no
  // builder offers, fails.
  const textIds = widestTextTools().map(tool => tool.id);
  expect(new Set(textIds).size).toBe(textIds.length);
  expect([...textIds].sort()).toEqual(policyIds('read'));
});

test('derives the Live policy from the declarations in declaration order', () => {
  expect(Object.keys(liveConversationToolPolicy)).toEqual(
    declared.map(tool => tool.id),
  );
  // A voice call registers before any request exists: each tool's state is
  // the shared builder's answer for that request, without and with consent.
  const call = offerConversationTools(voiceCallToolRequest());
  const searchIds = declared
    .filter(tool => tool.requires.includes('search-consent'))
    .map(tool => tool.id);
  const consented = offerConversationTools(voiceCallToolRequest(searchIds));
  for (const tool of declared)
    expect(liveConversationToolPolicy[tool.id]).toEqual({
      kind: tool.kind,
      live: call.offers(tool.id)
        ? 'registered'
        : consented.offers(tool.id)
          ? 'registered-with-search-consent'
          : consented.excluded.find(item => item.id === tool.id)?.precondition,
    });
  expect(registeredLiveConversationTools).toEqual(call.offered);
  expect(searchGatedLiveConversationTools).toEqual(
    consented.offered.filter(id => !call.offers(id)),
  );
});

test('every labelled Conversation tool has a policy entry', () => {
  // Visit-question tools belong to the visit preparation surface.
  const labelled = Object.keys(conversationToolLabelKeys).filter(
    label => !label.startsWith('visit-question-'),
  );
  for (const id of labelled)
    expect(liveConversationToolPolicy).toHaveProperty([id]);
  expect(policyIds('action')).toContain(conversationToolIds.statedMemory);
  expect(policyIds('action')).toContain(conversationToolIds.answer);
});

test('names every text Conversation action with a Live state', () => {
  // Both ways: a builder action missing from the policy, or a policy action
  // no builder offers, fails.
  const actionIds = conversationActionCatalog();
  expect(new Set(actionIds).size).toBe(actionIds.length);
  expect(actionIds.sort()).toEqual(policyIds('action'));
});

test('Live registers exactly the policy tools with the text declarations', () => {
  const registration = canonicalLiveCommonRegistration({
    policy: 'common-tools-v4',
  } as never);
  expect(registration.tools.map(tool => tool.name)).toEqual([
    ...registeredLiveConversationTools,
  ]);
  const text = widestTextTools();
  const expected = createLiveToolManifest(
    registeredLiveConversationTools.map(id =>
      conversationNativeToolDefinition(text.find(tool => tool.id === id)!),
    ),
  )?.declarations;
  expect(registration.tools).toEqual(expected);
});

test.each([
  { granted: [] as string[] },
  { granted: ['public-web-search'] },
  { granted: ['europe-pmc-publication-search'] },
  { granted: [...searchGatedLiveConversationTools] },
])(
  'common-tools-v5 registers only granted searches and excludes every write action: $granted',
  ({ granted }) => {
    const registration = canonicalLiveCommonRegistration(
      { policy: 'common-tools-v5' } as never,
      granted,
    );
    const names = registration.tools.map(tool => tool.name);
    expect(names).toEqual([...registeredLiveConversationTools, ...granted]);
    // Every declared exclusion stays off Live, including each write action.
    for (const tool of declared)
      if (
        tool.kind === 'action' ||
        !liveConversationToolPolicy[tool.id].live.startsWith('registered')
      )
        expect(names).not.toContain(tool.id);
  },
);

test('remote Live mutation builder offers only the save the utterance qualifies for', () => {
  const { selected, consent } = publicEvidenceFixture();
  const base = fixture(false);
  const liveSelected = {
    ...selected,
    recipient: liveResponsesRecipient,
    provider: {
      ...selected.provider,
      id: liveResponsesProviderId,
      capabilities: { ...selected.provider.capabilities, toolCalling: true },
    },
  };
  const baseExecution = executionOptions({
    registry: base.registry,
    selected: liveSelected,
    consent,
    tools: [],
    operationRunId: 'live-run',
    consentPurpose: 'record_conversation',
  });
  const session = { id: 'session', version: 0 };
  const mutation = conversationMutationExecution({
    baseExecution,
    photo: undefined,
    photoEvidence: undefined,
    selected: liveSelected,
    data: {
      ...base.data,
      saveConversationHistory: base.noIO,
      recoverConversationHistoryResult: base.noIO,
      openConversationArtifactStorage: base.noIO,
    } as typeof base.data,
    registry: base.registry,
    question: '몇 년 전 수술을 받았던 것 같아요.',
    history: {
      messages: [],
      reports: [],
      references: [],
      sources: [],
      priorTurns: [],
      omitted: false,
      excludedQuestions: [],
    },
    observer: {
      retentionSession: session,
      retentionRequestId: 'request',
      confirmHistorySave: base.noIO,
      expectedVoiceSelection: {
        providerId: liveResponsesProviderId,
        modelId: liveSelected.modelId,
      },
      reportBookmark: {
        lease: session,
        kind: 'daily-report',
        current: () => true,
      } as never,
      possibilityBookmark: { lease: session, current: () => true } as never,
    },
  });
  try {
    const actions =
      'actions' in mutation.execution ? mutation.execution.actions : [];
    // Composer- and provider-only writes stay off the remote Live builder.
    expect(actions.map(action => action.id)).toEqual([
      conversationToolIds.statedMemory,
    ]);
  } finally {
    mutation.disposeAnswerMemory();
  }
});
