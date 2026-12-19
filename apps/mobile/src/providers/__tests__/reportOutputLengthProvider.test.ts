import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { checkResponseSchemas } from '../apiKey/responseSchemaCheck';
import { providerFailureKind } from '../../ragConversation/outcome';
import { reportOutputLengthProvider } from '../reportOutputLengthProvider';
import { carryTerminalGenerationLimit } from '../trustedTerminalGenerationLimit';

const request = {
  messages: [{ role: 'user' as const, content: 'Synthetic text' }],
};
const base: LanguageModelProvider = {
  kind: 'language-model',
  id: 'synthetic-length',
  displayName: 'Synthetic transport',
  capabilities: {
    inputTypes: ['text'],
    streaming: true,
    structuredOutput: true,
    toolCalling: true,
  },
  async generate() {
    return providerFailure(
      carryTerminalGenerationLimit(
        {
          code: 'malformed_response' as const,
          message: 'Synthetic original',
          retryable: false,
        },
        'generation_length',
      ),
    );
  },
  async *stream() {
    const response = carryTerminalGenerationLimit(
      {
        text: '{"validLooking":true}',
        toolCalls: [],
        finishReason: 'length_limit' as const,
      },
      'generation_length',
    );
    yield providerSuccess({ type: 'completed', response });
  },
};

test('only a selected report opts into an exactly attributed terminal', async () => {
  expect(reportOutputLengthProvider(base, false)).toBe(base);
  expect(
    reportOutputLengthProvider(
      {
        ...base,
        capabilities: { ...base.capabilities, nativeVisitToolGuidance: true },
      },
      true,
    ).generate,
  ).toBe(base.generate);
  expect(
    reportOutputLengthProvider(
      {
        ...base,
        capabilities: { ...base.capabilities, processing: 'on-device' },
      },
      true,
      'routed',
    ).generate,
  ).toBe(base.generate);
  expect(await base.generate(request)).toEqual({
    ok: false,
    error: {
      code: 'malformed_response',
      message: 'Synthetic original',
      retryable: false,
    },
  });
  const selected = reportOutputLengthProvider(base, true);
  expect(await selected.generate(request)).toMatchObject({
    ok: false,
    error: { code: 'output_length_limit', retryable: false },
  });
  const observed = [];
  for await (const event of selected.stream!(request)) observed.push(event);
  expect(observed).toEqual([
    expect.objectContaining({
      ok: false,
      error: expect.objectContaining({
        code: 'output_length_limit',
        retryable: false,
      }),
    }),
  ]);
});

test('unknown finish, message text, and reconstructed objects cannot claim an output limit', async () => {
  const reconstructed = {
    ...base,
    async generate() {
      const typed = carryTerminalGenerationLimit(
        {
          code: 'malformed_response' as const,
          message: 'maximum output token length',
          retryable: false,
        },
        'generation_length',
      );
      return providerFailure({ ...typed });
    },
  };
  expect(
    await reportOutputLengthProvider(reconstructed, true).generate(request),
  ).toMatchObject({ ok: false, error: { code: 'malformed_response' } });
  const unknown = {
    ...base,
    async generate() {
      return providerSuccess({
        text: 'not eligible to decode',
        finishReason: 'length_limit' as const,
        toolCalls: [],
      });
    },
  };
  expect(
    await reportOutputLengthProvider(unknown, true).generate(request),
  ).toMatchObject({ ok: true, value: { finishReason: 'length_limit' } });
});

test('the scoped context terminal label cannot become the ordinary conversation recovery', () => {
  expect(providerFailureKind('report_context_limit')).toBe('provider_internal');
  expect(providerFailureKind('report_context_limit', 'report')).toBe(
    'provider_context_limit',
  );
});

test('only the owned Disease request drops an exact terminal completion echo', async () => {
  const typed = {
    ...request,
    responseFormat: {
      name: 'SyntheticDisease',
      schema: {
        type: 'object',
        properties: {
          type: { const: 'result' },
          value: {
            type: 'object',
            properties: {
              answerKind: { const: 'grounded' },
              answer: { type: 'string' },
            },
            required: ['answerKind', 'answer'],
            additionalProperties: false,
          },
        },
        required: ['type', 'value'],
        additionalProperties: false,
      },
    },
  };
  const structuredOutput = {
    type: 'result',
    value: {
      answerKind: 'grounded',
      answer: 'Synthetic supported report.',
      completion: 'complete',
    },
  };
  const p: LanguageModelProvider = {
    ...base,
    async generate(actual) {
      expect(actual).toEqual(typed);
      return checkResponseSchemas(
        providerSuccess({
          text: JSON.stringify(structuredOutput),
          structuredOutput,
          finishReason: 'complete',
          toolCalls: [],
        }),
        actual,
      );
    },
  };
  expect(
    await reportOutputLengthProvider(p, true, 'owned-possibility').generate(
      typed,
    ),
  ).toMatchObject({
    ok: true,
    value: {
      structuredOutput: {
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer: 'Synthetic supported report.',
        },
      },
    },
  });
  expect(
    await reportOutputLengthProvider(p, true, 'routed').generate(typed),
  ).toMatchObject({ ok: false, error: { code: 'malformed_response' } });
  expect(await p.generate(typed)).toMatchObject({
    ok: false,
    error: { code: 'malformed_response' },
  });
});
