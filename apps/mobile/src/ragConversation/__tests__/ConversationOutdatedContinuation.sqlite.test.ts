import { getRagConversationFailureCopy } from '../copy';
import {
  pausedAnswer as answer,
  pausedConversationFixture,
} from '../testSupport/pausedConversationFixture';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
}));

const nextQuestion = '이전 측정값 요약을 한 문장으로 정리해 줘.';

describe.each([
  { place: 'on-device', remoteProcessing: false },
  { place: 'cloud', remoteProcessing: true },
])(
  'an answer waiting for a decision ($place model)',
  ({ remoteProcessing }) => {
    test('ends with the outdated message after any stored record changed, then answers a new question', async () => {
      const f = await pausedConversationFixture(remoteProcessing);
      try {
        expect(f.calls).toHaveLength(0);
        await f.editUnrelatedRecord();
        expect(
          (
            await f.database.execute(
              'SELECT DISTINCT status FROM conversation_operation_journal',
            )
          ).rows,
        ).toEqual([{ status: 'invalidated' }]);

        await f.resume();

        expect(f.calls).toHaveLength(0);
        expect(f.session().error).toBe(
          getRagConversationFailureCopy('stale_evidence'),
        );
        expect(await f.checkpointsSincePause()).toBe(1);

        await f.ask(nextQuestion);
        expect(f.calls).toHaveLength(1);
        expect(f.session().messages.at(-1)).toMatchObject({
          role: 'assistant',
          content: expect.stringContaining(answer),
        });
      } finally {
        f.close();
      }
    });

    // The evidence check before the graph refuses these, so no checkpoint is added.
    test.each([
      'changeCitedValue',
      'deleteCitedRecord',
      'deleteUnrelatedRecord',
    ] as const)(
      'says that the records changed after %s, without a model call',
      async change => {
        const f = await pausedConversationFixture(remoteProcessing);
        try {
          await f[change]();
          await f.resume();
          expect(f.calls).toHaveLength(0);
          expect(f.session().error).toBe(
            getRagConversationFailureCopy('stale_evidence'),
          );
          expect(await f.checkpointsSincePause()).toBe(0);
          await f.ask(nextQuestion);
          expect(f.session().messages).toContainEqual(
            expect.objectContaining({ role: 'user', content: nextQuestion }),
          );
        } finally {
          f.close();
        }
      },
    );

    test.each([
      ['changeCitedValue', 'stale_evidence'],
      ['deleteCitedRecord', 'stale_evidence'],
      ['failReads', 'unavailable'],
    ] as const)(
      'after %s inside the workflow, the answer ends as %s',
      async (change, kind) => {
        const f = await pausedConversationFixture(remoteProcessing);
        try {
          f.duringWorkflow(f[change]);
          await f.resume();
          expect(f.calls).toHaveLength(0);
          expect(await f.claims()).toBe(1);
          expect(f.session().error).toBe(getRagConversationFailureCopy(kind));
        } finally {
          f.close();
        }
      },
    );

    // The final check of the report refuses the turn too, and names the same reason.
    test.each([
      ['changeCitedValue', 'stale_evidence'],
      ['deleteCitedRecord', 'stale_evidence'],
      ['replaceReport', 'stale_evidence'],
      ['failReads', 'retrieval_failed'],
    ] as const)(
      'after %s, a question about a daily report ends as %s',
      async (change, kind) => {
        for (const inside of [false, true]) {
          const f = await pausedConversationFixture(remoteProcessing, true);
          try {
            if (inside) f.duringWorkflow(f[change]);
            else await f[change]();
            await f.resume();
            expect(f.calls).toHaveLength(0);
            expect(f.session().error).toBe(getRagConversationFailureCopy(kind));
          } finally {
            f.close();
          }
        }
      },
    );

    test('does not say that records changed when they could not be read', async () => {
      const f = await pausedConversationFixture(remoteProcessing);
      try {
        await f.failReads();
        await f.resume();
        expect(f.calls).toHaveLength(0);
        expect(f.session().error).toBe(
          getRagConversationFailureCopy('unavailable'),
        );
        expect(await f.checkpointsSincePause()).toBe(0);
      } finally {
        f.close();
      }
    });

    test('continues once when nothing changed', async () => {
      const f = await pausedConversationFixture(remoteProcessing);
      try {
        await f.resume();
        expect(f.calls).toHaveLength(1);
        expect(f.session().messages.at(-1)).toMatchObject({
          role: 'assistant',
          content: expect.stringContaining(answer),
        });
      } finally {
        f.close();
      }
    });
  },
);
