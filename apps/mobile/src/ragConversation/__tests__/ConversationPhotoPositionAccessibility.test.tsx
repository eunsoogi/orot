import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';

const photos = [syntheticDirectJPEG, '/9j/C//Z', '/9j/DP/Z'];
const names = (tail: RegExp) =>
  screen
    .getAllByRole('button', { name: tail })
    .map(button => button.props.accessibilityLabel);
const previewUris = () =>
  screen
    .getAllByTestId('conversation-photo-preview')
    .map(image => image.props.source.uri);

test('each composer photo identifies its position and removal renumbers surviving previews without changing their order', async () => {
  const fixture = await directPhotoComposerFixture();
  const mounted = await render(fixture.view);
  try {
    jest.mocked(ports.pick).mockResolvedValue(photos);
    await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
    const original = previewUris();
    expect(original).toHaveLength(3);
    // The accessibility names, not positional queries, choose the intended photo.
    expect(names(/첨부 사진 제거$/u)).toEqual([
      '3장 중 1번째 첨부 사진 제거',
      '3장 중 2번째 첨부 사진 제거',
      '3장 중 3번째 첨부 사진 제거',
    ]);
    expect(names(/첨부 사진 전체 화면으로 보기$/u)).toEqual([
      '3장 중 1번째 첨부 사진 전체 화면으로 보기',
      '3장 중 2번째 첨부 사진 전체 화면으로 보기',
      '3장 중 3번째 첨부 사진 전체 화면으로 보기',
    ]);
    expect(
      screen
        .getAllByTestId('conversation-photo-preview')
        .map(image => image.props.accessibilityLabel),
    ).toEqual([
      '3장 중 1번째 첨부할 사진 미리보기',
      '3장 중 2번째 첨부할 사진 미리보기',
      '3장 중 3번째 첨부할 사진 미리보기',
    ]);
    await fireEvent.press(
      screen.getByRole('button', {
        name: '3장 중 2번째 첨부 사진 전체 화면으로 보기',
      }),
    );
    expect(
      screen.getByTestId('conversation-photo-viewer-image').props.source.uri,
    ).toBe(original[1]);
    await fireEvent.press(screen.getByRole('button', { name: '사진 닫기' }));
    for (const button of screen.getAllByRole('button', {
      name: /첨부 사진 제거$/u,
    })) {
      expect(button).toBeEnabled();
      expect(button).toHaveStyle({ width: 44, height: 44 });
    }
    await fireEvent.press(
      screen.getByRole('button', { name: '3장 중 2번째 첨부 사진 제거' }),
    );
    expect(previewUris()).toEqual([original[0], original[2]]);
    expect(names(/첨부 사진 제거$/u)).toEqual([
      '2장 중 1번째 첨부 사진 제거',
      '2장 중 2번째 첨부 사진 제거',
    ]);
    expect(names(/첨부 사진 전체 화면으로 보기$/u)).toEqual([
      '2장 중 1번째 첨부 사진 전체 화면으로 보기',
      '2장 중 2번째 첨부 사진 전체 화면으로 보기',
    ]);
    await fireEvent.press(
      screen.getByRole('button', { name: '2장 중 1번째 첨부 사진 제거' }),
    );
    expect(previewUris()).toEqual([original[2]]);
    expect(names(/첨부 사진 제거$/u)).toEqual(['첨부 사진 제거']);
    expect(names(/첨부 사진 전체 화면으로 보기$/u)).toEqual([
      '첨부 사진 전체 화면으로 보기',
    ]);
    await fireEvent.press(
      screen.getByRole('button', { name: '첨부 사진 제거' }),
    );
    expect(screen.queryByTestId('conversation-photo-preview')).toBeNull();
    expect(fixture.start).not.toHaveBeenCalled();
    expect(fixture.ordinary).not.toHaveBeenCalled();
  } finally {
    await mounted.unmount();
    fixture.close();
  }
});
