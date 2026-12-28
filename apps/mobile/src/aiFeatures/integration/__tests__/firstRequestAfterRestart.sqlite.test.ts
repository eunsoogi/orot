import '../testSupport/remoteConversationKeychain';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import { selectableModels } from '../testSupport/closedAnswerRoutes';
import {
  blocksIn,
  earlierIn,
  restartedConversation,
} from '../testSupport/restartedConversation';

const claims = ['합성 요약 문장입니다.', '두 번째 문장입니다.'];

test.each(selectableModels)(
  '%s: the first request after a restart holds the summary and no turn of the 200 before it',
  model =>
    withPromptCheckpointFile(async path => {
      const app = await restartedConversation(path, model, 200);
      try {
        expect(await app.publish(claims, 'turn-200')).toBe(true);
        // The same process: every earlier turn still belongs to the session.
        const before = await app.ask();
        expect(earlierIn(before.sent[0]!).length).toBeGreaterThan(0);
        expect(blocksIn(before.sent[0]!)).toEqual([]);

        await app.restart();
        const { outcome, sent } = await app.ask();
        expect(outcome).toMatchObject({ status: 'answer' });
        expect(earlierIn(sent.join())).toEqual([]);
        expect(sent[0]).toContain('고마워요.');
        expect(blocksIn(sent[0]!)).toEqual([
          JSON.stringify({
            notice:
              'An AI wrote this summary of earlier sessions. It is not a verified medical fact.',
            summary: claims,
          }),
        ]);

        // The next turn of this session travels with it, the earlier ones do not.
        await app.save();
        expect(earlierIn((await app.ask()).sent[0]!)).toEqual([
          '이전질문201끝',
          '이전답변201끝',
        ]);
      } finally {
        app.close();
      }
    }),
  120_000,
);
