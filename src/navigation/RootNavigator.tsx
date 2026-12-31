import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useMemo } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { useTheme } from '../design/theme';
import { ActivityScreen } from '../screens/ActivityScreen';
import { CapturesScreen, CaptureStart } from '../screens/CapturesScreen';
import { ChatScreen } from '../screens/chat/ChatScreen';
import { RunScreen } from '../screens/RunScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { WelcomeScreen } from '../screens/WelcomeScreen';
import { WorkflowsScreen } from '../screens/WorkflowsScreen';
import { useApp } from '../state/AppProvider';

export type RootStack = {
  /** The time tells two requests for the same chat apart. */
  Chat: { sessionId: string; askedAtMs: number } | undefined;
  Activity: undefined;
  Run: { runId: string };
  Workflows: undefined;
  Captures: { start?: CaptureStart } | undefined;
  Settings: undefined;
};

const Stack = createNativeStackNavigator<RootStack>();

export function RootNavigator() {
  const { snapshot, loading } = useApp();
  const { colors, dark } = useTheme();
  const theme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: { ...base.colors, primary: colors.coral, background: colors.canvas, card: colors.canvas, text: colors.ink, border: colors.line },
    };
  }, [colors, dark]);
  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.canvas }}>
        <ActivityIndicator color={colors.muted} />
      </View>
    );
  }
  if (!snapshot.profile) return <WelcomeScreen />;
  return (
    <NavigationContainer theme={theme}>
      <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}>
        <Stack.Screen component={ChatScreen} name="Chat" />
        <Stack.Screen component={ActivityScreen} name="Activity" />
        <Stack.Screen component={RunScreen} name="Run" />
        <Stack.Screen component={WorkflowsScreen} name="Workflows" />
        <Stack.Screen component={CapturesScreen} name="Captures" />
        <Stack.Screen component={SettingsScreen} name="Settings" />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
