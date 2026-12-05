import type { ReactNode } from 'react';
import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';
import { t } from '../i18n';
import { HealthSummaryText } from './HealthSummaryText';
import { ReportA2UISection } from './ReportA2UISection';

type Section = DiseaseHypothesisAnalysis['hypotheses'][number];

/** Use the same summary hierarchy for live and saved results. The caller, not
 * this display surface, owns any source links or other section controls.
 * Saved readers may identify each full body without matching projected AX labels.
 * Each section is an A2UI surface: the first is the key-point card with its
 * heading, stored uncertainty and missing data form a list, and an evidence
 * row counts the section's own supporting and contrary evidence when any exists. */
export function HealthSummarySections({
  sections,
  bodyTestIDPrefix,
  renderSectionTail,
}: {
  readonly sections: readonly Section[];
  readonly bodyTestIDPrefix?: string;
  readonly renderSectionTail?: (section: Section, index: number) => ReactNode;
}) {
  return sections.map((section, index) => {
    const notes = [
      ...(section.uncertainty ? [section.uncertainty] : []),
      ...section.missingData,
    ];
    const supporting = section.supportingEvidence.length;
    const contrary = section.contraryEvidence.length;
    const bodyTestID =
      bodyTestIDPrefix && `${bodyTestIDPrefix}-section-${index}-body`;
    return (
      <ReportA2UISection
        key={index}
        section={{
          title: section.title,
          paragraphs: [section.summary],
          notes,
          evidence:
            supporting || contrary
              ? t('conversationTemplate.evidenceBalance', {
                  supporting,
                  contrary,
                })
              : undefined,
          emphasis: index === 0,
        }}
        testID={bodyTestID}
        fallback={
          <>
            <HealthSummaryText text={section.summary} testID={bodyTestID} />
            {notes.map((note, number) => (
              <HealthSummaryText key={number} text={note} />
            ))}
          </>
        }
        tail={renderSectionTail?.(section, index)}
      />
    );
  });
}
