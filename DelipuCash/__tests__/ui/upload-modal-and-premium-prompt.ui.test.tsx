import React from 'react';
import { StyleSheet } from 'react-native';
import { act, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderWithProviders, screen, fireEvent } from '@/test-utils';
import { UploadModal } from '@/components/video/UploadModal';
import { VideoPremiumPrompt } from '@/components/payment/VideoPremiumPrompt';
import { useAuthStore } from '@/utils/auth/store';
import { useVideoStore } from '@/store/VideoStore';
import { DARK_COLORS } from '@/utils/theme';

const mockGetDocumentAsync = jest.fn();
const mockValidateMutateAsync = jest.fn();
const mockUploadVideoMutateAsync = jest.fn();
const mockUploadMediaMutateAsync = jest.fn();
let mockUploadProcessing = false;

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
}));

jest.mock('expo-document-picker', () => ({
  __esModule: true,
  getDocumentAsync: (...args: unknown[]) => mockGetDocumentAsync(...args),
}));

jest.mock('expo-image-picker', () => ({
  __esModule: true,
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));

jest.mock('expo-video-thumbnails', () => ({
  __esModule: true,
  getThumbnailAsync: jest.fn(async () => ({ uri: 'file:///auto-thumb.jpg' })),
}));

jest.mock('expo-file-system', () => ({
  __esModule: true,
  File: jest.fn().mockImplementation((uri: string) => ({
    uri,
    exists: true,
    size: 2048,
    delete: jest.fn(),
  })),
}));

jest.mock('@/hooks/useStatusBar', () => ({
  __esModule: true,
  useStatusBar: jest.fn(),
}));

jest.mock('@/components/ui/Toast', () => ({
  __esModule: true,
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('@/services/purchasesHooks', () => ({
  __esModule: true,
  useVideoPremiumAccess: () => ({
    hasVideoPremium: false,
    maxUploadSize: 40 * 1024 * 1024,
  }),
}));

jest.mock('@/services/r2UploadHooks', () => ({
  __esModule: true,
  useUploadVideoToR2: () => ({
    mutateAsync: (...args: unknown[]) => mockUploadVideoMutateAsync(...args),
    progress: mockUploadProcessing ? 100 : 0,
    isUploading: false,
    isProcessing: mockUploadProcessing,
  }),
  useUploadMediaToR2: () => ({
    mutateAsync: (...args: unknown[]) => mockUploadMediaMutateAsync(...args),
    progress: mockUploadProcessing ? 100 : 0,
    isUploading: false,
    isProcessing: mockUploadProcessing,
  }),
  useValidateR2Upload: () => ({
    mutateAsync: (...args: unknown[]) => mockValidateMutateAsync(...args),
  }),
}));

describe('UploadModal', () => {
  beforeEach(() => {
    mockGetDocumentAsync.mockReset();
    mockValidateMutateAsync.mockReset();
    mockUploadVideoMutateAsync.mockReset();
    mockUploadMediaMutateAsync.mockReset();
    mockUploadProcessing = false;
    (router.push as jest.Mock).mockClear();
    useVideoStore.getState().reset();
    useAuthStore.setState({ auth: { token: 't1', user: { id: 'u1' } } as any, isReady: true });
  });

  it('closes modal and navigates to /video-subscription when Upgrade CTA is pressed', async () => {
    const onClose = jest.fn();
    mockGetDocumentAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///big.mp4', name: 'big.mp4', size: 80 * 1024 * 1024, mimeType: 'video/mp4' }],
    });

    renderWithProviders(<UploadModal visible onClose={onClose} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Select video to upload'));
    });

    await waitFor(() => {
      expect(screen.getByText('File Too Large')).toBeTruthy();
    });

    const upgradeBtn = screen.getByLabelText('Upgrade to Video Premium');
    fireEvent.press(upgradeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/video-subscription');
  });

  it('falls back to client validation when server validateUpload returns NETWORK_ERROR', async () => {
    mockGetDocumentAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///clip.mp4', name: 'clip.mp4', size: 1024, mimeType: 'video/mp4' }],
    });
    mockValidateMutateAsync.mockResolvedValueOnce({
      success: false,
      data: { valid: false, error: 'NETWORK_ERROR' },
      error: 'offline',
    });

    renderWithProviders(<UploadModal visible onClose={jest.fn()} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Select video to upload'));
    });

    await waitFor(() => {
      expect(screen.getByText('clip.mp4')).toBeTruthy();
    });
    expect(screen.queryByText('File Too Large')).toBeNull();
  });

  it('shows Unsupported Format without Upgrade button for invalid MIME type', async () => {
    mockGetDocumentAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///notes.pdf', name: 'notes.pdf', size: 1024, mimeType: 'application/pdf' }],
    });

    renderWithProviders(<UploadModal visible onClose={jest.fn()} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Select video to upload'));
    });

    await waitFor(() => {
      expect(screen.getByText('Unsupported Format')).toBeTruthy();
    });
    expect(screen.queryByLabelText('Upgrade to Video Premium')).toBeNull();
  });

  it('passes fileSize fallback to upload hook and disables inputs while processing', async () => {
    mockGetDocumentAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///valid.mp4', name: 'valid.mp4', size: 0, mimeType: 'video/mp4' }],
    });
    mockValidateMutateAsync.mockResolvedValueOnce({ success: true, data: { valid: true } });
    mockUploadMediaMutateAsync.mockResolvedValueOnce({
      success: true,
      data: { id: 'v1', videoUrl: 'https://cdn.example/v1.mp4' },
    });

    const { rerender } = renderWithProviders(<UploadModal visible onClose={jest.fn()} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Select video to upload'));
    });
    await waitFor(() => {
      expect(screen.getByText('valid.mp4')).toBeTruthy();
      expect(screen.getByText('Auto-generated')).toBeTruthy();
    });

    fireEvent.changeText(screen.getByLabelText('Video title'), 'Farm Update');
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Upload video'));
    });

    await waitFor(() => {
      expect(mockUploadMediaMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ fileSize: 2048, title: 'Farm Update' }),
      );
    });

    mockUploadProcessing = true;
    rerender(<UploadModal visible onClose={jest.fn()} />);
    expect(screen.getByLabelText('Video title').props.editable).toBe(false);
    expect(screen.getByLabelText('Video description').props.editable).toBe(false);
  });

  it('treats NETWORK_ERROR with an HTTP status as a validation failure instead of offline fallback', async () => {
    mockGetDocumentAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///html413.mp4', name: 'html413.mp4', size: 1024, mimeType: 'video/mp4; codecs=avc1' }],
    });
    mockValidateMutateAsync.mockResolvedValueOnce({
      success: false,
      status: 413,
      data: { valid: false, error: 'NETWORK_ERROR' },
      error: 'Payload Too Large',
    });

    renderWithProviders(<UploadModal visible onClose={jest.fn()} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Select video to upload'));
    });

    await waitFor(() => {
      expect(screen.getByText('Validation Failed')).toBeTruthy();
      expect(screen.queryByText('html413.mp4')).toBeNull();
    });
  });

  it('accepts codec-parameterized MIME types when validation passes', async () => {
    mockGetDocumentAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///codec.mp4', name: 'codec.mp4', size: 1024, mimeType: 'video/mp4; codecs=avc1' }],
    });
    mockValidateMutateAsync.mockResolvedValueOnce({ success: true, data: { valid: true } });

    renderWithProviders(<UploadModal visible onClose={jest.fn()} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Select video to upload'));
    });

    await waitFor(() => {
      expect(screen.getByText('codec.mp4')).toBeTruthy();
    });
  });
});

describe('VideoPremiumPrompt', () => {
  it('keeps dismiss and upgrade buttons independently accessible with 48dp dismiss and onWarning contrast', () => {
    const onDismiss = jest.fn();
    const onUpgrade = jest.fn();

    renderWithProviders(
      <VideoPremiumPrompt action="upload a 120MB video" onDismiss={onDismiss} onUpgrade={onUpgrade} />,
    );

    const dismissButton = screen.getByLabelText('Dismiss upgrade prompt');
    const upgradeButton = screen.getByLabelText('Upgrade to Video Premium');
    const dismissStyle = StyleSheet.flatten(dismissButton.props.style);
    expect(dismissStyle.minWidth).toBeGreaterThanOrEqual(48);
    expect(dismissStyle.minHeight).toBeGreaterThanOrEqual(48);

    const ctaTextStyle = StyleSheet.flatten(screen.getByText('Upgrade Now').props.style);
    expect(ctaTextStyle.color).toBe(DARK_COLORS.onWarning);

    fireEvent.press(dismissButton);
    fireEvent.press(upgradeButton);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });
});
