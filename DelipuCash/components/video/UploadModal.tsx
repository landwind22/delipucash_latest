import React, { memo, useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Alert,
  Image,
} from 'react-native';
import {
  X,
  Film,
  Image as ImageIcon,
  AlertTriangle,
  Crown,
  CheckCircle,
} from 'lucide-react-native';
import { File } from 'expo-file-system';
import * as Haptics from '@/utils/haptics';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { router, Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStatusBar } from '@/hooks/useStatusBar';
import { FONT_SCALE } from '@/hooks/useResponsiveLayout';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  RADIUS,
  withAlpha,
  ICON_SIZE,
} from '@/utils/theme';
import { useReducedMotion } from '@/utils/accessibility';
import {
  MAX_UPLOAD_SIZE_FREE,
  MAX_UPLOAD_SIZE_PREMIUM,
  MAX_RECORDING_DURATION,
  MAX_RECORDING_DURATION_PREMIUM,
  MAX_LIVESTREAM_DURATION,
  MAX_LIVESTREAM_DURATION_PREMIUM,
  formatFileSize,
} from '@/utils/video-utils';
import { useVideoPremiumAccess } from '@/services/purchasesHooks';
import { useVideoStore, selectCurrentUpload } from '@/store/VideoStore';
import { useToast } from '@/components/ui/Toast';
import { useAuthStore } from '@/utils/auth/store';
import {
  useUploadVideoToR2,
  useUploadMediaToR2,
  useValidateR2Upload,
} from '@/services/r2UploadHooks';
import { getFinalizePayload } from '@/services/r2UploadService';

const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-msvideo',
  'video/webm',
  'video/x-matroska',
  'video/3gpp',
  'video/x-m4v',
]);

const VIDEO_EXT_TO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  '3gp': 'video/3gpp',
  m4v: 'video/x-m4v',
};

function resolveVideoMimeType(rawMime: string | undefined, fileName: string): string {
  const baseMime = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_VIDEO_MIME_TYPES.has(baseMime)) {
    return baseMime;
  }
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXT_TO_MIME[ext] ?? baseMime;
}

function tryDeleteTempFile(uri: string | null) {
  if (!uri || !uri.startsWith('file://')) return;
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    return;
  }
}

interface SelectedFileInfo {
  uri: string;
  name: string;
  size: number;
  type: string;
}

interface SelectedThumbnail {
  uri: string;
  name: string;
  type: string;
}

type ValidationErrorKind = 'size' | 'type' | 'other' | null;

export interface UploadModalProps {
  visible: boolean;
  onClose: () => void;
  onUploadComplete?: (videoId: string) => void;
  maxTitleLength?: number;
  maxDescriptionLength?: number;
  onUpgradeRequired?: () => void;
  testID?: string;
}

function UploadModalComponent({
  visible,
  onClose,
  onUploadComplete,
  maxTitleLength = 100,
  maxDescriptionLength = 500,
  onUpgradeRequired,
  testID,
}: UploadModalProps): React.ReactElement {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotion();
  useStatusBar({ enabled: visible });
  const insets = useSafeAreaInsets();
  const { hasVideoPremium, maxUploadSize } = useVideoPremiumAccess();

  const userId = useAuthStore(s => s.auth?.user?.id);

  const storeCurrentUpload = useVideoStore(selectCurrentUpload);
  const startUpload = useVideoStore(s => s.startUpload);
  const cancelUpload = useVideoStore(s => s.cancelUpload);
  const completeUpload = useVideoStore(s => s.completeUpload);
  const failUpload = useVideoStore(s => s.failUpload);
  const setPremiumStatus = useVideoStore(s => s.setPremiumStatus);
  const { showToast } = useToast();

  const {
    mutateAsync: uploadVideoOnly,
    progress: videoProgress,
    isUploading: isUploadingVideo,
    isProcessing: isProcessingVideo,
  } = useUploadVideoToR2();

  const {
    mutateAsync: uploadMedia,
    progress: mediaProgress,
    isUploading: isUploadingMedia,
    isProcessing: isProcessingMedia,
  } = useUploadMediaToR2();

  const validateR2Mutation = useValidateR2Upload();

  const isUploading = isUploadingVideo || isUploadingMedia;
  const isProcessing = isProcessingVideo || isProcessingMedia;
  const isBusy = isUploading || isProcessing;
  const uploadProgress = isUploadingMedia ? mediaProgress : videoProgress;

  const [uploadPhase, setUploadPhase] = useState<'idle' | 'uploading' | 'processing'>('idle');

  useEffect(() => {
    if (isProcessing) {
      setUploadPhase('processing');
    } else if (isUploading) {
      setUploadPhase('uploading');
    } else {
      setUploadPhase(prev => (prev === 'idle' ? prev : 'idle'));
    }
  }, [isUploading, isProcessing]);

  useEffect(() => {
    setPremiumStatus({
      hasVideoPremium,
      maxUploadSize,
      maxRecordingDuration: hasVideoPremium ? MAX_RECORDING_DURATION_PREMIUM : MAX_RECORDING_DURATION,
      maxLivestreamDuration: hasVideoPremium ? MAX_LIVESTREAM_DURATION_PREMIUM : MAX_LIVESTREAM_DURATION,
    });
  }, [hasVideoPremium, maxUploadSize, setPremiumStatus]);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectedFile, setSelectedFile] = useState<SelectedFileInfo | null>(null);
  const [selectedThumbnail, setSelectedThumbnail] = useState<SelectedThumbnail | null>(null);
  const [autoThumbnail, setAutoThumbnail] = useState<SelectedThumbnail | null>(null);
  const [isGeneratingThumbnail, setIsGeneratingThumbnail] = useState(false);
  const [thumbnailGenFailed, setThumbnailGenFailed] = useState(false);
  const [fileSizeError, setFileSizeError] = useState<string | null>(null);
  const [validationErrorKind, setValidationErrorKind] = useState<ValidationErrorKind>(null);

  const lastCachedFileUriRef = useRef<string | null>(null);
  const pickSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const uploadInFlightRef = useRef(false);
  const fileIdRef = useRef(storeCurrentUpload?.fileId);
  const lastSyncedProgressRef = useRef(-1);

  useEffect(() => {
    if (!selectedFile) {
      setAutoThumbnail(null);
      setThumbnailGenFailed(false);
      return;
    }
    let cancelled = false;
    setIsGeneratingThumbnail(true);
    setThumbnailGenFailed(false);

    (async () => {
      try {
        const { uri } = await VideoThumbnails.getThumbnailAsync(selectedFile.uri, {
          time: 1000,
          quality: 0.8,
        });
        if (!cancelled) {
          setAutoThumbnail({
            uri,
            name: `thumb_${selectedFile.name.replace(/\.\w+$/, '.jpg')}`,
            type: 'image/jpeg',
          });
        }
      } catch {
        if (!cancelled) {
          setAutoThumbnail(null);
          setThumbnailGenFailed(true);
        }
      } finally {
        if (!cancelled) setIsGeneratingThumbnail(false);
      }
    })();

    return () => { cancelled = true; };
  }, [selectedFile]);

  const effectiveThumbnail = selectedThumbnail || autoThumbnail;

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      tryDeleteTempFile(lastCachedFileUriRef.current);
      lastCachedFileUriRef.current = null;
    };
  }, []);

  const resetForm = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    tryDeleteTempFile(lastCachedFileUriRef.current);
    lastCachedFileUriRef.current = null;
    setTitle('');
    setDescription('');
    setSelectedFile(null);
    setSelectedThumbnail(null);
    setAutoThumbnail(null);
    setIsGeneratingThumbnail(false);
    setThumbnailGenFailed(false);
    setFileSizeError(null);
    setValidationErrorKind(null);
    if (storeCurrentUpload) {
      cancelUpload(storeCurrentUpload.fileId);
    }
  }, [cancelUpload, storeCurrentUpload]);

  const handleSelectFile = useCallback(async () => {
    if (isBusy) return;
    const pickSeq = ++pickSeqRef.current;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['video/*'],
        copyToCacheDirectory: true,
      });

      if (pickSeq !== pickSeqRef.current || result.canceled || !result.assets?.[0]) return;

      const file = result.assets[0];
      const fileName = file.name || 'video.mp4';
      const mimeType = resolveVideoMimeType(file.mimeType, fileName);

      let fileSize = file.size ?? 0;
      if (fileSize <= 0 && file.uri.startsWith('file://')) {
        try {
          const statSize = new File(file.uri).size;
          if (typeof statSize === 'number' && statSize > 0) {
            fileSize = statSize;
          }
        } catch {
          fileSize = 0;
        }
      }

      if (!ALLOWED_VIDEO_MIME_TYPES.has(mimeType)) {
        tryDeleteTempFile(file.uri);
        setValidationErrorKind('type');
        setFileSizeError(
          'Unsupported video format. Please choose MP4, MOV, WebM, AVI, MKV, 3GP, or M4V.',
        );
        setSelectedFile(null);
        return;
      }

      if (fileSize <= 0) {
        tryDeleteTempFile(file.uri);
        setValidationErrorKind('other');
        setFileSizeError('Could not read video size or the selected file is empty.');
        setSelectedFile(null);
        return;
      }

      if (fileSize > maxUploadSize) {
        tryDeleteTempFile(file.uri);
        setValidationErrorKind('size');
        setFileSizeError(
          hasVideoPremium
            ? `File size (${formatFileSize(fileSize)}) exceeds maximum of ${formatFileSize(MAX_UPLOAD_SIZE_PREMIUM)}`
            : `File size (${formatFileSize(fileSize)}) exceeds free limit of ${formatFileSize(MAX_UPLOAD_SIZE_FREE)}. Upgrade to Video Premium for up to ${formatFileSize(MAX_UPLOAD_SIZE_PREMIUM)}.`,
        );
        setSelectedFile(null);
        return;
      }

      if (userId) {
        try {
          const validation = await validateR2Mutation.mutateAsync({
            userId,
            fileSize,
            mimeType,
            fileName,
            type: 'video',
          });

          if (pickSeq !== pickSeqRef.current) {
            tryDeleteTempFile(file.uri);
            return;
          }

          if (!validation.success && validation.data?.error === 'NETWORK_ERROR' && validation.status === undefined) {
            if (__DEV__) console.warn('Server validation unavailable, using client-side only');
          } else if (!validation.success || !validation.data?.valid) {
            tryDeleteTempFile(file.uri);
            const errCode = validation.data?.error;
            setValidationErrorKind(
              errCode === 'FILE_TOO_LARGE'
                ? 'size'
                : errCode === 'INVALID_FILE_TYPE'
                  ? 'type'
                  : 'other',
            );
            setFileSizeError(validation.data?.message || validation.error || 'File validation failed');
            setSelectedFile(null);
            return;
          }
        } catch {
          if (pickSeq !== pickSeqRef.current) {
            tryDeleteTempFile(file.uri);
            return;
          }
          if (__DEV__) console.warn('Server validation unavailable, using client-side only');
        }
      }

      if (pickSeq !== pickSeqRef.current) {
        tryDeleteTempFile(file.uri);
        return;
      }

      if (lastCachedFileUriRef.current && lastCachedFileUriRef.current !== file.uri) {
        tryDeleteTempFile(lastCachedFileUriRef.current);
      }
      lastCachedFileUriRef.current = file.uri;
      setFileSizeError(null);
      setValidationErrorKind(null);
      setSelectedFile({ uri: file.uri, name: fileName, size: fileSize, type: mimeType });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert('Error', 'Failed to select video file. Please try again.');
    }
  }, [isBusy, maxUploadSize, hasVideoPremium, validateR2Mutation, userId]);

  const handleSelectThumbnail = useCallback(async () => {
    if (isBusy) return;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.8,
      });

      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      setSelectedThumbnail({
        uri: asset.uri,
        name: asset.fileName || asset.uri.split('/').pop() || 'thumbnail.jpg',
        type: asset.mimeType || 'image/jpeg',
      });
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      Alert.alert('Error', 'Failed to select thumbnail. Please try again.');
    }
  }, [isBusy]);

  const handleRemoveThumbnail = useCallback(() => {
    if (isBusy) return;
    setSelectedThumbnail(null);
  }, [isBusy]);

  const handleUpgrade = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onUpgradeRequired?.();
    onClose();
    router.push('/video-subscription' as Href);
  }, [onUpgradeRequired, onClose]);

  const handleClose = useCallback(() => {
    if (isBusy) {
      Alert.alert(
        uploadPhase === 'processing' ? 'Processing Video' : 'Upload in Progress',
        uploadPhase === 'processing'
          ? 'Your video is being processed on the server. Closing now may result in a lost upload.'
          : 'An upload is currently in progress. Are you sure you want to cancel?',
        [
          { text: 'Continue', style: 'cancel' },
          {
            text: 'Cancel Upload',
            style: 'destructive',
            onPress: () => {
              setUploadPhase('idle');
              resetForm();
              onClose();
            },
          },
        ],
      );
      return;
    }

    if (title || description || selectedFile) {
      Alert.alert(
        'Discard Changes?',
        'You have unsaved changes. Are you sure you want to close?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Discard',
            style: 'destructive',
            onPress: () => { resetForm(); onClose(); },
          },
        ],
      );
    } else {
      onClose();
    }
  }, [title, description, selectedFile, isBusy, uploadPhase, resetForm, onClose]);

  const handleUpload = useCallback(async () => {
    if (uploadInFlightRef.current) return;
    if (!title.trim()) {
      Alert.alert('Validation Error', 'Please enter a title for your video');
      return;
    }
    if (!selectedFile) {
      Alert.alert('Validation Error', 'Please select a video to upload');
      return;
    }
    if (!userId) {
      Alert.alert('Authentication Required', 'You must be signed in to upload videos');
      return;
    }

    uploadInFlightRef.current = true;
    lastSyncedProgressRef.current = -1;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    const upload = startUpload({
      name: selectedFile.name,
      size: selectedFile.size,
      uri: selectedFile.uri,
    });
    if (!upload?.fileId) {
      uploadInFlightRef.current = false;
      const uploadError = useVideoStore.getState().lastError || 'Unable to start upload';
      Alert.alert('Upload Error', uploadError);
      return;
    }
    setUploadPhase('uploading');
    const fileId = upload.fileId;

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    try {
      useVideoStore.getState().updateUploadProgress(fileId, {
        status: 'uploading',
        error: undefined,
      });

      const result = effectiveThumbnail
        ? await uploadMedia({
            videoUri: selectedFile.uri,
            userId,
            title: title.trim(),
            description: description.trim(),
            fileName: selectedFile.name,
            mimeType: selectedFile.type,
            fileSize: selectedFile.size,
            thumbnailUri: effectiveThumbnail.uri,
            thumbnailFileName: effectiveThumbnail.name,
            thumbnailMimeType: effectiveThumbnail.type,
            signal: abortController.signal,
          })
        : await uploadVideoOnly({
            videoUri: selectedFile.uri,
            userId,
            title: title.trim(),
            description: description.trim(),
            fileName: selectedFile.name,
            mimeType: selectedFile.type,
            fileSize: selectedFile.size,
            signal: abortController.signal,
          });

      abortControllerRef.current = null;
      tryDeleteTempFile(lastCachedFileUriRef.current);
      lastCachedFileUriRef.current = null;
      completeUpload(fileId, result.data?.videoUrl || '');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const videoId = result.data?.id || '';
      setUploadPhase('idle');
      setTitle('');
      setDescription('');
      setSelectedFile(null);
      setSelectedThumbnail(null);
      setFileSizeError(null);
      setValidationErrorKind(null);
      onUploadComplete?.(videoId);
      onClose();
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Upload failed');
      const wasCancelled = abortController.signal.aborted || /cancel/i.test(error.message);
      abortControllerRef.current = null;
      if (wasCancelled) {
        setUploadPhase('idle');
        failUpload(fileId, 'Cancelled by user');
        return;
      }

      const finalizePayload = getFinalizePayload(err);
      if (finalizePayload && userId && selectedFile) {
        tryDeleteTempFile(lastCachedFileUriRef.current);
        lastCachedFileUriRef.current = null;
        useVideoStore.getState().enqueuePendingUpload({
          videoUri: selectedFile.uri,
          thumbnailUri: effectiveThumbnail?.uri,
          title: title.trim(),
          description: description.trim(),
          duration: Number(finalizePayload.duration) || 0,
          userId,
          finalizePayload,
        });
        completeUpload(fileId, String(finalizePayload.videoUrl || ''));
        setUploadPhase('idle');
        setTitle('');
        setDescription('');
        setSelectedFile(null);
        setSelectedThumbnail(null);
        setFileSizeError(null);
        setValidationErrorKind(null);
        showToast({
          message: 'Video uploaded — publishing will finish automatically.',
          type: 'info',
        });
        onClose();
        return;
      }

      setUploadPhase('idle');
      failUpload(fileId, error.message);

      let userMessage = error.message;
      let actions: { text: string; onPress?: () => void; style?: 'default' | 'cancel' | 'destructive' }[] = [
        { text: 'OK', style: 'cancel' },
      ];

      const msg = error.message.toLowerCase();
      if (msg.includes('network') || msg.includes('timeout') || msg.includes('timed out')) {
        userMessage = 'Upload failed due to network issues. Please check your connection and try again.';
        actions = [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Retry', onPress: handleUpload },
        ];
      } else if (msg.includes('direct upload') || msg.includes('storage failed')) {
        userMessage = 'Upload to cloud storage failed. Please check your connection and try again.';
        actions = [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Retry', onPress: handleUpload },
        ];
      } else if (msg.includes('server error') || msg.includes('finalize')) {
        userMessage = 'Server is temporarily unavailable. Please try again in a moment.';
        actions = [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Retry', onPress: handleUpload },
        ];
      }

      Alert.alert('Upload Failed', userMessage, actions);
    } finally {
      uploadInFlightRef.current = false;
    }
  }, [
    title, description, selectedFile, effectiveThumbnail, userId,
    uploadVideoOnly, uploadMedia, startUpload, completeUpload, failUpload,
    onUploadComplete, onClose, showToast,
  ]);

  const isValid = title.trim().length > 0 && selectedFile !== null && !fileSizeError;

  useEffect(() => {
    fileIdRef.current = storeCurrentUpload?.fileId;
  }, [storeCurrentUpload?.fileId]);

  useEffect(() => {
    const fid = fileIdRef.current;
    if (!fid) return;

    if (isProcessing) {
      useVideoStore.getState().updateUploadProgress(fid, {
        progress: 100,
        status: 'processing',
      });
      return;
    }

    if (!isUploading) return;
    if (uploadProgress === lastSyncedProgressRef.current) return;

    const diff = uploadProgress - lastSyncedProgressRef.current;
    if (uploadProgress < lastSyncedProgressRef.current || diff >= 1 || uploadProgress === 100 || uploadProgress === 0) {
      lastSyncedProgressRef.current = uploadProgress;
      const currentUpload = useVideoStore.getState().currentUpload;
      const fileSize =
        currentUpload && currentUpload.fileId === fid ? currentUpload.fileSize : 0;
      const clampedProgress = Math.min(Math.max(uploadProgress, 0), 100);
      const uploadedBytes = Math.round((clampedProgress / 100) * fileSize);

      useVideoStore.getState().updateUploadProgress(fid, {
        progress: clampedProgress,
        uploadedBytes,
        status: clampedProgress >= 100 ? 'processing' : 'uploading',
      });
    }
  }, [uploadProgress, isUploading, isProcessing]);

  const errorTitle =
    validationErrorKind === 'size'
      ? 'File Too Large'
      : validationErrorKind === 'type'
        ? 'Unsupported Format'
        : 'Validation Failed';

  const progressNow = Math.max(0, Math.min(100, Math.round(uploadPhase === 'processing' ? 100 : uploadProgress)));

  return (
    <Modal
      visible={visible}
      animationType={reduceMotion ? 'none' : 'slide'}
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
      testID={testID}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        style={[styles.container, { backgroundColor: colors.background }]}
        behavior="padding"
      >
        <View style={[styles.header, { borderBottomColor: colors.border, paddingTop: insets.top + SPACING.base }]}>
          <TouchableOpacity
            onPress={handleClose}
            style={styles.closeButton}
            accessibilityLabel="Close upload modal"
            accessibilityRole="button"
          >
            <X size={ICON_SIZE.lg} color={colors.text} strokeWidth={2} />
          </TouchableOpacity>

          <Text
            allowFontScaling
            maxFontSizeMultiplier={FONT_SCALE.heading}
            accessibilityRole="header"
            style={[styles.headerTitle, { color: colors.text }]}
          >
            Upload Video
          </Text>

          <TouchableOpacity
            onPress={handleUpload}
            disabled={!isValid || isBusy}
            style={[
              styles.uploadButton,
              {
                backgroundColor:
                  uploadPhase === 'processing'
                    ? colors.warning
                    : isValid && !isBusy
                      ? colors.primary
                      : colors.border,
                opacity: isBusy ? 0.85 : 1,
              },
            ]}
            accessibilityLabel="Upload video"
            accessibilityRole="button"
            accessibilityState={{ disabled: !isValid || isBusy, busy: isBusy }}
          >
            <Text
              allowFontScaling
              maxFontSizeMultiplier={FONT_SCALE.label}
              style={[
                styles.uploadButtonText,
                {
                  color:
                    uploadPhase === 'processing'
                      ? colors.onWarning
                      : uploadPhase === 'uploading' || isValid
                        ? colors.primaryText
                        : colors.textMuted,
                },
              ]}
            >
              {uploadPhase === 'processing'
                ? 'Processing...'
                : isUploading && uploadProgress === 0
                  ? 'Preparing…'
                  : isUploading
                    ? `${Math.round(uploadProgress)}%`
                    : 'Upload'}
            </Text>
          </TouchableOpacity>
        </View>

        {isBusy && (
          <View
            style={styles.progressBarContainer}
            accessibilityRole="progressbar"
            accessibilityLabel={uploadPhase === 'processing' ? 'Finalizing video' : 'Upload progress'}
            accessibilityValue={{ min: 0, max: 100, now: progressNow }}
          >
            <View
              style={[
                styles.progressBar,
                {
                  backgroundColor:
                    uploadPhase === 'processing' ? colors.warning : colors.primary,
                  width: `${progressNow}%`,
                },
              ]}
            />
          </View>
        )}

        {uploadPhase === 'processing' && (
          <View
            style={[styles.phaseStatusContainer, { backgroundColor: withAlpha(colors.warning, 0.12) }]}
            accessibilityLiveRegion="polite"
          >
            <Text
              allowFontScaling
              maxFontSizeMultiplier={FONT_SCALE.label}
              style={[styles.phaseStatusText, { color: colors.warning }]}
            >
              Video uploaded. Finalizing on server...
            </Text>
          </View>
        )}

        {uploadPhase === 'uploading' && uploadProgress === 0 && (
          <View
            style={[styles.phaseStatusContainer, { backgroundColor: withAlpha(colors.primary, 0.1) }]}
            accessibilityLiveRegion="polite"
          >
            <Text
              allowFontScaling
              maxFontSizeMultiplier={FONT_SCALE.label}
              style={[styles.phaseStatusText, { color: colors.primary }]}
            >
              Preparing upload…
            </Text>
          </View>
        )}

        <ScrollView
          style={styles.content}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(SPACING['2xl'], insets.bottom + SPACING.lg) },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <TouchableOpacity
            style={[
              styles.videoSelector,
              {
                borderColor: selectedFile
                  ? colors.success
                  : fileSizeError
                    ? colors.error
                    : colors.border,
                backgroundColor: selectedFile
                  ? withAlpha(colors.success, 0.1)
                  : fileSizeError
                    ? withAlpha(colors.error, 0.1)
                    : withAlpha(colors.card, 0.5),
              },
            ]}
            onPress={handleSelectFile}
            disabled={isBusy}
            accessibilityLabel="Select video to upload"
            accessibilityRole="button"
            accessibilityState={{ disabled: isBusy }}
          >
            {selectedFile ? (
              <>
                <View style={[styles.selectorIcon, { backgroundColor: withAlpha(colors.success, 0.2) }]}>
                  <CheckCircle size={32} color={colors.success} strokeWidth={1.5} />
                </View>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.body}
                  style={[styles.selectorTitle, { color: colors.text }]}
                  numberOfLines={1}
                >
                  {selectedFile.name}
                </Text>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.label}
                  style={[styles.selectorSubtitle, { color: colors.success }]}
                >
                  {formatFileSize(selectedFile.size)} {!isBusy && '• Tap to change'}
                </Text>
              </>
            ) : (
              <>
                <View style={[styles.selectorIcon, { backgroundColor: withAlpha(colors.primary, 0.1) }]}>
                  <Film size={32} color={colors.primary} strokeWidth={1.5} />
                </View>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.body}
                  style={[styles.selectorTitle, { color: colors.text }]}
                >
                  Tap to select video
                </Text>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.label}
                  style={[styles.selectorSubtitle, { color: colors.textMuted }]}
                >
                  MP4, MOV, WebM • Max {formatFileSize(maxUploadSize)}
                </Text>
              </>
            )}
          </TouchableOpacity>

          <View style={styles.inputGroup}>
            <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.label} style={[styles.inputLabel, { color: colors.text }]}>
              Cover Image
            </Text>
            <View
              style={[
                styles.thumbnailSelector,
                {
                  borderColor: effectiveThumbnail ? colors.success : colors.border,
                  backgroundColor: effectiveThumbnail
                    ? withAlpha(colors.success, 0.05)
                    : withAlpha(colors.card, 0.5),
                },
              ]}
            >
              {effectiveThumbnail ? (
                <View style={styles.thumbnailPreviewRow}>
                  <TouchableOpacity
                    style={styles.thumbnailMainPressable}
                    onPress={handleSelectThumbnail}
                    disabled={isBusy}
                    accessibilityLabel="Select cover image"
                    accessibilityRole="button"
                    accessibilityState={{ disabled: isBusy }}
                  >
                    <Image
                      source={{ uri: effectiveThumbnail.uri }}
                      style={styles.thumbnailPreview}
                    />
                    <View style={styles.thumbnailInfo}>
                      <Text
                        allowFontScaling
                        maxFontSizeMultiplier={FONT_SCALE.body}
                        style={[styles.thumbnailName, { color: colors.text }]}
                        numberOfLines={1}
                      >
                        {selectedThumbnail ? selectedThumbnail.name : 'Auto-generated'}
                      </Text>
                      {!selectedThumbnail && (
                        <Text
                          allowFontScaling
                          maxFontSizeMultiplier={FONT_SCALE.label}
                          style={[styles.thumbnailAutoLabel, { color: colors.success }]}
                        >
                          From video
                        </Text>
                      )}
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.thumbnailActionButton}
                    onPress={selectedThumbnail ? handleRemoveThumbnail : handleSelectThumbnail}
                    disabled={isBusy}
                    accessibilityRole="button"
                    accessibilityLabel={selectedThumbnail ? 'Remove cover image' : 'Change cover image'}
                    accessibilityState={{ disabled: isBusy }}
                  >
                    <Text
                      allowFontScaling
                      maxFontSizeMultiplier={FONT_SCALE.label}
                      style={[
                        styles.thumbnailRemove,
                        { color: selectedThumbnail ? colors.error : colors.primary },
                      ]}
                    >
                      {selectedThumbnail ? 'Remove' : 'Change'}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : isGeneratingThumbnail ? (
                <TouchableOpacity
                  style={styles.thumbnailPlaceholder}
                  onPress={handleSelectThumbnail}
                  disabled={isBusy}
                  accessibilityLabel="Select cover image"
                  accessibilityRole="button"
                  accessibilityState={{ disabled: isBusy }}
                >
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={FONT_SCALE.body}
                    style={[styles.thumbnailPlaceholderText, { color: colors.textMuted }]}
                  >
                    Generating cover from video...
                  </Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.thumbnailPlaceholder}
                  onPress={handleSelectThumbnail}
                  disabled={isBusy}
                  accessibilityLabel="Select cover image"
                  accessibilityRole="button"
                  accessibilityState={{ disabled: isBusy }}
                >
                  <ImageIcon size={20} color={thumbnailGenFailed ? colors.warning : colors.textMuted} strokeWidth={1.5} />
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={FONT_SCALE.body}
                    style={[
                      styles.thumbnailPlaceholderText,
                      { color: thumbnailGenFailed ? colors.warning : colors.textMuted },
                    ]}
                  >
                    {thumbnailGenFailed
                      ? "Couldn't generate a cover from the video — tap to add one"
                      : 'Add cover image (optional)'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {fileSizeError && (
            <View
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={[styles.errorContainer, { backgroundColor: withAlpha(colors.error, 0.1) }]}
            >
              <View style={styles.errorHeader}>
                <AlertTriangle size={20} color={colors.error} strokeWidth={2} />
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.body}
                  style={[styles.errorTitle, { color: colors.error }]}
                >
                  {errorTitle}
                </Text>
              </View>
              <Text
                allowFontScaling
                maxFontSizeMultiplier={FONT_SCALE.body}
                style={[styles.errorText, { color: colors.textMuted }]}
              >
                {fileSizeError}
              </Text>
              {validationErrorKind === 'size' && !hasVideoPremium && (
                <TouchableOpacity
                  style={[styles.upgradeButton, { backgroundColor: colors.warning }]}
                  onPress={handleUpgrade}
                  accessibilityLabel="Upgrade to Video Premium"
                  accessibilityRole="button"
                >
                  <Crown size={18} color={colors.onWarning} strokeWidth={2} />
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={FONT_SCALE.label}
                    style={[styles.upgradeButtonText, { color: colors.onWarning }]}
                  >
                    Upgrade to Video Premium
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {!hasVideoPremium && !fileSizeError && (
            <View style={[styles.limitNotice, { backgroundColor: withAlpha(colors.info, 0.1) }]}>
              <Text
                allowFontScaling
                maxFontSizeMultiplier={FONT_SCALE.body}
                style={[styles.limitNoticeText, { color: colors.info }]}
              >
                Free users can upload videos up to {formatFileSize(MAX_UPLOAD_SIZE_FREE)}.{' '}
                <Text
                  style={styles.upgradeLink}
                  onPress={handleUpgrade}
                  accessibilityRole="link"
                >
                  Upgrade for larger uploads
                </Text>
              </Text>
            </View>
          )}

          <View style={styles.inputGroup}>
            <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.label} style={[styles.inputLabel, { color: colors.text }]}>
              Title <Text style={{ color: colors.error }}>*</Text>
            </Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Add a title that describes your video"
              placeholderTextColor={colors.textMuted}
              maxLength={maxTitleLength}
              editable={!isBusy}
              style={[
                styles.textInput,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              accessibilityLabel="Video title"
            />
            <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.label} style={[styles.charCount, { color: colors.textMuted }]}>
              {title.length}/{maxTitleLength}
            </Text>
          </View>

          <View style={styles.inputGroup}>
            <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.label} style={[styles.inputLabel, { color: colors.text }]}>
              Description
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Tell viewers about your video"
              placeholderTextColor={colors.textMuted}
              maxLength={maxDescriptionLength}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              editable={!isBusy}
              style={[
                styles.textAreaInput,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              accessibilityLabel="Video description"
            />
            <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.label} style={[styles.charCount, { color: colors.textMuted }]}>
              {description.length}/{maxDescriptionLength}
            </Text>
          </View>

          <View style={[styles.tipsSection, { backgroundColor: withAlpha(colors.info, 0.1) }]}>
            <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.body} style={[styles.tipsTitle, { color: colors.info }]}>
              Tips for better videos
            </Text>
            <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.body} style={[styles.tipText, { color: colors.textMuted }]}>
              {'\u2022'} Use clear, descriptive titles{'\n'}
              {'\u2022'} Add a cover image for higher engagement{'\n'}
              {'\u2022'} Keep videos under 10 minutes for best reach{'\n'}
              {'\u2022'} Use good lighting and clear audio
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: SPACING.base,
    borderBottomWidth: 1,
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xl,
  },
  uploadButton: {
    minWidth: 72,
    minHeight: 48,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadButtonText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  progressBarContainer: {
    height: 3,
    backgroundColor: 'transparent',
  },
  progressBar: {
    height: 3,
    borderRadius: 1.5,
  },
  phaseStatusContainer: {
    paddingHorizontal: SPACING.base,
    paddingVertical: SPACING.xs,
    alignItems: 'center',
  },
  phaseStatusText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  content: {
    flex: 1,
  },
  scrollContent: {
    padding: SPACING.base,
    gap: SPACING.lg,
  },
  videoSelector: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING['2xl'],
    borderRadius: RADIUS.lg,
    borderWidth: 2,
    borderStyle: 'dashed',
    gap: SPACING.md,
  },
  selectorIcon: {
    padding: SPACING.lg,
    borderRadius: RADIUS.full,
  },
  selectorTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.lg,
  },
  selectorSubtitle: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  thumbnailSelector: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    overflow: 'hidden',
  },
  thumbnailPlaceholder: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  thumbnailPlaceholderText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  thumbnailPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.sm,
    gap: SPACING.md,
  },
  thumbnailMainPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  thumbnailPreview: {
    width: 80,
    height: 45,
    borderRadius: RADIUS.sm,
  },
  thumbnailInfo: {
    flex: 1,
    gap: SPACING.xs,
  },
  thumbnailName: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  thumbnailActionButton: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbnailRemove: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.xs,
  },
  thumbnailAutoLabel: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.xs,
  },
  inputGroup: {
    gap: SPACING.sm,
  },
  inputLabel: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  textInput: {
    minHeight: 48,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  textAreaInput: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.base,
    minHeight: 100,
  },
  charCount: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.xs,
    textAlign: 'right',
  },
  tipsSection: {
    padding: SPACING.lg,
    borderRadius: RADIUS.md,
    gap: SPACING.sm,
  },
  tipsTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  tipText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    lineHeight: TYPOGRAPHY.fontSize.sm * TYPOGRAPHY.lineHeight.relaxed,
  },
  errorContainer: {
    padding: SPACING.lg,
    borderRadius: RADIUS.md,
    gap: SPACING.sm,
  },
  errorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  errorTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  errorText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    lineHeight: TYPOGRAPHY.fontSize.sm * TYPOGRAPHY.lineHeight.relaxed,
  },
  upgradeButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    marginTop: SPACING.sm,
    gap: SPACING.sm,
  },
  upgradeButtonText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  limitNotice: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  limitNoticeText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    textAlign: 'center',
  },
  upgradeLink: {
    textDecorationLine: 'underline',
    fontFamily: TYPOGRAPHY.fontFamily.medium,
  },
});

export const UploadModal = memo(UploadModalComponent);
