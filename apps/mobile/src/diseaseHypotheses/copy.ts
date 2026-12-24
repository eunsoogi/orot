import { t } from '../i18n';

/** Resolves display labels from the catalog and keeps evidence IDs as interpolated data. */
export function getDiseaseHypothesisCopy() {
  return {
    summaryScope: t('diseaseHypotheses.summaryScope'),
    uncertainty: t('diseaseHypotheses.uncertainty'),
    missingData: t('diseaseHypotheses.missingData'),
    supporting: t('diseaseHypotheses.supporting'),
    contrary: t('diseaseHypotheses.contrary'),
    noContrary: t('diseaseHypotheses.noContrary'),
    noAdditionalInfo: t('diseaseHypotheses.noAdditionalInfo'),
    source: (sourceId: string) => t('diseaseHypotheses.source', { sourceId }),
  };
}
