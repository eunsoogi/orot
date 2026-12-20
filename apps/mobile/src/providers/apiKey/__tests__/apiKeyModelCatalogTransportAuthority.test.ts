import { fetchApiHttpTransport } from '../apiKeyHttp';
import { loadApiKeyModelCatalog } from '../apiKeyModelCatalog';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { syntheticAnthropicModel } from '../testSupport/syntheticApiHttp';

const vendors = ['anthropic-api', 'gemini-api'] as const;
type Vendor = (typeof vendors)[number];

function body(vendor: Vendor, next: boolean) {
  return vendor === 'anthropic-api'
    ? {
        data: [syntheticAnthropicModel('claude-synthetic')],
        has_more: next,
        ...(next ? { last_id: 'claude-synthetic' } : {}),
      }
    : {
        models: [
          {
            name: 'models/gemini-4-carbon',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
        ...(next ? { nextPageToken: 'real-body-token' } : {}),
      };
}

const untrustedLink = '<https://ignored.invalid/do-not-follow>; rel="next"';
const cases = vendors.flatMap(vendor => [
  {
    vendor,
    scenario: 'range',
    headers: { 'content-range': 'items 0-1/7' },
    next: false,
    settled: false,
  },
  {
    vendor,
    scenario: 'link without body cursor',
    headers: { link: untrustedLink },
    next: false,
    settled: false,
  },
  {
    vendor,
    scenario: 'list of relations with next',
    headers: {
      link: '<https://ignored.invalid/do-not-follow>; rel="previous NEXT"',
    },
    next: false,
    settled: false,
  },
  {
    vendor,
    scenario: 'unrelated link relation and quoted title',
    headers: {
      link: '<https://ignored.invalid/author>; title="article ; rel=next"; rel="next-page-help"',
    },
    next: false,
    settled: true,
  },
  {
    vendor,
    scenario: 'valid body cursor with link',
    headers: { link: untrustedLink },
    next: true,
    settled: true,
  },
]);

test.each(cases)(
  '$vendor treats $scenario as documented list authority',
  async ({ vendor, headers, next, settled }) => {
    const descriptor = apiKeyProviderDescriptor(vendor)!;
    const response = (
      url: string,
      paginator: boolean,
      fields: Record<string, string | undefined>,
    ) =>
      ({
        status: 200,
        url,
        headers: { get: (name: string) => fields[name] ?? null },
        json: async () => body(vendor, paginator),
      }) as Response;
    let requests = 0;
    const network = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async address => {
        const url = String(address);
        if (++requests === 1) return response(url, next, headers);
        if (requests === 2 && next) return response(url, false, {});
        throw new Error('Unexpected synthetic account request');
      });
    try {
      const catalog = await loadApiKeyModelCatalog(
        descriptor,
        'inert-synthetic-key',
        { requireComplete: true },
      );
      if (settled) {
        expect(catalog).toMatchObject({ ok: true });
        if (next)
          expect(String(network.mock.calls[1]?.[0])).toContain(
            vendor === 'anthropic-api'
              ? 'after_id=claude-synthetic'
              : 'pageToken=real-body-token',
          );
      } else expect(catalog).toEqual({ ok: false, kind: 'malformed' });
      expect(network).toHaveBeenCalledTimes(next ? 2 : 1);
      expect(
        network.mock.calls.every(
          ([address]) => !String(address).includes('ignored.invalid'),
        ),
      ).toBe(true);
    } finally {
      network.mockRestore();
    }
  },
);

test('ordinary transport returns its previous shape without reading list-specific headers', async () => {
  const get = jest.fn(() => 'items 0-1/7');
  const network = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    status: 200,
    url: 'https://api.anthropic.com/v1/messages',
    headers: { get },
    json: async () => ({ type: 'message' }),
  } as unknown as Response);
  try {
    expect(
      await fetchApiHttpTransport({
        method: 'POST',
        url: 'https://api.anthropic.com/v1/messages',
        headers: {},
      }),
    ).toEqual({ status: 200, json: { type: 'message' } });
    expect(get).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
  }
});
