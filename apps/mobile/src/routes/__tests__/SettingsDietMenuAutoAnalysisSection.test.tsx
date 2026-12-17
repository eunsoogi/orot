import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import type { DietMenuAnalysisPorts } from '../../diet/dietMenuAnalysisPorts';
import { DietMenuAnalysisContext } from '../../diet/dietMenuAnalysisPorts';
import { createDietSession, DietSessionContext } from '../../diet/dietSession';
import type { MealMenuRecognitionGate } from '../../diet/mealMenuRecognitionGate';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../../diet/testSupport/dietMenuAnalysisSupport';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { t } from '../../i18n';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { SettingsDietMenuAutoAnalysisSection } from '../SettingsDietMenuAutoAnalysisSection';

const session = createDietSession('2026-12-07');

async function renderSection(
  gate: MealMenuRecognitionGate,
  automatic: boolean,
  onOpenConsent = jest.fn(),
) {
  const ports = fakeDietMenuAnalysis({ gate, automatic });
  await render(
    <DietSessionContext.Provider value={session}>
      <DietMenuAnalysisContext.Provider
        value={() => ports as DietMenuAnalysisPorts}
      >
        <SettingsDietMenuAutoAnalysisSection onOpenConsent={onOpenConsent} />
      </DietMenuAnalysisContext.Provider>
    </DietSessionContext.Provider>,
  );
  await screen.findByTestId('settings-diet-menu-auto-toggle');
  return { ports, onOpenConsent };
}

const toggle = () => screen.getByTestId('settings-diet-menu-auto-toggle');
const noPassiveStatus = () =>
  expect(screen.queryByTestId('settings-diet-menu-auto-status')).toBeNull();
const status = () => screen.getByTestId('settings-diet-menu-auto-status');

beforeEach(() => session.update({ analysis: null }));

test('on has no passive provider copy; turning it off never asks', async () => {
  const { ports, onOpenConsent } = await renderSection(
    passedGate('ready'),
    true,
  );
  expect(toggle().props.value).toBe(true);
  noPassiveStatus();
  ports.automatic.mockResolvedValue(false);
  await fireEvent(toggle(), 'valueChange', false);
  await waitFor(() => expect(ports.decline).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(toggle().props.value).toBe(false));
  expect(onOpenConsent).not.toHaveBeenCalled();
});

test('turning it on with a receipt switches on directly', async () => {
  const { ports, onOpenConsent } = await renderSection(
    passedGate('ready'),
    false,
  );
  noPassiveStatus();
  ports.automatic.mockResolvedValue(true);
  await fireEvent(toggle(), 'valueChange', true);
  await waitFor(() => expect(ports.agree).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(toggle().props.value).toBe(true));
  expect(onOpenConsent).not.toHaveBeenCalled();
});

test('turning it on without a receipt opens the consent step first', async () => {
  const { ports, onOpenConsent } = await renderSection(
    passedGate('consent_required'),
    false,
  );
  await fireEvent(toggle(), 'valueChange', true);
  await waitFor(() => expect(onOpenConsent).toHaveBeenCalledTimes(1));
  expect(ports.agree).not.toHaveBeenCalled();
  expect(session.getState().analysis).toMatchObject({
    mealIds: [],
    next: 'settings',
    gate: { status: 'consent_required' },
  });
});

test('a model without photo input explains it and cannot switch on', async () => {
  await renderSection({ status: 'unsupported' }, false);
  expect(status()).toHaveTextContent(/사진을 받을 수 없어요/);
  expect(toggle()).toBeDisabled();
});

test('a model change re-reads the state', async () => {
  const { ports } = await renderSection(passedGate('ready'), true);
  const listener = ports.subscribeModel.mock.calls[0]![0];
  ports.check.mockResolvedValue({ status: 'unselected' });
  await act(async () => listener());
  await waitFor(() =>
    expect(status()).toHaveTextContent(/사진을 받을 수 없어요/),
  );
});

test('an old receipt does not label a new recipient as enabled and can be switched off', async () => {
  const { ports } = await renderSection(passedGate('ready'), true);
  ports.check.mockResolvedValue(passedGate('consent_required'));
  await act(async () => ports.subscribeModel.mock.calls[0]![0]());
  await waitFor(() =>
    expect(status()).toHaveTextContent('다음 등록 때 전송 동의를 확인해요.'),
  );
  expect(toggle().props.value).toBe(false);
  ports.automatic.mockResolvedValue(false);
  await fireEvent.press(screen.getByTestId('settings-diet-menu-disable'));
  await waitFor(noPassiveStatus);
  expect(ports.decline).toHaveBeenCalledTimes(1);
  expect(ports.agree).not.toHaveBeenCalled();
});

test.each([
  ['supported', null],
  ['unsupportedOS', 'settings.dietMenuAuto.unavailable'],
  ['modelUnsupported', 'settings.dietMenuAuto.unsupported'],
] as const)(
  'Apple on-device %s shows its own reason without transfer wording',
  async (support, copy) => {
    const apple = appleImageInputFixture({ support: { 'on-device': support } });
    const input = await resolveFeaturePhotoInput(apple.onDevice);
    await renderSection(
      input.status === 'supported'
        ? { status: 'consent_required', input }
        : (input as MealMenuRecognitionGate),
      false,
    );
    if (copy) {
      expect(status()).toHaveTextContent(t(copy));
      expect(status()).not.toHaveTextContent(/외부 전송/);
    } else noPassiveStatus();
    if (support === 'unsupportedOS')
      expect(status()).not.toHaveTextContent(/모델로 바꿀/);
  },
);

test('menu analysis info describes AI without a provider or transfer claim', async () => {
  const apple = appleImageInputFixture({
    support: { 'on-device': 'supported' },
  });
  const input = await resolveFeaturePhotoInput(apple.onDevice);
  if (input.status !== 'supported') throw new Error('Expected photo support');
  const { ports } = await renderSection(
    { status: 'consent_required', input },
    false,
  );
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const info = screen.getByTestId('settings-diet-menu-auto-info');
    await fireEvent.press(info);
    ports.check.mockResolvedValue(passedGate('consent_required'));
    await act(async () => ports.subscribeModel.mock.calls[0]![0]());
    await fireEvent.press(info);
    expect(alert.mock.calls).toEqual(
      Array.from({ length: 2 }, () => [
        t('settings.dietMenuAuto.title'),
        '식사를 등록하면 AI가 저장한 사진을 식사당 최대 3장까지 분석해 메뉴 이름을 채워요.',
      ]),
    );
  } finally {
    alert.mockRestore();
  }
});

test('while checking, the row keeps a disabled neutral control and a checking status', async () => {
  const ports = fakeDietMenuAnalysis({
    gate: passedGate('ready'),
    automatic: true,
  });
  ports.check.mockImplementation(() => new Promise(() => {}));
  await render(
    <DietSessionContext.Provider value={session}>
      <DietMenuAnalysisContext.Provider
        value={() => ports as DietMenuAnalysisPorts}
      >
        <SettingsDietMenuAutoAnalysisSection />
      </DietMenuAnalysisContext.Provider>
    </DietSessionContext.Provider>,
  );
  const checking = t('settings.dietMenuAuto.checking');
  expect(status()).toHaveTextContent(checking);
  expect(screen.queryByTestId('settings-diet-menu-auto-toggle')).toBeNull();
  const control = screen.getByTestId('settings-diet-menu-auto-recover');
  expect(control).toBeDisabled();
  expect(control.props.accessibilityLabel).toBe(
    `${t('settings.dietMenuAuto.title')}, ${checking}`,
  );
  expect(control.props.accessibilityValue?.text).toBeUndefined();
  await fireEvent.press(control);
  expect(ports.decline).not.toHaveBeenCalled();
  expect(ports.agree).not.toHaveBeenCalled();
});
