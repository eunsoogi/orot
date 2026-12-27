import type { ReactNode, Ref } from 'react';
import { Pressable, View, type HostInstance } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import {
  apiKeyNoticeLine,
  apiKeyNoticeStyles,
  ApiKeyVendorNotices,
} from '../../providers/apiKey/ApiKeyVendorNotices';
import { disclosureNoticeLine, type DisclosureGroup } from './disclosureGroups';
import { disclosureStyles as styles } from './InferenceDisclosureStyles';

export interface FoldState {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly ref?: Ref<HostInstance>;
}
type FoldOf = (id: string) => FoldState;

/** One button that opens its full text in place, below itself. The text stays outside
 * the button, so VoiceOver reads the short name first and then each paragraph. */
function Fold({
  state,
  label,
  testID,
  header,
  children,
}: {
  readonly state: FoldState;
  readonly label: string;
  readonly testID: string;
  readonly header: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ expanded: state.expanded }}
        onPress={state.onToggle}
        ref={state.ref}
        style={styles.foldHeader}
        testID={testID}
      >
        {header}
      </Pressable>
      {state.expanded ? <View style={styles.foldTexts}>{children}</View> : null}
    </>
  );
}

const chevron = (expanded: boolean) => (
  <AppSymbol
    name={expanded ? 'chevron.down' : 'chevron.right'}
    size={16}
    color={appColors.secondary}
  />
);

/** One row for each group of information that this consent sends. */
export function InferenceDisclosureGroups({
  groups,
  fold,
}: {
  readonly groups: readonly DisclosureGroup[];
  readonly fold: FoldOf;
}) {
  return (
    <View>
      <Text style={styles.label}>
        {t('medicalAppointments.inferenceDisclosure.information')}
      </Text>
      <View style={styles.card} testID="inference-disclosure-scope">
        {groups.map(({ id, title, line, texts }) => {
          const state = fold(id);
          const header = (
            <>
              <View style={styles.foldLine}>
                <Text style={styles.foldTitle}>{title}</Text>
                {texts.length ? chevron(state.expanded) : null}
              </View>
              <Text style={styles.foldSummary}>{line}</Text>
            </>
          );
          const testID = `inference-disclosure-group-${id}`;
          // VoiceOver pauses between the sentences that the screen puts on their own lines.
          const label = `${title}, ${line.replaceAll('\n', '. ')}`;
          // Without a full text behind it a row is plain text, not a button that does nothing.
          if (!texts.length)
            return (
              <View
                accessible
                accessibilityLabel={label}
                key={id}
                style={styles.foldHeader}
                testID={testID}
              >
                {header}
              </View>
            );
          return (
            <View key={id}>
              <Fold header={header} label={label} state={state} testID={testID}>
                {texts
                  .flatMap(text => text.split('\n'))
                  .map((paragraph, index) => (
                    <Text
                      key={`${index}:${paragraph}`}
                      style={styles.value}
                      testID="inference-disclosure-paragraph"
                    >
                      {paragraph}
                    </Text>
                  ))}
              </Fold>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** Vendor cautions keep their warning look; the line itself carries the warning. */
export function InferenceDisclosureVendorNotices({
  notices,
  fold,
}: {
  readonly notices: readonly string[] | undefined;
  readonly fold: FoldOf;
}) {
  const testID = 'inference-disclosure-vendor-notice';
  return (notices ?? []).map(notice => {
    const line = apiKeyNoticeLine(notice);
    if (!line)
      return (
        <ApiKeyVendorNotices key={notice} notices={[notice]} testID={testID} />
      );
    const state = fold(notice);
    return (
      <View
        key={notice}
        style={[apiKeyNoticeStyles.box, styles.vendorFold]}
        testID={testID}
      >
        <Fold
          header={
            <View style={styles.foldLine}>
              <AppSymbol
                name="exclamationmark.triangle.fill"
                color={appColors.warning}
              />
              <Text style={styles.vendorLine}>{line}</Text>
              {chevron(state.expanded)}
            </View>
          }
          label={`${t('apiKeyProvider.noticeLabel')}, ${line}`}
          state={state}
          testID="inference-disclosure-vendor-line"
        >
          <Text style={styles.vendorText}>{notice}</Text>
        </Fold>
      </View>
    );
  });
}

/** Standing notices of a settings consent: how long it lasts and where it ends. */
export function InferenceDisclosureNotices({
  notice,
  fold,
}: {
  readonly notice: string;
  readonly fold: FoldOf;
}) {
  return notice.split('\n').map(text => {
    const line = disclosureNoticeLine(text);
    if (!line)
      return (
        <Text key={text} style={styles.noticeBody}>
          {text}
        </Text>
      );
    const state = fold(text);
    return (
      <View key={text}>
        <Fold
          header={
            <View style={styles.foldLine}>
              <Text style={styles.noticeLine}>{line}</Text>
              {chevron(state.expanded)}
            </View>
          }
          label={line}
          state={state}
          testID="inference-disclosure-notice-line"
        >
          <Text style={styles.noticeBody}>{text}</Text>
        </Fold>
      </View>
    );
  });
}
