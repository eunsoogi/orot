import { conversationImageInstruction } from '../conversationImageObservations';
import {
  firstJPEG,
  secondJPEG,
  photoId,
} from '../testSupport/conversationPhotoAnalysisFixture';
import { conversationPhotoReplyRoutes } from '../testSupport/conversationPhotoRouteFixture';

const many = '["손등의 붉은 부위","팔의 푸른 자국"]';
const one = '["손등의 붉은 부위"]';
const around = 'synthetic surrounding prose that must never become evidence';
const kinds = ['daily_report', 'visit_questions', 'possibilities'] as const;

describe.each(Object.entries(conversationPhotoReplyRoutes))(
  '%s',
  (_, route) => {
    test.each(
      kinds.flatMap(kind => [
        { kind, form: 'bare' as const },
        { kind, form: 'described and fenced' as const },
      ]),
    )(
      '$kind: $form reply keeps exact photo observations, not surrounding content',
      async ({ kind, form }) => {
        const wrapped = form !== 'bare';
        const { f, submissions } = await route(
          wrapped ? `${around}\n\n${many}` : many,
          wrapped ? `\`\`\`json\n${one}\n\`\`\`\n${around}` : one,
        );
        try {
          await f.add('1', [firstJPEG, secondJPEG]);
          await f.add('2', [firstJPEG]);
          expect(await f.run({ target: { kind, mode: 'new' } })).toBe(true);
          expect(submissions()).toEqual(
            [[firstJPEG, secondJPEG], [firstJPEG]].map(images => ({
              prompt: conversationImageInstruction(kind),
              images,
              format: false,
            })),
          );
          expect(f.generate.mock.calls[0]![0]).toEqual([
            { id: 'image-1', visualObservation: '손등의 붉은 부위' },
            { id: 'image-2', visualObservation: '팔의 푸른 자국' },
            { id: 'image-3', visualObservation: '손등의 붉은 부위' },
          ]);
          expect(f.publish.mock.calls[0]![1].sources).toEqual(
            [
              { id: 'image-1', replyId: photoId('1'), position: 1 },
              { id: 'image-2', replyId: photoId('1'), position: 2 },
              { id: 'image-3', replyId: photoId('2'), position: 1 },
            ].map(source => expect.objectContaining(source)),
          );
          expect(f.publish.mock.calls[0]![1].omission).toBeUndefined();
          expect(
            JSON.stringify([f.generate.mock.calls, f.publish.mock.calls]),
          ).not.toContain(around);
        } finally {
          f.close();
        }
      },
    );

    test.each([
      ['wrong count', one],
      ['cut reply', many.slice(0, -1)],
      ['unclosed fence', `\`\`\`json\n${many}`],
      ['two answers', `${many}\n${many}`],
      ['over reply limit', `${'a'.repeat(1201)}\n${many}`],
    ])(
      '%s keeps the genuine omission and never retries',
      async (_caseName, bad) => {
        const { f, submissions } = await route(bad, one);
        try {
          await f.add('1', [firstJPEG, secondJPEG]);
          await f.add('2', [firstJPEG]);
          expect(await f.run()).toBe(true);
          expect(submissions()).toHaveLength(2);
          expect(f.generate.mock.calls[0]![0]).toEqual([
            { id: 'image-1', visualObservation: '손등의 붉은 부위' },
          ]);
          expect(f.publish.mock.calls[0]![1]).toMatchObject({
            sources: [
              expect.objectContaining({ replyId: photoId('2'), position: 1 }),
            ],
            omission: expect.stringMatching(
              /^사진 2장.*필요한 내용을 확인할 수 없음/,
            ),
          });
        } finally {
          f.close();
        }
      },
    );

    test('deleting the conversation during the second reply read sends neither photo', async () => {
      const { f, submissions } = await route(one, one);
      try {
        await f.add('1', [firstJPEG]);
        await f.add('2', [secondJPEG]);
        const read = f.read.getMockImplementation()!;
        f.read.mockImplementation(async (id, session) => {
          const images = await read(id, session);
          if (id === photoId('2')) {
            expect(submissions()).toHaveLength(0);
            await f.store.removeOwnedSession('owned', 0);
          }
          return images;
        });

        expect(await f.run()).toBe(true);
        expect(f.read).toHaveBeenCalledTimes(2);
        expect(submissions()).toEqual([]);
        expect(f.publish).toHaveBeenCalledWith('나머지 자료', {
          sources: [],
          omission: expect.stringMatching(/^사진 2장/),
        });
      } finally {
        f.close();
      }
    });

    test('one invalid visible phrase does not displace the admissible photo or use prose', async () => {
      const { f, submissions } = await route(
        `${around}\n["피부염으로 진단","팔의 푸른 자국"]`,
        one,
      );
      try {
        await f.add('1', [firstJPEG, secondJPEG]);
        await f.add('2', [firstJPEG]);
        expect(await f.run()).toBe(true);
        expect(submissions()).toHaveLength(2);
        expect(f.generate.mock.calls[0]![0]).toEqual([
          { id: 'image-1', visualObservation: '팔의 푸른 자국' },
          { id: 'image-2', visualObservation: '손등의 붉은 부위' },
        ]);
        expect(f.publish.mock.calls[0]![1]).toMatchObject({
          sources: [
            expect.objectContaining({ replyId: photoId('1'), position: 2 }),
            expect.objectContaining({ replyId: photoId('2'), position: 1 }),
          ],
          omission: expect.stringMatching(
            /^사진 1장.*필요한 내용을 확인할 수 없음/,
          ),
        });
        expect(
          JSON.stringify([f.generate.mock.calls, f.publish.mock.calls]),
        ).not.toMatch(/피부염|synthetic surrounding prose/);
      } finally {
        f.close();
      }
    });
  },
);
