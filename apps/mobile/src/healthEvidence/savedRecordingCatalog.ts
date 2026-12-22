import { deviceLocalDateKey } from '@orot/domain';
import type {
  RecentSourceCursor,
  RecentSourceRow,
  SqlDatabase,
} from '@orot/storage';
import { readCommittedRecentSourcePage } from '../storage/committedRecentSourcePage';
import { readCommittedScreen } from '../storage/committedScreenRead';
import { checkHealthEvidenceAbort } from './localEvidenceQueries';

/** What the user said about a recording. Every part given has to match. */
export interface SavedRecordingWords {
  readonly title?: string;
  /** Local start of the recorded time, as precise as the user was: a year,
   * month, day, minute or second (`2026-12-21T09:05`). */
  readonly recordedAt?: string;
  readonly visit?: string;
}

/** One row of the picker's list with its recorded time on this device. */
export type SavedRecording = Pick<
  RecentSourceRow,
  'id' | 'createdAt' | 'title' | 'recordingDurationMs'
> & { readonly localRecordedAt: string };

export type FindSavedRecordings = (
  words: SavedRecordingWords,
  signal: AbortSignal,
) => Promise<readonly SavedRecording[]>;

/** Local wall time to the second; the picker shows the same second. */
export function localRecordedTime(timestamp: string): string {
  const date = new Date(timestamp);
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(part => String(part).padStart(2, '0'))
    .join(':');
  return `${deviceLocalDateKey(date, { padYear: true })}T${time}`;
}

const spoken = (text: string) => text.normalize('NFKC').toLowerCase();
const spaceless = (text: string) => spoken(text).replace(/\s/gu, '');

/** Words that only say the user means a recording, not which one. */
const genericWords = new Set(['녹음', '녹음본', '전사', '전사문', 'recording']);

/** Speech rarely repeats a title's spacing or word order, so a phrase matches
 * as one run without spaces or as all of its words. */
function names(text: string, phrase: string): boolean {
  const body = spaceless(text);
  if (body.includes(spaceless(phrase))) return true;
  const words = spoken(phrase)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(word => word && !genericWords.has(word));
  return words.length > 0 && words.every(word => body.includes(word));
}

/** Listing keeps the picker's own page read: same order, same deleted-source
 * filter. Pages before the asked day end the scan. */
async function listRecordings(
  database: SqlDatabase,
  recordedAt: string,
  signal: AbortSignal,
): Promise<SavedRecording[]> {
  const day = recordedAt.slice(0, 10);
  const found: SavedRecording[] = [];
  let before: RecentSourceCursor | undefined;
  for (;;) {
    const page = await readCommittedRecentSourcePage(database, before, signal);
    checkHealthEvidenceAbort(signal);
    for (const row of page) {
      if (row.kind !== 'audio_recording') continue;
      const localRecordedAt = localRecordedTime(row.createdAt);
      if (localRecordedAt.startsWith(recordedAt))
        found.push({ ...row, localRecordedAt });
    }
    const last = page[page.length - 1];
    if (!last || localRecordedTime(last.createdAt).slice(0, day.length) < day)
      return found;
    before = last;
  }
}

/** The words of each recording's linked visit. They only select a recording
 * here and are never returned. */
async function visitNames(
  database: SqlDatabase,
): Promise<ReadonlyMap<string, string>> {
  const { rows } = await readCommittedScreen(
    database,
    reader =>
      reader.execute(
        `SELECT b.recording_id AS id,
          coalesce(json_extract(a.payload_json, '$.clinicLabel'), '') || ' ' ||
          coalesce(json_extract(a.payload_json, '$.reason'), '') || ' ' ||
          coalesce(json_extract(a.payload_json, '$.calendarEventSnapshot.title'), '') AS names
        FROM recap_bindings b JOIN appointments a ON a.id = b.appointment_id`,
      ),
    'one',
  );
  return new Map(rows.map(row => [String(row.id), String(row.names)]));
}

/**
 * Finds saved recordings by the words a user said, newest first. No words
 * match every recording. The model cannot know whether "내과" is a title or a
 * clinic, so a word with no match in its own field is tried in the other one.
 */
export function createSavedRecordingFinder(
  database: SqlDatabase,
  unnamedTitle: () => string,
): FindSavedRecordings {
  return async (words, signal) => {
    checkHealthEvidenceAbort(signal);
    const listed = await listRecordings(
      database,
      words.recordedAt ?? '',
      signal,
    );
    const phrases = [words.title, words.visit].some(Boolean);
    if (!phrases || !listed.length) return listed;
    const visits = await visitNames(database);
    checkHealthEvidenceAbort(signal);
    const title = (row: SavedRecording) => row.title ?? unnamedTitle();
    const visit = (row: SavedRecording) => visits.get(row.id) ?? '';
    const matching = (
      phrase: string | undefined,
      own: (row: SavedRecording) => string,
      other: (row: SavedRecording) => string,
    ) => {
      if (!phrase) return listed;
      const direct = listed.filter(row => names(own(row), phrase));
      return direct.length
        ? direct
        : listed.filter(row => names(other(row), phrase));
    };
    const byVisit = new Set(matching(words.visit, visit, title));
    return matching(words.title, title, visit).filter(row => byVisit.has(row));
  };
}
