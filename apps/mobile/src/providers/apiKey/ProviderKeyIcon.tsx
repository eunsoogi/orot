import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';

/** The one provider tile icon. No vendor logos (user decision, #3359): the
 * section heading or row title names the provider. Decorative only. */
export function ProviderKeyIcon() {
  return <AppSymbol name="key.fill" color={appColors.primary} />;
}
