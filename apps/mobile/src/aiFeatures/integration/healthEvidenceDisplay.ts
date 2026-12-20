import { t } from '../../i18n';
import { formatHealthMeasurement } from '../../i18n/healthMeasurementDisplay';
import {
  healthContextMetricLabel,
  type HealthEvidenceFormatting,
} from './healthContextDisplay';
import { knownEvidenceConceptLabel } from './evidenceSourceValues';

/** Local presentation only: a storage key is not a localized human label. */
export const readableHealthEvidence: HealthEvidenceFormatting = {
  label(concept) {
    return (
      knownEvidenceConceptLabel(concept) ??
      healthContextMetricLabel(concept) ??
      t('evidenceSource.observation')
    );
  },
  quantity: formatHealthMeasurement,
};
