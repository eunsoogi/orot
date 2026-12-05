import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { localData } from '../../aiFeatures/integration/featureServiceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { overviewSummaryView } from '../../conversationTools/overviewSummaryReceipt';
import { bindOverviewSummarySender } from '../../ragConversation/bindOverviewSummarySender';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

test('the shared tool exposes only the exact displayed Summary and retires all uses after its source is lost while the saved row stays', async () => {
  const f = await overviewHealthSummaryFixture();
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  const phase = AppState.currentState;
  const original = NativeModules.ConversationExecutionModule;
  const currentNative = { generation: '11111111-1111-4111-8111-111111111111' };
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: async () => currentNative.generation,
  };
  const scene = installOverviewNativeSceneFixture();
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    end: jest.fn(),
    isActive: async () => true,
    subscribe: () => () => {},
  });
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(db => db === f.database);
  await store.synchronizeModel();
  const view = await render(
    <Mounted
      active
      store={store}
      services={f.services}
      openStorage={f.openStorage}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  try {
    await waitFor(() =>
      expect(
        screen.getByTestId('overview-artifact-health-summary-create'),
      ).toBeEnabled(),
    );
    const signal = new AbortController().signal;
    const observed: Array<RagConversationObserver | undefined> = [];
    // Same sender binding used by the actual human composer; no model/network.
    const bind = bindOverviewSummarySender(
      store,
      store.getSnapshot().activeId,
      async (_q, _h, _signal, observer) => {
        observed.push(observer);
        return {
          status: 'answer',
          answer: 'Synthetic receipt capture',
          citations: [],
        };
      },
    );
    await bind('Synthetic current question', [], signal, {
      inputOrigin: 'composer',
    });
    expect(observed.at(-1)?.overviewSummaryReceipt).toBeUndefined();
    await fireEvent.press(
      screen.getByTestId('overview-artifact-health-summary-create'),
    );
    await screen.findByTestId('health-summary-card');
    await bind('Synthetic current question', [], signal, {
      inputOrigin: 'shortcut',
    });
    expect(observed.at(-1)?.overviewSummaryReceipt).toBeUndefined();
    await bind('Synthetic current question', [], signal, {
      inputOrigin: 'composer',
    });
    const owner = observed.at(-1);
    const exact = owner?.overviewSummaryReceipt;
    if (!exact)
      throw new Error('The visible card did not provide its exact owner.');
    const registry = new LocalEvidenceReferenceRegistry();
    const ranked = jest.fn();
    const data: AiFeatureLocalData = {
      ...localData([]).data,
      readHealthContext: f.read,
      conversationArtifactDiscovery: async () => ({
        ...createConversationArtifactDiscovery({
          data,
          registry,
          database: f.database,
          storage: f.artifactStorage,
        }),
        search: ranked,
      }),
      summaryArtifactDiscovery: async () =>
        createSummaryArtifactDiscovery({
          data,
          registry,
          database: f.database,
          storage: f.storage,
        }),
    };
    const make = (observer: RagConversationObserver | undefined) =>
      createConversationToolBundle({
        data,
        registry,
        observer,
        publicSearchSucceeded: false,
        preparationOwner: { signal, operationRunId: 'summary-view' },
        researchInputs: createResearchInputTracker(registry),
      }).tools.find(tool => tool.id === 'local-conversation-artifacts')!;
    const input = {
      view: overviewSummaryView,
      query: 'synthetic exact summary',
    };
    expect(make(undefined).parseInput(input)).toBeUndefined();
    const tool = make(owner);
    expect(tool.parseInput(input)).toEqual(input);
    expect(tool.parseInput({ ...input, cursor: 'other' })).toBeUndefined();
    const request = {
      input,
      signal,
      operationRunId: 'summary-view',
      operationKey: 'read',
      allowedScope: { sourceKinds: ['generated_artifact' as const] },
      resultLimit: 1,
      maxPayloadBytes: 4096,
    };
    const denied = await tool.search({
      ...request,
      allowedScope: { sourceKinds: ['personal_record'] },
    });
    expect(denied).toMatchObject({
      items: [],
      coverage: [{ gaps: ['overview_health_summary_unavailable'] }],
    });
    expect(openLocalAgentMemoryDatabase).not.toHaveBeenCalled();
    const result = await tool.search(request);
    if ('status' in result)
      throw new Error('Expected the exact Summary evidence batch.');
    const section = f.saved.analysis.hypotheses[0]!;
    expect(screen.getByText(section.summary)).toBeVisible();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.content).toContain(section.summary);
    expect(result.items[0]?.content).toContain(
      'generated_health_summary_not_medical_fact',
    );
    expect(result.items[0]?.content).not.toContain(exact.artifactId);
    expect(ranked).not.toHaveBeenCalled();
    await act(async () => {
      await createRecordRepository(f.database).delete(
        'health_observation',
        f.inside.id,
      );
      notifyLocalSourceDeleted();
    });
    // #3142: an in-period deletion keeps the saved Summary row.
    expect(await f.storage.list()).toHaveLength(1);
    // The tool still retires its uses of the changed period evidence.
    expect(await registry.revalidateEvidence(result.items, signal)).toBe(false);
    expect(await tool.search(request)).toMatchObject({ items: [] });
    expect(ranked).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    AppState.currentState = phase;
    scene.restore();
    if (original === undefined)
      delete NativeModules.ConversationExecutionModule;
    else NativeModules.ConversationExecutionModule = original;
    f.close();
  }
});
