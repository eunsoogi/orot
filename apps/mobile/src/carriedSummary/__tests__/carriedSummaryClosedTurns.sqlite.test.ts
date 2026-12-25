import '../../../test-support/mocks/conversationExecution';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { readCarriedTurn } from '../../storage/carriedSummaryTurns';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import {
  later,
  routeNames,
  routes,
  settle,
  summaryAnswer,
  withCarriedSummary,
  type CarriedSummaryHarness,
} from '../testSupport/carriedSummaryHarness';

const summaryText = 'Zaubernuss 요약입니다.';

/** Edit the cited record in place so the turn that cites it closes to models,
 * while a later turn built on it keeps no mark of its own (#4624). */
const closeCitedRecord = (f: CarriedSummaryHarness) =>
  f.records.put('health_observation', {
    ...reportObservation,
    value: { kind: 'quantity', amount: 91, unit: 'count/min' },
  });

async function saveChain(f: CarriedSummaryHarness) {
  const source = await f.source();
  await f.turn('far', later(1), {
    answer: 'Geheimnis-Far 대답입니다.',
    sources: [source],
    citations: [source.reference],
  });
  await f.turn('near', later(2), {
    answer: 'Geheimnis-Near 대답입니다.',
    historicalDialogueParents: [{ id: 'far', createdAt: later(1) }],
  });
}

describe.each(routeNames)('%s', route => {
  test('a turn built on a closed answer is left out of the summary request', () =>
    withCarriedSummary(routes[route], async f => {
      await saveChain(f);
      await closeCitedRecord(f);
      await f.daily();
      await settle();
      expect(await readCarriedTurn(f.database, 'near')).toBeUndefined();
      expect(f.requests).toHaveLength(1);
      const sent = JSON.stringify(f.requests);
      expect(sent).not.toContain('Geheimnis-Far');
      expect(sent).not.toContain('Geheimnis-Near');
    }));

  test('a waiting report built on a closed answer starts no summary request', () =>
    withCarriedSummary(routes[route], async f => {
      f.leaveApp();
      const source = await f.source();
      await f.turn('far', later(1), {
        answer: 'Geheimnis-Far 대답입니다.',
        sources: [source],
        citations: [source.reference],
      });
      const unrelated = await f.source('unrelated-record');
      await f.turn('pattern-on-closed', later(2), {
        answer: 'Geheimnis-Pattern 보고서입니다.',
        healthPattern: savedHealthPattern,
        sources: [unrelated],
        citations: [unrelated.reference],
        historicalDialogueParents: [{ id: 'far', createdAt: later(1) }],
      });
      await closeCitedRecord(f);
      f.enterApp();
      await settle();
      expect(
        await readCarriedTurn(f.database, 'pattern-on-closed'),
      ).toBeUndefined();
      expect(f.requests).toHaveLength(0);
    }));

  test('a stored summary is erased when a turn it read becomes closed through its parent', () =>
    withCarriedSummary(routes[route], async f => {
      await saveChain(f);
      f.respond(() => summaryAnswer(summaryText));
      await f.daily();
      await settle();
      expect(await f.summary()).toEqual([summaryText]);
      // Keep only the child turn as a source, as when the parent fell outside
      // the budget of the request that wrote this summary.
      await f.database.execute(
        "DELETE FROM carried_summary_sources WHERE id = 'far'",
      );
      await closeCitedRecord(f);
      expect(await f.summary()).toBeUndefined();
      expect(f.inFile('Zaubernuss')).toBe(false);
    }));

  test('nothing is stored when a parent of a read turn closes while the request runs', () =>
    withCarriedSummary(routes[route], async f => {
      await saveChain(f);
      f.respond(async () => {
        await closeCitedRecord(f);
        return summaryAnswer(summaryText);
      });
      await f.daily();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(await f.summary()).toBeUndefined();
      expect(f.inFile('Zaubernuss')).toBe(false);
    }));
});
