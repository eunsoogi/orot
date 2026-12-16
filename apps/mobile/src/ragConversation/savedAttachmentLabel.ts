import { formatDateTime, formatNumber, t } from '../i18n';
import type { RecentMediaRow } from '../routes/recentSourceReader';
import { pinRecordingTranscript } from './recordingTranscriptPin';

/** A minute-only date is enough unless visible title/date would collide. */
export function ambiguousPickerDateRows<Row>(
  rows: readonly Row[],
  visibleKey: (row: Row) => readonly [title: string, date: string],
): ReadonlySet<number> {
  const first = new Map<string, number>();
  const ambiguous = new Set<number>();
  rows.forEach((row, index) => {
    const key = JSON.stringify(visibleKey(row));
    const prior = first.get(key);
    if (prior === undefined) first.set(key, index);
    else {
      ambiguous.add(prior);
      ambiguous.add(index);
    }
  });
  return ambiguous;
}

// Positions belong only to this visible catalog. Never display an artifact ID.
export function savedLabel(timestamp: string, index: number) {
  const saved = new Date(timestamp);
  return t('ragConversation.attachment.saved', {
    time: formatDateTime(saved),
    seconds: formatNumber(saved.getSeconds(), { minimumIntegerDigits: 2 }),
    position: formatNumber(index + 1),
  });
}

export function recordingLabel(row: RecentMediaRow, index: number) {
  const title = row.title ?? t('ragConversation.recording.unnamed');
  const summary = savedLabel(row.createdAt, index);
  return { title, summary, name: [title, summary].join(', ') };
}

// Keep the label with this particular pin even after admission clears the preview.
export async function pinRecordingChoice(
  row: RecentMediaRow,
  rows: readonly RecentMediaRow[],
) {
  const index = rows.indexOf(row);
  if (index < 0) return;
  const { name } = recordingLabel(row, index);
  const pin = await pinRecordingTranscript(row).catch(() => undefined);
  return pin && { ...pin, name };
}

type GeneratedMaterialKind = NonNullable<
  Awaited<
    ReturnType<
      typeof import('./generatedMaterialSelection').generatedMaterialSelection
    >
  >
>['rows'][number]['kind'];

export function generatedMaterialTitle(kind: GeneratedMaterialKind) {
  switch (kind) {
    case 'daily':
      return t('ragConversation.material.daily');
    case 'health_summary':
      return t('ragConversation.material.summary');
    case 'visit_questions':
      return t('ragConversation.material.questions');
    case 'health_pattern':
      return t('healthPatterns.title');
    default:
      return t('ragConversation.material.possibilities');
  }
}
