import { selectedFilePermissions } from '../../../agent/execution/selectedFileConsentScope';
import { selectedFileTurn } from '../testSupport/selectedFileTurnFixture';
import {
  fileReply,
  readOtherRecords,
} from '../testSupport/selectedFileTurnModels';
import { withRecordings } from '../testSupport/selectedRecordingSqliteFixture';

afterEach(() => jest.restoreAllMocks());

const clouds = ['cloud taking documents', 'cloud without documents'] as const;
type Turn = ReturnType<typeof selectedFileTurn>;

/** Refused before the file is read, so it can be sent again after consent. */
async function expectNothingSent(turn: Turn) {
  await expect(turn.ask('txt')).resolves.toEqual({
    status: 'missing_settings_consent',
  });
  expect(turn.requests).toEqual([]);
  expect(turn.onConsumed).not.toHaveBeenCalled();
  expect(turn.native.consumeVerifiedOriginal).not.toHaveBeenCalled();
  expect(turn.native.consumeVerifiedLocalText).not.toHaveBeenCalled();
}

test.each(clouds)(
  'one Settings consent covers every later file, and nothing leaves before it: %s',
  kind =>
    withRecordings(async data => {
      const turn = selectedFileTurn(kind, data);
      await expectNothingSent(turn);
      turn.allow();
      await expect(turn.ask('txt')).resolves.toMatchObject({
        status: 'answer',
      });
      const first = turn.requests.length;
      await expect(turn.ask('pdf')).resolves.toMatchObject({
        status: 'answer',
      });
      expect(turn.requests.length).toBeGreaterThan(first);
      turn.store.dispose();
    }),
);

test('a model on the device needs no transfer consent', () =>
  withRecordings(async data => {
    const turn = selectedFileTurn('on-device', data);
    await expect(turn.ask('txt')).resolves.toMatchObject({ status: 'answer' });
    turn.store.dispose();
  }));

test.each(clouds)('no other permission stands in for this file: %s', kind =>
  withRecordings(async data => {
    const own = kind === clouds[0] ? 'original' : 'extracted_text';
    const other = own === 'original' ? 'extracted_text' : 'original';
    const turn = selectedFileTurn(kind, data);
    // Photo consent for the same model.
    turn.allow({ directPhoto: true });
    await expectNothingSent(turn);
    // Consent to the other kind of file transfer.
    turn.setPermissions([selectedFilePermissions[other]]);
    await expectNothingSent(turn);
    // The former consent described a single transfer of the original.
    turn.setPermissions([
      {
        ...selectedFilePermissions.original,
        policyVersion: 'selected-inline-document-with-local-question-v1',
      },
    ]);
    await expectNothingSent(turn);
    turn.setPermissions([selectedFilePermissions[own]]);
    await expect(turn.ask('txt')).resolves.toMatchObject({ status: 'answer' });
    turn.store.dispose();
  }),
);

test.each(clouds)(
  'withdrawing consent between two requests stops the second one: %s',
  kind =>
    withRecordings(async data => {
      const turn: Turn = selectedFileTurn(kind, data, {
        reply: index => (index === 0 ? readOtherRecords : fileReply()),
        onRequest: () => turn.setPermissions([]),
      });
      turn.allow();
      await expect(turn.ask('txt')).resolves.toEqual({ status: 'unavailable' });
      expect(turn.requests).toHaveLength(1);
      expect(turn.lastRow()?.role).not.toBe('assistant');
      // And every later file, until the person allows it again.
      await expect(turn.ask('txt')).resolves.toEqual({
        status: 'missing_settings_consent',
      });
      expect(turn.requests).toHaveLength(1);
      turn.store.dispose();
    }),
);
