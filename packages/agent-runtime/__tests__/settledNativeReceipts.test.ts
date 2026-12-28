import type { LanguageModelMessage } from '@orot/model-runtime';
import { compactSettledNativeReceipts } from '../src/multiAgent/settledNativeReceipts';

const pair = (
  id: string,
  result: Extract<LanguageModelMessage, { role: 'tool' }>['result'],
): LanguageModelMessage[] => [
  { role: 'assistant', content: '', toolCalls: [{ id, name: 'read', arguments: {} }] },
  { role: 'tool', toolCallId: id, result },
];
const metadata = { evidenceIds: [], coverage: [], conflicts: [], readMetadata: { items: ['a'] } };

test('shortens only settled receipts and leaves the pending callback exact', () => {
  const cited = { evidenceIds: ['e1'], coverage: [], conflicts: [], readMetadata: { index: 1 } };
  const conflicted = { ...metadata, conflicts: ['changed'] };
  const messages: LanguageModelMessage[] = [
    { role: 'user', content: 'request' },
    ...pair('a-long-provider-call-id', metadata),
    ...pair('another-long-provider-id', cited),
    ...pair('h1', conflicted),
    ...pair('pending-provider-id', metadata),
  ];
  const before = JSON.stringify(messages);
  const compact = compactSettledNativeReceipts(messages);
  expect(JSON.stringify(messages)).toBe(before);
  expect(compact.slice(-2)).toEqual(messages.slice(-2));
  const results = compact.flatMap((message) => (message.role === 'tool' ? [message] : []));
  // A settled read keeps every citation and conflict; only empty receipts shrink.
  expect(results.map((message) => message.result)).toEqual([
    { items: ['a'] },
    cited,
    conflicted,
    metadata,
  ]);
  const calls = compact.flatMap((message) =>
    message.role === 'assistant' ? (message.toolCalls ?? []).map((call) => call.id) : [],
  );
  expect(calls).toEqual(results.map((message) => message.toolCallId));
  expect(new Set(calls).size).toBe(4);
});
