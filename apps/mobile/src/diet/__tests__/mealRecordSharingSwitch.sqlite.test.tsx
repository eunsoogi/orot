import { Alert } from 'react-native';
import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  addedMaterial,
  makeSummary,
  recordSummaryRequests,
  seedSummaryDay,
  summaryMenu,
} from '../../aiFeatures/integration/testSupport/settingsDailySummary';
import { SettingsDietRecordSharingSection } from '../../routes/SettingsDietRecordSharingSection';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { withDatabasePath } from '../../../test-support/withMigratedDatabase';
import { agreeToMealPhotos } from '../testSupport/agreeToMealPhotos';
import {
  olderDailyRows,
  rewriteStoredConsent,
  withoutMeals,
} from '../testSupport/rewriteStoredConsent';
// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: () => ({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss: () => () => undefined,
  }),
}));
const mealText =
  '하루 요약과 진료 질문에 필요한 식단 기록(식사 시각, 끼니, 메뉴 이름)을 글로만 보내요.';
const summaryText = '하루 요약을 만들 때 가져온 진료 문서의 제목';
const switchText = '식단 설정에서 식단 기록 공유를 켰을 때만 보내요.';
const needsConsent =
  '모델 설정에서 대화 모델을 선택해 저장하고 동의하면 식단 기록 공유를 켤 수 있어요.';
const toggleId = 'settings-diet-record-sharing-toggle';
const sheets = () => screen.queryAllByTestId('inference-disclosure-sheet');
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
let sent: string[];
beforeEach(async () => {
  f = await mealPhotoSettingsFixture();
  await f.reset();
  await seedSummaryDay(f.database);
  sent = recordSummaryRequests();
});
afterEach(() => f.end());
const openDiet = async () => {
  const view = await render(<SettingsDietRecordSharingSection />);
  const toggle = await screen.findByTestId(toggleId);
  return {
    view,
    value: toggle.props.value as boolean,
    disabled: toggle.props.disabled as boolean,
  };
};
async function press(on: boolean) {
  const { view } = await openDiet();
  await fireEvent(screen.getByTestId(toggleId), 'valueChange', on);
  await waitFor(() =>
    expect(screen.getByTestId(toggleId)).toHaveProp('value', on),
  );
  await act(async () => {});
  expect(sheets()).toHaveLength(0);
  await view.unmount();
}
const shown = async () => {
  const { view, value, disabled } = await openDiet();
  const text = screen.queryByTestId('settings-diet-record-sharing-status')
    ?.props.children as string | undefined;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await fireEvent.press(
      screen.getByTestId('settings-diet-record-sharing-info'),
    );
    return {
      value,
      disabled,
      text,
      infoNeedsConsent: alert.mock.calls[0]?.[1]?.includes(needsConsent),
    };
  } finally {
    alert.mockRestore();
    await view.unmount();
  }
};
/** Makes the summary; the bodies of its requests that reached the vendor. */
const summarize = async () => {
  sent.length = 0;
  await makeSummary(f.database);
  return [...sent];
};

test('the consent of an outside Conversation model names meal records and leaves the switch off', async () => {
  await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  const { view, saved } = await f.chooseConversation(
    await f.connect('anthropic-api'),
  );
  await f.confirm();
  const text = await f.shownText();
  expect(text).toContain(mealText);
  expect(text).toContain(switchText);
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  await view.unmount();
  expect(await shown()).toEqual({
    value: false,
    disabled: false,
    text: undefined,
    infoNeedsConsent: false,
  });
  const bodies = await summarize();
  expect(bodies.length).toBeGreaterThan(0);
  expect(bodies.join('')).not.toContain(summaryMenu);
});

test('the switch alone decides whether the next summary carries meal records', async () => {
  await agreeToMealPhotos(f);
  const consent = await f.grants.read('conversation');
  await press(true);
  expect((await summarize()).join('')).toContain(summaryMenu);
  await press(false);
  const bodies = await summarize();
  expect(bodies.length).toBeGreaterThan(0);
  expect(bodies.join('')).not.toContain(summaryMenu);
  expect(await f.grants.read('conversation')).toEqual(consent);
});

/** Which of the named materials the full text starts with. */
const firstNamed = (text: string) =>
  [mealText, summaryText, '질문과 대화']
    .map(part => [text.indexOf(part), part] as const)
    .filter(([at]) => at >= 0)
    .sort(([left], [right]) => left - right)[0]?.[1];
test('a consent without meal records turns the switch off until the next save names them once', async () => {
  const option = await agreeToMealPhotos(f);
  await rewriteStoredConsent(f.grants, withoutMeals);
  expect(await shown()).toEqual({
    value: false,
    disabled: true,
    text: undefined,
    infoNeedsConsent: true,
  });
  // The older consent stays valid for what it named.
  const bodies = await summarize();
  expect(bodies.length).toBeGreaterThan(0);
  expect(bodies.join('')).not.toContain(summaryMenu);

  const save = await f.chooseConversation(option);
  await f.confirm();
  const text = await f.shownText();
  expect(firstNamed(text)).toBe(mealText);
  await f.allow();
  await waitFor(() => expect(save.saved).toHaveBeenCalledTimes(1));
  await save.view.unmount();
  expect(await shown()).toMatchObject({ value: false, disabled: false });
  const again = await f.chooseConversation(option);
  await f.confirm();
  await waitFor(() => expect(again.saved).toHaveBeenCalledTimes(1));
  expect(sheets()).toHaveLength(0);
  await again.view.unmount();
});

test.each([
  ['meal records', true],
  ['no meal records', false],
])(
  'a database of the earlier app whose consent named %s starts with the switch: %s',
  (_name, on) =>
    withDatabasePath(true, async filename => {
      f.end();
      f = await mealPhotoSettingsFixture(filename);
      await agreeToMealPhotos(f);
      if (!on) await rewriteStoredConsent(f.grants, withoutMeals);
      await seedSummaryDay(f.database);
      // The earlier app had no record of the switch besides that consent.
      await f.database.execute('DROP TABLE meal_record_sharing');
      f.end();
      f = await mealPhotoSettingsFixture(filename);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
      sent = recordSummaryRequests();
      expect(await shown()).toMatchObject({ value: on, disabled: !on });
      expect((await summarize()).join('').includes(summaryMenu)).toBe(on);
      // The consent that names them later does not turn it on.
      if (!on) await agreeToMealPhotos(f);
      expect(await shown()).toMatchObject({ value: on, disabled: false });
    }),
);

test('after a withdrawal the switch is off, and stays off under a new consent', async () => {
  await agreeToMealPhotos(f);
  await press(true);
  await resetInferenceConsentReceipts();
  expect(await shown()).toEqual({
    value: false,
    disabled: true,
    text: undefined,
    infoNeedsConsent: true,
  });
  await agreeToMealPhotos(f);
  expect(await shown()).toMatchObject({ value: false, disabled: false });
});

test('while overseas transfer is not selected the switch cannot be turned on, and nothing changes or is sent', async () => {
  await agreeToMealPhotos(f);
  await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  const consent = await f.grants.read('conversation');
  expect(consent).not.toBeNull();
  const { view, value, disabled } = await openDiet();
  expect([value, disabled]).toEqual([false, true]);
  await fireEvent(screen.getByTestId(toggleId), 'valueChange', true);
  await act(async () => {});
  expect(screen.getByTestId(toggleId)).toHaveProp('value', false);
  expect(sheets()).toHaveLength(0);
  await view.unmount();
  expect(await unifiedConsentChoicesStore.read()).toMatchObject({
    overseasTransfer: false,
  });
  expect(await f.grants.read('conversation')).toEqual(consent);
  expect(await summarize()).toEqual([]);
});

test('an older consent makes the summary with what it names, and the next save names the rest first', async () => {
  const option = await agreeToMealPhotos(f);
  await rewriteStoredConsent(f.grants, olderDailyRows);
  const older = await f.grants.read('conversation');
  const before = await summarize();
  expect(before).toHaveLength(2);
  expect(before.join('')).not.toContain(addedMaterial);
  expect(await f.grants.read('conversation')).toEqual(older);

  const { view, saved } = await f.chooseConversation(option);
  await f.confirm();
  expect(firstNamed(await f.shownText())).toBe(summaryText);
  expect(sheets()).toHaveLength(1);
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  await view.unmount();
  expect((await summarize()).join('')).toContain(addedMaterial);
});
