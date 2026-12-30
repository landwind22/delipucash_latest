import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { Keyboard, Platform } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { NavigationContext, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { setStatusBarHidden, setStatusBarStyle } from 'expo-status-bar';
import * as NavigationBar from 'expo-navigation-bar';
import { createProvidersWrapper } from '@/test-utils';
import { useKeyboardVisible } from '@/hooks/useKeyboardVisible';
import {
  acquireStatusBarHidden,
  getTopFocusedStyleOverride,
  hasStatusBarHiddenOverride,
  releaseStatusBarHidden,
  useStatusBar,
} from '@/hooks/useStatusBar';
import * as themeModule from '@/utils/theme';

jest.mock('expo-navigation-bar', () => ({
  setStyle: jest.fn(),
  setVisibilityAsync: jest.fn(() => Promise.resolve()),
}));

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('StatusBar and KeyboardAvoidingView consistency', () => {
  const rootDir = path.resolve(__dirname, '..');
  const scanDirs = [path.join(rootDir, 'app'), path.join(rootDir, 'components')];

  it('contains zero declarative <StatusBar> elements in app/ and components/', () => {
    const violations: string[] = [];
    for (const dir of scanDirs) {
      for (const file of collectSourceFiles(dir)) {
        const content = fs.readFileSync(file, 'utf8');
        if (/<StatusBar\b/.test(content)) {
          violations.push(path.relative(rootDir, file));
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('contains zero Android height KeyboardAvoidingView fallbacks in app/ and components/', () => {
    const patterns = [
      /behavior\s*=\s*\{\s*Platform\.OS\s*===\s*['"]ios['"]\s*\?\s*['"]padding['"]\s*:\s*['"]height['"]\s*\}/,
      /behavior\s*=\s*['"]height['"]/,
      /behavior\s*=\s*\{\s*['"]height['"]\s*\}/,
      /Platform\.OS\s*(?:===\s*['"]android['"]|!==\s*['"]ios['"])\s*\?\s*['"]height['"]/,
      /Platform\.select\s*\(\s*\{[\s\S]*?android\s*:\s*['"]height['"]/,
      /isKeyboardVisible\s*\?\s*['"]height['"]/,
    ];
    const violations: string[] = [];
    for (const dir of scanDirs) {
      for (const file of collectSourceFiles(dir)) {
        const content = fs.readFileSync(file, 'utf8');
        if (patterns.some((pattern) => pattern.test(content))) {
          violations.push(path.relative(rootDir, file));
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

describe('useKeyboardVisible', () => {
  const originalOS = Platform.OS;

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    jest.restoreAllMocks();
  });

  function mockKeyboardListeners() {
    const listeners = new Map<string, () => void>();
    const removes = new Map<string, jest.Mock>();
    const addSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation((eventName, cb) => {
      const remove = jest.fn();
      listeners.set(String(eventName), cb as () => void);
      removes.set(String(eventName), remove);
      return { remove } as unknown as ReturnType<typeof Keyboard.addListener>;
    });
    return { listeners, removes, addSpy };
  }

  it('tracks keyboardDidShow/keyboardDidHide on Android and cleans up on unmount', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const { listeners, removes } = mockKeyboardListeners();

    const { result, unmount } = renderHook(() => useKeyboardVisible());
    expect(result.current).toBe(false);
    expect(listeners.has('keyboardDidShow')).toBe(true);
    expect(listeners.has('keyboardDidHide')).toBe(true);

    act(() => listeners.get('keyboardDidShow')?.());
    expect(result.current).toBe(true);

    act(() => listeners.get('keyboardDidHide')?.());
    expect(result.current).toBe(false);

    unmount();
    expect(removes.get('keyboardDidShow')).toHaveBeenCalledTimes(1);
    expect(removes.get('keyboardDidHide')).toHaveBeenCalledTimes(1);
  });

  it('tracks keyboardWillShow/keyboardWillHide on iOS', () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    const { listeners } = mockKeyboardListeners();

    const { result } = renderHook(() => useKeyboardVisible());
    expect(listeners.has('keyboardWillShow')).toBe(true);
    expect(listeners.has('keyboardWillHide')).toBe(true);

    act(() => listeners.get('keyboardWillShow')?.());
    expect(result.current).toBe(true);
  });

  it('skips subscribing when disabled and resets visibility when enabled flips false', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const { listeners, removes, addSpy } = mockKeyboardListeners();

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useKeyboardVisible(enabled),
      { initialProps: { enabled: false } },
    );
    expect(addSpy).not.toHaveBeenCalled();
    expect(result.current).toBe(false);

    rerender({ enabled: true });
    expect(addSpy).toHaveBeenCalledTimes(2);
    act(() => listeners.get('keyboardDidShow')?.());
    expect(result.current).toBe(true);

    rerender({ enabled: false });
    expect(result.current).toBe(false);
    expect(removes.get('keyboardDidShow')).toHaveBeenCalledTimes(1);
    expect(removes.get('keyboardDidHide')).toHaveBeenCalledTimes(1);
  });
});

describe('useStatusBar', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    jest.restoreAllMocks();
  });

  it('makes zero imperative calls when enabled is false', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    renderHook(() => useStatusBar({ style: 'light', hidden: true, enabled: false }), {
      wrapper: createProvidersWrapper(),
    });

    expect(setStatusBarStyle).not.toHaveBeenCalled();
    expect(setStatusBarHidden).not.toHaveBeenCalled();
    expect(NavigationBar.setStyle).not.toHaveBeenCalled();
  });

  it('does not touch status bar visibility when hidden is omitted', () => {
    renderHook(() => useStatusBar({ style: 'light' }), {
      wrapper: createProvidersWrapper(),
    });

    expect(setStatusBarHidden).not.toHaveBeenCalled();
  });

  it('passes matching theme polarity to NavigationBar.setStyle on Android', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const { result } = renderHook(() => themeModule.useTheme(), {
      wrapper: createProvidersWrapper(),
    });
    const baseTheme = result.current;

    const themeSpy = jest.spyOn(themeModule, 'useTheme').mockReturnValue({
      ...baseTheme,
      isDark: false,
      statusBarStyle: 'dark',
    });
    const light = renderHook(() => useStatusBar(), { wrapper: createProvidersWrapper() });
    expect(NavigationBar.setStyle).toHaveBeenLastCalledWith('light');
    light.unmount();

    themeSpy.mockReturnValue({
      ...baseTheme,
      isDark: true,
      statusBarStyle: 'light',
    });
    const dark = renderHook(() => useStatusBar(), { wrapper: createProvidersWrapper() });
    expect(NavigationBar.setStyle).toHaveBeenLastCalledWith('dark');
    dark.unmount();
  });

  it('restores status bar visibility only after the last stacked hidden override closes', () => {
    const wrapper = createProvidersWrapper();
    const first = renderHook(
      ({ enabled }: { enabled: boolean }) => useStatusBar({ hidden: true, enabled }),
      { initialProps: { enabled: true }, wrapper },
    );
    const second = renderHook(
      ({ enabled }: { enabled: boolean }) => useStatusBar({ hidden: true, enabled }),
      { initialProps: { enabled: true }, wrapper },
    );

    expect(setStatusBarHidden).toHaveBeenCalledWith(true, 'fade');
    jest.clearAllMocks();

    second.rerender({ enabled: false });
    expect(setStatusBarHidden).not.toHaveBeenCalledWith(false, 'fade');

    second.rerender({ enabled: true });
    first.unmount();
    expect(setStatusBarHidden).not.toHaveBeenCalledWith(false, 'fade');

    second.unmount();
    expect(setStatusBarHidden).toHaveBeenLastCalledWith(false, 'fade');
  });

  it('preserves stacked style overrides and avoids flicker on theme flips', () => {
    const { result } = renderHook(() => themeModule.useTheme(), {
      wrapper: createProvidersWrapper(),
    });
    const baseTheme = result.current;
    const themeSpy = jest.spyOn(themeModule, 'useTheme').mockReturnValue({
      ...baseTheme,
      isDark: false,
      statusBarStyle: 'dark',
    });
    const wrapper = createProvidersWrapper();

    const first = renderHook(() => useStatusBar({ style: 'light' }), { wrapper });
    const second = renderHook(() => useStatusBar({ style: 'light' }), { wrapper });
    expect(setStatusBarStyle).toHaveBeenLastCalledWith('light', true);

    jest.clearAllMocks();
    themeSpy.mockReturnValue({
      ...baseTheme,
      isDark: true,
      statusBarStyle: 'light',
    });
    first.rerender({});
    expect(setStatusBarStyle).not.toHaveBeenCalledWith('dark', true);

    themeSpy.mockReturnValue({
      ...baseTheme,
      isDark: false,
      statusBarStyle: 'dark',
    });
    first.rerender({});
    second.unmount();
    expect(setStatusBarStyle).toHaveBeenLastCalledWith('light', true);

    first.unmount();
    expect(setStatusBarStyle).toHaveBeenLastCalledWith('dark', true);
  });

  it('works outside NavigationContainer and re-applies on focus when NavigationContext is provided', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const { result } = renderHook(() => themeModule.useTheme(), {
      wrapper: createProvidersWrapper(),
    });
    const baseTheme = result.current;
    jest.spyOn(themeModule, 'useTheme').mockReturnValue({
      ...baseTheme,
      isDark: true,
      statusBarStyle: 'light',
    });

    let onFocus: (() => void) | undefined;
    const unsubscribe = jest.fn();
    const mockNavigation = {
      addListener: jest.fn((event: string, cb: () => void) => {
        if (event === 'focus') onFocus = cb;
        return unsubscribe;
      }),
    } as unknown as NavigationProp<ParamListBase>;

    const BaseWrapper = createProvidersWrapper();
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(
        BaseWrapper,
        null,
        React.createElement(NavigationContext.Provider, { value: mockNavigation }, children),
      );

    const { unmount } = renderHook(() => useStatusBar({ style: 'light', hidden: true }), {
      wrapper,
    });

    jest.clearAllMocks();
    act(() => onFocus?.());
    expect(setStatusBarStyle).toHaveBeenCalledWith('light', true);
    expect(setStatusBarHidden).toHaveBeenCalledWith(true, 'fade');
    expect(NavigationBar.setStyle).toHaveBeenCalledWith('dark');

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });

  it('does not restore a blurred screen override when a focused overlay closes', () => {
    const { result } = renderHook(() => themeModule.useTheme(), {
      wrapper: createProvidersWrapper(),
    });
    const baseTheme = result.current;
    jest.spyOn(themeModule, 'useTheme').mockReturnValue({
      ...baseTheme,
      isDark: false,
      statusBarStyle: 'dark',
    });

    let splashBlur: (() => void) | undefined;
    let splashFocused = true;
    const splashNav = {
      isFocused: () => splashFocused,
      addListener: jest.fn((event: string, cb: () => void) => {
        if (event === 'blur') splashBlur = cb;
        return jest.fn();
      }),
    } as unknown as NavigationProp<ParamListBase>;

    const videosNav = {
      isFocused: () => true,
      addListener: jest.fn(() => jest.fn()),
    } as unknown as NavigationProp<ParamListBase>;

    const BaseWrapper = createProvidersWrapper();
    const splashWrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(
        BaseWrapper,
        null,
        React.createElement(NavigationContext.Provider, { value: splashNav }, children),
      );
    const videosWrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(
        BaseWrapper,
        null,
        React.createElement(NavigationContext.Provider, { value: videosNav }, children),
      );

    const splash = renderHook(() => useStatusBar({ style: 'light' }), { wrapper: splashWrapper });
    act(() => {
      splashFocused = false;
      splashBlur?.();
    });

    const camera = renderHook(() => useStatusBar({ style: 'light' }), { wrapper: videosWrapper });
    jest.clearAllMocks();
    camera.unmount();
    expect(setStatusBarStyle).toHaveBeenLastCalledWith('dark', true);
    jest.clearAllMocks();
    splash.unmount();
    expect(setStatusBarStyle).not.toHaveBeenCalled();
  });

  it('preserves root immersive hidden token when player unmounts', () => {
    const rootToken = Symbol('GlobalSystemBars');
    act(() => {
      acquireStatusBarHidden(rootToken);
    });
    expect(hasStatusBarHiddenOverride()).toBe(true);

    const player = renderHook(() => useStatusBar({ hidden: true }), {
      wrapper: createProvidersWrapper(),
    });
    jest.clearAllMocks();

    player.unmount();
    expect(hasStatusBarHiddenOverride()).toBe(true);
    expect(setStatusBarHidden).not.toHaveBeenCalledWith(false, 'fade');

    act(() => {
      releaseStatusBarHidden(rootToken);
    });
    expect(hasStatusBarHiddenOverride()).toBe(false);
    expect(setStatusBarHidden).toHaveBeenLastCalledWith(false, 'fade');
  });

  it('keeps focused fixed-style override active across no-override theme updates', () => {
    const { result } = renderHook(() => themeModule.useTheme(), {
      wrapper: createProvidersWrapper(),
    });
    const baseTheme = result.current;
    const themeSpy = jest.spyOn(themeModule, 'useTheme').mockReturnValue({
      ...baseTheme,
      isDark: true,
      statusBarStyle: 'light',
    });

    const fixed = renderHook(() => useStatusBar({ style: 'light' }), {
      wrapper: createProvidersWrapper(),
    });
    jest.clearAllMocks();

    themeSpy.mockReturnValue({
      ...baseTheme,
      isDark: false,
      statusBarStyle: 'dark',
    });
    const passive = renderHook(() => useStatusBar(), {
      wrapper: createProvidersWrapper(),
    });

    expect(getTopFocusedStyleOverride()).toBe('light');
    expect(setStatusBarStyle).toHaveBeenLastCalledWith('light', true);

    passive.unmount();
    fixed.unmount();
    expect(getTopFocusedStyleOverride()).toBeNull();
  });
});
