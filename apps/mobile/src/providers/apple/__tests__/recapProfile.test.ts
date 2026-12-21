import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { isRecapTransformation, recapTransformation } from '../recapRequest';
import { serializeAppleRecapRequest } from '../serializeRequest';
import { appleRecapProvider, appleFoundationModelsProvider } from '../index';

it('selects the Recap transformation profile for plain text only', () => {
  expect(
    serializeAppleRecapRequest({
      messages: [{ role: 'user', content: 'synthetic' }],
    }),
  ).toMatchObject({
    mode: 'text',
    profile: 'recap-transformation',
  });
  expect(() =>
    serializeAppleRecapRequest({
      messages: [{ role: 'user', content: 'synthetic' }],
      responseFormat: { name: 'recap', schema: { type: 'object' } },
    }),
  ).toThrow();
  expect(() =>
    serializeAppleRecapRequest({
      messages: [{ role: 'user', content: 'synthetic' }],
      tools: [{ name: 'lookup', inputSchema: { type: 'object' } }],
    }),
  ).toThrow();
});

it('keeps the selected provider identity while keeping tool calls and disabling streaming', () => {
  const recap = appleRecapProvider();
  expect(recap.id).toBe(appleFoundationModelsProvider.id);
  expect(recap.capabilities).toMatchObject({
    streaming: false,
    structuredOutput: false,
    toolCalling: true,
  });
  expect(appleFoundationModelsProvider.capabilities).toMatchObject({
    streaming: true,
    structuredOutput: true,
    toolCalling: true,
  });
});

it('scopes a recap to its own wire even during overlapping calls and after a rejection', async () => {
  const selected = new InMemoryFakeLanguageModelProvider();
  const generate = jest.spyOn(selected, 'generate');
  const recap = recapTransformation(selected);
  const original = {
    messages: [{ role: 'user' as const, content: 'synthetic' }],
  };
  const first = recap.generate(original);
  const second = recap.generate(original);
  const [wire, other] = generate.mock.calls.map(([request]) => request);
  expect(wire).not.toBe(other);
  expect(isRecapTransformation(original)).toBe(false);
  expect(isRecapTransformation(wire!)).toBe(true);
  expect(isRecapTransformation(other!)).toBe(true);
  await Promise.all([first, second]);
  expect(isRecapTransformation(wire!)).toBe(false);
  expect(isRecapTransformation(other!)).toBe(false);
  generate.mockRejectedValueOnce(new Error('Synthetic failure'));
  await expect(recap.generate(original)).rejects.toThrow('Synthetic failure');
  expect(isRecapTransformation(generate.mock.calls[2]![0])).toBe(false);
  generate.mockRestore();
});
