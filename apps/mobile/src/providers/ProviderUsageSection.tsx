import { ProviderSpendUnavailable } from './ProviderMonthlySpendLimit';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { appLocaleTag, formatDateTime, formatNumber, t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { ExternalLink } from '../layout/ExternalLink';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { providerSettingsStyles } from '../layout/providerSettingsPresentation';
import { providerUsageDashboards } from './apiKey/providerUsageDashboards';
import {
  currentProviderUsage,
  providerUsageNextExpiry,
  providerUsageMeters,
  type UsageMeter,
  type ProviderUsageOwner,
  type UsageProvider,
  type ProviderUsageSnapshot,
} from './providerUsage';

const headings = {
  fiveHour: 'provider.usage.fiveHour',
  weekly: 'provider.usage.weekly',
  billing: 'provider.usage.billing',
} as const;

const dashboardLabels = {
  usage: 'provider.usage.open',
  credits: 'provider.usage.openCredits',
  billing: 'provider.usage.openProviderBilling',
  promotionalCredits: 'provider.usage.openPromotionalCredits',
} as const;

const dashboardTestIDs = {
  usage: 'provider-usage-official',
  credits: 'provider-usage-official-credits',
  billing: 'provider-usage-provider-billing',
  promotionalCredits: 'provider-usage-official-credits',
} as const;

function amount(
  value: NonNullable<
    Extract<UsageMeter, { key: 'billing' }>['amounts']
  >['used'],
) {
  return value.currency
    ? new Intl.NumberFormat(appLocaleTag(), {
        style: 'currency',
        currency: value.currency,
      }).format(value.value)
    : t('provider.usage.credits', { value: formatNumber(value.value) });
}

function usageValue(row: UsageMeter) {
  if (row.key !== 'billing') {
    if (!row.value) return;
    return {
      label: t('provider.usage.percent', {
        value: formatNumber(row.value.remaining),
      }),
      percent: row.value.remaining,
      resetsAt: row.value.resetsAt,
    };
  }
  if (!row.amounts) return;
  const { used, maximum } = row.amounts;
  return {
    label: t('provider.usage.amountOf', {
      used: amount(used),
      maximum: amount(maximum),
    }),
    percent: (used.value / maximum.value) * 100,
    resetsAt: undefined,
  };
}

/** No credential lookup or network call lives in this connected-account panel.
 * Provider-reported monetary fields are supplied by the authorized reporting
 * panel or explicitly marked unavailable, never inferred from links. */
export function ProviderUsageSection({
  provider,
  currentOwner,
  snapshot,
  invalidatedAt,
  reportedUsage,
}: {
  readonly provider: UsageProvider;
  readonly currentOwner?: ProviderUsageOwner;
  readonly snapshot?: ProviderUsageSnapshot;
  readonly invalidatedAt?: number;
  readonly reportedUsage?: ReactNode;
}) {
  const [wake, setWake] = useState(0);
  const now = Date.now();
  const current = currentProviderUsage(
    provider,
    currentOwner,
    snapshot,
    now,
    invalidatedAt,
  );
  const state = current?.status;
  const next = providerUsageNextExpiry(current, now);
  // This timer only expires provider facts. No AppState listener, reload or authorization.
  useEffect(() => {
    if (next === undefined) return;
    const timer = setTimeout(
      () => setWake(value => value + 1),
      Math.min(2147483647, Math.max(1, next - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [next, wake]);
  return (
    <View style={styles.group} testID="provider-usage-section">
      <Text accessibilityRole="header" style={providerSettingsStyles.heading}>
        {t('provider.usage.title')}
      </Text>
      <View style={providerSettingsStyles.account} testID="provider-usage-card">
        {providerUsageMeters(
          provider,
          currentOwner,
          snapshot,
          now,
          invalidatedAt,
        ).map(row => {
          const heading = t(headings[row.key]);
          const visible = usageValue(row);
          const percent = visible?.percent;
          return (
            <View
              key={row.key}
              style={styles.meter}
              testID={`provider-usage-${row.key}`}
            >
              <Text>{heading}</Text>
              <Text style={providerSettingsStyles.detail}>
                {visible?.label ??
                  t(
                    state === 'loading'
                      ? 'provider.usage.loading'
                      : state === 'failed'
                        ? 'provider.usage.failed'
                        : 'provider.usage.unavailable',
                  )}
              </Text>
              {visible?.resetsAt ? (
                <Text style={providerSettingsStyles.detail}>
                  {t('provider.usage.reset', {
                    time: formatDateTime(visible.resetsAt),
                  })}
                </Text>
              ) : null}
              {percent === undefined ? null : (
                <View
                  accessible
                  accessibilityRole="progressbar"
                  accessibilityLabel={heading}
                  accessibilityValue={{
                    min: 0,
                    max: 100,
                    now: percent,
                    text: visible?.label,
                  }}
                  style={styles.track}
                >
                  <View style={[styles.fill, { width: `${percent}%` }]} />
                </View>
              )}
            </View>
          );
        })}
        {provider === 'chatgpt'
          ? reportedUsage
          : (reportedUsage ?? <ProviderSpendUnavailable />)}
        {/* Group dashboard links with zero extra gap so adjacent 44pt targets keep
            consistent vertical rhythm without shrinking touch targets. */}
        <View style={styles.links} testID="provider-usage-links">
          {providerUsageDashboards[provider].map(({ kind, url, brand }) => (
            <ExternalLink
              key={kind}
              url={url}
              label={
                kind === 'billing' || kind === 'promotionalCredits'
                  ? t(dashboardLabels[kind], { brand })
                  : t(dashboardLabels[kind])
              }
              hint={t('provider.usage.openHint')}
              testID={dashboardTestIDs[kind]}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: appSpacing.sm },
  meter: { gap: appSpacing.xs },
  links: { gap: appSpacing.none },
  track: {
    height: appSpacing.xs,
    backgroundColor: appColors.background,
    overflow: 'hidden',
    borderRadius: appSpacing.xs,
  },
  fill: { height: '100%', backgroundColor: appColors.secondary },
});
