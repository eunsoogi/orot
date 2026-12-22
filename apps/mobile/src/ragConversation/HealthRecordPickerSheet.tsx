import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { HealthRecordsCategoryFilter } from '../healthkit/HealthRecordsCategoryFilter';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { appColors } from '../layout/appColors';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import {
  materialLibraryStyles,
  useMaterialLibraryTitleInset,
  VirtualMaterialLibraryRows,
} from '../layout/MaterialLibraryRows';
import { MaterialLibraryFace } from '../layout/MaterialLibrarySwipeRow';
import { PageHeading } from '../layout/PageHeading';
import { ConversationReferencePickerSheet } from './ConversationReferencePickerSheet';
import { HealthRecordChoice } from './HealthRecordChoice';
import { HealthRecordRangeControls } from './HealthRecordRangeControls';
import {
  healthRecordKey,
  type HealthRecordBrowser,
  type HealthRecordBrowserState,
} from './healthRecordBrowser';
import {
  healthRecordChoiceRows,
  type HealthRecordChoiceRow,
} from './healthRecordChoiceRows';
import { selectableHealthRecordCategories } from './healthRecordPage';
import { maximumSelectedHealthRecords } from './pinHealthRecords';

const notices = {
  limit: () =>
    t('ragConversation.health.limit', { count: maximumSelectedHealthRecords }),
  changed: () => t('ragConversation.health.changed'),
  unavailable: () => t('ragConversation.health.notReady'),
};

/** Everything here is read from this device. Attaching only stages the ticked
 * rows in the draft; nothing leaves the picker while it is open. */
export function HealthRecordPickerSheet({
  state,
  browser,
  attaching,
  attach,
  close,
}: {
  readonly state: HealthRecordBrowserState;
  readonly browser: HealthRecordBrowser;
  readonly attaching: boolean;
  readonly attach: () => void;
  readonly close: () => void;
}) {
  const { applied, category, checked, entries, more, notice, range, status } =
    state;
  const rows = useMemo(() => healthRecordChoiceRows(entries), [entries]);
  const titleInset = useMaterialLibraryTitleInset();
  const checkedValue = (row: HealthRecordChoiceRow) => {
    const count = row.entries.filter(entry =>
      checked.has(healthRecordKey(entry)),
    ).length;
    return count === row.entries.length || (count > 0 && 'mixed');
  };
  return (
    <ConversationReferencePickerSheet
      cancel={{
        id: 'page:conversation-health-close',
        testID: 'conversation-health-close',
      }}
      confirm={{
        id: 'page:conversation-health-attach',
        testID: 'conversation-health-attach',
        label: t('ragConversation.health.attach'),
        disabled: !checked.size || !applied || attaching,
        onPress: attach,
      }}
      close={close}
      dockTestID="conversation-health-dock"
      windowTestID="conversation-health-window"
    >
      <VirtualMaterialLibraryRows
        accessibilityLabel={t('ragConversation.health.title')}
        groupTestID="health-record-choices"
        rows={rows}
        extraData={checked}
        keyExtractor={row => row.key}
        ListHeaderComponent={
          <>
            <PageHeading style={titleInset}>
              {t('ragConversation.health.title')}
            </PageHeading>
            <AppText style={materialLibraryStyles.description}>
              {t('ragConversation.health.description')}
            </AppText>
            <HealthRecordRangeControls
              range={range}
              applied={applied}
              onChange={browser.chooseRange}
            />
            <HealthRecordsCategoryFilter
              categories={selectableHealthRecordCategories}
              selected={category}
              onSelect={next =>
                browser.chooseCategory(
                  selectableHealthRecordCategories.find(
                    item => item === next,
                  ) ?? 'all',
                )
              }
            />
            {checked.size ? (
              <View style={styles.selection}>
                <AppText accessibilityLiveRegion="polite" style={styles.count}>
                  {t('ragConversation.health.count', { count: checked.size })}
                </AppText>
                <AppButton
                  title={t('ragConversation.health.clearChecked')}
                  onPress={browser.clearChecked}
                  size="compact"
                  variant="text"
                />
              </View>
            ) : null}
            {notice ? (
              <AppText accessibilityRole="alert" style={styles.notice}>
                {notices[notice]()}
              </AppText>
            ) : null}
          </>
        }
        renderRow={(row, index) => (
          <MaterialLibraryFace
            divider={index + 1 < rows.length}
            testID={'health-record-choice-face-' + index}
          >
            <HealthRecordChoice
              row={row}
              checked={checkedValue(row)}
              disabled={attaching}
              onToggle={() => browser.toggle(row.entries)}
            />
          </MaterialLibraryFace>
        )}
        ListEmptyComponent={
          applied && status === 'ready' && !more ? (
            <AppText style={styles.notice}>
              {t('ragConversation.health.empty')}
            </AppText>
          ) : undefined
        }
        ListFooterComponent={
          status === 'loading' ? (
            <AppText accessibilityLiveRegion="polite" style={styles.notice}>
              {t('ragConversation.loading')}
            </AppText>
          ) : status === 'failed' || more ? (
            <View>
              {status === 'failed' ? (
                <AppText accessibilityRole="alert" style={styles.notice}>
                  {t('ragConversation.health.unavailable')}
                </AppText>
              ) : null}
              <AppButton
                title={t(
                  status === 'failed'
                    ? 'ragConversation.recording.retry'
                    : 'ragConversation.recording.more',
                )}
                onPress={browser.load}
                variant="text"
              />
            </View>
          ) : undefined
        }
      />
    </ConversationReferencePickerSheet>
  );
}

const styles = StyleSheet.create({
  selection: { alignItems: 'center', flexDirection: 'row', gap: appSpacing.sm },
  count: { color: appColors.text, flex: 1 },
  notice: { color: appColors.secondary, padding: appSpacing.lg },
});
