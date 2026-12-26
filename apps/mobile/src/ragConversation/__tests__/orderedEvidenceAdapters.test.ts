import { freshCompactOrdinaryConversationTask } from '../compactOrdinaryConversation';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { isObject } from '../taskHistory';
import { operationJournalFixture } from '../../../../../packages/agent-runtime/__tests__/workflow-operation-journal-fixture';
import { orderedAdapter, routes } from '../testSupport/orderedEvidenceAdapters';
import { discarded } from '../testSupport/streamedEvidenceFixture';
import { restoreConversationTask } from '../conversationTaskVersions';
import { freshConversationTask } from '../freshConversationTask';
import { freshGuidedLookup } from '../guidedLookupTask';
import { conversationWorkflowContext } from '../conversationWorkflowContext';

function properties(schema: unknown) {
  if (!isObject(schema) || !isObject(schema.properties))
    throw new Error('Expected a result object schema');
  return schema.properties;
}

function resultSchema(request: LanguageModelRequest) {
  if (request.responseFormat) return request.responseFormat.schema;
  // Text-only contracts carry exactly the same result shape as a JSON message.
  for (const message of request.messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    if (message.content.includes('"responseSchema"'))
      return JSON.parse(message.content).responseSchema;
  }
  throw new Error('Missing result contract');
}

describe.each(routes)('%s Conversation evidence stream', route => {
  test.each([undefined, 'conversation'] as const)(
    'cancels at the closed kind, then looks up only the scoped question (entry %s)',
    async entryIntent => {
      // One stream stops at the quote alone. The other includes the start
      // of the prose in that same delta, which must never escape.
      const f = orderedAdapter(route, entryIntent ? 'grounded' : 'kind-only');
      const fresh = { ...f.fresh, entryIntent };
      const task = freshGuidedLookup(fresh);
      const previous = freshConversationTask;
      const input = {
        request: f.question,
        context: {
          intent: 'conversation',
          history: [{ role: 'user', content: '기존 대화'.repeat(300) }],
        },
        evidence: f.run.initialEvidence,
      };
      expect(task.createMessages(input)).toEqual(
        previous.createMessages(input),
      );
      expect(task.createResultSchema!(input)).toEqual(
        (entryIntent && route === 'Apple Intelligence'
          ? freshCompactOrdinaryConversationTask
          : previous
        ).createResultSchema!(input),
      );
      const { journal, records } = operationJournalFixture();
      const onTaskStreamEvent = jest.fn();
      const result = await runMultiAgentWorkflow(
        {
          ...f.run,
          task,
          context: conversationWorkflowContext(fresh),
          operationJournal: journal,
          journalVerifiedModelDecisions: true,
        },
        { onTaskStreamEvent },
      );
      expect(f.events).toEqual(['kind', 'cancel', 'required']);
      expect(f.streamIds[0]).toBeTruthy();
      expect(f.cancelled).toEqual([f.streamIds[0]]);
      expect(result).toMatchObject({
        status: 'result',
        value: { answer: '합성 답변이에요.' },
        citations: [{ evidenceId: 'evidence' }],
        checkpoint: { modelCalls: 3, toolCalls: 1 },
      });
      expect(f.search).toHaveBeenCalledTimes(1);
      expect(f.requests).toHaveLength(3);
      expect(f.bodies).toHaveLength(3);
      const [first, lookup] = f.requests;
      expect(restoreConversationTask(task)).toBe(task);
      expect(JSON.stringify(f.bodies[0])).toContain('answerKind before answer');
      const resultFields = properties(resultSchema(first!));
      expect(Object.keys(resultFields).slice(0, 2)).toEqual(['type', 'value']);
      expect(Object.keys(properties(resultFields.value)).slice(0, 2)).toEqual([
        'answerKind',
        'answer',
      ]);
      expect(lookup?.tools).toEqual(first?.tools);
      expect(lookup?.tools?.map(tool => tool.name)).toEqual([f.lookup.name]);
      expect(lookup?.toolChoice).toBe('required');
      expect(lookup).not.toHaveProperty('responseFormat');
      expect(lookup?.messages).toEqual([
        {
          role: 'system',
          content: expect.stringContaining('offered read-only tool'),
        },
        { role: 'user', content: f.question },
      ]);
      const body = JSON.stringify(f.bodies[1]);
      expect(body).toContain(f.question);
      expect(body).toContain(f.lookup.name);
      expect(body).not.toMatch(
        /responseSchema|responseJsonSchema|output_config|answerKind|a2uiFrames|Research planning|type=result/u,
      );
      const decision = records.get('model-1:call-1')!.state;
      expect(decision).toMatchObject({
        status: 'completed',
        result: expect.stringContaining('require_evidence'),
      });
      expect(JSON.stringify(decision)).not.toContain('grounded');
      expect(
        JSON.stringify([
          result,
          [...records.values()],
          f.bodies,
          onTaskStreamEvent.mock.calls,
        ]),
      ).not.toContain(discarded);
      expect(JSON.stringify(onTaskStreamEvent.mock.calls)).not.toMatch(
        /answerKind|late-answer/u,
      );
    },
  );

  test.each(['conversation', 'direct', 'reversed', 'unreadable'] as const)(
    'keeps terminal validation and request counts for %s',
    async mode => {
      const f = orderedAdapter(route, mode);
      const result = await runMultiAgentWorkflow(f.run, {
        onTaskStreamEvent: jest.fn(),
      });
      const calls = mode === 'conversation' ? 1 : mode === 'direct' ? 2 : 3;
      const reads = mode === 'conversation' ? 0 : 1;
      expect(f.cancelled).toHaveLength(0);
      expect(result).toMatchObject({
        status: 'result',
        checkpoint: { modelCalls: calls, toolCalls: reads },
      });
      expect(f.requests).toHaveLength(calls);
      expect(f.bodies).toHaveLength(calls);
      expect(f.search).toHaveBeenCalledTimes(reads);
      const required = f.requests.filter(request => request.toolChoice);
      if (calls < 3) expect(required).toHaveLength(0);
      else {
        expect(f.events).toEqual(['kind', 'answer', 'required']);
        expect(required).toEqual([
          { ...f.requests[0], toolChoice: 'required' },
        ]);
        // On Apple routes the full-request fallback resends the accepted first
        // request with a required tool: same prompt, instructions and window,
        // and a smaller answer schema. It never exceeds the admitted context.
        if (
          route === 'Apple Intelligence' ||
          route === 'Private Cloud Compute'
        ) {
          const [first, retry] = f.bodies as Record<string, unknown>[];
          for (const field of [
            'prompt',
            'instructions',
            'analysisContextWindow',
          ])
            expect(retry![field]).toEqual(first![field]);
          expect(JSON.stringify(retry).length).toBeLessThan(
            JSON.stringify(first).length,
          );
        }
      }
    },
  );
});
