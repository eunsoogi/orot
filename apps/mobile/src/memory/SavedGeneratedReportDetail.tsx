import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  SavedGeneratedReportBody,
  type SavedGeneratedReportKind,
  type SavedGeneratedReportProjection,
} from './SavedGeneratedReportBody';
import { possibilityReportTemplate } from '../ragConversation/conversationReportTemplate';
import { dailyReportPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import { openGeneratedReportReader } from '../generatedReports/readers';
import { useLayoutEffect, useRef, useState } from 'react';
import { useRetryUnsettledMemoryRead } from './useRetryUnsettledMemoryRead';
import { openSavedGeneratedReportReferences } from './openSavedGeneratedReportReferences';

/** Resolve the original only on explicit local open; never treat it as authored memory. */
export function SavedGeneratedReportDetail({
  artifactId,
  reportKind,
  isReadCurrent,
  canDisplay = isReadCurrent,
  blocked = false,
  readOwnership,
  onCurrentHealthSummary,
}: {
  artifactId: string;
  reportKind?: SavedGeneratedReportKind;
  isReadCurrent: () => boolean;
  canDisplay?: () => boolean;
  blocked?: boolean;
  readOwnership?: NavigationRouteOwnership;
  onCurrentHealthSummary?: (isCurrent: () => boolean) => void;
}) {
  const [result, setResult] = useState<SavedGeneratedReportProjection>();
  const [failed, setFailed] = useState(false);
  const settled = useRef(false);
  const { attempt, read } = useRetryUnsettledMemoryRead(
    blocked,
    settled,
    isReadCurrent,
    readOwnership,
  );
  useLayoutEffect(() => {
    // The saved original is read once from the store. Only a lock keeps that
    // read waiting; the store itself gets no further protection admission.
    let owned = () => true;
    const load = async (isCurrent: () => boolean) => {
      const admission = { confirm: async () => isCurrent() };
      if (reportKind === 'disease_possibilities') {
        const reader = await openGeneratedReportReader();
        owned = () => reader.catalogOwnerCurrent?.() !== false;
        return reader.readBookmarkedDiseasePossibilities(artifactId, isCurrent);
      }
      const storage = await openSavedGeneratedReportReferences();
      owned = () => storage.isCurrentDatabase?.() !== false;
      if (!isCurrent()) return null;
      if (reportKind === 'conversation_disease_possibilities') {
        const exact = await storage.readBookmarkedConversationPossibility(
          artifactId,
          {
            current: isCurrent,
            confirmProtected: admission.confirm,
          },
        );
        const template = exact && possibilityReportTemplate();
        return exact && template && isCurrent()
          ? {
              paragraphs: [],
              possibilityEvidenceCount: exact.citationCount,
              conversationPossibility: {
                title: template.title,
                sections: template.sections.map((title, index) => ({
                  title,
                  content:
                    exact.sections[index]! +
                    (index === template.sections.length - 1
                      ? exact.trailing
                      : ''),
                })),
              },
            }
          : null;
      }
      if (reportKind === 'visit_questions') {
        if (!(await admission.confirm()) || !isCurrent()) return null;
        const questions = await storage.readSavedVisitQuestionReference(
          artifactId,
          isCurrent,
        );
        return questions &&
          isCurrent() &&
          (await admission.confirm()) &&
          isCurrent()
          ? { bookmarkedVisitQuestions: questions }
          : null;
      }
      if (reportKind === 'health_summary_section') {
        const section = await storage.readBookmarkedHealthSummarySection(
          artifactId,
          { current: isCurrent, confirmProtected: admission.confirm },
        );
        return section && isCurrent() ? section.detail : null;
      }
      if (reportKind === 'health_summary') {
        const strict = await storage.readSavedHealthSummaryReference(
          artifactId,
          isCurrent,
        );
        if (strict) {
          const saved = strict.analysis.savedSummary;
          // An out-of-date summary is only shown; it starts no maintenance.
          if (
            !(saved?.status === 'saved' && saved.sourceChanged) &&
            onCurrentHealthSummary &&
            isCurrent()
          )
            onCurrentHealthSummary(isCurrent);
          return strict;
        }
        return storage.readBookmarkedHistoricalHealthSummary(
          artifactId,
          isCurrent,
          admission.confirm,
        );
      }
      const report = await storage.readSavedGeneratedReportReference(
        artifactId,
        isCurrent,
      );
      // The same validated structure as Records, so the bookmark keeps its
      // key card, gap list and evidence row instead of flattened text.
      return report
        ? {
            paragraphs: [],
            dailyReport: dailyReportPresentation(report),
            dailyReportIdentity: report.context.identity,
          }
        : null;
    };
    return read<NonNullable<SavedGeneratedReportProjection> | null>(
      async current => {
        const report = await load(current);
        // Without its database an empty result says nothing about the original.
        if (!report && !owned())
          throw new Error('The saved report could not be read.');
        return report;
      },
      report => {
        setFailed(false);
        setResult(report);
      },
      () => setFailed(true),
    );
  }, [
    artifactId,
    attempt,
    canDisplay,
    reportKind,
    read,
    onCurrentHealthSummary,
  ]);
  if (!canDisplay()) return null;
  return (
    <SavedGeneratedReportBody
      reportKind={reportKind}
      result={result}
      failed={failed}
    />
  );
}
