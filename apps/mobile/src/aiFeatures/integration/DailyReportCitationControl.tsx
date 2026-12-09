import type { ReactNode } from 'react';
import { AppButton } from '../../layout/AppButton';
import {
  ConversationCitationStrip,
  ConversationCitationWrap,
  ConversationSourcePill,
} from '../../ragConversation/ConversationSourcePill';

interface Props {
  readonly transcript: boolean;
  readonly testID?: string;
  readonly title: string;
  /** Read instead of the title, when the title's separators would be read aloud. */
  readonly accessibilityLabel?: string;
  readonly initial?: boolean;
  readonly expanded?: boolean;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  /** Show the whole title over several lines, so a document's exam date and
   * page stay visible after a long name. */
  readonly wrap?: boolean;
  readonly onPress: () => void;
}

/** A transcript source uses the normal pill; standalone reports keep their existing controls. */
export function DailyReportCitationControl({
  transcript,
  testID,
  title,
  accessibilityLabel,
  initial,
  expanded,
  disabled,
  busy,
  wrap,
  onPress,
}: Props) {
  return transcript ? (
    <ConversationSourcePill
      testID={testID}
      caption={title}
      label={accessibilityLabel ?? title}
      icon="doc.text"
      expanded={expanded}
      disabled={disabled}
      busy={busy}
      wrapCaption={wrap}
      onPress={onPress}
    />
  ) : (
    <AppButton
      testID={testID}
      title={title}
      accessibilityLabel={accessibilityLabel}
      variant={initial ? 'secondary' : 'text'}
      accessibilityState={{ expanded }}
      disabled={disabled}
      busy={busy}
      onPress={onPress}
    />
  );
}

/** Wrapped sources go onto further lines instead of one sideways row, so a
 * wrapped title has a width to wrap within. */
export function DailyReportCitationStrip({
  transcript,
  testID,
  wrap,
  children,
}: {
  readonly transcript: boolean;
  readonly testID?: string;
  readonly wrap?: boolean;
  readonly children: ReactNode;
}) {
  return transcript && wrap ? (
    <ConversationCitationWrap testID={testID}>
      {children}
    </ConversationCitationWrap>
  ) : transcript ? (
    <ConversationCitationStrip testID={testID}>
      {children}
    </ConversationCitationStrip>
  ) : (
    <>{children}</>
  );
}
