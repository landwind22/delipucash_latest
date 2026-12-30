/**
 * UI-consistency + a11y regression tests for app/survey-responses/[id].tsx
 * (SurveyResponsesScreen — the owner-facing response analytics view).
 *
 * Only the aggregate data hook (useSurveyResponseData) is mocked; the real SurveyResponseUIStore
 * (and its pure parse/filter/analytics helpers) drives the view. The chart components are stubbed
 * to inert nodes so the SVG/analytics layer doesn't need a real canvas. Mirrors the question-detail
 * UI test: loading / access-denied / loaded states, the three view tabs, and the empty case.
 */
import React from 'react';
import { within } from '@testing-library/react-native';
import { renderWithProviders, screen, fireEvent, act, waitFor } from '@/test-utils';
import { useSurveyResponseData } from '@/services/surveyResponseHooks';
import * as Clipboard from 'expo-clipboard';
import {
  useSurveyResponseUIStore,
  parseResponses,
  filterResponses,
  computeAnalytics,
  exportToCSV,
  exportToPDFHtml,
  cleanFilters,
  selectHasFilters,
} from '@/store/SurveyResponseUIStore';
import {
  makeResponseData,
  makeSurveyResponses,
  makeSurveyResponse,
  makeSurvey,
  makeUploadSurvey,
} from '@/__tests__/fixtures/survey.factory';
import SurveyResponsesScreen from '@/app/survey-responses/[id]';

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({ id: 's-1' }),
}));
jest.mock('@/services/surveyResponseHooks', () => ({
  ...jest.requireActual('@/services/surveyResponseHooks'),
  useSurveyResponseData: jest.fn(),
}));
jest.mock('@/utils/auth', () => ({
  ...jest.requireActual('@/utils/auth'),
  useAuth: () => ({ auth: { user: { id: 'u-1' } }, isReady: true }),
}));
// Charts render SVG/canvas — stub to inert host nodes so the analytics view renders in jsdom.
jest.mock('@/components/ui/SurveyCharts', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Stub = (props: { children?: React.ReactNode }) => React.createElement('Chart', props, props?.children);
  return {
    __esModule: true,
    BarChart: Stub,
    BooleanChart: Stub,
    PieChart: Stub,
    RatingDisplay: Stub,
    StatCard: Stub,
    WordCloud: Stub,
    MiniLineChart: Stub,
    default: Stub,
  };
});

const mockUseResponseData = useSurveyResponseData as jest.Mock;

async function render(data: ReturnType<typeof makeResponseData>) {
  mockUseResponseData.mockReturnValue(data);
  const utils = renderWithProviders(<SurveyResponsesScreen />);
  await act(async () => {}); // flush post-mount async effects
  return utils;
}

beforeEach(() => {
  useSurveyResponseUIStore.getState().reset();
});

describe('SurveyResponsesScreen — states', () => {
  it('shows the loading state before the survey resolves', async () => {
    await render(makeResponseData({ isLoading: true, survey: undefined }));
    expect(screen.getByText('Loading survey responses...')).toBeOnTheScreen();
  });

  it('shows Access Denied when the viewer is not the owner', async () => {
    await render(makeResponseData({ isError: true, isOwner: false, error: new Error('nope') }));
    expect(screen.getByText('Access Denied')).toBeOnTheScreen();
    expect(screen.getByText('You do not have permission to view these responses.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Go Back' })).toBeOnTheScreen();
  });

  it('renders the header, response count, export action, and view tabs when loaded', async () => {
    await render(makeResponseData({ responses: makeSurveyResponses(3) }));
    expect(screen.getByLabelText('3 responses collected')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Export responses' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Go back' })).toBeOnTheScreen();
    for (const tab of ['Summary view', 'Questions view', 'Individual view']) {
      expect(screen.getByRole('tab', { name: tab })).toBeOnTheScreen();
    }
  });

  it('shows "0 responses collected" with no responses (no crash)', async () => {
    await render(makeResponseData({ responses: [] }));
    expect(screen.getByLabelText('0 responses collected')).toBeOnTheScreen();
  });

  it('shows offline state immediately when paused during cold load (no infinite spinner)', async () => {
    await render(
      makeResponseData({
        isLoading: true,
        isError: false,
        isPaused: true,
        isOwner: undefined,
        survey: undefined,
      }),
    );
    expect(screen.getByText('You Appear Offline')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeOnTheScreen();
    expect(screen.queryByText('Loading survey responses...')).toBeNull();
  });

  it('does not re-query the server when client search text changes', async () => {
    mockUseResponseData.mockClear();
    await render(makeResponseData({ responses: makeSurveyResponses(2) }));
    fireEvent.changeText(screen.getByLabelText('Search responses'), 'abc');
    const lastCallArgs = mockUseResponseData.mock.calls[mockUseResponseData.mock.calls.length - 1];
    expect(lastCallArgs[2]).toBeUndefined();
  });

  it('shows offline state instead of Access Denied when paused without survey', async () => {
    await render(
      makeResponseData({
        isError: true,
        isOwnershipError: true,
        isPaused: true,
        isOwner: undefined,
        survey: undefined,
        error: new Error('Network offline'),
      }),
    );
    expect(screen.getByText('You Appear Offline')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeOnTheScreen();
    expect(screen.queryByText('Access Denied')).toBeNull();
  });

  it('shows generic error with Retry on ownership lookup network error', async () => {
    await render(
      makeResponseData({
        isError: true,
        isOwnershipError: true,
        isPaused: false,
        isOwner: undefined,
        survey: undefined,
        error: new Error('Server 500'),
      }),
    );
    expect(screen.getByText('Error Loading Data')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeOnTheScreen();
  });

  it('shows Access Denied when viewer is not owner even without isError flag', async () => {
    await render(makeResponseData({ isError: false, isOwnershipError: false, isOwner: false }));
    expect(screen.getByText('Access Denied')).toBeOnTheScreen();
  });

  it('keeps the screen root container non-accessible so interactive children stay exposed', async () => {
    await render(makeResponseData({ responses: makeSurveyResponses(2) }));
    const root = screen.getByLabelText('Survey Responses Screen');
    expect(root.props.accessible).not.toBe(true);
  });

  it('derives header status pill from dates and cap when status is omitted (never shows Loading)', async () => {
    const active = makeSurvey({
      status: undefined,
      startDate: '2020-01-01T00:00:00.000Z',
      endDate: '2099-01-01T00:00:00.000Z',
      maxResponses: undefined,
    });
    const first = await render(makeResponseData({ survey: active, responses: makeSurveyResponses(1) }));
    expect(screen.getByText('Live')).toBeOnTheScreen();
    expect(screen.queryByText('Loading')).toBeNull();
    first.unmount();

    const ended = makeSurvey({
      status: undefined,
      startDate: '2020-01-01T00:00:00.000Z',
      endDate: '2021-01-01T00:00:00.000Z',
    });
    const second = await render(makeResponseData({ survey: ended, responses: makeSurveyResponses(1) }));
    expect(screen.getByText('Completed')).toBeOnTheScreen();
    expect(screen.queryByText('Loading')).toBeNull();
    second.unmount();

    const upcoming = makeSurvey({
      status: undefined,
      startDate: '2098-01-01T00:00:00.000Z',
      endDate: '2099-01-01T00:00:00.000Z',
    });
    const third = await render(makeResponseData({ survey: upcoming, responses: [] }));
    expect(screen.getByText('Upcoming')).toBeOnTheScreen();
    expect(screen.queryByText('Loading')).toBeNull();
    third.unmount();

    const capped = makeSurvey({
      status: undefined,
      startDate: '2020-01-01T00:00:00.000Z',
      endDate: '2099-01-01T00:00:00.000Z',
      maxResponses: 2,
      totalResponses: 2,
    });
    await render(makeResponseData({ survey: capped, responses: makeSurveyResponses(2) }));
    expect(screen.getByText('Completed')).toBeOnTheScreen();
    expect(screen.queryByText('Loading')).toBeNull();
  });

  it('updates derived header status when startDate or endDate passes while mounted', async () => {
    jest.useFakeTimers({ now: new Date('2026-06-15T12:00:00.000Z') });
    try {
      const survey = makeSurvey({
        status: undefined,
        startDate: '2026-06-15T12:00:05.000Z',
        endDate: '2026-06-15T12:00:15.000Z',
        maxResponses: undefined,
      });
      await render(makeResponseData({ survey, responses: [] }));
      expect(screen.getByText('Upcoming')).toBeOnTheScreen();

      await act(async () => {
        jest.advanceTimersByTime(5_000);
      });
      expect(screen.getByText('Live')).toBeOnTheScreen();

      await act(async () => {
        jest.advanceTimersByTime(10_001);
      });
      expect(screen.getByText('Completed')).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it('uses fresh current time when a status-less survey arrives asynchronously after mount', async () => {
    jest.useFakeTimers({ now: new Date('2026-06-15T12:00:00.000Z') });
    try {
      const utils = await render(makeResponseData({ isLoading: true, survey: undefined }));
      expect(screen.getByText('Loading survey responses...')).toBeOnTheScreen();

      jest.setSystemTime(new Date('2026-06-15T12:00:30.000Z'));
      const arrived = makeSurvey({
        status: undefined,
        startDate: '2026-06-15T12:00:10.000Z',
        endDate: '2026-06-15T12:00:20.000Z',
        maxResponses: undefined,
      });
      mockUseResponseData.mockReturnValue(makeResponseData({ survey: arrived, responses: [] }));
      utils.rerender(<SurveyResponsesScreen />);
      await act(async () => {});

      expect(screen.getByText('Completed')).toBeOnTheScreen();
      expect(screen.queryByText('Upcoming')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('SurveyResponsesScreen — view tabs', () => {
  it('switches the active view mode on tab press', async () => {
    await render(makeResponseData({ responses: makeSurveyResponses(2) }));
    expect(useSurveyResponseUIStore.getState().viewMode).toBe('summary');

    fireEvent.press(screen.getByRole('tab', { name: 'Questions view' }));
    expect(useSurveyResponseUIStore.getState().viewMode).toBe('questions');

    fireEvent.press(screen.getByRole('tab', { name: 'Individual view' }));
    expect(useSurveyResponseUIStore.getState().viewMode).toBe('individual');
  });

  it('renders NPS > 5 as compact rating badge and copies text answers with expo-clipboard', async () => {
    const survey = makeSurvey({
      id: 's-nps',
      uploads: [
        {
          id: 'q-nps',
          text: 'How likely are you to recommend?',
          type: 'rating',
          options: JSON.stringify({ min: 1, max: 10 }),
          placeholder: null,
          minValue: 1,
          maxValue: 10,
          required: true,
          surveyId: 's-nps',
          userId: 'u-1',
          createdAt: '2026-06-01T00:00:00.000Z',
          updatedAt: '2026-06-01T00:00:00.000Z',
        },
        {
          id: 'q-text',
          text: 'Why?',
          type: 'text',
          options: '{}',
          placeholder: null,
          minValue: null,
          maxValue: null,
          required: false,
          surveyId: 's-nps',
          userId: 'u-1',
          createdAt: '2026-06-01T00:00:00.000Z',
          updatedAt: '2026-06-01T00:00:00.000Z',
        },
      ],
    });
    const responses = [
      {
        id: 'r-1',
        userId: 'u-2',
        surveyId: 's-nps',
        responses: JSON.stringify({ 'q-nps': 8, 'q-text': 'Great speed' }),
        createdAt: '2026-06-02T10:00:00.000Z',
        updatedAt: '2026-06-02T10:00:00.000Z',
      },
    ];
    await render(
      makeResponseData({
        survey,
        questions: survey.uploads,
        responses,
      }),
    );

    fireEvent.press(screen.getByRole('tab', { name: 'Individual view' }));
    expect(screen.getByText('8 / 10 ★')).toBeOnTheScreen();

    fireEvent.press(screen.getByRole('tab', { name: 'Questions view' }));
    fireEvent.press(screen.getByText('Why?'));
    fireEvent.press(screen.getByText('"Great speed"'));
    await act(async () => {});
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Great speed');
  });
});

describe('SurveyResponseUIStore helpers', () => {
  const sampleSurvey = makeSurvey({ id: 's-h', title: 'Test <Script> & "Quotes"', maxResponses: undefined });
  const sampleQuestions = [
    {
      id: 'q1',
      text: '=HYPERLINK("bad")',
      type: 'number',
      options: '{}',
      placeholder: null,
      minValue: null,
      maxValue: null,
      required: true,
      surveyId: 's-h',
      userId: 'u-1',
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 'q2',
      text: 'Recommend?',
      type: 'boolean',
      options: '{}',
      placeholder: null,
      minValue: null,
      maxValue: null,
      required: true,
      surveyId: 's-h',
      userId: 'u-1',
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 'q3',
      text: 'NPS',
      type: 'rating',
      options: '{}',
      placeholder: null,
      minValue: 1,
      maxValue: 10,
      required: true,
      surveyId: 's-h',
      userId: 'u-1',
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
  ];

  it('quotes CSV headers, neutralizes formula injection, and keeps 0 and false', () => {
    const parsed = parseResponses([
      {
        id: 'r-csv',
        userId: 'u-2',
        surveyId: 's-h',
        responses: JSON.stringify({ q1: 0, q2: false, q3: '+cmd' }),
        createdAt: '2026-06-02T10:00:00.000Z',
        updatedAt: '2026-06-02T10:00:00.000Z',
      },
    ]);
    const csv = exportToCSV(sampleSurvey, sampleQuestions, parsed);
    const [headerLine, rowLine] = csv.split('\n');
    expect(headerLine).toContain('"\'=HYPERLINK(""bad"")"');
    expect(headerLine.startsWith('"Timestamp","Respondent"')).toBe(true);
    expect(rowLine).toContain('"0"');
    expect(rowLine).toContain('"false"');
    expect(rowLine).toContain('"\'+cmd"');
  });

  it('escapes HTML in PDF export and uses question maxValue for ratings', () => {
    const parsed = parseResponses([
      {
        id: 'r-pdf',
        userId: '<img src=x>',
        surveyId: 's-h',
        responses: JSON.stringify({ q1: '<script>1</script>', q2: true, q3: 9 }),
        createdAt: '2026-06-02T10:00:00.000Z',
        updatedAt: '2026-06-02T10:00:00.000Z',
      },
    ]);
    const analytics = computeAnalytics(sampleSurvey, sampleQuestions, parsed);
    const html = exportToPDFHtml(sampleSurvey, sampleQuestions, parsed, analytics);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('&lt;script&gt;1&lt;/script&gt;');
    expect(html).toContain('9 / 10 ★');
  });

  it('stamps Completed in PDF export when responsesSubmitted hits maxResponses even with filtered slice', () => {
    const cappedSurvey = makeSurvey({
      status: undefined,
      maxResponses: 10,
      responsesSubmitted: 10,
      startDate: '2020-01-01T00:00:00.000Z',
      endDate: '2099-01-01T00:00:00.000Z',
    });
    const parsed = parseResponses(makeSurveyResponses(2));
    const analytics = computeAnalytics(cappedSurvey, sampleQuestions, parsed);
    const html = exportToPDFHtml(cappedSurvey, sampleQuestions, parsed, analytics);
    expect(html).toContain('<strong>Status:</strong> Completed');
  });

  it('computes real average time, unlimited completionRate, and does not mutate input array', () => {
    const parsed = parseResponses([
      {
        id: 'r-old',
        userId: 'u-1',
        surveyId: 's-h',
        responses: JSON.stringify({ q1: 1 }),
        startedAt: '2026-06-01T10:00:00.000Z',
        completedAt: '2026-06-01T10:01:00.000Z',
        createdAt: '2026-06-01T10:01:00.000Z',
        updatedAt: '2026-06-01T10:01:00.000Z',
      },
      {
        id: 'r-new',
        userId: 'u-2',
        surveyId: 's-h',
        responses: JSON.stringify({ q1: 2 }),
        startedAt: '2026-06-02T10:00:00.000Z',
        completedAt: '2026-06-02T10:02:00.000Z',
        createdAt: '2026-06-02T10:02:00.000Z',
        updatedAt: '2026-06-02T10:02:00.000Z',
      },
    ]);
    const firstBefore = parsed[0].userId;
    const analytics = computeAnalytics(sampleSurvey, sampleQuestions, parsed);
    expect(parsed[0].userId).toBe(firstBefore);
    expect(analytics.averageCompletionTime).toBe(90);
    expect(analytics.completionRate).toBe(100);
    expect(analytics.lastResponseAt).toBe('2026-06-02T10:02:00.000Z');
  });

  it('computes real average time from server createdAt/completedAt rows without startedAt', () => {
    const parsed = parseResponses([
      {
        id: 'r-srv',
        userId: 'u-1',
        surveyId: 's-h',
        responses: JSON.stringify({ q1: 1 }),
        createdAt: '2026-06-01T10:00:00.000Z',
        completedAt: '2026-06-01T10:00:45.000Z',
        updatedAt: '2026-06-01T10:00:45.000Z',
      },
    ]);
    const analytics = computeAnalytics(sampleSurvey, sampleQuestions, parsed);
    expect(analytics.averageCompletionTime).toBe(45);
    expect(analytics.lastResponseAt).toBe('2026-06-01T10:00:45.000Z');
  });

  it('returns 0 averageCompletionTime when no timing fields are present', () => {
    const parsed = parseResponses(makeSurveyResponses(2));
    const analytics = computeAnalytics(sampleSurvey, sampleQuestions, parsed);
    expect(analytics.averageCompletionTime).toBe(0);
  });

  it('treats date-only endDate as inclusive end-of-day and cleans undefined filters', () => {
    const parsed = parseResponses([
      {
        id: 'r-day',
        userId: 'u-1',
        surveyId: 's-h',
        responses: JSON.stringify({ q1: 5 }),
        createdAt: '2026-06-05T23:30:00.000Z',
        updatedAt: '2026-06-05T23:30:00.000Z',
      },
    ]);
    const matched = filterResponses(parsed, {
      dateRange: { startDate: '2026-06-01', endDate: '2026-06-05' },
    });
    expect(matched).toHaveLength(1);

    useSurveyResponseUIStore.getState().setFilters({ completionStatus: 'all', respondentId: undefined });
    expect(selectHasFilters(useSurveyResponseUIStore.getState())).toBe(false);
    expect(cleanFilters({ completionStatus: 'all', searchQuery: '' })).toEqual({});
  });

  it('shows Load more responses and Export modal Load all when hasNextPage is true', async () => {
    const fetchNextPage = jest.fn(async () => ({}));
    const loadAllResponses = jest.fn(async () => ({ loadedCount: 120, totalCount: 120, truncated: false }));
    mockUseResponseData.mockReturnValue(
      makeResponseData({
        survey: makeSurvey({ id: 's-more', userId: 'u-1', responsesSubmitted: 120 }),
        questions: [
          makeUploadSurvey({ id: 'q-nps', text: 'NPS', type: 'rating', minValue: 0, maxValue: 10 }),
        ],
        responses: [
          makeSurveyResponse({ id: 'r-zero', responses: JSON.stringify({ 'q-nps': 0 }) }),
        ],
        pagination: { page: 1, limit: 100, total: 120, totalPages: 2 },
        hasNextPage: true,
        isFetchingNextPage: false,
        fetchNextPage,
        loadAllResponses,
      }),
    );

    renderWithProviders(<SurveyResponsesScreen />);
    const loadMoreBtn = screen.getByLabelText('Load more responses');
    expect(loadMoreBtn).toBeOnTheScreen();
    expect(screen.getByText('Loaded 1 of 120 responses')).toBeOnTheScreen();
    fireEvent.press(loadMoreBtn);
    expect(fetchNextPage).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByLabelText('Export responses'));
    expect(
      within(screen.getByLabelText('Export survey responses')).getByText('Loaded 1 of 120 responses'),
    ).toBeOnTheScreen();
    const loadAllBtn = screen.getByLabelText('Load all responses');
    fireEvent.press(loadAllBtn);
    await waitFor(() => expect(loadAllResponses).toHaveBeenCalledTimes(1));

    fireEvent.press(screen.getByLabelText('Close export dialog'));
    fireEvent.press(screen.getByRole('tab', { name: /Individual/i }));
    expect(screen.getByText('0 / 10 ★')).toBeOnTheScreen();
  });

  it('disables export buttons during loadAll and surfaces inline load-more retry error', async () => {
    let resolveLoadAll: ((v: { loadedCount: number; totalCount: number; truncated: boolean }) => void) | undefined;
    const loadAllResponses = jest.fn(
      () => new Promise<{ loadedCount: number; totalCount: number; truncated: boolean }>((r) => { resolveLoadAll = r; }),
    );
    mockUseResponseData.mockReturnValue(
      makeResponseData({
        survey: makeSurvey({ id: 's-busy', userId: 'u-1', responsesSubmitted: 120 }),
        questions: [
          makeUploadSurvey({ id: 'q-nps', text: 'NPS', type: 'rating', minValue: 0, maxValue: 10 }),
        ],
        responses: [
          makeSurveyResponse({ id: 'r-blank', responses: JSON.stringify({ 'q-nps': '   ' }) }),
        ],
        pagination: { page: 1, limit: 100, total: 120, totalPages: 2 },
        hasNextPage: true,
        isLoadMoreError: true,
        loadMoreError: new Error('Page 2 failed'),
        loadAllResponses,
      }),
    );

    renderWithProviders(<SurveyResponsesScreen />);
    expect(screen.getByText('Page 2 failed')).toBeOnTheScreen();
    expect(screen.getByLabelText('Retry loading more responses')).toBeOnTheScreen();

    fireEvent.press(screen.getByLabelText('Export responses'));
    fireEvent.press(screen.getByLabelText('Load all responses'));
    expect(screen.getByLabelText('Export as CSV spreadsheet').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Export as PDF document').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Export as JSON data').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Share link to responses').props.accessibilityState.disabled).toBe(true);

    await act(async () => {
      resolveLoadAll?.({ loadedCount: 120, totalCount: 120, truncated: false });
    });

    fireEvent.press(screen.getByLabelText('Close export dialog'));
    fireEvent.press(screen.getByRole('tab', { name: /Individual/i }));
    expect(screen.queryByText('0 / 10 ★')).toBeNull();
  });

  it('keeps Load more responses visible when filters match no loaded rows in Summary and Individual views', async () => {
    const fetchNextPage = jest.fn(async () => ({}));
    mockUseResponseData.mockReturnValue(
      makeResponseData({
        survey: makeSurvey({ id: 's-filter-page', userId: 'u-1', responsesSubmitted: 120 }),
        responses: [makeSurveyResponse({ id: 'r-p1', responses: JSON.stringify({ q1: 'Alice' }) })],
        pagination: { page: 1, limit: 100, total: 120, totalPages: 2 },
        hasNextPage: true,
        fetchNextPage,
      }),
    );

    renderWithProviders(<SurveyResponsesScreen />);
    fireEvent.changeText(screen.getByLabelText('Search responses'), 'only-on-page-2');
    await act(async () => {});
    expect(
      screen.getByText('No responses yet. Analytics will appear once responses are submitted.'),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Load more responses')).toBeOnTheScreen();
    expect(screen.getByText('Loaded 1 of 120 responses')).toBeOnTheScreen();

    fireEvent.press(screen.getByRole('tab', { name: /Individual/i }));
    expect(screen.getByText('No responses to display')).toBeOnTheScreen();
    const loadMoreBtn = screen.getByLabelText('Load more responses');
    expect(loadMoreBtn).toBeOnTheScreen();
    fireEvent.press(loadMoreBtn);
    await waitFor(() => expect(fetchNextPage).toHaveBeenCalledTimes(1));
  });
});
