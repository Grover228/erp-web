import { useEffect, useLayoutEffect, useState } from "react";

export const THEME_STORAGE_KEY = "erp:theme";
export type ErpThemePreference = "light" | "dark" | "system";

export function parseThemePreference(value: string | null): ErpThemePreference {
  return value === "dark" || value === "system" ? value : "light";
}

export function resolveErpTheme(preference: ErpThemePreference, systemDark: boolean): "light" | "dark" {
  return preference === "system" ? (systemDark ? "dark" : "light") : preference;
}

function loadPreference(): ErpThemePreference {
  try { return parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY)); }
  catch { return "light"; }
}

function applyTheme(preference: ErpThemePreference) {
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.erpTheme = resolveErpTheme(preference, dark);
}

// The ERP entrypoint alone imports this module. Do this before React mounts,
// so a returning dark-mode user never sees a light ERP frame.
if (typeof window !== "undefined") applyTheme(loadPreference());

export function useErpTheme() {
  const [preference, setPreference] = useState<ErpThemePreference>(loadPreference);
  useLayoutEffect(() => { applyTheme(preference); }, [preference]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = () => applyTheme(preference);
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) setPreference(parseThemePreference(event.newValue));
    };
    media.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [preference]);
  const chooseTheme = (next: ErpThemePreference) => {
    try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* session-only preference */ }
    setPreference(next);
  };
  return { preference, chooseTheme };
}
