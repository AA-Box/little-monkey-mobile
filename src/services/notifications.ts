import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { ApprovalRequest, RunSummary } from '../domain/types';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function askForPermission(): Promise<boolean> {
  // In Expo 57, reading the settings on iOS blocks the queue that files and the
  // keychain use as well, until iOS answers. That can take minutes. Asking does
  // not block, and iOS shows the question only once.
  if (Platform.OS !== 'ios' && (await Notifications.getPermissionsAsync()).granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

export async function configureLocalNotifications(): Promise<boolean> {
  if (!(await askForPermission())) return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('little-monkey-events', {
      name: 'Node activity',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 180, 120, 180],
      lightColor: '#4DA3FF',
    });
  }
  return true;
}

export async function notifyApprovalWaiting(approval: ApprovalRequest): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Approval waiting',
      body: approval.title,
      data: { kind: 'approval', runId: approval.runId, requestId: approval.requestId },
    },
    trigger: null,
  });
}

export async function notifyRunCompleted(run: RunSummary): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: {
      title: run.status === 'completed' ? 'Task completed' : 'Task needs attention',
      body: `${run.kind} · ${run.status.replace('_', ' ')}`,
      data: { kind: 'run', runId: run.runId },
    },
    trigger: null,
  });
}

export interface PushRegistration {
  state: 'ready' | 'unsupported' | 'not-configured' | 'denied';
  token?: string;
  detail: string;
}

export interface PushRegistrationAdapter {
  register(): Promise<PushRegistration>;
}

export class ExpoPushRegistrationAdapter implements PushRegistrationAdapter {
  async register(): Promise<PushRegistration> {
    if (!Device.isDevice) {
      return { state: 'unsupported', detail: 'Push tokens require a physical device.' };
    }
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (typeof projectId !== 'string' || projectId.length === 0) {
      return {
        state: 'not-configured',
        detail: 'Set an EAS project ID and platform push credentials before registering.',
      };
    }
    const granted = await configureLocalNotifications();
    if (!granted) {
      return { state: 'denied', detail: 'Notification permission was denied.' };
    }
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return {
      state: 'ready',
      token: token.data,
      detail: 'Token created. The paired node must register and deliver to it.',
    };
  }
}
