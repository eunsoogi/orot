export const firstWebPage = {
  title: 'First source',
  url: 'https://example.org/1',
};
export const thirdWebPage = {
  title: 'Third source',
  url: 'https://example.org/3',
};
const middle = { title: 'Middle source', url: 'https://example.org/2' };
const longTitle = 'a'.repeat(257);
const longUrl = `https://example.org/${'a'.repeat(2029)}`;
const multibyteAtLimit = {
  ...middle,
  url: `https://example.org/${'한'.repeat(2028)}`,
};
const multibyteOverLimit = { ...middle, url: `${multibyteAtLimit.url}한` };
export const publicWebPageCases = [
  [
    'long title',
    { ...middle, title: longTitle },
    [firstWebPage, { ...middle, title: `${'a'.repeat(255)}…` }, thirdWebPage],
  ],
  ['long URL', { ...middle, url: longUrl }, [firstWebPage, thirdWebPage]],
  [
    'multibyte URL at 2048',
    multibyteAtLimit,
    [firstWebPage, multibyteAtLimit, thirdWebPage],
  ],
  ['multibyte URL at 2049', multibyteOverLimit, [firstWebPage, thirdWebPage]],
  [
    'unsafe URL',
    { ...middle, url: 'file:///synthetic/forbidden' },
    [firstWebPage, thirdWebPage],
  ],
  ['empty title', { ...middle, title: ' ' }, [firstWebPage, thirdWebPage]],
] as const;
