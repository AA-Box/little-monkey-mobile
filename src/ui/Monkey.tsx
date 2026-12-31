import React from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { useTheme } from '../design/theme';

const RATIO = 480 / 469;

/** The monkey in front of its coral circle. With `sitting` its feet hang over
 * whatever comes next. */
export function Monkey({ size, sitting = false }: { size: number; sitting?: boolean }) {
  const { colors } = useTheme();
  const circle = size * 0.96;
  return (
    <View pointerEvents="none" style={[styles.box, { width: size, height: size * RATIO }, sitting && { marginBottom: -size * 0.13, zIndex: 1 }]}>
      <View style={[styles.circle, { width: circle, height: circle, borderRadius: circle / 2, backgroundColor: colors.coral }]} />
      <Image accessible={false} source={require('../../assets/mascot.png')} style={{ width: size * 0.92, height: size * 0.92 * RATIO, marginTop: size * 0.08 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center' },
  circle: { position: 'absolute', top: 0 },
});
