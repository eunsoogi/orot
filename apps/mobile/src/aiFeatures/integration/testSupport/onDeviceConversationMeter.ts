import { estimatedTextTokens } from '@orot/agent-runtime';
import type {
  LanguageModelRequest,
  ContextTokenPiece,
  NativeContextTokenCounter,
} from '@orot/model-runtime';
import { appleRequestPieces } from '../../../providers/apple/contextTokenCounter';

export function onDeviceConversationMeter(counter?: NativeContextTokenCounter) {
  // Controlled synthetic model counts the actual serialized prompt. Fixed
  // costs for task instructions, offered tools and schema are test model
  // parameters, not the real SDK or a production history budget.
  const measuredRequests: LanguageModelRequest[] = [];
  const measured = {
    requestPieces(request: LanguageModelRequest) {
      measuredRequests.push(request);
      return appleRequestPieces(request);
    },
    async countPieces(pieces: readonly ContextTokenPiece[]) {
      const counts = counter
        ? await counter.countPieces(pieces)
        : pieces.map(piece =>
            estimatedTextTokens(
              'text' in piece ? piece.text : JSON.stringify(piece.value),
            ),
          );
      return pieces.map((piece, index) =>
        piece.kind === 'instructions' &&
        !piece.text.includes('You condense the earlier')
          ? 200
          : piece.kind === 'tools'
            ? Array.isArray(piece.value) && piece.value.length
              ? 200
              : 0
            : piece.kind === 'schema'
              ? 100
              : counts[index]!,
      );
    },
  };
  return {
    ...measured,
    measuredRequests,
    async measure(request: LanguageModelRequest) {
      return (await measured.countPieces(appleRequestPieces(request))).reduce(
        (a, b) => a + b,
        0,
      );
    },
  };
}
