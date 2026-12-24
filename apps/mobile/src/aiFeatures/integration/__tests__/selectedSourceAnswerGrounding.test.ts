import { localFileCitationFor } from '../../../ragConversation/ephemeralLocalFileCitations';
import {
  selectedFileTurn,
  syntheticFiles,
} from '../testSupport/selectedFileTurnFixture';
import {
  fileReply,
  fileTurnModels,
} from '../testSupport/selectedFileTurnModels';
import { withRecordings } from '../testSupport/selectedRecordingSqliteFixture';

afterEach(() => jest.restoreAllMocks());

const live = () => new AbortController().signal;
const cases = (['pdf', 'txt'] as const).flatMap(file =>
  fileTurnModels.map(model => [file, model] as const),
);

test.each(cases)(
  'an admitted %s source, not a model label, decides grounded ownership for %s',
  (file, model) =>
    withRecordings(async data => {
      const turn = selectedFileTurn(model, data, {
        reply: () => fileReply(['e1'], 'conversation'),
      });
      try {
        turn.allow();
        await expect(turn.ask(file)).resolves.toMatchObject({
          status: 'answer',
        });
        expect(turn.requests).toHaveLength(1);
        // The selected source uses the common scoped task, rather than a
        // separate prompt that sends the same user guidance twice.
        const request = turn.requests[0]!;
        expect(request).toContain(
          'For facts from the source attached to this turn',
        );
        expect(request).not.toContain('answerRequirements');
        expect(request).not.toContain('temporalRequirements');
        expect(request).not.toContain(
          'For grounded or prior_output answers, cite exact current evidence IDs',
        );
        const source = localFileCitationFor(turn.lastRow()!);
        expect(await source?.open(live(), () => true)).toEqual(
          syntheticFiles[file].sections,
        );
      } finally {
        turn.store.dispose();
      }
    }),
);

test.each(cases)(
  'an omitted redundant citation still opens the selected %s on %s',
  (file, model) =>
    withRecordings(async data => {
      const turn = selectedFileTurn(model, data, {
        reply: () => fileReply([], 'conversation'),
      });
      try {
        turn.allow();
        await expect(turn.ask(file)).resolves.toMatchObject({
          status: 'answer',
        });
        expect(turn.requests).toHaveLength(1);
        const source = localFileCitationFor(turn.lastRow()!);
        expect(await source?.open(live(), () => true)).toEqual(
          syntheticFiles[file].sections,
        );
      } finally {
        turn.store.dispose();
      }
    }),
);

test.each([
  { citations: ['foreign-evidence'] },
  { citations: ['e1', 'foreign-evidence'] },
  { citations: ['e1', 'e1'] },
])(
  'a model-supplied invalid current citation (%j) is not replaced by the selected source',
  ({ citations }) =>
    withRecordings(async data => {
      const turn = selectedFileTurn('on-device', data, {
        reply: () => fileReply(citations, 'conversation'),
      });
      try {
        turn.allow();
        await expect(turn.ask('txt')).resolves.toEqual({
          status: 'failure',
          kind: 'validation_failed',
        });
        const row = turn.lastRow();
        expect(row && localFileCitationFor(row)).toBeUndefined();
        expect(turn.store.getSnapshot().sessions[0]?.draft).toBe(
          'How many items are in the note?',
        );
      } finally {
        turn.store.dispose();
      }
    }),
);

test('two OCR pages stay bound to the selected document when the model labels their facts conversation', () =>
  withRecordings(async data => {
    const sections = [
      { text: 'Synthetic scanned code 120', pageNumber: 1 },
      { text: 'Synthetic confirmation code 348', pageNumber: 2 },
    ];
    const reply = JSON.stringify({
      type: 'result',
      value: {
        answerKind: 'conversation',
        answer: 'The first code is 120 and the second is 348.',
      },
    });
    const turn = selectedFileTurn('on-device', data, { reply: () => reply });
    try {
      turn.allow();
      await expect(
        turn.ask(
          'pdf',
          'Read both scanned codes from the two pages.',
          sections,
        ),
      ).resolves.toMatchObject({ status: 'answer' });
      expect(turn.requests).toHaveLength(1);
      expect(turn.requests[0]).toContain('Synthetic scanned code 120');
      expect(turn.requests[0]).toContain('Synthetic confirmation code 348');
      const source = localFileCitationFor(turn.lastRow()!);
      expect(await source?.open(live(), () => true)).toEqual(sections);
    } finally {
      turn.store.dispose();
    }
  }));
