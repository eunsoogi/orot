import { t } from '../../i18n';

function parts(milliseconds: number) {
  const total = Math.floor(milliseconds / 1000);
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** A place in a recording, such as 1:05, or 1:01:05 past the first hour. */
export function recordingClock(milliseconds: number): string {
  const { hours, minutes, seconds } = parts(milliseconds);
  return hours
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
}

/** The same place in words, so VoiceOver does not read it as a clock time. */
export function recordingTimeSpoken(milliseconds: number): string {
  const { hours, minutes, seconds } = parts(milliseconds);
  return [
    hours ? t('evidenceValue.durationUnit.hours', { hours }) : null,
    minutes ? t('evidenceValue.durationUnit.minutes', { minutes }) : null,
    seconds || (!hours && !minutes)
      ? t('evidenceValue.durationUnit.seconds', { seconds })
      : null,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Round outward for display, but do not invent a span for a zero-length marker. */
function displayedEnd(startMs: number, endMs: number) {
  return endMs > startMs ? Math.ceil(endMs / 1000) * 1000 : endMs;
}

/** A span of a recording for display, such as 1:01–1:04. */
export function recordingRange(startMs: number, endMs: number): string {
  return `${recordingClock(startMs)}–${recordingClock(displayedEnd(startMs, endMs))}`;
}

/** The span in words, such as "1분 1초부터 1분 4초까지". */
export function recordingRangeSpoken(startMs: number, endMs: number): string {
  return t('evidenceValue.audioRangeSpoken', {
    start: recordingTimeSpoken(startMs),
    end: recordingTimeSpoken(displayedEnd(startMs, endMs)),
  });
}
