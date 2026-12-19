import { mockKeychain } from '../../providers/apiKey/testSupport/mockApiKeychain';
import { discoverApiModels } from '../voiceApiModelCatalog';
import { createVoiceSettingsStore } from '../createVoiceSettingsStore';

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

function modelList(
  status: number,
  body: unknown,
  headerValues: Record<string, string> = {},
) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: 'https://api.openai.com/v1/models',
    json: async () => body,
    headers: { get: (key: string) => headerValues[key] ?? null },
  } as Response;
}

const validRow = {
  id: 'gpt-6-luna',
  object: 'model',
  owned_by: 'openai',
  created: 1,
};
const sol = { ...validRow, id: 'gpt-6-sol' };
const envelope = (data: unknown[]) => ({ object: 'list', data });

test.each([
  { name: 'HTTP no content', response: modelList(204, envelope([])) },
  { name: 'HTTP partial content', response: modelList(206, envelope([sol])) },
  { name: 'null row', response: modelList(200, envelope([null])) },
  {
    name: 'malformed row next to a valid row',
    response: modelList(200, envelope([sol, { id: 42 }])),
  },
  {
    name: 'whitespace in a model identity',
    response: modelList(200, envelope([sol, { id: 'bad id' }])),
  },
  {
    name: 'non-list envelope',
    response: modelList(200, { object: 'model', data: [sol] }),
  },
  {
    name: 'explicit non-model discriminator',
    response: modelList(200, envelope([{ ...sol, object: 'file' }])),
  },
  {
    name: 'invalid supplied identity metadata',
    response: modelList(200, envelope([{ ...sol, created: 'unknown' }])),
  },
  {
    name: 'pending continuation',
    response: modelList(200, { ...envelope([sol]), has_more: true }),
  },
  {
    name: 'cursor',
    response: modelList(200, { ...envelope([sol]), next_cursor: 'next' }),
  },
  {
    name: 'range header',
    response: modelList(200, envelope([sol]), {
      'content-range': 'items 0-1/3',
    }),
  },
  {
    name: 'link to next list page',
    response: modelList(200, envelope([sol]), {
      link: '<https://api.openai.com/v1/models?after=next>; rel="next"',
    }),
  },
])(
  'does not replace the previously proven catalog on $name',
  async ({ response }) => {
    const service = 'synthetic-openai-model-authority';
    const item = service + '.meal-menu-model-catalog.v1';
    const makeStore = () =>
      createVoiceSettingsStore({
        service,
        beginSettingsMutation: () => () => {},
        beginCredentialMutation: () => () => {},
      });
    mockKeychain.items.clear();
    const store = makeStore();
    await store.setAccountKey('synthetic-account');
    const settled = jest.fn();
    const unsubscribe = store.subscribeOpenAiCatalogSettlement(settled);
    const network = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(modelList(200, envelope([validRow, sol])))
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(modelList(200, envelope([])))
      .mockRejectedValue(new Error('Unexpected synthetic request'));
    const refresh = () =>
      store.refreshMenuResponsesCatalog(
        new AbortController().signal,
        () => true,
      );
    try {
      await refresh();
      const { revision } = await store.accountStatus();
      const existing = await store.loadMenuResponsesCatalogProof(revision);
      const cached = mockKeychain.items.get(item);
      expect(existing?.isCurrent(validRow.id)).toBe(true);
      expect(settled).toHaveBeenCalledTimes(1);
      await expect(refresh()).rejects.toThrow('invalid');
      expect(settled).toHaveBeenCalledTimes(1);
      expect(existing?.isCurrent(validRow.id)).toBe(true);
      expect(mockKeychain.items.get(item)).toEqual(cached);
      expect(await makeStore().loadMenuResponsesCatalog(0)).toEqual([
        validRow.id,
        sol.id,
      ]);

      await refresh();
      expect(settled).toHaveBeenCalledTimes(2);
      expect(existing?.isCurrent(validRow.id)).toBe(false);
      expect(await makeStore().loadMenuResponsesCatalog(0)).toEqual([]);
      expect(network).toHaveBeenCalledTimes(3);
    } finally {
      unsubscribe();
      network.mockRestore();
    }
  },
);

test('well-formed unrelated IDs are valid list input, not eligible picker models', async () => {
  const fetchModels = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      modelList(
        200,
        envelope([
          validRow,
          { ...sol, shutdown_date: 'invalid-date' },
          { ...validRow, id: 'ft:gpt-6:synthetic-account' },
          { ...validRow, id: 'different_media_model' },
        ]),
      ),
    );
  try {
    await expect(
      discoverApiModels(
        new AbortController().signal,
        async () => ({ apiKey: 'synthetic-key', revision: 4 }),
        async () => true,
        (id): id is string => id === validRow.id || id === sol.id,
      ),
    ).resolves.toEqual({ revision: 4, ids: [validRow.id] });
  } finally {
    fetchModels.mockRestore();
  }
});
