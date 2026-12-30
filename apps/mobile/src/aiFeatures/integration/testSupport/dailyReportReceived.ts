import { act, screen, waitFor } from '@testing-library/react-native';
import { dailyConversationReportHeadings } from '../../../ragConversation/dailyConversationReportTemplate';
import type { createMountedShortcutRoundTrip } from './mountedShortcutRoundTrip';

/** From the first response of the model on: the question is marked as read, the
 * report appears once and is saved, and it opens again after a restart. */
export async function expectReceivedAndReopened({
  feature,
  generate,
  milestones,
  mark,
  acknowledge,
  release,
}: {
  feature: Awaited<ReturnType<typeof createMountedShortcutRoundTrip>>;
  generate: jest.Mock;
  milestones: readonly { stage: string; elapsed: number }[];
  mark(stage: string): void;
  acknowledge(): void;
  release(): void;
}) {
  const stages = () => milestones.map(item => item.stage);
  const outgoing = () => screen.getByTestId('conversation-message-receipt');
  await act(async () => {
    mark('verified-response-start');
    acknowledge();
  });
  await waitFor(() => expect(outgoing()).toHaveTextContent(/읽음/));
  mark('mounted-read');
  const heading = '오늘의 핵심';
  expect(screen.queryByText(heading)).toBeNull();
  expect(stages()).not.toContain('final-output');
  await act(async () => release());

  expect(await screen.findByText(heading)).toBeVisible();
  expect(screen.queryByText('오늘 기록의 흐름')).toBeNull();

  await waitFor(async () =>
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1),
  );

  const expectedHeadings = dailyConversationReportHeadings().filter(label =>
    screen.queryByText(label),
  );
  expect(expectedHeadings.length).toBeGreaterThan(0);
  const observation = /기록된 심박수 측정값은 72 회\/분이에요\./;
  const quiet = '확인한 기록에서 눈여겨볼 변화나 예외는 찾지 못했어요.';
  expect(screen.getByText(observation)).toBeVisible();
  expect(screen.queryByText(quiet)).toBeNull();
  const attempts = generate.mock.calls.length;
  expect(attempts).toBeGreaterThan(0);
  expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);
  await feature.reopen();
  expect(await screen.findByText(heading)).toBeVisible();
  expect(screen.getByText(observation)).toBeVisible();
  expect(screen.queryByText(quiet)).toBeNull();
  for (const label of expectedHeadings)
    expect(screen.getByText(label)).toBeVisible();
  expect(generate).toHaveBeenCalledTimes(attempts);
  expect(stages()).toEqual([
    'tap',
    'lookup-entered',
    'lookup-unblocked',
    'provider-dispatch',
    'verified-response-start',
    'mounted-read',
    'final-output',
  ]);
  expect(
    milestones.every(
      (item, index) =>
        index === 0 || item.elapsed >= milestones[index - 1]!.elapsed,
    ),
  ).toBe(true);
}
