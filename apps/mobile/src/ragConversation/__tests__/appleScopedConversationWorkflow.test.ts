import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { runRagConversationTurn } from '../service';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';

test('a fresh on-device send serializes compact instructions through the shipping graph and serializer', async () => {
  const f = fixture();
  f.generate.mockReset().mockResolvedValue(
    response({
      type: 'result',
      value: { answerKind: 'conversation', answer: '안녕하세요.' },
      citations: [],
    }),
  );
  const common = {
    ...f.options,
    question: '안녕하세요',
    entryIntent: 'conversation' as const,
    authoredCurrentRequest: true,
    loadCurrentEvidence: async () => ({
      batch: { items: [], coverage: [], conflicts: [] },
      chunks: [],
    }),
  };
  const run = (id: string) =>
    runRagConversationTurn({
      ...common,
      workflow: {
        ...common.workflow,
        execution: { ...common.workflow.execution, providerId: id },
        provider: { ...common.workflow.provider, id },
      },
    });
  for (const id of ['sample', APPLE_PROVIDER_ID]) {
    expect(await run(id)).toMatchObject({
      status: 'answer',
      answer: '안녕하세요.',
    });
  }
  const requests = f.generate.mock.calls.map(([request]) =>
    serializeAppleRequest(request as LanguageModelRequest),
  );
  expect(requests).toHaveLength(2);
  const [stock, local] = requests;
  expect(stock!.instructions).toContain('Use public-web-search');
  expect(stock!.prompt).toContain('answerRequirements');
  expect(local!.instructions).not.toContain('Use public-web-search');
  expect(local!.instructions).not.toContain('For Europe PMC');
  expect(local!.instructions).toContain('Resolve relative times');
  expect(local!.prompt).not.toContain('answerRequirements');
  expect(local!.prompt).not.toContain('temporalRequirements');
  expect(local!.instructions.length).toBeLessThan(stock!.instructions.length);
  expect(local!.schema).toEqual(stock!.schema);
});
