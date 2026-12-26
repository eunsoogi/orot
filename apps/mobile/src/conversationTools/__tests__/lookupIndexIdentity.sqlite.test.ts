import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import type {
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { EvidenceChunk } from '@orot/rag';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { toolsFor } from '../../aiFeatures/integration/featureServiceExecution';
import {
  openAiFeatureLocalData,
  type AiFeatureLocalData,
} from '../../aiFeatures/integration/localData';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { lookupModels } from '../../memory/testSupport/modelLookups';
import {
  recordingTitle,
  recordMarkers,
} from '../../voiceConversation/testSupport/everyLookupKind';
import { lookupCallStore } from '../../voiceConversation/testSupport/lookupCallStore';
import { createConversationToolBundle } from '../conversationToolBundle';
import { conversationToolIds } from '../conversationToolDeclarations';

let store: Awaited<ReturnType<typeof lookupCallStore>>;
beforeAll(async () => {
  store = await lookupCallStore();
}, 60_000);
afterAll(() => store?.close());

const selected = lookupModels['in the cloud'];
const allowedScope: EvidenceSearchRequest['allowedScope'] = {
  sourceKinds: ['personal_record', 'reviewed_memory'],
};
/** The tools of one turn, and the scope that turn may read. */
type Lookups = {
  readonly tools: readonly EvidenceSearchTool[];
  readonly execution: {
    readonly allowedScope: EvidenceSearchRequest['allowedScope'];
  };
};
/** Each way a feature gets lookups over the index. None of them wraps it. */
const features: [
  string,
  (
    data: AiFeatureLocalData,
    registry: LocalEvidenceReferenceRegistry,
  ) => Lookups,
][] = [
  [
    'Conversation and a voice call',
    (data, registry) =>
      createConversationToolBundle({
        data,
        registry,
        selected,
        researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
        publicSearchSucceeded: false,
      }).prepareExecution({ selected, operationRunId: 'lookup', consent }),
  ],
  [
    'another feature',
    (data, registry) => ({
      tools: toolsFor(undefined, data, registry),
      execution: { allowedScope },
    }),
  ],
];

/** The deletion guard of the index knows stored identities only. A turn's
 * alias makes it refuse the whole write, and the lookup then finds nothing. */
test.each(features)(
  'lookups never give the index an alias of the turn: %s',
  async (_name, lookups) => {
    const local = await openAiFeatureLocalData();
    const given: EvidenceChunk[] = [];
    const rag: AiFeatureLocalData['rag'] = {
      async index(chunks) {
        given.push(...chunks);
      },
      async search(_query, chunks) {
        given.push(...chunks);
        return [];
      },
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const { tools, execution } = lookups({ ...local, rag }, registry);
    const searched: string[] = [];
    for (const tool of tools) {
      const query = recordMarkers.transcript_segment[0]!;
      const input = tool.parseInput(
        tool.id === conversationToolIds.recordingTranscript
          ? { query, title: recordingTitle }
          : { query },
      );
      if (!input) continue;
      const before = given.length;
      await tool.search({
        operationRunId: 'lookup',
        operationKey: tool.id,
        input,
        allowedScope: execution.allowedScope,
        signal: new AbortController().signal,
        resultLimit: 8,
        maxPayloadBytes: 1_000_000,
      });
      if (given.length > before) searched.push(tool.id);
    }
    expect(searched).toEqual(
      expect.arrayContaining([
        conversationToolIds.records,
        conversationToolIds.memory,
      ]),
    );
    const { rows } = await store.database.execute(
      `SELECT id FROM health_observations UNION ALL SELECT id FROM appointments
       UNION ALL SELECT id FROM symptom_entries`,
    );
    const givenIds = given.map(({ metadata }) => metadata.evidenceId);
    for (const { id } of rows) expect(givenIds).toContain(id);
    expect(givenIds.filter(id => /^e\d+$/u.test(id))).toEqual([]);
  },
);
