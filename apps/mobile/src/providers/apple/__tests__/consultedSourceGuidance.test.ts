import type { LanguageModelRequest } from '@orot/model-runtime';
import { serializeAppleRequest } from '../serializeRequest';

const legacyInstructions =
  'Follow the supplied task instructions and use only supplied evidence. Do not diagnose or give medical or medication-change recommendations. Preserve supplied source IDs and protocol enum values exactly in structured output.';
const suppliedPolicy = 'Preserve the supplied facts and uncertainty.';
const base: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Preserve the supplied facts and uncertainty.' },
    { role: 'user', content: 'Model-free fixture.' },
  ],
  responseFormat: {
    name: 'result',
    schema: {
      type: 'object',
      required: ['value'],
      properties: { value: { type: 'string' } },
      additionalProperties: false,
    },
  },
};
const marked: LanguageModelRequest = {
  ...base,
  responseFormat: { ...base.responseFormat!, sourceAttribution: 'application' },
};
const tool = {
  name: 'local-read',
  description: 'Read a synthetic fixture.',
  inputSchema: { type: 'object', additionalProperties: false },
};

test('keeps legacy bytes and omits only the ID instruction for a marked closed response', () => {
  const original = serializeAppleRequest(base, 8192);
  expect(original.instructions).toBe(
    legacyInstructions + '\n\n' + suppliedPolicy,
  );
  const attributed = serializeAppleRequest(marked, 8192);
  expect(attributed).toEqual({
    ...original,
    instructions: original.instructions.replace('supplied source IDs and ', ''),
  });
});

test.each([
  { tools: [tool] },
  { toolChoice: 'none' as const },
  {
    messages: [
      ...base.messages,
      { role: 'assistant' as const, content: 'Earlier output.' },
    ],
  },
  {
    messages: [
      ...base.messages,
      { role: 'tool' as const, toolCallId: 'previous-read', result: {} },
    ],
  },
])(
  'a marked request with active or retained tool/assistant work keeps default guidance (%p)',
  patch => {
    const markedWire = serializeAppleRequest({ ...marked, ...patch }, 8192);
    expect(markedWire).toEqual(
      serializeAppleRequest({ ...base, ...patch }, 8192),
    );
    expect(markedWire.instructions).toContain(legacyInstructions);
  },
);
