import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { spacing } from '../design/tokens';

function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const moves = Platform.OS === 'ios';
    const shown = Keyboard.addListener(moves ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true));
    const hidden = Keyboard.addListener(moves ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return visible;
}

/** The room below something that stands at the bottom edge. The app draws
 * behind the navigation bar, so this has to keep clear of it; an open keyboard
 * covers the bar, and then only a small gap is left. */
export function useBottomSpace(gap: number = spacing.md): number {
  const insets = useSafeAreaInsets();
  return useKeyboardVisible() ? spacing.sm : Math.max(insets.bottom + spacing.xs, gap);
}

/** The room at both sides: the margin, plus a camera cutout or a side bar. */
export function useSideSpace(margin: number = spacing.lg): { paddingLeft: number; paddingRight: number } {
  const insets = useSafeAreaInsets();
  return { paddingLeft: insets.left + margin, paddingRight: insets.right + margin };
}
