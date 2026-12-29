import '../../../test-support/mocks/hiddenSymbols';
import { screen } from '@testing-library/react-native';
import {
  installResult,
  press,
  renderGate,
  setup,
} from '../testSupport/firstRunRestoreGateTestSupport';

jest.mock(
  '../../layout/SafeAreaLayout',
  () => (p: { children: never }) => p.children,
);
jest.mock('../StartupLoadingScreen', () => ({
  StartupLoadingScreen: () => null,
}));

test('says that consents were left out only when the backup held some', async () => {
  const line =
    '외부 전송 동의와 메뉴 자동 분석은 복원하지 않았어요. 사용하려면 설정에서 다시 선택해 주세요.';
  for (const consentsRemoved of [true, false]) {
    const { dependencies } = setup({
      restore: jest.fn(async () => ({ ...installResult, consentsRemoved })),
    });
    await renderGate(dependencies);
    await press('first-run-restore-run');
    expect(screen.getByText('복원을 마쳤어요')).toBeTruthy();
    // By default a query leaves out what VoiceOver cannot reach.
    const shown = screen.queryAllByText(line);
    expect(shown).toHaveLength(consentsRemoved ? 1 : 0);
    if (consentsRemoved) {
      expect(shown[0]).toBeVisible();
      expect(shown[0]).not.toHaveProp('accessible', false);
    }
    await screen.unmount();
  }
});
