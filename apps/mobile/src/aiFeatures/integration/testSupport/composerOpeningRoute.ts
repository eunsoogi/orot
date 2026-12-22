import { APPLE_PCC_MODEL_ID } from '../../../providers/selection/privateCloudCompute';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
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

/** One selectable model per shipping adapter, over a synthetic transport. */
export function composerOpeningRoute(
  route: (typeof composerOpeningRoutes)[number],
  reply: Readonly<{
    opening: string;
    review: 'ALLOW' | 'DENY';
    finalText: string;
    urgency: 'urgent' | 'not-urgent';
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
