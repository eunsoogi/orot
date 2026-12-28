import type { LanguageModelMessage, LanguageModelRequest } from '@orot/model-runtime';
import { fitOverflowingNativeReads } from '../src/multiAgent/fitOverflowingNativeReads';
import { fitsKnownTaskCapacity } from '../src/multiAgent/providerReportOutput';
import { withNativeTools } from '../src/multiAgent/scopedToolOffers';

jest.mock('../src/multiAgent/providerReportOutput', () => ({
  fitsKnownTaskCapacity: jest.fn(),
}));
jest.mock('../src/multiAgent/scopedToolOffers', () => ({ withNativeTools: jest.fn() }));

const fits = jest.mocked(fitsKnownTaskCapacity);
const build = jest.mocked(withNativeTools);
type Args = Parameters<typeof fitOverflowingNativeReads>;

const read = (id: string): LanguageModelMessage[] => [
  { role: 'assistant', content: '', toolCalls: [{ id, name: 'read', arguments: {} }] },
  { role: 'tool', toolCallId: id, result: { evidenceIds: ['e1'] } },
];
const request: LanguageModelRequest = { messages: [{ role: 'user', content: 'report' }] };
const messages = [...request.messages, ...read('first-long-id'), ...read('last-long-id')];
const offered: LanguageModelRequest = {
  messages,
  tools: [{ name: 'read', description: 'Read', inputSchema: { type: 'object' } }],
  toolChoice: 'auto',
};
const closed: LanguageModelRequest = { messages };

function run({
  remote = false,
  journal = false,
  toolCalls = 2,
  evidence = 1,
  wire = offered,
} = {}) {
  const context = {
    options: {
      task: { nativeEvidenceProgress: 'until_unchanged' },
      execution: { remoteProcessing: remote },
      ...(journal && { operationJournal: {} }),
    },
    currentEvidence: { items: Array(evidence).fill({}) },
  } as unknown as Args[0];
  const state = { toolCalls, budget: {} } as unknown as Args[1];
  return fitOverflowingNativeReads(context, state, request, wire);
}
const ids = (wire: LanguageModelRequest) =>
  wire.messages.flatMap((message) => (message.role === 'tool' ? [message.toolCallId] : []));

beforeEach(() => {
  fits.mockReset();
  build.mockReset().mockReturnValue(closed);
});

test.each([false, true])('a request that fits is sent exactly (remote = %s)', async (remote) => {
  fits.mockResolvedValue(true);
  await expect(run({ remote })).resolves.toBe(offered);
  expect(build).not.toHaveBeenCalled();
});

test.each([false, true])('shortened receipts keep reads open (remote = %s)', async (remote) => {
  fits.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const sent = await run({ remote });
  expect(sent.tools).toEqual(offered.tools);
  expect(ids(sent)).toEqual(['h0', 'last-long-id']);
  expect(build).not.toHaveBeenCalled();
});

test('closes reads when shortened receipts still do not fit', async () => {
  fits.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const sent = await run();
  expect(sent.tools).toBeUndefined();
  expect(ids(sent)).toEqual(['h0', 'last-long-id']);
  expect(build).toHaveBeenCalledWith(expect.anything(), expect.anything(), request, false, true);
});

test.each([false, true])(
  'an opening request drops optional reads that do not fit (remote = %s)',
  async (remote) => {
    fits.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    build.mockReturnValue(request);
    const wire = { ...offered, messages: request.messages };
    await expect(run({ remote, toolCalls: 0, wire })).resolves.toEqual(request);
  },
);

test('leaves capacity to the provider when no form fits', async () => {
  fits.mockResolvedValue(false);
  await expect(run()).resolves.toBe(offered);
});

test('a journaled request keeps its exact receipts', async () => {
  fits.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(ids(await run({ journal: true }))).toEqual(['first-long-id', 'last-long-id']);
});

test.each([
  ['no current evidence', { evidence: 0 }],
  ['a required read', { wire: { ...offered, toolChoice: 'required' as const } }],
])('does not change an offer with %s', async (_, options) => {
  await expect(run(options)).resolves.toBe(options.wire ?? offered);
  expect(fits).not.toHaveBeenCalled();
});
