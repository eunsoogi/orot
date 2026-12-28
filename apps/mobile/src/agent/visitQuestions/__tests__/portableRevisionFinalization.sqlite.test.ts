import type { LanguageModelRequest } from '@orot/model-runtime';
import { runVisitQuestionWorkflow } from '../workflow';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { selectedOption } from '../testSupport/workflowFixtures';
import {
  complete,
  expectFittingCorrection,
  lookup,
  malformedCorrection,
} from '../testSupport/portableRevisionReplies';
import { visitQuestionToolOffer } from '../visitToolOffer';
import { workflowOptions } from '../../../diseaseHypotheses/testSupport/taskTestSupport';

const listed = visitQuestionToolOffer(true).offered.length;

const contextWindow = 10_850;

test.each([
  'ready',
  'bad-decision',
  'cancel',
  'stale',
  'next-lookup',
  'next-lookup-fits',
  'known-small-context',
  'correction',
  'repeated-malformed',
  'correction-fits-with-prior-answer',
  'correction-over-budget',
  'correction-stale',
  'unoffered-final-tool',
] as const)('Visit exercises exact portable phases: %s', async mode => {
  const f = await visitHealthFixture();
  const controller = new AbortController();
  let retired = false,
    postAnswerChecks = 0;
  const events: { status: string }[] = [];
  try {
    const requests: LanguageModelRequest[] = [];
    const { provider } = workflowOptions();
    const selected = selectedOption(
      {
        ...provider,
        id: 'synthetic-guided-visit',
        capabilities: {
          ...provider.capabilities,
          ...(mode === 'known-small-context'
            ? { contextWindowTokens: 8_750 }
            : {}),
          toolCalling: true,
          nativeVisitToolGuidance: true,
          structuredOutput: true,
          requestControls: ['maxOutputTokens'],
      },
      generate: async (request, options) => {
        expect(options?.analysisContextWindow).toBeUndefined();
        expect(request.maxOutputTokens).toBe(1024);
        requests.push(request);
        if (requests.length === 1) {
          expect(request.toolChoice).toBe('required');
          expect(request.tools).toHaveLength(listed);
          expect(request.responseFormat).toBeUndefined();
          expect(
            request.messages.some(
              m =>
                m.role === 'user' &&
                typeof m.content === 'string' &&
                m.content.includes('appointmentContext'),
            ),
          ).toBe(true);
          return lookup('period', 'measurements');
        }
        if (request.responseFormat?.name === 'revision_finalization_decision') {
          expect(request.tools).toHaveLength(listed);
          expect(
            request.messages.some(
              message =>
                message.role === 'tool' && message.toolCallId === 'period',
            ),
          ).toBe(true);
          if (mode === 'cancel') controller.abort();
          if (mode === 'stale') retired = true;
          if (mode === 'bad-decision')
            return complete({
              decision: 'ready_to_finalize',
              extra: 'unknown',
            });
          if (
            (mode === 'next-lookup' || mode === 'next-lookup-fits') &&
            requests.length === 2
          )
            // The callback ID alone must exceed the continuation budget,
            // regardless of changes to the surrounding guided schema.
            return lookup(
              mode === 'next-lookup'
                ? 'second-period-' + 'r'.repeat(16_384)
                : 'second-period',
              'sleep',
            );
          return complete({ decision: 'ready_to_finalize' });
        }
        expect(request.tools).toBeUndefined();
        if (mode !== 'known-small-context')
          expect(
            request.messages.some(message => message.role === 'tool'),
          ).toBe(false);
        if (mode === 'unoffered-final-tool')
          return lookup('unoffered', 'sleep');
        if (
          (requests.length === 3 && mode.startsWith('correction')) ||
          mode === 'repeated-malformed'
        ) {
          return malformedCorrection(mode, contextWindow);
        }
        if (requests.length === 4 && mode.startsWith('correction'))
          expect(
            request.messages.some(
              message =>
                message.role === 'user' &&
                typeof message.content === 'string' &&
                message.content.includes('not an outer citations field'),
            ),
          ).toBe(true);
        if (requests.length === 4) expectFittingCorrection(mode, request);
        const raw = request.messages.find(
          message =>
            message.role === 'user' &&
            typeof message.content === 'string' &&
            (message.content.includes('Available evidence:') ||
              message.content.includes('Evidence [id,kind,time,review,text] ')),
        );
        if (raw?.role !== 'user' || typeof raw.content !== 'string')
          throw Error('Missing current evidence');
        const line = raw.content
          .split('\n')
          .find(
            row =>
              row.startsWith('Available evidence: ') ||
              row.startsWith('Evidence [id,kind,time,review,text] '),
          )!;
        const parsed = JSON.parse(
          line.startsWith('Available evidence: ')
            ? line.slice('Available evidence: '.length)
            : line.slice('Evidence [id,kind,time,review,text] '.length),
        );
        const eid = Array.isArray(parsed[0])
          ? parsed[0][0]
          : parsed[0].evidenceId;
        return complete({
          type: 'result',
          value: {
            status: 'suggestions',
            questions: [
              {
                kind: 'confirmed_fact',
                questionText:
                  '심박수 기록을 바탕으로 향후 경과를 어떻게 살펴볼까요?',
                rationale:
                  '관찰된 심박수 기록을 진료에서 함께 살펴보기 위해서예요.',
                priority: 'routine',
                evidenceIds: [eid],
              },
              {
                kind: 'clarification',
                clarificationId: 'careOptions',
                priority: 'routine',
              },
            ],
          },
          citations: [eid],
        });
      },
      },
      'on-device',
    );
    const result = await runVisitQuestionWorkflow({
      prepared: {
        ...f.prepared,
        revalidateEvidence: async (...args) => {
          if (
            mode === 'correction-stale' &&
            requests.length === 3 &&
            ++postAnswerChecks > 1
          )
            return false;
          return !retired && (await f.prepared.revalidateEvidence(...args));
        },
      },
      selection: selected.selection,
      signal: controller.signal,
      providerOptions: [
        {
          ...selected.option,
          contextWindowTokens:
            mode === 'known-small-context' ? 8_750 : contextWindow,
        },
      ],
      observer: { onToolEvent: event => events.push(event) },
    });
    if (
      mode === 'ready' ||
      mode === 'correction' ||
      mode === 'correction-fits-with-prior-answer' ||
      mode === 'next-lookup-fits'
    ) {
      expect(requests).toHaveLength(mode === 'ready' ? 3 : 4);
      if (mode === 'next-lookup-fits')
        expect(events.filter(e => e.status === 'completed')).toHaveLength(2);
      if (result.status !== 'ready')
        throw new Error('Expected scoped questions');
      expect(result.questions).toHaveLength(2);
      expect(
        result.questions.some(
          question =>
            question.kind === 'confirmed_fact' &&
            question.citations.length === 1,
        ),
      ).toBe(true);
    } else if (mode === 'next-lookup') {
      expect(requests).toHaveLength(2);
      expect(result.status).toBe('budget_exceeded');
      expect(events.filter(e => e.status === 'completed')).toHaveLength(2);
    } else if (
      mode === 'correction-over-budget' ||
      mode === 'correction-stale'
    ) {
      expect(requests).toHaveLength(3);
      expect(result.status).toBe(
        mode === 'correction-over-budget'
          ? 'budget_exceeded'
          : 'refresh_required',
      );
      if (mode === 'correction-stale') expect(postAnswerChecks).toBe(2);
    } else if (
      mode === 'unoffered-final-tool' ||
      mode === 'repeated-malformed'
    ) {
      expect(requests).toHaveLength(mode === 'repeated-malformed' ? 4 : 3);
      expect(result.status).toBe('rejected_output');
      expect(events.filter(e => e.status === 'completed')).toHaveLength(1);
    } else if (mode === 'known-small-context') {
      // With the shared tool list, the overflowing decision step closes reads
      // and finalizes from already-checked evidence instead of exceeding budget.
      expect(requests).toHaveLength(2);
      expect(requests[1]?.tools).toBeUndefined();
      expect(result.status).toBe('ready');
    } else {
      expect(requests).toHaveLength(2);
      expect(result.status).toBe(
        mode === 'cancel'
          ? 'cancelled'
          : mode === 'stale'
            ? 'refresh_required'
            : 'rejected_output',
      );
    }
  } finally {
    f.close();
  }
});
