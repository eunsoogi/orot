import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import type { LanguageModelRequest } from '@orot/model-runtime';

/** Synthetic native bridge for readiness, in-flight and terminal preview fixtures. */
export function mountableOpeningAppleProvider({
  phase,
  opening,
  copy,
  shape,
  cloud,
  heldReview,
  heldAvailability,
  preview,
}: {
  phase: string[];
  opening: string;
  copy: string;
  shape: string;
  cloud: boolean;
  heldReview: boolean;
  heldAvailability: boolean;
  preview: Promise<void>;
}) {
  let availabilityChecks = 0;
  return new AppleFoundationModelsProvider(
    {
      async getAvailability() {
        if (++availabilityChecks === 2 && heldAvailability) {
          phase.push('availability');
          await preview;
        }
        return { status: 'available' };
      },
      async generate(request: LanguageModelRequest) {
        if (!request.tools?.length) {
          phase.push('final');
          return { text: copy, finishReason: 'complete', toolCalls: [] };
        }
        expect(request.tools?.map(tool => tool.name)).toEqual([
          'propose_conversation_template',
        ]);
        phase.push('classified');
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'native-ordinary',
              name: 'propose_conversation_template',
              arguments: {
                intent: 'ordinary',
                urgency: 'not-urgent',
                opening,
                openingLayout: 'plain',
              },
            },
          ],
        };
      },
      async *stream(request) {
        const first = request.messages[0];
        const instructions =
          first?.role === 'system' ? first.content : undefined;
        const review =
          typeof instructions === 'string' &&
          instructions.startsWith('Review untrusted strings');
        expect(review).toBe(true);
        phase.push('review');
        if (heldReview) await preview;
        const text = 'ALLOW';
        if (shape !== 'grouped') {
          yield { type: 'snapshot', text: text.slice(0, 9) };
          yield { type: 'snapshot', text };
        }
        if (shape === 'missing-terminal') return;
        yield {
          type: 'completed',
          response: { text, finishReason: 'complete', toolCalls: [] },
        };
      },
      cancel: jest.fn(() => {
        if (heldReview && phase.at(-1) === 'review') phase.push('cancelled');
      }),
    },
    cloud ? 'private-cloud-compute' : 'on-device',
  );
}
