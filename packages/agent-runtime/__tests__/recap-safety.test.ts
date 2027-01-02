import { providerFailure, providerSuccess } from '@orot/model-runtime';
import { extractTranscriptRecap } from '../src/recap/extract';
import { extractionFixture, foundOutput, recapInput, wireOutput } from './recap-fixtures';

describe('Recap validation and cancellation boundaries', () => {
  it('preserves a plain text model refusal and rejects malformed JSON without retry', async () => {
    const { options, generate } = extractionFixture();
    options.provider = {
      ...options.provider,
      capabilities: { ...options.provider.capabilities, structuredOutput: false, streaming: false },
    };
    generate.mockResolvedValueOnce(
      providerFailure({ code: 'safety_refusal', message: 'refused', retryable: false }) as never,
    );
    expect(await extractTranscriptRecap(options)).toEqual({
      status: 'unavailable',
      errorCode: 'safety_refusal',
    });
    generate.mockResolvedValueOnce(
      providerSuccess({ text: '{invalid', toolCalls: [], finishReason: 'complete' }) as never,
    );
    expect(await extractTranscriptRecap(options)).toEqual({ status: 'invalid_output' });
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it.each([
    'foreign-visit',
    'foreign-recording',
    'wrong-chunk',
    'unknown-question',
    'duplicate-question',
    'invented-quote',
    'clamped-range',
    'speaker-promotion',
    'invented-quotation',
    'unanswered-confirmation',
  ])('rejects %s from the selected model', async (fault) => {
    const input = recapInput();
    const output = foundOutput(input);
    const question = output.questions[0];
    if (fault === 'foreign-visit') output.appointmentId = 'other';
    if (fault === 'foreign-recording') output.recordingSourceId = 'other';
    if (fault === 'wrong-chunk') output.chunkIndex = 10;
    if (fault === 'unknown-question') question.questionId = 'other';
    if (fault === 'duplicate-question') output.questions.push(question);
    const citation = question.questionEvidence[0] as Record<string, unknown>;
    if (fault === 'invented-quote') citation.quote = '가짜 원문';
    if (fault === 'clamped-range') citation.endOffset = input.segments[0].text.length + 100;
    const answer = question.answers[0] as Record<string, unknown>;
    if (fault === 'speaker-promotion') answer.speaker = 'clinician';
    if (fault === 'invented-quotation') answer.quotation = 'AI가 추가한 의학 설명';
    if (fault === 'unanswered-confirmation') question.questionEvidence = [];
    expect(await extractTranscriptRecap(extractionFixture(input, output).options)).toEqual({
      status: 'invalid_output',
    });
  });

  it.each(['content_filtered', 'tool_calls'] as const)(
    'does not accept an incomplete %s response',
    async (finishReason) => {
      const { options, generate } = extractionFixture();
      generate.mockResolvedValueOnce(
        providerSuccess({ text: '{}', toolCalls: [], finishReason }) as never,
      );
      expect(await extractTranscriptRecap(options)).toEqual({ status: 'invalid_output' });
    },
  );

  it('asks once more after a cut response and never a third time', async () => {
    const cut = providerSuccess({ text: '{}', toolCalls: [], finishReason: 'length_limit' });
    const once = extractionFixture();
    once.generate.mockResolvedValueOnce(cut as never);
    expect(await extractTranscriptRecap(once.options)).toMatchObject({ status: 'result' });
    expect(once.generate).toHaveBeenCalledTimes(2);
    expect(once.generate.mock.calls[1]![0]).toEqual(once.generate.mock.calls[0]![0]);
    expect(once.consent.authorize).toHaveBeenCalledTimes(2);
    const twice = extractionFixture();
    twice.generate.mockResolvedValueOnce(cut as never).mockResolvedValueOnce(cut as never);
    expect(await extractTranscriptRecap(twice.options)).toEqual({
      status: 'unavailable',
      errorCode: 'output_length_limit',
    });
    expect(twice.generate).toHaveBeenCalledTimes(2);
  });

  it('never dispatches without outbound consent or after cancellation', async () => {
    const { options, generate, consent } = extractionFixture();
    consent.authorize.mockResolvedValueOnce('renewal_required' as never);
    expect(await extractTranscriptRecap(options)).toEqual({ status: 'consent_required' });
    const controller = new AbortController();
    controller.abort();
    expect(await extractTranscriptRecap({ ...options, signal: controller.signal })).toEqual({
      status: 'cancelled',
    });
    expect(generate).not.toHaveBeenCalled();
  });

  it('rechecks source after consent and rejects edits/deletion before any model dispatch', async () => {
    const { options, generate, consent } = extractionFixture();
    let live = true;
    options.isCurrent = async () => live;
    consent.authorize.mockImplementationOnce(async () => {
      live = false;
      return 'authorized';
    });
    expect(await extractTranscriptRecap(options)).toEqual({ status: 'stale_source' });
    expect(generate).not.toHaveBeenCalled();
  });

  it('rejects an in-flight result when the source changes and never exposes a partial successful answer', async () => {
    const { options, generate } = extractionFixture();
    let live = true;
    options.isCurrent = async () => live;
    generate.mockImplementationOnce(async () => {
      live = false;
      return providerSuccess({ text: '{}', toolCalls: [], finishReason: 'complete' });
    });
    expect(await extractTranscriptRecap(options)).toEqual({ status: 'stale_source' });
  });

  it('cancels a provider that ignores its abort signal without asserting provider termination', async () => {
    const { options, generate } = extractionFixture();
    const controller = new AbortController();
    generate.mockImplementationOnce(async () => {
      controller.abort();
      return new Promise(() => {});
    });
    expect(await extractTranscriptRecap({ ...options, signal: controller.signal })).toEqual({
      status: 'cancelled',
    });
  });

  it.each(['authorized', 'renewal_required'] as const)(
    'retiring a question during %s never dispatches its old text',
    async (decision) => {
      const input = recapInput();
      input.questions.push({
        ...input.questions[0],
        id: 'retired',
        questionText: '삭제할 합성 질문',
      });
      const retained = { ...input, questions: input.questions.slice(0, 1) };
      let current = input;
      const { options, generate, consent } = extractionFixture(input, foundOutput(retained));
      options.readCurrentInput = async () => current;
      consent.authorize.mockImplementationOnce(async () => {
        current = retained;
        return decision as 'authorized';
      });
      const result = await extractTranscriptRecap(options);
      if (decision === 'renewal_required') {
        expect(result).toEqual({ status: 'consent_required' });
        expect(generate).not.toHaveBeenCalled();
        return;
      }
      expect(result).toMatchObject({
        status: 'result',
        value: { preparedQuestions: [expect.objectContaining({ id: 'question-1' })] },
      });
      expect(generate).toHaveBeenCalledTimes(1);
      expect(consent.authorize).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(generate.mock.calls[0])).not.toContain('삭제할 합성 질문');
    },
  );

  it('keeps already validated answers across chunks while retiring a changed question', async () => {
    const input = recapInput(recapInput().segments[0].text + '합성'.repeat(3100));
    input.questions.push({ ...input.questions[0], id: 'retired', questionText: '이전 질문' });
    const retained = { ...input, questions: input.questions.slice(0, 1) };
    let current = input;
    const first = foundOutput(input);
    first.questions[1] = wireOutput(input).questions[1];
    const { options, generate } = extractionFixture(input, wireOutput(retained, 'not_found', 1));
    options.readCurrentInput = async () => current;
    generate.mockImplementationOnce(async () => {
      current = {
        ...input,
        questions: [
          input.questions[0],
          {
            ...input.questions[1],
            revision: 'edited',
            questionText: '새 질문',
          },
        ],
      };
      return providerSuccess({
        text: JSON.stringify(first),
        toolCalls: [],
        finishReason: 'complete',
        structuredOutput: first as never,
      });
    });
    const result = await extractTranscriptRecap(options);
    expect(result).toMatchObject({
      status: 'result',
      value: {
        preparedQuestions: [expect.objectContaining({ id: 'question-1' })],
        questions: [
          {
            questionId: 'question-1',
            answers: [expect.objectContaining({ quotation: '네, 지금 용량을 유지하세요.' })],
          },
        ],
      },
    });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(generate.mock.calls[1])).not.toContain('이전 질문');
    expect(JSON.stringify(generate.mock.calls[1])).not.toContain('새 질문');
  });
});
