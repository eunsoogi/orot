import {
  nativeContextTokenCounter,
  type JsonObject,
  type NativeContextTokenSource,
} from '@orot/model-runtime';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
  withProtectedVisit,
} from '../testSupport/overviewCanonicalVisitFixture';
import { runVisitQuestionWorkflow } from '../workflow';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { installProviderDiagnosticsBridge } from '../../../../test-support/providerDiagnosticsBridge';

const value = {
  status: 'suggestions',
  questions: [
    {
      kind: 'confirmed_fact',
      questionText:
        '진료 때 수면 기록 중 어떤 부분을 보여 드리면 도움이 될까요?',
      rationale: '기록을 진료에 어떻게 활용할지 알아볼 수 있어요.',
      priority: 'routine',
      evidenceIds: ['evidence-1'],
    },
  ],
};
const result = { type: 'result', value };
const correct = { ...result, citations: ['evidence-1'] };
const malformed = {
  omitted: result,
  'null mirror': { ...result, citations: null },
  'single object': {
    ...result,
    citations: { evidenceId: 'unoffered-fixture-id' },
  },
};
const cases = [
  ['omitted', 'none', 'ready', 1],
  ['null mirror', 'recovered', 'ready', 2],
  ['single object', 'recovered', 'ready', 2],
  ['null mirror', 'repeat', 'rejected_output', 2],
  // A new reason and a changed answer earn one more correction; its repeat ends.
  ['single object', 'unknown second', 'rejected_output', 3],
  ['array object', 'recovered', 'ready', 2],
  ['extra fields', 'none', 'rejected_output', 1],
  ['omitted', 'retired source', 'refresh_required', 1],
  ['null mirror', 'replay-only overage', 'ready', 2],
  ['single object', 'selected artifact scope', 'ready', 3],
  ['unknown array', 'recovered', 'ready', 2],
  ['unknown array', 'repeat', 'rejected_output', 2],
  ['empty array', 'none', 'ready', 1],
] as const;

const selectedArtifact: EvidenceSearchTool = {
  id: 'selected-visit-fixture-artifact',
  sourceKind: 'generated_artifact',
  execution: 'local_read_only',
  description: 'Synthetic selected artifact.',
  inputSchema: { type: 'object', additionalProperties: false },
  parseInput: () => ({}),
  async search() {
    throw new Error('The native scout selects the already retained source.');
  },
};

test.each(cases)(
  'owned closed Visit distinguishes %s, recovery %s -> %s (%d calls)',
  async (shape, behavior, expectedStatus, calls) =>
    withProtectedVisit(async fixture => {
      const diagnostics = jest.fn();
      const restoreDiagnostics = installProviderDiagnosticsBridge(diagnostics);
      let isCurrent = true;
      let repairCounted = false;
      let replaysRejected = false;
      let preservesQuestionOffer = false;
      let replayedUntrustedCitation = false;
      let writerCalls = 0;
      const first: JsonObject =
        shape === 'array object'
          ? { ...result, citations: [{ evidenceId: 'evidence-1' }] }
          : shape === 'unknown array'
            ? { ...result, citations: ['unoffered-fixture-id'] }
            : shape === 'extra fields'
              ? { ...correct, unexpected: true }
              : shape === 'empty array'
                ? { ...result, citations: [] }
                : malformed[shape];
      const tx = scriptedProvider(request => {
        expect(request.tools ?? []).toEqual([]);
        if (request.responseFormat?.name === 'staged_read_selection') {
          expect(behavior).toBe('selected artifact scope');
          return complete({ choice: 'ready_to_finalize' });
        }
        expect(request.responseFormat?.name).toBe('task_response');
        if (writerCalls++ === 0) {
          if (behavior === 'retired source') isCurrent = false;
          return complete(first);
        }
        if (behavior === 'repeat') return complete(first);
        if (behavior === 'unknown second') {
          return complete({ ...result, citations: ['unoffered-fixture-id'] });
        }
        return complete(result);
      });
      try {
        const option = tx.options[0]!;
        const base = option.provider;
        const original = nativeContextTokenCounter(base);
        if (!original) throw new Error('Expected the audited native counter.');
        const provider: NativeContextTokenSource = {
          ...base,
          contextTokenCounter: {
            ...original,
            async countPieces(pieces) {
              return pieces.map(piece => {
                if (piece.kind !== 'prompt' || !('text' in piece)) return 8;
                if (
                  !/only inside each supported question|Copy each evidenceId exactly/u.test(
                    piece.text,
                  )
                )
                  return 8;
                repairCounted = true;
                preservesQuestionOffer = piece.text.includes('evidence-1');
                replaysRejected =
                  piece.text.includes('assistant:') &&
                  piece.text.includes('진료 때 수면 기록 중 어떤 부분');
                replayedUntrustedCitation = piece.text.includes(
                  'unoffered-fixture-id',
                );
                return behavior === 'replay-only overage' && replaysRejected
                  ? 7000
                  : 8;
              });
            },
          },
        };
        const actual = await runVisitQuestionWorkflow({
          prepared: {
            ...fixture.prepared,
            revalidateEvidence(items, options) {
              return isCurrent
                ? fixture.prepared.revalidateEvidence(items, options)
                : Promise.resolve(false);
            },
          },
          selection: tx.selection,
          providerOptions: [{ ...option, provider }],
          generatedTools:
            behavior === 'selected artifact scope'
              ? [...passiveTools(), selectedArtifact]
              : passiveTools(),
          request: canonicalVisitRequest,
          directOverview: true,
          confirmConsent: jest.fn(async () => false),
        });
        expect(actual.status).toBe(expectedStatus);
        expect(tx.requests).toHaveLength(calls);
        if (actual.status === 'ready') {
          expect(actual.questions[0]?.citations[0]?.locator).toMatchObject({
            kind: 'health_context_period',
            topic: 'sleep',
          });
        }
        const events = diagnostics.mock.calls.filter(
          args =>
            args[0] === 'visit' &&
            (args[1] === 'response_correction' ||
              /^task_(envelope|citations)/u.test(String(args[2]))),
        );
        const readable =
          shape === 'array object' ||
          shape === 'unknown array' ||
          behavior === 'unknown second';
        if (calls > 1) {
          expect(repairCounted).toBe(true);
          expect(preservesQuestionOffer).toBe(true);
          const scoped = behavior === 'selected artifact scope';
          // A readable citation list is a wrong answer to rewrite, so it is replayed.
          expect(replaysRejected).toBe(scoped || readable);
          expect(replayedUntrustedCitation).toBe(
            scoped ||
              shape === 'unknown array' ||
              behavior === 'unknown second',
          );
          const writers = tx.requests.filter(
            request => request.responseFormat?.name === 'task_response',
          );
          expect(writers).toHaveLength(scoped ? calls - 1 : calls);
          expect(writers[1]!.responseFormat).toEqual(
            writers[0]!.responseFormat,
          );
          expect(writers[1]!.maxOutputTokens).toBe(writers[0]!.maxOutputTokens);
          expect(events).toContainEqual([
            'visit',
            'response_correction',
            'started',
          ]);
          expect(events).toContainEqual([
            'visit',
            'response_correction',
            'completed',
          ]);
        }
        if (shape === 'omitted' && behavior === 'none') {
          expect(repairCounted).toBe(false);
          expect(events).toEqual([]);
        }
        if (behavior === 'recovered') {
          expect(events).not.toContainEqual([
            'visit',
            'validation',
            'task_envelope_citations',
          ]);
        }
        if (behavior === 'repeat') {
          expect(events).toContainEqual([
            'visit',
            'validation',
            readable ? 'task_citations' : 'task_envelope_citations',
          ]);
        }
        if (shape === 'extra fields') {
          expect(events).toContainEqual([
            'visit',
            'validation',
            'task_envelope_fields',
          ]);
        }
        if (behavior === 'unknown second') {
          expect(events).toContainEqual([
            'visit',
            'validation',
            'task_citations',
          ]);
        }
      } finally {
        restoreDiagnostics();
      }
    }),
);
