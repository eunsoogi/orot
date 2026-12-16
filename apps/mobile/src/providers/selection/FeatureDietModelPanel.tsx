import { useEffect, useRef, useState } from 'react';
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
import type {
  ChatGPTAccountSetup,
  ProviderSelection,
  ProviderSelectionOption,
} from './types';

type Busy = (pending: boolean, saving: boolean) => void;

/** Day classification uses its own selection, not Calendar's grant or the menu-photo model. */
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
    React.ComponentProps<typeof FeatureLanguageModelPicker>,
    'extraFamily' | 'extraCatalogAction'
  >;
  readonly section: FeatureSectionState;
  readonly options: readonly ProviderSelectionOption[];
  readonly cached: readonly ProviderSelectionOption[];
  readonly chatGPTSetup?: ChatGPTAccountSetup;
  readonly onBusy: Busy;
  readonly apiKeyCatalog?: React.ComponentProps<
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
        isMenuResponsesOptionCurrent(item),
    );
  const save = async () => {
    if (
      !focused ||
      !section.active ||
      loading ||
      loadError ||
      activeRequest.current ||
      !pending ||
      !exact(pending)
    )
      return;
    const captured = store.liveWitness();
    if (!captured) {
      setSaveError(true);
      return;
    }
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
      setPending(null);
    } catch {
      if (mounted.current && stamp === epoch.current) setSaveError(true);
    } finally {
      activeRequest.current = false;
      if (mounted.current) setSaving(false);
    }
  };
  const disabled =
    loading || loadError || saving || !pending || !exact(pending);
  const label = t('modelSettings.confirmLanguage');
  const featureCommit = useFeatureModelCommit(
    section.active && pending
      ? {
          label,
          id: 'confirm-' + kind + '-model',
          testID: 'provider-selection-confirm',
          blocked: disabled,
          busy: saving,
          reason:
            disabled && !saving ? t('modelSettings.accountReadFailed') : null,
          onSave: save,
        }
      : undefined,
  );
  const hasDock = useNavigationRouteActions(
    [
      {
        id: 'confirm-' + kind + '-model',
        label,
        accessibilityLabel: label,
        testID: 'provider-selection-confirm',
        systemImageName: 'checkmark',
        disabled,
        busy: saving,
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
        photoKind={kind}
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
      {loadError || saveError ? (
        <AppText accessibilityRole="alert">
          {t(
            saveError
              ? 'provider.selection.storageSaveError'
              : 'modelSettings.accountReadFailed',
          )}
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
