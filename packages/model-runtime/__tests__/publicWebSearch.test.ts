import { isPublicWebUrl, normalizePublicWebPage } from '../src';

const url = 'https://example.org/synthetic';
test.each(['a'.repeat(256), 'a'.repeat(257), `${'a'.repeat(254)}😀x`])(
  'bounds only the displayed title without splitting an emoji',
  (title) => {
    const page = normalizePublicWebPage({ title, url });
    const shown =
      title.length <= 256
        ? title
        : title.includes('😀')
          ? `${'a'.repeat(254)}…`
          : `${'a'.repeat(255)}…`;
    expect(page).toEqual({ title: shown, url });
  },
);

test.each([
  'file:///synthetic/private',
  'ftp://example.org/x',
  'https://user:secret@example.org/x',
  'https://example.org/' + 'a'.repeat(2029),
  '',
  'data:text/plain,synthetic',
])('leaves an invalid address unavailable without changing it: %s', (address) => {
  expect(isPublicWebUrl(address)).toBe(false);
  expect(normalizePublicWebPage({ title: 'Synthetic', url: address })).toBeUndefined();
});

test.each([
  null,
  { title: '', url },
  { title: ' ', url },
  { title: 25, url },
  { title: 'Synthetic', url: 2 },
])('does not invent missing or malformed page metadata: %p', (value) => {
  expect(normalizePublicWebPage(value)).toBeUndefined();
});

test('keeps valid title, spelling and full URL at the existing limit', () => {
  const page = { title: '정확한 원문 제목', url: 'https://example.org/' + 'a'.repeat(2028) };
  expect(page.url).toHaveLength(2048);
  expect(normalizePublicWebPage(page)).toEqual(page);
});

test.each(['a', '한'])(
  'uses the common 2048 UTF-16 URL bound without a new byte restriction: %s',
  (value) => {
    const atLimit = `https://example.org/${value.repeat(2028)}`;
    expect(atLimit).toHaveLength(2048);
    expect(isPublicWebUrl(atLimit)).toBe(true);
    expect(normalizePublicWebPage({ title: 'Synthetic', url: atLimit })).toEqual({
      title: 'Synthetic',
      url: atLimit,
    });
    expect(isPublicWebUrl(`${atLimit}${value}`)).toBe(false);
  },
);
