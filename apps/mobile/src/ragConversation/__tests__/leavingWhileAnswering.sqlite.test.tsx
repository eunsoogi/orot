import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { screen } from '@testing-library/react-native';
import { modelReply } from '../../aiFeatures/integration/testSupport/rememberingModel';
import {
  askedQuestion,
  leavingStages,
  leaveWhileAnswering,
} from '../testSupport/leaveWhileAnswering';

type InApp = Awaited<ReturnType<typeof leaveWhileAnswering>>;
type Way = readonly [
  leave: (f: InApp) => unknown,
  comeBack: (f: InApp) => unknown,
];
const ways = {
  'another screen': [f => f.cover(true), f => f.cover(false)],
  'another conversation': [f => f.openOther(), f => f.openFirst()],
  'the app switcher': [f => f.os.leave('inactive'), f => f.os.open()],
  'another app': [f => f.os.leave(), f => f.os.comeBack()],
} satisfies Record<string, Way>;
const wayNames = Object.keys(ways) as (keyof typeof ways)[];
const texts = (f: InApp) =>
  f.session().messages.map(({ role, content }) => [role, content]);

describe.each(['apple-foundation-models', 'anthropic-api'])(
  'a question sent to %s',
  providerId => {
    describe.each(leavingStages)('left while %s', stage => {
      test.each([
        ...wayNames.map(way => [way, 'away'] as const),
        ['another screen', 'back'] as const,
        ['another app', 'back'] as const,
      ])(
        'for %s is answered once when the answer comes while the person is %s',
        async (way, when) => {
          const f = await leaveWhileAnswering(providerId, stage);
          try {
            const [leave, comeBack]: Way = ways[way];
            expect(f.arrived()).toBe(true);
            await f.happens(() => leave(f));
            if (when === 'away') await f.goOn();
            await f.happens(() => comeBack(f));
            await f.goOn();

            expect(f.session()).toMatchObject({
              busy: false,
              draft: '',
              error: '',
            });
            expect(texts(f)).toEqual([
              ['user', askedQuestion],
              ['assistant', expect.stringContaining(modelReply)],
            ]);
            expect(screen.getByText(askedQuestion)).toBeOnTheScreen();
            expect(
              screen.getByText(modelReply, { exact: false }),
            ).toBeOnTheScreen();
            expect(f.asked()).toBe(1);
            expect(await f.requests()).toEqual(['completed']);
            expect(await f.savedAnswers()).toEqual([
              expect.stringContaining(modelReply),
            ]);
          } finally {
            await f.goOn();
            await f.close();
          }
        },
      );
    });

    test.each([
      ...wayNames.map(way => [way, 'away'] as const),
      ['another screen', 'back'] as const,
    ])(
      'keeps a fact and one status line when the person left for %s and is %s before the answer',
      async (way, when) => {
        const fact = '저는 고혈압이 있어요.';
        const f = await leaveWhileAnswering(
          providerId,
          'the first text is awaited',
          { remember: fact },
        );
        try {
          const [leave, comeBack]: Way = ways[way];
          expect(f.arrived()).toBe(true);
          await f.happens(() => leave(f));
          if (when === 'away') {
            await f.goOn();
            expect(await f.savedNotes()).toEqual([fact]);
          }
          await f.happens(() => comeBack(f));
          await f.goOn();

          expect(f.session()).toMatchObject({
            busy: false,
            draft: '',
            error: '',
          });
          expect(texts(f).map(([role]) => role)).toEqual(['user', 'assistant']);
          expect(f.asked()).toBe(1);
          expect(await f.requests()).toEqual(['completed']);
          expect(await f.savedNotes()).toEqual([fact]);
          const { rows } = await f.database.execute(
            'SELECT item, action, state FROM conversation_changes',
          );
          expect(rows).toEqual([
            { item: 'memory', action: 'save', state: 'done' },
          ]);
        } finally {
          await f.goOn();
          await f.close();
        }
      },
    );

    test('never keeps a typed report waiting for a permission that Settings already gave', async () => {
      const f = await leaveWhileAnswering(
        providerId,
        'the kind of answer is chosen',
        { intent: 'possibilities' },
      );
      try {
        await f.happens(() => f.os.leave());
        await f.goOn();
        // The report reaches its own end in the other app. A run that was
        // paused there would still be busy after the return.
        expect(f.session().busy).toBe(false);
        await f.happens(() => f.os.comeBack());
        expect(f.session().busy).toBe(false);
        expect(f.session().messages.at(-1)?.interruptionReason).toBeUndefined();
      } finally {
        await f.goOn();
        await f.close();
      }
    });

    test.each([
      ['iOS ends the work', (f: InApp) => f.os.lock(), {}, ''],
      [
        'the connection is lost',
        () => {},
        { connectionLost: true },
        askedQuestion,
      ],
    ] as const)(
      'stays in the conversation with the reason when %s while the person is away',
      async (_name, ends, input, returned) => {
        const f = await leaveWhileAnswering(
          providerId,
          'the first text is awaited',
          input,
        );
        try {
          await f.happens(() => f.os.leave());
          await f.happens(() => ends(f));
          await f.goOn();
          await f.happens(() => f.os.comeBack());

          const { messages, error, draft, busy } = f.session();
          expect(busy).toBe(false);
          expect(draft).toBe(returned);
          expect(messages[0]).toMatchObject({
            role: 'user',
            content: askedQuestion,
          });
          expect(screen.getByText(askedQuestion)).toBeOnTheScreen();
          const reason = error || messages.at(-1)?.activity || '';
          expect(reason.trim()).not.toBe('');
          expect(screen.getByText(reason)).toBeOnTheScreen();
          expect(f.asked()).toBe(1);
        } finally {
          await f.goOn();
          await f.close();
        }
      },
    );
  },
);
