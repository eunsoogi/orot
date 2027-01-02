import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
} from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { changeDeclaration } from '../../conversationTools/changeDeclaration';
import { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { conversationToolLabelKeys } from '../../ragConversation/conversationToolLabels';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { canonicalLiveCommonRegistration } from '../ownedLiveConversationDeclarations';
import {
  conversationActionCatalog,
  conversationActionDefinitions,
} from '../testSupport/conversationActionCatalogFixture';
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
 * saved recording read and both external reads. */
function widestTextTools() {
  const noIO = jest.fn(async (): Promise<never> => {
    throw new Error('Listing the tools must not read or use a provider');
  });
  const data = {
    ...localData([]).data,
    readHealthContext: noIO,
    summaryArtifactDiscovery: noIO,
    findSavedRecordings: noIO,
    conversationArtifactDiscovery: noIO,
    researchArtifactDiscovery: noIO,
  } as unknown as ReturnType<typeof localData>['data'];
  const registry = new LocalEvidenceReferenceRegistry();
  const researchInputs = createResearchInputTracker(
    registry,
    data,
    'synthetic',
  );
  const local = createConversationToolBundle({
    data,
    selected: publicEvidenceFixture().selected,
    registry,
    observer: { inputOrigin: 'composer', memoryCommand: true },
    researchInputs,
    publicSearchSucceeded: false,
  }).tools;
  // External tools appear only on an ordinary (not protected-local) input.
  const { selected, consent } = publicEvidenceFixture();
  const external = conversationExternalEvidence({
    selected,
    consent,
    observer: { inputOrigin: 'composer' },
    queryConsent: { authorize: noIO },
    externalEvidence: { search: noIO },
    loadLocalData: noIO,
    researchInputs,
  }).tools;
  return [...local, ...external];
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
    .filter(tool =>
      (tool.requires as readonly string[]).includes('search-consent'),
    )
    .map(tool => tool.id);
  const consented = offerConversationTools(voiceCallToolRequest(searchIds));
  for (const tool of declared)
    expect(liveConversationToolPolicy[tool.id]).toEqual({
      kind: tool.kind,
      live: call.offers(tool.id)
        ? 'registered'
        : consented.offers(tool.id)
          ? 'registered-with-search-consent'
          : 'never registered',
    });
  expect(registeredLiveConversationTools).toEqual(call.offered);
  expect(searchGatedLiveConversationTools).toEqual(
    consented.offered.filter(id => !call.offers(id)),
  );
});

test('every labelled Conversation tool has a policy entry', () => {
  // Visit-question tools belong to the visit preparation surface. The history
  // save is only a label for conversations stored by an earlier version.
  const labelled = Object.keys(conversationToolLabelKeys).filter(
    label =>
      !label.startsWith('visit-question-') &&
      label !== 'save-past-health-history',
  );
  for (const id of labelled)
    expect(liveConversationToolPolicy).toHaveProperty([id]);
  expect(policyIds('action')).toContain(conversationToolIds.changes);
  expect(policyIds('action')).toContain(conversationToolIds.answer);
});

test('names every text Conversation action with a Live state', () => {
  // Both ways: a builder action missing from the policy, or a policy action
  // no builder offers, fails.
  // The tool of a speaking model has no text action: the answer carries it.
  const actionIds = [...conversationActionCatalog(), changeDeclaration.name];
  expect(new Set(actionIds).size).toBe(actionIds.length);
  expect(actionIds.sort()).toEqual(policyIds('action'));
});

test.each(['common-tools-v3', 'common-tools-v4'])(
  '%s registers exactly the policy tools with the text declarations',
  policy => {
    const registration = canonicalLiveCommonRegistration({ policy } as never);
    expect(registration.tools.map(tool => tool.name)).toEqual([
      ...registeredLiveConversationTools,
    ]);
    const text = widestTextTools();
    // Each registered save is byte for byte the action a typed request gets.
    const definitions = [
      ...text.map(conversationNativeToolDefinition),
      ...conversationActionDefinitions(),
      changeDeclaration,
    ];
    const expected = createLiveToolManifest(
      registeredLiveConversationTools.map(id =>
        definitions.find(tool => tool.name === id)!,
      ),
    )?.declarations;
    expect(registration.tools).toEqual(expected);
  },
);

test.each([
  { granted: [] as string[] },
  { granted: ['public-web-search'] },
  { granted: ['europe-pmc-publication-search'] },
  { granted: [...searchGatedLiveConversationTools] },
])(
  'common-tools-v6 registers granted searches and every save: $granted',
  ({ granted }) => {
    const registration = canonicalLiveCommonRegistration(
      { policy: 'common-tools-v6' } as never,
      granted,
    );
    const names = registration.tools.map(tool => tool.name);
    expect(names).toEqual([...registeredLiveConversationTools, ...granted]);
    expect(
      names.filter(name =>
        declared.some(tool => tool.id === name && tool.kind === 'action'),
      ),
    ).toEqual(
      declared.filter(tool => tool.kind === 'action').map(tool => tool.id),
    );
  },
);
