import { summaryProseForDisplay } from '../diseaseHypotheses/summaryPartialEvidence';
import type { ReactNode } from 'react';
import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';
import { t } from '../i18n';
import {
  healthSummaryEvidenceCount,
  type HealthSummaryEvidenceCount,
} from './healthSummary';
import { HealthSummaryText } from './HealthSummaryText';
import { ReportA2UISection } from './ReportA2UISection';
import type { ReportA2UIAppearance } from './conversationA2UIReportHeader';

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
  paragraphTestIDPrefix,
  selectable,
  renderSectionTail,
  evidenceCounts,
  success = true,
  appearance,
}: {
  readonly sections: readonly Section[];
  readonly bodyTestIDPrefix?: string;
  /** Records keeps its `${prefix}-${index}` IDs on each selectable body text. */
  readonly paragraphTestIDPrefix?: string;
  readonly selectable?: boolean;
  readonly renderSectionTail?: (section: Section, index: number) => ReactNode;
  /** A saved result's display-only counts, used when its section evidence
   * lists stay in storage and arrive empty. */
  readonly evidenceCounts?: readonly HealthSummaryEvidenceCount[];
  /** False while the summary is not saved: sections stay plain text. */
  readonly success?: boolean;
  /** Set only by Health Record Summary surfaces. A saved Disease Possibility
   * analysis shown through these sections keeps the shared layout. */
  readonly appearance?: ReportA2UIAppearance;
}) {
  return sections.map((section, index) => {
    const notes = [
      ...(section.uncertainty ? [section.uncertainty] : []),
      ...section.missingData,
    ];
    const live = healthSummaryEvidenceCount(section);
    const { supporting, contrary } =
      live.supporting || live.contrary
        ? live
        : (evidenceCounts?.[index] ?? live);
    const bodyTestID = paragraphTestIDPrefix
      ? `${paragraphTestIDPrefix}-${index}`
      : bodyTestIDPrefix && `${bodyTestIDPrefix}-section-${index}-body`;
    return (
      <ReportA2UISection
        key={index}
        section={{
          title: section.title,
          paragraphs: [summaryProseForDisplay(section.summary)],
          notes,
          evidence:
            supporting || contrary
              ? appearance
                ? [
                    t('conversationTemplate.evidenceSupporting', {
                      count: supporting,
                    }),
                    t('conversationTemplate.evidenceContrary', {
                      count: contrary,
                    }),
                  ]
                : t('conversationTemplate.evidenceBalance', {
                    supporting,
                    contrary,
                  })
              : undefined,
          emphasis: index === 0,
        }}
        testID={bodyTestID}
        selectable={selectable}
        success={success}
        appearance={appearance}
        // A hairline separates a section only from shown text above it.
        divided={sections
          .slice(0, index)
          .some(previous => previous.summary.trim())}
        fallback={
          <>
            <HealthSummaryText
              text={summaryProseForDisplay(section.summary)}
              testID={bodyTestID}
            />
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
