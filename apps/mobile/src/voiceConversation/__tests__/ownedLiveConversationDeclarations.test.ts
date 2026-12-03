import { nativeToolParameterSchema } from '@orot/agent-runtime';
import { matchesOwnedLiveConversationDeclarations } from '../ownedLiveConversationDeclarations';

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

test('attests encoded names without shadowing an existing canonical name', () => {
  const dotted = { ...a, id: 'conversation.action' };
  const reserved = { ...b, id: 'orot_live_tool_1' };
  const native = [
    { ...declaration(dotted), name: 'orot_live_tool_2' },
    declaration(reserved),
  ];

  expect(
    matchesOwnedLiveConversationDeclarations([dotted, reserved], native),
  ).toBe(true);
  expect(
    matchesOwnedLiveConversationDeclarations(
      [dotted, reserved],
      [declaration(dotted), declaration(reserved)],
    ),
  ).toBe(false);
});
