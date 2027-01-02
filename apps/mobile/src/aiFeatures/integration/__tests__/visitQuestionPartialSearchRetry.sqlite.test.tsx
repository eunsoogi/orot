import '../testSupport/mockVisitSaveOwners';
import { screen } from '@testing-library/react-native';
import { isAgentMemoryProvenance } from '@orot/agent-memory';
import { AccessibilityInfo } from 'react-native';
import { decodeAgentMemoryRecord } from '../../../storage/agentMemoryStorageRecords';
import { watchAppSwitches } from '../../../routes/overview/testSupport/overviewAppSwitches';
import {
  countLine,
  problemLines,
  typeInto,
  unsupportedLine,
} from '../testSupport/visitQuestionSaveAssertions';
import {
  expectButton,
  expectMarks,
  expectSameThroughPhases,
  expectSaved,
  numbered,
  pendingLine,
  savedLine,
  select,
  unnumbered,
} from '../testSupport/visitQuestionSaveFeedback';
import {
  questionTexts,
  type Fixture,
} from '../testSupport/visitQuestionSaveRecords';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';
import { visitSaveSurfaces } from '../testSupport/visitQuestionSaveSurface';

const three = { earlier: 0, cites: [[1], [2], [3]] } as const;
const cards = visitSaveSurfaces.filter(name => name !== 'question screen');
const refusedLine = countLine(1);

let announce: jest.SpyInstance;
beforeEach(() => {
  announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {})
    .mockClear();
});
afterEach(() => jest.restoreAllMocks());

const rows = (f: Fixture) => f.records.list('visit_question');
const memories = async (f: Fixture) =>
  (await f.database.execute('SELECT id FROM agent_memory_records')).rows.length;

async function refuseAndRejectMemory(f: Fixture) {
  await typeInto(
    'text',
    1,
    '심박수 99회/분 기록은 다음 진료에서 어떻게 설명할까요?',
  );
  await f.database.execute(
    "CREATE TRIGGER no_memory BEFORE INSERT ON agent_memory_records BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
  );
}

describe.each(cards)('%s', surface => {
  test('retains and announces both partial-save notices without a second save', async () => {
    const expectShownThroughout = watchAppSwitches();
    await saveGeneratedVisitQuestions({
      ...{ ...three, surface },
      beforeSave: refuseAndRejectMemory,
      async afterSave({ f, emit, redraw }) {
        const before = await rows(f);
        expect(before).toHaveLength(2);
        expect(before.map(row => row.questionText).sort()).toEqual(
          [questionTexts[0], questionTexts[2]].sort(),
        );
        expect(await memories(f)).toBe(0);
        expectMarks(true, false, true);
        expect(problemLines(1)).toEqual([unsupportedLine]);
        expect(screen.getByText(refusedLine)).toBeVisible();
        expect(screen.getByText(pendingLine)).toBeVisible();
        expect(screen.queryByText(savedLine)).toBeNull();
        expectButton(numbered(1), true);
        expect(announce.mock.calls.map(([line]) => line).sort()).toEqual(
          [refusedLine, pendingLine].sort(),
        );

        if (surface === 'At a Glance')
          await expectShownThroughout([refusedLine, pendingLine], emit);
        else await expectSameThroughPhases(emit);
        await redraw();
        expect(screen.getByText(refusedLine)).toBeVisible();
        expect(screen.getByText(pendingLine)).toBeVisible();
        expect(announce).toHaveBeenCalledTimes(2);
        expect(await rows(f)).toEqual(before);
        expect(await memories(f)).toBe(0);
      },
    });
  });

  test('clearing the refused question does not disable retry of the stored review memory', async () => {
    await saveGeneratedVisitQuestions({
      ...{ ...three, surface },
      beforeSave: refuseAndRejectMemory,
      async afterSave({ f, press, redraw, save }) {
        const before = await rows(f);
        expect(before).toHaveLength(2);
        expect(await memories(f)).toBe(0);
        const expectRetry = () => {
          expect(screen.getByTestId('inline-visit-select-1')).not.toBeChecked();
          expectMarks(true, false, true);
          expect(screen.queryByText(refusedLine)).toBeNull();
          expectButton(unnumbered, true);
          expect(screen.getByText(pendingLine)).toBeVisible();
        };
        await select(1);
        expectRetry();
        await redraw();
        expectRetry();
        expect(await rows(f)).toEqual(before);
        expect(save).toHaveBeenCalledTimes(1);

        await f.database.execute('DROP TRIGGER no_memory');
        await press();
        expect(save).toHaveBeenCalledTimes(2);
        const { rows: raw } = await f.database.execute(
          'SELECT record_json FROM agent_memory_records',
        );
        expect(raw).toHaveLength(1);
        const memory = decodeAgentMemoryRecord(raw[0]!.record_json);
        const provenance = memory.meta.provenance;
        if (!isAgentMemoryProvenance(provenance))
          throw new Error('Expected stored review memory provenance.');
        expect(provenance.sourceReferences).toEqual(
          expect.arrayContaining(
            before.map(({ id }) => ({ kind: 'visit_question', id })),
          ),
        );
        expect(provenance.sourceReferences).toHaveLength(2);
        expect(memory.text).toContain(questionTexts[0]!);
        expect(memory.text).toContain(questionTexts[2]!);
        expect(memory.text).not.toContain(questionTexts[1]!);
        expect(await rows(f)).toEqual(before);
        expect(screen.queryByText(pendingLine)).toBeNull();
        expectSaved();
        expect(announce.mock.calls.map(([line]) => line).sort()).toEqual(
          [refusedLine, pendingLine, savedLine].sort(),
        );
      },
    });
  });
});
