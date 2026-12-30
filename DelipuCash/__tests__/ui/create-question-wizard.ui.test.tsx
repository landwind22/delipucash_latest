import React from 'react';
import { Keyboard, Platform, StyleSheet } from 'react-native';
import { act, renderWithProviders, screen } from '@/test-utils';
import { CreateQuestionWizard } from '@/components/feed/CreateQuestionWizard';
import { SPACING } from '@/utils/theme';

describe('CreateQuestionWizard safe area and inputs', () => {
  const originalOS = Platform.OS;

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    jest.restoreAllMocks();
  });

  function mockKeyboardListeners() {
    const listeners = new Map<string, () => void>();
    jest.spyOn(Keyboard, 'addListener').mockImplementation((eventName, cb) => {
      listeners.set(String(eventName), cb as () => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>;
    });
    return listeners;
  }

  it('applies top and bottom safe-area insets on Android and collapses footer padding when keyboard opens', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const listeners = mockKeyboardListeners();

    renderWithProviders(
      <CreateQuestionWizard visible onClose={jest.fn()} onSubmit={jest.fn()} />,
    );

    const headerStyle = StyleSheet.flatten(screen.getByTestId('create-question-header').props.style);
    const footerStyle = StyleSheet.flatten(screen.getByTestId('create-question-footer').props.style);
    expect(headerStyle.paddingTop).toBe(47 + SPACING.md);
    expect(footerStyle.paddingBottom).toBe(Math.max(SPACING.base, 34 + SPACING.sm));

    act(() => listeners.get('keyboardDidShow')?.());
    expect(StyleSheet.flatten(screen.getByTestId('create-question-footer').props.style).paddingBottom).toBe(
      SPACING.base,
    );

    act(() => listeners.get('keyboardDidHide')?.());
    expect(StyleSheet.flatten(screen.getByTestId('create-question-footer').props.style).paddingBottom).toBe(
      Math.max(SPACING.base, 34 + SPACING.sm),
    );
  });

  it('avoids double top inset on iOS formSheet while keeping bottom safe-area inset', () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    mockKeyboardListeners();

    renderWithProviders(
      <CreateQuestionWizard visible onClose={jest.fn()} onSubmit={jest.fn()} />,
    );

    const headerStyle = StyleSheet.flatten(screen.getByTestId('create-question-header').props.style);
    const footerStyle = StyleSheet.flatten(screen.getByTestId('create-question-footer').props.style);
    expect(headerStyle.paddingTop).toBe(SPACING.md);
    expect(footerStyle.paddingBottom).toBe(Math.max(SPACING.base, 34 + SPACING.sm));
  });

  it('keeps Question Title single-line with a concise placeholder and Details multiline', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    mockKeyboardListeners();

    renderWithProviders(
      <CreateQuestionWizard visible onClose={jest.fn()} onSubmit={jest.fn()} />,
    );

    const titleInput = screen.getByLabelText('Question Title');
    const detailsInput = screen.getByLabelText('Details (Optional)');

    expect(titleInput.props.multiline).toBe(false);
    expect(titleInput.props.numberOfLines).toBe(1);
    expect(titleInput.props.placeholder).toBe('e.g., How to stay productive remotely?');
    expect(detailsInput.props.multiline).toBe(true);
    expect(detailsInput.props.numberOfLines).toBeUndefined();
  });
});
