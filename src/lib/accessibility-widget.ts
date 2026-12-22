import { SITE_CONFIG } from "@/lib/constants";
import type { Locale } from "@/i18n/config";

/** Vee's accessibility toolbar. The site key is public, not a secret. */
export const ACCESSIBILITY_WIDGET_SRC = "https://vee-crm.com/js/";

/** Toolbar language per site language. Vee has no Turkish or Chinese, and falls back to Hebrew. */
const WIDGET_LANGUAGE: Record<Locale, string> = {
  en: "EN",
  he: "HE",
  ru: "RU",
  fr: "FR",
  de: "DE",
  zh: "EN",
  tr: "EN",
};

/**
 * Inline script that sets window.args, which Vee reads when it starts. The
 * values are the ones in the embed code from the Vee account, plus the toolbar
 * language and the link to our accessibility statement.
 *
 * Unlike the cookie banner this loads on every page: people need it in the
 * request form too, and the script sends Vee these settings only, never the
 * page's address or content (checked in v2.4.2).
 */
export function accessibilityWidgetSettings(locale: Locale): string {
  const args = {
    sitekey: "3170a1b79a0bc960d7a1b663e9f9d615",
    language: WIDGET_LANGUAGE[locale],
    accessibility_policy: `${SITE_CONFIG.url}/${locale}/accessibility`,
    primary_color: "#177fab",
    keyboard_shortcut: true,
    position: "Left",
    icon_vertical_position: "bottom",
    icon_offset_top: 100,
    icon_offset_bottom: 0,
    button_size: 34,
    icon_vertical_position_mobile: "bottom",
    icon_offset_top_mobile: 100,
    icon_offset_bottom_mobile: 0,
    button_size_mobile: 30,
  };
  return `window.args=${JSON.stringify(args)}`;
}
