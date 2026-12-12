import { indexedRecentDocumentOwner } from './indexedRecentDocumentOwner';
import { catalogRowOwner } from '../generatedReports/catalogRowOwner';
import type { RecentMaterialRow } from '../generatedReports/catalog';
import type { RecordsRecentSourcesProps } from './RecordsRecentSources';
import type { RecentRecordEntry } from './RecordsRecentTimeline';
import {
  isRecentAudioPageCurrent,
  readSelectedRecentRecording,
  type RecentMediaRow,
} from './recentSourceReader';
import type { useRecentSavedMaterial } from './useRecentSavedMaterial';

async function openOwnedRecentRecording(
  row: RecentMediaRow,
  revalidate: () => Promise<boolean>,
  current: () => boolean,
  open: RecordsRecentSourcesProps['onOpenRecording'],
) {
  const ownsRow = () => current() && isRecentAudioPageCurrent(row);
  if (!open || !ownsRow()) return;
  const proof: { current?: () => boolean } = {};
  try {
    const source = await readSelectedRecentRecording(
      row.id,
      owner => {
        proof.current = owner;
      },
      ownsRow,
    );
    if (
      source &&
      proof.current?.() &&
      (await revalidate()) &&
      ownsRow() &&
      proof.current()
    )
      open(source);
  } catch {
    // A failed local read must not open another recording or trigger playback.
  }
}

export async function openRecentRecord(
  record: RecentRecordEntry,
  props: RecordsRecentSourcesProps,
  reports: ReturnType<typeof useRecentSavedMaterial<RecentMaterialRow>>,
  media: ReturnType<typeof useRecentSavedMaterial<RecentMediaRow>>,
  reprovePaint?: () => Promise<boolean>,
) {
  const {
    recordings,
    onOpenMedicalDocument,
    onOpenRecording,
    onOpenMemory,
    onOpenReport,
    onOpenSavedRecordings,
  } = props;
  const routeCurrent = reports.isRouteCurrent;
  if (!routeCurrent()) return;
  if (reprovePaint) {
    if (!(await reprovePaint()) || !routeCurrent()) return;
    if (record.source?.kind === 'medical_document') {
      const owner = indexedRecentDocumentOwner(record.source);
      if (owner?.()) onOpenMedicalDocument(record.source.id, owner);
    } else if (record.source) {
      await openOwnedRecentRecording(
        record.source,
        reprovePaint,
        routeCurrent,
        onOpenRecording,
      );
    } else if (record.material?.origin === 'memory') {
      onOpenMemory?.(record.material.id, catalogRowOwner(record.material));
    } else if (record.material) onOpenReport?.(record.material);
    return;
  }
  if (record.source) {
    media.open(record.source, async (row, revalidate, current) => {
      if (row.kind === 'medical_document') {
        const owner = indexedRecentDocumentOwner(row);
        if (owner?.() && current()) onOpenMedicalDocument(row.id, owner);
        return;
      }
      await openOwnedRecentRecording(row, revalidate, current, onOpenRecording);
    });
  } else if (record.material) {
    reports.open(record.material, item => {
      if (item.origin === 'memory')
        onOpenMemory?.(item.id, catalogRowOwner(item));
      else onOpenReport?.(item);
    });
  } else if (record.kind === 'medical_document') {
    onOpenMedicalDocument(record.id);
  } else {
    const source = recordings.find(row => row.id === record.id);
    if (source && onOpenRecording) onOpenRecording(source);
    else onOpenSavedRecordings();
  }
}

/** Only the exact currently revealed object may opt into the fresh tap-only proof. */
export function bindRecentRecordOpen(
  props: Parameters<typeof openRecentRecord>[1],
  reports: Parameters<typeof openRecentRecord>[2],
  media: Parameters<typeof openRecentRecord>[3],
  warm?: {
    records: readonly RecentRecordEntry[];
    reprove?: () => Promise<boolean>;
  },
) {
  return (record: RecentRecordEntry) =>
    openRecentRecord(
      record,
      props,
      reports,
      media,
      warm?.records.includes(record) ? warm.reprove : undefined,
    );
}
