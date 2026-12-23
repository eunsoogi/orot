import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { NO_SUPPORTED_OVERVIEW_VISIT_TOPIC } from '../completeOverviewVisitContract';
import {
  createVisitConversationTool,
  visitConversationToolId,
} from '../conversationEvidenceTool';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
  withProtectedVisit,
} from '../testSupport/overviewCanonicalVisitFixture';
import { now } from '../testSupport/persistenceFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

const question = {
  kind: 'confirmed_fact',
  questionText: '진료 때 수면 기록 중 어떤 부분을 보여 드리면 도움이 될까요?',
  rationale: '기록을 진료에 어떻게 활용할지 알아볼 수 있어요.',
  priority: 'routine',
  evidenceIds: ['evidence-1'],
};
const suggestions = { status: 'suggestions', questions: [question] };
const noTopic = {
  status: 'needs_clarification',
  message: NO_SUPPORTED_OVERVIEW_VISIT_TOPIC,
};

// Non-stock declared catalog read: passes offerConversationTools while keeping
// hasOnlyPassiveVisitDiscovery false so staged_read_selection still runs.
const custom: EvidenceSearchTool = {
  id: appDataReads.research,
  sourceKind: 'generated_artifact',
  execution: 'local_read_only',
  description: 'Synthetic explicitly selected research artifact.',
  inputSchema: { type: 'object', additionalProperties: false },
  parseInput: () => ({}),
  async search() {
    throw new Error('The test scout elects to use the known evidence.');
  },
};

function photoOnly() {
  return createVisitConversationTool({
    photos: [
      {
        source: {
          id: 'synthetic-photo',
          replyId: 'synthetic-turn',
          position: 0,
          label: '합성 첨부',
          submittedAt: now,
        },
        observation: { id: 'synthetic-photo', visualObservation: '둥근 무늬' },
      },
    ],
    timeZone: 'UTC',
    now: () => now,
    metadata: new Map(),
    notice: jest.fn(),
  });
}

test.each([
  'positive',
  'empty root',
  'no topic',
  'cited no topic',
  'photo',
  'custom',
] as const)(
  'canonical direct Visit preserves the source envelope and planning owner: %s',
  async mode =>
    withProtectedVisit(async fixture => {
      const sidecar =
        mode === 'photo' ? photoOnly() : mode === 'custom' ? custom : undefined;
      const catalog = passiveTools();
      expect(catalog.map(tool => tool.id)).toContain(appDataReads.generated);
      const transport = scriptedProvider(wire => {
        expect(wire.tools ?? []).toEqual([]);
        if (wire.responseFormat?.name === 'staged_read_selection') {
          expect(sidecar).toBeDefined();
          expect(JSON.stringify(wire.responseFormat.schema)).toContain(
            `"read:${sidecar?.id}"`,
          );
          return complete({ choice: 'ready_to_finalize' });
        }
        const terminal = mode === 'no topic' || mode === 'cited no topic';
        return complete({
          type: 'result',
          value: terminal ? noTopic : suggestions,
          citations:
            mode === 'empty root' || mode === 'no topic' ? [] : ['evidence-1'],
        });
      });
      const confirmConsent = jest.fn(async () => false);
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection: transport.selection,
        providerOptions: transport.options,
        generatedTools: sidecar ? [...catalog, sidecar] : catalog,
        request: canonicalVisitRequest,
        directOverview: true,
        confirmConsent,
      });
      expect(confirmConsent).not.toHaveBeenCalled();
      expect(transport.requests).toHaveLength(sidecar ? 2 : 1);
      if (mode === 'cited no topic') {
        expect(result.status).toBe('rejected_output');
      } else if (mode === 'no topic') {
        expect(result).toMatchObject({
          status: 'needs_clarification',
          message: NO_SUPPORTED_OVERVIEW_VISIT_TOPIC,
        });
      } else {
        expect(result.status).toBe('ready');
        if (result.status !== 'ready') throw Error(result.status);
        expect(result.questions).toHaveLength(1);
        expect(result.questions[0]?.citations[0]?.locator).toMatchObject({
          kind: 'health_context_period',
          topic: 'sleep',
        });
      }
      if (mode === 'photo') expect(sidecar?.id).toBe(visitConversationToolId);
    }),
);
