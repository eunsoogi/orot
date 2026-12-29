import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { toolCallingModel } from '../testSupport/toolCallingModel';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { canonicalLiveCommonRegistration } from '../../voiceConversation/ownedLiveConversationDeclarations';
import {
  liveConversationToolPolicy,
  searchGatedLiveConversationTools,
} from '../../voiceConversation/liveConversationToolPolicy';
import { createConversationToolBundle } from '../conversationToolBundle';
import { conversationToolDeclarations } from '../conversationToolDeclarations';

/** Heart rate is read through local-health-context. The separate typed tool
 * must not come back as a declaration, a builder or a Live registration. */
const removed = 'local-typed-heart-rate';

test('declares and registers no separate heart-rate tool', () => {
  expect(
    Object.values(conversationToolDeclarations).map(tool => tool.id),
  ).not.toContain(removed);
  expect(liveConversationToolPolicy).not.toHaveProperty([removed]);
  for (const policy of [
    'common-tools-v3',
    'common-tools-v4',
    'common-tools-v5',
    'common-tools-v6',
  ] as const)
    expect(
      canonicalLiveCommonRegistration({ policy } as never, [
        ...searchGatedLiveConversationTools,
      ]).tools.map(tool => tool.name),
    ).not.toContain(removed);
});

test.each([
  { name: 'typed composer turn', composer: true },
  { name: 'shortcut', composer: false },
])('offers heart rate only inside local-health-context ($name)', input => {
  const registry = new LocalEvidenceReferenceRegistry();
  const { data } = localData([]);
  const tools = createConversationToolBundle({
    selected: toolCallingModel,
    data: {
      ...data,
      readHealthContext: jest.fn(),
      // Every Overview heart-rate source, so each view can be offered.
      readOverviewHeartRateSource: jest.fn(),
      readOverviewStepChangeSource: jest.fn(),
      readOverviewWorkoutHeartRateSource: jest.fn(),
    },
    registry,
    observer: { inputOrigin: input.composer ? 'composer' : 'shortcut' },
    preparationOwner: {
      operationRunId: 'synthetic',
      signal: new AbortController().signal,
    },
    researchInputs: createResearchInputTracker(registry),
    publicSearchSucceeded: false,
  }).tools;
  expect(tools.map(tool => tool.id)).not.toContain(removed);
  const health = tools.find(tool => tool.id === 'local-health-context')!;
  const schema = JSON.stringify(health.inputSchema);
  expect(schema).toContain('"heartRate"');
  // The Overview views exist only for a typed turn that owns them.
  expect(schema.includes('overview_heart_rate_comparison')).toBe(
    input.composer,
  );
  expect(health.description).not.toContain('confirms');
});
