import type { TaskResponderInput } from '@orot/agent-runtime';
import { canPreviewDiseaseHypothesisSummary } from './resultValidation';
import { summaryProseForDisplay } from './summaryPartialEvidence';
import {
  sourceBoundRecordTopics,
  maxSummaryCharacters,
  renderRecordTopic,
} from './sourceBoundRecordSections';
import {
  renderDocumentSections,
  sourceBoundRecordDocuments,
} from './sourceBoundDocumentSections';

const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Selector prefixes cannot be interpreted as prose. Only complete selections can
 * project source-bound facts; ordinary final validation still gates acceptance. */
export function projectSourceBoundRecordSummaries(
  raw: string,
  input: TaskResponderInput,
  omitRoutineMedication = false,
): string | undefined {
  try {
    const envelope: unknown = JSON.parse(raw);
    if (
      !object(envelope) ||
      !object(envelope.value) ||
      !object(envelope.value.recordSummaries)
    )
      return;
    // Incomplete selector JSON has nothing readable yet; do not rebuild calendar
    // scopes and rendered facts for every streamed prefix.
    const topics = sourceBoundRecordTopics(input);
    if (!topics) return;
    const summaries = envelope.value.recordSummaries;
    // A private Health Record Summary does not preview a routine dose list.
    const visibleTopics = omitRoutineMedication
      ? topics.filter(topic => topic.source.topic !== 'medications')
      : topics;
    const texts = visibleTopics.map(topic => {
      const text = renderRecordTopic(summaries[topic.id], topic);
      return text
        ? [text, ...topic.limitations].filter(Boolean).join('\n')
        : undefined;
    });
    const documents = renderDocumentSections(
      envelope.value.documentSummaries,
      sourceBoundRecordDocuments(input),
      maxSummaryCharacters,
    );
    if (!documents) return;
    for (const section of documents)
      texts.push(
        [section.summary, ...(section.uncertaintyNotes as string[])].join('\n'),
      );
    if (
      !texts.length ||
      texts.some(
        text =>
          !text ||
          text.length > maxSummaryCharacters ||
          !canPreviewDiseaseHypothesisSummary(text),
      )
    )
      return;
    // Match the saved report display for app-authored statistics only. Keep
    // text validation, exact source notes, and verbatim document excerpts.
    return texts
      .map((text, index) =>
        index < visibleTopics.length && text
          ? summaryProseForDisplay(text)
          : text,
      )
      .join('\n\n');
  } catch {
    return;
  }
}
