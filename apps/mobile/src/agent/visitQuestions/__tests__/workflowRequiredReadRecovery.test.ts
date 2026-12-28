import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createVisitQuestionEvidenceAliases } from '../evidenceAliases';
import {
  preparedContext,
  selectedOption,
} from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

const localRead = 'local-personal-records';
const hint = 'The previous tool call failed before any data was read.';
type Mode =
  | 'recovered'
  | 'recovery-error'
  | 'unoffered'
  | 'provider-unavailable'
  | 'remote'
  | 'cancelled'
  | 'after-read';

async function run(mode: Mode) {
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
  const controller = new AbortController();
  const wires: LanguageModelRequest[] = [];
  const remote = mode === 'remote';
  const contextWindowTokens = remote ? 32_768 : 8192;
  const read = () =>
    providerSuccess({
      text: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [
        {
          id: 'synthetic-real-visit-tool',
          name: localRead,
          arguments: { query: '합성 검사 결과' },
        },
      ],
    });
  const failed = (code: 'internal_error' | 'provider_unavailable') =>
    providerFailure({
      code,
      message: 'do not echo original provider details',
      retryable: false,
    });
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'synthetic-local-medical-provider',
    displayName: 'Synthetic Local',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: true,
      toolCalling: true,
      contextWindowTokens,
    },
    async generate(request) {
      const call = wires.push(request);
      if (call === 1) {
        if (mode === 'after-read') return read();
        if (mode === 'cancelled') controller.abort();
        return failed(
          mode === 'provider-unavailable'
            ? 'provider_unavailable'
            : 'internal_error',
        );
      }
      if (mode === 'after-read') return failed('internal_error');
      if (call === 2)
        return providerSuccess({
          text: JSON.stringify({
            tool: mode === 'unoffered' ? 'not-a-registered-tool' : localRead,
          }),
          finishReason: 'complete' as const,
          toolCalls: [],
        });
      if (call === 3)
        return mode === 'recovery-error' ? failed('internal_error') : read();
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
  const { selection, option } = selectedOption(
    provider,
    remote ? 'selected-context-remote' : 'on-device',
  );
  const result = await runVisitQuestionWorkflow({
    prepared,
    selection,
    providerOptions: [
      remote
        ? { ...option, contextWindowTokens }
        : { ...option, contextWindowTokens, nativeContextAdmission: true },
    ],
    recipient: 'Synthetic scope only',
    // This test counts provider calls after approval; the provider is synthetic.
    consent: {
      authorize: async () => 'authorized',
      isAuthorizationCurrent: () => true,
    },
    signal: controller.signal,
  });
  return { result, wires, prepared, current };
}

test.each(['recovered', 'remote'] as const)(
  'reselects after a first-read error and saves no uncited question (%s)',
  async mode => {
    const { result, wires, prepared, current } = await run(mode);
    expect(wires).toHaveLength(4);
    expect(wires[0]).toMatchObject({ toolChoice: 'required' });
    expect(wires[0]?.tools?.length).toBeGreaterThan(1);
    expect(wires[1]?.tools ?? []).toEqual([]);
    expect(JSON.stringify(wires[1]?.messages)).toContain(hint);
    expect(JSON.stringify(wires[1]?.messages)).not.toContain('do not echo');
    expect(wires[2]).toMatchObject({
      toolChoice: 'required',
      tools: [wires[0]?.tools?.find(tool => tool.name === localRead)],
    });
    expect(wires[3]?.responseFormat).toBeDefined();
    expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
    expect(prepared.searchEvidence).toHaveBeenCalledWith(
      '합성 검사 결과',
      expect.any(Number),
      'personal_record',
      expect.any(AbortSignal),
      undefined,
    );
    expect(prepared.revalidateEvidence).toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'ready',
      questions: [{ citations: [current.supplementalEvidence] }],
    });
  },
);

test.each([
  ['recovery-error', 3, 0, 'unavailable'],
  ['unoffered', 2, 0, 'rejected_output'],
  ['provider-unavailable', 1, 0, 'unavailable'],
  ['cancelled', 1, 0, 'cancelled'],
  ['after-read', 2, 1, 'unavailable'],
] as const)('fails closed for %s', async (mode, calls, reads, status) => {
  const { result, wires, prepared } = await run(mode);
  expect(wires).toHaveLength(calls);
  expect(prepared.searchEvidence).toHaveBeenCalledTimes(reads);
  expect(result.status).toBe(status);
});
