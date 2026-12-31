import type { LanguageModelRequest } from '@orot/model-runtime';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import { authorizeWithSessionContext } from '../src/multiAgent/sessionContext';

const request: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Synthetic policy.' },
    { role: 'system', content: 'Synthetic tools.' },
    { role: 'user', content: 'Synthetic history.' },
    { role: 'user', content: 'Synthetic question.' },
  ],
  conversationPrefix: { hasHistory: true, historyBlocks: 1 },
};

function run(
  read: () => Promise<string | undefined>,
  more: {
    options?: object;
    modelCallPurpose?: 'preview_review';
    captured?: { text: string | undefined };
  } = {},
) {
  const authorize = jest.fn(async (_request: { payload: LanguageModelRequest }) => 'authorized');
  const context = {
    modelCallPurpose: more.modelCallPurpose,
    options: {
      provider: { id: 'synthetic', capabilities: { inputTypes: ['text'], processing: 'remote' } },
      execution: {
        operationRunId: 'run',
        providerId: 'synthetic',
        modelId: 'synthetic',
        recipient: 'Synthetic recipient',
        remoteProcessing: true,
        allowedScope: { sourceKinds: [] },
        budget: { maxPayloadBytes: 65_536 },
      },
      sessionContext: read,
      ...more.options,
    },
  } as unknown as RuntimeContext<unknown>;
  const sent = authorizeWithSessionContext(
    context,
    request,
    { authorize } as never,
    new AbortController().signal,
    false,
    more.captured,
  );
  return { sent, authorize };
}

test('the text follows the instructions, and exactly this request is approved', async () => {
  const { sent, authorize } = run(async () => 'Synthetic block.');
  const { request: approved, grant } = await sent;
  expect(grant.status).toBe('authorized');
  expect(approved.messages.map((message) => 'content' in message && message.content)).toEqual([
    'Synthetic policy.',
    'Synthetic tools.',
    'Synthetic block.',
    'Synthetic history.',
    'Synthetic question.',
  ]);
  expect(approved.conversationPrefix).toEqual({ hasHistory: true, historyBlocks: 2 });
  expect(authorize).toHaveBeenCalledTimes(1);
  expect(authorize.mock.calls[0]![0].payload).toEqual(approved);
});

test('text that goes while the approval is open is approved again without it', async () => {
  const read = jest
    .fn<Promise<string | undefined>, []>()
    .mockResolvedValueOnce('Synthetic block.')
    .mockResolvedValue(undefined);
  const { sent, authorize } = run(read);
  expect(await sent).toMatchObject({ request, grant: { status: 'authorized' } });
  expect(authorize.mock.calls.at(-1)![0].payload).toEqual(request);
});

test('without text the request is sent as it is', async () => {
  const { sent, authorize } = run(async () => undefined);
  expect((await sent).request).toBe(request);
  expect(authorize).toHaveBeenCalledTimes(1);
});

test('a review does not carry it', async () => {
  const read = jest.fn(async () => 'Synthetic block.');
  const { sent } = run(read, { modelCallPurpose: 'preview_review' });
  expect((await sent).request).toBe(request);
  expect(read).not.toHaveBeenCalled();
});

test.each([undefined, 'Replacement block.'])(
  'a measured block changed before grant does not enter any authorization (%s)',
  async (current) => {
    const { sent, authorize } = run(async () => current, {
      captured: { text: 'Measured protected block.' },
    });
    expect(await sent).toMatchObject({ request, grant: { status: 'authorized' } });
    expect(authorize.mock.calls).toHaveLength(1);
    expect(authorize.mock.calls[0]![0].payload).toEqual(request);
  },
);
