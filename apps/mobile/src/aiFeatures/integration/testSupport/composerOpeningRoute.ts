import type { LanguageModelProvider } from '@orot/model-runtime';
import { APPLE_PCC_MODEL_ID } from '../../../providers/selection/privateCloudCompute';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../../../providers/openAiResponses/openAiResponsesIdentity';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import { PREPARED_REVIEW_GRACE_MS } from '../preparedOpeningConsent';
import { combinedPreludeApiFixture } from './combinedPreludeApiFixture';
import { syntheticTemplateTransport } from './conversationTemplateTransportFixture';
import { apple } from './featureServiceFixtures';

export const composerOpeningRoutes = [
  'chatgpt',
  'claude',
  'gemini',
  'apple',
  'pcc',
] as const;

/** Also the API-key OpenAI model, over the same synthetic Responses protocol. */
export type ComposerOpeningRoute =
  (typeof composerOpeningRoutes)[number] | 'openai';

export const composerOpeningCases = [
  ...composerOpeningRoutes,
  'openai' as const,
].flatMap(route =>
  (['ALLOW', 'DENY', 'urgent', 'late'] as const).map(
    outcome => [route, outcome] as const,
  ),
);

/** Holds the limit of the review wait, so that a test decides when it is reached. */
export function holdReviewLimit() {
  const reached: (() => void)[] = [];
  const real = globalThis.setTimeout;
  // A plain function: a mocked one makes the test renderer assume fake timers.
  const held = (callback: () => void, ms?: number, ...rest: []) =>
    ms === PREPARED_REVIEW_GRACE_MS
      ? reached.push(callback)
      : real(callback, ms, ...rest);
  globalThis.setTimeout = held as unknown as typeof setTimeout;
  return {
    reach: () => reached.splice(0).forEach(callback => callback()),
    restore: () => {
      globalThis.setTimeout = real;
    },
  };
}

/** One selectable model per shipping adapter, over a synthetic transport. */
export function composerOpeningRoute(
  route: ComposerOpeningRoute,
  reply: Readonly<{
    opening: string;
    review: 'ALLOW' | 'DENY';
    finalText: string;
    urgency: 'urgent' | 'not-urgent';
    beforeVerdict?: () => Promise<void>;
    /** Runs while the combined request is in flight. */
    duringChoice?: () => Promise<void>;
  }>,
) {
  let choosing = true;
  const beforeReply = async () => {
    if (choosing) await reply.duringChoice?.();
    choosing = false;
  };
  const native = route === 'apple' || route === 'pcc';
  const transport =
    route !== 'claude' && route !== 'gemini'
      ? syntheticTemplateTransport(
          route === 'openai' ? 'chatgpt' : route,
          'ordinary',
          () => {},
          beforeReply,
          reply,
        )
      : combinedPreludeApiFixture(
          route,
          reply.opening,
          reply.review,
          reply.finalText,
          reply.urgency,
          reply.beforeVerdict,
          beforeReply,
        );
  const made: LanguageModelProvider = transport.provider;
  const provider =
    route === 'openai' ? { ...made, id: OPENAI_RESPONSES_PROVIDER_ID } : made;
  const modelId =
    route === 'apple'
      ? apple.modelId
      : route === 'pcc'
        ? APPLE_PCC_MODEL_ID
        : 'selected-model';
  const option: ProviderSelectionOption = {
    ...(native ? apple : {}),
    provider,
    modelId,
    displayName: provider.displayName,
    privacyBoundary:
      route === 'apple' ? 'on-device' : 'selected-context-remote',
    availability: { status: 'available' },
  };
  return { transport, provider, option, modelId };
}
