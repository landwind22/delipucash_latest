import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { router, type Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import {
  AlertCircle as AlertCircleIcon,
  ArrowLeft,
  MessageCircle,
  RefreshCw,
  Settings as SettingsIcon,
  WifiOff,
} from 'lucide-react-native';
import * as Haptics from '@/utils/haptics';

import { useStatusBar } from '@/hooks/useStatusBar';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';
import { useReducedMotion } from '@/utils/accessibility';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import useUser from '@/utils/useUser';
import {
  COMPONENT_SIZE,
  ICON_SIZE,
  RADIUS,
  SPACING,
  type ThemeColors,
  useTheme,
  withAlpha,
} from '@/utils/theme';
import {
  CHAT_ERROR_MESSAGES,
  CHAT_STATUS_LABELS,
  getTawkConfig,
  type ChatErrorKind,
} from '@/utils/tawkConfig';

const WHATSAPP_NUMBER = '256773336896';
const WHATSAPP_MESSAGE = encodeURIComponent(
  'Hello, I need help with my DelipuCash account',
);
const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}?text=${WHATSAPP_MESSAGE}`;
const WHATSAPP_SAFE_BG = '#0F7A6E';

const CHROME_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const WIDGET_TIMEOUT_MS = 25_000;

type ShouldStartLoadRequest = Parameters<
  NonNullable<React.ComponentProps<typeof WebView>['onShouldStartLoadWithRequest']>
>[0];

type ChatState = 'loading' | 'ready' | 'error';

function safeScriptJson(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const ALLOWED_BLOB_PREFIX = /^blob:https:\/\/(?:[a-z0-9-]+\.)*tawk\.to\//i;
const UNSAFE_URL_CHARS = /[\s\\\u0000-\u001f\u007f]/;
const HTTP_AUTHORITY = /^https?:\/\/([^/?#]+)/i;

function parseCleanAuthority(
  url: string,
): { scheme: string; host: string; port: string; hasUserInfo: boolean } | null {
  if (!url || UNSAFE_URL_CHARS.test(url)) return null;
  const schemeMatch = url.match(/^([a-z][a-z0-9+.-]*):/i);
  if (!schemeMatch) return null;
  const scheme = schemeMatch[1].toLowerCase();
  if (scheme === 'http' || scheme === 'https') {
    const authMatch = url.match(HTTP_AUTHORITY);
    if (!authMatch) return null;
    const authority = authMatch[1];
    const hasUserInfo = authority.includes('@');
    const hostPort = hasUserInfo ? authority.slice(authority.lastIndexOf('@') + 1) : authority;
    if (!hostPort || hostPort.startsWith('[')) return null;
    const colonIdx = hostPort.indexOf(':');
    const host = (colonIdx === -1 ? hostPort : hostPort.slice(0, colonIdx)).toLowerCase();
    const port = colonIdx === -1 ? '' : hostPort.slice(colonIdx + 1);
    if (!host || (port && !/^\d+$/.test(port))) return null;
    return { scheme, host, port, hasUserInfo };
  }
  return { scheme, host: '', port: '', hasUserInfo: false };
}

function isValidErrorKind(value: unknown): value is Exclude<ChatErrorKind, 'NONE'> {
  return (
    typeof value === 'string' &&
    value !== 'NONE' &&
    Object.prototype.hasOwnProperty.call(CHAT_ERROR_MESSAGES, value)
  );
}

export function isAllowedLiveChatNavigation(url: string): boolean {
  if (!url || UNSAFE_URL_CHARS.test(url)) return false;
  const lower = url.toLowerCase();
  if (lower === 'about:blank' || lower === 'about:srcdoc') return true;
  if (ALLOWED_BLOB_PREFIX.test(url)) return true;
  const parsed = parseCleanAuthority(url);
  if (!parsed || parsed.scheme !== 'https' || parsed.hasUserInfo) return false;
  if (parsed.port && parsed.port !== '443') return false;
  return parsed.host === 'tawk.to' || parsed.host.endsWith('.tawk.to');
}

export function isSafeExternalChatUrl(url: string): boolean {
  const parsed = parseCleanAuthority(url);
  if (!parsed) return false;
  if (parsed.scheme === 'mailto') {
    return url.slice('mailto:'.length).length > 0;
  }
  if (parsed.scheme === 'https' || parsed.scheme === 'http') {
    return !parsed.hasUserInfo && parsed.host.length > 0;
  }
  return false;
}

function buildTawkChatUrl(propertyId: string, widgetId: string): string {
  return `https://tawk.to/chat/${encodeURIComponent(propertyId)}/${encodeURIComponent(widgetId)}`;
}

function buildSetAttributesStatement(params: {
  userName: string;
  userEmail: string;
  userPhone: string;
  userId: string;
}): string {
  return `try{var _api=window.Tawk_API;if(_api && typeof _api.setAttributes==='function'){_api.setAttributes({
    name:${safeScriptJson(params.userName)},
    email:${safeScriptJson(params.userEmail)},
    userId:${safeScriptJson(params.userId)},
    phone:${safeScriptJson(params.userPhone)},
    platform:${safeScriptJson(Platform.OS)},
    app:'DelipuCash'
  },function(){});}}catch(e){}`;
}

function buildPreInjectedJS(params: { userName: string; userEmail: string }): string {
  return `(function(){
  window.Tawk_API=window.Tawk_API||{};
  window.Tawk_API.visitor={name:${safeScriptJson(params.userName)},email:${safeScriptJson(params.userEmail)},hash:''};
})();true;`;
}

function buildPostInjectedJS(params: {
  userName: string;
  userEmail: string;
  userPhone: string;
  userId: string;
}): string {
  const setAttrs = buildSetAttributesStatement(params);
  return `(function(){
  var __signalled=false;
  function msg(o){
    try{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(o));}catch(e){}
  }
  function signalReady(){
    if(__signalled) return;
    __signalled=true;
    var api=window.Tawk_API;
    ${setAttrs}
    try{api.maximize();}catch(e){}
    try{api.showWidget();}catch(e){}
    try{
      document.documentElement.style.cssText='width:100%;height:100%;margin:0;padding:0;overflow:hidden;';
      document.body.style.cssText='width:100%;height:100%;margin:0;padding:0;overflow:hidden;';
    }catch(e){}
    msg({type:'TAWK_LOADED'});
  }

  var api=window.Tawk_API;

  if(api && typeof api.getStatus==='function'){
    try{
      var status=api.getStatus();
      if(status){signalReady();return;}
    }catch(e){}
  }

  if(api){
    var origOnLoad=api.onLoad;
    api.onLoad=function(){
      if(typeof origOnLoad==='function') try{origOnLoad();}catch(e){}
      signalReady();
    };
    var origOnChatStarted=api.onChatStarted;
    api.onChatStarted=function(){
      if(typeof origOnChatStarted==='function') try{origOnChatStarted();}catch(e){}
      msg({type:'CHAT_STARTED'});
    };
  }
})();true;`;
}

const ChatSkeleton = memo(() => (
  <View
    style={styles.skeletonContent}
    accessibilityLabel="Loading live chat"
    accessibilityRole="progressbar"
  >
    <View style={styles.skeletonHeader}>
      <Skeleton style={{ width: 48, height: 48, borderRadius: RADIUS.full }} />
      <View style={{ flex: 1, marginLeft: SPACING.md }}>
        <Skeleton style={{ width: '50%', height: 14, borderRadius: 6 }} />
        <Skeleton style={{ width: '30%', height: 10, borderRadius: 4, marginTop: 6 }} />
      </View>
    </View>
    <Skeleton style={[styles.skeletonBubble, { width: '70%', alignSelf: 'flex-start' }]} />
    <Skeleton style={[styles.skeletonBubble, { width: '50%', alignSelf: 'flex-end' }]} />
    <Skeleton style={[styles.skeletonBubble, { width: '80%', alignSelf: 'flex-start' }]} />
    <Skeleton style={[styles.skeletonBubble, { width: '40%', alignSelf: 'flex-end' }]} />
  </View>
));
ChatSkeleton.displayName = 'ChatSkeleton';

const errorIcon = (kind: ChatErrorKind) => {
  switch (kind) {
    case 'CONFIG_ERROR':
      return SettingsIcon;
    case 'NETWORK_ERROR':
      return WifiOff;
    default:
      return AlertCircleIcon;
  }
};

const ChatErrorState = memo<{
  errorKind: Exclude<ChatErrorKind, 'NONE'>;
  onRetry: () => void;
  colors: ThemeColors;
  maxWidth: number;
  reduceMotion: boolean;
}>(({ errorKind, onRetry, colors, maxWidth, reduceMotion }) => {
  const Icon = errorIcon(errorKind);
  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeIn.duration(300)}
      style={[styles.errorContainer, { maxWidth, width: '100%', alignSelf: 'center' }]}
      accessibilityRole="alert"
    >
      <View
        style={[
          styles.errorIconContainer,
          { backgroundColor: withAlpha(colors.error, 0.1) },
        ]}
      >
        <Icon size={ICON_SIZE.xl} color={colors.error} />
      </View>
      <ThemedText style={[styles.errorTitle, { color: colors.text }]}>
        {errorKind === 'CONFIG_ERROR' ? 'Chat unavailable' : 'Unable to connect'}
      </ThemedText>
      <ThemedText style={[styles.errorMessage, { color: colors.textSecondary }]}>
        {CHAT_ERROR_MESSAGES[errorKind]}
      </ThemedText>
      <PrimaryButton
        title={errorKind === 'CONFIG_ERROR' ? 'Chat on WhatsApp' : 'Try Again'}
        onPress={onRetry}
        leftIcon={
          errorKind === 'CONFIG_ERROR' ? (
            <MessageCircle size={ICON_SIZE.sm} color={colors.primaryText} />
          ) : (
            <RefreshCw size={ICON_SIZE.sm} color={colors.primaryText} />
          )
        }
        size="small"
      />
    </Animated.View>
  );
});
ChatErrorState.displayName = 'ChatErrorState';

const ChatHeader = memo<{
  subtitle: string;
  dotColor: string;
  onBack: () => void;
  colors: ThemeColors;
}>(({ subtitle, dotColor, onBack, colors }) => (
  <View
    style={[
      styles.header,
      { backgroundColor: colors.card, borderBottomColor: colors.border },
    ]}
  >
    <Pressable
      style={[styles.backButton, { backgroundColor: colors.background }]}
      onPress={onBack}
      accessibilityRole="button"
      accessibilityLabel="Go back"
    >
      <ArrowLeft size={ICON_SIZE.sm} color={colors.text} />
    </Pressable>

    <View style={styles.headerContent}>
      <ThemedText
        style={[styles.headerTitle, { color: colors.text }]}
        accessibilityRole="header"
      >
        Live Chat
      </ThemedText>
      <ThemedText
        style={[styles.headerSubtitle, { color: colors.textSecondary }]}
        accessibilityLiveRegion="polite"
      >
        {subtitle}
      </ThemedText>
    </View>

    <View
      style={[styles.statusDot, { backgroundColor: dotColor }]}
      accessibilityLabel={`Chat status: ${subtitle}`}
    />
  </View>
));
ChatHeader.displayName = 'ChatHeader';

export default function LiveChatScreen() {
  const { colors } = useTheme();
  const { contentMaxWidth } = useResponsiveLayout();
  const reduceMotion = useReducedMotion();
  useStatusBar();
  const { showToast } = useToast();
  const { data: user } = useUser();

  const tawkConfig = useMemo(() => getTawkConfig(), []);
  const [chatState, setChatState] = useState<ChatState>('loading');
  const [errorKind, setErrorKind] = useState<Exclude<ChatErrorKind, 'NONE'>>('NETWORK_ERROR');
  const [webViewKey, setWebViewKey] = useState(0);
  const webViewRef = useRef<WebView>(null);

  const userName = useMemo(() => {
    if (user?.firstName && user?.lastName) return `${user.firstName} ${user.lastName}`;
    if (user?.firstName) return user.firstName;
    return 'DelipuCash User';
  }, [user?.firstName, user?.lastName]);

  const userEmail = user?.email ?? '';
  const userPhone = user?.phone ?? '';
  const userId = user?.id ?? '';
  const hasUserProfile = Boolean(userId || userEmail || user?.firstName);
  const userKey = `${userId}|${userName}|${userEmail}|${userPhone}`;
  const lastWebViewKeyRef = useRef(-1);
  const appliedUserKeyRef = useRef('');

  const chatUri = useMemo(() => {
    if (!tawkConfig) return null;
    return buildTawkChatUrl(tawkConfig.propertyId, tawkConfig.widgetId);
  }, [tawkConfig]);

  const preInjectedJS = useMemo(
    () => buildPreInjectedJS({ userName, userEmail }),
    [userName, userEmail],
  );

  const postInjectedJS = useMemo(
    () =>
      buildPostInjectedJS({
        userName,
        userEmail,
        userPhone,
        userId,
      }),
    [userName, userEmail, userPhone, userId],
  );

  useEffect(() => {
    if (!tawkConfig || chatState !== 'loading') return;
    const timer = setTimeout(() => {
      setErrorKind('TIMEOUT');
      setChatState('error');
    }, WIDGET_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [tawkConfig, chatState, webViewKey]);

  useEffect(() => {
    if (chatState === 'ready') {
      AccessibilityInfo.announceForAccessibility(
        'Live chat connected. You can now type your message.',
      );
    }
  }, [chatState]);

  useEffect(() => {
    if (lastWebViewKeyRef.current !== webViewKey) {
      lastWebViewKeyRef.current = webViewKey;
      appliedUserKeyRef.current = userKey;
    }
    if (chatState !== 'ready' || !hasUserProfile) return;
    if (appliedUserKeyRef.current === userKey) return;
    appliedUserKeyRef.current = userKey;
    const setAttrs = buildSetAttributesStatement({ userName, userEmail, userPhone, userId });
    webViewRef.current?.injectJavaScript(`(function(){${setAttrs}})();true;`);
  }, [chatState, webViewKey, hasUserProfile, userKey, userName, userEmail, userPhone, userId]);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      switch (data.type) {
        case 'TAWK_LOADED':
          setChatState((prev) => (prev === 'loading' ? 'ready' : prev));
          break;
        case 'TAWK_ERROR': {
          const kind = isValidErrorKind(data.errorKind) ? data.errorKind : 'NETWORK_ERROR';
          setErrorKind(kind);
          setChatState('error');
          break;
        }
        case 'CHAT_STARTED':
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          break;
      }
    } catch {
      if (__DEV__) console.warn('[LiveChat] Ignored non-JSON WebView message');
    }
  }, []);

  const handleWebViewError = useCallback(() => {
    setErrorKind('NETWORK_ERROR');
    setChatState('error');
  }, []);

  const handleRetry = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setChatState('loading');
    setWebViewKey((k) => k + 1);
  }, []);

  const handleWhatsApp = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const canOpen = await Linking.canOpenURL(WHATSAPP_URL);
      if (canOpen) {
        await Linking.openURL(WHATSAPP_URL);
      } else {
        showToast({
          message: 'WhatsApp is not installed on this device',
          type: 'error',
        });
      }
    } catch {
      showToast({ message: 'Failed to open WhatsApp', type: 'error' });
    }
  }, [showToast]);

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/home-redesigned' as Href);
    }
  }, []);

  const handleNavigationRequest = useCallback(
    (request: ShouldStartLoadRequest) => {
      const url = request.url;
      if (isAllowedLiveChatNavigation(url)) {
        return true;
      }
      if (request.isTopFrame !== false && isSafeExternalChatUrl(url)) {
        Linking.openURL(url).catch((err) => {
          if (__DEV__) console.warn('[LiveChat] Failed to open external URL:', url, err);
          showToast({ message: 'Unable to open link', type: 'error' });
        });
      } else if (__DEV__) {
        console.warn('[LiveChat] Blocked navigation URL:', url);
      }
      return false;
    },
    [showToast],
  );

  const whatsappBar = (
    <View
      style={[
        styles.whatsappBar,
        { backgroundColor: colors.card, borderTopColor: colors.border },
      ]}
    >
      <ThemedText style={[styles.whatsappLabel, { color: colors.textSecondary }]}>
        Prefer WhatsApp?
      </ThemedText>
      <Pressable
        style={styles.whatsappButton}
        onPress={handleWhatsApp}
        accessibilityRole="button"
        accessibilityLabel="Chat on WhatsApp"
      >
        <MessageCircle size={ICON_SIZE.sm} color="#FFFFFF" />
        <ThemedText style={styles.whatsappButtonText}>WhatsApp</ThemedText>
      </Pressable>
    </View>
  );

  if (!tawkConfig) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
        edges={['top', 'bottom', 'left', 'right']}
      >
        <ChatHeader
          subtitle={CHAT_STATUS_LABELS.CONFIG_ERROR}
          dotColor={colors.error}
          onBack={handleBack}
          colors={colors}
        />
        <ChatErrorState
          errorKind="CONFIG_ERROR"
          onRetry={handleWhatsApp}
          colors={colors}
          maxWidth={contentMaxWidth}
          reduceMotion={reduceMotion}
        />
        {whatsappBar}
      </SafeAreaView>
    );
  }

  const statusSubtitle =
    chatState === 'ready'
      ? 'Connected'
      : chatState === 'loading'
        ? 'Connecting...'
        : CHAT_STATUS_LABELS[errorKind];

  const statusDotColor =
    chatState === 'ready'
      ? colors.success
      : chatState === 'loading'
        ? colors.warning
        : colors.error;

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top', 'bottom', 'left', 'right']}
    >
      <ChatHeader
        subtitle={statusSubtitle}
        dotColor={statusDotColor}
        onBack={handleBack}
        colors={colors}
      />

      <KeyboardAvoidingView
        style={styles.chatContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {chatState === 'loading' && <ChatSkeleton />}

        {chatState === 'error' && (
          <ChatErrorState
            errorKind={errorKind}
            onRetry={errorKind === 'CONFIG_ERROR' ? handleWhatsApp : handleRetry}
            colors={colors}
            maxWidth={contentMaxWidth}
            reduceMotion={reduceMotion}
          />
        )}

        {chatUri && chatState !== 'error' && (
          <WebView
            key={webViewKey}
            ref={webViewRef}
            source={{ uri: chatUri }}
            injectedJavaScriptBeforeContentLoaded={preInjectedJS}
            injectedJavaScript={postInjectedJS}
            style={[
              styles.webView,
              chatState === 'loading' && styles.webViewHidden,
            ]}
            onMessage={handleMessage}
            onError={handleWebViewError}
            onHttpError={handleWebViewError}
            onRenderProcessGone={handleWebViewError}
            onContentProcessDidTerminate={handleWebViewError}
            onShouldStartLoadWithRequest={handleNavigationRequest}
            originWhitelist={['*']}
            userAgent={Platform.OS === 'android' ? CHROME_MOBILE_UA : undefined}
            javaScriptEnabled
            domStorageEnabled
            thirdPartyCookiesEnabled
            setSupportMultipleWindows={false}
            startInLoadingState={false}
            allowsInlineMediaPlayback
            mixedContentMode="never"
            cacheEnabled
            overScrollMode="never"
            accessibilityLabel="Live chat with support agent"
          />
        )}
      </KeyboardAvoidingView>

      {whatsappBar}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
  },
  backButton: {
    width: COMPONENT_SIZE.touchTarget,
    height: COMPONENT_SIZE.touchTarget,
    borderRadius: RADIUS.md,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACING.md,
  },
  headerContent: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
  },
  headerSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: RADIUS.full,
    marginLeft: SPACING.sm,
  },
  chatContainer: {
    flex: 1,
    position: 'relative',
  },
  webView: {
    flex: 1,
  },
  webViewHidden: {
    opacity: 0,
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  skeletonContent: {
    flex: 1,
    padding: SPACING.md,
  },
  skeletonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACING.lg,
  },
  skeletonBubble: {
    height: 40,
    borderRadius: RADIUS.md,
    marginTop: SPACING.md,
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  errorIconContainer: {
    width: 80,
    height: 80,
    borderRadius: RADIUS.full,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: SPACING.lg,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: SPACING.xs,
  },
  errorMessage: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: SPACING.lg,
  },
  whatsappBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderTopWidth: 1,
  },
  whatsappLabel: {
    flex: 1,
    fontSize: 13,
  },
  whatsappButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: WHATSAPP_SAFE_BG,
    minHeight: COMPONENT_SIZE.touchTarget,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    gap: SPACING.xs,
  },
  whatsappButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
});
