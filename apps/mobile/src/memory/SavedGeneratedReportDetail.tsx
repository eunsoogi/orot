import {
  SavedGeneratedReportBody,
  type SavedGeneratedReportKind,
  type SavedGeneratedReportProjection,
} from './SavedGeneratedReportBody';
import { possibilityReportTemplate } from '../ragConversation/conversationReportTemplate';
import { conversationDailyReportText } from '../aiFeatures/integration/conversationDailyReportText';
import { openGeneratedReportReader } from '../generatedReports/readers';
import { useLayoutEffect, useRef, useState } from 'react';
import { useRetryUnsettledMemoryRead } from './useRetryUnsettledMemoryRead';
import {
  savedHistoricalReadAdmission,
  watchSavedReportNativeProtection,
} from '../generatedReports/savedReportNativeProtection';
import { openSavedGeneratedReportReferences } from './openSavedGeneratedReportReferences';

/** Resolve the original only on explicit local open; never treat it as authored memory. */
export function SavedGeneratedReportDetail({
  artifactId,
  reportKind,
  isReadCurrent,
  canDisplay = isReadCurrent,
  blocked = false,
  onCurrentHealthSummary,
}: {
  artifactId: string;
  reportKind?: SavedGeneratedReportKind;
  isReadCurrent: () => boolean;
  canDisplay?: () => boolean;
  blocked?: boolean;
  onCurrentHealthSummary?: (isCurrent: () => boolean) => void;
}) {
  const [result, setResult] = useState<SavedGeneratedReportProjection>();
  const settled = useRef(false);
  const attempt = useRetryUnsettledMemoryRead(blocked, settled);
  useLayoutEffect(() => {
    settled.current = false;
    let mounted = true;
    const controller = new AbortController();
    const admission = savedHistoricalReadAdmission(
      controller.signal,
      () => {
        if (mounted && (settled.current || isReadCurrent())) setResult(null);
        controller.abort();
      },
      () => settled.current && canDisplay(),
    );
    const isCurrent = () =>
      mounted && !controller.signal.aborted && isReadCurrent();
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
          if (onCurrentHealthSummary && isCurrent()) {
            // A warm DB can resolve the body while native data is locked.
            // Confirm the maintenance lease independently of presentation.
            const protection = watchSavedReportNativeProtection(
              controller.signal,
              () => {},
            );
            if (protection)
              protection
                .confirm()
                .then(confirmed => {
                  const canMaintain = () => isCurrent() && protection.current();
                  if (confirmed && canMaintain())
                    onCurrentHealthSummary(canMaintain);
                })
                .catch(() => {}); // A failed protection check admits no maintenance.
          }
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
      return report ? conversationDailyReportText(report) : null;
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
      admission.dispose();
    };
  }, [
    artifactId,
    attempt,
    canDisplay,
    reportKind,
    isReadCurrent,
    onCurrentHealthSummary,
  ]);
  if (!canDisplay()) return null;
  return <SavedGeneratedReportBody reportKind={reportKind} result={result} />;
}
