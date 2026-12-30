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
    test.each([
      'editUnrelatedRecord',
      'changeCitedValue',
      'deleteCitedRecord',
      'deleteUnrelatedRecord',
    ] as const)(
      'continues with the records it had read after %s',
      async change => {
        for (const inside of [false, true]) {
          const f = await pausedConversationFixture(remoteProcessing);
          try {
            if (inside) f.duringWorkflow(f[change]);
            else await f[change]();
            await f.resume();
            expect(f.calls).toHaveLength(1);
            expect(f.session().error ?? '').toBe('');
            expect(f.session().messages.at(-1)).toMatchObject({
              role: 'assistant',
              content: expect.stringContaining(answer),
            });
            await f.ask(nextQuestion);
            expect(f.calls).toHaveLength(2);
          } finally {
            f.close();
          }
        }
      },
    );

    test.each([
      'changeCitedValue',
      'deleteCitedRecord',
      'replaceReport',
    ] as const)(
      'continues a question about a daily report after %s',
      async change => {
        for (const inside of [false, true]) {
          const f = await pausedConversationFixture(remoteProcessing, true);
          try {
            if (inside) f.duringWorkflow(f[change]);
            else await f[change]();
            await f.resume();
            expect(f.calls).toHaveLength(1);
            expect(f.session().error ?? '').toBe('');
          } finally {
            f.close();
          }
        }
      },
    );

    test('needs no further read of the records', async () => {
      const f = await pausedConversationFixture(remoteProcessing);
      try {
        await f.failReads();
        await f.resume();
        expect(f.calls).toHaveLength(1);
        expect(f.session().error ?? '').toBe('');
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
