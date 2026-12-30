import '../testSupport/mockDirectPhotoPorts';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createLocalQueryProbeFixtures } from '../../../e2e/localRecordQueryProbeFixtures';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { selectPatternFromComposer } from '../testSupport/generatedPatternPickerHarness';
import {
  healthRecordPicker,
  type HealthRecordPickerFixture,
} from '../testSupport/healthRecordPickerHarness';
import { openSource } from '../testSupport/openConversationReferencePicker';

/** The pickers and the checks of every source are the real ones over one SQLite
 * database. Only the lock, the consent and the model are synthetic. */
const mockProtection = jest.fn<Promise<boolean>, []>();
jest.mock('../conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtection,
    undefined,
    true,
  ),
);
const mass = 'chosen-mass';
const recording = 'chosen-recording';
const pattern = 'chosen-pattern';
const question = '선택한 기록을 설명해 주세요.';
let f: HealthRecordPickerFixture;

const kinds = {
  recording: {
    async attach() {
      await openSource('녹음');
      await fireEvent.press(
        await screen.findByTestId('recording-details-' + recording),
      );
    },
    change: () =>
      f.repository.transcripts.correct(
        recording + ':segment:r1',
        'Synthetic corrected transcript',
        '2090-01-02T00:00:00.000Z',
      ),
    remove: 'DELETE FROM source_records WHERE id = ?',
    id: recording,
    sent: 'selectedRecordingTranscript',
  },
  material: {
    attach: () => selectPatternFromComposer(),
    change: () =>
      f.db.execute(
        "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','changed') WHERE id=?",
        [pattern],
      ),
    remove: 'DELETE FROM conversation_artifacts WHERE id = ?',
    id: pattern,
    sent: 'selectedMaterial',
  },
  health: {
    async attach() {
      await f.open();
      await fireEvent.press(
        await screen.findByTestId(
          'health-record-choice-health_observation:' + mass,
        ),
      );
      await f.attach();
    },
    change: () =>
      f.db.execute(
        "UPDATE health_observations SET payload_json = json_set(payload_json, '$.value.amount', 99) WHERE id = ?",
        [mass],
      ),
    remove: 'DELETE FROM health_observations WHERE id = ?',
    id: mass,
    sent: 'selectedHealthRecords',
  },
} as const;
type Kind = keyof typeof kinds;
const names = Object.keys(kinds) as Kind[];

const chip = (kind: Kind) =>
  screen.queryByTestId(`conversation-${kind}-selection`);
const held = (kind: Kind) => f.store.directPhotoDrafts.documents.find(kind);
const settled = () =>
  waitFor(() => {
    const session = f.store.getSnapshot().sessions[0]!;
    expect(session.busy || Boolean(session.preparingSend)).toBe(false);
  });
const press = async () => {
  await f.pressSend();
  await settled();
};

async function open(provider?: 'cloud' | 'on-device') {
  f = await healthRecordPicker(
    [healthObservation(mass, 'body_mass', '2026-09-12T03:04:05.000Z')],
    mockProtection,
    provider,
  );
  const probe = createLocalQueryProbeFixtures();
  await f.repository.put('source_record', {
    ...probe.audioSource,
    id: recording,
    contentHash: 'sha256:' + 'a'.repeat(64),
  });
  await f.repository.transcripts.append([
    {
      ...probe.transcript,
      id: recording + ':segment:r1',
      recordingSourceId: recording,
      transcriptId: recording + ':segment',
      text: 'Synthetic transcript',
      revision: 1,
      provenance: {
        ...probe.transcript.provenance,
        sourceRecordIds: [recording],
      },
    },
  ]);
  await f.save(pattern, {
    healthPattern: savedHealthPattern,
    sources: [f.personal],
    citations: [f.personal.reference],
  });
}
beforeEach(async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await open();
});
afterEach(async () => {
  await f.dispose();
  jest.mocked(Alert.alert).mockRestore();
});

describe.each(names)('a chosen %s', kind => {
  const source = kinds[kind];
  beforeEach(async () => {
    await source.attach();
    await waitFor(() => expect(chip(kind)).toBeTruthy());
  });

  test('is refused while locked and sent after the unlock', async () => {
    f.boundary.lock();
    await press();
    expect(f.send).not.toHaveBeenCalled();
    f.boundary.unlock();
    expect(chip(kind)).toBeTruthy();
    expect(held(kind)?.retired).toBeUndefined();
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      question,
    );

    await press();
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]![3]).toHaveProperty(source.sent);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('goes to an outside model only with the stored consent, and nothing is asked', async () => {
    f.authorize.mockResolvedValue('renewal_required');
    await press();
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.generate).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('is used on the device without a question', async () => {
    await f.dispose();
    await open('on-device');
    await source.attach();
    await waitFor(() => expect(chip(kind)).toBeTruthy());
    await press();
    expect(f.generate).toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('is never sent once it changed, also not on a later try', async () => {
    await source.change();
    await press();
    await press();
    expect(f.send).not.toHaveBeenCalled();
    expect(chip(kind)).toBeTruthy();
  });

  test.each(['announced', 'unscoped'] as const)(
    'follows an %s deletion while no composer is on screen',
    async how => {
      await f.closeScreen();
      await f.db.execute(source.remove, [source.id]);
      notifyLocalSourceDeleted(
        'local',
        how === 'announced' ? new Set([source.id]) : undefined,
      );
      if (kind === 'recording') expect(held(kind)).toBeUndefined();
      else await waitFor(() => expect(held(kind)?.retired).toBe(true));
      await f.openScreen();
      if (kind === 'recording') {
        expect(chip(kind)).toBeNull();
        return;
      }
      await press();
      expect(f.send).not.toHaveBeenCalled();
      expect(Alert.alert).toHaveBeenCalledTimes(1);
    },
  );
});
