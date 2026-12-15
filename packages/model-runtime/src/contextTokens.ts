import type { JsonValue, LanguageModelProvider, LanguageModelRequest } from './contracts';

/** One model-visible input in the provider's own wire form. A prompt piece is
 * one line of the prompt; instructions, tools and schema are whole inputs. */
export type ContextTokenPiece =
  | { readonly kind: 'prompt' | 'instructions'; readonly text: string }
  | { readonly kind: 'tools' | 'schema'; readonly value: JsonValue };

/** Native token counts from the selected local model's own tokenizer. */
export interface NativeContextTokenCounter {
  /** The pieces of this exact request as the provider will send them. */
  requestPieces(request: LanguageModelRequest): readonly ContextTokenPiece[];
  /** One count per piece, from the same SDK call the send-time check uses. */
  countPieces(pieces: readonly ContextTokenPiece[]): Promise<readonly number[]>;
}

/** Only a local provider whose window is checked natively offers a counter. */
export type NativeContextTokenSource = LanguageModelProvider & {
  readonly contextTokenCounter?: NativeContextTokenCounter;
};

export function nativeContextTokenCounter(
  provider: LanguageModelProvider,
): NativeContextTokenCounter | undefined {
  return (provider as NativeContextTokenSource).contextTokenCounter;
}
