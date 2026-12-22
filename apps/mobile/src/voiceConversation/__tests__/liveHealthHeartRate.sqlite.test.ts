import { runOwnedLiveGraphTool, type EvidenceBatch } from '@orot/agent-runtime';
import { ragConversationTask } from '../../ragConversation/task';
import { fixture as ordinary } from '../../ragConversation/testSupport/conversationEnvelopeFixtures';
import { fixture as protectedFixture } from '../testSupport/liveResponsesProtectedFixture';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { bindOwnedLiveConversationInvocation } from '../ownedLiveConversationInvocation';
import { canonicalLiveHealthPayload } from '../canonicalLiveHealthPayload';
import { liveCommonCatalog } from '../liveConversationReadCatalog';

const owner = {
  callId: 'call',
  sessionId: 'session',
  delegationId: 'delegation',
  responseId: 'response',
};

// The fixture stores three synthetic ordinary heart-rate samples, one to
// three days before now. A voice call names the category like text does.
const day = 86_400_000;
const args = JSON.stringify({
  window: {
    fromInclusive: new Date(Date.now() - 4 * day).toISOString(),
    toExclusive: new Date(Date.now()).toISOString(),
    timeZone: 'UTC',
    heartRate: 'ordinary_average',
  },
});

test.each(['registered', 'not-permitted'] as const)(
  'a voice call reads a heart-rate category through local-health-context (%s)',
  async phase => {
    const local = await protectedFixture();
    try {
      const data = await local.openData();
      const registry = new LocalEvidenceReferenceRegistry();
      const chat = ordinary();
      const current = () => true;
      const didRead = jest.fn();
      // The stock Live descriptor admits the same arguments.
      expect(
        liveCommonCatalog('common-tools-v3').acceptsArguments(
          'local-health-context',
          args,
        ),
      ).toBe(true);
      const invocation = bindOwnedLiveConversationInvocation({
        data,
        registry,
        current,
        // Without the Live read grant the tool stays listed and reads nothing.
        permits: tool =>
          phase === 'registered' && tool.id === 'local-health-context',
        beforeRead: async () => true,
        didRead,
      });
      if (phase === 'not-permitted') {
        const health = invocation?.tools.find(
          tool => tool.id === 'local-health-context',
        );
        const { signal } = new AbortController();
        await expect(
          health?.search({ signal } as Parameters<typeof health.search>[0]),
        ).resolves.toEqual({ status: 'consent_required' });
        expect(local.read).not.toHaveBeenCalled();
        return;
      }
      if (!invocation) throw new Error('Missing owned Live invocation');
      let read: EvidenceBatch | undefined;
      const call = {
        ...owner,
        challengeId: 'challenge',
        toolCallId: 'tool',
        name: 'local-health-context',
        args,
      };
      const result = await runOwnedLiveGraphTool({
        workflow: {
          ...chat.options.workflow,
          request: '',
          task: ragConversationTask,
          initialEvidence: { items: [], coverage: [], conflicts: [] },
          execution: {
            ...chat.options.workflow.execution,
            allowedScope: {
              sourceKinds: [
                'personal_record',
                'reviewed_memory',
                'generated_artifact',
              ],
            },
          },
          provider: {
            ...chat.options.workflow.provider,
            capabilities: {
              ...chat.options.workflow.provider.capabilities,
              toolCalling: true,
            },
          },
          tools: invocation.tools.map(tool => ({
            ...tool,
            async search(...input: Parameters<typeof tool.search>) {
              const batch = await tool.search(...input);
              if (!('status' in batch)) read = batch;
              return batch;
            },
          })),
          revalidateEvidence: invocation.revalidateEvidence,
        },
        owner,
        current,
        utterance: { kind: 'context-free', current },
        signal: new AbortController().signal,
        nativeChallengeCurrent: selected =>
          selected.challengeId === call.challengeId,
        select: async () => ({ owner, calls: [call] }),
      });
      expect(result).toMatchObject({
        status: 'evidence_references',
        result: { contentLocation: 'current_task_messages' },
      });
      expect(didRead).toHaveBeenCalledTimes(1);
      expect(
        local.read.mock.calls.some(
          ([window]) => window.typedHeartRateCategory === 'ordinary_average',
        ),
      ).toBe(true);
      expect(read?.items).toHaveLength(1);
      expect(read?.items[0]?.content).toContain('"meanBpm":72');
      // The model sees an alias; the registry keeps the health-context scope.
      expect(registry.resolve(read!.items[0]!)?.locator).toMatchObject({
        kind: 'health_context_period',
        window: { typedHeartRateCategory: 'ordinary_average' },
      });
      // The canonical Live result carries the typed evidence content.
      const projected = canonicalLiveHealthPayload(read!);
      expect(projected?.serialized).toContain('typed_heart_rate');
      expect(projected?.serialized).toContain('ordinary_average');
      expect(chat.generate).not.toHaveBeenCalled();
    } finally {
      local.close();
    }
  },
);
