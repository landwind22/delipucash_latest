import React, { memo, useState, useCallback, useEffect } from 'react';
import {
  Alert,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Image,
  KeyboardAvoidingView,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Upload, Trash2, Film } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, SPACING, TYPOGRAPHY, RADIUS, withAlpha } from '@/utils/theme';
import { FONT_SCALE } from '@/hooks/useResponsiveLayout';
import { formatDuration } from '@/utils/video-utils';
import * as VideoThumbnails from 'expo-video-thumbnails';

export interface PostCaptureDraftProps {
  videoUri: string;
  duration: number;
  onPublish: (metadata: { title: string; description: string; thumbnailUri?: string }) => void;
  onDiscard: () => void;
  isUploading?: boolean;
  uploadProgress?: number;
  isProcessing?: boolean;
}

export const PostCaptureDraft = memo<PostCaptureDraftProps>(({
  videoUri,
  duration,
  onPublish,
  onDiscard,
  isUploading = false,
  uploadProgress = 0,
  isProcessing = false,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [thumbnailUri, setThumbnailUri] = useState<string | null>(null);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);

  const isBusy = isUploading || isProcessing;

  useEffect(() => {
    let cancelled = false;
    setThumbnailFailed(false);
    setThumbnailUri(null);
    const sampleMs = Math.min(500, Math.max(0, Math.floor((duration * 1000) / 2)));
    (async () => {
      try {
        const { uri } = await VideoThumbnails.getThumbnailAsync(videoUri, { time: sampleMs });
        if (!cancelled) setThumbnailUri(uri);
      } catch {
        if (!cancelled) setThumbnailFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [videoUri, duration]);

  const handlePublish = useCallback(() => {
    if (isBusy) return;
    const now = new Date();
    const defaultTitle = `Video ${now.toLocaleDateString()} ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    onPublish({
      title: title.trim() || defaultTitle,
      description: description.trim(),
      thumbnailUri: thumbnailUri ?? undefined,
    });
  }, [isBusy, title, description, thumbnailUri, onPublish]);

  const handleDiscard = useCallback(() => {
    if (isBusy) return;
    Alert.alert(
      'Discard Recording?',
      'This recording will not be published. Discard it?',
      [
        { text: 'Keep Editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: onDiscard },
      ],
    );
  }, [isBusy, onDiscard]);

  const progressPercent = Math.max(0, Math.min(100, Math.round(isProcessing ? 100 : uploadProgress)));

  return (
    <KeyboardAvoidingView style={styles.container} behavior="padding">
      <View style={[styles.content, { backgroundColor: colors.background }]}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          bounces={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: Math.max(SPACING.xl, insets.top),
              paddingBottom: Math.max(SPACING['2xl'], insets.bottom + SPACING.md),
              paddingLeft: Math.max(SPACING.lg, insets.left),
              paddingRight: Math.max(SPACING.lg, insets.right),
            },
          ]}
        >
          <Text
            allowFontScaling
            maxFontSizeMultiplier={FONT_SCALE.heading}
            accessibilityRole="header"
            style={[styles.heading, { color: colors.text }]}
          >
            New Post
          </Text>
          <Text
            allowFontScaling
            maxFontSizeMultiplier={FONT_SCALE.body}
            style={[styles.subtitle, { color: colors.textSecondary }]}
          >
            Add details before publishing
          </Text>

          <View style={styles.previewRow}>
            <View
              accessible
              accessibilityLabel={`Recorded video preview, duration ${formatDuration(duration)}`}
              style={[styles.thumbnailContainer, { backgroundColor: colors.card }]}
            >
              {thumbnailUri ? (
                <Image source={{ uri: thumbnailUri }} style={styles.thumbnail} />
              ) : thumbnailFailed ? (
                <Film size={24} color={colors.textSecondary} />
              ) : (
                <ActivityIndicator size="small" color={colors.primary} />
              )}
              <View style={styles.durationBadge}>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.label}
                  style={styles.durationText}
                >
                  {formatDuration(duration)}
                </Text>
              </View>
            </View>

            <View style={styles.titleInputContainer}>
              <TextInput
                style={[styles.titleInput, { color: colors.text, borderColor: withAlpha(colors.border, 0.5) }]}
                placeholder="Add a title..."
                placeholderTextColor={colors.textMuted}
                value={title}
                onChangeText={setTitle}
                maxLength={100}
                editable={!isBusy}
                accessibilityLabel="Video title"
              />
            </View>
          </View>

          <TextInput
            style={[styles.descriptionInput, { color: colors.text, borderColor: withAlpha(colors.border, 0.5) }]}
            placeholder="Add a description..."
            placeholderTextColor={colors.textMuted}
            value={description}
            onChangeText={setDescription}
            maxLength={500}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            editable={!isBusy}
            accessibilityLabel="Video description"
          />

          {isBusy && (
            <View
              style={styles.progressContainer}
              accessibilityRole="progressbar"
              accessibilityLabel={isProcessing ? 'Finalizing video' : 'Uploading video'}
              accessibilityValue={{ min: 0, max: 100, now: progressPercent }}
              accessibilityLiveRegion="polite"
            >
              <View style={[styles.progressTrack, { backgroundColor: withAlpha(colors.primary, 0.15) }]}>
                <View
                  style={[
                    styles.progressBar,
                    {
                      width: `${progressPercent}%`,
                      backgroundColor: isProcessing ? colors.warning : colors.primary,
                    },
                  ]}
                />
              </View>
              <Text
                allowFontScaling
                maxFontSizeMultiplier={FONT_SCALE.label}
                style={[styles.progressText, { color: colors.textSecondary }]}
              >
                {isProcessing
                  ? 'Finalizing on server...'
                  : `Uploading... ${progressPercent}%`}
              </Text>
            </View>
          )}

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.discardButton, { borderColor: withAlpha(colors.border, 0.5), opacity: isBusy ? 0.5 : 1 }]}
              onPress={handleDiscard}
              disabled={isBusy}
              accessibilityRole="button"
              accessibilityLabel="Discard recording"
              accessibilityState={{ disabled: isBusy }}
            >
              <Trash2 size={18} color={colors.error} />
              <Text
                allowFontScaling
                maxFontSizeMultiplier={FONT_SCALE.label}
                style={[styles.discardText, { color: colors.error }]}
              >
                Discard
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.publishButton, { backgroundColor: colors.primary, opacity: isBusy ? 0.7 : 1 }]}
              onPress={handlePublish}
              disabled={isBusy}
              accessibilityRole="button"
              accessibilityLabel={isProcessing ? 'Finalizing video' : isUploading ? 'Uploading video' : 'Post video'}
              accessibilityState={{ disabled: isBusy, busy: isBusy }}
            >
              {isBusy ? (
                <>
                  <ActivityIndicator size="small" color={colors.primaryText} />
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={FONT_SCALE.label}
                    style={[styles.publishText, { color: colors.primaryText }]}
                  >
                    {isProcessing ? 'Finalizing...' : 'Uploading...'}
                  </Text>
                </>
              ) : (
                <>
                  <Upload size={18} color={colors.primaryText} />
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={FONT_SCALE.label}
                    style={[styles.publishText, { color: colors.primaryText }]}
                  >
                    Post
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
});

PostCaptureDraft.displayName = 'PostCaptureDraft';

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.7)',
    zIndex: 100,
  },
  content: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    maxHeight: '85%',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING['2xl'],
  },
  heading: {
    fontSize: TYPOGRAPHY.fontSize.xl,
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    marginBottom: SPACING.xs,
  },
  subtitle: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    marginBottom: SPACING.lg,
  },
  previewRow: {
    flexDirection: 'row',
    marginBottom: SPACING.md,
    gap: SPACING.md,
  },
  thumbnailContainer: {
    width: 80,
    height: 120,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  thumbnail: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  durationBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  durationText: {
    color: '#FFFFFF',
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontFamily: TYPOGRAPHY.fontFamily.medium,
  },
  titleInputContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  titleInput: {
    minHeight: 48,
    fontSize: TYPOGRAPHY.fontSize.md,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  descriptionInput: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    marginBottom: SPACING.lg,
    minHeight: 80,
  },
  progressContainer: {
    marginBottom: SPACING.lg,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: SPACING.xs,
  },
  progressBar: {
    height: '100%',
    borderRadius: 2,
  },
  progressText: {
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    gap: SPACING.md,
  },
  discardButton: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  discardText: {
    fontSize: TYPOGRAPHY.fontSize.md,
    fontFamily: TYPOGRAPHY.fontFamily.medium,
  },
  publishButton: {
    flex: 2,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
  },
  publishText: {
    fontSize: TYPOGRAPHY.fontSize.md,
    fontFamily: TYPOGRAPHY.fontFamily.bold,
  },
});
