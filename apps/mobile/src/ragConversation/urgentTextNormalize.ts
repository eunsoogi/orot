/**
 * Normalization helpers for the deterministic urgent wording floor.
 *
 * Produces three bounded, linear-time text views so obfuscation inside a
 * keyword (invisible characters or decomposed compatibility jamo) and invisible
 * characters inserted between words (which would otherwise glue adjacent Hangul
 * words across word boundaries) are both matched without removing any raw match.
 */

const LEADS = [
  'ㄱ',
  'ㄲ',
  'ㄴ',
  'ㄷ',
  'ㄸ',
  'ㄹ',
  'ㅁ',
  'ㅂ',
  'ㅃ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅉ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ',
];

const VOWELS = [
  'ㅏ',
  'ㅐ',
  'ㅑ',
  'ㅒ',
  'ㅓ',
  'ㅔ',
  'ㅕ',
  'ㅖ',
  'ㅗ',
  'ㅘ',
  'ㅙ',
  'ㅚ',
  'ㅛ',
  'ㅜ',
  'ㅝ',
  'ㅞ',
  'ㅟ',
  'ㅠ',
  'ㅡ',
  'ㅢ',
  'ㅣ',
];

const TAILS = [
  '',
  'ㄱ',
  'ㄲ',
  'ㄳ',
  'ㄴ',
  'ㄵ',
  'ㄶ',
  'ㄷ',
  'ㄹ',
  'ㄺ',
  'ㄻ',
  'ㄼ',
  'ㄽ',
  'ㄾ',
  'ㄿ',
  'ㅀ',
  'ㅁ',
  'ㅂ',
  'ㅄ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ',
];

const LEAD_INDEX = new Map(LEADS.map((char, index) => [char, index]));
const VOWEL_INDEX = new Map(VOWELS.map((char, index) => [char, index]));
const TAIL_INDEX = new Map(TAILS.map((char, index) => [char, index]));

const COMPOUND_VOWELS: Readonly<Record<string, string>> = {
  ㅗㅏ: 'ㅘ',
  ㅗㅐ: 'ㅙ',
  ㅗㅣ: 'ㅚ',
  ㅜㅓ: 'ㅝ',
  ㅜㅔ: 'ㅞ',
  ㅜㅣ: 'ㅟ',
  ㅡㅣ: 'ㅢ',
};

const COMPOUND_TAILS: Readonly<Record<string, string>> = {
  ㄱㅅ: 'ㄳ',
  ㄴㅈ: 'ㄵ',
  ㄴㅎ: 'ㄶ',
  ㄹㄱ: 'ㄺ',
  ㄹㅁ: 'ㄻ',
  ㄹㅂ: 'ㄼ',
  ㄹㅅ: 'ㄽ',
  ㄹㅌ: 'ㄾ',
  ㄹㅍ: 'ㄿ',
  ㄹㅎ: 'ㅀ',
  ㅂㅅ: 'ㅄ',
};

const COMPATIBILITY_JAMO = /[ㄱ-ㅣ]/u;
/** Format and default-ignorable invisible characters (ZWSP, ZWNJ, ZWJ, SHY,
 * BOM, WJ, CGJ, variation selectors, Mongolian FVS, and Hangul fillers). */
const INVISIBLE_CHARS = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const SEPARATOR_MARKS =
  /\.{2,}|[!?~]{2,}|[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}]/gu;

/**
 * Composes Korean compatibility jamo sequences (such as "ㅇㅡㅇㄱㅡㅂ") into
 * standard Hangul syllables ("응급") in a single linear pass. Standalone runs
 * of consonants ("ㅋㅋㅋ") or vowels ("ㅠㅠ") remain untouched.
 */
export function composeCompatibilityJamo(text: string): string {
  if (!COMPATIBILITY_JAMO.test(text)) return text;
  let result = '';
  let i = 0;
  while (i < text.length) {
    const lead = LEAD_INDEX.get(text[i]!);
    const nextVowelChar = text[i + 1];
    if (
      lead === undefined ||
      !nextVowelChar ||
      !VOWEL_INDEX.has(nextVowelChar)
    ) {
      result += text[i]!;
      i += 1;
      continue;
    }
    let vowelChar = nextVowelChar;
    let cursor = i + 2;
    const combinedVowel = COMPOUND_VOWELS[vowelChar + (text[cursor] ?? '')];
    if (combinedVowel) {
      vowelChar = combinedVowel;
      cursor += 1;
    }
    const vowel = VOWEL_INDEX.get(vowelChar)!;
    let tail = 0;
    const candidateTail = text[cursor];
    if (
      candidateTail &&
      TAIL_INDEX.has(candidateTail) &&
      !VOWEL_INDEX.has(text[cursor + 1] ?? '')
    ) {
      const combinedTail =
        COMPOUND_TAILS[candidateTail + (text[cursor + 1] ?? '')];
      if (combinedTail && !VOWEL_INDEX.has(text[cursor + 2] ?? '')) {
        tail = TAIL_INDEX.get(combinedTail)!;
        cursor += 2;
      } else {
        tail = TAIL_INDEX.get(candidateTail)!;
        cursor += 1;
      }
    }
    result += String.fromCharCode(0xac00 + (lead * 21 + vowel) * 28 + tail);
    i = cursor;
  }
  return result;
}

export interface NormalizedUrgentVariants {
  /** Invisible characters removed so split keywords re-join ("흉\u034F통" -> "흉통"). */
  readonly compact: string;
  /** Invisible characters replaced with a space so inter-word boundaries stay intact. */
  readonly spaced: string;
  /** Compatibility jamo composed after compact normalization ("ㅇㅡㅇㄱㅡㅂ" -> "응급"). */
  readonly composed: string;
}

/**
 * Normalizes input into compact, boundary-preserving, and jamo-composed forms.
 * NFKC folds full-width letters, digits and spaces and composes NFD Hangul;
 * curly apostrophes become ASCII; ellipses, repeated !, ? or ~ and pictographic
 * emoji become spaces; whitespace runs collapse to one space.
 */
export function normalizeUrgentVariants(
  text: string,
): NormalizedUrgentVariants {
  const nfkc = text
    .normalize('NFKC')
    .replace(/[‘’ʼ′]/gu, "'")
    .replace(SEPARATOR_MARKS, ' ');
  const compact = nfkc.replace(INVISIBLE_CHARS, '').replace(/\s+/gu, ' ');
  const spaced = nfkc.replace(INVISIBLE_CHARS, ' ').replace(/\s+/gu, ' ');
  // Compose compatibility jamo before NFKC, because NFKC maps compatibility
  // consonants (U+3131..U+314E) to leading conjoining jamo (U+1100..U+1112),
  // which prevents syllable-final consonants in "ㅇㅡㅇㄱㅡㅂ" from composing.
  const composed = COMPATIBILITY_JAMO.test(text)
    ? composeCompatibilityJamo(text.replace(INVISIBLE_CHARS, ''))
        .normalize('NFKC')
        .replace(/[‘’ʼ′]/gu, "'")
        .replace(SEPARATOR_MARKS, ' ')
        .replace(INVISIBLE_CHARS, '')
        .replace(/\s+/gu, ' ')
    : compact;
  return { compact, spaced, composed };
}

/** Compact normalized form kept for callers expecting a single string. */
export function normalizeUrgentInput(text: string): string {
  return normalizeUrgentVariants(text).compact;
}
