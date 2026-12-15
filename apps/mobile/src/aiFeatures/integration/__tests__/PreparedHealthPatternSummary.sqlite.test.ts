import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { NativeModules } from 'react-native';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/localEvidenceTestSupport';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { bindCanonicalEvidenceOwner } from '../../../storage/canonicalEvidenceOwner';
import { createPreparedHealthPatternSummaries } from '../preparedHealthPatternSummary';

test('canonical route can produce a fresh non-catalog plan and retirement invalidates its proof', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  const nativeBefore = NativeModules.ConversationExecutionModule;
  const fake = jest.fn(async () => '068d314f-b8f7-4568-8f7c-5cc45bbd0852');
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: fake,
  };
  let current = false;
  bindCanonicalEvidenceOwner(() => (current ? database : undefined));
  try {
    const service = createPreparedHealthPatternSummaries();
    const input = {
      window: {
        fromInclusive: '2026-10-01T00:00:00Z',
        toExclusive: '2026-10-09T00:00:00Z',
        timeZone: 'UTC',
      },
      isCurrent: () => true,
      signal: new AbortController().signal,
    };
    expect(await service.readCommittedHealthPatternSummary(input)).toEqual({
      status: 'unavailable',
    });
    await prepareBorrowedDatabase(database);
    const records = createRecordRepository(database);
    const concepts = [
      ['body_mass', 'kg'],
      ['blood pressure systolic', 'mmHg'],
      ['blood pressure diastolic', 'mmHg'],
    ] as const;
    const make = (index: number, day: number) => {
      const [concept, unit] = concepts[index]!;
      const at = `2026-10-${String(day).padStart(2, '0')}T11:00:00Z`;
      const row = healthObservation(`point-${index}-${day}`, concept, at);
      return {
        ...row,
        ingestedAt: at,
        provenance: {
          ...row.provenance,
          source: {
            ...row.provenance.source!,
            sourceIdentifier: index === 0 ? 'test.scale' : 'test.cuff',
            productType: 'Synthetic device',
          },
        },
        value: {
          kind: 'quantity' as const,
          unit,
          amount: 60 + index * 10 + day,
        },
      };
    };
    for (let day = 1; day <= 8; day++)
      for (let index = 0; index < 3; index++)
        await records.put('health_observation', make(index, day));

    current = true;
    const summary = await service.readCommittedHealthPatternSummary(input);
    expect(summary.status).toBe('ready');
    const novel = healthPatternPlanFor(
      'systolic-pressure',
      'body-mass',
      'same_civil_day',
      'lower_vs_upper_observed',
    )!;
    const defaultPlans = eligibleHealthPatternPlans(summary);
    expect(defaultPlans.map(plan => plan.id).sort()).toEqual([
      'following_civil_day:body-mass:diastolic-pressure:lower_vs_upper_observed',
      'following_civil_day:body-mass:systolic-pressure:lower_vs_upper_observed',
      'same_civil_day:body-mass:body-mass:weekday_vs_weekend_observed',
      'same_civil_day:body-mass:diastolic-pressure:lower_vs_upper_observed',
      'same_civil_day:body-mass:systolic-pressure:lower_vs_upper_observed',
      'same_civil_day:diastolic-pressure:diastolic-pressure:weekday_vs_weekend_observed',
      'same_civil_day:systolic-pressure:systolic-pressure:weekday_vs_weekend_observed',
    ]);
    expect(defaultPlans).not.toContain(novel);
    expect(eligibleHealthPatternPlans(summary, [novel])).toContain(novel);
    expect(await service.confirmPreparedHealthPatternSummary(summary)).toBe(
      true,
    );
    current = false;
    expect(await service.confirmPreparedHealthPatternSummary(summary)).toBe(
      false,
    );
  } finally {
    bindCanonicalEvidenceOwner(() => undefined);
    NativeModules.ConversationExecutionModule = nativeBefore;
    close();
  }
});
