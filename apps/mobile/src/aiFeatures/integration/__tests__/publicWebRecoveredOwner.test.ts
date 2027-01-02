import { ExternalReadOutcomeUnknownError } from '@orot/agent-runtime';
import { conversationExternalEvidence } from '../../../conversationTools/conversationExternalEvidence';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';

test.each(['false', 'throw'] as const)(
  'recovered owner %s before outbound provider call is not an unknown dispatch',
  async mode => {
    const f = publicEvidenceFixture();
    const owner = jest.fn(async () => {
      if (mode === 'throw') throw new Error('synthetic preflight read failure');
      return false;
    });
    const external = conversationExternalEvidence({
      selected: f.selected,
      consent: f.consent,
      queryConsent: { authorize: jest.fn(), invalidate: jest.fn() } as never,
      externalEvidence: { search: jest.fn() } as never,
      loadLocalData: async () => ({}) as never,
      researchInputs: {
        capture: jest.fn(),
        revalidate: jest.fn(async () => true),
        recordResearch: jest.fn(),
      } as never,
      owner,
    });
    const result = await external.tools
      .find(tool => tool.id === 'public-web-search')!
      .search(f.request)
      .catch(error => error);
    expect(result).toBeInstanceOf(Error);
    expect(result).not.toBeInstanceOf(ExternalReadOutcomeUnknownError);
    expect(f.search).not.toHaveBeenCalled();
    expect(owner).toHaveBeenCalledTimes(1);
  },
);

test('key-search unavailable observation resets after a later returned success', async () => {
  const f = publicEvidenceFixture();
  const selected = {
    ...f.selected,
    provider: { ...f.selected.provider, id: 'anthropic-api' },
  };
  f.search.mockResolvedValueOnce({
    ok: false,
    error: {
      code: 'unsupported_capability',
      message: 'synthetic',
      retryable: false,
    },
  });
  const external = conversationExternalEvidence({
    selected,
    consent: f.consent,
    queryConsent: { authorize: jest.fn(), invalidate: jest.fn() } as never,
    externalEvidence: { search: jest.fn() } as never,
    loadLocalData: async () => ({}) as never,
    researchInputs: {
      capture: jest.fn(),
      revalidate: jest.fn(async () => true),
      recordResearch: jest.fn(),
    } as never,
  });
  const tool = external.tools.find(item => item.id === 'public-web-search')!;
  await tool.search(f.request);
  expect(external.keySearchUnavailable).toBe(true);
  await tool.search({ ...f.request, operationKey: 'tool-3' });
  expect(external.keySearchUnavailable).toBe(false);
  expect(f.search).toHaveBeenCalledTimes(2);
});
