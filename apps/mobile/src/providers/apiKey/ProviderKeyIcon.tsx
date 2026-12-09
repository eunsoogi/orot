import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';

/** The one provider tile icon. No vendor logos (user decision, #3359): the
 * section heading or row title names the provider. Decorative only.
 *
 * It also marks subscription rows (ChatGPT sign-in), not only API keys, so it
 * is the tile for every provider account despite living under `apiKey/`.
 * The symbol keeps the fixed tile size on Dynamic Type: it carries no text,
 * and the tile frame in `providerSettingsStyles.icon` is fixed as well. */
export function ProviderKeyIcon() {
  return <AppSymbol name="key.fill" color={appColors.primary} />;
}
