import { fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationMessage } from '../ConversationMessage';
import { local, localClaim } from '../testSupport/mixedEvidenceReportFixture';
import { renderLocalClaims } from '../localEvidenceClaims';
import { conversationPassageSources } from '../conversationPassageSources';

const second = {
  ...local,
  evidenceId: 'other',
  sourceId: 'other-record',
  content: '합성 **운동** 기록이에요.',
};
const rendered = renderLocalClaims(
  [
    localClaim,
    { ...localClaim, evidenceId: second.evidenceId, span: second.content },
  ],
  [local, second],
)!;

test('each source button opens the owning record and disappears when that citation is withdrawn', async () => {
  const open = jest.fn();
  const owner = {
    sessionId: 'synthetic-session',
    requestId: 'synthetic-request',
    sessionVersion: 1,
    operationRunId: 'synthetic-run',
  };
  const message = {
    id: 1,
    role: 'assistant' as const,
    content: `${rendered.answer}\n\n해석: 두 기록의 관계는 확인할 수 없어요.`,
    localClaimPassages: rendered.passages,
    sourceOwner: owner,
  };
  const display = (citations: readonly (typeof local)[]) => (
    <ConversationMessage
      message={{ ...message, citations }}
      onOpenSource={open}
      onLinkError={jest.fn()}
    />
  );
  const renderedRow = await render(display([second, local]));
  expect(screen.getByText('운동')).toHaveStyle({ fontWeight: '700' });
  const firstAction = '1번째 문단의 기록 출처 열기';
  const secondAction = '2번째 문단의 기록 출처 열기';
  await fireEvent.press(screen.getByRole('button', { name: firstAction }));
  await fireEvent.press(screen.getByRole('button', { name: secondAction }));
  expect(open.mock.calls).toEqual([
    [local, owner],
    [second, owner],
  ]);
  expect(screen.queryByRole('button', { name: /^3번째/u })).toBeNull();
  await renderedRow.rerender(display([second]));
  expect(screen.queryByRole('button', { name: firstAction })).toBeNull();
  expect(screen.getByRole('button', { name: secondAction })).toBeTruthy();
});

test('ambiguous, altered, and stale passages do not grant source access', () => {
  const [first, other] = rendered.passages;
  expect(
    conversationPassageSources(
      [`${first!.text}\n\n${first!.text}\n\n${other!.text} (수정)`],
      rendered.passages,
      [local, second],
    ).size,
  ).toBe(0);
  expect(
    conversationPassageSources([rendered.answer], rendered.passages, [
      { ...local, sourceRevision: 'different' },
      second,
      second,
    ]).size,
  ).toBe(0);
});

test('a Markdown fragment inside a second record cannot open the first record', async () => {
  const first = { ...local, content: '수면 7시간' };
  const splitRecord = {
    ...second,
    content: '복약 메모\n# 어제의 요약\n기록 원문: 수면 7시간',
  };
  const answer = renderLocalClaims(
    [first, splitRecord].map(record => ({ ...record, span: record.content })),
    [first, splitRecord],
  )!;
  const open = jest.fn();
  await render(
    <ConversationMessage
      message={{
        id: 1,
        role: 'assistant',
        content: answer.answer,
        citations: [first, splitRecord],
        localClaimPassages: answer.passages,
      }}
      onOpenSource={open}
      onLinkError={jest.fn()}
    />,
  );

  expect(screen.getByRole('header', { name: '어제의 요약' })).toBeTruthy();
  const inline = screen.getAllByRole('button', {
    name: /번째 문단의 기록 출처 열기/u,
  });
  expect(inline).toHaveLength(1);
  await fireEvent.press(inline[0]!);
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith(first);
});
