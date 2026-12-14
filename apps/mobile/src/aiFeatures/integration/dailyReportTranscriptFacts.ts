import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import { t } from '../../i18n';
import { recordingRangeSpoken } from './recordingTime';

type TranscriptValue = Extract<
  LocalHealthEvidenceRecord,
  { kind: 'transcript_segment' }
>;

/** Transcript characters sent per segment. */
const textLength = 300;

/**
 * Minutes and seconds for the model detail. Its wording is fixed, so it does
 * not take the hour format that the display uses past one hour.
 */
const modelClock = (milliseconds: number) => {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/**
 * A transcript fact carries the stored text of the current segment revision
 * with its place in the recording. The speaker is not known and nothing is
 * inferred; the time of speech comes from the snapshot source.
 */
export function dailyReportTranscriptFact(item: TranscriptValue): {
  detail: string;
  displayDetail: string;
} {
  const { text: stored, audioRange } = item.record;
  const text =
    stored.length > textLength ? `${stored.slice(0, textLength)}…` : stored;
  const { startMs, endMs } = audioRange;
  return {
    detail: `녹음 전사 (녹음 ${modelClock(startMs)}–${modelClock(endMs)} 구간, 화자 미확인): ${text}`,
    displayDetail: t('dailyReport.transcript', {
      range: recordingRangeSpoken(startMs, endMs),
      text,
    }),
  };
}
