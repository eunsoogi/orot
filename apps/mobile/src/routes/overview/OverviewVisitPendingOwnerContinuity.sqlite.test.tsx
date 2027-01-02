import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  Mounted,
  create,
  fixture,
  upcoming,
} from './testSupport/overviewVisitContinuityFixture';

const originalQuestion = '이 기록을 진료에서 어떻게 확인하면 좋을까요?';
const nextQuestion = '새로운 합성 진료 질문을 어떻게 설명할까요?';
type Fixture = Awaited<ReturnType<typeof fixture>>;

function nextPreparation(
  f: Fixture,
  beforeReturn?: () => void | Promise<void>,
) {
  const prepare = f.prepare.getMockImplementation()!;
  f.prepare.mockImplementationOnce(async (...args) => {
    const answer = await prepare(...args);
    if (answer.status !== 'answer' || !answer.visitQuestions)
      throw new Error('Expected the real retained fixture answer.');
    await beforeReturn?.();
    return {
      ...answer,
      visitQuestions: {
        ...answer.visitQuestions,
        review: {
          ...answer.visitQuestions.review,
          items: answer.visitQuestions.review.items.map(item => ({
            ...item,
            question: { ...item.question, questionText: nextQuestion },
          })),
        },
      },
    };
  });
}

test('an answer that arrives while locked is kept and stays shown through unlock', async () => {
  const app = captureOverviewAppState();
  const f = await fixture();
  const view = await render(<Mounted {...f.props} />);
  try {
    const answered = jest.fn(() => f.protect(false));
    nextPreparation(f, answered);
    await act(async () => {
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() => expect(answered).toHaveBeenCalledTimes(1));
    });
    const shown = await screen.findByText(nextQuestion);
    expect(
      (
        await f.database.execute(
          'SELECT message_id FROM conversation_completions',
        )
      ).rows,
    ).toHaveLength(1);
    await act(async () => {
      app.move('inactive');
      f.phase('inactive');
      app.move('background');
      f.phase('background');
      app.move('active');
      f.phase('active');
    });
    expect(screen.getByText(nextQuestion)).toBe(shown);
    await act(async () => f.protect(true));
    expect(screen.getByText(nextQuestion)).toBe(shown);
    expect(f.prepare).toHaveBeenCalledTimes(1);
    await act(async () => {
      f.protect(false);
      f.protect(true);
    });
    expect(screen.getByText(nextQuestion)).toBe(shown);
  } finally {
    await view.unmount();
    app.restore();
    f.close();
  }
});

test.each([
  'route ABA',
  'unmount',
  'visit ABA',
  'session ABA',
  'local clear',
] as const)(
  'a pending generation after %s is shown only while its visit and data are still there',
  async exit => {
    const kept = exit !== 'visit ABA' && exit !== 'local clear';
    const f = await fixture();
    let selected = true;
    const listeners = new Set<() => void>();
    const ownership = {
      isCurrent: () => selected,
      isRetained: () => true,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const tree = (appointment = upcoming) => (
      <Mounted {...f.props} ownership={ownership} appointment={appointment} />
    );
    let view = await render(tree());
    let release!: () => void;
    try {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await act(async () => {
        await fireEvent.press(screen.getByTestId(create));
        await waitFor(() => expect(f.prepare).toHaveBeenCalledTimes(1));
      });
      // The initial read must really complete and paint outside the enclosing
      // act; React cannot commit that paint while its callback is still held.
      expect(await screen.findByTestId('inline-visit-select-0')).toBeVisible();
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      const previous = screen.getByText(originalQuestion);
      const answering = new Promise<void>(resolve => {
        release = resolve;
      });
      const answered = jest.fn(() => answering);
      nextPreparation(f, answered);
      await act(async () => {
        await fireEvent.press(screen.getByTestId(create));
        await waitFor(() => expect(answered).toHaveBeenCalledTimes(1));
      });
      expect(screen.queryByText(nextQuestion)).toBeNull();
      expect(screen.getByText(originalQuestion)).toBe(previous);
      const originalSession = f.store.getSnapshot().activeId;
      if (exit === 'route ABA') {
        await act(async () => {
          selected = false;
          for (const listener of [...listeners]) listener();
          selected = true;
          for (const listener of [...listeners]) listener();
        });
      } else if (exit === 'unmount') {
        await view.unmount();
        view = await render(tree());
      } else if (exit === 'visit ABA') {
        await view.rerender(tree({ ...upcoming, id: 'replacement' }));
        expect(screen.queryByText(nextQuestion)).toBeNull();
        await view.rerender(tree());
      } else if (exit === 'session ABA') {
        await act(async () => {
          f.store.create();
          f.store.select(originalSession);
        });
      } else {
        await act(async () => {
          notifyLocalDataCleared();
          f.store.invalidateAll();
        });
      }
      await act(async () => release());
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      if (kept) expect(await screen.findByText(nextQuestion)).toBeVisible();
      else expect(screen.queryByText(nextQuestion)).toBeNull();
      if (kept || exit === 'local clear')
        expect(screen.queryByText(originalQuestion)).toBeNull();
      else expect(screen.getByText(originalQuestion)).toBeVisible();
      expect(f.prepare).toHaveBeenCalledTimes(2);
      // Its exact retained Conversation answer was not rewritten or deleted by Home.
      const session = f.store
        .getSnapshot()
        .sessions.find(row => row.id === originalSession);
      if (exit === 'local clear') expect(session).toBeUndefined();
      else
        expect(
          session?.messages.at(-1)?.visitQuestions?.review.items[0]?.question
            .questionText,
        ).toBe(nextQuestion);
    } finally {
      release?.();
      await view.unmount();
      f.close();
    }
  },
);
