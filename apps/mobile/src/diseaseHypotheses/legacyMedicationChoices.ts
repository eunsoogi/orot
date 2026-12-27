import { t } from '../i18n';
import {
  factObject,
  finiteFact,
  type ComputedFact,
  type StatisticChoice,
} from './computedStatisticChoice';

/** Rebuild the rows the removed summary formatter wrote for medications, so a
 * saved summary's exact block can be recognized. Registration, confirmed use and
 * recorded dose events remain distinct; absent events never become missed doses. */
export function legacyMedicationChoices(
  source: ComputedFact,
  separator = ', ',
): StatisticChoice[] {
  if (!Array.isArray(source.medications)) return [];
  return source.medications.flatMap((medication, index) => {
    if (
      !factObject(medication) ||
      typeof medication.name !== 'string' ||
      !medication.name.trim()
    )
      return [];
    const status =
      medication.source === 'current_user_confirmation'
        ? t('computedTopic.confirmedMedication')
        : medication.source === 'prescription_record'
          ? t('computedTopic.prescription')
          : t('computedTopic.registeredMedication');
    const counts = [
      finiteFact(medication.taken)
        ? t('computedTopic.taken', { count: medication.taken })
        : '',
      finiteFact(medication.skipped)
        ? t('computedTopic.skipped', { count: medication.skipped })
        : '',
      finiteFact(medication.otherDoseRecords)
        ? t('computedTopic.otherDoses', { count: medication.otherDoseRecords })
        : '',
      finiteFact(medication.daysWithDoseRecords)
        ? t('computedTopic.doseDays', { days: medication.daysWithDoseRecords })
        : '',
    ]
      .filter(Boolean)
      .join(separator);
    const instruction =
      typeof medication.dosageInstruction === 'string'
        ? t('computedTopic.instruction', {
            instruction: medication.dosageInstruction,
          })
        : '';
    // These four known zeros describe a registration without a recorded event
    // in the selected period. Do not give it a line of implied measurements.
    const registrationOnly =
      medication.source === 'healthkit_registration' &&
      !instruction &&
      medication.taken === 0 &&
      medication.skipped === 0 &&
      medication.otherDoseRecords === 0 &&
      medication.daysWithDoseRecords === 0;
    return [
      {
        key: `m${index}`,
        ...(registrationOnly
          ? { displayGroup: { label: status, member: medication.name } }
          : {}),
        texts: {
          status: `${medication.name}: ${status}${counts ? `${separator}${counts}` : ''}${instruction}.`,
          dose_history: `${medication.name}: ${counts || t('computedTopic.noDoseRecords')}${separator}${status}${instruction}.`,
        },
      },
    ];
  });
}
