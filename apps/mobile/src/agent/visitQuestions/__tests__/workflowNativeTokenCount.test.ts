import {
  providerFailure,
  providerSuccess,
  type ContextTokenPiece,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import * as analysis from '../../../../../../packages/agent-runtime/src/multiAgent/analysisContextBudget';
import { appleRequestPieces } from '../../../providers/apple/contextTokenCounter';
import { createVisitQuestionEvidenceAliases } from '../evidenceAliases';
import {
  preparedContext,
  selectedOption,
} from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';
import { numericTable } from '../../../../../../packages/agent-runtime/__tests__/nativeTokenFixtures';

const localRead = 'local-personal-records';
const tableHeader = 'date|sleep_min|rhr|steps';

/** A native on-device route whose staged read selection is sized by native
 * counts. `selectionTokens` is the native cost of that request's prompt. */
async function run(
  selectionTokens?: number,
  counted = true,
  question?: string,
) {
  const current = preparedContext();
  const empty = { items: [], coverage: [], conflicts: [] };
  const prepared = {
    ...current,
    evidence: { ...current.evidence, batch: empty },
  };
  const { evidenceId } = createVisitQuestionEvidenceAliases(empty).aliasBatch({
    ...empty,
    items: [current.supplementalEvidence],
  }).items[0]!;
  const wires: LanguageModelRequest[] = [];
  const read = () =>
    providerSuccess({
      text: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [
        {
          id: 'synthetic-tool',
          name: localRead,
          arguments: { query: '합성 검사 결과' },
        },
      ],
    });
  // The read-selection request is the one without tools or a schema.
  const selectsRead = (pieces: readonly ContextTokenPiece[]) =>
    !pieces.some(
      piece =>
        piece.kind === 'schema' ||
        (piece.kind === 'tools' &&
          Array.isArray(piece.value) &&
          piece.value.length > 0),
    );
  const countPieces = jest.fn(async (pieces: readonly ContextTokenPiece[]) =>
    pieces.map(piece =>
      piece.kind === 'prompt' &&
      selectionTokens !== undefined &&
      (question ? piece.text.includes(tableHeader) : selectsRead(pieces))
        ? selectionTokens
        : 'text' in piece
          ? Math.ceil(piece.text.length / 8)
          : piece.kind === 'tools' && Array.isArray(piece.value)
            ? piece.value.length * 350
            : 40,
    ),
  );
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'synthetic-local-medical-provider',
    displayName: 'Synthetic Local',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: true,
      toolCalling: true,
      contextWindowTokens: 8192,
    },
    ...(counted
      ? {
          contextTokenCounter: {
            requestPieces: appleRequestPieces,
            countPieces,
          },
        }
      : {}),
    async generate(request) {
      const call = wires.push(request);
      if (call === 1)
        return providerFailure({
          code: 'internal_error',
          message: 'synthetic',
          retryable: false,
        });
      if (call === 2)
        return providerSuccess({
          text: JSON.stringify({ tool: localRead }),
          finishReason: 'complete' as const,
          toolCalls: [],
        });
      if (call === 3) return read();
      return providerSuccess({
        text: JSON.stringify({
          type: 'result',
          value: {
            status: 'suggestions',
            questions: [
              {
                kind: 'confirmed_fact',
                questionText: '최근 검사 결과는 어떤 의미인가요?',
                rationale: '현재 기록에 확인할 검사 내용이 있어요.',
                priority: 'routine',
                evidenceIds: [evidenceId],
              },
            ],
          },
          citations: [evidenceId],
        }),
        finishReason: 'complete' as const,
        toolCalls: [],
      });
    },
  };
  const { selection, option } = selectedOption(provider, 'on-device');
  const estimate = jest.spyOn(analysis, 'fitsAnalysisContext');
  const result = await runVisitQuestionWorkflow({
    prepared,
    ...(question ? { request: question } : {}),
    selection,
    providerOptions: [
      { ...option, contextWindowTokens: 8192, nativeContextAdmission: true },
    ],
    recipient: 'Synthetic scope only',
    consent: {
      authorize: async () => 'authorized',
      isAuthorizationCurrent: () => true,
    },
    signal: new AbortController().signal,
  });
  return { result, wires, countPieces, estimate };
}

afterEach(() => jest.restoreAllMocks());

test('sizes the staged reads by native counts and never uses the estimate', async () => {
  const { result, wires, countPieces, estimate } = await run();
  expect(result.status).toBe('ready');
  expect(wires).toHaveLength(4);
  expect(countPieces).toHaveBeenCalled();
  expect(estimate).not.toHaveBeenCalled();
});

test('does not send a staged request that natively exceeds its window', async () => {
  const { result, wires, estimate } = await run(7000);
  expect(wires).toHaveLength(1);
  expect(result.status).toBe('budget_exceeded');
  expect(estimate).not.toHaveBeenCalled();
});

test('keeps the estimate and the same requests without native counts', async () => {
  const native = await run();
  jest.restoreAllMocks();
  const { result, wires, countPieces, estimate } = await run(undefined, false);
  expect(result.status).toBe('ready');
  expect(wires).toEqual(native.wires);
  expect(countPieces).not.toHaveBeenCalled();
  expect(estimate).toHaveBeenCalled();
});

test('counts a natively overflowing table before the first send and never dispatches it', async () => {
  const table = numericTable(200);
  const { result, wires, countPieces, estimate } = await run(8000, true, table);
  expect(countPieces).toHaveBeenCalled();
  expect(
    countPieces.mock.calls.some(([pieces]) =>
      pieces.some(piece => 'text' in piece && piece.text.includes(tableHeader)),
    ),
  ).toBe(true);
  expect(wires).toHaveLength(0);
  expect(result.status).toBe('budget_exceeded');
  expect(estimate).not.toHaveBeenCalled();
});
