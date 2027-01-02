'use strict';

// A word such as `a2ui` is part of a feature name; other words with a digit belong to one record.
const FEATURE_WORD = /^[a-z]+\d[a-z]+$/i;

/**
 * Put `*` in the place of each part of a test identifier that can hold a record key: a word with a
 * digit or with a letter that identifiers do not use. The words after it stay, because they tell
 * apart the controls of one row.
 */
function maskIdentifier(id) {
  return id
    .split(/([-_.:/\s])/)
    .map((word) => (/[\d\u0080-\uffff]/.test(word) && !FEATURE_WORD.test(word) ? '*' : word))
    .join('')
    .replace(/\*(?:[-_.:/\s]?\*)+/g, '*');
}

module.exports = { maskIdentifier };
