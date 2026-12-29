import {
  agreeOnDisclosureSheet,
  openDisclosureFullText,
} from '../../agent/execution/testSupport/consentSheet';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { FeatureDietModelPanel } from '../../providers/selection/FeatureDietModelPanel';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import ProviderSelectionScreen from '../../providers/selection/ProviderSelectionScreen';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import {
  createInferenceConsentStorage,
  inferenceConsentReceipts,
} from '../../storage/inferenceConsentStorage';
import {
  createMealRecordSharingStore,
  mealRecordSharingStore,
} from '../../storage/mealRecordSharingStorage';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../storage/unifiedConsentChoices';
import { classifyDay, dayModel } from '../classifyDayPhotos';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { mealMenuAutoAnalysisStore } from '../mealMenuAutoAnalysisSetting';
import {
  captureMealMenuModel,
  mealMenuClassificationModelStore,
} from '../mealMenuClassificationModel';
import { localMealMenuRecognitionConsent } from '../mealMenuRecognitionConsent';
import { cleanJpeg, lookupFixture } from './mealMenuRecognitionTestSupport';
import {
  mealPhotoVendorDouble,
  mealPhotoVendors,
} from './mealPhotoVendorDouble';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../../navigation/useNavigationRouteActions', () => ({
  useNavigationRouteActions: () => false,
}));

const wait = { timeout: 5000 };

function delegate<T extends object>(target: T, real: T) {
  return (Object.keys(real) as (keyof T)[]).map(name =>
    jest.spyOn(target, name as never).mockImplementation(real[name] as never),
  ) as jest.SpyInstance[];
}

/** The production stores, consents and model settings over one Keychain and one
 * database, in memory unless a file is named. The vendors' HTTP is a double that records
 * every photo it receives. */
export async function mealPhotoSettingsFixture(filename?: string) {
  const meals = await lookupFixture(filename);
  // The app opens its encrypted database for each of these stores.
  const grants = createSettingsConsentStorage(meals.database);
  jest.mocked(settingsConsentRepository).mockResolvedValue(grants);
  const spies = [
    ...delegate(
      inferenceConsentReceipts,
      createInferenceConsentStorage(meals.database),
    ),
    ...delegate(mealMenuAutoAnalysisStore, meals.setting),
    ...delegate(
      unifiedConsentChoicesStore,
      createUnifiedConsentChoicesStore(meals.database),
    ),
    ...delegate(
      mealRecordSharingStore,
      createMealRecordSharingStore(meals.database),
    ),
  ];
  const removeFingerprint = installConsentFingerprint();
  const vendor = mealPhotoVendorDouble();
  const { requests, receivers, connect } = vendor;

  const ports = createDietMenuAnalysisPorts({
    resolveSelected: () => captureMealMenuModel().resolveSelected(),
    captureModel: captureMealMenuModel,
    setting: mealMenuAutoAnalysisStore,
    consent: localMealMenuRecognitionConsent(),
    store: meals.store,
    photos: meals.photoSource,
    fence: () => () => true,
    subscribeModel: () => () => undefined,
  });
  /** What a registration or the button does with one meal, without any screen. */
  async function findMenu(mealId: string, trigger: 'registration' | 'manual') {
    const gate = await ports.check(trigger);
    if ('input' in gate)
      await ports.run({
        mealIds: [mealId],
        photoInput: gate.input,
        signal: new AbortController().signal,
      });
    return gate.status;
  }
  async function sortDay() {
    const model = await dayModel();
    if (model.status !== 'supported') return model.status;
    const { results } = await classifyDay(
      [
        {
          assetLocalId: 'synthetic-photo',
          jpeg: cleanJpeg(9),
          assetAt: '2026-12-07T00:00:00Z',
          contentHash: '0'.repeat(64),
        },
      ],
      model,
      new AbortController().signal,
      jest.fn(),
    );
    return [...results];
  }

  /** The disclosed information with every row opened. */
  const sheet = async () => {
    await screen.findByTestId(
      'inference-disclosure-recipient',
      undefined,
      wait,
    );
    await openDisclosureFullText();
    return screen.getByTestId('inference-disclosure-scope');
  };
  const confirmButton = () => screen.getByTestId('provider-selection-confirm');
  /** The menu or day sorting model section of the model settings. */
  const openPanel = (kind: 'menu' | 'diet', option: ProviderSelectionOption) =>
    render(
      <FeatureDietModelPanel
        kind={kind}
        section={{ active: true, disabled: false, onEngage: jest.fn() }}
        options={[option]}
        cached={[]}
        onBusy={jest.fn()}
      />,
    );
  async function choosePanel(
    kind: 'menu' | 'diet',
    option: ProviderSelectionOption,
  ) {
    const view = await openPanel(kind, option);
    const provider = kind + '-feature-model-provider';
    await waitFor(() => expect(screen.getByTestId(provider)).toBeEnabled());
    const family = systemChoices(provider).find(choice => !choice.disabled)!;
    await chooseSystemOption(provider, family.label);
    await chooseSystemOption(kind + '-feature-model-model', option.displayName);
    return view;
  }
  /** The Conversation model picker of the same settings screen. */
  async function chooseConversation(option: ProviderSelectionOption) {
    const saved = jest.fn();
    const view = await render(
      <ProviderSelectionScreen
        presentation="settings-provider"
        options={[option]}
        requirements={{ inputTypes: ['text'], toolCalling: true }}
        selectionStore={providerSelectionStore}
        onSelectionCommitted={saved}
      />,
    );
    await fireEvent.press(await screen.findByTestId('provider-option-0'));
    await waitFor(() => expect(confirmButton()).toBeEnabled(), wait);
    return { view, saved };
  }

  return {
    ...meals,
    grants,
    ports,
    /** Photos of every request that reached the vendor. */
    requests,
    receivers,
    connect,
    findMenu,
    sortDay,
    choosePanel,
    chooseConversation,
    press: (node: Parameters<typeof fireEvent.press>[0]) =>
      fireEvent.press(node),
    confirm: () => fireEvent.press(confirmButton()),
    sheet,
    /** All text on screen once the consent is open, without line breaks. */
    async shownText() {
      const texts: string[] = [];
      const walk = (node: unknown) => {
        if (typeof node === 'string') texts.push(node);
        else if (Array.isArray(node)) node.forEach(walk);
        else if (node && typeof node === 'object' && 'children' in node)
          walk(node.children);
      };
      await sheet();
      walk(screen.toJSON());
      return texts.join(' ').replace(/\s+/g, ' ');
    },
    allow: agreeOnDisclosureSheet,
    cancel: () =>
      fireEvent.press(screen.getByTestId('inference-disclosure-cancel')),
    async reset() {
      requests.length = receivers.length = 0;
      for (const store of [
        providerSelectionStore,
        mealMenuClassificationModelStore,
        dietClassificationModelStore,
        calendarModelStore,
      ])
        await store.clear();
      for (const id of mealPhotoVendors)
        await apiKeyCredentialStore(apiKeyProviderDescriptor(id)!).removeKey();
      // The first read of each table also creates it.
      await mealMenuAutoAnalysisStore.read();
      await mealRecordSharingStore.read();
      await localMealMenuRecognitionConsent().recorded({
        providerId: 'synthetic',
        modelId: 'synthetic',
        recipient: 'synthetic',
      });
      for (const table of [
        'inference_consent_receipts',
        'meal_menu_auto_analysis',
        'meal_record_sharing',
      ])
        await meals.database.transaction(async tx => {
          await tx.execute(`DELETE FROM ${table}`);
        });
    },
    end() {
      for (const spy of spies) spy.mockRestore();
      vendor.restore();
      removeFingerprint();
      meals.close();
    },
  };
}
