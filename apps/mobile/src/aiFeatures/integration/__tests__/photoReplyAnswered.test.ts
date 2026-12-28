import { photoSelection } from '../../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { appleImageInputFixture } from '../../../providers/apple/testSupport/appleImageInputFixture';
import { resolveFeaturePhotoInput } from '../featurePhotoInput';
import type { SelectedAiResolution } from '../provider';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../testSupport/directPhotoSendFixture';

/**
 * Every adapter tells an error the service replied with from a request that never got a
 * reply, so an interrupted feature repeats only the second kind. Synthetic failures only.
 */
type Failing = 'replied' | 'empty' | 'no reply';
const apiKey = (id: 'anthropic-api' | 'gemini-api') => (failing: Failing) =>
  photoSelection(
    id,
    failing === 'no reply'
      ? 'offline'
      : { status: failing === 'empty' ? 200 : 503, json: {} },
  ).selected;
const apple =
  (route: 'onDevice' | 'privateCloud', cut: string) => (failing: Failing) =>
    appleImageInputFixture({
      reply: async () => {
        if (failing === 'empty') return { text: ' ' };
        throw Object.assign(new Error('synthetic'), {
          code: failing === 'replied' ? 'CONTEXT_LIMIT_EXCEEDED' : cut,
        });
      },
    })[route];
const adapters: Record<string, (failing: Failing) => SelectedAiResolution> = {
  'ChatGPT Plan': failing =>
    setupPhotoSend({
      modelId: 'gpt-6.2-sol',
      ...(failing === 'empty'
        ? { reply: () => ' ' }
        : {
            failure:
              failing === 'replied'
                ? { kind: 'provider', httpStatusCode: 503 }
                : { kind: 'interrupted' },
          }),
    }).input.selected,
  'Claude API': apiKey('anthropic-api'),
  'Gemini API': apiKey('gemini-api'),
  'Apple on-device': apple('onDevice', 'GENERATION_FAILED'),
  'Apple Private Cloud Compute': apple(
    'privateCloud',
    'PCC_NETWORK_UNAVAILABLE',
  ),
};

describe.each(Object.keys(adapters))('%s', name => {
  test.each<Failing>(['replied', 'empty', 'no reply'])('%s', async failing => {
    const input = await resolveFeaturePhotoInput(adapters[name]!(failing));
    if (input.status !== 'supported') throw new Error(input.status);
    const reply = await input.send({
      jpegBase64s: [syntheticDirectJPEG],
      prompt: '메뉴 이름만',
      signal: new AbortController().signal,
      isCurrent: () => true,
    });
    expect(reply).toEqual({
      status: 'failed',
      reason: 'unavailable',
      ...(failing === 'no reply' ? {} : { answered: true }),
      // The Apple 'replied' fixture throws the exact native context-limit tag.
      ...(failing === 'replied' &&
      (name === 'Apple on-device' || name === 'Apple Private Cloud Compute')
        ? { providerErrorCode: 'context_limit' }
        : {}),
    });
  });
});

test.each([
  ['onDevice', 'CONTEXT_LIMIT_EXCEEDED'],
  ['onDevice', 'INCOMPLETE_REPLY'],
  ['privateCloud', 'CONTEXT_LIMIT_EXCEEDED'],
  ['privateCloud', 'INCOMPLETE_REPLY'],
] as const)(
  '%s keeps generic answered/unavailable recovery with one dispatch for %s',
  async (route, code) => {
    const fixture = appleImageInputFixture({
      reply: async () => {
        throw Object.assign(new Error('synthetic'), { code });
      },
    });
    const input = await resolveFeaturePhotoInput(fixture[route]);
    if (input.status !== 'supported') throw new Error(input.status);
    await expect(
      input.send({
        jpegBase64s: [syntheticDirectJPEG],
        prompt: '메뉴 이름만',
        signal: new AbortController().signal,
        isCurrent: () => true,
      }),
    ).resolves.toEqual({
      status: 'failed',
      reason: 'unavailable',
      answered: true,
      ...(code === 'CONTEXT_LIMIT_EXCEEDED'
        ? { providerErrorCode: 'context_limit' }
        : {}),
    });
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.native.analyzeImages).toHaveBeenCalledTimes(1);
    expect(fixture.native.cancel).not.toHaveBeenCalled();
  },
);
