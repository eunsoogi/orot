import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import {
  createReportModel,
  reportRoutes,
} from '../../aiFeatures/integration/testSupport/reportRoutes';

connectResponsesAccount();

/** Names of declared values that would end a reply by time. */
function timeLimits(declared: object): string[] {
  return Object.entries(declared).flatMap(([name, value]) => [
    ...(/ms$|seconds$|timeout|watchdog|deadline|stall|silence/i.test(name)
      ? [name]
      : []),
    ...(value && typeof value === 'object' ? timeLimits(value) : []),
  ]);
}

test.each(reportRoutes)('%s declares no time limit', async route => {
  const { provider } = await createReportModel(route, () => '');
  expect(timeLimits(provider.capabilities)).toEqual([]);
  expect(
    timeLimits({
      ...provider.capabilities,
      reply: { firstProgressMs: 120_000 },
    }),
  ).toEqual(['firstProgressMs']);
});
