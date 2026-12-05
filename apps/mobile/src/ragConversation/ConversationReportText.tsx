import { StyleSheet, View } from 'react-native';
import {
  ConversationPassageSource,
  ConversationPassageText,
  type ConversationPassageActions,
} from './ConversationPassageText';
import { ReportA2UISection } from './ReportA2UISection';
import { reportA2UISectionRoot } from './reportA2UISurface';
import { passageBreak } from './conversationPassageSources';
import { AppText } from '../layout/AppText';
import { ConversationReportSection } from './ConversationReportSection';
import { styles as conversationStyles } from './ConversationScreen.styles';
import type { parseConversationReport } from './conversationReportTemplate';

/** Render only explicit sections from a validated projection or parser. This is not
 * clinical validation; callers still own final-result and source validation.
 * Each section body is an A2UI surface built from its own paragraphs; the
 * first section is the key-point card. Text is used only for an invalid surface. */
export function ConversationReportText({
  report,
  passageActions,
  testID,
  showTitle = true,
  paragraphTestIDPrefix,
  selectable = true,
}: {
  readonly report: NonNullable<ReturnType<typeof parseConversationReport>>;
  readonly testID?: string;
  readonly passageActions?: ConversationPassageActions;
  /** Keep Records' paragraph selectors attached to the real selectable body. */
  readonly paragraphTestIDPrefix?: string;
  /** The Records shell already has the same report title above its metadata. */
  readonly showTitle?: boolean;
  readonly selectable?: boolean;
}) {
  return (
    <View testID={testID} style={styles.report}>
      {showTitle ? (
        <AppText
          accessibilityRole="header"
          selectable={selectable}
          style={[conversationStyles.messageText, styles.title]}
        >
          {report.title}
        </AppText>
      ) : null}
      {report.introduction !== undefined ? (
        <AppText selectable={selectable} style={conversationStyles.messageText}>
          {report.introduction}
        </AppText>
      ) : null}
      {report.sections.map((section, index) => {
        const paragraphs = section.content.trimEnd().split(passageBreak);
        const sourced =
          passageActions &&
          paragraphs.some(text => passageActions.sources.has(text));
        return (
          <ConversationReportSection key={index} title={section.title}>
            <ReportA2UISection
              section={{ paragraphs, emphasis: index === 0 }}
              testID={
                paragraphTestIDPrefix
                  ? `${paragraphTestIDPrefix}-${index}`
                  : undefined
              }
              fallback={
                sourced ? (
                  <ConversationPassageText
                    content={section.content}
                    actions={passageActions}
                    selectable={selectable}
                    testID={
                      paragraphTestIDPrefix
                        ? `${paragraphTestIDPrefix}-${index}`
                        : undefined
                    }
                  />
                ) : (
                  <AppText
                    selectable={selectable}
                    testID={
                      paragraphTestIDPrefix
                        ? `${paragraphTestIDPrefix}-${index}`
                        : undefined
                    }
                    style={conversationStyles.messageText}
                  >
                    {section.content}
                  </AppText>
                )
              }
            />
            {/* Sources stay native app controls after the surface, one per
            exact bound paragraph, so the opener keeps permission and return. */}
            {sourced && reportA2UISectionRoot({ paragraphs })
              ? paragraphs.map((text, number) => (
                  <ConversationPassageSource
                    key={number}
                    actions={passageActions}
                    text={text}
                    index={number}
                  />
                ))
              : null}
          </ConversationReportSection>
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  report: { gap: 12 },
  title: { fontWeight: '700' },
});
