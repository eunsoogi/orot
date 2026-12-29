import { View } from 'react-native';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { ApiKeyVendorNotices } from '../../providers/apiKey/ApiKeyVendorNotices';
import type { DisclosureContent } from './disclosureContent';
import { InferenceDisclosurePreview } from './InferenceDisclosurePreview';
import { disclosureStyles as styles } from './InferenceDisclosureStyles';

function Fact({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}) {
  return (
    <Text style={styles.text}>
      {label}: {value}
    </Text>
  );
}

/** Everything the first item covers, with nothing folded. An addition starts with what
 * is new; every other consent starts with who receives which part. */
export function InferenceDisclosureFullText({
  content,
  title,
  request,
}: {
  readonly content: DisclosureContent;
  readonly title: string;
  readonly request?: OutboundProcessingRequest;
}) {
  const recipients = (
    <View style={[styles.card, styles.section]} key="recipients">
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {t('medicalAppointments.inferenceDisclosure.recipient')}
      </Text>
      {content.recipients.map(({ name, detail, model, parts }) => (
        <View key={`${name}:${model}`} testID="inference-disclosure-receives">
          <Text style={styles.value}>{name}</Text>
          {detail ? <Text style={styles.text}>{detail}</Text> : null}
          {model ? (
            <Fact
              label={t('medicalAppointments.inferenceDisclosure.selectedModel')}
              value={model}
            />
          ) : null}
          <Fact
            label={t('medicalAppointments.inferenceDisclosure.information')}
            value={parts.join(', ')}
          />
        </View>
      ))}
    </View>
  );
  const vendor = (
    <ApiKeyVendorNotices
      key="vendor"
      notices={content.vendorNotices}
      testID="inference-disclosure-vendor-notice"
    />
  );
  const information = (
    <View
      key="information"
      style={[styles.card, styles.section]}
      testID="inference-disclosure-scope"
    >
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {t('medicalAppointments.inferenceDisclosure.information')}
      </Text>
      {content.groups.map(({ id, title: name, line, texts }, row) => (
        <View
          key={`${row}:${id}`}
          style={styles.group}
          testID={`inference-disclosure-group-${id}`}
        >
          <Text accessibilityRole="header" style={styles.value}>
            {name}
          </Text>
          <Text style={styles.text}>{line}</Text>
          {texts
            .flatMap(text => text.split('\n'))
            .map((paragraph, index) => (
              <Text
                key={`${index}:${paragraph}`}
                style={styles.text}
                testID="inference-disclosure-paragraph"
              >
                {paragraph}
              </Text>
            ))}
        </View>
      ))}
    </View>
  );
  return (
    <View style={styles.fullText} testID="inference-disclosure-full-text">
      <View>
        <Text accessibilityRole="header" style={styles.fullTextTitle}>
          {title}
        </Text>
        {content.subtitle && content.subtitle !== title ? (
          <Text style={styles.text}>{content.subtitle}</Text>
        ) : null}
      </View>
      {content.addition
        ? [information, recipients, vendor]
        : [recipients, vendor, information]}
      {request ? (
        <View style={styles.section}>
          <Text style={styles.text}>{content.contentHint}</Text>
          <InferenceDisclosurePreview request={request} />
        </View>
      ) : null}
      <View style={[styles.card, styles.section]}>
        {content.notices.map(notice => (
          <Text key={notice} style={styles.text}>
            {notice}
          </Text>
        ))}
      </View>
    </View>
  );
}
