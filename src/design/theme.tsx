import React, { PropsWithChildren, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance, StyleSheet, useColorScheme } from 'react-native';

import { AppearanceChoice, loadAppearance, saveAppearance } from '../services/settings';
import { dark, light, Palette } from './tokens';

interface Theme {
  colors: Palette;
  dark: boolean;
  choice: AppearanceChoice;
  choose(choice: AppearanceChoice): void;
}

const ThemeContext = createContext<Theme | null>(null);

function apply(choice: AppearanceChoice): void {
  // The system is told as well, so that its dialogs, the keyboard and the
  // buttons of the navigation bar have the same look as the app.
  Appearance.setColorScheme(choice === 'system' ? 'unspecified' : choice);
}

export function ThemeProvider({ children }: PropsWithChildren) {
  const system = useColorScheme();
  const [choice, setChoice] = useState<AppearanceChoice>('system');
  useEffect(() => {
    let active = true;
    void loadAppearance().then((saved) => {
      if (!active || saved === 'system') return;
      setChoice(saved);
      apply(saved);
    });
    return () => {
      active = false;
    };
  }, []);
  const choose = useCallback((next: AppearanceChoice) => {
    setChoice(next);
    apply(next);
    void saveAppearance(next).catch(() => undefined);
  }, []);
  const isDark = choice === 'system' ? system === 'dark' : choice === 'dark';
  const value = useMemo<Theme>(
    () => ({ colors: isDark ? dark : light, dark: isDark, choice, choose }),
    [choice, choose, isDark],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('useTheme must be used inside ThemeProvider.');
  return theme;
}

/** Styles that depend on the colors. `make` has to be defined outside of the
 * component; each palette is turned into styles once. */
export function themedStyles<T extends StyleSheet.NamedStyles<T>>(make: (colors: Palette) => T): () => T {
  const made = new Map<Palette, T>();
  return function useStyles() {
    const { colors } = useTheme();
    let styles = made.get(colors);
    if (!styles) {
      styles = StyleSheet.create(make(colors));
      made.set(colors, styles);
    }
    return styles;
  };
}
