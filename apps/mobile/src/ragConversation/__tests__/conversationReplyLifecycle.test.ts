import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { reportRoutes } from '../../aiFeatures/integration/testSupport/reportRoutes';
import {
  answers,
  goodReply,
  runLimitedTurn,
} from '../testSupport/limitedReplyRun';

connectResponsesAccount();

test.each(
  reportRoutes.flatMap(route => answers.map(kind => [route, kind] as const)),
)(
  '%s (%s) accepts a complete reply beyond the former application size threshold without retry',
  async (route, kind) => {
    const envelope = JSON.parse(goodReply(kind));
    const answer = (
      '합성 답변이에요. ' + '설명을 이어갑니다. '.repeat(300)
    ).trim();
    envelope.value.answer = answer;
    const turn = await runLimitedTurn(route, kind, [JSON.stringify(envelope)], {
      contextWindowTokens: 8192,
    });
    expect(turn.outcome).toMatchObject({
      status: 'answer',
      answer:
        kind === 'after a lookup'
          ? answer + '\n\n원문 기록 당시의 내용을 바탕으로 한 답변이에요.'
          : answer,
    });
    expect(turn.asked).toHaveLength(1);
    expect(turn.search).toHaveBeenCalledTimes(turn.before);
    expect(turn.bodies).toHaveLength(turn.before + 1);
    if (kind === 'after a lookup')
      expect(turn.outcome).toMatchObject({
        citations: expect.arrayContaining([
          expect.objectContaining({ evidenceId: 'evidence' }),
        ]),
      });
    const body = JSON.parse(turn.asked[0]!);
    if (route === 'anthropic-api') expect(body.max_tokens).toBe(23_456);
    else {
      expect(turn.asked[0]).not.toMatch(
        /"(?:max_tokens|maxOutputTokens|max_output_tokens)":/u,
      );
    }
  },
);
