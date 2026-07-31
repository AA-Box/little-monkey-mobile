import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, NavigationContainer } from '@react-navigation/native';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Camera, House, ListChecks, MessageCircle, Settings } from 'lucide-react-native';

import { colors, typography } from '../design/tokens';
import { CaptureScreen } from '../screens/CaptureScreen';
import { ChatScreen } from '../screens/ChatScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { PairingScreen } from '../screens/PairingScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { TasksScreen } from '../screens/TasksScreen';
import { useApp } from '../state/AppProvider';

export type RootTabs = {
  Home: undefined;
  Chat: undefined;
  Tasks: undefined;
  Capture: undefined;
  Settings: undefined;
};

const Tabs = createBottomTabNavigator<RootTabs>();

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.primary,
    background: colors.canvas,
    card: colors.surface,
    text: colors.text,
    border: colors.border,
    notification: colors.warning,
  },
};

export function MobileNavigator() {
  const { snapshot, loading, error, clearError } = useApp();
  if (loading) {
    return <View style={styles.loading}><ActivityIndicator color={colors.primary} size="large" /><Text style={styles.loadingText}>Opening encrypted controller state…</Text></View>;
  }
  if (!snapshot.profile) return <PairingScreen />;
  const approvalBadge = snapshot.approvals.filter((item) => item.state === 'pending').length;
  const queueBadge = snapshot.queue.length;
  return (
    <NavigationContainer theme={theme}>
      {error ? (
        <View accessibilityRole="alert" style={styles.globalError}>
          <Text onPress={clearError} style={styles.globalErrorText}>{error} · Tap to dismiss</Text>
        </View>
      ) : null}
      <Tabs.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.textMuted,
          tabBarStyle: styles.tabBar,
          tabBarLabelStyle: styles.tabLabel,
          tabBarIcon: ({ color, size }) => {
            if (route.name === 'Home') return <House color={color} size={size} />;
            if (route.name === 'Chat') return <MessageCircle color={color} size={size} />;
            if (route.name === 'Tasks') return <ListChecks color={color} size={size} />;
            if (route.name === 'Capture') return <Camera color={color} size={size} />;
            return <Settings color={color} size={size} />;
          },
        })}
      >
        <Tabs.Screen name="Home" component={HomeScreen} />
        <Tabs.Screen name="Chat" component={ChatScreen} />
        <Tabs.Screen
          name="Tasks"
          component={TasksScreen}
          options={approvalBadge > 0 ? { tabBarBadge: approvalBadge } : {}}
        />
        <Tabs.Screen
          name="Capture"
          component={CaptureScreen}
          options={queueBadge > 0 ? { tabBarBadge: queueBadge } : {}}
        />
        <Tabs.Screen name="Settings" component={SettingsScreen} />
      </Tabs.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, backgroundColor: colors.canvas },
  loadingText: { color: colors.textMuted, fontFamily: typography.regular, fontSize: 15 },
  globalError: { backgroundColor: colors.dangerMuted, borderBottomWidth: 1, borderBottomColor: colors.danger, paddingHorizontal: 16, paddingVertical: 10 },
  globalErrorText: { color: colors.text, fontFamily: typography.bold, fontSize: 13, textAlign: 'center' },
  tabBar: { height: 68, paddingTop: 6, paddingBottom: 8, backgroundColor: colors.surface, borderTopColor: colors.border },
  tabLabel: { fontFamily: typography.bold, fontSize: 11 },
});
