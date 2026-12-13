import { dateDisplayFormatter } from '../i18n/dateDisplay';
/** Format an original message instant in the viewer's locale and time zone.
 * Recency is elapsed time, not a change of calendar day; future clock-skewed
 * timestamps remain time-only until they become at least 24 hours old. */
export function conversationMessageTimestamp(
  timestamp: string,
  now = Date.now(),
  locale?: string,
  timeZone?: string,
): string | undefined {
  const instant = new Date(timestamp);
  if (!Number.isFinite(instant.getTime())) return undefined;
  const recent =
    conversationMessageTimestampNow(timestamp, now) - instant.getTime() <
    24 * 60 * 60 * 1000;
  return dateDisplayFormatter(locale, {
    ...(recent
      ? { hour: 'numeric', minute: '2-digit' }
      : { year: 'numeric', month: 'short', day: 'numeric' }),
    ...(timeZone ? { timeZone } : {}),
  }).format(instant);
}
type Capture = 'submission' | 'receipt' | 'answer';
type MessageTimestampFixture = {
  readonly identifyMessages?: boolean;
  capture: (kind: Capture, turn?: string) => string | undefined;
  displayNow: (timestamp: string) => number | undefined;
};

let fixture: MessageTimestampFixture | undefined;

/** Only the isolated retention entry supplies synthetic message instants. Other app clocks remain real. */
export function installConversationMessageTimestampFixture(
  clock: MessageTimestampFixture,
) {
  fixture = clock;
}

export function captureMessageInstant(kind: Capture, turn?: string) {
  return fixture?.capture(kind, turn) ?? new Date().toISOString();
}
/** Match the original instant so other bubbles in the same transcript keep their real clock. */
export function conversationMessageTimestampNow(
  timestamp: string,
  now: number,
) {
  return fixture?.displayNow(timestamp) ?? now;
}

/** The native History probe addresses the original message even when iOS flattens the accessibility tree. */
export function conversationFixtureTimestampId(
  base: string,
  messageId: number,
) {
  return fixture?.identifyMessages ? `${base}-${messageId}` : undefined;
}
