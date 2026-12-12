import { APPLE_PROVIDER_CAPABILITIES } from '@orot/provider-apple';
import { conversationToolDefinitionsForProvider } from '../../../../../../packages/agent-runtime/src/multiAgent/guidedSchema';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createVisitQuestionEvidenceAliases } from '../evidenceAliases';
import { createVisitQuestionEvidenceSearchTools } from '../evidenceTools';

test('Apple guidance describes the existing Visit record and memory query bounds only', () => {
  const searchEvidence = jest.fn(async () => {
    throw new Error('Schema inspection must not read a source.');
  });
  const options = {
    aliases: createVisitQuestionEvidenceAliases({
      items: [],
      coverage: [],
      conflicts: [],
    }),
    searchEvidence,
    initialEvidenceCount: 0,
    maxEvidenceItems: 5,
  };
  const unchanged = createVisitQuestionEvidenceSearchTools(options);
  const guided = createVisitQuestionEvidenceSearchTools({
    ...options,
    appleNativeQueryGuidance: true,
  });
  const native = serializeAppleRequest({
    messages: [{ role: 'user', content: 'Synthetic Visit request' }],
    tools: conversationToolDefinitionsForProvider(
      guided,
      APPLE_PROVIDER_CAPABILITIES,
    ),
    toolChoice: 'required',
  });
  expect(native.nativeTools).toHaveLength(2);
  for (const item of native.nativeTools) {
    expect(item.parameters).toMatchObject({
      kind: 'object',
      properties: [
        {
          name: 'query',
          optional: false,
          description: expect.stringContaining('2 to 240 characters'),
          schema: { kind: 'string' },
        },
      ],
    });
  }
  for (const tool of unchanged) {
    expect(tool.inputSchema).toHaveProperty('properties.query.minLength', 2);
    expect(tool.inputSchema).not.toHaveProperty('properties.query.description');
  }
  for (const tool of [...guided, ...unchanged]) {
    expect(tool.parseInput({ query: '수면' })).toEqual({ query: '수면' });
    expect(tool.parseInput({ query: ' 잠 ' })).toBeUndefined();
    expect(tool.parseInput({ query: '수면', window: null })).toBeUndefined();
    expect(tool.parseInput({ query: '가'.repeat(241) })).toBeUndefined();
  }
  expect(searchEvidence).not.toHaveBeenCalled();
});
