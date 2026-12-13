import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'snapcast_theme';

function isValidTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

function getSystemTheme(): Theme {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function readCachedTheme(): Theme | null {
  try {
    const cached = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isValidTheme(cached) ? cached : null;
  } catch {
    return null;
  }
}

function writeCachedTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or private mode errors
  }
}

export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

export function initTheme(): Theme {
  const initial = readCachedTheme() ?? getSystemTheme();
  applyTheme(initial);
  return initial;
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(() => initTheme());

  useEffect(() => {
    let active = true;
    const hasExtensionStorage = typeof chrome !== 'undefined' && !!chrome.storage?.local;

    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string
    ) => {
      if (area !== 'local' || !changes[THEME_STORAGE_KEY]) return;
      const next = changes[THEME_STORAGE_KEY].newValue;
      if (isValidTheme(next)) {
        writeCachedTheme(next);
        applyTheme(next);
        setThemeState(next);
      }
    };

    if (hasExtensionStorage) {
      chrome.storage.onChanged.addListener(handleStorageChange);
      void chrome.storage.local
        .get(THEME_STORAGE_KEY)
        .then((res) => {
          if (!active) return;
          const saved = res[THEME_STORAGE_KEY];
          if (isValidTheme(saved)) {
            writeCachedTheme(saved);
            applyTheme(saved);
            setThemeState(saved);
          }
        })
        .catch(() => {});
    }

    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const handleMediaChange = (event: MediaQueryListEvent) => {
      if (readCachedTheme() !== null) return;
      const next: Theme = event.matches ? 'dark' : 'light';
      applyTheme(next);
      setThemeState(next);
    };
    media?.addEventListener('change', handleMediaChange);

    return () => {
      active = false;
      if (hasExtensionStorage) {
        chrome.storage.onChanged.removeListener(handleStorageChange);
      }
      media?.removeEventListener('change', handleMediaChange);
    };
  }, []);

  const setTheme = useCallback((next: Theme) => {
    writeCachedTheme(next);
    applyTheme(next);
    setThemeState(next);
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      void chrome.storage.local.set({ [THEME_STORAGE_KEY]: next }).catch(() => {});
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  return { theme, setTheme, toggleTheme };
}
