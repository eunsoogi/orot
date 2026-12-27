import { parseStableJson, stableJson } from '../evidenceUtils';

test('stable text is read back with absent values left out and text kept', () => {
  const value = {
    b: undefined,
    a: [1, null, { c: undefined, d: 'undefined "undefined" \\' }],
    undefined: false,
  };
  const text = stableJson(value);
  expect(() => JSON.parse(text)).toThrow();
  const read = parseStableJson(text);
  expect(read).toStrictEqual({
    a: [1, null, { d: 'undefined "undefined" \\' }],
    undefined: false,
  });
  // Reading loses nothing that takes part in a comparison of present values.
  expect(stableJson(parseStableJson(stableJson(read)))).toBe(stableJson(read));
});
