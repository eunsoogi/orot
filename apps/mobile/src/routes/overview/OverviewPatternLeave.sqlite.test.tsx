import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { RagConversationObserver } from '../../ragConversation/service';
import { submitPossibilityFixture as submit } from '../../ragConversation/testSupport/semanticPossibilityBookmarkFixture';
import {
  modelResult,
  ownedPatternScreenFixture,
  rows,
} from './testSupport/ownedPatternScreenFixture';

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: true,
    value: { name: '합성 비서', avatar: 'neutral' },
    edit: jest.fn(),
  }),
}));
jest.mock('../../aiFeatures/integration/featureServices', () => {
  const actual = jest.requireActual(
    '../../aiFeatures/integration/featureServices',
  );
  return {
    ...actual,
    createAiFeatureServices: (...args: unknown[]) => ({
      ...actual.createAiFeatureServices(...args),
      // Only the choice of the first offered comparison is synthetic.
      sendRagMessage: (
        request: string,
        _history: unknown,
        signal: AbortSignal,
        observer: RagConversationObserver,
      ) => {
        const turn = observer.healthPatternComposerTurn!;
        return turn.select(turn.planIds[0]!, signal, turn.isCurrent, {
          request,
          observer,
        });
      },
    }),
  };
});
afterEach(() => jest.restoreAllMocks());

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 80; turn++)
      await new Promise<void>(resolve => setImmediate(resolve));
  });

describe.each(['tapped', 'typed'] as const)('a %s comparison', how => {
  test.each([
    ['inactive', 1],
    ['background', 1],
    ['another screen', 1],
    ['locked device', 0],
  ] as const)(
    'after leaving for %s keeps %i answer',
    async (leave, answers) => {
      const f = ownedPatternScreenFixture();
      const gate = Promise.withResolvers<void>();
      try {
        const storage = await f.mount('daily', 2, 'pushed-route');
        await waitFor(() => expect(rows().length).toBeGreaterThan(0));
        const before = f.generate.mock.calls.length;
        const answer = f.generate.getMockImplementation()!;
        f.generate.mockImplementation(async (...request) => {
          await gate.promise;
          return answer(...request);
        });
        if (how === 'tapped') await fireEvent.press(rows()[0]!);
        else await submit('지난 4주 기록을 비교해 줘');
        await waitFor(() =>
          expect(f.generate).toHaveBeenCalledTimes(before + 1),
        );
        await act(async () => {
          if (leave === 'another screen') f.leaveScreen();
          else if (leave === 'locked device') f.lock();
          else f.setPhase(leave);
        });
        // The model answers while the person is away.
        gate.resolve();
        await settle();
        expect(await storage.listCompletionIdentities()).toHaveLength(answers);
        await act(async () =>
          leave === 'locked device' ? f.unlock() : f.setPhase('active'),
        );
        await settle();
        expect(await storage.listCompletionIdentities()).toHaveLength(answers);
        expect(f.generate).toHaveBeenCalledTimes(before + 1);
        if (leave === 'inactive' || leave === 'background')
          expect(screen.getByTestId('health-pattern-result')).toBeVisible();
      } finally {
        gate.resolve();
        await f.close();
      }
    },
  );
});

test('leaving the screen while many records are read still saves the comparison once', async () => {
  const f = ownedPatternScreenFixture();
  try {
    // 20 sleep records a night for 8 weeks.
    const storage = await f.mount('dense', 20, 'pushed-route');
    await waitFor(() => expect(rows().length).toBeGreaterThanOrEqual(3));
    f.generate.mockImplementation(async () =>
      modelResult({ presentation: 'difference-first' }, ['e1']),
    );
    const before = f.generate.mock.calls.length;
    await fireEvent.press(
      rows().find(row => /수면/u.test(String(row.props.accessibilityLabel)))!,
    );
    await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(1));
    expect(f.generate).toHaveBeenCalledTimes(before);
    await act(async () => f.leaveScreen());
    await act(async () => f.launch.mock.results[0]!.value);
    await settle();
    expect(await storage.listCompletionIdentities()).toHaveLength(1);
    expect(f.generate).toHaveBeenCalledTimes(before + 1);
  } finally {
    await f.close();
  }
});
