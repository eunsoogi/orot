import { fixture, text } from './public-web-search.test-support';

// Public links are independent metadata; a rejected page never shifts another URL.
test('retains valid pages in order and display-shortens a long title from the Plan bridge', async () => {
  const first = { url: 'https://example.org/first', title: 'First' };
  const longTitle = { url: 'https://example.org/long-title', title: 'a'.repeat(257) };
  const last = { url: 'https://example.org/last', title: 'Last' };
  const longUrl = 'https://example.org/' + 'b'.repeat(2029);
  expect(longUrl).toHaveLength(2049);
  const run = fixture(async (bridge, id) => {
    bridge.emit({ requestId: id, type: 'response_started', responseId: 'synthetic-response' });
    bridge.emit({
      requestId: id,
      type: 'completed',
      text,
      webSearch: {
        callCount: 3,
        citations: [
          first,
          { url: longUrl, title: 'Too long' },
          longTitle,
          { url: 'https://user:secret@example.org', title: 'Invalid' },
          { url: 'https://example.org/blank-title', title: ' ' },
          last,
        ],
      },
    });
  });
  await expect(run.provider.searchPublicWeb!({ query: 'Public concept' })).resolves.toEqual({
    ok: true,
    value: {
      text,
      callCount: 3,
      citations: [first, { ...longTitle, title: 'a'.repeat(255) + '…' }, last],
    },
  });
  expect(run.startPublicWebSearch).toHaveBeenCalledTimes(1);
  expect(run.bridge.cancelled).toHaveLength(0);
});

// The same existing 2,048 UTF-16 units apply to addresses from every provider.
test('keeps an exact multibyte address at the shared bound and drops only the longer address', async () => {
  const url = 'https://example.org/' + '한'.repeat(2028);
  const extra = url + '한';
  expect(url).toHaveLength(2048);
  expect(extra).toHaveLength(2049);
  const kept = { title: 'Exact multibyte page', url };
  const run = fixture(async (bridge, id) => {
    bridge.emit({ requestId: id, type: 'response_started', responseId: 'synthetic-response' });
    bridge.emit({
      requestId: id,
      type: 'completed',
      text,
      webSearch: {
        callCount: 1,
        citations: [kept, { title: 'Too long', url: extra }],
      },
    });
  });
  await expect(run.provider.searchPublicWeb!({ query: 'Public concept' })).resolves.toEqual({
    ok: true,
    value: { text, callCount: 1, citations: [kept] },
  });
  expect(run.bridge.cancelled).toHaveLength(0);
});
