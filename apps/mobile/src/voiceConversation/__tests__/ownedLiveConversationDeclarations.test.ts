import { nativeToolParameterSchema } from '@orot/agent-runtime';
import {
  matchesOwnedLiveConversationDeclarations,
  permitsRegisteredLiveTool,
} from '../ownedLiveConversationDeclarations';

const schema = { type: 'object', additionalProperties: false };
const a = { id: 'stock-a', description: 'Stock A', inputSchema: schema };
const b = { ...a, id: 'stock-b', description: 'Stock B' };
const declaration = (tool: typeof a) => ({
  name: tool.id,
  description: tool.description,
  parameters: nativeToolParameterSchema(tool.inputSchema),
});

test('uses the complete exact neutral declarations in Chat order', () => {
  const native = [declaration(a), declaration(b)];
  expect(matchesOwnedLiveConversationDeclarations([a, b], native)).toBe(true);
  expect(matchesOwnedLiveConversationDeclarations([b, a], native)).toBe(false);
  expect(matchesOwnedLiveConversationDeclarations([a], native)).toBe(false);
  expect(
    matchesOwnedLiveConversationDeclarations(
      [a, { ...b, description: 'Changed' }],
      native,
    ),
  ).toBe(false);
  expect(
    matchesOwnedLiveConversationDeclarations([a, a], [native[0]!, native[0]!]),
  ).toBe(false);
});

test('rejects aliases when the native receipt cannot attest their canonical IDs', () => {
  const first = { ...a, id: 'conversation.one' };
  const second = { ...a, id: 'conversation.two' };
  const registered = [{ ...declaration(first), name: 'orot_live_tool_1' }];

  expect(matchesOwnedLiveConversationDeclarations([first], registered)).toBe(
    false,
  );
  expect(matchesOwnedLiveConversationDeclarations([second], registered)).toBe(
    false,
  );
  expect(
    matchesOwnedLiveConversationDeclarations([first], [declaration(first)]),
  ).toBe(false);

  // The same name is valid when it really is the canonical ID.
  expect(
    matchesOwnedLiveConversationDeclarations(
      [{ ...first, id: 'orot_live_tool_1' }],
      registered,
    ),
  ).toBe(true);
});

test('permits every registered tool by name, scoped source and exact schema', () => {
  const permits = permitsRegisteredLiveTool(
    [declaration(a), declaration(b)],
    ['personal_record'],
  );
  const tool = (id: string, extra = {}) => ({
    id,
    sourceKind: 'personal_record' as const,
    inputSchema: schema,
    ...extra,
  });

  expect(permits(tool('stock-a'))).toBe(true);
  expect(permits(tool('stock-b'))).toBe(true);
  expect(permits(tool('stock-c'))).toBe(false);
  expect(permits(tool('stock-a', { sourceKind: 'reviewed_memory' }))).toBe(
    false,
  );
  expect(
    permits(
      tool('stock-a', {
        inputSchema: { ...schema, properties: { q: { type: 'string' } } },
      }),
    ),
  ).toBe(false);
});
