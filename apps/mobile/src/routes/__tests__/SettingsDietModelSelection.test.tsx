import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  getGenericPassword,
  type UserCredentials,
} from 'react-native-keychain';
import {
  ModelSettingsServicesContext,
  useModelSettingsServices,
} from '../../agent/execution/ModelSettingsServices';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import {
  dietClassificationModelStore,
  loadDietClassificationSelection,
} from '../../diet/dietClassificationModel';
import { loadPrivateCloudComputeOption } from '../../providers/selection/privateCloudCompute';
import { verifyDietDecisionsSelection } from '../testSupport/verifyDietDecisionsSelection';
import { SettingsProviderRoute } from '../SettingsProviderRoute';
import { createSettingsDietModelFixture } from '../testSupport/settingsDietModelFixture';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));
jest.mock('../../providers/selection/privateCloudCompute', () => ({
  ...jest.requireActual('../../providers/selection/privateCloudCompute'),
  loadPrivateCloudComputeOption: jest.fn(),
}));

const { legacy, next, selectionOf, store, serviceDependencies } =
  createSettingsDietModelFixture();

function Fixture() {
  return (
    <SettingsProviderRoute
      actions={
        {
          route: { key: 'synthetic-feature-models', name: 'settings-provider' },
          onBack: async () => true,
          push: jest.fn(),
        } as never
      }
      onSelectionCommitted={jest.fn()}
      serviceDependencies={serviceDependencies as never}
    />
  );
}

test('inherits the existing day-classifier choice until a confirmed different slot survives Settings reopen', async () => {
  jest.mocked(loadPrivateCloudComputeOption).mockResolvedValue(next);
  await calendarModelStore.save(selectionOf(legacy));
  let view = await render(<Fixture />);
  const model = () => screen.getByTestId('diet-feature-model-model');
  await waitFor(() =>
    expect(model()).toHaveProp('accessibilityValue', {
      text: 'Apple Intelligence',
    }),
  );
  expect(await dietClassificationModelStore.loadStrict()).toBeNull();
  const choose = () =>
    chooseSystemOption('diet-feature-model-model', '새 식단 모델');
  const footer = () => within(screen.getByTestId('feature-model-commit'));
  await choose();
  expect(await dietClassificationModelStore.loadStrict()).toBeNull();
  expect(footer().queryByTestId('provider-selection-cancel')).toBeNull();
  await view.unmount();
  view = await render(<Fixture />);
  await waitFor(() =>
    expect(model()).toHaveProp('accessibilityValue', {
      text: 'Apple Intelligence',
    }),
  );
  expect(await dietClassificationModelStore.loadStrict()).toBeNull();
  await choose();
  await fireEvent.press(footer().getByTestId('provider-selection-confirm'));
  await waitFor(async () => {
    expect(await dietClassificationModelStore.loadStrict()).toEqual(
      expect.objectContaining(selectionOf(next)),
    );
  });
  expect(await calendarModelStore.loadStrict()).toEqual(
    expect.objectContaining(selectionOf(legacy)),
  );
  expect(store.save).not.toHaveBeenCalled();
  await view.unmount();
  await render(<Fixture />);
  await waitFor(() =>
    expect(model()).toHaveProp('accessibilityValue', { text: '새 식단 모델' }),
  );
  expect(screen.getByTestId('calendar-feature-model-model')).toHaveProp(
    'accessibilityValue',
    {
      text: 'Apple Intelligence',
    },
  );
});

test('an unreadable existing slot cannot inherit the unrelated Calendar model', async () => {
  const original = jest.mocked(getGenericPassword).getMockImplementation();
  jest.mocked(getGenericPassword).mockImplementationOnce(async () => ({
    username: 'synthetic-member',
    password: 'malformed',
    service: 'synthetic',
    storage: 'synthetic' as UserCredentials['storage'],
  }));
  await expect(loadDietClassificationSelection()).rejects.toThrow();
  if (original) jest.mocked(getGenericPassword).mockImplementation(original);
});

test.each(['calendar', 'diet'] as const)(
  '%s reports a rejected save without changing or cancelling the selected draft',
  async feature => {
    await calendarModelStore.save(selectionOf(legacy));
    await dietClassificationModelStore.clear();
    jest.mocked(loadPrivateCloudComputeOption).mockResolvedValue(next);
    const reject = async () => {
      throw new Error('Synthetic selection storage unavailable');
    };
    const failCalendar = jest.fn(reject);
    const failDiet = jest
      .spyOn(dietClassificationModelStore, 'replaceOwned')
      .mockImplementationOnce(reject);
    function RejectedWriter() {
      const services = useModelSettingsServices();
      return (
        <ModelSettingsServicesContext.Provider
          value={{ ...services, saveConsent: failCalendar }}
        >
          <Fixture />
        </ModelSettingsServicesContext.Provider>
      );
    }
    const view = await render(<RejectedWriter />);
    try {
      const picker = feature + '-feature-model-model';
      await waitFor(() =>
        expect(screen.getByTestId(picker)).toHaveProp('accessibilityValue', {
          text: 'Apple Intelligence',
        }),
      );
      await chooseSystemOption(picker, '새 식단 모델');
      const save = screen.getByTestId('provider-selection-confirm');
      expect(screen.getAllByTestId('provider-selection-confirm')).toHaveLength(
        1,
      );
      await fireEvent.press(save);
      expect(
        await screen.findByText(
          'AI 선택을 저장하지 못했어요. 다시 시도해 주세요.',
        ),
      ).toBeVisible();
      expect(save).toHaveAccessibleName('저장');
      expect(
        screen.queryByText('계정을 읽지 못했습니다. 화면을 다시 열어 주세요.'),
      ).toBeNull();
      expect(
        feature === 'calendar' ? failCalendar : failDiet,
      ).toHaveBeenCalledTimes(1);
      expect(
        feature === 'calendar' ? failDiet : failCalendar,
      ).not.toHaveBeenCalled();
      expect(await calendarModelStore.loadStrict()).toEqual(
        expect.objectContaining(selectionOf(legacy)),
      );
      expect(await dietClassificationModelStore.loadStrict()).toBeNull();
      expect(screen.queryByTestId('provider-selection-cancel')).toBeNull();
      expect(screen.getByTestId('provider-selection-confirm')).toBeVisible();
      expect(await dietClassificationModelStore.loadStrict()).toBeNull();
    } finally {
      failDiet.mockRestore();
      await view.unmount();
    }
  },
);
test('opens Diet-only Decisions and needs a separate photo receipt to dispatch', async () => {
  await dietClassificationModelStore.clear();
  await calendarModelStore.save(selectionOf(legacy));
  jest.mocked(loadPrivateCloudComputeOption).mockResolvedValue(next);
  await verifyDietDecisionsSelection(() => render(<Fixture />));
  expect(await calendarModelStore.loadStrict()).toEqual(
    expect.objectContaining(selectionOf(legacy)),
  );
});
