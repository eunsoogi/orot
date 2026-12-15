import { medicalDocumentEvidenceContent } from '@orot/rag';
import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { ownsCanonicalDocumentPromptEvidence } from './canonicalDocumentPromptEvidence';
import { selectedDailyDocumentQuotes } from './dailyReportDocumentQuoteStage';
import { stable } from './stableEvidenceReference';

type Range = { readonly start: number; readonly end: number };
type Window = Range & { readonly text: string };

// Same UTF-16, exact-text bounds as the existing owned document quote stage.
const WINDOW_CODE_UNITS = 160;
const MAX_WINDOWS_PER_PAGE = 8;

/** Keep complete original lines and account for every UTF-16 code unit, even
 * if a whole line cannot fit or the authorized number of windows is spent. */
export function documentPageWindowPlan(text: string, maxWindows: number) {
  if (
    !Number.isSafeInteger(maxWindows) ||
    maxWindows < 1 ||
    maxWindows > MAX_WINDOWS_PER_PAGE
  )
    return;
  const windows: Window[] = [];
  const unreflected: Range[] = [];
  let pending: Range | undefined;
  const omit = (range: Range) => {
    const last = unreflected.at(-1);
    if (last?.end === range.start)
      unreflected[unreflected.length - 1] = {
        start: last.start,
        end: range.end,
      };
    else unreflected.push(range);
  };
  const flush = () => {
    const range = pending;
    pending = undefined;
    if (!range) return;
    if (windows.length >= maxWindows) {
      omit(range);
      return;
    }
    // Reuse the same range validation that checks source offsets, surrogate
    // boundaries, whitespace, and length before model-selected quotes ship.
    const selected = selectedDailyDocumentQuotes(
      {
        text: '',
        finishReason: 'complete',
        toolCalls: [],
        structuredOutput: { ranges: [range] },
      },
      text,
    );
    if (selected?.[0] !== undefined)
      windows.push({ ...range, text: selected[0] });
    else omit(range);
  };

  for (const line of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    if (!line[0].length) continue;
    const start = line.index;
    const end = start + line[0].length;
    if (pending && end - pending.start > WINDOW_CODE_UNITS) flush();
    if (end - start > WINDOW_CODE_UNITS) omit({ start, end });
    else pending = { start: pending?.start ?? start, end };
  }
  flush();
  return { windows, unreflected };
}

/** Resolve only an already authorized local document alias. Keep the full
 * original reference separate: this plan alone does not mint a citation or
 * mark its page fully read. Recheck the owner again at eventual dispatch. */
export async function planOwnedConversationDocumentWindows(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
  maxWindows: number,
  signal: AbortSignal,
): Promise<
  | {
      readonly original: EvidenceReference;
      readonly windows: readonly Window[];
      readonly unreflected: readonly Range[];
    }
  | undefined
> {
  if (signal.aborted || !ownsCanonicalDocumentPromptEvidence(registry, item))
    return;
  const original = registry.resolve(item);
  if (original?.sourceKind !== 'personal_record') return;
  const result = await registry.readSource(item, signal);
  if (
    signal.aborted ||
    result.status !== 'available' ||
    result.document.sourceKind !== 'personal_record'
  )
    return;
  const span = result.document.records.filter(
    row =>
      row.kind === 'evidence_span' &&
      row.record.id === original.evidenceId &&
      row.record.sourceRecordId === original.sourceId,
  );
  const parent = result.document.records.filter(
    row =>
      row.kind === 'source_record' &&
      row.record.id === original.sourceId &&
      row.record.sourceKind === 'medical_document',
  );
  const row = span[0];
  const document = parent[0];
  if (
    span.length !== 1 ||
    parent.length !== 1 ||
    row?.kind !== 'evidence_span' ||
    document?.kind !== 'source_record'
  )
    return;
  const { locator, text } = row.record;
  const currentContent = medicalDocumentEvidenceContent(row.record, {
    ...(document.record.title ? { title: document.record.title } : {}),
    ingestedAt: document.record.ingestedAt,
  });
  if (
    registry.redactText(currentContent) !== item.content ||
    locator?.kind !== 'document_range' ||
    stable(locator) !== stable(original.locator) ||
    !Number.isSafeInteger(locator.pageNumber) ||
    locator.pageNumber < 1 ||
    !Number.isSafeInteger(locator.startOffset) ||
    locator.startOffset < 0 ||
    !Number.isSafeInteger(locator.endOffset) ||
    locator.endOffset - locator.startOffset !== text.length
  )
    return;
  const plan = documentPageWindowPlan(text, maxWindows);
  if (
    !plan ||
    !(await registry.revalidateEvidence([item], signal)) ||
    signal.aborted ||
    result.retainedSourceCurrent?.() === false
  )
    return;

  // Convert exact raw page-local UTF-16 ranges only after the original locator
  // and bytes were checked. The original source remains independently openable.
  const { startOffset } = locator;
  const absolute = <T extends Range>(range: T) => ({
    ...range,
    start: startOffset + range.start,
    end: startOffset + range.end,
  });
  return {
    original,
    // Registry redaction is required separately for each complete-line window.
    // Offsets still name the exact original UTF-16 range, not redacted text.
    windows: plan.windows.map(range => ({
      ...absolute(range),
      text: registry.redactText(range.text),
    })),
    unreflected: plan.unreflected.map(absolute),
  };
}
