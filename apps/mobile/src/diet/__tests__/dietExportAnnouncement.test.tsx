import { act, render, renderHook, screen } from '@testing-library/react-native';
import { StrictMode, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { t } from '../../i18n';
import {
  announceDietExportSelectionEnd,
  useAnnounceDietExportNotice,
} from '../dietExportAnnouncement';
import { DietExportProgress, DietNotice } from '../DietNotice';

function mockAnnouncement() {
  // RN already provides this as a jest.fn; restoring spies does not clear it.
  return jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockClear()
    .mockImplementation(() => {});
}

function StrictEffects({ children }: PropsWithChildren) {
  return <StrictMode>{children}</StrictMode>;
}

afterEach(() => jest.restoreAllMocks());

test('iOS announces each delivered export result once, even if the same notice is shown again', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const speak = mockAnnouncement();
  const view = await renderHook(useAnnounceDietExportNotice);
  const first = { message: t('diet.export.allMissing') };
  await act(() => view.result.current(first));
  await view.rerender(undefined);
  expect(speak.mock.calls).toEqual([[first.message]]);
  await act(() => {
    view.result.current(null);
    view.result.current(first);
    view.result.current({ ...first });
  });
  expect(speak.mock.calls).toEqual([[first.message], [first.message]]);
});

test('iOS announces the visible export progress once without announcing other Diet notices', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const speak = mockAnnouncement();
  const view = await render(<DietExportProgress />, { wrapper: StrictEffects });
  expect(speak.mock.calls).toEqual([[t('diet.export.preparing')]]);
  await view.rerender(<DietExportProgress />);
  expect(speak).toHaveBeenCalledTimes(1);
  await view.rerender(
    <DietNotice notice={{ message: 'synthetic non-export' }} />,
  );
  expect(speak).toHaveBeenCalledTimes(1);
  await view.rerender(<DietExportProgress />);
  expect(speak).toHaveBeenCalledTimes(2);
});

test('Android keeps polite export live regions without explicit announcements', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const speak = mockAnnouncement();
  const notice = { message: t('diet.export.allMissing') };
  const hook = await renderHook(useAnnounceDietExportNotice);
  await act(() => hook.result.current(notice));
  const view = await render(<DietExportProgress />);
  expect(screen.getByTestId('diet-export-preparing')).toHaveProp(
    'accessibilityLiveRegion',
    'polite',
  );
  await view.rerender(<DietNotice notice={notice} />);
  expect(screen.getByTestId('diet-notice')).toHaveProp(
    'accessibilityLiveRegion',
    'polite',
  );
  expect(speak).not.toHaveBeenCalled();
});

test('iOS queues selection-end behind an export outcome, not an ordinary cancel', () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const speak = mockAnnouncement();
  const queue = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    .mockClear()
    .mockImplementation(() => {});
  const message = t('diet.export.selectionEnded');
  announceDietExportSelectionEnd(message, true);
  expect(queue).toHaveBeenCalledTimes(1);
  expect(queue).toHaveBeenCalledWith(message, { queue: true });
  expect(speak).not.toHaveBeenCalled();
  announceDietExportSelectionEnd(message, false);
  expect(speak.mock.calls).toEqual([[message]]);
  expect(queue).toHaveBeenCalledTimes(1);
});
