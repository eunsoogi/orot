import { act, render, screen, within } from '@testing-library/react-native';
import {
  AppState,
  StyleSheet,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { contrastRatio } from '../../../test-support/contrastRatio';
import {
  expectTextGrowsUncut,
  renderedTexts,
  type RenderedNode,
} from '../../../test-support/renderedText';
import type { ICloudBackupSnapshot } from '../../backup/iCloudBackupController';
import { initialICloudBackupStatus } from '../../backup/iCloudBackupStatus';
import { t } from '../../i18n';
import { appColorPalettes, appColors } from '../../layout/appColors';
import { SettingsBackupSection } from '../SettingsBackupRoute';

let mockSnapshot: ICloudBackupSnapshot;
jest.mock('../../backup/useICloudBackup', () => ({
  iCloudBackupController: () => ({}),
  useICloudBackupSnapshot: () => mockSnapshot,
}));

const title = '새 iPhone으로 옮길 때';
const body =
  "Mac이나 PC에 '로컬 백업 암호화'를 켜고 만든 백업을 사용해 주세요. iCloud 기기 백업으로 옮기면 새 iPhone에서 기록이 열리지 않아요. 가져온 의료 문서와 대화에 보낸 사진의 원본은 기기 백업에 들어가지 않으니 따로 보관해 주세요. 새 iPhone에서 기록을 확인할 때까지 이전 iPhone을 지우지 마세요.";
const shown = () => renderedTexts(screen.toJSON() as RenderedNode);

const snapshot = (unavailableInBuild: boolean): ICloudBackupSnapshot => ({
  status: unavailableInBuild ? undefined : initialICloudBackupStatus,
  unavailableInBuild,
  running: false,
  pending: false,
});

test.each([false, true])(
  "a build without Orot's own backup always shows how to move (embedded: %s)",
  async embedded => {
    mockSnapshot = snapshot(true);
    const observers = jest.spyOn(AppState, 'addEventListener');
    await render(<SettingsBackupSection embedded={embedded} />);
    const nodes = shown();
    const texts = nodes.map(node => node.text);
    // Read after the state that says this build has no backup, title first.
    expect(texts.slice(-3)).toEqual([
      t('backup.state.unavailableInBuild.body'),
      title,
      body,
    ]);
    const [heading, paragraph] = nodes.slice(-2);
    expect(heading!.props.accessibilityRole).toBe('header');
    [heading!, paragraph!].forEach(expectTextGrowsUncut);

    const notice = within(screen.getByTestId('settings-backup-move-notice'));
    expect(notice.queryByRole('button')).toBeNull();
    for (const phase of ['inactive', 'background', 'inactive', 'active']) {
      await act(async () => {
        for (const [event, listener] of observers.mock.calls)
          if (event === 'change') listener(phase as 'active');
      });
      expect(shown().map(node => node.text)).toEqual(texts);
    }
  },
);

test("a build with Orot's own backup does not show the notice", async () => {
  mockSnapshot = snapshot(false);
  await render(<SettingsBackupSection />);
  expect(screen.queryByTestId('settings-backup-move-notice')).toBeNull();
  expect(screen.getByTestId('settings-backup-notes')).toBeTruthy();
});

test('the notice keeps 4.5:1 contrast in light and dark', async () => {
  mockSnapshot = snapshot(true);
  await render(<SettingsBackupSection />);
  const color = (node: { props: { style?: StyleProp<TextStyle> } }) =>
    StyleSheet.flatten(node.props.style)?.color;
  expect(color(screen.getByText(title))).toEqual(appColors.text);
  expect(color(screen.getByText(body))).toEqual(appColors.secondary);
  expect(
    StyleSheet.flatten(
      screen.getByTestId('settings-backup-move-notice').props.style,
    ).backgroundColor,
  ).toEqual(appColors.surface);
  for (const { text, secondary, surface } of Object.values(appColorPalettes)) {
    expect(contrastRatio(text, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(secondary, surface)).toBeGreaterThanOrEqual(4.5);
  }
});
