import * as ExpoHaptics from 'expo-haptics';
import { useAppSettingsStore } from '@/store/AppSettingsStore';

export { ImpactFeedbackStyle, NotificationFeedbackType } from 'expo-haptics';

export async function impactAsync(
  style: ExpoHaptics.ImpactFeedbackStyle = ExpoHaptics.ImpactFeedbackStyle.Medium,
): Promise<void> {
  if (useAppSettingsStore.getState().hapticFeedbackEnabled) {
    try {
      await ExpoHaptics.impactAsync(style);
    } catch {
      // Haptics unavailable on simulator or restricted hardware.
    }
  }
}

export async function notificationAsync(
  type: ExpoHaptics.NotificationFeedbackType = ExpoHaptics.NotificationFeedbackType.Success,
): Promise<void> {
  if (useAppSettingsStore.getState().hapticFeedbackEnabled) {
    try {
      await ExpoHaptics.notificationAsync(type);
    } catch {
      // Haptics unavailable on simulator or restricted hardware.
    }
  }
}

export async function selectionAsync(): Promise<void> {
  if (useAppSettingsStore.getState().hapticFeedbackEnabled) {
    try {
      await ExpoHaptics.selectionAsync();
    } catch {
      // Haptics unavailable on simulator or restricted hardware.
    }
  }
}
