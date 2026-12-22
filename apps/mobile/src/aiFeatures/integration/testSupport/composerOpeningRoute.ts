import { APPLE_PCC_MODEL_ID } from '../../../providers/selection/privateCloudCompute';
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

export const composerOpeningCases = composerOpeningRoutes.flatMap(route =>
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
  route: (typeof composerOpeningRoutes)[number],
  reply: Readonly<{
    opening: string;
    review: 'ALLOW' | 'DENY';
    finalText: string;
    urgency: 'urgent' | 'not-urgent';
    beforeVerdict?: () => Promise<void>;
  }>,
) {
  const native = route === 'apple' || route === 'pcc';
  const transport =
    native || route === 'chatgpt'
      ? syntheticTemplateTransport(
          route,
          'ordinary',
          () => {},
          undefined,
          reply,
        )
      : combinedPreludeApiFixture(
          route,
          reply.opening,
          reply.review,
          reply.finalText,
          reply.urgency,
          reply.beforeVerdict,
        );
  const { provider } = transport;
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
  return { transport, option, modelId };
}
