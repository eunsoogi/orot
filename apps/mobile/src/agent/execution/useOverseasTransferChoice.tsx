import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { overseasTransferNotice } from '../../privacy/privacyNotices';
import { PrivacyNoticeModal } from '../../privacy/PrivacyNoticeModal';
import { disclosureStyles as styles } from './InferenceDisclosureStyles';
import {
  overseasTransferSelected,
  selectOverseasTransfer,
} from './overseasTransferSelection';
import { useSettingsConsentReadServices } from './SettingsConsentReadServices';
import { NoticeChoiceRow } from './UnifiedConsentManagementRows';

export interface OverseasTransferChoice {
  /** Absent once the person selected it. */
  readonly row: ReactNode;
  readonly approvable: boolean;
  /** Why approval waits, while the row is shown and not ticked. */
  readonly note?: string;
  readonly approve: (decide: () => void) => Promise<void>;
}

/**
 * The overseas transfer row of a consent sheet, shown only while the stored choice is
 * not selected. The tick is stored with the approval of the sheet, so closing the
 * sheet changes nothing. Approval waits for the tick: without it nothing could be sent.
 */
export function useOverseasTransferChoice(): OverseasTransferChoice {
  const read =
    useSettingsConsentReadServices().overseasTransferSelected ??
    overseasTransferSelected;
  const [stored, setStored] = useState<boolean>();
  const [checked, setChecked] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [reading, setReading] = useState(false);
  const live = useRef(true);
  const saving = useRef(false);
  useEffect(() => {
    live.current = true;
    const show = (selected: boolean) => {
      if (live.current) setStored(selected);
    };
    // An unreadable choice counts as not selected, as it does for every send.
    read().then(show, () => show(false));
    return () => {
      live.current = false;
    };
  }, [read]);

  const approve = async (decide: () => void) => {
    if (stored) return decide();
    if (!checked || saving.current) return;
    saving.current = true;
    try {
      await selectOverseasTransfer();
      if (!live.current) return;
      // A second sheet may follow in this one; it does not ask again.
      setStored(true);
      decide();
    } catch {
      if (live.current) {
        setChecked(false);
        setUnsaved(true);
      }
    } finally {
      saving.current = false;
    }
  };

  const row =
    stored === false ? (
      <View testID="inference-disclosure-overseas-transfer">
        <NoticeChoiceRow
          checked={checked}
          checkboxTestID="inference-disclosure-overseas-transfer-checkbox"
          detailLabel={t('unifiedConsent.overseasTransferViewFullLabel')}
          detailTestID="inference-disclosure-overseas-transfer-detail"
          detailTitle={t('unifiedConsent.overseasTransferViewFull')}
          onOpenDetail={() => setReading(true)}
          onToggle={() => {
            setUnsaved(false);
            setChecked(value => !value);
          }}
          subtitle={t('unifiedConsent.overseasTransferSubtitle')}
          title={t('unifiedConsent.overseasTransferSheetTitle')}
        />
        {unsaved ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {t('unifiedConsent.choiceUnsaved')}
          </Text>
        ) : null}
        <PrivacyNoticeModal
          document={reading ? overseasTransferNotice : null}
          onClose={() => setReading(false)}
        />
      </View>
    ) : null;
  return {
    row,
    approvable: stored === true || checked,
    note:
      stored === false && !checked
        ? t('unifiedConsent.overseasTransferNeeded')
        : undefined,
    approve,
  };
}
