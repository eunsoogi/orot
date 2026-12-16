import '../testSupport/mockReportReader';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { VisitQuestionCreateSchema } from '@orot/domain';
import {
  createRecordRepository,
  insertMeal,
  runMigrations,
  updateMeal,
} from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../packages/storage/__tests__/mealStorageSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  appointment,
  evidenceSpan,
  sourceRecord,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import type { GeneratedReportCitationSelection } from '../types';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);

test.each(['span', 'meal'] as const)(
  'opens the edited exact saved Visit %s only on tap; refuses replaced question and owner',
  async kind => {
    const connection = openSqliteTestDatabase(':memory:');
    const { database } = connection;
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await runMigrations(database);
      const records = createRecordRepository(database);
      let owned = true;
      jest
        .mocked(currentCanonicalEvidenceOwner)
        .mockImplementation(() => (owned ? database : undefined));
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(candidate => owned && candidate === records);
      await records.put('appointment', appointment);
      await records.put('source_record', sourceRecord as never);
      await records.put('evidence_span', evidenceSpan as never);
      const pictures = [photo('visit-source-meal', 0, hash('c'))];
      const meal = {
        ...mealWith('visit-source-meal', pictures),
        menuItems: [food({ name: '원래 합성 식사' })],
      };
      const storedMeal = {
        kind: 'meal_record',
        id: meal.id,
        occurredAt: meal.occurredAt,
        revision: 'original-meal-revision',
        label: '합성 식사',
      };
      if (kind === 'meal') await insertMeal(database, meal, pictures);
      const question = VisitQuestionCreateSchema.parse({
        id: 'synthetic-saved-visit',
        effectiveAt: appointment.effectiveAt,
        recordedAt: '2026-10-10T00:00:00Z',
        ingestedAt: '2026-10-10T00:00:00Z',
        provenance: { origin: 'derived', sourceRecordIds: [sourceRecord.id] },
        reviewState: { status: 'unreviewed' },
        questionText: '합성 검사에 대해 물어볼까요?',
        rationale: '이 기록을 진료에 가져갈 수 있어요.',
        priority: 'routine',
        evidenceSpanIds: kind === 'span' ? [evidenceSpan.id] : [],
        ...(kind === 'meal' && { conversationSources: [storedMeal] }),
        appointmentId: appointment.id,
        position: 1,
      });
      await records.put('visit_question', question);
      const sourceReader = createLocalHealthEvidenceRepository(database);
      const query = jest.spyOn(sourceReader, 'querySource');
      const data = {
        ...localData([]).data,
        repository: sourceReader,
        isCurrentDatabase: () => owned,
      };
      const openData = jest.fn(async () => data);
      const reader = createGeneratedReportReader(
        database,
        { data: openData, records: async () => records },
        candidate => owned && candidate === database,
      );
      jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
      const row = (await reader.list()).find(
        item => item.kind === 'visit_questions',
      )!;
      const taps = jest.fn(
        (_selection: GeneratedReportCitationSelection) => true,
      );
      const detail = await render(
        <GeneratedReportDetailDestination
          active
          row={row}
          openReportSource={taps}
        />,
      );
      await screen.findByText(question.questionText);
      const pill = screen.getByTestId('next-visit-source-0-0');
      expect(openData).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
      const updatedText =
        kind === 'span' ? '수정한 합성 검사 메모' : '수정한 합성 식사';
      if (kind === 'span')
        await records.put('evidence_span', {
          ...evidenceSpan,
          text: updatedText,
        } as never);
      else
        await updateMeal(database, {
          ...meal,
          occurredAt: '2035-03-10T11:00:00.000Z',
          menuItems: [food({ name: updatedText })],
        });
      await fireEvent.press(pill);
      const selection = taps.mock.calls[0]?.[0];
      expect(selection?.target).toMatchObject({
        turnId: appointment.id,
        visitQuestion: {
          id: question.id,
          ...(kind === 'span'
            ? { spanId: evidenceSpan.id }
            : {
                savedConversation: {
                  kind: storedMeal.kind,
                  id: storedMeal.id,
                  revision: storedMeal.revision,
                },
              }),
        },
      });
      expect(openData).not.toHaveBeenCalled();
      if (!selection) throw new Error('No exact source selected');
      await detail.unmount();
      // A later question does not change the original selected source's identity.
      await records.put('visit_question', {
        ...question,
        id: 'later-sibling',
        position: 2,
        recordedAt: '2026-10-11T00:00:00Z',
        ingestedAt: '2026-10-11T00:00:00Z',
      });
      const source = await render(
        <GeneratedReportSourceDestination
          active
          selection={selection}
          routeKey="visit-source"
          onBack={jest.fn()}
        />,
      );
      await screen.findByTestId('ai-feature-source-detail');
      if (kind === 'span')
        await fireEvent.press(
          await screen.findByTestId('ai-feature-source-section-1'),
        );
      expect(await screen.findByText(updatedText)).toBeVisible();
      await source.unmount();
      const priorReads = query.mock.calls.length;
      await records.put('visit_question', {
        ...question,
        rationale: '새 자료는 열지 않아요.',
      });
      const stale = await render(
        <GeneratedReportSourceDestination
          active
          selection={selection}
          routeKey="stale-visit-source"
          onBack={jest.fn()}
        />,
      );
      expect(
        await screen.findByTestId('generated-report-source-unavailable'),
      ).toBeVisible();
      expect(query).toHaveBeenCalledTimes(priorReads);
      await stale.unmount();
      owned = false;
      const retired = await render(
        <GeneratedReportSourceDestination
          active
          selection={selection}
          routeKey="retired-visit-source"
          onBack={jest.fn()}
        />,
      );
      expect(
        await screen.findByTestId('generated-report-source-unavailable'),
      ).toBeVisible();
      expect(query).toHaveBeenCalledTimes(priorReads);
      await retired.unmount();
    } finally {
      jest.mocked(currentCanonicalEvidenceOwner).mockReset();
      jest.mocked(isCurrentLocalRecordRepository).mockReset();
      AppState.currentState = phase;
      connection.close();
    }
  },
);
