import React, { memo, useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
  ActivityIndicator,
  Alert,
  RefreshControl,
  BackHandler,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import Animated, {
  cancelAnimation,
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import {
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  X,
  Heart,
  Send,
  MessageCircle,
  BadgeCheck,
  RotateCcw,
} from 'lucide-react-native';
import * as Haptics from '@/utils/haptics';
import { useReducedMotion } from '@/utils/accessibility';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  RADIUS,
  SHADOWS,
  Z_INDEX,
  ICON_SIZE,
  COMPONENT_SIZE,
  withAlpha,
} from '@/utils/theme';
import { Comment } from '@/types';

// ============================================================================
// CONSTANTS
// ============================================================================

const DRAG_THRESHOLD = 100;
const AVATAR_SIZE = 36;
const MAX_COMMENT_LENGTH = 500;

// ============================================================================
// TYPES
// ============================================================================

export interface VideoCommentsSheetProps {
  /** Whether the sheet is visible */
  visible: boolean;
  /** Video ID to load comments for */
  videoId: string;
  /** Video creator ID used to mark Creator badge accurately */
  creatorId?: string;
  /** Comments data from React Query (single source of truth) */
  comments?: Comment[];
  /** Total comment count from server pagination */
  totalCount?: number;
  /** Whether comments are loading */
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  /** Close handler */
  onClose: () => void;
  /** Add comment handler */
  onAddComment?: (text: string) => Promise<void>;
  /** Like comment handler */
  onLikeComment?: (commentId: string) => void;
  /** Reply to comment handler */
  onReplyComment?: (commentId: string, text: string) => Promise<void>;
  /** Load more comments (pagination) */
  onLoadMore?: () => void;
  /** Whether more comments are available */
  hasMore?: boolean;
  /** Whether more comments are loading */
  isLoadingMore?: boolean;
  /** Refresh handler */
  onRefresh?: () => void;
  /** Whether refreshing */
  isRefreshing?: boolean;
  /** Test ID */
  testID?: string;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

const formatTimeAgo = (dateString: string): string => {
  if (!dateString) return '';
  const date = new Date(dateString);
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return '';
  const now = Date.now();
  const diffMs = Math.max(0, now - ts);
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
};

const getCommentAuthorName = (comment: Comment): string => {
  const first = comment.user?.firstName?.trim() || '';
  const last = comment.user?.lastName?.trim() || '';
  const fullName = `${first} ${last}`.trim();

  if (fullName) return fullName;
  if (comment.userId === 'current_user' || comment.userId === 'currentUser') return 'You';
  return 'User';
};

const getCommentAuthorInitial = (comment: Comment): string => {
  const name = getCommentAuthorName(comment);
  return name.charAt(0).toUpperCase() || 'U';
};

// ============================================================================
// COMMENT ITEM — stable callbacks via ID-based pattern
// ============================================================================

interface CommentItemProps {
  comment: Comment;
  creatorId?: string;
  onLike: (commentId: string) => void;
  onReply: (commentId: string) => void;
  isLiked: boolean;
}

const CommentItem = memo(({ comment, creatorId, onLike, onReply, isLiked }: CommentItemProps) => {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const likeScale = useSharedValue(1);

  useEffect(() => {
    return () => {
      cancelAnimation(likeScale);
    };
  }, [likeScale]);

  const displayLikes = (comment.likes || 0) + (isLiked ? 1 : 0);
  const isCreator = Boolean(creatorId && comment.userId === creatorId);
  const authorName = getCommentAuthorName(comment);
  const timeLabel = formatTimeAgo(comment.createdAt);

  const handleLike = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (!reducedMotion) {
      likeScale.value = withSpring(1.3, { damping: 6, stiffness: 400 }, (finished) => {
        if (finished) likeScale.value = withSpring(1);
      });
    }
    onLike(comment.id);
  }, [onLike, comment.id, likeScale, reducedMotion]);

  const handleReply = useCallback(() => {
    onReply(comment.id);
  }, [onReply, comment.id]);

  const likeStyle = useAnimatedStyle(() => ({
    transform: [{ scale: likeScale.value }],
  }));

  return (
    <View style={styles.commentItem}>
      <View style={[styles.avatar, { backgroundColor: colors.border }]}>
        {comment.user?.avatar ? (
          <ExpoImage
            source={{ uri: comment.user.avatar }}
            style={styles.avatarImage}
            contentFit="cover"
            cachePolicy="memory-disk"
            recyclingKey={comment.id}
            transition={reducedMotion ? 0 : 120}
            accessibilityLabel={`${authorName}'s avatar`}
          />
        ) : (
          <Text style={[styles.avatarText, { color: colors.text }]}>
            {getCommentAuthorInitial(comment)}
          </Text>
        )}
      </View>

      <View style={styles.commentContent}>
        <View style={styles.commentHeader}>
          <View style={styles.commentAuthorRow}>
            <Text style={[styles.commentAuthor, { color: colors.text }]}>
              {authorName}
            </Text>
            {isCreator && (
              <BadgeCheck
                size={14}
                color={colors.primary}
                strokeWidth={2.5}
                accessibilityLabel="Creator"
              />
            )}
          </View>
          {timeLabel ? (
            <Text style={[styles.commentTime, { color: colors.textMuted }]}>
              {timeLabel}
            </Text>
          ) : null}
        </View>

        <Text style={[styles.commentText, { color: colors.text }]}>
          {comment.text}
        </Text>

        <View style={styles.commentActions}>
          <Pressable
            onPress={handleLike}
            style={styles.commentAction}
            accessibilityRole="button"
            accessibilityLabel={`${isLiked ? 'Unlike' : 'Like'} comment. ${displayLikes} likes`}
            accessibilityState={{ selected: isLiked }}
          >
            <Animated.View style={likeStyle}>
              <Heart
                size={16}
                color={isLiked ? colors.error : colors.textMuted}
                fill={isLiked ? colors.error : 'transparent'}
              />
            </Animated.View>
            <Text style={[styles.commentActionText, { color: colors.textMuted }]}>
              {displayLikes}
            </Text>
          </Pressable>

          <Pressable
            onPress={handleReply}
            style={styles.commentAction}
            accessibilityRole="button"
            accessibilityLabel="Reply to comment"
          >
            <MessageCircle size={16} color={colors.textMuted} />
            <Text style={[styles.commentActionText, { color: colors.textMuted }]}>
              Reply
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

CommentItem.displayName = 'CommentItem';

// ============================================================================
// LOADING SKELETON
// ============================================================================

const CommentSkeleton = memo(() => {
  const { colors } = useTheme();
  return (
    <View style={styles.commentItem} accessibilityLabel="Loading comment">
      <View style={[styles.avatar, { backgroundColor: withAlpha(colors.border, 0.5) }]} />
      <View style={styles.commentContent}>
        <View style={[styles.skeletonLine, styles.skeletonShort, { backgroundColor: withAlpha(colors.border, 0.5) }]} />
        <View style={[styles.skeletonLine, styles.skeletonLong, { backgroundColor: withAlpha(colors.border, 0.3) }]} />
        <View style={[styles.skeletonLine, styles.skeletonMedium, { backgroundColor: withAlpha(colors.border, 0.3) }]} />
      </View>
    </View>
  );
});

CommentSkeleton.displayName = 'CommentSkeleton';

// ============================================================================
// MAIN COMPONENT
// ============================================================================

function VideoCommentsSheetComponent({
  visible,
  videoId,
  creatorId,
  comments: propComments,
  totalCount,
  isLoading,
  isError,
  errorMessage,
  onRetry,
  onClose,
  onAddComment,
  onLikeComment,
  onReplyComment,
  onLoadMore,
  hasMore,
  isLoadingMore,
  onRefresh,
  isRefreshing,
  testID,
}: VideoCommentsSheetProps): React.ReactElement | null {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const { sheetMaxWidth } = useResponsiveLayout();
  const { height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const inputRef = useRef<TextInput>(null);
  const listRef = useRef<FlatList>(null);
  const overlayRef = useRef<View>(null);

  const SHEET_MAX_HEIGHT = screenHeight * 0.75;

  const translateY = useSharedValue(SHEET_MAX_HEIGHT);
  const backdropOpacity = useSharedValue(0);

  const comments = useMemo(
    () => (propComments || []).map((comment) => ({
      ...comment,
      likes: comment.likes || 0,
    })),
    [propComments],
  );

  const displayCount = totalCount ?? comments.length;

  const [newComment, setNewComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [likedComments, setLikedComments] = useState<Set<string>>(new Set());
  const [replyTarget, setReplyTarget] = useState<{ id: string; name: string } | null>(null);
  const [androidKeyboardOffset, setAndroidKeyboardOffset] = useState(0);
  const [isAndroidKeyboardVisible, setIsAndroidKeyboardVisible] = useState(false);

  const activeVideoIdRef = useRef(videoId);
  const submitSeqRef = useRef(0);
  const measureSeqRef = useRef(0);
  const isClosingRef = useRef(false);
  const prevVisibleRef = useRef(visible);

  useEffect(() => {
    if (Platform.OS !== 'android' || !visible) {
      measureSeqRef.current += 1;
      setIsAndroidKeyboardVisible(false);
      setAndroidKeyboardOffset(0);
      return;
    }
    let cancelled = false;
    const applyKeyboard = (rawHeight: number, screenY?: number) => {
      if (rawHeight <= 0) return;
      const seq = ++measureSeqRef.current;
      setIsAndroidKeyboardVisible(true);
      if (overlayRef.current?.measureInWindow && typeof screenY === 'number' && screenY > 0) {
        overlayRef.current.measureInWindow((_x, y, _w, h) => {
          if (cancelled || seq !== measureSeqRef.current) return;
          if (Number.isFinite(y) && Number.isFinite(h) && h > 0) {
            setAndroidKeyboardOffset(Math.max(0, y + h + insets.top - screenY));
          } else {
            setAndroidKeyboardOffset(rawHeight);
          }
        });
      } else {
        setAndroidKeyboardOffset(rawHeight);
      }
    };
    const initialMetrics = Keyboard.isVisible?.() ? Keyboard.metrics?.() : undefined;
    if (initialMetrics && initialMetrics.height > 0) {
      applyKeyboard(initialMetrics.height, initialMetrics.screenY);
    }
    const showSub = Keyboard.addListener('keyboardDidShow', (event) => {
      applyKeyboard(event.endCoordinates?.height ?? 0, event.endCoordinates?.screenY);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      measureSeqRef.current += 1;
      setIsAndroidKeyboardVisible(false);
      setAndroidKeyboardOffset(0);
    });
    return () => {
      cancelled = true;
      measureSeqRef.current += 1;
      showSub.remove();
      hideSub.remove();
    };
  }, [visible, insets.top]);

  useEffect(() => {
    activeVideoIdRef.current = videoId;
    submitSeqRef.current += 1;
    setNewComment('');
    setReplyTarget(null);
    setLikedComments(new Set());
    setIsSubmitting(false);
  }, [videoId]);

  useEffect(() => {
    return () => {
      cancelAnimation(translateY);
      cancelAnimation(backdropOpacity);
    };
  }, [translateY, backdropOpacity]);

  useEffect(() => {
    const justOpened = visible && !prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (justOpened) {
      isClosingRef.current = false;
    }
    if (visible) {
      if (isClosingRef.current) return;
      if (reducedMotion) {
        translateY.value = 0;
        backdropOpacity.value = 0.5;
      } else {
        translateY.value = withSpring(0, { damping: 25, stiffness: 300 });
        backdropOpacity.value = withTiming(0.5, { duration: 200 });
      }
    } else {
      isClosingRef.current = false;
      translateY.value = reducedMotion
        ? SHEET_MAX_HEIGHT
        : withTiming(SHEET_MAX_HEIGHT, { duration: 200 });
      backdropOpacity.value = reducedMotion ? 0 : withTiming(0, { duration: 200 });
    }
  }, [visible, reducedMotion, translateY, backdropOpacity, SHEET_MAX_HEIGHT]);

  const resetClosing = useCallback(() => {
    isClosingRef.current = false;
  }, []);

  const handleClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    Keyboard.dismiss();
    if (reducedMotion) {
      translateY.value = SHEET_MAX_HEIGHT;
      backdropOpacity.value = 0;
      onClose();
      return;
    }
    backdropOpacity.value = withTiming(0, { duration: 200 });
    translateY.value = withTiming(SHEET_MAX_HEIGHT, { duration: 200 }, (finished) => {
      if (finished) {
        runOnJS(onClose)();
      } else {
        runOnJS(resetClosing)();
      }
    });
  }, [reducedMotion, translateY, backdropOpacity, onClose, resetClosing, SHEET_MAX_HEIGHT]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, handleClose]);

  const handleSubmitComment = useCallback(async () => {
    const trimmed = newComment.trim();
    if (!trimmed || isSubmitting) return;

    const seq = ++submitSeqRef.current;
    const submitVideoId = videoId;
    const currentReply = replyTarget;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setIsSubmitting(true);

    try {
      if (currentReply && onReplyComment) {
        await onReplyComment(currentReply.id, trimmed);
      } else if (currentReply && onAddComment) {
        const payload = (
          trimmed.startsWith('@') ? trimmed : `@${currentReply.name} ${trimmed}`
        ).slice(0, MAX_COMMENT_LENGTH);
        await onAddComment(payload);
      } else if (onAddComment) {
        await onAddComment(trimmed);
      }
      if (seq !== submitSeqRef.current || activeVideoIdRef.current !== submitVideoId) return;
      setNewComment('');
      setReplyTarget(null);
      listRef.current?.scrollToOffset({ offset: 0, animated: !reducedMotion });
    } catch (error) {
      if (seq !== submitSeqRef.current || activeVideoIdRef.current !== submitVideoId) return;
      const message = error instanceof Error ? error.message : 'Something went wrong';
      Alert.alert('Comment failed', message);
    } finally {
      if (seq === submitSeqRef.current && activeVideoIdRef.current === submitVideoId) {
        setIsSubmitting(false);
      }
    }
  }, [newComment, isSubmitting, videoId, replyTarget, onReplyComment, onAddComment, reducedMotion]);

  const handleLikeComment = useCallback((commentId: string) => {
    setLikedComments((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(commentId)) {
        newSet.delete(commentId);
      } else {
        newSet.add(commentId);
      }
      return newSet;
    });
    onLikeComment?.(commentId);
  }, [onLikeComment]);

  const commentsRef = useRef(comments);
  useEffect(() => {
    commentsRef.current = comments;
  }, [comments]);

  const handleReply = useCallback((commentId: string) => {
    const match = commentsRef.current.find((c) => c.id === commentId);
    setReplyTarget({ id: commentId, name: match ? getCommentAuthorName(match) : 'comment' });
    inputRef.current?.focus();
  }, []);

  const handleEmptyPress = useCallback(() => {
    inputRef.current?.focus();
  }, []);

  const handleEndReached = useCallback(() => {
    if (hasMore && !isLoadingMore) {
      onLoadMore?.();
    }
  }, [hasMore, isLoadingMore, onLoadMore]);

  const commentKeyExtractor = useCallback((item: Comment) => item.id, []);

  const renderComment = useCallback(
    ({ item }: { item: Comment }) => (
      <CommentItem
        comment={item}
        creatorId={creatorId}
        onLike={handleLikeComment}
        onReply={handleReply}
        isLiked={likedComments.has(item.id)}
      />
    ),
    [creatorId, handleLikeComment, handleReply, likedComments],
  );

  const loadingComponent = useMemo(
    () => (
      <View>
        <CommentSkeleton />
        <CommentSkeleton />
        <CommentSkeleton />
        <CommentSkeleton />
      </View>
    ),
    [],
  );

  const commentsEmptyComponent = useMemo(
    () => (
      <Pressable
        onPress={handleEmptyPress}
        style={styles.emptyContainer}
        accessibilityRole="button"
        accessibilityLabel="No comments yet. Tap to add the first comment."
      >
        <MessageCircle size={48} color={colors.textMuted} />
        <Text style={[styles.emptyText, { color: colors.textMuted }]}>
          No comments yet. Be the first!
        </Text>
      </Pressable>
    ),
    [colors.textMuted, handleEmptyPress],
  );

  const listFooterComponent = useMemo(
    () =>
      isLoadingMore ? (
        <View style={styles.loadingMore}>
          <ActivityIndicator size="small" color={colors.textMuted} />
        </View>
      ) : null,
    [isLoadingMore, colors.textMuted],
  );

  const startY = useSharedValue(0);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .onStart(() => {
          startY.value = translateY.value;
        })
        .onUpdate((event) => {
          const newY = startY.value + event.translationY;
          translateY.value = Math.max(0, newY);
        })
        .onEnd((event) => {
          if (event.translationY > DRAG_THRESHOLD || event.velocityY > 500) {
            runOnJS(handleClose)();
          } else {
            runOnJS(resetClosing)();
            translateY.value = reducedMotion ? 0 : withSpring(0, { damping: 25 });
          }
        }),
    [startY, translateY, handleClose, resetClosing, reducedMotion],
  );

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  if (!visible) return null;

  const replyPrefix = replyTarget && !onReplyComment ? `@${replyTarget.name} ` : '';
  const effectiveMaxLength = Math.max(1, MAX_COMMENT_LENGTH - replyPrefix.length);
  const charCount = newComment.length;
  const charWarning = charCount > effectiveMaxLength * 0.9;

  return (
    <View
      ref={overlayRef}
      style={styles.overlay}
      testID={testID}
      accessibilityViewIsModal={true}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={handleClose}
        accessibilityRole="button"
        accessibilityLabel="Close comments"
      >
        <Animated.View
          style={[styles.backdrop, { backgroundColor: '#000000' }, backdropStyle]}
        />
      </Pressable>

      <KeyboardAvoidingView
        style={[
          styles.keyboardAvoider,
          androidKeyboardOffset > 0 && {
            paddingBottom: androidKeyboardOffset,
            paddingTop: insets.top,
          },
        ]}
        pointerEvents="box-none"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
        testID={testID ? `${testID}-kav` : undefined}
      >
        <Animated.View
          style={[
            styles.sheet,
            sheetStyle,
            {
              backgroundColor: colors.card,
              maxHeight: SHEET_MAX_HEIGHT,
              maxWidth: sheetMaxWidth,
              width: '100%',
              alignSelf: 'center',
              paddingBottom: isAndroidKeyboardVisible ? 0 : insets.bottom,
              paddingLeft: insets.left,
              paddingRight: insets.right,
              borderColor: withAlpha(colors.border, 0.15),
            },
          ]}
        >
          <GestureDetector gesture={panGesture}>
            <View>
              <View style={styles.handleContainer}>
                <View style={[styles.handle, { backgroundColor: colors.border }]} />
              </View>

              <View style={[styles.header, { borderBottomColor: colors.border }]}>
                <Text
                  style={[styles.headerTitle, { color: colors.text }]}
                  accessibilityRole="header"
                  accessibilityLiveRegion="polite"
                >
                  {displayCount} {displayCount === 1 ? 'Comment' : 'Comments'}
                </Text>
                <Pressable
                  onPress={handleClose}
                  style={styles.closeButton}
                  accessibilityRole="button"
                  accessibilityLabel="Close comments"
                >
                  <X size={ICON_SIZE.lg} color={colors.text} />
                </Pressable>
              </View>
            </View>
          </GestureDetector>

            {isLoading ? (
              loadingComponent
            ) : isError && comments.length === 0 ? (
              <View style={styles.emptyContainer} accessibilityRole="alert">
                <MessageCircle size={48} color={colors.textMuted} />
                <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                  {errorMessage || 'Unable to load comments.'}
                </Text>
                {onRetry && (
                  <Pressable
                    onPress={onRetry}
                    style={[styles.retryButton, { backgroundColor: colors.primary }]}
                    accessibilityRole="button"
                    accessibilityLabel="Retry loading comments"
                  >
                    <RotateCcw size={16} color={colors.primaryText} />
                    <Text style={[styles.retryText, { color: colors.primaryText }]}>
                      Retry
                    </Text>
                  </Pressable>
                )}
              </View>
            ) : (
              <FlatList
                ref={listRef}
                data={comments}
                keyExtractor={commentKeyExtractor}
                renderItem={renderComment}
                contentContainerStyle={styles.listContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={commentsEmptyComponent}
                ListFooterComponent={listFooterComponent}
                onEndReached={handleEndReached}
                onEndReachedThreshold={0.3}
                refreshControl={
                  onRefresh ? (
                    <RefreshControl
                      refreshing={isRefreshing ?? false}
                      onRefresh={onRefresh}
                      tintColor={colors.textMuted}
                      colors={[colors.primary]}
                    />
                  ) : undefined
                }
                removeClippedSubviews={false}
                maxToRenderPerBatch={10}
                windowSize={7}
                initialNumToRender={8}
              />
            )}

            <View style={[styles.inputContainer, { borderTopColor: colors.border }]}>
              {replyTarget && (
                <View style={styles.replyingContainer}>
                  <Text style={[styles.replyingText, { color: colors.textMuted }]}>
                    Replying to {replyTarget.name}
                  </Text>
                  <Pressable
                    onPress={() => setReplyTarget(null)}
                    style={styles.replyDismiss}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel reply"
                  >
                    <X size={14} color={colors.textMuted} />
                  </Pressable>
                </View>
              )}
              <View style={styles.inputRow}>
                <View style={styles.inputWrapper}>
                  <TextInput
                    ref={inputRef}
                    style={[
                      styles.input,
                      {
                        backgroundColor: colors.background,
                        color: colors.text,
                        borderColor: colors.border,
                      },
                    ]}
                    placeholder="Add a comment..."
                    placeholderTextColor={colors.textMuted}
                    value={newComment}
                    onChangeText={setNewComment}
                    multiline
                    maxLength={effectiveMaxLength}
                    accessibilityLabel="Comment input"
                    accessibilityHint={`${Math.max(0, effectiveMaxLength - charCount)} characters remaining`}
                  />
                  {charCount > 0 && (
                    <Text
                      style={[
                        styles.charCounter,
                        { color: charWarning ? colors.error : colors.textMuted },
                      ]}
                    >
                      {charCount}/{effectiveMaxLength}
                    </Text>
                  )}
                </View>
                <Pressable
                  onPress={handleSubmitComment}
                  disabled={!newComment.trim() || isSubmitting}
                  style={[
                    styles.sendButton,
                    {
                      backgroundColor: newComment.trim() ? colors.primary : colors.border,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Send comment"
                  accessibilityState={{ disabled: !newComment.trim() || isSubmitting }}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color={colors.primaryText} />
                  ) : (
                    <Send size={18} color={colors.primaryText} />
                  )}
                </Pressable>
              </View>
            </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
}

// ============================================================================
// STYLES
// ============================================================================

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: Z_INDEX.modal,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  keyboardAvoider: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
  },
  sheet: {
    flexShrink: 1,
    borderTopLeftRadius: RADIUS['2xl'],
    borderTopRightRadius: RADIUS['2xl'],
    overflow: 'hidden',
    ...SHADOWS.lg,
    borderWidth: 1,
    borderBottomWidth: 0,
  },
  handleContainer: {
    alignItems: 'center',
    paddingVertical: SPACING.sm,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 2.5,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.sm,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.lg,
  },
  closeButton: {
    padding: SPACING.xs,
    minWidth: COMPONENT_SIZE.touchTarget,
    minHeight: COMPONENT_SIZE.touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    padding: SPACING.md,
    flexGrow: 1,
  },
  commentItem: {
    flexDirection: 'row',
    marginBottom: SPACING.lg,
  },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACING.sm,
  },
  avatarText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  avatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: AVATAR_SIZE / 2,
  },
  commentContent: {
    flex: 1,
  },
  commentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xs,
    marginBottom: SPACING.xxs,
  },
  commentAuthorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xxs,
  },
  commentAuthor: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  commentTime: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.xs,
  },
  commentText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    lineHeight: TYPOGRAPHY.fontSize.sm * 1.4,
    marginBottom: SPACING.xs,
  },
  commentActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
  },
  commentAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    minWidth: COMPONENT_SIZE.touchTarget,
    minHeight: COMPONENT_SIZE.touchTarget,
    justifyContent: 'center',
  },
  commentActionText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.xs,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: SPACING['4xl'],
    gap: SPACING.md,
  },
  emptyText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
    textAlign: 'center',
  },
  retryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.full,
    minHeight: COMPONENT_SIZE.touchTarget,
  },
  retryText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  loadingMore: {
    paddingVertical: SPACING.md,
    alignItems: 'center',
  },
  inputContainer: {
    borderTopWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  replyingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: SPACING.xs,
  },
  replyingText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.xs,
  },
  replyDismiss: {
    minWidth: COMPONENT_SIZE.touchTarget,
    minHeight: COMPONENT_SIZE.touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: SPACING.sm,
  },
  inputWrapper: {
    flex: 1,
  },
  input: {
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.base,
    maxHeight: 100,
  },
  charCounter: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.xs,
    textAlign: 'right',
    paddingTop: SPACING.xxs,
    paddingRight: SPACING.xs,
  },
  sendButton: {
    width: COMPONENT_SIZE.touchTarget,
    height: COMPONENT_SIZE.touchTarget,
    borderRadius: COMPONENT_SIZE.touchTarget / 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Skeleton loading styles
  skeletonLine: {
    height: 12,
    borderRadius: RADIUS.sm,
    marginBottom: SPACING.xs,
  },
  skeletonShort: {
    width: '40%',
  },
  skeletonMedium: {
    width: '70%',
  },
  skeletonLong: {
    width: '90%',
  },
});

// ============================================================================
// EXPORTS
// ============================================================================

export const VideoCommentsSheet = memo(VideoCommentsSheetComponent);
export default VideoCommentsSheet;
