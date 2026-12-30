import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { setStatusBarStyle, setStatusBarHidden } from 'expo-status-bar';
import * as NavigationBar from 'expo-navigation-bar';
import { NavigationContext, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { useTheme } from '@/utils/theme';

const FallbackNavigationContext = createContext<NavigationProp<ParamListBase> | undefined>(undefined);
const SafeNavigationContext = NavigationContext ?? FallbackNavigationContext;

interface StyleOverrideEntry {
  token: symbol;
  style: 'light' | 'dark';
  isFocused: boolean;
}

const activeStyleOverrides: StyleOverrideEntry[] = [];
const activeHiddenTokens = new Set<symbol>();

function removeStyleOverride(token: symbol): boolean {
  const index = activeStyleOverrides.findIndex((entry) => entry.token === token);
  if (index === -1) return false;
  const [removed] = activeStyleOverrides.splice(index, 1);
  return removed.isFocused;
}

export function getTopFocusedStyleOverride(): 'light' | 'dark' | null {
  for (let i = activeStyleOverrides.length - 1; i >= 0; i -= 1) {
    if (activeStyleOverrides[i].isFocused) {
      return activeStyleOverrides[i].style;
    }
  }
  return null;
}

function setStyleOverrideFocused(token: symbol | null, isFocused: boolean): void {
  if (!token) return;
  const entry = activeStyleOverrides.find((item) => item.token === token);
  if (entry) {
    entry.isFocused = isFocused;
  }
}

export function acquireStatusBarHidden(token: symbol): void {
  activeHiddenTokens.add(token);
  setStatusBarHidden(true, 'fade');
}

export function releaseStatusBarHidden(token: symbol): void {
  activeHiddenTokens.delete(token);
  if (activeHiddenTokens.size === 0) {
    setStatusBarHidden(false, 'fade');
  }
}

export function hasStatusBarHiddenOverride(): boolean {
  return activeHiddenTokens.size > 0;
}

export interface StatusBarOptions {
  /**
   * Override the resolved status bar icon style.
   * 'light' = white icons, 'dark' = black icons,
   * 'auto' = app theme default, 'inverted' = opposite of app theme.
   */
  style?: 'light' | 'dark' | 'auto' | 'inverted';

  /**
   * @deprecated SDK 54 edge-to-edge enforces translucent; kept for API compatibility only.
   */
  translucent?: boolean;

  /**
   * Explicitly hide or show the status bar. Omit to leave visibility unchanged.
   */
  hidden?: boolean;

  /**
   * Animate status bar style transitions.
   * @default true
   */
  animated?: boolean;

  /**
   * @deprecated SDK 54 edge-to-edge enforces transparent; kept for API compatibility only.
   */
  backgroundColor?: string;

  /**
   * Android navigation bar appearance: 'light' (dark buttons) or 'dark' (light buttons).
   * Defaults to matching the app theme (`isDark ? 'dark' : 'light'`).
   */
  navigationBarStyle?: 'light' | 'dark';

  /**
   * Gate all side effects on this flag (useful for conditional modals/overlays).
   * @default true
   */
  enabled?: boolean;
}

export interface StatusBarConfig {
  /** Resolved status bar icon style (includes any explicit `options.style` override). */
  style: 'light' | 'dark';
  isDark: boolean;
  colors: ReturnType<typeof useTheme>['colors'];
  setStyle: (style: 'light' | 'dark' | 'auto') => void;
  resetStyle: () => void;
  setHidden: (hidden: boolean) => void;
}

const DEFAULT_OPTIONS: StatusBarOptions = {
  animated: true,
};

export function useStatusBar(options: StatusBarOptions = {}): StatusBarConfig {
  const { colors, statusBarStyle, isDark } = useTheme();
  const navigation = useContext(SafeNavigationContext);
  const normalizedThemeStyle: 'light' | 'dark' =
    statusBarStyle === 'light' || statusBarStyle === 'dark'
      ? statusBarStyle
      : statusBarStyle === 'inverted'
        ? (isDark ? 'dark' : 'light')
        : (isDark ? 'light' : 'dark');
  const tokenRef = useRef<symbol | null>(null);
  const themeStyleRef = useRef<'light' | 'dark'>(normalizedThemeStyle);
  themeStyleRef.current = normalizedThemeStyle;

  const mergedOptions = { ...DEFAULT_OPTIONS, ...options };
  const isEnabled = mergedOptions.enabled ?? true;
  const hasStyleOverride = Boolean(mergedOptions.style && mergedOptions.style !== 'auto');
  const hiddenOption = mergedOptions.hidden;
  const navBarOption = mergedOptions.navigationBarStyle;

  const resolvedStyle: 'light' | 'dark' = (() => {
    if (mergedOptions.style === 'inverted') {
      return isDark ? 'dark' : 'light';
    }
    if (mergedOptions.style && mergedOptions.style !== 'auto') {
      return mergedOptions.style;
    }
    return normalizedThemeStyle;
  })();

  const shouldAnimate = mergedOptions.animated ?? true;

  useEffect(() => {
    if (!isEnabled || Platform.OS !== 'android') return;
    const navBarStyle = navBarOption ?? (isDark ? 'dark' : 'light');
    NavigationBar.setStyle(navBarStyle);
  }, [isEnabled, navBarOption, isDark]);

  useEffect(() => {
    if (!isEnabled) return;
    if (!hasStyleOverride) {
      setStatusBarStyle(getTopFocusedStyleOverride() ?? resolvedStyle, shouldAnimate);
      return;
    }
    const token = (tokenRef.current ??= Symbol('useStatusBar'));
    const isFocused = navigation && typeof navigation.isFocused === 'function'
      ? navigation.isFocused()
      : true;
    removeStyleOverride(token);
    activeStyleOverrides.push({ token, style: resolvedStyle, isFocused });
    if (isFocused) {
      setStatusBarStyle(resolvedStyle, shouldAnimate);
    }
    return () => {
      const wasFocused = removeStyleOverride(token);
      if (!wasFocused) return;
      const next = getTopFocusedStyleOverride();
      setStatusBarStyle(next ?? themeStyleRef.current, shouldAnimate);
    };
  }, [isEnabled, hasStyleOverride, navigation, resolvedStyle, shouldAnimate]);

  useEffect(() => {
    if (!isEnabled || hiddenOption === undefined) return;
    if (!hiddenOption) {
      setStatusBarHidden(false, 'fade');
      return;
    }
    const token = (tokenRef.current ??= Symbol('useStatusBar'));
    acquireStatusBarHidden(token);
    return () => {
      releaseStatusBarHidden(token);
    };
  }, [isEnabled, hiddenOption]);

  useEffect(() => {
    if (!isEnabled || !navigation || typeof navigation.addListener !== 'function') {
      return;
    }
    const unsubFocus = navigation.addListener('focus', () => {
      setStyleOverrideFocused(tokenRef.current, true);
      setStatusBarStyle(resolvedStyle, shouldAnimate);

      if (Platform.OS === 'android') {
        const navBarStyle = navBarOption ?? (isDark ? 'dark' : 'light');
        NavigationBar.setStyle(navBarStyle);
      }

      if (hiddenOption !== undefined) {
        setStatusBarHidden(hiddenOption, 'fade');
      }
    });
    const unsubBlur = navigation.addListener('blur', () => {
      setStyleOverrideFocused(tokenRef.current, false);
    });
    return () => {
      unsubFocus();
      unsubBlur();
    };
  }, [isEnabled, navigation, resolvedStyle, shouldAnimate, hiddenOption, navBarOption, isDark]);

  const setStyle = useCallback((style: 'light' | 'dark' | 'auto') => {
    const finalStyle = style === 'auto' ? statusBarStyle : style;
    setStatusBarStyle(finalStyle, true);
  }, [statusBarStyle]);

  const resetStyle = useCallback(() => {
    setStatusBarStyle(statusBarStyle, true);
  }, [statusBarStyle]);

  const setHidden = useCallback((hidden: boolean) => {
    setStatusBarHidden(hidden, 'fade');
  }, []);

  return {
    style: resolvedStyle,
    isDark,
    colors,
    setStyle,
    resetStyle,
    setHidden,
  };
}

export function useConfigureStatusBar(options: StatusBarOptions = {}): void {
  useStatusBar(options);
}

export function useImmersiveStatusBar() {
  const { setHidden, resetStyle } = useStatusBar();

  const enterFullscreen = useCallback(() => {
    setHidden(true);
    if (Platform.OS === 'android') {
      NavigationBar.setVisibilityAsync('hidden').catch(() => {});
    }
  }, [setHidden]);

  const exitFullscreen = useCallback(() => {
    setHidden(false);
    resetStyle();
    if (Platform.OS === 'android') {
      NavigationBar.setVisibilityAsync('visible').catch(() => {});
    }
  }, [setHidden, resetStyle]);

  return {
    enterFullscreen,
    exitFullscreen,
  };
}

export default useStatusBar;
