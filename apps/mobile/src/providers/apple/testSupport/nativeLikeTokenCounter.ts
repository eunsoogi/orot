import type { ContextTokenPiece } from '@orot/model-runtime';
import { appleRequestPieces } from '../contextTokenCounter';

/** Synthetic stand-in for the on-device tokenizer, using the per-character
 * rates measured on the host model with synthetic text: Hangul 0.56, digits
 * and pipes 0.98, anything else 0.32. Tests only; never a production count. */
export function nativeLikeTokens(text: string) {
  let tokens = 0;
  for (const character of text)
    tokens += /[가-힣]/u.test(character)
      ? 0.56
      : /[0-9|]/u.test(character)
        ? 0.98
        : 0.32;
  return Math.ceil(tokens);
}

/** A counter with the Apple request mapping and the synthetic rates above;
 * `countPieces` is a Jest mock so tests can see what was counted. */
export function nativeLikeTokenCounter() {
  return {
    requestPieces: appleRequestPieces,
    countPieces: jest.fn(async (pieces: readonly ContextTokenPiece[]) =>
      pieces.map(piece =>
        nativeLikeTokens(
          'text' in piece ? piece.text : JSON.stringify(piece.value),
        ),
      ),
    ),
  };
}
