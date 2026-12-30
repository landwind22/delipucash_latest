import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  View,
  Text,
  TextInput,
  FlatList,
  StyleSheet,
  Pressable,
  Keyboard,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Send } from 'lucide-react-native';
import { DARK_COLORS, SPACING, TYPOGRAPHY, RADIUS } from '@/utils/theme';
import { useReducedMotion } from '@/utils/accessibility';
import { useKeyboardVisible } from '@/hooks/useKeyboardVisible';
import { FONT_SCALE } from '@/hooks/useResponsiveLayout';
import { useSSEEvent } from '@/services/sse/useSSE';
import { useSendLivestreamChat } from '@/services/videoHooks';
import type { LivestreamChatPayload } from '@/services/sse/types';

export interface LiveChatProps {
  sessionId: string;
  inputEnabled?: boolean;
  maxHeight?: number;
}

interface ChatMessage {
  id: string;
  userId: string;
  userName: string;
  text: string;
  timestamp: string;
}

const MAX_MESSAGES = 100;
const MAX_MESSAGE_LENGTH = 200;

export const LiveChat = memo<LiveChatProps>(({
  sessionId,
  inputEnabled = true,
  maxHeight = 280,
}) => {
  const insets = useSafeAreaInsets();
  const isKeyboardVisible = useKeyboardVisible();
  const reduceMotion = useReducedMotion();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const shouldScrollToEndRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const isSendingRef = useRef(false);
  const activeSessionIdRef = useRef(sessionId);
  const scrollFrameRef = useRef<number | null>(null);
  const sendChat = useSendLivestreamChat();

  useEffect(() => {
    activeSessionIdRef.current = sessionId;
    setMessages([]);
    setInputText('');
    isNearBottomRef.current = true;
    shouldScrollToEndRef.current = false;
  }, [sessionId]);

  useEffect(() => {
    if (!shouldScrollToEndRef.current) return;
    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current);
    }
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      shouldScrollToEndRef.current = false;
      flatListRef.current?.scrollToEnd({ animated: !reduceMotion });
    });
  }, [messages.length, reduceMotion]);

  useEffect(() => {
    return () => {
      if (scrollFrameRef.current !== null) {
        cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = null;
      }
    };
  }, []);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    isNearBottomRef.current =
      contentSize.height - (contentOffset.y + layoutMeasurement.height) <= 48;
  }, []);

  useSSEEvent<LivestreamChatPayload>('livestream.chat', useCallback((data) => {
    if (data.sessionId !== sessionId) return;

    const msg: ChatMessage = {
      id: data.messageId,
      userId: data.userId,
      userName: data.userName,
      text: data.text,
      timestamp: data.timestamp,
    };

    if (isNearBottomRef.current) {
      shouldScrollToEndRef.current = true;
    }

    setMessages((prev) => {
      if (prev.some((existing) => existing.id === msg.id)) {
        return prev;
      }
      const next = [...prev, msg];
      return next.length > MAX_MESSAGES ? next.slice(-MAX_MESSAGES) : next;
    });
  }, [sessionId]));

  const handleSend = useCallback(() => {
    const text = inputText.trim();
    if (!text || !sessionId || isSendingRef.current || sendChat.isPending) return;
    const sentSessionId = sessionId;
    isSendingRef.current = true;

    sendChat.mutate(
      { sessionId: sentSessionId, text },
      {
        onSuccess: () => {
          if (activeSessionIdRef.current === sentSessionId) {
            setInputText('');
            Keyboard.dismiss();
          }
        },
        onError: (err) => {
          if (activeSessionIdRef.current === sentSessionId) {
            Alert.alert(
              'Message Not Sent',
              err instanceof Error ? err.message : 'Unable to send chat message. Please try again.',
            );
          }
        },
        onSettled: () => {
          isSendingRef.current = false;
        },
      },
    );
  }, [inputText, sessionId, sendChat]);

  const renderMessage = useCallback(({ item }: ListRenderItemInfo<ChatMessage>) => (
    <View style={styles.messageRow}>
      <Text
        allowFontScaling
        maxFontSizeMultiplier={FONT_SCALE.body}
        style={styles.userName}
        numberOfLines={1}
      >
        {item.userName}
      </Text>
      <Text
        allowFontScaling
        maxFontSizeMultiplier={FONT_SCALE.body}
        style={styles.messageText}
        numberOfLines={2}
      >
        {item.text}
      </Text>
    </View>
  ), []);

  const keyExtractor = useCallback((item: ChatMessage) => item.id, []);
  const canSend = Boolean(inputText.trim()) && !sendChat.isPending;

  return (
    <View
      style={[
        styles.container,
        {
          maxHeight,
          bottom: isKeyboardVisible ? SPACING.sm : Math.max(120, insets.bottom + 120),
          paddingLeft: Math.max(SPACING.md, insets.left + SPACING.sm),
          paddingRight: Math.max(SPACING.md, insets.right + SPACING.sm),
        },
      ]}
    >
      <FlatList
        ref={flatListRef}
        data={messages}
        renderItem={renderMessage}
        keyExtractor={keyExtractor}
        style={styles.messageList}
        contentContainerStyle={styles.messageListContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onScroll={handleScroll}
        scrollEventThrottle={16}
        onContentSizeChange={() => {
          if (shouldScrollToEndRef.current) {
            shouldScrollToEndRef.current = false;
            flatListRef.current?.scrollToEnd({ animated: !reduceMotion });
          }
        }}
        removeClippedSubviews
        maxToRenderPerBatch={10}
        windowSize={5}
      />

      {messages.length === 0 && (
        <View style={styles.emptyState} pointerEvents="none">
          <Text
            allowFontScaling
            maxFontSizeMultiplier={FONT_SCALE.body}
            style={styles.emptyText}
          >
            Chat messages will appear here
          </Text>
        </View>
      )}

      {inputEnabled && (
        <View style={styles.inputBar}>
          <TextInput
            style={styles.textInput}
            value={inputText}
            onChangeText={setInputText}
            placeholder="Say something..."
            placeholderTextColor="rgba(255, 255, 255, 0.72)"
            maxLength={MAX_MESSAGE_LENGTH}
            returnKeyType="send"
            onSubmitEditing={handleSend}
            blurOnSubmit={false}
            accessibilityLabel="Live chat message"
          />
          <Pressable
            onPress={handleSend}
            disabled={!canSend}
            style={[
              styles.sendButton,
              {
                backgroundColor: canSend ? DARK_COLORS.primary : 'rgba(255, 255, 255, 0.16)',
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Send chat message"
            accessibilityState={{ disabled: !canSend }}
          >
            <Send
              size={18}
              color={canSend ? '#FFFFFF' : 'rgba(255, 255, 255, 0.5)'}
            />
          </Pressable>
        </View>
      )}
    </View>
  );
});

LiveChat.displayName = 'LiveChat';

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  messageList: {
    flex: 1,
  },
  messageListContent: {
    paddingVertical: SPACING.xs,
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: SPACING.xs,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    marginBottom: SPACING.xs,
    gap: SPACING.xs,
  },
  userName: {
    color: '#B4B4FF',
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    flexShrink: 0,
  },
  messageText: {
    color: '#FFFFFF',
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    flex: 1,
  },
  emptyState: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 56,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    color: 'rgba(255, 255, 255, 0.85)',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontStyle: 'italic',
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.xs,
    gap: SPACING.xs,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.xs,
    backgroundColor: 'rgba(0, 0, 0, 0.68)',
  },
  textInput: {
    flex: 1,
    minHeight: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    color: '#FFFFFF',
    paddingHorizontal: SPACING.sm,
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
  },
  sendButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: RADIUS.sm,
    justifyContent: 'center',
    alignItems: 'center',
  },
});

export default LiveChat;
