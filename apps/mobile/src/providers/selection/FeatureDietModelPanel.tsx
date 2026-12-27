import { apiKeyCatalogOptionCurrent } from '../apiKey/apiKeySelectionOptions';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import {
  dietClassificationModelStore,
  dietClassificationOption,
  loadDietClassificationSelection,
} from '../../diet/dietClassificationModel';
import {
  mealMenuClassificationModelStore,
  mealMenuClassificationOption,
  loadMealMenuClassificationSelection,
} from '../../diet/mealMenuClassificationModel';
import { useDietDecisionsPicker } from './useDietDecisionsCatalog';
import { prepareFeaturePhotoModelAccount } from '../calendarDecisions/mealPhotoDecisionsAdapter';
import { isMenuResponsesOptionCurrent } from '../openAiResponses/openAiResponsesMenuAdapter';
import { useFeatureModelCommit } from './FeatureModelCommitSurface';
import { useNavigationRouteActions } from '../../navigation/useNavigationRouteActions';
import { FeatureLanguageModelPicker } from './FeatureLanguageModelPicker';
import type { FeatureSectionState } from './FeatureSectionState';
import { useMealPhotoConsent } from './useMealPhotoConsent';
import type {
  ChatGPTAccountSetup,
  ProviderSelection,
  ProviderSelectionOption,
} from './types';

/** Day classification uses its own selection, not Calendar's grant or the menu-photo model.
 * A choice that sends photos out is saved only after the unified consent of its model. */
export function FeatureDietModelPanel({
  section,
  options: baseOptions,
  cached,
  chatGPTSetup,
  onBusy,
  apiKeyCatalog,
  kind = 'diet',
  extras,
}: {
  readonly kind?: 'diet' | 'menu';
  readonly extras?: Pick<
    ComponentProps<typeof FeatureLanguageModelPicker>,
    'extraFamily' | 'extraCatalogAction'
  >;
  readonly section: FeatureSectionState;
  readonly options: readonly ProviderSelectionOption[];
  readonly cached: readonly ProviderSelectionOption[];
  readonly chatGPTSetup?: ChatGPTAccountSetup;
  readonly onBusy: (pending: boolean, saving: boolean) => void;
  readonly apiKeyCatalog?: ComponentProps<
    typeof FeatureLanguageModelPicker
  >['apiKeyCatalog'];
}) {
  const menu = kind === 'menu';
  const store = menu
    ? mealMenuClassificationModelStore
    : dietClassificationModelStore;
  const loadSelection = menu
    ? loadMealMenuClassificationSelection
    : loadDietClassificationSelection;
  const allows = menu ? mealMenuClassificationOption : dietClassificationOption;
  const [saved, setSaved] = useState<ProviderSelection | null>(null);
  const [pending, setPending] = useState<ProviderSelectionOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  const focused = useIsFocused();
  const { options, pickerProps } = useDietDecisionsPicker(
    !menu && focused,
    baseOptions,
  );
  const { confirm, consent } = useMealPhotoConsent({
    use: menu ? 'menu' : 'day',
    focused,
    blocked: Boolean(pending) || saving || section.disabled,
    onFailed: () => setSaveError(true),
  });
  const epoch = useRef(0);
  const activeRequest = useRef(false);
  const mounted = useRef(false);
  const authority = useRef({ focused, pending, options });
  authority.current = { focused, pending, options };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      epoch.current += 1;
    };
  }, []);
  useEffect(() => {
    if (!focused) {
      epoch.current += 1;
      return;
    }
    let current = true;
    loadSelection().then(
      value => {
        if (!current) return;
        setSaved(value);
        setLoadError(false);
        setLoading(false);
      },
      () => {
        if (!current) return;
        setLoadError(true);
        setLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [focused, loadSelection]);
  useEffect(() => {
    onBusy(Boolean(pending), saving);
  }, [pending, saving, onBusy]);
  const exact = (choice: ProviderSelectionOption) =>
    authority.current.options.some(
      item =>
        item.provider === choice.provider &&
        item.modelId === choice.modelId &&
        allows(item) &&
        isMenuResponsesOptionCurrent(item) &&
        apiKeyCatalogOptionCurrent(item),
    );
  const confirmChoice = async () => {
    if (!focused || !section.active || loading || loadError) return;
    if (activeRequest.current || !pending || !exact(pending)) return;
    const stamp = ++epoch.current;
    const current = () =>
      stamp === epoch.current &&
      authority.current.focused &&
      authority.current.pending === pending &&
      exact(pending);
    activeRequest.current = true;
    setSaving(true);
    setSaveError(false);
    try {
      const captured = store.liveWitness();
      if (!captured) throw new Error('Feature photo model selection changing');
      const grant = await confirm(pending, current);
      if (!grant) return;
      const expected = await store.loadStrict();
      const target = {
        providerId: pending.provider.id,
        modelId: pending.modelId,
      };
      const canWrite = await prepareFeaturePhotoModelAccount(
        kind,
        pending,
        current,
      );
      const committed = await store.replaceOwned(
        expected,
        target,
        captured,
        canWrite,
      );
      if (!canWrite() || !committed?.())
        throw new Error('Feature photo model selection changed');
      setSaved(target);
      await grant(canWrite);
      setPending(null);
    } catch {
      if (mounted.current && stamp === epoch.current) setSaveError(true);
    } finally {
      activeRequest.current = false;
      if (mounted.current) setSaving(false);
    }
  };
  // Not awaited by the button: its consent can stay open for as long as it is read.
  const save = () => {
    confirmChoice().catch(() => undefined);
  };
  const disabled =
    loading || loadError || saving || !pending || !exact(pending);
  const label = t('modelSettings.confirmLanguage');
  const action = {
    id: 'confirm-' + kind + '-model',
    label,
    testID: 'provider-selection-confirm',
    busy: saving,
  };
  const featureCommit = useFeatureModelCommit(
    section.active && pending
      ? {
          ...action,
          blocked: disabled,
          onSave: save,
        }
      : undefined,
  );
  const hasDock = useNavigationRouteActions(
    [
      {
        ...action,
        accessibilityLabel: label,
        systemImageName: 'checkmark',
        disabled,
        onPress: save,
      },
    ],
    section.active && !featureCommit,
  );
  return (
    <>
      <FeatureLanguageModelPicker
        {...(extras ?? pickerProps)}
        testID={kind + '-feature-model'}
        feature={kind}
        options={options}
        cached={cached}
        chatGPTSetup={chatGPTSetup}
        saved={saved}
        pending={pending}
        disabled={loading || loadError || saving || section.disabled}
        allows={allows}
        onChoose={option => {
          setPending(option);
          setSaveError(false);
        }}
        active={section.active}
        onEngage={section.onEngage}
        apiKeyCatalog={apiKeyCatalog}
      />
      {consent}
      {saveError ? (
        <AppText accessibilityRole="alert">
          {t('provider.selection.storageSaveError')}
        </AppText>
      ) : null}
      {section.active && pending && !featureCommit && !hasDock ? (
        <AppButton
          title={label}
          testID="provider-selection-confirm"
          disabled={disabled}
          onPress={save}
        />
      ) : null}
    </>
  );
}
