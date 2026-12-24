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
  const settled = useRef(false);
  const { attempt, begin } = useRetryUnsettledMemoryRead(
    blocked,
    settled,
    isReadCurrent,
    readOwnership,
  );
  useLayoutEffect(() => {
    let mounted = true;
    const controller = new AbortController();
    const admitted = begin();
    const isCurrent = () => mounted && !controller.signal.aborted && admitted();
    // The saved original is read once from the store; the app adds no
    // separate protection admission, loss watcher or display gate.
    const admission = { confirm: async () => isCurrent() };
    if (!isCurrent()) return;
    const load = async () => {
      if (reportKind === 'disease_possibilities') {
        const reader = await openGeneratedReportReader();
        return isCurrent()
          ? reader.readBookmarkedDiseasePossibilities(artifactId, isCurrent)
          : null;
      }
      const storage = await openSavedGeneratedReportReferences();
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
        ? { paragraphs: [], dailyReport: dailyReportPresentation(report) }
        : null;
    };
    const publish = (report: typeof result) => {
      if (!isCurrent()) return;
      settled.current = true;
      setResult(report);
    };
    load().then(publish, () => publish(null));
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [
    artifactId,
    attempt,
    canDisplay,
    reportKind,
    begin,
    onCurrentHealthSummary,
  ]);
  if (!canDisplay()) return null;
  return <SavedGeneratedReportBody reportKind={reportKind} result={result} />;
}
