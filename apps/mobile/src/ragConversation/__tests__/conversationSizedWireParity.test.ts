import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { reportRoutes } from '../../aiFeatures/integration/testSupport/reportRoutes';
import { goodReply, runLimitedTurn } from '../testSupport/limitedReplyRun';

connectResponsesAccount();

test.each(reportRoutes)(
  '%s leaves declarations out of actual sized final wire, keeping checked lookup input',
  async route => {
    const result = await runLimitedTurn(
      route,
      'after a lookup',
      [goodReply('after a lookup')],
      {
        contextWindowTokens: 4096,
      },
    );
    expect(result.outcome.status).toBe('answer');
    expect(result.search).toHaveBeenCalledTimes(1);
    expect(result.bodies).toHaveLength(2);
    const first = JSON.parse(result.bodies[0]!);
    const final = JSON.parse(result.bodies[1]!);
    expect(first.tools?.length).toBeGreaterThan(0);
    expect(final.tools).toBeUndefined();
    expect(result.bodies[1]).toContain('evidence');
    expect(result.bodies[1]).toContain('final answer step without tools');
  },
);
