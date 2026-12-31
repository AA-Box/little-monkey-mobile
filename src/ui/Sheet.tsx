import React, { PropsWithChildren, useEffect, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { themedStyles } from '../design/theme';
import { fonts, maximumContentWidth, radius, spacing } from '../design/tokens';

/** Comes up from the bottom edge, behind the navigation bar. */
export function Sheet({ visible, title, onClose, children }: PropsWithChildren<{
  visible: boolean;
  title: string;
  onClose: () => void;
}>) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const [progress] = useState(() => new Animated.Value(0));
  if (visible && !mounted) setMounted(true);
  useEffect(() => {
    Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: visible ? 240 : 170,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
  }, [progress, visible]);
  if (!mounted) return null;
  return (
    <Modal animationType="none" navigationBarTranslucent onRequestClose={onClose} statusBarTranslucent transparent visible>
      <Animated.View style={[StyleSheet.absoluteFill, styles.overlay, { opacity: progress }]}>
        <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={styles.fill} />
      </Animated.View>
      <View pointerEvents="box-none" style={styles.bottom}>
        <Animated.View
          style={[
            styles.sheet,
            { paddingBottom: insets.bottom + spacing.lg },
            { transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [480, 0] }) }] },
          ]}
        >
          <View style={styles.handle} />
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles((colors) => ({
  fill: { flex: 1 },
  overlay: { backgroundColor: colors.overlay },
  bottom: { flex: 1, justifyContent: 'flex-end' },
  sheet: { width: '100%', maxWidth: maximumContentWidth, alignSelf: 'center', gap: spacing.md, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.canvas, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong },
  title: { color: colors.ink, fontFamily: fonts.bold, fontSize: 19, lineHeight: 26 },
}));
