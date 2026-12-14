import {
  runMultiAgentWorkflow,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { readMedGemmaMedicalSearchProvider } from '../../../agent/execution/ownedMedGemmaMedicalConsent';
import { resolveTextConversationSelection } from '../conversationVoiceSelection';
import { requireSelectedAi } from '../provider';
import { createExternalConversationEvidence } from '../externalConversationEvidence';

import { reference } from '../testSupport/medGemmaPublicLiteratureCitation';
import {
  call,
  fixture,
  selection,
} from '../testSupport/medGemmaPublicLiteratureFlow';

async function run(f: ReturnType<typeof fixture>) {
  const selected = await resolveTextConversationSelection(
    { onProviderReceipt: jest.fn() },
    {
      request: '수면에 관한 Europe PMC 의학 논문을 찾아 주세요.',
      resolve: async scope => requireSelectedAi(await f.resolve(scope)),
    },
  );
  if (!selected) throw new Error('Synthetic native owner should admit');
  const nativeOwner = readMedGemmaMedicalSearchProvider(selected.provider);
  if (!nativeOwner?.publishNativePublicResult)
    throw new Error('Wrapped provider lost the native result owner');
  const { tool } = createExternalConversationEvidence(
    { search: f.search },
    {
      authorize: request =>
        nativeOwner.owns(request) ? f.authorize() : Promise.resolve('denied'),
      isAuthorizationCurrent: f.current,
      subscribeAuthorizationInvalidation: (_, listener) =>
        f.subscribe(listener),
      publishNativePublicResult: nativeOwner.publishNativePublicResult,
    },
  );
  const workflow: MultiAgentWorkflowOptions<{ summary: string }> = {
    provider: selected.provider,
    execution: {
      operationRunId: 'synthetic-local-medgemma-run',
      providerId: selected.provider.id,
      modelId: selected.modelId,
      recipient: selected.recipient,
      remoteProcessing: selected.remoteProcessing,
      allowedScope: { sourceKinds: ['external_medical'] },
      budget: {
        maxModelCalls: 3,
        maxToolCalls: 1,
        maxResearchCycles: 1,
        maxPayloadBytes: 64 * 1024,
        maxOutputTokens: 512,
        timeoutMs: 5000,
        maxEvidenceItems: 5,
      },
    },
    request: 'Find literature for a synthetic test question.',
    task: {
      taskType: 'synthetic-public-literature',
      taskVersion: '1',
      systemPrompt: 'Only use the public literature tool.',
      resultSchema: {
        type: 'object',
        properties: { summary: { type: 'string' } },
      },
      createMessages: ({ request }) => [{ role: 'user', content: request }],
      validateResult(value) {
        return value &&
          typeof value === 'object' &&
          'summary' in value &&
          value.summary === 'synthetic'
          ? { status: 'valid', value: { summary: value.summary } }
          : { status: 'invalid', reason: 'Unexpected synthetic result.' };
      },
    },
    initialEvidence: { items: [], coverage: [], conflicts: [] },
    tools: [tool],
    consent: { authorize: async () => 'authorized' },
    revalidateEvidence: async () => true,
  };
  return runMultiAgentWorkflow(workflow);
}

test('exact local selection runs the existing public tool and its same-session continuation', async () => {
  const f = fixture();
  await expect(f.resolve()).resolves.toEqual({ status: 'unavailable' });
  expect(f.admit).not.toHaveBeenCalled();
  f.resume.mockImplementationOnce(async signal => {
    expect(signal.aborted).toBe(false);
    expect(f.search).toHaveBeenCalledTimes(1);
    return {
      status: 'verified-stop',
      response: {
        text: JSON.stringify({
          type: 'result',
          value: { summary: 'synthetic' },
          citations: [reference],
        }),
        finishReason: 'complete',
        toolCalls: [],
      },
    };
  });
  await expect(run(f)).resolves.toMatchObject({
    status: 'result',
    value: { summary: 'synthetic' },
    citations: [reference],
  });
  expect(f.admit).toHaveBeenCalledWith(selection);
  expect(f.loadAppleOption).not.toHaveBeenCalled();
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(f.start.mock.calls[0]?.[0].tools?.map(tool => tool.name)).toEqual([
    call.name,
  ]);
  expect(f.authorize).toHaveBeenCalledTimes(1);
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.search.mock.calls[0]?.[0]).toBe('sleep');
  expect(f.publish).toHaveBeenCalledTimes(1);
  expect(f.received()).toContain(reference.evidenceId);
  expect(f.resume.mock.calls).toEqual([[expect.any(Object)]]);
  expect(f.retire).toHaveBeenCalledTimes(1);
});

test('retirement during the public tool stops the same native continuation', async () => {
  const f = fixture();
  f.search.mockImplementationOnce(async () => {
    f.invalidate();
    return { status: 'available', publications: [] };
  });
  await run(f);
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.resume).not.toHaveBeenCalled();
  expect(f.retire).toHaveBeenCalledTimes(1);
});

test('denied public-search consent does not resume or execute the lookup', async () => {
  const f = fixture();
  f.authorize.mockResolvedValue('denied');
  await expect(run(f)).resolves.toMatchObject({ status: 'consent_required' });
  expect(f.search).not.toHaveBeenCalled();
  expect(f.resume).not.toHaveBeenCalled();
  expect(f.retire).toHaveBeenCalledTimes(1);
});

test('a different tool cannot reach the admitted native endpoint', async () => {
  const f = fixture();
  const selected = await f.resolve('conversation');
  if (selected.status !== 'ready') throw new Error('Test owner did not admit');
  await expect(
    selected.provider.generate({
      messages: [{ role: 'user', content: 'synthetic' }],
      tools: [{ name: 'synthetic-not-the-literature-tool', inputSchema: {} }],
    }),
  ).resolves.toMatchObject({ ok: false });
  expect(f.start).not.toHaveBeenCalled();
  expect(f.resume).not.toHaveBeenCalled();
  expect(f.retire).toHaveBeenCalledTimes(1);
});

test('a matching tool message without the finalized native result cannot resume', async () => {
  const f = fixture();
  const selected = await f.resolve('conversation');
  if (selected.status !== 'ready') throw new Error('Test owner did not admit');
  await expect(
    selected.provider.generate({
      messages: [{ role: 'user', content: 'synthetic' }],
      tools: [{ name: call.name, inputSchema: {} }],
    }),
  ).resolves.toMatchObject({ ok: true });
  await expect(
    selected.provider.generate({
      messages: [
        { role: 'assistant', content: '', toolCalls: [call] },
        { role: 'tool', toolCallId: call.id, result: {} },
      ],
    }),
  ).resolves.toMatchObject({ ok: false });
  expect(f.publish).not.toHaveBeenCalled();
  expect(f.resume).not.toHaveBeenCalled();
  expect(f.retire).toHaveBeenCalledTimes(1);
});
