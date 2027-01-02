// Synthetic visit, questions and outcomes. No model is called.
import './testSupport/OverviewConversationSurface.testHarness';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { t } from '../../i18n';
import { create, upcoming } from './testSupport/overviewVisitContinuityFixture';
import { visitFailureScene } from './testSupport/overviewVisitFailureScene';

type Scene = Awaited<ReturnType<typeof visitFailureScene>>;

let scene: Scene | undefined;
afterEach(async () => {
  await scene?.close();
  scene = undefined;
});

test('an empty card retains its alert role across remount after the first failure', async () => {
  scene = await visitFailureScene({ saved: false });
  const cause = getRagConversationFailureCopy('provider_internal');
  scene.f.prepare.mockResolvedValueOnce({
    status: 'failure',
    kind: 'provider_internal',
  });
  await scene.press();
  expect(scene.shown()).toEqual({ card: cause, bubble: cause });
  await scene.remountAfter(async () => {});
  expect(scene.shown()).toEqual({ card: cause, bubble: cause });
  await fireEvent.press(screen.getByRole('button', { name: cause }));
  expect(scene.shown()).toEqual({ card: cause, bubble: undefined });
  await scene.remountAfter(async () => {});
  expect(scene.shown()).toEqual({ card: cause, bubble: undefined });
  expect(screen.queryAllByText('닫기')).toHaveLength(0);
});

test.each([
  ['provider_internal', getRagConversationFailureCopy('provider_internal')],
  ['cancelled', t('ragConversation.progressInterrupted')],
] as const)(
  'an empty card retains its alert role after a failed %s retry across remount',
  async (kind, cause) => {
    scene = await visitFailureScene({ saved: false });
    scene.f.prepare.mockResolvedValueOnce({
      status: 'failure',
      kind: 'provider_unavailable',
    });
    await scene.press();
    await fireEvent.press(
      screen.getByRole('button', {
        name: getRagConversationFailureCopy('provider_unavailable'),
      }),
    );
    const { promise, resolve } = Promise.withResolvers<void>();
    scene.f.prepare.mockImplementationOnce(async () => {
      await promise;
      return { status: 'failure', kind };
    });
    try {
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() => expect(scene!.f.prepare).toHaveBeenCalledTimes(2));
      await scene.remountAfter(async () => {
        await act(async () => resolve());
      });
      await waitFor(() =>
        expect(scene!.shown()).toEqual({ card: cause, bubble: cause }),
      );
      expect(screen.queryAllByText('닫기')).toHaveLength(0);
    } finally {
      resolve();
    }
  },
);

test.each([
  [
    'title',
    {
      ...upcoming,
      calendarEventSnapshot: {
        ...upcoming.calendarEventSnapshot!,
        title: '다른 진료 일정',
      },
    },
    false,
  ],
  ['place', { ...upcoming, clinicLabel: '합성 진료실 변경' }, false],
  ['time', { ...upcoming, effectiveAt: '2038-01-02T12:00:00.000Z' }, false],
  [
    'record refresh',
    { ...upcoming, ingestedAt: '2026-10-02T01:00:00.000Z' },
    true,
  ],
] as const)(
  'scopes the visit failure alert on %s update under the same appointment id',
  async (_change, updated, keeps) => {
    scene = await visitFailureScene();
    const cause = getRagConversationFailureCopy('provider_internal');
    scene.f.prepare.mockResolvedValueOnce({
      status: 'failure',
      kind: 'provider_internal',
    });
    await scene.press();
    expect(scene.shown()).toEqual({ card: cause, bubble: cause });
    await scene.rerenderAppointment(updated);
    expect(scene.shown().card).toBe(keeps ? cause : undefined);
  },
);

test.each([
  'other-conversation',
  'delete-conversation',
  'invalidate-all',
  'next-text',
] as const)('clears stale card alert while mounted on %s', async change => {
  scene = await visitFailureScene();
  const { store } = scene.f;
  const original = store.getSnapshot().activeId;
  const cause = getRagConversationFailureCopy('provider_internal');
  scene.f.prepare.mockResolvedValueOnce({
    status: 'failure',
    kind: 'provider_internal',
  });
  await scene.press();
  expect(scene.shown()).toEqual({ card: cause, bubble: cause });
  await act(async () => {
    if (change === 'other-conversation') store.create();
    if (change === 'delete-conversation') await store.remove(original);
    if (change === 'invalidate-all') store.invalidateAll();
    if (change === 'next-text') {
      store.setDraft(original, '다음 합성 질문');
      await store.send(original, async (question, _h, signal, observer) => {
        await observer?.onRetentionCandidate?.(
          {
            question,
            answer: '새로운 답변이 도착했어요.',
            providerId: 'synthetic',
            modelId: 'synthetic',
            sources: [],
            citations: [],
          },
          signal!,
        );
        return {
          status: 'answer',
          answer: '새로운 답변이 도착했어요.',
          citations: [],
        };
      });
    }
  });
  expect(scene.shown().card).toBeUndefined();
});

test.each([
  ['provider_internal', 'title'],
  ['cancelled', 'place'],
  ['cancelled', 'time'],
] as const)(
  'does not attach a %s failure to a visit whose %s changed while away',
  async (kind, field) => {
    scene = await visitFailureScene({ saved: false });
    const { promise, resolve } = Promise.withResolvers<void>();
    scene.f.prepare.mockImplementationOnce(async () => {
      await promise;
      return { status: 'failure', kind };
    });
    const revised =
      field === 'title'
        ? {
            ...upcoming,
            calendarEventSnapshot: {
              ...upcoming.calendarEventSnapshot!,
              title: '변경된 진료 일정',
            },
          }
        : field === 'place'
          ? { ...upcoming, clinicLabel: '변경된 진료실' }
          : { ...upcoming, effectiveAt: '2038-01-03T12:00:00.000Z' };
    try {
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() => expect(scene!.f.prepare).toHaveBeenCalledTimes(1));
      await scene.remountAfter(async () => {
        await act(async () => resolve());
      }, revised);
      expect(scene.shown().card).toBeUndefined();
    } finally {
      resolve();
    }
  },
);
