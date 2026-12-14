import { withoutLegacyDailyCaveat } from '../aiFeatures/integration/dailyReportVisibleText';
import { reportReadingLayout } from '../layout/reportReadingLayout';
import { StyleSheet, View } from 'react-native';
import {
  ConversationPassageSource,
  type ConversationPassageActions,
} from './ConversationPassageText';
import { ReportA2UISection } from './ReportA2UISection';
import { t } from '../i18n';
import { generatedMaterialTitles } from '../i18n/generatedMaterialTitles';
import { passageBreak } from './conversationPassageSources';
import { AppText } from '../layout/AppText';
import { styles as conversationStyles } from './ConversationScreen.styles';
import {
  possibilityReportTemplate,
  type parseConversationReport,
} from './conversationReportTemplate';
import type { ReportA2UIAppearance } from './conversationA2UIReportHeader';

/** Render only explicit sections from a validated projection or parser. This is not
 * clinical validation; callers still own final-result and source validation.
 * Each section is an A2UI surface built from its own paragraphs: the first is
 * the key-point card, uncertainty is a list, and an evidence row appears only
 * with a stored source count. Text is used only for an invalid surface. */
export function ConversationReportText({
  report,
  passageActions,
  testID,
  showTitle = true,
  paragraphTestIDPrefix,
  selectable = true,
  evidenceCount,
  appearance,
}: {
  readonly report: NonNullable<ReturnType<typeof parseConversationReport>>;
  readonly testID?: string;
  readonly passageActions?: ConversationPassageActions;
  /** Keep Records' paragraph selectors attached to the real selectable body. */
  readonly paragraphTestIDPrefix?: string;
  /** The Records shell already has the same report title above its metadata. */
  readonly showTitle?: boolean;
  readonly selectable?: boolean;
  /** Distinct stored sources behind a Disease Possibility evidence section. */
  readonly evidenceCount?: number;
  readonly appearance?: ReportA2UIAppearance;
}) {
  const roles = reportSectionRoles(report, evidenceCount);
  return (
    <View testID={testID} style={reportReadingLayout.sections}>
      {showTitle ? (
        <AppText
          accessibilityRole="header"
          selectable={selectable}
          style={[conversationStyles.messageText, styles.title]}
        >
          {roles.title}
        </AppText>
      ) : null}
      {report.introduction !== undefined ? (
        <AppText selectable={selectable} style={conversationStyles.messageText}>
          {report.introduction}
        </AppText>
      ) : null}
      {report.sections.map((section, index) => {
        const paragraphs = section.content.trimEnd().split(passageBreak);
        const displayed = roles.daily
          ? paragraphs.map(withoutLegacyDailyCaveat)
          : paragraphs;
        const fallbackText = displayed.some(
          (text, position) => text !== paragraphs[position],
        )
          ? displayed.join('\n\n')
          : section.content;
        const sourced =
          passageActions &&
          paragraphs.some(text => passageActions.sources.has(text));
        const count = section.evidenceCount ?? roles.evidence(section.title);
        const bodyTestID = paragraphTestIDPrefix
          ? `${paragraphTestIDPrefix}-${index}`
          : undefined;
        return (
          <ReportA2UISection
            key={index}
            section={{
              title: section.title,
              // Chat markdown keeps a newline after each heading.
              paragraphs: displayed.map(text => text.replace(/^\n+/u, '')),
              list: section.list ?? roles.list(section.title),
              evidence: count
                ? t('conversationTemplate.evidenceCount', { count })
                : undefined,
              emphasis: index === 0,
            }}
            testID={bodyTestID}
            appearance={appearance}
            selectable={selectable}
            fallback={
              <AppText
                selectable={selectable}
                testID={bodyTestID}
                style={conversationStyles.messageText}
              >
                {fallbackText}
              </AppText>
            }
            // Sources stay native app controls after the section, one per
            // exact bound paragraph, so the opener keeps permission and return.
            tail={
              sourced
                ? paragraphs.map((text, number) => (
                    <ConversationPassageSource
                      key={number}
                      actions={passageActions}
                      text={text}
                      index={number}
                    />
                  ))
                : undefined
            }
          />
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  title: { fontWeight: '700' },
});

/** Sections are recognized only by their exact canonical headings, so chat text
 * without display metadata still shows gaps and uncertainty as lists. */
function reportSectionRoles(
  report: { readonly title: string },
  evidenceCount: number | undefined,
) {
  const template = possibilityReportTemplate();
  const possibility = report.title === template.title;
  const daily = report.title === t('dailyReport.title');
  const [, , evidence, unknowns] = template.sections;
  const dailyLists = [
    t('dailyReport.focus.gap'),
    t('dailyReport.coverage.attention'),
  ];
  return {
    daily,
    title: possibility
      ? generatedMaterialTitles.possibilities
      : daily
        ? generatedMaterialTitles.daily_report
        : report.title,
    list: (title: string) =>
      (possibility && title === unknowns) ||
      (daily && dailyLists.includes(title)),
    evidence: (title: string) =>
      possibility && title === evidence ? evidenceCount : undefined,
  };
}
