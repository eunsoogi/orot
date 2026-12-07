/**
 * Food-name normalization shared by the bundled nutrition reference build and the on-device search.
 *
 * The reference build script (`scripts/nutrition-reference/`) imports this file directly through Node type
 * stripping, so the stored `search_name` column and the query typed on the device are normalized by the same
 * code. Keep this module free of imports and non-erasable TypeScript syntax for that reason.
 *
 * Rules: compatibility forms are unified (full-width and half-width letters, digits, and punctuation), invisible
 * marks such as a byte-order mark are dropped, descriptions in parentheses or brackets are ignored, Latin letters
 * are lowercased, and every character that is neither a letter nor a digit is removed. Spaces, underscores, and
 * punctuation therefore never decide a match ("돼지고기 김치찌개" and "돼지고기김치찌개" are the same name).
 */

const INVISIBLE_MARKS = /[\u200b-\u200f\u2060\ufeff]/g;
const BRACKETED_DESCRIPTION = /\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g;
const NON_SEARCH_CHARACTERS = /[^\p{L}\p{N}]/gu;

/** Returns the comparison form of a food name or query; an empty string means nothing searchable remains. */
export function foodSearchName(value: string): string {
  const visible = value.normalize('NFKC').replace(INVISIBLE_MARKS, '');
  let text = visible;
  // Nested descriptions such as "(국내산(냉장))" collapse from the innermost pair outward.
  for (let previous = ''; previous !== text;) {
    previous = text;
    text = text.replace(BRACKETED_DESCRIPTION, ' ');
  }
  const withoutDescriptions = compact(text);
  // A name that is only a bracketed description keeps its words instead of becoming unsearchable.
  return withoutDescriptions || compact(visible);
}

function compact(text: string): string {
  return text.toLowerCase().replace(NON_SEARCH_CHARACTERS, '');
}

/** Returns the display form of a source name: invisible marks removed and outer whitespace trimmed only. */
export function foodDisplayName(value: string): string {
  return value.replace(INVISIBLE_MARKS, '').trim();
}
