import { fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';

const readError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';

/** #3150 (design QA): a failed saved read and a conversation that cannot take
 * a request can fail together. '다시 불러오기' still shows with the saved-read
 * message, and it only reads the saved report again: it never runs the
 * request or the conversation's own recovery, which stays a separate button
 * with its own reason. */
test.each(['model', 'connection', 'restore'] as const)(
  'a failed saved read keeps its re-read while the request is blocked (%s)',
  async blocked => {
    const reload = jest.fn();
    const create = jest.fn();
    const recoverCreate = jest.fn();
    await render(
      <OverviewPossibilityArtifact
        artifact={{
          state: 'error',
          canCreate: false,
          create,
          createBlocked: blocked,
          recoverCreate,
          reload,
        }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(readError);
    const button = screen.getByTestId('overview-possibility-reload');
    expect(button).toHaveTextContent(t('overview.artifact.retryRead'));
    expect(button).toHaveTextContent('다시 불러오기');
    expect(
      screen.getByTestId('overview-possibility-create-recover'),
    ).toBeVisible();
    expect(
      screen.getByTestId('overview-possibility-create-blocked'),
    ).toBeVisible();
    await fireEvent.press(button);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    expect(recoverCreate).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByTestId('overview-possibility-create-recover'),
    );
    expect(recoverCreate).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  },
);

test('a conversation error with no failed saved read still states its own cause', async () => {
  await render(
    <OverviewPossibilityArtifact
      artifact={{
        state: 'error',
        canCreate: false,
        create: jest.fn(),
        createBlocked: 'connection',
        recoverCreate: jest.fn(),
      }}
    />,
  );
  expect(screen.queryByText(readError)).toBeNull();
  expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
  expect(
    screen.getByTestId('overview-possibility-create-recover'),
  ).toBeVisible();
});
