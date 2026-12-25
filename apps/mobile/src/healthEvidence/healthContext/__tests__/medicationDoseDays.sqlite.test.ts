import type { EvidenceItem } from '@orot/agent-runtime';
import { compactVisitEvidence } from '../../../agent/visitQuestions/compactVisitEvidenceProjection';
import { compactAppleEvidenceMessage } from '../../../providers/apple/compactEvidenceMessage';
import { ownedConsultedCalendarMessage } from '../../../ragConversation/consultedPossibilityCalendar';
import { readCoverageMaterial } from '../testSupport/coverageMaterial';
import {
  doseDaysMeaning,
  seedSkippedDoses,
  skippedDoseCounts,
} from '../testSupport/skippedDoses';

const read = async (feature: 'rag' | 'visit' | 'disease') => {
  const { batch, topics } = await readCoverageMaterial('short', {
    feature,
    seed: seedSkippedDoses,
  });
  return { items: batch.items as EvidenceItem[], ...topics.medications };
};

test.each(['rag', 'visit', 'disease'] as const)(
  'the number of days says that it includes skipped doses (%s)',
  async feature => {
    const { medications, statisticSemantics } = await read(feature);
    expect(medications).toEqual([expect.objectContaining(skippedDoseCounts)]);
    expect(statisticSemantics?.daysWithDoseRecords).toContain(doseDaysMeaning);
  },
);

test('every shorter form keeps the number and its meaning', async () => {
  const { items } = await read('rag');
  const body = {
    question: '합성 질문',
    evidence: items.map(({ evidenceId, sourceKind, content }) => ({
      evidenceId,
      sourceKind,
      content,
    })),
  };
  const visit = (await read('visit')).items.map((item, index) => [
    `e${index}`,
    item.sourceKind,
    null,
    'unknown',
    item.content,
  ]);
  const forms = {
    visitReading: compactVisitEvidence(visit, false, () => true),
    visitFinal: compactVisitEvidence(visit, true, () => true),
    apple: compactAppleEvidenceMessage(JSON.stringify(body), () => true),
    consulted: ownedConsultedCalendarMessage(body, items, () => true),
  };
  for (const [name, form] of Object.entries(forms)) {
    // A form can escape the material once more.
    const sent = form.replaceAll('\\', '');
    expect([name, sent.includes(doseDaysMeaning)]).toEqual([name, true]);
    expect([name, sent.includes('"daysWithDoseRecords":4')]).toEqual([
      name,
      true,
    ]);
  }
});
