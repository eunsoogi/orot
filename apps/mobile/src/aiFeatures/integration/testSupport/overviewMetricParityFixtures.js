/** Synthetic projections and receipt hashes captured before the builder refactor. */
export const asOf = new Date('2026-02-15T00:00:00.000Z');
const day = n => '2026-02-' + String(n).padStart(2, '0');
const days = Array.from({ length: 14 }, (_, i) => ({
  date: day(i + 1),
  fromInclusive: day(i + 1) + 'T00:00:00.000Z',
  toExclusive: day(i + 2) + 'T00:00:00.000Z',
  partial: false,
}));
function row(n) {
  return {
    kind: 'health_observation',
    record: {
      id: 'synthetic-' + n,
      effectiveAt: day(n) + 'T12:00:00.123456Z',
      value: n,
    },
  };
}
const observations = [row(1), row(2)];
export const data = {
  SleepEpisode: {
    selectionWitness: 'local-sleep',
    dependencies: observations,
    fact: { metric: 'sleep_episode', minutes: 419 },
  },
  WorkoutDuration: {
    selectionWitness: 'local-workout',
    dependencies: observations,
    fact: { metric: 'workout_duration', minutes: 61 },
  },
  BodyMass: {
    selectionWitness: 'local-body-mass',
    sourceObservation: row(1).record,
    fact: { metric: 'body_mass', value: 63.25 },
  },
  HeartRate: {
    selectionWitness: 'local-heart',
    observations,
    interval: {
      fromInclusive: days[0].fromInclusive,
      toExclusive: days[0].toExclusive,
    },
    fact: { metric: 'walking_heart_rate_average', mean: 99 },
  },
  StepChange: {
    source: {
      selectionWitness: 'local-steps',
      metric: {
        timeZone: 'UTC',
        comparison: {
          previousDates: days.slice(0, 7).map(x => x.date),
          recentDates: days.slice(7).map(x => x.date),
        },
      },
      period: {
        days,
        window: {
          fromInclusive: days[0].fromInclusive,
          toExclusive: asOf.toISOString(),
        },
      },
      matchedSeries: {
        source: 'synthetic-tracker',
        days: days.map((x, i) => ({ date: x.date, samples: i < 2 ? 1 : 0 })),
      },
      observations,
    },
    fact: { metric: 'steps', mean: 1 },
  },
};
export const cap = {
  SleepEpisode: 512,
  WorkoutDuration: 128,
  BodyMass: 1,
  HeartRate: 4096,
  StepChange: 4096,
};

export const expectedRevision = {
  SleepEpisode:
    'sha256:0dc017cefd26810b781b74ae5f551c80df3620106b4af9c0045e01f482947b0c',
  WorkoutDuration:
    'sha256:2eeac39525b552c13d82fd2f9b1f38efac566bac876fb1a256bcc318e71aa1c5',
  BodyMass:
    'sha256:93646bace9472764089f8442810ce1c0472bdff268d5f8603dac37553ed4a34e',
  HeartRate:
    'sha256:b30035d328bf141e95148f41e8c416c4b7bb1ee33b3690d7e595b1f6cf3d72ce',
  StepChange:
    'sha256:4d09d2575e4aafe0714f4cefc67e7e8b4dcba99e2573440e7753c2246c9d7219',
};
