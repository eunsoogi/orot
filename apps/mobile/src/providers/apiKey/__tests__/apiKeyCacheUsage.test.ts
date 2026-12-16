import { anthropicMessagesWire } from '../anthropicMessagesWire';
import { geminiGenerateContentWire } from '../geminiGenerateContentWire';

// Synthetic vendor usage only. Cache counts are optional diagnostics and never
// decide whether an answer is accepted.
describe('cache usage diagnostics', () => {
  const answer = (usage: unknown) =>
    anthropicMessagesWire.parseGenerate(
      {
        type: 'message',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Synthetic.' }],
        usage,
      },
      { messages: [] },
    );

  it('keeps reported zero, positive and missing counts distinct for Claude', () => {
    const read = answer({
      input_tokens: 10,
      output_tokens: 2,
      cache_read_input_tokens: 30,
      cache_creation_input_tokens: 0,
    });
    expect(read.ok && read.value.usage).toEqual({
      inputTokens: 40,
      outputTokens: 2,
      totalTokens: 42,
      cachedInputTokens: 30,
      cacheCreationInputTokens: 0,
    });
    const missing = answer({ input_tokens: 10, output_tokens: 2 });
    expect(missing.ok && missing.value.usage).toEqual({
      inputTokens: 10,
      outputTokens: 2,
      totalTokens: 12,
    });
  });

  it.each([-1, 1.5, '7', null, Number.MAX_SAFE_INTEGER])(
    'ignores an invalid optional counter %p without failing the answer',
    value => {
      const result = answer({
        input_tokens: 10,
        output_tokens: 2,
        cache_read_input_tokens: value,
        cache_creation_input_tokens: value,
      });
      expect(result.ok && result.value.text).toBe('Synthetic.');
      expect(result.ok && result.value.usage).toEqual({
        inputTokens: 10,
        outputTokens: 2,
        totalTokens: 12,
      });
    },
  );

  it('reads Gemini implicit cache counts as part of the prompt', () => {
    const parse = (cachedContentTokenCount: unknown) =>
      geminiGenerateContentWire.parseGenerate(
        {
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: 'Synthetic.' }] },
            },
          ],
          usageMetadata: {
            promptTokenCount: 50,
            candidatesTokenCount: 5,
            totalTokenCount: 55,
            cachedContentTokenCount,
          },
        },
        { messages: [] },
      );
    const zero = parse(0);
    expect(zero.ok && zero.value.usage?.cachedInputTokens).toBe(0);
    const some = parse(32);
    expect(some.ok && some.value.usage?.cachedInputTokens).toBe(32);
    for (const invalid of [undefined, 51, -3]) {
      const result = parse(invalid);
      expect(result.ok && result.value.usage).toEqual({
        inputTokens: 50,
        outputTokens: 5,
        totalTokens: 55,
      });
    }
  });
});
