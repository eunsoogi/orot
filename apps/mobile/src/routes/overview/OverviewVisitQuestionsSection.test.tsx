import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import {
  appointment,
  questions,
} from '../../nextVisitQuestions/testSupport/fixtures';
import { OverviewNextVisitCard } from '../OverviewNextVisitCard';
import { OverviewVisitQuestionsSection } from './OverviewVisitQuestionsSection';

const progressId = 'overview-artifact-visit-questions-create-progress';
const savedQuestion = questions[0]!.questionText;

// Use the actual section and common action, plus the post-inset width that
// Yoga would deliver to the real appointment panel on a narrow iPhone.
function narrowVisit({
  onCreate,
  status = 'empty',
  busy = false,
  hasQuestions = false,
  generationFailed = false,
}: {
  readonly onCreate: () => void;
  readonly status?: 'empty' | 'error';
  readonly busy?: boolean;
  readonly hasQuestions?: boolean;
  readonly generationFailed?: boolean;
}) {
  return (
    <OverviewNextVisitCard
      appointment={appointment}
      appointmentState="ready"
      onOpenSchedule={jest.fn()}
    >
      <OverviewVisitQuestionsSection
        status={status}
        content={hasQuestions ? <Text>{savedQuestion}</Text> : undefined}
        actionBusy={busy}
        generationFailed={generationFailed}
        disabled={false}
        onCreate={onCreate}
      />
    </OverviewNextVisitCard>
  );
}

test.each([false, true])(
  'keeps the visit action and initial question state in one narrow column (saved: %s)',
  async hasQuestions => {
    const onCreate = jest.fn();
    await render(narrowVisit({ onCreate, hasQuestions }));
    const panel = screen.getByTestId('overview-next-visit-panel');
    await act(async () =>
      panel.props.onLayout({ nativeEvent: { layout: { width: 350 } } }),
    );
    expect(StyleSheet.flatten(panel.props.style).flexDirection).not.toBe('row');
    const visit = within(panel);
    expect(visit.getByText(appointment.clinicLabel!)).toBeVisible();
    expect(visit.getByRole('header', { name: '진료 질문' })).toBeVisible();
    expect(visit.queryByText('아직 만든 진료 질문이 없어요.') !== null).toBe(
      !hasQuestions,
    );
    expect(visit.queryByText(savedQuestion) !== null).toBe(hasQuestions);
    const action = visit.getByRole('button', { name: '진료 질문 만들기' });
    expect(action).toBeVisible();
    expect(action).toBeEnabled();
    await fireEvent.press(action);
    expect(onCreate).toHaveBeenCalledTimes(1);
  },
);

test('blocks a second first-generation tap, then exposes the same action after an error and a saved result', async () => {
  const onCreate = jest.fn();
  const view = await render(narrowVisit({ onCreate }));
  await fireEvent.press(
    screen.getByRole('button', { name: '진료 질문 만들기' }),
  );
  expect(onCreate).toHaveBeenCalledTimes(1);

  await view.rerender(narrowVisit({ onCreate, busy: true }));
  const busy = screen.getByRole('button', { name: '만드는 중' });
  expect(busy).toBeDisabled();
  expect(busy).toBeBusy();
  expect(
    screen.getByText('다음 진료에 가져갈 질문을 만들고 있어요.'),
  ).toBeVisible();
  expect(screen.queryByText('아직 만든 진료 질문이 없어요.')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(
    within(busy).getByTestId(progressId, { includeHiddenElements: true }),
  ).toHaveProp('accessibilityElementsHidden', true);
  await fireEvent.press(busy);
  expect(onCreate).toHaveBeenCalledTimes(1);

  await view.rerender(
    narrowVisit({ onCreate, status: 'error', generationFailed: true }),
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    '진료 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  );
  expect(
    screen.queryByTestId(progressId, { includeHiddenElements: true }),
  ).toBeNull();
  const retry = screen.getByRole('button', { name: '진료 질문 만들기' });
  expect(retry).toBeEnabled();
  await fireEvent.press(retry);
  expect(onCreate).toHaveBeenCalledTimes(2);

  await view.rerender(narrowVisit({ onCreate, hasQuestions: true }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText('아직 만든 진료 질문이 없어요.')).toBeNull();
  expect(screen.getByText(savedQuestion)).toBeVisible();
  expect(
    screen.getAllByRole('button', { name: '진료 질문 만들기' }),
  ).toHaveLength(1);
});

test.each([false, true])(
  'keeps the saved-read error distinct from first-generation failure (busy: %s)',
  async busy => {
    await render(narrowVisit({ onCreate: jest.fn(), status: 'error', busy }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      '저장한 진료 질문을 불러오지 못했어요.',
    );
    expect(
      screen.queryByText('다음 진료에 가져갈 질문을 만들고 있어요.'),
    ).toBeNull();
  },
);
