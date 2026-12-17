import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  FeatureModelCommitHost,
  FeatureModelCommitSurface,
  useFeatureModelCommit,
} from '../FeatureModelCommitSurface';

function Draft({
  reason,
  onSave,
}: {
  readonly reason?: string;
  readonly onSave: () => void;
}) {
  useFeatureModelCommit({
    label: '저장',
    testID: 'provider-selection-confirm',
    blocked: Boolean(reason),
    busy: false,
    reason,
    onSave,
  });
  return <Text>모델 선택</Text>;
}

it('keeps one visible Save and no redundant Cancel even when navigation provides no action surface', async () => {
  const onSave = jest.fn();
  const screenFor = (reason?: string, draft = true) => (
    <FeatureModelCommitHost>
      {draft ? <Draft reason={reason} onSave={onSave} /> : null}
      <FeatureModelCommitSurface />
    </FeatureModelCommitHost>
  );
  const view = await render(screenFor('모델 목록을 새로고침해 주세요.'));
  expect(screen.getAllByTestId('provider-selection-confirm')).toHaveLength(1);
  expect(screen.queryByTestId('provider-selection-cancel')).toBeNull();
  expect(screen.getByText('모델 목록을 새로고침해 주세요.')).toBeVisible();
  expect(screen.getByTestId('provider-selection-confirm')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  expect(onSave).not.toHaveBeenCalled();
  await view.rerender(screenFor());
  expect(screen.getByTestId('provider-selection-confirm')).toBeEnabled();
  expect(screen.queryByText('모델 목록을 새로고침해 주세요.')).toBeNull();
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  expect(onSave).toHaveBeenCalledTimes(1);
  await view.rerender(screenFor(undefined, false));
  expect(screen.queryByTestId('feature-model-commit')).toBeNull();
});
