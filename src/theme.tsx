import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { ThemeContext, type Theme } from './theme-core';

const STORAGE_KEY = 'krk-transit-theme';
const LIGHT_MODE = '(prefers-color-scheme: light)';

function readSystemTheme(): Theme {
  return window.matchMedia?.(LIGHT_MODE).matches ? 'light' : 'dark';
}

function subscribeToSystemTheme(onChange: () => void) {
  const media = window.matchMedia?.(LIGHT_MODE);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

function readStoredTheme(): Theme | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : null;
  } catch {
    return null;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(readStoredTheme);
  const systemTheme = useSyncExternalStore(subscribeToSystemTheme, readSystemTheme);
  const theme = preference ?? systemTheme;
  const toggleTheme = useCallback(() => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setPreference(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The switch still works when browser storage is unavailable.
    }
  }, [theme]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content', theme === 'light' ? '#f3f6fb' : '#030712',
    );
  }, [theme]);

  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
