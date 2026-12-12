import { act, renderHook, waitFor } from '@testing-library/react-native';
import { acknowledgeMealExport } from '../dietExportAcknowledgement';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { useDietHomeExport } from '../useDietHomeExport';
import { useAppRootTab } from '../../routes/useAppRootTab';

jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('held export acknowledgement cannot stamp or share after a batched Diet tab round trip', async () => {
  const f = await dietScreenFixture();
  try {
    jest.mocked(mealPhotoNative).mockReturnValue(f.native);
    const { mealId } = await saveExportMeal(f, '2026-12-07T03:00:00.000Z', 2);
    const meal = (await f.repository.readMeal(mealId))!;
    const files = await f.repository.photoFiles(
      meal.photos.map(photo => photo.id),
    );
    const admission = { current: true };
    let approve = (_value: boolean) => {};
    jest.mocked(acknowledgeMealExport).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          approve = resolve;
        }),
    );
    const view = await renderHook(() => {
      const tabs = useAppRootTab();
      return {
        tabs,
        controls: useDietHomeExport({
          admission,
          files,
          meals: [meal],
          pendingUndoMealId: null,
          canSelect: true,
          onNotice: jest.fn(),
          actionCurrent: tabs.captureDietTab(),
        }),
      };
    });
    await act(async () => view.result.current.tabs.selectActiveTab('diet'));
    await act(async () => view.result.current.controls.rail.onSelect());
    await act(async () =>
      view.result.current.controls.cardProps(meal, () => {}).onOpen(),
    );
    expect(view.result.current.controls.rail.photos).toBe(2);
    await act(async () => view.result.current.controls.rail.onExport());
    await waitFor(() => expect(acknowledgeMealExport).toHaveBeenCalledTimes(1));
    await act(async () => {
      view.result.current.tabs.selectActiveTab('settings');
      view.result.current.tabs.selectActiveTab('diet');
      approve(true);
    });
    await waitFor(() => expect(view.result.current.controls.busy).toBe(false));
    expect(f.native.ensureStampedPhotos).not.toHaveBeenCalled();
    expect(f.native.exportStampedPhotos).not.toHaveBeenCalled();
    await act(async () => view.result.current.controls.rail.onExport());
    await waitFor(() =>
      expect(f.native.exportStampedPhotos).toHaveBeenCalledTimes(1),
    );
    await view.unmount();
  } finally {
    f.close();
  }
});
