import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { savedSourceDocument } from '../../medicalDocuments/testSupport/medicalDocumentSourceViewFixtures';
import { savedSource } from '../../recording/recordingScreenSupport';
import { stopDeletionOf } from '../../storage/testSupport/stoppedDeletionRows';
import { RecordsRecentSourceEntry } from '../RecordsRecentSourceEntry';
import { buildRecentRecordEntries } from '../RecordsRecentTimeline';
import { recentDeletionFailure } from '../recentStoppedDeletions';

const failures = {
  medical_document: t('medicalDocument.delete.failed'),
  recording: t('recording.library.deleteError'),
} as const;
const page = (['medical_document', 'audio_recording'] as const).flatMap(kind =>
  ['stopped', 'other'].map(name => ({
    id: `${kind}-${name}`,
    key: `${kind}-${name}`,
    kind,
    title: `Synthetic ${name}`,
    createdAt: '2035-01-01T00:00:00Z',
  })),
);

test.each(['an indexed page', 'the lists of the libraries'] as const)(
  'a recent record from %s shows and speaks the failure text of its kind',
  async from => {
    const indexed = from === 'an indexed page';
    const document = { ...savedSourceDocument(), id: 'document-stopped' };
    const recording = { ...savedSource, id: 'recording-stopped' };
    const documents = indexed
      ? []
      : [document, { ...document, id: 'document-other' }];
    const recordings = indexed
      ? []
      : [recording, { ...recording, id: 'recording-other' }];
    const sources = indexed ? page : [];
    await stopDeletionOf(
      ...[...documents, ...recordings, ...sources].filter(row =>
        row.id.endsWith('stopped'),
      ),
    );
    const entries = buildRecentRecordEntries(
      recordings,
      documents,
      [],
      sources as never,
    );
    expect(entries).toHaveLength(4);
    for (const record of entries) {
      const failure = recentDeletionFailure(record, {
        recordings,
        documents,
      } as never);
      const view = await render(
        <RecordsRecentSourceEntry
          record={record}
          failure={failure}
          groupLabel="Today"
          documentsOpening={false}
          onOpen={jest.fn()}
        />,
      );
      const label = screen.getByRole('button').props.accessibilityLabel;
      if (record.id.endsWith('stopped')) {
        const text = failures[record.kind as keyof typeof failures];
        expect(failure).toBe(text);
        expect(label).toContain(text);
        expect(
          StyleSheet.flatten(screen.getByText(text).props.style).color,
        ).toBe(appColors.danger);
      } else {
        expect(failure).toBeUndefined();
        for (const text of Object.values(failures))
          expect(label).not.toContain(text);
      }
      await view.unmount();
    }
  },
);
