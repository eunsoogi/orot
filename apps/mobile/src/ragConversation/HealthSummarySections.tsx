import type { ReactNode } from 'react';
import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';
import { ConversationReportSection } from './ConversationReportSection';
import { HealthSummaryText } from './HealthSummaryText';
import { ReportA2UISection } from './ReportA2UISection';

type Section = DiseaseHypothesisAnalysis['hypotheses'][number];

/** Use the same summary hierarchy for live and saved results. The caller, not
 * this display surface, owns any source links or other section controls.
 * Saved readers may identify each full body without matching projected AX labels.
 * Each body is an A2UI surface: the summary, then its stored uncertainty and
 * missing-data notes, then an evidence row only when the caller supplies one. */
export function HealthSummarySections({
  sections,
  bodyTestIDPrefix,
  renderSectionTail,
  evidenceText,
}: {
  readonly sections: readonly Section[];
  readonly bodyTestIDPrefix?: string;
  readonly renderSectionTail?: (section: Section, index: number) => ReactNode;
  /** Localized counts of this section's own evidence; undefined hides the row. */
  readonly evidenceText?: (section: Section) => string | undefined;
}) {
  return sections.map((section, index) => {
    const notes = [
      ...(section.uncertainty ? [section.uncertainty] : []),
      ...section.missingData,
    ];
    const evidence = evidenceText?.(section);
    const bodyTestID =
      bodyTestIDPrefix && `${bodyTestIDPrefix}-section-${index}-body`;
    return (
      <ConversationReportSection key={index} title={section.title}>
        <ReportA2UISection
          section={{
            paragraphs: [section.summary],
            notes,
            evidence,
            emphasis: index === 0,
          }}
          testID={bodyTestID}
          fallback={
            <>
              <HealthSummaryText text={section.summary} testID={bodyTestID} />
              {notes.map((note, number) => (
                <HealthSummaryText key={number} text={note} />
              ))}
              {evidence ? <HealthSummaryText text={evidence} /> : null}
            </>
          }
        />
        {renderSectionTail?.(section, index)}
      </ConversationReportSection>
    );
  });
}
