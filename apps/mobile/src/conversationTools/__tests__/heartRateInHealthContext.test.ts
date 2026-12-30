import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { toolCallingModel } from '../testSupport/toolCallingModel';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { createConversationToolBundle } from '../conversationToolBundle';

test.each([
  { name: 'typed composer turn', composer: true },
  { name: 'shortcut', composer: false },
])('offers heart rate inside local-health-context ($name)', input => {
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
  const health = tools.find(tool => tool.id === 'local-health-context')!;
  const schema = JSON.stringify(health.inputSchema);
  expect(schema).toContain('"heartRate"');
  // The Overview views exist only for a typed turn that owns them.
  expect(schema.includes('overview_heart_rate_comparison')).toBe(
    input.composer,
  );
});
