import type { SymptomEntry } from '@orot/storage';
import { AppText as Text } from '../layout/AppText';
import { formatDateTime, t } from '../i18n';

/** Shares the stored symptom facts across both read-only views without carrying deletion actions. */
export function LegacySymptomFacts({
  entry,
}: {
  readonly entry: SymptomEntry;
}) {
  return (
    <>
      {entry.bodySite && (
        <Text>{t('legacySymptom.bodySite', { value: entry.bodySite })}</Text>
      )}
      <Text>
        {t('legacySymptom.started', {
          value: formatDateTime(new Date(entry.effectiveAt)),
        })}
      </Text>
      <Text>
        {t('legacySymptom.recorded', {
          value: formatDateTime(new Date(entry.recordedAt)),
        })}
      </Text>
      <Text>
        {t('legacySymptom.status', {
          value:
            entry.status === 'active'
              ? t('legacySymptom.active')
              : t('legacySymptom.resolved'),
        })}
      </Text>
      {entry.resolvedAt && (
        <Text>
          {t('legacySymptom.resolvedAt', {
            value: formatDateTime(new Date(entry.resolvedAt)),
          })}
        </Text>
      )}
      {entry.severity !== undefined && (
        <Text>{t('legacySymptom.severity', { value: entry.severity })}</Text>
      )}
    </>
  );
}
