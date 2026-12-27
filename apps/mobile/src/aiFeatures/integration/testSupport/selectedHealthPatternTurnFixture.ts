import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  listRecentMaterial,
  listGeneratedReports,
} from '../../../generatedReports/catalog';
import { createGeneratedReportReader } from '../../../generatedReports/readers';
import {
  prepareReportDatabase,
  reportObservation,
} from './dailyReportFailureStageFixtures';
import type { ConversationHistoryPresentation } from '../../../storage/conversationArchivePresentationRow';

export async function seedSelectedPatternObservations(
  database: SqlDatabase,
  observations: number,
) {
  await prepareReportDatabase(database);
  const repository = createRecordRepository(database);
  for (let idx = 1; idx <= observations; idx++) {
    const at = '2035-01-' + String(idx).padStart(2, '0') + 'T12:00:00Z';
    for (const [kind, concept, unit, amount] of [
      ['weight', 'body_mass', 'kg', 65 + idx],
      ['systolic', 'blood pressure systolic', 'mmHg', 100 + idx * 8],
      ['diastolic', 'blood pressure diastolic', 'mmHg', 60 + idx],
    ] as const)
      await repository.put('health_observation', {
        ...reportObservation,
        id: kind + '-' + idx,
        concept,
        value: { kind: 'quantity', unit, amount },
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
      });
  }
  return repository;
}

export async function expectPatternInReportCatalogs(
  database: SqlDatabase,
  messageId: string,
  view: Extract<
    ConversationHistoryPresentation,
    { status: 'complete' | 'partial' }
  >,
) {
  const reader = createGeneratedReportReader(database);
  for (const list of [listRecentMaterial, listGeneratedReports]) {
    const rows = await list(database);
    const [row] = rows.filter(item => item.id === messageId);
    expect(row).toMatchObject({
      kind: 'health_pattern',
      origin: 'conversation',
    });
    if (!row || row.origin === 'memory') throw Error('No saved comparison');
    const detail = await reader.read(row, new AbortController().signal);
    expect(detail?.healthPattern).toEqual(view.healthPattern);
    expect(detail?.conversationSources?.citations).toEqual(view.savedCitations);
  }
}
