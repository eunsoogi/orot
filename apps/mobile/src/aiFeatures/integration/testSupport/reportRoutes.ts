import type { LanguageModelRequest } from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  type AppleNativeStreamPacket,
} from '@orot/provider-apple';
import {
  createExternalProvider,
  externalProviders,
  type ExternalProvider,
  type ExternalReply,
} from './externalProviderAdapters';
import { isCut, orCut } from './cutReply';
import { hiddenBlankReply } from './hiddenBlankReply';
import { pendingAppleCalls } from './pendingAppleCalls';
import { staySilent, type SilentPoint } from './silentReply';

const appleRoutes = ['on-device', 'private-cloud-compute'] as const;
/** Every model a person can choose for a report. */
export const reportRoutes = [...externalProviders, ...appleRoutes] as const;
export type AppleReportRoute = (typeof appleRoutes)[number];
export type ReportRoute = ExternalProvider | AppleReportRoute;

export const isAppleRoute = (route: ReportRoute): route is AppleReportRoute =>
  appleRoutes.some(apple => apple === route);

/** One selected model behind its real adapter. The transport is synthetic. */
export async function createReportModel(
  route: ReportRoute,
  script: ExternalReply,
  silent?: SilentPoint,
  /** The Apple SDK counts output tokens from version 27.0 only. */
  countsTokens = true,
) {
  const remote = route !== 'on-device';
  const reply: ExternalReply = (body, index) =>
    orCut(body, script(body, index));
  return {
    /** Native tool calls that nothing has answered or ended. */
    pendingCalls: () => 0,
    ...(isAppleRoute(route)
      ? appleModel(route, reply, silent, countsTokens)
      : await createExternalProvider(route, reply, silent)),
    remote,
    /** Approvals asked for `requests` requests: the device model needs none. */
    approvals: (requests: number) => (remote ? requests : 0),
  };
}
export type ReportModel = Awaited<ReturnType<typeof createReportModel>>;

function appleModel(
  route: AppleReportRoute,
  reply: ExternalReply,
  silent: SilentPoint | undefined,
  countsTokens: boolean,
) {
  const bodies: string[] = [];
  const answer = (request: LanguageModelRequest) => {
    const body = JSON.stringify(request);
    const next = reply(body, bodies.push(body) - 1);
    if (isCut(next))
      return {
        text: next.text,
        toolCalls: [],
        finishReason: 'complete' as const,
        error: {
          code:
            next.cut === 'output'
              ? 'INCOMPLETE_REPLY'
              : 'CONTEXT_LIMIT_EXCEEDED',
          message: 'private',
        },
      };
    return typeof next === 'string'
      ? {
          text: next,
          toolCalls: [],
          finishReason: 'complete' as const,
          ...hiddenBlankReply(next, request.maxOutputTokens, countsTokens),
        }
      : { text: '', toolCalls: [next], finishReason: 'tool_calls' as const };
  };
  const calls = pendingAppleCalls(route === 'private-cloud-compute');
  const cancel = jest.fn(calls.cancel);
  const provider = new AppleFoundationModelsProvider(
    {
      getAvailability: async () => ({
        status: 'available',
        ...(route === 'on-device'
          ? { contextWindowTokens: 8192, nativeContextAdmission: true }
          : {}),
      }),
      async generate(request, requestId, _window, session) {
        const call = calls.begin(request, requestId, session === 'repeat');
        const response = answer(request);
        if (response.error)
          throw Object.assign(
            new Error(response.error.message),
            response.error,
          );
        if (silent) await call.wait(staySilent(silent, silent));
        call.end(response);
        return response;
      },
      async *stream(
        request,
        requestId,
        _window,
        session,
      ): AsyncGenerator<AppleNativeStreamPacket> {
        const call = calls.begin(request, requestId, session === 'repeat');
        const response = answer(request);
        if (response.error) {
          yield { type: 'snapshot', text: response.text };
          yield { type: 'error', ...response.error };
          return;
        }
        await call.wait(staySilent(silent, 'first'));
        if (silent === 'middle' && response.text) {
          const middle = Math.ceil(response.text.length / 2);
          yield { type: 'snapshot', text: response.text.slice(0, middle) };
          await call.wait(staySilent(silent, 'middle'));
        }
        call.end(response);
        yield { type: 'completed', response };
      },
      cancel,
    },
    route,
  );
  return {
    provider,
    modelId: 'synthetic-apple',
    bodies,
    pendingCalls: calls.held,
    cancelled: () => cancel.mock.calls.length,
  };
}
