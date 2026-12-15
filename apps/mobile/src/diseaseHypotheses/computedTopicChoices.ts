import { t } from '../i18n';
import {
  factObject,
  finiteFact,
  statisticSourceTime,
  type ComputedFact,
  type StatisticChoice,
} from './computedStatisticChoice';
import { computedQuantityChoices } from './computedQuantityChoices';

const stageLabels: Readonly<Record<string, string>> = {
  asleepCore: t('computedTopic.coreSleep'),
  asleepDeep: t('computedTopic.deepSleep'),
  asleepREM: t('computedTopic.remSleep'),
  asleepUnspecified: t('computedTopic.unspecifiedSleep'),
  awake: t('computedTopic.awake'),
  inBed: t('computedTopic.inBed'),
};

/** Medication identity/use and recorded dose events remain distinct, even when
 * the model emphasizes dose history. Absent events never become missed doses. */
function medicationChoices(
  source: ComputedFact,
  separator: string,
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
        // Shared status/dose-count preservation rules live once in the selection prompt.
        description: `medications[${index}] status or dose history`,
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

function sleepChoices(source: ComputedFact): StatisticChoice[] {
  const sleep = source.sleep;
  if (!factObject(sleep) || !finiteFact(sleep.meanRecordedDailyMinutes))
    return [];
  const coverage = finiteFact(sleep.recordedDays)
    ? t('computedTopic.coverage', {
        days: sleep.recordedDays,
        calendar: finiteFact(source.calendarDays)
          ? t('computedTopic.calendarDays', { days: source.calendarDays })
          : '',
      })
    : '';
  const total = sleep.observedAsleepSeconds;
  const display =
    finiteFact(total) && total > 0
      ? t('computedTopic.sleepObservedTotal', {
          duration:
            total < 60
              ? t('computedTopic.sleepSeconds', { seconds: total })
              : t('computedTopic.sleepDuration', {
                  minutes: Number((total / 60).toFixed(2)),
                }),
        })
      : '';
  const mean = [
    display,
    !display || sleep.meanRecordedDailyMinutes > 0
      ? t('computedTopic.sleepMean', {
          minutes: sleep.meanRecordedDailyMinutes,
          coverage,
        })
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  const stages = factObject(sleep.stageMinutes)
    ? Object.entries(sleep.stageMinutes).flatMap(([stage, minutes]) =>
        finiteFact(minutes)
          ? [
              t('computedTopic.stageMinutes', {
                stage: stageLabels[stage] ?? stage,
                minutes,
              }),
            ]
          : [],
      )
    : [];
  return [
    {
      key: 'sleep',
      description:
        'Lead with the scoped recorded duration when supplied. Optionally include stage values; their overlap does not change the observed union.',
      texts: {
        mean,
        ...(stages.length
          ? {
              mean_and_stages: t('computedTopic.meanStages', {
                mean,
                stages: stages.join(', '),
              }),
            }
          : {}),
      },
    },
  ];
}

/** The original bounded symptom entries are quoted, never synthesized or diagnosed. */
function symptomChoices(source: ComputedFact): StatisticChoice[] {
  const symptoms = source.symptoms;
  if (
    !factObject(symptoms) ||
    !finiteFact(symptoms.entryCount) ||
    symptoms.entryCount <= 0
  )
    return [];
  return [
    {
      key: 'symptoms',
      description:
        'Include recorded symptom coverage and supplied recent entries without inference.',
      texts: { recent_entries: renderComputedSymptomSummary(source)! },
    },
  ];
}

/** Bound only card excerpts. Totals still describe the entire cited period,
 * and every unabridged source entry remains available through that citation. */
export function renderComputedSymptomSummary(
  source: ComputedFact,
  maxCharacters = Infinity,
): string | undefined {
  const symptoms = source.symptoms;
  if (!factObject(symptoms) || !finiteFact(symptoms.entryCount)) return;
  const total = t('computedTopic.symptomEntries', {
    count: symptoms.entryCount,
    coverage: finiteFact(symptoms.recordedDays)
      ? t('computedTopic.symptomDays', { days: symptoms.recordedDays })
      : '',
    entries: '',
  });
  const entries = Array.isArray(symptoms.latest)
    ? symptoms.latest.flatMap(entry =>
        factObject(entry) && typeof entry.description === 'string'
          ? [
              `${statisticSourceTime(entry.effectiveAt, source) ?? t('computedTopic.noTime')}: ${entry.description}`,
            ]
          : [],
      )
    : [];
  const full = [total, ...entries].join('\n');
  if (full.length <= maxCharacters) return full;

  const notice = t('computedTopic.additionalSymptomsInEvidence');
  if (total.length + 1 + notice.length > maxCharacters) return;
  const displayed = [total];
  let remaining = maxCharacters - total.length - 1 - notice.length;
  for (const entry of entries) {
    // Keep each example verbatim or leave it in source detail. A single
    // oversized entry does not exclude other complete, recent examples.
    if (entry.length + 1 > remaining) continue;
    displayed.push(entry);
    remaining -= entry.length + 1;
  }
  return [...displayed, notice].join('\n');
}

export function computedTopicChoices(
  source: ComputedFact,
  medicationSeparator = ', ',
): StatisticChoice[] {
  switch (source.topic) {
    case 'medications':
      return medicationChoices(source, medicationSeparator);
    case 'measurements':
    case 'activity':
      return computedQuantityChoices(source);
    case 'sleep':
      return sleepChoices(source);
    case 'symptoms':
      return symptomChoices(source);
    default:
      return [];
  }
}
