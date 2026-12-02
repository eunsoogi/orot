import { discoverApiModels } from '../voiceApiModelCatalog';

test('abort ends catalog refresh even while the response body ignores cancellation', async () => {
  const controller = new AbortController();
  let beginBody!: () => void;
  let finishBody!: (value: unknown) => void;
  const bodyStarted = new Promise<void>(resolve => {
    beginBody = resolve;
  });
  const body = new Promise<unknown>(resolve => {
    finishBody = resolve;
  });
  const fetchModels = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    url: 'https://api.openai.com/v1/models',
    json() {
      beginBody();
      return body;
    },
  } as Response);
  const isCurrent = jest.fn(async () => true);
  const reported = jest.fn();
  const request = discoverApiModels(
    controller.signal,
    async () => ({ apiKey: 'synthetic-key', revision: 4 }),
    isCurrent,
  ).then(
    result => reported({ result }),
    error => reported({ error: error.message }),
  );
  try {
    await bodyStarted;
    controller.abort();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(reported.mock.calls).toEqual([[{ error: 'network' }]]);
    finishBody({ data: [{ id: 'synthetic-model' }] });
    await request;
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(reported).toHaveBeenCalledTimes(1);
    expect(isCurrent).toHaveBeenCalledTimes(1);
  } finally {
    controller.abort();
    finishBody({ data: [] });
    await request;
    fetchModels.mockRestore();
  }
});

test('a malformed response body still reports an invalid catalog without cancelling the account', async () => {
  const fetchModels = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    url: 'https://api.openai.com/v1/models',
    json: async () => {
      throw new Error('Synthetic parse failure');
    },
  } as unknown as Response);
  try {
    await expect(
      discoverApiModels(
        new AbortController().signal,
        async () => ({ apiKey: 'synthetic-key', revision: 4 }),
        async () => true,
      ),
    ).rejects.toThrow('invalid');
  } finally {
    fetchModels.mockRestore();
  }
});
