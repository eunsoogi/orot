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
  reply: ExternalReply,
  silent?: SilentPoint,
) {
  const remote = route !== 'on-device';
  return {
    ...(isAppleRoute(route)
      ? appleModel(route, reply, silent)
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
  silent?: SilentPoint,
) {
  const bodies: string[] = [];
  const answer = (request: LanguageModelRequest) => {
    const body = JSON.stringify(request);
    const next = reply(body, bodies.push(body) - 1);
    return typeof next === 'string'
      ? { text: next, toolCalls: [], finishReason: 'complete' as const }
      : { text: '', toolCalls: [next], finishReason: 'tool_calls' as const };
  };
  const cancel = jest.fn();
  const provider = new AppleFoundationModelsProvider(
    {
      getAvailability: async () => ({ status: 'available' }),
      async generate(request) {
        const response = answer(request);
        if (silent) await staySilent(silent, silent);
        return response;
      },
      async *stream(request): AsyncGenerator<AppleNativeStreamPacket> {
        const response = answer(request);
        await staySilent(silent, 'first');
        if (silent === 'middle' && response.text) {
          const middle = Math.ceil(response.text.length / 2);
          yield { type: 'snapshot', text: response.text.slice(0, middle) };
          await staySilent(silent, 'middle');
        }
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
    cancelled: () => cancel.mock.calls.length,
  };
}
