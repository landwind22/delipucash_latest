import React, { memo } from 'react';
import {
  View,
  StyleSheet,
  Animated,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  RefreshCw,
  Zap,
  ZapOff,
  ZoomIn,
  ZoomOut,
  X,
  Settings,
} from 'lucide-react-native';
import { DARK_COLORS, SPACING, Z_INDEX } from '@/utils/theme';
import { CameraControlButton } from './CameraControlButton';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';

export interface CameraControlsProps {
  isFrontCamera: boolean;
  onToggleCamera: () => void;
  isTorchOn: boolean;
  onToggleTorch: () => void;
  zoomLevel: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onClose: () => void;
  onSettings?: () => void;
  fadeAnim?: Animated.Value;
  visible?: boolean;
  isRecording?: boolean;
  isConnecting?: boolean;
}

export const CameraControls = memo<CameraControlsProps>(({
  isFrontCamera,
  onToggleCamera,
  isTorchOn,
  onToggleTorch,
  zoomLevel,
  onZoomIn,
  onZoomOut,
  onClose,
  onSettings,
  fadeAnim,
  visible = true,
  isRecording = false,
  isConnecting = false,
}) => {
  const insets = useSafeAreaInsets();
  const { responsiveValue, contentPadding } = useResponsiveLayout();
  if (!visible) return null;

  const responsiveSize = responsiveValue(36, 44, 52);
  const buttonSize: 'small' | 'medium' | 'large' =
    responsiveSize <= 36 ? 'small' : responsiveSize <= 44 ? 'medium' : 'large';
  const iconSize = responsiveValue(20, 24, 28);

  const content = (
    <View
      pointerEvents="box-none"
      style={[
        styles.container,
        {
          paddingLeft: Math.max(contentPadding, insets.left + SPACING.sm),
          paddingRight: Math.max(contentPadding, insets.right + SPACING.sm),
        },
      ]}
    >
      <View style={styles.leftControls}>
        <CameraControlButton
          icon={<X size={iconSize} color="#FFFFFF" />}
          onPress={onClose}
          size={buttonSize}
          accessibilityLabel="Close camera"
        />
      </View>

      <View style={styles.rightControls}>
        <CameraControlButton
          icon={<RefreshCw size={iconSize} color="#FFFFFF" />}
          onPress={onToggleCamera}
          size={buttonSize}
          accessibilityLabel={isFrontCamera ? 'Switch to back camera' : 'Switch to front camera'}
          disabled={isRecording || isConnecting}
        />

        {!isFrontCamera && (
          <CameraControlButton
            icon={
              isTorchOn
                ? <Zap size={iconSize} color={DARK_COLORS.warning} />
                : <ZapOff size={iconSize} color="#FFFFFF" />
            }
            onPress={onToggleTorch}
            size={buttonSize}
            accessibilityLabel={isTorchOn ? 'Turn off flash' : 'Turn on flash'}
            style={styles.controlButton}
          />
        )}

        <CameraControlButton
          icon={<ZoomIn size={iconSize} color={zoomLevel >= 0.8 ? 'rgba(255,255,255,0.5)' : '#FFFFFF'} />}
          onPress={onZoomIn}
          size={buttonSize}
          accessibilityLabel="Zoom in"
          disabled={zoomLevel >= 0.8}
          style={styles.controlButton}
        />

        <CameraControlButton
          icon={<ZoomOut size={iconSize} color={zoomLevel <= 0 ? 'rgba(255,255,255,0.5)' : '#FFFFFF'} />}
          onPress={onZoomOut}
          size={buttonSize}
          accessibilityLabel="Zoom out"
          disabled={zoomLevel <= 0}
          style={styles.controlButton}
        />

        {onSettings && (
          <CameraControlButton
            icon={<Settings size={iconSize} color="#FFFFFF" />}
            onPress={onSettings}
            size={buttonSize}
            accessibilityLabel="Camera settings"
            style={styles.controlButton}
          />
        )}
      </View>
    </View>
  );

  if (fadeAnim) {
    return (
      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.animatedContainer,
          { top: insets.top + SPACING.sm, opacity: fadeAnim },
        ]}
      >
        {content}
      </Animated.View>
    );
  }

  return (
    <View pointerEvents="box-none" style={[styles.animatedContainer, { top: insets.top + SPACING.sm }]}>
      {content}
    </View>
  );
});

CameraControls.displayName = 'CameraControls';

const styles = StyleSheet.create({
  animatedContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: Z_INDEX.fixed,
  },
  container: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  leftControls: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rightControls: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  controlButton: {
    marginLeft: SPACING.md,
  },
});

export default CameraControls;
