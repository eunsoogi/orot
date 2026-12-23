import type { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { PREPARED_REVIEW_GRACE_MS } from '../preparedOpeningConsent';
import { combinedPreludeApiFixture } from './combinedPreludeApiFixture';
import { composerResponsesTransport } from './composerOpeningResponses';
import { syntheticTemplateTransport } from './conversationTemplateTransportFixture';

type SyntheticTransport = ReturnType<typeof syntheticTemplateTransport>;
type AppleTransport = Extract<
  SyntheticTransport,
  { provider: AppleFoundationModelsProvider }
>;
type PlanTransport = Exclude<SyntheticTransport, AppleTransport>;

export const composerOpeningRoutes = [
  'chatgpt',
  'claude',
  'gemini',
  'apple',
  'pcc',
] as const;

/** Also the API-key OpenAI model, with its own adapter and key owner. */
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

export type ComposerOpeningReply = Readonly<{
  opening: string;
  review: 'ALLOW' | 'DENY';
  finalText: string;
  urgency: 'urgent' | 'not-urgent';
  beforeVerdict?: () => Promise<void>;
  /** Runs while the combined request is in flight. */
  duringChoice?: () => Promise<void>;
}>;
export type ComposerOpeningTurn = ReturnType<typeof composerOpeningRoute>;

/** The synthetic endpoint of one turn for a model that a person can select. */
export function composerOpeningRoute(
  route: ComposerOpeningRoute,
  reply: ComposerOpeningReply,
) {
  let choosing = true;
  const beforeReply = async () => {
    if (choosing) await reply.duringChoice?.();
    choosing = false;
  };
  const synthetic = <T extends 'apple' | 'pcc' | 'chatgpt'>(adapter: T) =>
    syntheticTemplateTransport(
      adapter,
      'ordinary',
      () => {},
      beforeReply,
      reply,
    );
  switch (route) {
    case 'apple':
    case 'pcc':
      return {
        kind: 'apple' as const,
        pcc: route === 'pcc',
        transport: synthetic(route) as AppleTransport,
      };
    case 'chatgpt':
      return {
        kind: 'plan' as const,
        transport: synthetic(route) as PlanTransport,
      };
    case 'openai':
      return {
        kind: 'responses' as const,
        transport: composerResponsesTransport(reply, beforeReply),
      };
    default:
      return {
        kind: 'api-key' as const,
        transport: combinedPreludeApiFixture(
          route,
          reply.opening,
          reply.review,
          reply.finalText,
          reply.urgency,
          reply.beforeVerdict,
          beforeReply,
        ),
      };
  }
}
