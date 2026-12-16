import { NavigationModal } from '../navigation/NavigationModal';
import { NavigationSheetGrabber } from '../navigation/NavigationSheetGrabber';
import { PillTextInput } from '../layout/PillTextInput';
import { AvatarArtwork as AvatarSymbol } from './AvatarArtwork';
import { appearanceEditorStyles as styles } from './appearanceEditorStyles';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, TextInput, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import {
  avatarIds,
  defaultAssistantName,
  normalizeAssistantName,
} from './appearance';
import type { AssistantAppearance, AvatarId } from './appearance';
import { appearanceStore } from './appearanceStore';
import { OnboardingStepIndicator } from '../onboarding/OnboardingStepIndicator';
import { onboardingStyles } from '../onboarding/onboardingStyles';
import { useOnboardingColumn } from '../onboarding/useOnboardingColumn';
import { useOnboardingHeaderFocus } from '../onboarding/useOnboardingHeaderFocus';

const avatars: Record<AvatarId, { label: string; symbol: string }> = {
  neutral: {
    label: t('assistantAppearance.neutral'),
    symbol: 'face.smiling',
  },
  sun: { label: t('assistantAppearance.sun'), symbol: 'sun.max.fill' },
  leaf: { label: t('assistantAppearance.leaf'), symbol: 'leaf.fill' },
  star: { label: t('assistantAppearance.star'), symbol: 'star.fill' },
};

export { AvatarArtwork as AvatarSymbol } from './AvatarArtwork';

/** Draft selection stays local until one protected transaction succeeds.
 *
 * Settings edits keep the modal presentation and its horizontal lane. First-run
 * onboarding passes `presentation="screen"`, which alone selects the root
 * rendering, the outer-edge indicator and the first-run column: no view
 * controller is presented, so the Health access sheet that may follow needs
 * none. `continues` relabels the button when the Record Sync step comes next. */
export function AppearanceEditor({
  initial,
  onSave,
  onCancel,
  presentation = 'modal',
  continues = false,
  step,
  totalSteps = 0,
}: {
  initial?: AssistantAppearance;
  onSave: (value: AssistantAppearance) => void;
  onCancel?: () => void;
  presentation?: 'modal' | 'screen';
  continues?: boolean;
  step?: number;
  totalSteps?: number;
}) {
  const title = useOnboardingHeaderFocus();
  const column = useOnboardingColumn();
  const screen = presentation === 'screen';
  const stepped = step !== undefined && totalSteps >= 2;
  const [avatar, setAvatar] = useState<AvatarId | null>(
    initial?.avatar ?? null,
  );
  const [name, setName] = useState(initial?.name ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  async function save() {
    if (!avatar || saving.current) return;
    let normalized: string | null;
    try {
      normalized = normalizeAssistantName(name);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message === 'length'
          ? t('assistantAppearance.invalidLength')
          : t('assistantAppearance.invalidCharacters'),
      );
      return;
    }
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      onSave(await appearanceStore.save({ avatar, name: normalized }));
    } catch {
      setError(t('assistantAppearance.saveError'));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const nameInput = {
    accessibilityLabel: t('assistantAppearance.nameLabel'),
    accessibilityLabelledBy: 'assistant-name-label',
    value: name,
    onChangeText: setName,
    placeholder: t('assistantAppearance.namePlaceholder'),
    placeholderTextColor: appColors.secondary,
    returnKeyType: 'done' as const,
  };
  const dismiss = () => {
    if (!saving.current) onCancel?.();
  };
  const content = (
    <SafeAreaLayout
      scrollable
      horizontalScrollContent={!screen}
      outerScrollIndicator={screen}
      scrollTestID="assistant-appearance-scroll"
      scrollContentStyle={[
        styles.content,
        screen && styles.onboardingContent,
        screen && column,
      ]}
    >
      {stepped ? (
        <OnboardingStepIndicator current={step} total={totalSteps} />
      ) : null}
      <AppText
        ref={screen ? title : undefined}
        accessibilityRole="header"
        style={[
          styles.title,
          !screen && styles.editorTitle,
          stepped && onboardingStyles.titleAfterSteps,
        ]}
      >
        {t(
          initial ? 'assistantAppearance.title' : 'assistantAppearance.welcome',
        )}
      </AppText>
      <AppText>{t('assistantAppearance.introduction')}</AppText>
      <View style={styles.preview}>
        <View style={styles.previewDisc}>
          {avatar ? (
            <AvatarSymbol avatar={avatar} size={156} />
          ) : (
            <AppSymbol
              name="person.crop.circle.dashed"
              size={72}
              color={appColors.secondary}
            />
          )}
        </View>
        <AppText style={styles.previewName}>
          {name.trim() || defaultAssistantName}
        </AppText>
      </View>
      <View style={styles.choices}>
        {avatarIds.map(id => (
          <Pressable
            key={id}
            testID={`assistant-appearance-avatar-${id}`}
            accessibilityRole="radio"
            accessibilityLabel={avatars[id].label}
            accessibilityState={{ checked: avatar === id }}
            onPress={() => setAvatar(id)}
            style={styles.choice}
          >
            <View style={[styles.choiceDisc, avatar === id && styles.selected]}>
              <AvatarSymbol avatar={id} size={60} />
            </View>
            <AppText>
              {avatars[id].label}
              {avatar === id ? ` ${t('assistantAppearance.selected')}` : ''}
            </AppText>
          </Pressable>
        ))}
      </View>
      <AppText nativeID="assistant-name-label">
        {t('assistantAppearance.nameOptional')}
      </AppText>
      {screen ? (
        <TextInput {...nameInput} style={styles.input} />
      ) : (
        <PillTextInput
          {...nameInput}
          containerTestID="assistant-appearance-name-field"
        />
      )}
      <AppText>{t('assistantAppearance.nameHelp')}</AppText>
      <AppText>{t('assistantAppearance.privacy')}</AppText>
      {error ? (
        <AppText accessibilityRole="alert" style={styles.error}>
          {error}
        </AppText>
      ) : null}
      <AppButton
        testID="assistant-appearance-save"
        title={t(
          initial
            ? 'assistantAppearance.save'
            : continues
              ? 'assistantAppearance.continue'
              : 'assistantAppearance.start',
        )}
        disabled={!avatar}
        busy={busy}
        onPress={save}
      />
      {onCancel ? (
        <AppButton
          title={t('assistantAppearance.cancel')}
          variant="cancel"
          disabled={busy}
          onPress={dismiss}
        />
      ) : null}
    </SafeAreaLayout>
  );
  if (screen) return content;
  return (
    <NavigationModal
      visible
      presentationStyle="pageSheet"
      contentBackgroundColor={appColors.background}
      allowSwipeDismissal={!busy}
      onRequestClose={dismiss}
      testID="assistant-appearance-sheet"
    >
      <NavigationSheetGrabber testID="assistant-appearance-sheet-grabber" />
      {content}
    </NavigationModal>
  );
}
