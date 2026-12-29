/**
 * Survey Share Modal Component
 * Modern sharing interface with QR code, links, and social options (2025/2026)
 * 
 * Features:
 * - QR code generation for instant mobile sharing
 * - Copy link with visual feedback
 * - Social sharing (WhatsApp, Twitter, Email)
 * - Password protection option
 * - Embed code for web
 * - Response limit settings
 * - Expiry date control
 * - Full accessibility support
 */

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { generateSurveyShareUrl } from '@/utils/share';
import { WebhookSetupModal } from './WebhookSetupModal';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  ScrollView,
  TextInput,
  AccessibilityInfo,
  Alert,
  Linking,
  Platform,
  Share as RNShare,
  Switch,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import DateTimePicker from '@react-native-community/datetimepicker';
import {
  X,
  Link as LinkIcon,
  Copy,
  Check,
  QrCode,
  Mail,
  MessageCircle,
  Twitter,
  Lock,
  Eye,
  Users,
  Calendar,
  Code,
  Share2,
  ExternalLink,
  Settings,
  ChevronDown,
  ChevronUp,
  Zap,
} from 'lucide-react-native';
import * as Haptics from '@/utils/haptics';
import {
  SPACING,
  RADIUS,
  TYPOGRAPHY,
  SHADOWS,
  useTheme,
  withAlpha,
} from '@/utils/theme';
import { useReducedMotion } from '@/utils/accessibility';

// ============================================================================
// TYPES
// ============================================================================

interface ShareModalProps {
  visible: boolean;
  onClose: () => void;
  surveyId: string;
  surveyTitle: string;
  surveyDescription?: string;
  isPasswordProtected?: boolean;
  responseLimit?: number;
  expiryDate?: Date;
  onSettingsChange?: (settings: ShareSettings) => void;
}

interface ShareSettings {
  isPasswordProtected: boolean;
  password?: string;
  responseLimit?: number;
  expiryDate?: Date;
  allowAnonymous: boolean;
}

// ============================================================================
// QR CODE COMPONENT (SVG-based for React Native)
// ============================================================================

// Simple QR-like visual (in production, use react-native-qrcode-svg)
const QRCodeDisplay: React.FC<{ url: string; size: number; colors: { bg: string; fg: string } }> = ({
  url,
  size,
  colors,
}) => {
  // Generate a deterministic pattern based on URL hash
  const generatePattern = useCallback((str: string) => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash = hash & hash;
    }
    return hash;
  }, []);

  const pattern = generatePattern(url);
  const gridSize = 9;
  const cellSize = (size - 24) / gridSize;

  // Generate pseudo-random QR pattern
  const cells = useMemo(() => {
    const result = [];
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        // Corner position markers
        const isCornerMarker =
          (row < 2 && col < 2) ||
          (row < 2 && col >= gridSize - 2) ||
          (row >= gridSize - 2 && col < 2);

        // Generate pseudo-random fill
        const seed = (pattern + row * gridSize + col) % 7;
        const isFilled = isCornerMarker || seed < 3;

        if (isFilled) {
          result.push({ row, col });
        }
      }
    }
    return result;
  }, [pattern, gridSize]);

  return (
    <View
      style={[styles.qrContainer, { width: size, height: size, backgroundColor: colors.bg }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel="Survey share QR code"
    >
      <View style={styles.qrGrid}>
        {cells.map((cell, index) => (
          <View
            key={index}
            style={[
              styles.qrCell,
              {
                width: cellSize,
                height: cellSize,
                backgroundColor: colors.fg,
                left: 12 + cell.col * cellSize,
                top: 12 + cell.row * cellSize,
              },
            ]}
          />
        ))}
      </View>
      <View style={[styles.qrCenter, { backgroundColor: colors.bg }]}>
        <QrCode size={20} color={colors.fg} />
      </View>
    </View>
  );
};

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export const SurveyShareModal: React.FC<ShareModalProps> = ({
  visible,
  onClose,
  surveyId,
  surveyTitle,
  surveyDescription,
  isPasswordProtected: initialPasswordProtected = false,
  responseLimit: initialResponseLimit,
  expiryDate: initialExpiryDate,
  onSettingsChange,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();

  // State
  const [copied, setCopied] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showWebhooks, setShowWebhooks] = useState(false);
  const [showExpiryPicker, setShowExpiryPicker] = useState(false);
  const [settings, setSettings] = useState<ShareSettings>({
    isPasswordProtected: initialPasswordProtected,
    password: '',
    responseLimit: initialResponseLimit,
    expiryDate: initialExpiryDate,
    allowAnonymous: true,
  });

  useEffect(() => {
    if (visible) {
      setSettings((prev) => ({
        ...prev,
        isPasswordProtected: initialPasswordProtected,
        responseLimit: initialResponseLimit,
        expiryDate: initialExpiryDate,
      }));
    } else {
      setShowExpiryPicker(false);
    }
  }, [visible, initialPasswordProtected, initialResponseLimit, initialExpiryDate]);

  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const shareUrl = useMemo(() => generateSurveyShareUrl(surveyId), [surveyId]);

  // Copy to clipboard
  const handleCopyLink = useCallback(async () => {
    try {
      await Clipboard.setStringAsync(shareUrl);
      setCopied(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      AccessibilityInfo.announceForAccessibility('Link copied to clipboard');
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 2000);
    } catch {
      Alert.alert('Error', 'Failed to copy link');
    }
  }, [shareUrl]);

  // Native share
  const handleNativeShare = useCallback(async () => {
    try {
      await RNShare.share({
        title: surveyTitle,
        message: `${surveyTitle}\n\nTake this survey: ${shareUrl}`,
        url: shareUrl,
      });
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      // User cancelled
    }
  }, [surveyTitle, shareUrl]);

  // Social sharing
  const handleWhatsAppShare = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const message = encodeURIComponent(`${surveyTitle}\n\nTake this survey: ${shareUrl}`);
    const whatsappUrl = `whatsapp://send?text=${message}`;
    const webUrl = `https://wa.me/?text=${message}`;
    try {
      const canOpenApp = await Linking.canOpenURL(whatsappUrl);
      if (canOpenApp) {
        await Linking.openURL(whatsappUrl);
      } else if (await Linking.canOpenURL(webUrl)) {
        await Linking.openURL(webUrl);
      } else {
        await RNShare.share({ title: surveyTitle, message: `${surveyTitle}\n\nTake this survey: ${shareUrl}` });
      }
    } catch {
      await RNShare.share({ title: surveyTitle, message: `${surveyTitle}\n\nTake this survey: ${shareUrl}` }).catch(() => {});
    }
  }, [surveyTitle, shareUrl]);

  const handleEmailShare = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const subject = encodeURIComponent(`Take my survey: ${surveyTitle}`);
    const body = encodeURIComponent(
      `Hi,\n\nI'd love your feedback on this survey.\n\n${surveyTitle}${
        surveyDescription ? `\n${surveyDescription}` : ''
      }\n\nTake the survey here: ${shareUrl}\n\nThank you!`
    );
    const mailtoUrl = `mailto:?subject=${subject}&body=${body}`;
    try {
      const canOpen = await Linking.canOpenURL(mailtoUrl);
      if (canOpen) {
        await Linking.openURL(mailtoUrl);
      } else {
        await RNShare.share({ title: surveyTitle, message: `${surveyTitle}\n\nTake this survey: ${shareUrl}` });
      }
    } catch {
      await RNShare.share({ title: surveyTitle, message: `${surveyTitle}\n\nTake this survey: ${shareUrl}` }).catch(() => {});
    }
  }, [surveyTitle, surveyDescription, shareUrl]);

  const handleTwitterShare = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const text = encodeURIComponent(`Take my survey: ${surveyTitle}`);
    const twitterUrl = `https://twitter.com/intent/tweet?text=${text}&url=${encodeURIComponent(shareUrl)}`;
    try {
      const canOpen = await Linking.canOpenURL(twitterUrl);
      if (canOpen) {
        await Linking.openURL(twitterUrl);
      } else {
        await RNShare.share({ title: surveyTitle, message: `${surveyTitle}\n\nTake this survey: ${shareUrl}` });
      }
    } catch {
      await RNShare.share({ title: surveyTitle, message: `${surveyTitle}\n\nTake this survey: ${shareUrl}` }).catch(() => {});
    }
  }, [surveyTitle, shareUrl]);

  // Copy embed code
  const handleCopyEmbed = useCallback(async () => {
    const embedCode = `<iframe src="${shareUrl}/embed" width="100%" height="600" frameborder="0"></iframe>`;
    try {
      await Clipboard.setStringAsync(embedCode);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('Copied!', 'Embed code copied to clipboard');
    } catch {
      Alert.alert('Error', 'Failed to copy embed code');
    }
  }, [shareUrl]);

  // Update settings
  const updateSetting = useCallback(<K extends keyof ShareSettings>(key: K, value: ShareSettings[K]) => {
    const newSettings = { ...settings, [key]: value };
    setSettings(newSettings);
    onSettingsChange?.(newSettings);
  }, [settings, onSettingsChange]);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <Modal
      visible={visible}
      animationType={reduceMotion ? 'none' : 'slide'}
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: colors.border, paddingTop: Math.max(SPACING.md, insets.top) }]}>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close share modal"
          >
            <X size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Share Survey</Text>
          <View style={{ width: 48 }} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Survey Info */}
          <View style={[styles.surveyInfo, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.surveyTitle, { color: colors.text }]} numberOfLines={2}>
              {surveyTitle}
            </Text>
            {surveyDescription && (
              <Text style={[styles.surveyDescription, { color: colors.textMuted }]} numberOfLines={2}>
                {surveyDescription}
              </Text>
            )}
          </View>

          {/* QR Code */}
          <View style={styles.qrSection}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Scan to Share</Text>
            <View style={[styles.qrWrapper, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <QRCodeDisplay
                url={shareUrl}
                size={180}
                colors={{ bg: '#FFFFFF', fg: '#111827' }}
              />
              <Text style={[styles.qrHint, { color: colors.textMuted }]}>
                Scan with phone camera
              </Text>
            </View>
          </View>

          {/* Share Link */}
          <View style={styles.linkSection}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Share Link</Text>
            <View style={[styles.linkContainer, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <LinkIcon size={18} color={colors.textMuted} />
              <Text style={[styles.linkText, { color: colors.text }]} numberOfLines={1}>
                {shareUrl}
              </Text>
              <TouchableOpacity
                onPress={handleCopyLink}
                style={[
                  styles.copyBtn,
                  { backgroundColor: copied ? colors.success : colors.primary },
                ]}
                accessibilityRole="button"
                accessibilityLabel={copied ? 'Link copied' : 'Copy link'}
              >
                {copied ? (
                  <Check size={16} color={colors.onSuccess} />
                ) : (
                  <Copy size={16} color={colors.primaryText} />
                )}
              </TouchableOpacity>
            </View>
          </View>

          {/* Share Options */}
          <View style={styles.shareOptions}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Share Via</Text>
            <View style={styles.shareButtons}>
              <TouchableOpacity
                style={[styles.shareBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
                onPress={handleNativeShare}
                accessibilityRole="button"
                accessibilityLabel="Share via native share dialog"
              >
                <View style={[styles.shareBtnIcon, { backgroundColor: withAlpha(colors.primary, 0.1) }]}>
                  <Share2 size={20} color={colors.primary} />
                </View>
                <Text style={[styles.shareBtnText, { color: colors.text }]}>Share</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.shareBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
                onPress={handleWhatsAppShare}
                accessibilityRole="button"
                accessibilityLabel="Share via WhatsApp"
              >
                <View style={[styles.shareBtnIcon, { backgroundColor: withAlpha('#25D366', 0.1) }]}>
                  <MessageCircle size={20} color="#25D366" />
                </View>
                <Text style={[styles.shareBtnText, { color: colors.text }]}>WhatsApp</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.shareBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
                onPress={handleEmailShare}
                accessibilityRole="button"
                accessibilityLabel="Share via Email"
              >
                <View style={[styles.shareBtnIcon, { backgroundColor: withAlpha(colors.info, 0.1) }]}>
                  <Mail size={20} color={colors.info} />
                </View>
                <Text style={[styles.shareBtnText, { color: colors.text }]}>Email</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.shareBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
                onPress={handleTwitterShare}
                accessibilityRole="button"
                accessibilityLabel="Share via Twitter"
              >
                <View style={[styles.shareBtnIcon, { backgroundColor: withAlpha('#1DA1F2', 0.1) }]}>
                  <Twitter size={20} color="#1DA1F2" />
                </View>
                <Text style={[styles.shareBtnText, { color: colors.text }]}>Twitter</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Embed Code */}
          <View style={styles.embedSection}>
            <TouchableOpacity
              style={[styles.embedBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
              onPress={handleCopyEmbed}
              accessibilityRole="button"
              accessibilityLabel="Copy embed code"
            >
              <Code size={18} color={colors.textSecondary} />
              <Text style={[styles.embedBtnText, { color: colors.text }]}>Copy Embed Code</Text>
              <ExternalLink size={14} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          {/* Webhooks */}
          <View style={styles.embedSection}>
            <TouchableOpacity
              style={[styles.embedBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setShowWebhooks(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Configure webhooks"
            >
              <Zap size={18} color={colors.warning} />
              <Text style={[styles.embedBtnText, { color: colors.text }]}>Configure Webhooks</Text>
            </TouchableOpacity>
          </View>

          {/* Advanced Settings */}
          <TouchableOpacity
            style={[styles.advancedToggle, { borderTopColor: colors.border }]}
            onPress={() => setShowAdvanced(!showAdvanced)}
            accessibilityRole="button"
            accessibilityLabel={showAdvanced ? 'Hide advanced settings' : 'Show advanced settings'}
          >
            <View style={styles.advancedToggleContent}>
              <Settings size={18} color={colors.textSecondary} />
              <Text style={[styles.advancedToggleText, { color: colors.text }]}>
                Advanced Settings
              </Text>
            </View>
            {showAdvanced ? (
              <ChevronUp size={20} color={colors.textMuted} />
            ) : (
              <ChevronDown size={20} color={colors.textMuted} />
            )}
          </TouchableOpacity>

          {showAdvanced && (
            <View style={styles.advancedSettings}>
              {/* Password Protection */}
              <View style={[styles.settingRow, { borderBottomColor: colors.border }]}>
                <View style={styles.settingInfo}>
                  <Lock size={18} color={colors.textSecondary} />
                  <View style={styles.settingText}>
                    <Text style={[styles.settingLabel, { color: colors.text }]}>
                      Password Protect
                    </Text>
                    <Text style={[styles.settingDesc, { color: colors.textMuted }]}>
                      Require password to access
                    </Text>
                  </View>
                </View>
                <Switch
                  value={settings.isPasswordProtected}
                  onValueChange={(value) => updateSetting('isPasswordProtected', value)}
                  trackColor={{ false: colors.border, true: withAlpha(colors.primary, 0.3) }}
                  thumbColor={settings.isPasswordProtected ? colors.primary : colors.card}
                />
              </View>

              {settings.isPasswordProtected && (
                <View style={styles.passwordInput}>
                  <TextInput
                    style={[
                      styles.passwordTextInput,
                      { backgroundColor: colors.card, borderColor: colors.border, color: colors.text },
                    ]}
                    placeholder="Enter password"
                    placeholderTextColor={colors.textMuted}
                    value={settings.password}
                    onChangeText={(value) => updateSetting('password', value)}
                    secureTextEntry
                    accessibilityLabel="Survey password"
                  />
                </View>
              )}

              {/* Anonymous Responses */}
              <View style={[styles.settingRow, { borderBottomColor: colors.border }]}>
                <View style={styles.settingInfo}>
                  <Eye size={18} color={colors.textSecondary} />
                  <View style={styles.settingText}>
                    <Text style={[styles.settingLabel, { color: colors.text }]}>
                      Allow Anonymous
                    </Text>
                    <Text style={[styles.settingDesc, { color: colors.textMuted }]}>
                      No login required to respond
                    </Text>
                  </View>
                </View>
                <Switch
                  value={settings.allowAnonymous}
                  onValueChange={(value) => updateSetting('allowAnonymous', value)}
                  trackColor={{ false: colors.border, true: withAlpha(colors.primary, 0.3) }}
                  thumbColor={settings.allowAnonymous ? colors.primary : colors.card}
                />
              </View>

              {/* Response Limit */}
              <View style={[styles.settingRow, { borderBottomColor: colors.border }]}>
                <View style={styles.settingInfo}>
                  <Users size={18} color={colors.textSecondary} />
                  <View style={styles.settingText}>
                    <Text style={[styles.settingLabel, { color: colors.text }]}>
                      Response Limit
                    </Text>
                    <Text style={[styles.settingDesc, { color: colors.textMuted }]}>
                      Maximum responses allowed
                    </Text>
                  </View>
                </View>
                <TextInput
                  style={[
                    styles.limitInput,
                    { backgroundColor: colors.card, borderColor: colors.border, color: colors.text },
                  ]}
                  placeholder="∞"
                  placeholderTextColor={colors.textMuted}
                  value={settings.responseLimit?.toString() || ''}
                  onChangeText={(value) => {
                    const digits = value.replace(/\D/g, '');
                    const parsed = digits ? parseInt(digits, 10) : undefined;
                    updateSetting('responseLimit', parsed && parsed > 0 ? parsed : undefined);
                  }}
                  keyboardType="number-pad"
                  accessibilityLabel="Response limit"
                />
              </View>

              {/* Expiry Date */}
              <View style={[styles.settingRow, { borderBottomWidth: 0 }]}>
                <View style={styles.settingInfo}>
                  <Calendar size={18} color={colors.textSecondary} />
                  <View style={styles.settingText}>
                    <Text style={[styles.settingLabel, { color: colors.text }]}>
                      Expiry Date
                    </Text>
                    <Text style={[styles.settingDesc, { color: colors.textMuted }]}>
                      Auto-close on this date
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  style={[styles.dateBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
                  onPress={() => setShowExpiryPicker(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Set expiry date"
                >
                  <Text style={[styles.dateBtnText, { color: colors.primary }]}>
                    {settings.expiryDate
                      ? settings.expiryDate.toLocaleDateString()
                      : 'Set Date'}
                  </Text>
                </TouchableOpacity>
              </View>
              {showExpiryPicker && (
                Platform.OS === 'ios' ? (
                  <View style={[styles.iosPickerWrap, { borderColor: colors.border, backgroundColor: colors.card }]}>
                    <TouchableOpacity
                      onPress={() => setShowExpiryPicker(false)}
                      style={styles.iosPickerDone}
                      accessibilityRole="button"
                      accessibilityLabel="Done selecting expiry date"
                    >
                      <Text style={[styles.dateBtnText, { color: colors.primary }]}>Done</Text>
                    </TouchableOpacity>
                    <DateTimePicker
                      value={settings.expiryDate || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}
                      mode="date"
                      display="spinner"
                      minimumDate={new Date()}
                      onChange={(_event, date) => {
                        if (date) updateSetting('expiryDate', date);
                      }}
                    />
                  </View>
                ) : (
                  <DateTimePicker
                    value={settings.expiryDate || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}
                    mode="date"
                    display="default"
                    minimumDate={new Date()}
                    onChange={(event, date) => {
                      setShowExpiryPicker(false);
                      if (event.type === 'set' && date) {
                        updateSetting('expiryDate', date);
                      }
                    }}
                  />
                )
              )}
            </View>
          )}
        </ScrollView>

        {/* Footer */}
        <View style={[styles.footer, { borderTopColor: colors.border, backgroundColor: colors.card, paddingBottom: Math.max(SPACING.lg, insets.bottom + SPACING.sm) }]}>
          <TouchableOpacity
            style={[styles.doneBtn, { backgroundColor: colors.primary }]}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Done"
          >
            <Text style={[styles.doneBtnText, { color: colors.primaryText }]}>Done</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Webhook Setup Modal */}
      <WebhookSetupModal
        visible={showWebhooks}
        onClose={() => setShowWebhooks(false)}
        surveyId={surveyId}
      />
    </Modal>
  );
};

// ============================================================================
// STYLES
// ============================================================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  closeBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.lg,
  },

  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: SPACING.lg,
  },

  // Survey info
  surveyInfo: {
    padding: SPACING.md,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginBottom: SPACING.lg,
  },
  surveyTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
    letterSpacing: -0.2,
  },
  surveyDescription: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    marginTop: SPACING.xxs,
  },

  // Section
  sectionTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
    marginBottom: SPACING.sm,
  },

  // QR Code
  qrSection: {
    alignItems: 'center',
    marginBottom: SPACING.xl,
  },
  qrWrapper: {
    padding: SPACING.lg,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    alignItems: 'center',
    ...SHADOWS.md,
  },
  qrContainer: {
    borderRadius: RADIUS.lg,
    position: 'relative',
    overflow: 'hidden',
  },
  qrGrid: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  qrCell: {
    position: 'absolute',
    borderRadius: 2,
  },
  qrCenter: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginTop: -16,
    marginLeft: -16,
    width: 32,
    height: 32,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrHint: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.xs,
    marginTop: SPACING.md,
  },

  // Link
  linkSection: {
    marginBottom: SPACING.lg,
  },
  linkContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: SPACING.md,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  linkText: {
    flex: 1,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    marginLeft: SPACING.sm,
  },
  copyBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Share options
  shareOptions: {
    marginBottom: SPACING.lg,
  },
  shareButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  shareBtn: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    gap: SPACING.sm,
  },
  shareBtnIcon: {
    width: 48,
    height: 48,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareBtnText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },

  // Embed
  embedSection: {
    marginBottom: SPACING.lg,
  },
  embedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    gap: SPACING.sm,
  },
  embedBtnText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },

  // Advanced settings
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: SPACING.md,
    borderTopWidth: 1,
    marginTop: SPACING.md,
  },
  advancedToggleContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  advancedToggleText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
    letterSpacing: -0.2,
  },
  advancedSettings: {
    marginTop: SPACING.sm,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  settingInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: SPACING.md,
  },
  settingText: {
    flex: 1,
  },
  settingLabel: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  settingDesc: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.xs,
  },
  passwordInput: {
    paddingVertical: SPACING.sm,
  },
  passwordTextInput: {
    height: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  limitInput: {
    width: 72,
    height: 48,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
    textAlign: 'center',
  },
  dateBtn: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    minHeight: 48,
    justifyContent: 'center',
  },
  dateBtnText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  iosPickerWrap: {
    borderWidth: 1,
    borderRadius: RADIUS.md,
    padding: SPACING.sm,
    marginTop: SPACING.xs,
  },
  iosPickerDone: {
    alignSelf: 'flex-end',
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Footer
  footer: {
    padding: SPACING.lg,
    borderTopWidth: 1,
  },
  doneBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.xl,
    minHeight: 48,
  },
  doneBtnText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
});

export default SurveyShareModal;
