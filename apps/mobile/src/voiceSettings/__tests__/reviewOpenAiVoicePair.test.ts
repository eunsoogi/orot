import type { SettingsDisclosureSummary } from '../../agent/execution/settingsDisclosureSummary';
import {
  reviewOpenAiVoicePair,
  selectOpenAiVoicePair,
} from '../reviewOpenAiVoicePair';

const catalog = {
  revision: 1,
  fresh: true,
  speechIds: ['gpt-live-1.1'],
  toolIds: ['gpt-6-sol'],
  speechModel: 'gpt-live-1.1',
  backendModel: 'gpt-6-sol',
};
test.each([
  { fresh: false },
  { revision: null },
  { speechModel: undefined },
  { backendModel: undefined },
  { backendModel: 'gpt-6-luna' },
])('does not admit a stale or incomplete choice %j', overrides => {
  expect(selectOpenAiVoicePair({ ...catalog, ...overrides })).toBeUndefined();
});

test.each(['success', 'deny', 'abort', 'change account'] as const)(
  'one voice save asks once, for the voice and the tool model together: %s',
  async scenario => {
    const pair = selectOpenAiVoicePair(catalog)!;
    const abort = new AbortController();
    let siteCurrent = true;
    const commit = jest.fn(async () => undefined);
    const review = jest.fn(async (_summary: SettingsDisclosureSummary) => {
      if (scenario === 'abort') abort.abort();
      if (scenario === 'change account') siteCurrent = false;
      return scenario !== 'deny';
    });
    const result = await reviewOpenAiVoicePair({
      pair,
      signal: abort.signal,
      current: () => siteCurrent,
      review,
      commit,
    });
    expect(review).toHaveBeenCalledTimes(1);
    const summary = review.mock.calls[0]![0];
    expect(summary).toMatchObject({
      modelId: 'gpt-6-sol',
      recipient: 'OpenAI Responses (Live)',
    });
    expect(JSON.stringify(summary)).toContain('OpenAI Live API');
    expect(JSON.stringify(summary)).toContain('gpt-live-1.1');
    expect(commit).toHaveBeenCalledTimes(scenario === 'success' ? 1 : 0);
    expect(result).toBe(scenario === 'success');
  },
);
