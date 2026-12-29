// The user's accent color, from the system's settings, as the app's own.
import { accentColor, effect, setTheme } from "nsh";
import theme from "../../theme.json";

/** Black or white, whichever reads on `color`; white a little longer, as systems do. */
export function readableOn(color: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#000000" : "#ffffff";
}

export function followAccent() {
  effect(() => {
    const accent = accentColor();
    if (!accent) return setTheme(null);
    const own = { primary: accent, "primary-foreground": readableOn(accent), ring: accent };
    const { light, dark } = theme.cssVars;
    setTheme({ cssVars: { ...theme.cssVars, light: { ...light, ...own }, dark: { ...dark, ...own } } });
  });
}
