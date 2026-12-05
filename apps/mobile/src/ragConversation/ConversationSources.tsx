import { useId, useMemo, useState } from 'react';
import { Linking, Pressable } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { AppText as Text } from '../layout/AppText';
import {
  ConversationCitationStrip,
  ConversationSourcePill,
} from './ConversationSourcePill';
import { isSafeEuropePmcArticleUrl } from '../aiFeatures/integration/articleLinks';
import { styles } from './ConversationScreen.styles';
import { isPublicWebReference } from '../externalMedicalEvidence/publicWebSources';
import { PublicWebSourceLinks } from '../externalMedicalEvidence/PublicWebSourceLinks';
import { t } from '../i18n';
import type { SavedArchivedCitation } from './savedArchivedCitations';

/** Project only static chip text; URLs, action handlers and their ownership are resolved at press time. */
function citationPresentation(reference: EvidenceReference) {
  if (isPublicWebReference(reference)) return undefined;
  const external = reference.sourceKind === 'external_medical';
  const locator = reference.locator as Record<string, unknown> | null;
  const title = external
    ? typeof locator?.title === 'string'
      ? locator.title
      : t('externalMedicalEvidence.source.literatureFallbackTitle')
    : reference.sourceKind === 'reviewed_memory'
      ? t('ragConversation.tool.sourceKind.reviewedMemory')
      : reference.sourceKind === 'generated_artifact'
        ? t('ragConversation.sourceKind.previousAiOutput')
        : t('ragConversation.sourceKind.healthRecord');
  const date = reference.effectiveTime?.slice(0, 10);
  const retrievedAt =
    typeof locator?.retrievedAt === 'string'
      ? locator.retrievedAt.slice(0, 10)
      : undefined;
  const provenance = external
    ? `${t('externalMedicalEvidence.source.provenance')}${retrievedAt ? t('externalMedicalEvidence.source.retrievedAtInline', { date: retrievedAt }) : ''}`
    : undefined;
  return {
    caption: external
      ? `${t('externalMedicalEvidence.source.providerCompact')}${retrievedAt ? t('externalMedicalEvidence.source.retrievedAtInline', { date: retrievedAt }) : ''}`
      : title + (date ? ` · ${date}` : ''),
    label: t('ragConversation.conversation.linkEvidenceSource', {
      title,
      provenance: provenance ? ` · ${provenance}` : '',
      date: date ? ` · ${date}` : '',
    }),
    hint: external ? t('externalMedicalEvidence.source.openHint') : undefined,
  };
}

const archiveLabels = {
  personal_record: 'ragConversation.sourceKind.healthRecord',
  reviewed_memory: 'ragConversation.tool.sourceKind.reviewedMemory',
  generated_artifact: 'ragConversation.sourceKind.previousAiOutput',
  external_medical: 'externalMedicalEvidence.source.literatureFallbackTitle',
  public_web: 'ragConversation.archivedCitation.publicWeb',
} as const;

/** An archived source's name. Untitled sources of one kind are told apart
 * by their saved date, then by position when they still share a name. */
export function archivedCaption(
  citations: readonly SavedArchivedCitation[],
  index: number,
) {
  const name = (citation: SavedArchivedCitation) =>
    citation.title ?? t(archiveLabels[citation.kind]);
  const shared = (label: (citation: SavedArchivedCitation) => string) =>
    citations.some(
      (other, at) => at !== index && label(other) === label(citations[index]!),
    );
  if (!shared(name)) return name(citations[index]!);
  const dated = (citation: SavedArchivedCitation) =>
    name(citation) + (citation.date ? ` · ${citation.date}` : '');
  return shared(dated)
    ? `${dated(citations[index]!)} ${index + 1}`
    : dated(citations[index]!);
}

/** Compact citations retain access to every actual source and its external provenance. */
export function ConversationSources({
  references,
  testIDPrefix,
  onOpenSource,
  onLinkError,
  archived,
  controlsDisabled = false,
}: {
  readonly testIDPrefix?: string;
  readonly references: readonly EvidenceReference[];
  readonly onOpenSource: (reference: EvidenceReference) => void;
  readonly onLinkError: () => void;
  /** Disable this report's controls without changing its source authority. */
  readonly controlsDisabled?: boolean;
  readonly archived?: {
    readonly citations: readonly SavedArchivedCitation[];
    readonly open: (citation: SavedArchivedCitation) => void;
  };
}) {
  const instanceId = useId();
  // Scope repeated citations to their owning answer/section, never to translated labels.
  const identity = testIDPrefix ?? `rag-source-${instanceId}`;
  const [expanded, setExpanded] = useState(false);
  // Stream previews reuse immutable settled references; do not reformat their labels.
  // Only the fixed Korean UI catalog is used. No action or authorization is cached.
  const visible = useMemo(
    () =>
      (expanded ? references : references.slice(0, 2)).map(reference => ({
        reference,
        text: citationPresentation(reference),
      })),
    [expanded, references],
  );
  // An empty scroll view still creates a flex gap below the message or progress text.
  const count = archived?.citations.length ?? references.length;
  if (!count) return null;
  return (
    <ConversationCitationStrip>
      {archived
        ? (expanded ? archived.citations : archived.citations.slice(0, 2)).map(
            (citation, index) => {
              const caption = archivedCaption(archived.citations, index);
              return (
                <ConversationSourcePill
                  key={index}
                  testID={`${identity}-citation-${index}`}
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
                  onPress={() => {
                    if (!controlsDisabled) archived.open(citation);
                  }}
                />
              );
            },
          )
        : visible.map(({ reference, text }, index) => {
            if (!text)
              return (
                <PublicWebSourceLinks
                  key={`${reference.evidenceId}:${index}`}
                  reference={reference}
                  linkStyle={styles.source}
                  textStyle={styles.sourceText}
                  onLinkError={onLinkError}
                  disabled={controlsDisabled}
                />
              );
            return (
              <ConversationSourcePill
                key={`${reference.sourceId}:${reference.evidenceId}:${index}`}
                testID={`${identity}-citation-${index}`}
                label={text.label}
                hint={text.hint}
                caption={text.caption}
                icon={
                  reference.sourceKind === 'external_medical'
                    ? 'book'
                    : 'doc.text'
                }
                disabled={controlsDisabled}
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
          })}
      {!expanded && count > 2 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('ragConversation.conversation.moreEvidence', {
            count: count - 2,
          })}
          disabled={controlsDisabled}
          accessibilityState={{ disabled: controlsDisabled }}
          onPress={() => {
            if (!controlsDisabled) setExpanded(true);
          }}
          style={styles.source}
        >
          <Text style={styles.sourceText}>+{count - 2}</Text>
        </Pressable>
      ) : null}
    </ConversationCitationStrip>
  );
}
