import { compareHealthInstructionReports } from '../testSupport/appleConversationTurns/appleTurnHealthInstructions';

test('health instructions report signed baseline denominator and never drops a missed or mismatched round', () => {
  const plan = {
    id: 'apple-health-instructions-3928-v1',
    sha256: 'a'.repeat(64),
    rounds: 3,
  };
  const row = (round: number, nativeInstructions: number) => ({
    round,
    witness: {
      status: 'measured',
      stage: 'answer',
      nativeInstructions,
      answerKind: 'conversation',
    } as const,
  });
  const baseline = {
    plan,
    sourceRevision: 'b'.repeat(40),
    samples: [row(1, 1050), row(2, 950), row(3, 1000)],
  };
  const candidate = {
    plan,
    sourceRevision: 'c'.repeat(40),
    samples: [row(1, 725), row(2, 675), row(3, 700)],
  };
  expect(compareHealthInstructionReports(baseline, candidate)).toEqual({
    status: 'meets_threshold',
    baselineNativeInstructions: 1000,
    candidateNativeInstructions: 700,
    reductionPct: 30,
  });
  expect(
    compareHealthInstructionReports(baseline, {
      ...candidate,
      samples: [row(1, 725), row(2, 675), row(3, 701)],
    }),
  ).toMatchObject({ status: 'below_threshold' });
  for (const omitted of [1, 2]) {
    const truncated = {
      ...candidate,
      samples: candidate.samples.slice(0, omitted),
    };
    expect(compareHealthInstructionReports(baseline, truncated)).toEqual({
      status: 'unmeasured_pair',
    });
    expect(
      compareHealthInstructionReports(
        { ...baseline, samples: baseline.samples.slice(0, omitted) },
        truncated,
      ),
    ).toEqual({ status: 'unmeasured_pair' });
  }
  for (const bad of [
    { ...candidate, samples: [row(1, 725), row(1, 675), row(3, 700)] },
    { ...candidate, plan: { ...plan, rounds: 2 } },
    { ...candidate, plan: { ...plan, sha256: 'd'.repeat(64) } },
    {
      ...candidate,
      samples: [
        row(1, 725),
        {
          round: 2,
          witness: { status: 'unmeasured', reason: 'not_health_only' } as const,
        },
        row(3, 700),
      ],
    },
    {
      ...candidate,
      samples: [
        row(1, 725),
        {
          round: 2,
          witness: {
            ...row(2, 675).witness,
            stage: 'answer_after_lookup',
          } as const,
        },
        row(3, 700),
      ],
    },
    {
      ...candidate,
      samples: [
        row(1, 725),
        {
          round: 2,
          witness: {
            ...row(2, 675).witness,
            answerKind: 'grounded',
          } as const,
        },
        row(3, 700),
      ],
    },
  ])
    expect(compareHealthInstructionReports(baseline, bad)).toEqual({
      status: 'unmeasured_pair',
    });
});
