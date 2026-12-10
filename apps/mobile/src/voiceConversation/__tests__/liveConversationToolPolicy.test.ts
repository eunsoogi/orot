import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
} from '@orot/agent-runtime';
import { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { conversationToolLabelKeys } from '../../ragConversation/conversationToolLabels';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { fixture } from '../../aiFeatures/integration/testSupport/ownedLiveRuntimeToolParityFixture';
import { canonicalLiveCommonRegistration } from '../ownedLiveConversationDeclarations';
import { conversationActionCatalog } from '../testSupport/conversationActionCatalogFixture';
import {
  liveConversationToolPolicy,
  registeredLiveConversationTools,
} from '../liveConversationToolPolicy';

const policyIds = (kind: 'read' | 'action') =>
  Object.entries(liveConversationToolPolicy)
    .filter(([, policy]) => policy.kind === kind)
    .map(([id]) => id)
    .sort();

/** The widest text catalog the fixtures can build: every discovery, the
 * recording selector and both external reads. Typed heart rate needs an Apple
 * local model owner. */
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
  return [...local, ...external];
}

test('names every text Conversation read tool with a Live state', () => {
  const textIds = widestTextTools().map(tool => tool.id);
  expect(new Set(textIds).size).toBe(textIds.length);
  expect([...textIds, 'local-typed-heart-rate'].sort()).toEqual(
    policyIds('read'),
  );
});

test('every labelled Conversation tool has a policy entry', () => {
  // Visit-question tools belong to the visit preparation surface.
  const labelled = Object.keys(conversationToolLabelKeys).filter(
    label => !label.startsWith('visit-question-'),
  );
  for (const id of labelled)
    expect(liveConversationToolPolicy).toHaveProperty([id]);
  expect(policyIds('action')).toContain('save-past-health-history');
  expect(policyIds('action')).toContain('remember-conversation-answer');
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
