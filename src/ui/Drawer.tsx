import React, { PropsWithChildren, ReactNode, useEffect, useMemo, useState } from 'react';
import { Animated, BackHandler, Easing, PanResponder, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { themedStyles } from '../design/theme';

const DECIDES_AFTER = 14;

/** The menu lies at the left, and the page slides aside to show it. */
export function Drawer({ open, onChange, menu, children }: PropsWithChildren<{
  open: boolean;
  onChange: (open: boolean) => void;
  menu: ReactNode;
}>) {
  const styles = useStyles();
  const { width: window } = useWindowDimensions();
  const width = Math.min(Math.round(window * 0.86), 360);
  const [progress] = useState(() => new Animated.Value(open ? 1 : 0));

  const settle = useMemo(
    () => (to: 0 | 1) =>
      Animated.timing(progress, { toValue: to, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(),
    [progress],
  );
  useEffect(() => settle(open ? 1 : 0), [open, settle]);

  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onChange(false);
      return true;
    });
    return () => subscription.remove();
  }, [onChange, open]);

  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, { dx, dy }) =>
          Math.abs(dx) > DECIDES_AFTER && Math.abs(dx) > Math.abs(dy) * 1.8 && (open ? dx < 0 : dx > 0),
        onPanResponderMove: (_event, { dx }) => progress.setValue(Math.min(1, Math.max(0, (open ? 1 : 0) + dx / width))),
        onPanResponderRelease: (_event, { dx, vx }) => {
          const next = Math.abs(vx) > 0.35 ? vx > 0 : (open ? 1 : 0) + dx / width > 0.5;
          settle(next ? 1 : 0);
          if (next !== open) onChange(next);
        },
        onPanResponderTerminate: () => settle(open ? 1 : 0),
      }),
    [onChange, open, progress, settle, width],
  );

  return (
    <View style={styles.host}>
      <View
        accessibilityElementsHidden={!open}
        aria-hidden={!open}
        importantForAccessibility={open ? 'yes' : 'no-hide-descendants'}
        pointerEvents={open ? 'auto' : 'none'}
        style={[styles.menu, { width }]}
      >
        {menu}
      </View>
      <Animated.View
        {...drag.panHandlers}
        style={[styles.page, { transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, width] }) }] }]}
      >
        <View
          accessibilityElementsHidden={open}
          aria-hidden={open}
          importantForAccessibility={open ? 'no-hide-descendants' : 'yes'}
          style={styles.fill}
        >
          {children}
        </View>
        <Animated.View pointerEvents={open ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, styles.shade, { opacity: progress }]}>
          <Pressable accessibilityLabel="Close menu" accessibilityRole="button" onPress={() => onChange(false)} style={styles.fill} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  host: { flex: 1, backgroundColor: colors.surface, overflow: 'hidden' },
  menu: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  page: { flex: 1, backgroundColor: colors.canvas },
  fill: { flex: 1 },
  shade: { backgroundColor: colors.overlay },
}));
