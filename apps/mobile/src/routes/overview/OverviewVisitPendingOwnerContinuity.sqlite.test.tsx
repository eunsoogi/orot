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

function nextPreparation(f: Fixture, beforeReturn?: () => void) {
  const prepare = f.prepare.getMockImplementation()!;
  f.prepare.mockImplementationOnce(async (...args) => {
    const answer = await prepare(...args);
    if (answer.status !== 'answer' || !answer.visitQuestions)
      throw new Error('Expected the real retained fixture answer.');
    beforeReturn?.();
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

test('a retained new answer cannot read or show while locked, and the same owner checks once on unlock', async () => {
  const app = captureOverviewAppState();
  const f = await fixture();
  const view = await render(<Mounted {...f.props} />);
  try {
    nextPreparation(f, () => f.protect(false));
    await act(async () => {
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() =>
        expect(f.confirmPresentationProtection).toHaveBeenCalled(),
      );
    });
    expect(f.sourceValid).not.toHaveBeenCalled();
    expect(
      screen.queryByText(nextQuestion, { includeHiddenElements: true }),
    ).toBeNull();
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
    expect(f.sourceValid).not.toHaveBeenCalled();
    expect(screen.queryByText(nextQuestion)).toBeNull();
    await act(async () => f.protect(true));
    expect(await screen.findByText(nextQuestion)).toBeVisible();
    expect(f.sourceValid).toHaveBeenCalledTimes(1);
    expect(f.prepare).toHaveBeenCalledTimes(1);
    const shown = screen.getByText(nextQuestion);
    await act(async () => {
      f.protect(false);
      f.protect(true);
    });
    expect(screen.getByText(nextQuestion)).toBe(shown);
    expect(f.sourceValid).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    app.restore();
    f.close();
  }
});

test('locking an admitted final read cancels only that read, ignores its stale result and resumes once', async () => {
  const f = await fixture();
  let release!: (value: boolean) => void;
  const held = new Promise<boolean>(resolve => {
    release = resolve;
  });
  f.sourceValid.mockReturnValueOnce(held);
  const view = await render(<Mounted {...f.props} />);
  try {
    nextPreparation(f);
    await act(async () => {
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() => expect(f.sourceValid).toHaveBeenCalledTimes(1));
    });
    const attempt = f.sourceValid.mock.calls[0]![1];
    expect(attempt.aborted).toBe(false);
    await act(async () => f.protect(false));
    expect(attempt.aborted).toBe(true);
    await act(async () => release(true));
    expect(
      screen.queryByText(nextQuestion, { includeHiddenElements: true }),
    ).toBeNull();
    expect(f.sourceValid).toHaveBeenCalledTimes(1);
    await act(async () => f.protect(true));
    expect(await screen.findByText(nextQuestion)).toBeVisible();
    expect(f.sourceValid).toHaveBeenCalledTimes(2);
    expect(f.sourceValid.mock.calls[1]![1]).not.toBe(attempt);
    expect(f.prepare).toHaveBeenCalledTimes(1);
  } finally {
    release(true);
    await view.unmount();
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
    let release!: (value: boolean) => void;
    try {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await act(async () => {
        await fireEvent.press(screen.getByTestId(create));
        await waitFor(() => expect(f.sourceValid).toHaveBeenCalledTimes(1));
      });
      // The initial read must really complete and paint outside the enclosing
      // act; React cannot commit that paint while its callback is still held.
      expect(await screen.findByTestId('inline-visit-select-0')).toBeVisible();
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      const previous = screen.getByText(originalQuestion);
      const firstChecks = f.sourceValid.mock.calls.length;
      nextPreparation(f);
      const reading = new Promise<boolean>(resolve => {
        release = resolve;
      });
      f.sourceValid.mockReturnValueOnce(reading);
      await act(async () => {
        await fireEvent.press(screen.getByTestId(create));
        await waitFor(() =>
          expect(f.sourceValid).toHaveBeenCalledTimes(firstChecks + 1),
        );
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
      expect(f.sourceValid.mock.calls.at(-1)?.[1].aborted).toBe(!kept);
      await act(async () => release(true));
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      if (kept) expect(await screen.findByText(nextQuestion)).toBeVisible();
      else expect(screen.queryByText(nextQuestion)).toBeNull();
      if (kept || exit === 'local clear')
        expect(screen.queryByText(originalQuestion)).toBeNull();
      else expect(screen.getByText(originalQuestion)).toBeVisible();
      expect(f.sourceValid).toHaveBeenCalledTimes(firstChecks + 1);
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
      release?.(true);
      await view.unmount();
      f.close();
    }
  },
);
