import { act, render, screen } from '@testing-library/react-native';
import { MealPhotoView } from '../MealPhotoView';

test('late errors cannot cross committed same-URI decode attempts, including A→B→A', async () => {
  const onError = jest.fn();
  const stamped = 'file:///synthetic/stamped';
  const view = (version: string) => (
    <MealPhotoView
      testID="photo"
      files={{
        display: 'file:///synthetic/original',
        thumbnail: 'file:///synthetic/raw',
      }}
      stamp={{ status: 'ready', stamped, version }}
      onError={onError}
    />
  );
  const child = () => {
    const node = screen.getByTestId('photo').children[0];
    if (!node || typeof node === 'string')
      throw new Error('Missing photo body');
    return node;
  };
  const { rerender } = await render(view('A'));
  const oldA = child().props.onError;
  await rerender(view('B'));
  const b = child().props.onError;
  await act(async () => oldA());
  expect(child().props.source).toEqual({ uri: stamped, cache: 'reload' });
  expect(onError).not.toHaveBeenCalled();
  await rerender(view('A'));
  const currentA = child().props.onError;
  await act(async () => {
    oldA();
    b();
  });
  expect(child().props.source).toEqual({ uri: stamped, cache: 'reload' });
  expect(onError).not.toHaveBeenCalled();
  await act(async () => currentA());
  expect(child().props.source).toBeUndefined();
  expect(
    screen.getByText('시각이 표시된 사진을 불러오지 못했어요.'),
  ).toBeVisible();
  expect(onError).toHaveBeenCalledTimes(1);
});
