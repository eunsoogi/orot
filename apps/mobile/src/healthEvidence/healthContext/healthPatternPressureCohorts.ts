import { shiftDate } from './calendarDate';
import { measuredAvailability } from './healthPatternSummaryCohort';

type PairedPressureDay = Readonly<{ date: string; systolic: number }>;

/** Group only completed civil dates with an actual body-mass point and
 * paired pressure at the next date. These are observed associations, not
 * treatment advice or a causal claim. The selected comparator reuses the
 * same explicit timezone and checks original records. */
export function pressureAvailability(
  pressure: readonly PairedPressureDay[],
  weights: ReadonlyMap<string, number>,
) {
  const sameDayMass = pressure.flatMap(day => {
    const mass = weights.get(day.date);
    return mass === undefined ? [] : [mass];
  });
  const nextDayMass = pressure.flatMap(day => {
    const mass = weights.get(shiftDate(day.date, -1));
    return mass === undefined
      ? []
      : [{ exposure: mass, selectedReferenceCount: 2 }];
  });
  return [
    ...(['systolic-pressure', 'diastolic-pressure'] as const).flatMap(
      outcome => [
        ...measuredAvailability('body-mass', outcome, sameDayMass),
        ...measuredAvailability(
          'body-mass',
          outcome,
          nextDayMass,
          'following_civil_day',
        ),
      ],
    ),
    ...measuredAvailability(
      'systolic-pressure',
      'body-mass',
      pressure.filter(day => weights.has(day.date)).map(day => day.systolic),
    ),
  ];
}
