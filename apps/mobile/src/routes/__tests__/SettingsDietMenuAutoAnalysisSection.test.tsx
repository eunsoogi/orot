import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { DietMenuAnalysisContext } from '../../diet/dietMenuAnalysisPorts';
import type { MealMenuRecognitionGate } from '../../diet/mealMenuRecognitionGate';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../../diet/testSupport/dietMenuAnalysisSupport';
import { t } from '../../i18n';
import { SettingsDietMenuAutoAnalysisSection } from '../SettingsDietMenuAutoAnalysisSection';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}));

async function renderSection(gate: MealMenuRecognitionGate, automatic = true) {
  const ports = fakeDietMenuAnalysis({ gate, automatic });
  const onOpenModelSettings = jest.fn();
  await render(
    <DietMenuAnalysisContext.Provider value={() => ports}>
      <SettingsDietMenuAutoAnalysisSection
        onOpenModelSettings={onOpenModelSettings}
      />
    </DietMenuAnalysisContext.Provider>,
  );
  return { ports, onOpenModelSettings };
}
const toggle = () => screen.getByTestId('settings-diet-menu-auto-toggle');
const status = () => screen.queryByTestId('settings-diet-menu-auto-status');
const openModel = () =>
  screen.queryByRole('button', { name: '모델 설정 열기' });

test('settled on and off have no duplicate status or model text; changing the switch asks nothing', async () => {
  const { ports, onOpenModelSettings } = await renderSection(passedGate());
  await waitFor(() => expect(toggle()).toHaveProp('value', true));
  expect(status()).toBeNull();
  expect(screen.queryByText(/Synthetic provider|Synthetic model/)).toBeNull();
  expect(openModel()).toBeNull();
  await fireEvent(toggle(), 'valueChange', false);
  expect(toggle()).toHaveProp('value', false);
  expect(status()).toBeNull();
  await fireEvent(toggle(), 'valueChange', true);
  expect(toggle()).toHaveProp('value', true);
  expect(status()).toBeNull();
  expect(ports.setAutomatic.mock.calls).toEqual([[false], [true]]);
  expect(onOpenModelSettings).not.toHaveBeenCalled();
});

test('on without a consent points to the model settings', async () => {
  const { ports, onOpenModelSettings } = await renderSection(
    passedGate('consent_required'),
  );
  await waitFor(() =>
    expect(status()).toHaveTextContent(
      '모델 설정에서 메뉴 분류 모델을 선택해 저장하고 식단 사진 전송에 동의하면 등록할 때 자동 분석해요.',
    ),
  );
  await fireEvent.press(openModel()!);
  expect(onOpenModelSettings).toHaveBeenCalledTimes(1);
  await fireEvent(toggle(), 'valueChange', false);
  expect(openModel()).toBeNull();
  // Turning it on again opens nothing by itself.
  await fireEvent(toggle(), 'valueChange', true);
  expect(ports.setAutomatic).toHaveBeenLastCalledWith(true);
  expect(onOpenModelSettings).toHaveBeenCalledTimes(1);
});

test.each(['unselected', 'unsupported', 'unavailable'] as const)(
  'the preference can change while the model is %s',
  async gate => {
    const { ports } = await renderSection({ status: gate });
    await waitFor(() => expect(toggle()).toHaveProp('value', true));
    expect(status()).toBeNull();
    await fireEvent(toggle(), 'valueChange', false);
    expect(ports.setAutomatic).toHaveBeenCalledWith(false);
  },
);

test('a failed read keeps what is shown and never shows off', async () => {
  const { ports } = await renderSection(passedGate());
  await waitFor(() => expect(toggle()).toHaveProp('value', true));
  expect(status()).toBeNull();
  ports.automatic.mockRejectedValue(new Error('locked'));
  ports.check.mockRejectedValue(new Error('locked'));
  await act(async () => ports.subscribeModel.mock.calls[0]![0]());
  expect(toggle()).toHaveProp('value', true);
  expect(status()).toBeNull();
});

test('a model change shows the new state without passing through another one', async () => {
  const { ports } = await renderSection(passedGate());
  await waitFor(() => expect(toggle()).toHaveProp('value', true));
  expect(status()).toBeNull();
  ports.check.mockResolvedValue(passedGate('consent_required'));
  await act(async () => ports.subscribeModel.mock.calls[0]![0]());
  await waitFor(() => expect(openModel()).toBeVisible());
  expect(toggle()).toHaveProp('value', true);
});

test('a choice that was not stored goes back with the reason', async () => {
  const { ports } = await renderSection(passedGate());
  await waitFor(() => expect(toggle()).toHaveProp('value', true));
  expect(status()).toBeNull();
  ports.setAutomatic.mockRejectedValue(new Error('synthetic'));
  await fireEvent(toggle(), 'valueChange', false);
  expect(toggle()).toHaveProp('value', true);
  expect(status()).toHaveTextContent(
    '자동 분석을 끄지 못했어요. 설정에서 다시 확인해 주세요.',
  );
});

test('until the first answer the row keeps a disabled neutral control', async () => {
  const ports = fakeDietMenuAnalysis({ gate: passedGate() });
  ports.automatic.mockImplementation(() => new Promise(() => {}));
  await render(
    <DietMenuAnalysisContext.Provider value={() => ports}>
      <SettingsDietMenuAutoAnalysisSection onOpenModelSettings={jest.fn()} />
    </DietMenuAnalysisContext.Provider>,
  );
  expect(status()).toBeNull();
  expect(screen.queryByTestId('settings-diet-menu-auto-toggle')).toBeNull();
  expect(screen.getByTestId('settings-diet-menu-auto-recover')).toBeDisabled();
});

test('the information describes the analysis without a transfer claim', async () => {
  await renderSection(passedGate('consent_required'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await fireEvent.press(screen.getByTestId('settings-diet-menu-auto-info'));
    expect(alert.mock.calls).toEqual([
      [
        t('settings.dietMenuAuto.title'),
        '식사를 등록하면 AI가 저장한 사진을 분석해 메뉴 이름을 채워요.',
      ],
    ]);
  } finally {
    alert.mockRestore();
  }
});
