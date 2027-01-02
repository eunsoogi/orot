import '../../../../test-support/mocks/deviceKeychain';
import { sourcesOpen } from '../testSupport/sourcesOpen';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { createPassiveVisitGeneratedDiscovery } from '../../../agent/visitQuestions/overviewVisitPrefetch';
import { prepare as prepareRecordingReview } from '../../../conversationTools/testSupport/recordingReviewFixtures';
import {
  answersBefore,
  closedAnswers,
  closingReasonNames,
  places,
  shownAnswers,
  storedRows,
  turnText,
} from '../../../storage/testSupport/closedAnswers';
import { bindOwnedLiveConversationInvocation } from '../../../voiceConversation/ownedLiveConversationInvocation';
import { createConversationArtifactTool } from '../conversationArtifactTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createHealthPatternToolSource } from '../healthPatternSharedTools';
import type { AiFeatureLocalData } from '../localData';
import { closedAnswerData, turnsIn } from '../testSupport/closedAnswerRoutes';

const { signal } = new AbortController();
type Tools = (
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
) => Promise<readonly EvidenceSearchTool[]>;
/** The tools that each feature gives to its model, built by the feature. */
const features: Record<string, Tools> = {
  'a live call': async (data, registry) =>
    bindOwnedLiveConversationInvocation({
      data,
      registry,
      current: () => true,
      permits: () => true,
      beforeRead: async () => true,
    })!.tools,
  'Visit Questions': async (data, registry) =>
    createPassiveVisitGeneratedDiscovery(data, registry),
  'Health Pattern Finder': async (data, registry) =>
    (
      await createHealthPatternToolSource(async () => data)({
        selected: {
          provider: { id: 'synthetic', capabilities: { toolCalling: true } },
          remoteProcessing: true,
        },
        registry,
      })
    ).tools,
};
const request = {
  operationRunId: 'synthetic-run',
  operationKey: 'lookup',
  input: { query: 'ANSWER' },
  allowedScope: { sourceKinds: ['generated_artifact' as const] },
  resultLimit: 8,
  maxPayloadBytes: 65_536,
  signal,
};

describe.each(Object.keys(features))('%s', feature => {
  const lookUp = async (f: Awaited<ReturnType<typeof answersBefore>>) => {
    const tools = await features[feature]!(
      closedAnswerData(f),
      new LocalEvidenceReferenceRegistry(),
    );
    const tool = tools.find(({ id }) => id === 'local-conversation-artifacts')!;
    const found = await tool.search(request);
    if ('status' in found) throw new Error('The lookup was not permitted.');
    return turnsIn(JSON.stringify(found), places);
  };

  test.each(closingReasonNames)('%s', async reason => {
    const f = await answersBefore(reason);
    try {
      expect(await lookUp(f)).toEqual(places);
      await f.closeNow();
      const shown = await shownAnswers(f);
      const stored = await storedRows(f.db);
      expect(await lookUp(f)).toEqual(['far']);
      expect(await shownAnswers(f)).toEqual(shown);
      expect(await storedRows(f.db)).toBe(stored);
    } finally {
      f.close();
    }
  });
});

test('an answer that closes after the lookup is not sent, and still opens on the screen', async () => {
  const f = await answersBefore('cited record edited');
  try {
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = createConversationArtifactTool(closedAnswerData(f), registry);
    const found = await tool.search(request);
    if ('status' in found) throw new Error('Unexpected consent request.');
    const own = found.items.find(({ content }) =>
      JSON.stringify(content).includes('ANSWER-OWN-TEXT'),
    )!;
    expect(await sourcesOpen(registry, [own], signal)).toBe(true);
    await f.closeNow();
    expect(await sourcesOpen(registry, [own], signal)).toBe(false);
    const discovery =
      await closedAnswerData(f).conversationArtifactDiscovery!(registry);
    expect(await discovery.readForModel('own', signal)).toBeNull();
    expect(await discovery.read('own', signal)).toMatchObject({
      content: turnText('own'),
    });
  } finally {
    f.close();
  }
});

test('the continuation of a list on the screen is not a read for a model', async () => {
  const f = await closedAnswers('research missing');
  try {
    const tool = createConversationArtifactTool(
      closedAnswerData(f),
      new LocalEvidenceReferenceRegistry(),
      { referenceOnly: true },
    );
    const found = await tool.search(request);
    expect('items' in found && found.items).toHaveLength(3);
  } finally {
    f.close();
  }
});

/** Recording review reads only its own recording: the shared lookup is not
 * offered, or declines, whether the answers are open or closed. */
test.each(['recording-candidates', 'recording-recap'] as const)(
  '%s reads no saved answer',
  async feature => {
    const f = await answersBefore('cited record edited');
    try {
      const read = async () => {
        const { tools } = prepareRecordingReview(closedAnswerData(f), feature);
        const found = [];
        for (const tool of tools)
          if (tool.sourceKind === 'generated_artifact')
            found.push(await tool.search(request));
        return turnsIn(JSON.stringify(found), places);
      };
      expect(await read()).toEqual([]);
      await f.closeNow();
      expect(await read()).toEqual([]);
    } finally {
      f.close();
    }
  },
);
