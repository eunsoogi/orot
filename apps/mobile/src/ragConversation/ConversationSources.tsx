import { useId, useMemo } from 'react';
import { Linking } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  ConversationCitationList,
  ConversationSourcePill,
} from './ConversationSourcePill';
import { isSafeEuropePmcArticleUrl } from '../aiFeatures/integration/articleLinks';
import { styles } from './ConversationScreen.styles';
import { PublicWebSourceLinks } from '../externalMedicalEvidence/PublicWebSourceLinks';
import { t } from '../i18n';
import type { SavedArchivedCitation } from './savedArchivedCitations';
import {
  citationPresentation,
  liveCitationGroups,
  type LiveCitationPresentation,
} from './conversationCitationPresentation';

const archiveLabels = {
  personal_record: 'ragConversation.sourceKind.healthRecord',
  reviewed_memory: 'ragConversation.tool.sourceKind.reviewedMemory',
  generated_artifact: 'ragConversation.sourceKind.previousAiOutput',
  external_medical: 'externalMedicalEvidence.source.literatureFallbackTitle',
  public_web: 'ragConversation.archivedCitation.publicWeb',
} as const;

/** Archived source names, all distinct, from saved data only. Sources that
 * share a name are told apart by their saved date, then by a number that no
 * other shown name (a saved title included) already uses. */
export function archivedCaptions(
  citations: readonly SavedArchivedCitation[],
): readonly string[] {
  const names = citations.map(c => c.title ?? t(archiveLabels[c.kind]));
  const shared = names.map((name, at) =>
    names.some((other, index) => index !== at && other === name),
  );
  // A name no other source shares is shown as saved.
  const saved = new Set(names.filter((_, at) => !shared[at]));
  const labels = names.map((name, at) =>
    shared[at] && citations[at]!.date ? `${name} ${citations[at]!.date}` : name,
  );
  const kept = labels.map(
    (label, at) =>
      !shared[at] ||
      (!saved.has(label) &&
        labels.every((other, index) => index === at || other !== label)),
  );
  const taken = new Set(labels.filter((_, at) => kept[at]));
  return labels.map((label, at) => {
    if (kept[at]) return label;
    let number = at + 1;
    while (taken.has(`${label} ${number}`)) number += 1;
    taken.add(`${label} ${number}`);
    return `${label} ${number}`;
  });
}

export function ConversationSources({
  references,
  testIDPrefix,
  citationTestIDs,
  onOpenSource,
  onLinkError,
  archived,
  controlsDisabled = false,
  describeLive,
  wrap = false,
}: {
  readonly testIDPrefix?: string;
  readonly citationTestIDs?: readonly string[];
  readonly describeLive?: (
    reference: EvidenceReference,
    index: number,
  ) => LiveCitationPresentation;
  readonly references: readonly EvidenceReference[];
  readonly onOpenSource: (reference: EvidenceReference) => void;
  readonly onLinkError: () => void;
  /** Disable this report's controls without changing its source authority. */
  readonly controlsDisabled?: boolean;
  /** Lay the same source controls out as wrapping, multi-line pills (a
   * report's reading layout) instead of a one-line horizontal strip. Only the
   * layout changes: captions, names, roles and press targets are identical. */
  readonly wrap?: boolean;
  readonly archived?: {
    readonly citations: readonly SavedArchivedCitation[];
    readonly open: (citation: SavedArchivedCitation) => void;
  };
}) {
  const instanceId = useId();
  // Scope repeated citations to their owning answer/section, never to translated labels.
  const identity = testIDPrefix ?? `rag-source-${instanceId}`;
  const live = useMemo(() => liveCitationGroups(references), [references]);
  const count = archived?.citations.length ?? live.count;
  const archivedCitations = archived?.citations;
  // Cache only presentation from the single shipped language catalog.
  // Presses always use the current authority.
  const captions = useMemo(
    () => (archivedCitations ? archivedCaptions(archivedCitations) : []),
    [archivedCitations],
  );
  const presentation = useMemo(() => {
    const shown = new Map<number, LiveCitationPresentation | undefined>();
    return (index: number) => {
      const reference = references[index];
      if (reference && !shown.has(index)) {
        const stock = citationPresentation(reference);
        shown.set(index, stock && (describeLive?.(reference, index) ?? stock));
      }
      return shown.get(index);
    };
  }, [describeLive, references]);
  const linkStyle = wrap
    ? [styles.source, styles.wrappedSource]
    : styles.source;
  return (
    <ConversationCitationList
      count={count}
      wrap={wrap}
      controlsDisabled={controlsDisabled}
    >
      {visibleCount =>
        archived
          ? archived.citations.slice(0, visibleCount).map((citation, index) => {
              const caption = captions[index]!;
              return (
                <ConversationSourcePill
                  key={index}
                  testID={
                    citationTestIDs?.[index] ?? `${identity}-citation-${index}`
                  }
                  caption={caption}
                  label={caption}
                  icon={
                    citation.kind === 'public_web'
                      ? 'globe'
                      : citation.kind === 'external_medical'
                        ? 'book'
                        : 'doc.text'
                  }
                  disabled={controlsDisabled}
                  wrapCaption={wrap}
                  onPress={() => {
                    if (!controlsDisabled) archived.open(citation);
                  }}
                />
              );
            })
          : live.groups
              .filter(group => group.start < visibleCount)
              .map(({ reference, index, start }) => {
                const text = presentation(index);
                if (!text)
                  return (
                    <PublicWebSourceLinks
                      key={`${reference.evidenceId}:${index}`}
                      reference={reference}
                      linkStyle={linkStyle}
                      textStyle={styles.sourceText}
                      onLinkError={onLinkError}
                      disabled={controlsDisabled}
                      wrapTitle={wrap}
                      visibleCount={visibleCount - start}
                    />
                  );
                return (
                  <ConversationSourcePill
                    key={`${reference.sourceId}:${reference.evidenceId}:${index}`}
                    testID={
                      citationTestIDs?.[index] ??
                      text.testID ??
                      `${identity}-citation-${index}`
                    }
                    label={text.label}
                    hint={text.hint}
                    caption={text.caption}
                    icon={
                      reference.sourceKind === 'external_medical'
                        ? 'book'
                        : 'doc.text'
                    }
                    disabled={controlsDisabled}
                    wrapCaption={wrap}
                    onPress={() => {
                      if (controlsDisabled) return;
                      if (reference.sourceKind !== 'external_medical') {
                        onOpenSource(reference);
                        return;
                      }
                      const locator = reference.locator as Record<
                        string,
                        unknown
                      > | null;
                      const url =
                        typeof locator?.originalUrl === 'string'
                          ? locator.originalUrl
                          : '';
                      if (!isSafeEuropePmcArticleUrl(url)) {
                        onLinkError();
                        return;
                      }
                      Linking.openURL(url).catch(onLinkError);
                    }}
                  />
                );
              })
      }
    </ConversationCitationList>
  );
}
