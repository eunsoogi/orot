import type { ComponentRef } from 'react';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import { StyleSheet, View, type Text as NativeText } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppButtonProgress } from '../layout/AppButtonProgress';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { useMealPhotoImportProgress } from './useMealPhotoImportProgress';
import { useAnnounceDietExportProgress } from './dietExportAnnouncement';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

interface DietNoticeAction {
  readonly title: string;
  readonly accessibilityLabel?: string;
  readonly summary?: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly testID: string;
}

export interface DietNoticeContent {
  readonly message: string;
  /** Offers "등록한 식사 보기" for a photo that already belongs to this meal. */
  readonly existingMealId?: string;
  /** Overrides the screen's tone, such as a failed export (DESIGN_SPEC 6.2). */
  readonly tone?: 'warning' | 'danger';
  /** Offers "다시 시도", such as after stamped copies for an export could not be made. */
  readonly onRetry?: () => void;
  /** One follow-up that belongs to this notice, such as opening a prepared review. */
  readonly action?: DietNoticeAction;
  readonly retryActions?: readonly DietNoticeAction[];
}

/** An inline notice after adding photos; it stays until the next add or a dismissal. */
export function DietNotice({
  notice,
  onOpenMeal,
  tone = 'warning',
  action = notice.action,
  focusKey,
  testID = 'diet-notice',
}: {
  readonly notice: DietNoticeContent;
  readonly onOpenMeal?: (mealId: string) => void;
  /** `info` is the neutral tone for a result to check, such as menus the AI filled in. */
  readonly tone?: 'info' | 'warning' | 'danger';
  /** One follow-up, such as "다시 찾기" or "설정으로 이동". */
  readonly action?: DietNoticeAction;
  readonly focusKey?: string;
  readonly testID?: string;
}) {
  const { existingMealId, onRetry } = notice;
  const ref = useAccessibilityFocus<ComponentRef<typeof NativeText>>(focusKey);
  const shownTone = notice.tone ?? tone;
  return (
    <View
      accessibilityLiveRegion={focusKey ? 'none' : 'polite'}
      style={[styles.box, styles[shownTone]]}
      testID={testID}
    >
      <Text
        ref={ref}
        accessibilityRole={focusKey ? undefined : 'alert'}
        style={styles.text}
      >
        {notice.message}
      </Text>
      {existingMealId && onOpenMeal ? (
        <AppButton
          accessibilityRole="link"
          onPress={() => onOpenMeal(existingMealId)}
          size="compact"
          testID="diet-notice-open-existing"
          title={t('diet.openExisting')}
          variant="secondary"
        />
      ) : null}
      {onRetry ? (
        <AppButton
          onPress={onRetry}
          size="compact"
          testID="diet-notice-retry"
          title={t('diet.retry')}
          variant="secondary"
        />
      ) : null}
      {notice.retryActions?.map(retry => (
        <AppButton
          key={retry.testID}
          accessibilityLabel={retry.accessibilityLabel}
          disabled={retry.disabled}
          onPress={retry.onPress}
          size="compact"
          summary={retry.summary}
          testID={retry.testID}
          title={retry.title}
          variant="secondary"
        />
      ))}
      {action ? (
        <AppButton
          disabled={action.disabled}
          onPress={action.onPress}
          size="compact"
          testID={action.testID}
          title={action.title}
          variant="secondary"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: appRadii.control,
    gap: appSpacing.sm,
    padding: appSpacing.cozy,
  },
  info: { backgroundColor: appColors.primarySoft },
  warning: { backgroundColor: appColors.warningSurface },
  danger: { backgroundColor: appColors.dangerSurface },
  progress: {
    alignItems: 'center',
    backgroundColor: appColors.surface,
    flexDirection: 'row',
  },
  grow: { flexShrink: 1 },
  text: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
});

/** "내보낼 사진을 준비하고 있어요." once preparing an export takes over a second. */
export function DietExportProgress() {
  const message = t('diet.export.preparing');
  useAnnounceDietExportProgress(message);
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.box, styles.progress]}
      testID="diet-export-preparing"
    >
      <AppButtonProgress color={appColors.secondary} />
      <Text accessibilityRole="alert" style={[styles.text, styles.grow]}>
        {message}
      </Text>
    </View>
  );
}

/** The one progress banner: an export being prepared, or photos being added. The count of an
 * import changes with every photo, so it is not a live region; its hook speaks now and then. */
export function DietProgress({
  exporting,
  adding,
  operationId,
  cancel,
}: {
  readonly exporting: boolean;
  readonly adding: boolean;
  readonly operationId?: string;
  readonly cancel?: () => void;
}) {
  const importing = useMealPhotoImportProgress(adding, operationId);
  if (exporting) return <DietExportProgress />;
  if (!importing && !cancel) return null;
  return (
    <View style={[styles.box, styles.progress]} testID="diet-import-progress">
      {importing ? (
        <>
          <AppButtonProgress color={appColors.secondary} />
          <Text style={[styles.text, styles.grow]}>{importing}</Text>
        </>
      ) : null}
      {cancel ? (
        <AppButton
          accessibilityLabel={t('diet.import.cancel')}
          title={t('diet.cancel')}
          onPress={cancel}
          variant="cancel"
          size="compact"
          testID="diet-import-cancel"
        />
      ) : null}
    </View>
  );
}
