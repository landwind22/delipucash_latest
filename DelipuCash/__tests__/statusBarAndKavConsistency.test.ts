import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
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

function isAttrEnabled(
  attrs: ts.JsxAttributes,
  name: string,
  assumeDynamicIsTrue: boolean,
): boolean {
  for (const prop of attrs.properties) {
    if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name) || prop.name.text !== name) continue;
    if (!prop.initializer) return true;
    if (ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
      if (prop.initializer.expression.kind === ts.SyntaxKind.TrueKeyword) return true;
      if (prop.initializer.expression.kind === ts.SyntaxKind.FalseKeyword) return false;
      return assumeDynamicIsTrue;
    }
    return assumeDynamicIsTrue;
  }
  return false;
}

function subtreeHasSafeAreaView(node: ts.Node): boolean {
  let found = false;
  const visit = (current: ts.Node) => {
    if (found) return;
    if (
      (ts.isJsxOpeningElement(current) || ts.isJsxSelfClosingElement(current)) &&
      ts.isIdentifier(current.tagName) &&
      current.tagName.text === 'SafeAreaView'
    ) {
      found = true;
      return;
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return found;
}

function getEnclosingFunction(node: ts.Node): ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isFunctionExpression(current) ||
      ts.isArrowFunction(current) ||
      ts.isMethodDeclaration(current)
    ) {
      return current;
    }
    current = current.parent;
  }
  return undefined;
}

function unwrapParens(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function resolveRelativeTsFile(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const ext of ['', '.tsx', '.ts', '/index.tsx', '/index.ts']) {
    const candidate = `${base}${ext}`;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function collectLocalImports(sourceFile: ts.SourceFile, fileName: string): Map<string, string> {
  const imports = new Map<string, string>();
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    if (!spec.startsWith('.')) continue;
    const resolved = resolveRelativeTsFile(fileName, spec);
    if (!resolved) continue;
    const clause = stmt.importClause;
    if (!clause) continue;
    if (clause.name) {
      imports.set(clause.name.text, resolved);
    }
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        imports.set(el.name.text, resolved);
      }
    }
  }
  return imports;
}

function fileHandlesSafeArea(filePath: string): boolean {
  const content = fs.readFileSync(filePath, 'utf8');
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  let handled = false;
  const visit = (node: ts.Node) => {
    if (handled) return;
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === 'SafeAreaView'
    ) {
      handled = true;
      return;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'useSafeAreaInsets'
    ) {
      handled = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return handled;
}

function exprIsSafeAreaHandled(
  expr: ts.Expression,
  localImports: Map<string, string>,
): boolean {
  const unwrapped = unwrapParens(expr);
  if (subtreeHasSafeAreaView(unwrapped)) return true;
  const tagName = ts.isJsxElement(unwrapped)
    ? unwrapped.openingElement.tagName
    : ts.isJsxSelfClosingElement(unwrapped)
      ? unwrapped.tagName
      : undefined;
  if (tagName && ts.isIdentifier(tagName)) {
    const resolved = localImports.get(tagName.text);
    if (resolved) return fileHandlesSafeArea(resolved);
  }
  return false;
}

function identifierAssignmentsAllSafeInFunction(
  fn: ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration,
  name: string,
  localImports: Map<string, string>,
): boolean {
  const assignments: ts.Expression[] = [];
  const visit = (current: ts.Node) => {
    if (
      ts.isVariableDeclaration(current) &&
      ts.isIdentifier(current.name) &&
      current.name.text === name &&
      current.initializer
    ) {
      assignments.push(current.initializer);
    } else if (
      ts.isBinaryExpression(current) &&
      current.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(current.left) &&
      current.left.text === name
    ) {
      assignments.push(current.right);
    }
    ts.forEachChild(current, visit);
  };
  if (fn.body) visit(fn.body);
  return assignments.length > 0 && assignments.every((expr) => exprIsSafeAreaHandled(expr, localImports));
}

function modalSubtreeHasSafeAreaView(
  modalScope: ts.Node,
  localImports: Map<string, string>,
): boolean {
  if (subtreeHasSafeAreaView(modalScope)) return true;
  const fn = getEnclosingFunction(modalScope);
  if (!fn) return false;
  let found = false;
  const visit = (current: ts.Node) => {
    if (found) return;
    if (ts.isJsxExpression(current) && current.expression && ts.isIdentifier(current.expression)) {
      if (identifierAssignmentsAllSafeInFunction(fn, current.expression.text, localImports)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(current, visit);
  };
  visit(modalScope);
  return found;
}

function enclosingFunctionCallsUseSafeAreaInsets(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isFunctionExpression(current) ||
      ts.isArrowFunction(current) ||
      ts.isMethodDeclaration(current)
    ) {
      let called = false;
      const visit = (child: ts.Node) => {
        if (called) return;
        if (
          ts.isCallExpression(child) &&
          ts.isIdentifier(child.expression) &&
          child.expression.text === 'useSafeAreaInsets'
        ) {
          called = true;
          return;
        }
        ts.forEachChild(child, visit);
      };
      if (current.body) visit(current.body);
      if (called) return true;
    }
    current = current.parent;
  }
  return false;
}

function hasUnsafeTranslucentModal(fileName: string, content: string): boolean {
  const sourceFile = ts.createSourceFile(
    fileName,
    content,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const localImports = collectLocalImports(sourceFile, fileName);
  let unsafe = false;
  const visit = (node: ts.Node) => {
    if (unsafe) return;
    const isModalOpening =
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === 'Modal';
    if (isModalOpening) {
      const attrs = node.attributes;
      const isTranslucent =
        isAttrEnabled(attrs, 'statusBarTranslucent', true) ||
        isAttrEnabled(attrs, 'navigationBarTranslucent', true);
      const isTransparent = isAttrEnabled(attrs, 'transparent', false);
      if (isTranslucent && !isTransparent) {
        const modalScope = ts.isJsxOpeningElement(node) ? node.parent : node;
        if (
          !modalSubtreeHasSafeAreaView(modalScope, localImports) &&
          !enclosingFunctionCallsUseSafeAreaInsets(modalScope)
        ) {
          unsafe = true;
          return;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return unsafe;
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

  it('applies safe-area handling in files with non-transparent translucent <Modal> elements', () => {
    const violations: string[] = [];
    for (const dir of scanDirs) {
      for (const file of collectSourceFiles(dir)) {
        const content = fs.readFileSync(file, 'utf8');
        if (hasUnsafeTranslucentModal(file, content)) {
          violations.push(path.relative(rootDir, file));
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('detects unsafe translucent <Modal> edge cases accurately with the AST scanner', () => {
    expect(
      hasUnsafeTranslucentModal(
        'explicit-false.tsx',
        'function C() { return <Modal transparent={false} statusBarTranslucent><View /></Modal>; }',
      ),
    ).toBe(true);
    expect(
      hasUnsafeTranslucentModal(
        'gt-in-string.tsx',
        'function C() { return <Modal accessibilityLabel="a > b" statusBarTranslucent><View /></Modal>; }',
      ),
    ).toBe(true);
    expect(
      hasUnsafeTranslucentModal(
        'brace-in-callback.tsx',
        "function C() { return <Modal onRequestClose={() => log('}')} navigationBarTranslucent><View /></Modal>; }",
      ),
    ).toBe(true);
    expect(
      hasUnsafeTranslucentModal(
        'outer-safe-area-and-unused-import.tsx',
        "import { useSafeAreaInsets } from 'react-native-safe-area-context'; function C() { return <SafeAreaView><Modal statusBarTranslucent><View /></Modal></SafeAreaView>; }",
      ),
    ).toBe(true);
    expect(
      hasUnsafeTranslucentModal(
        'disabled-translucent.tsx',
        'function C() { return <Modal statusBarTranslucent={false} navigationBarTranslucent={false}><View /></Modal>; }',
      ),
    ).toBe(false);
    expect(
      hasUnsafeTranslucentModal(
        'commented-modal.tsx',
        'function C() { /* <Modal statusBarTranslucent /> */ return <View />; }',
      ),
    ).toBe(false);
    expect(
      hasUnsafeTranslucentModal(
        'transparent-modal.tsx',
        'function C() { return <Modal transparent statusBarTranslucent><View /></Modal>; }',
      ),
    ).toBe(false);
    expect(
      hasUnsafeTranslucentModal(
        'safe-modal-hook.tsx',
        'function C() { const insets = useSafeAreaInsets(); return <Modal statusBarTranslucent><View style={{ paddingTop: insets.top }} /></Modal>; }',
      ),
    ).toBe(false);
    expect(
      hasUnsafeTranslucentModal(
        'safe-modal-view.tsx',
        'function C() { return <Modal statusBarTranslucent><SafeAreaView><View /></SafeAreaView></Modal>; }',
      ),
    ).toBe(false);
    expect(
      hasUnsafeTranslucentModal(
        'safe-modal-var.tsx',
        'function C() { const content = <SafeAreaView><View /></SafeAreaView>; return <Modal statusBarTranslucent>{content}</Modal>; }',
      ),
    ).toBe(false);
    expect(
      hasUnsafeTranslucentModal(
        'unsafe-modal-var.tsx',
        'function C() { const content = <View />; return <Modal statusBarTranslucent>{content}</Modal>; }',
      ),
    ).toBe(true);
    expect(
      hasUnsafeTranslucentModal(
        'mixed-modal-var.tsx',
        'function C({ flag }: { flag: boolean }) { let content; if (flag) { content = <SafeAreaView><View /></SafeAreaView>; } else { content = <View />; } return <Modal statusBarTranslucent>{content}</Modal>; }',
      ),
    ).toBe(true);
    expect(
      hasUnsafeTranslucentModal(
        'unassigned-modal-var.tsx',
        'function C() { let content; return <Modal statusBarTranslucent>{content}</Modal>; }',
      ),
    ).toBe(true);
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
