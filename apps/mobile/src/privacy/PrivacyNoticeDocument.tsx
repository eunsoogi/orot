import { useState, type RefObject } from 'react';
import {
  Linking,
  Pressable,
  StyleSheet,
  View,
  type HostInstance,
} from 'react-native';
import { t } from '../i18n';
import type {
  PrivacyNoticeDocumentContent,
  PrivacyNoticeLink,
} from '../i18n/privacyNoticeTypes';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { DocumentText as Text } from '../layout/DocumentText';
import { settingsTextSurface } from '../routes/settingsListColors';

interface PrivacyNoticeDocumentProps {
  readonly document: PrivacyNoticeDocumentContent;
  /** Off where the screen itself already has the title of the document. */
  readonly titled?: boolean;
  /** The title, for a page that scrolls to it. */
  readonly headingRef?: RefObject<HostInstance | null>;
  /** The heading of one section, for a page that scrolls to it. */
  readonly sectionHeading?: {
    readonly id: string;
    readonly ref: RefObject<HostInstance | null>;
  };
  readonly testID?: string;
}

/**
 * Read-only renderer for privacy and international transfer notices.
 * Uses stacked cards instead of fixed multi-column tables so Dynamic Type 2x+
 * and narrow panes remain legible without clipping, and never renders consent controls.
 */
export function PrivacyNoticeDocument({
  document,
  titled = true,
  headingRef,
  sectionHeading,
  testID,
}: PrivacyNoticeDocumentProps) {
  const [failedLinkId, setFailedLinkId] = useState<string | null>(null);

  function openLink(link: PrivacyNoticeLink) {
    setFailedLinkId(null);
    return Linking.openURL(link.url).catch(() => setFailedLinkId(link.id));
  }

  return (
    <View style={styles.container} testID={testID}>
      <Text style={styles.body}>{document.draftStatus}</Text>
      {titled ? (
        <Text
          accessibilityRole="header"
          ref={headingRef}
          style={styles.documentTitle}
          testID={testID ? `${testID}-title` : undefined}
        >
          {document.title}
        </Text>
      ) : null}
      <Text style={styles.leadHighlight}>{document.localOnlyLead}</Text>
      <Text style={styles.body}>{document.unifiedConsentLead}</Text>
      {document.sections.map(section => (
        <View
          key={section.id}
          style={styles.section}
          testID={`${document.id}-section-${section.id}`}
        >
          <Text
            accessibilityRole="header"
            ref={
              section.id === sectionHeading?.id ? sectionHeading.ref : undefined
            }
            style={styles.sectionHeading}
            testID={`${document.id}-section-${section.id}-title`}
          >
            {section.heading}
          </Text>
          {section.paragraphs?.map((paragraph, index) => (
            <Text key={`${section.id}-p-${index}`} style={styles.body}>
              {paragraph}
            </Text>
          ))}
          {section.items?.length ? (
            <View style={styles.cardStack}>
              {section.items.map(item => (
                <View
                  key={item.id}
                  style={styles.itemCard}
                  testID={`${document.id}-item-${item.id}`}
                >
                  <Text style={styles.itemTitle}>{item.title}</Text>
                  <Text style={styles.body}>{item.summary}</Text>
                  {item.detail ? (
                    <Text style={styles.detail}>{item.detail}</Text>
                  ) : null}
                  {item.link ? (
                    <NoticeLinkButton
                      link={item.link}
                      failed={failedLinkId === item.link.id}
                      onOpen={openLink}
                    />
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
          {section.links?.map(link => (
            <NoticeLinkButton
              key={link.id}
              link={link}
              failed={failedLinkId === link.id}
              onOpen={openLink}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function NoticeLinkButton({
  link,
  failed,
  onOpen,
}: {
  readonly link: PrivacyNoticeLink;
  readonly failed: boolean;
  readonly onOpen: (link: PrivacyNoticeLink) => void;
}) {
  return (
    <View>
      <Pressable
        accessibilityLabel={link.label}
        accessibilityRole="link"
        onPress={() => onOpen(link)}
        style={({ pressed }) => [styles.link, pressed && styles.linkPressed]}
        testID={`privacy-notice-link-${link.id}`}
      >
        <Text style={styles.linkText}>{link.label}</Text>
      </Pressable>
      {failed ? (
        <Text
          accessibilityRole="alert"
          style={styles.error}
          testID={`privacy-notice-link-error-${link.id}`}
        >
          {t('unifiedConsent.linkOpenError')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...settingsTextSurface,
    gap: appSpacing.md,
  },
  documentTitle: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.body,
    fontWeight: '700',
  },
  leadHighlight: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
    fontWeight: '600',
  },
  section: {
    gap: appSpacing.sm,
    paddingTop: appSpacing.xs,
  },
  sectionHeading: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.callout,
    fontWeight: '600',
  },
  body: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  detail: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.subhead,
  },
  cardStack: {
    gap: appSpacing.sm,
  },
  itemCard: {
    backgroundColor: appColors.background,
    borderRadius: appRadii.md,
    gap: appSpacing.xs,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
  },
  itemTitle: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
    fontWeight: '600',
  },
  link: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    minHeight: 44,
  },
  linkPressed: {
    opacity: 0.6,
  },
  linkText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
    fontWeight: '600',
  },
  error: {
    color: appColors.danger,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.subhead,
  },
});
