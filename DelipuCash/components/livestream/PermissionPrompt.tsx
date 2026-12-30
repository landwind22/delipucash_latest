import React, { memo } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Video, Mic, Image as ImageIcon, Check, XCircle, AlertCircle, ExternalLink, X } from 'lucide-react-native';
import { SPACING, TYPOGRAPHY, RADIUS, useTheme, withAlpha } from '@/utils/theme';
import { PrimaryButton } from '@/components/PrimaryButton';
import { FONT_SCALE, useResponsiveLayout } from '@/hooks/useResponsiveLayout';

export interface PermissionStatus {
  granted: boolean | null;
  canAskAgain: boolean;
}

export interface PermissionPromptProps {
  type: 'loading' | 'request';
  onRequestPermissions?: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
  isRequesting?: boolean;
  permissionStatuses?: {
    camera: PermissionStatus;
    microphone: PermissionStatus;
    mediaLibrary: PermissionStatus;
  };
  hasPermanentlyDenied?: boolean;
  loadingMessage?: string;
  title?: string;
  description?: string;
}

export const PermissionPrompt = memo<PermissionPromptProps>(({
  type,
  onRequestPermissions,
  onOpenSettings,
  onClose,
  isRequesting = false,
  permissionStatuses,
  hasPermanentlyDenied = false,
  loadingMessage = 'Initializing camera...',
  title = 'Camera Access Required',
  description = 'We need permissions to access your camera and microphone to enable recording.',
}) => {
  const { colors } = useTheme();
  const { responsiveValue, modalMaxWidth } = useResponsiveLayout();
  const iconSize = responsiveValue(50, 60, 70);
  const titleSize = responsiveValue(20, 24, 28);
  const descriptionSize = responsiveValue(14, 16, 18);

  if (type === 'loading') {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <View style={[styles.loadingContainer, { maxWidth: modalMaxWidth }]}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text
            allowFontScaling
            maxFontSizeMultiplier={FONT_SCALE.body}
            style={[
              styles.loadingText,
              {
                color: colors.textMuted,
                fontSize: descriptionSize,
              },
            ]}
          >
            {loadingMessage}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const someRequiredCanStillAsk = permissionStatuses ? (
    (!permissionStatuses.camera.granted && permissionStatuses.camera.canAskAgain) ||
    (!permissionStatuses.microphone.granted && permissionStatuses.microphone.canAskAgain)
  ) : false;

  const showGrantButton = !!onRequestPermissions && (!hasPermanentlyDenied || someRequiredCanStillAsk);
  const showSettingsButton = hasPermanentlyDenied && !!onOpenSettings;

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      {onClose && (
        <View style={styles.header}>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeButton}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <X size={24} color={colors.text} strokeWidth={2} />
          </TouchableOpacity>
        </View>
      )}
      <ScrollView
        contentContainerStyle={[styles.scrollContainer, { maxWidth: modalMaxWidth }]}
        showsVerticalScrollIndicator={false}
      >
        <View
          style={styles.iconsContainer}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View
            style={[
              styles.iconCircle,
              {
                width: iconSize,
                height: iconSize,
                borderRadius: iconSize / 2,
                backgroundColor: withAlpha(colors.primary, 0.1),
              },
            ]}
          >
            <Video size={iconSize * 0.5} color={colors.primary} />
          </View>
          <View
            style={[
              styles.iconCircle,
              {
                width: iconSize,
                height: iconSize,
                borderRadius: iconSize / 2,
                backgroundColor: withAlpha(colors.error, 0.1),
              },
            ]}
          >
            <Mic size={iconSize * 0.5} color={colors.error} />
          </View>
          <View
            style={[
              styles.iconCircle,
              {
                width: iconSize,
                height: iconSize,
                borderRadius: iconSize / 2,
                backgroundColor: withAlpha(colors.success, 0.1),
              },
            ]}
          >
            <ImageIcon size={iconSize * 0.5} color={colors.success} />
          </View>
        </View>

        <Text
          allowFontScaling
          maxFontSizeMultiplier={FONT_SCALE.heading}
          accessibilityRole="header"
          style={[
            styles.title,
            {
              color: colors.text,
              fontSize: titleSize,
            },
          ]}
        >
          {title}
        </Text>

        <Text
          allowFontScaling
          maxFontSizeMultiplier={FONT_SCALE.body}
          style={[
            styles.description,
            {
              color: colors.textMuted,
              fontSize: descriptionSize,
            },
          ]}
        >
          {description}
        </Text>

        <View style={styles.permissionList}>
          <PermissionItem
            icon={<Video size={20} color={colors.primary} />}
            label="Camera"
            description="Record videos"
            colors={colors}
            status={permissionStatuses?.camera}
          />
          <PermissionItem
            icon={<Mic size={20} color={colors.error} />}
            label="Microphone"
            description="Record audio"
            colors={colors}
            status={permissionStatuses?.microphone}
          />
          <PermissionItem
            icon={<ImageIcon size={20} color={colors.success} />}
            label="Media Library"
            description="Save copies to gallery (optional)"
            colors={colors}
            status={permissionStatuses?.mediaLibrary}
          />
        </View>

        {showGrantButton && (
          <PrimaryButton
            title={hasPermanentlyDenied ? 'Grant Remaining Permissions' : 'Grant Permissions'}
            onPress={onRequestPermissions!}
            loading={isRequesting}
            disabled={isRequesting}
            style={styles.button}
          />
        )}

        {showSettingsButton && (
          <>
            <Text
              allowFontScaling
              maxFontSizeMultiplier={FONT_SCALE.body}
              style={[styles.settingsHint, { color: colors.textMuted }]}
            >
              {someRequiredCanStillAsk
                ? 'Some permissions were permanently denied and need to be enabled in settings.'
                : 'Permissions were permanently denied. Please enable them in your device settings.'}
            </Text>
            <PrimaryButton
              title="Open Settings"
              onPress={onOpenSettings!}
              variant="outline"
              leftIcon={<ExternalLink size={18} color={colors.primaryAccent} />}
              style={showGrantButton ? { ...styles.button, ...styles.buttonSpacing } : styles.button}
            />
          </>
        )}

        {!showGrantButton && !showSettingsButton && onRequestPermissions && (
          <PrimaryButton
            title="Grant Permissions"
            onPress={onRequestPermissions}
            loading={isRequesting}
            disabled={isRequesting}
            style={styles.button}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
});

interface PermissionItemProps {
  icon: React.ReactNode;
  label: string;
  description: string;
  colors: ReturnType<typeof useTheme>['colors'];
  status?: PermissionStatus;
}

const PermissionItem = memo<PermissionItemProps>(({
  icon,
  label,
  description,
  colors,
  status,
}) => (
  <View style={styles.permissionItem}>
    <View
      style={[styles.permissionIcon, { backgroundColor: withAlpha(colors.border, 0.5) }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {icon}
    </View>
    <View style={styles.permissionText}>
      <Text
        allowFontScaling
        maxFontSizeMultiplier={FONT_SCALE.label}
        style={[styles.permissionLabel, { color: colors.text }]}
      >
        {label}
      </Text>
      <Text
        allowFontScaling
        maxFontSizeMultiplier={FONT_SCALE.body}
        style={[styles.permissionDesc, { color: colors.textMuted }]}
      >
        {description}
      </Text>
    </View>
    {status && status.granted !== null && (
      <View
        style={styles.statusBadge}
        accessibilityLabel={
          status.granted
            ? `${label} permission granted`
            : !status.canAskAgain
              ? `${label} permission blocked — open settings to enable`
              : `${label} permission denied`
        }
        accessibilityRole="text"
      >
        {status.granted ? (
          <Check size={18} color={colors.success} />
        ) : !status.canAskAgain ? (
          <XCircle size={18} color={colors.error} />
        ) : (
          <AlertCircle size={18} color={colors.warning} />
        )}
      </View>
    )}
  </View>
));

PermissionPrompt.displayName = 'PermissionPrompt';
PermissionItem.displayName = 'PermissionItem';

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
    paddingTop: SPACING.xs,
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingContainer: {
    flex: 1,
    width: '100%',
    alignSelf: 'center',
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING['2xl'],
  },
  scrollContainer: {
    flexGrow: 1,
    width: '100%',
    alignSelf: 'center',
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING['2xl'],
  },
  loadingText: {
    marginTop: SPACING.lg,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
  },
  iconsContainer: {
    flexDirection: 'row',
    marginBottom: SPACING['2xl'],
  },
  iconCircle: {
    justifyContent: 'center',
    alignItems: 'center',
    marginHorizontal: SPACING.sm,
  },
  title: {
    marginBottom: SPACING.md,
    textAlign: 'center',
    fontFamily: TYPOGRAPHY.fontFamily.bold,
  },
  description: {
    textAlign: 'center',
    marginBottom: SPACING['2xl'],
    lineHeight: 24,
    paddingHorizontal: SPACING.lg,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
  },
  permissionList: {
    width: '100%',
    marginBottom: SPACING['2xl'],
  },
  permissionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
  },
  permissionIcon: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.base,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACING.md,
  },
  permissionText: {
    flex: 1,
  },
  permissionLabel: {
    fontSize: TYPOGRAPHY.fontSize.lg,
    fontFamily: TYPOGRAPHY.fontFamily.medium,
  },
  permissionDesc: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    marginTop: 2,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
  },
  statusBadge: {
    marginLeft: SPACING.sm,
    justifyContent: 'center',
    alignItems: 'center',
  },
  settingsHint: {
    textAlign: 'center',
    fontSize: TYPOGRAPHY.fontSize.sm,
    marginBottom: SPACING.md,
    paddingHorizontal: SPACING.lg,
    lineHeight: 20,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
  },
  button: {
    width: '100%',
    maxWidth: 300,
  },
  buttonSpacing: {
    marginTop: SPACING.sm,
  },
});

export default PermissionPrompt;
