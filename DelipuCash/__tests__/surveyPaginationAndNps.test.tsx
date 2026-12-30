import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { renderWithProviders, screen, createProvidersWrapper, createTestQueryClient } from '@/test-utils';
import { computeQuestionAggregate as computeUIAggregate } from '@/store/SurveyResponseUIStore';
import { computeQuestionAggregate as computeStoreAggregate } from '@/store/SurveyStore';
import { RatingDisplay } from '@/components/ui/SurveyCharts';
import { surveyApi } from '@/services/surveyApi';
import {
  surveyResponseKeys,
  useInvalidateSurveyResponses,
  useSurveyResponseData,
} from '@/services/surveyResponseHooks';
import { makeSurvey, makeSurveyResponse, makeUploadSurvey } from '@/__tests__/fixtures/survey.factory';

describe('0–10 NPS rating buckets and display', () => {
  const readBarLabels = (json: unknown): string[] => {
    type Node = { type?: string; children?: (Node | string)[] };
    const found: string[] = [];
    const walk = (node: Node | string | null | undefined) => {
      if (!node || typeof node === 'string' || !Array.isArray(node.children)) return;
      if (
        node.type === 'View' &&
        node.children.length === 3 &&
        typeof node.children[0] === 'object' &&
        node.children[0]?.type === 'Text' &&
        typeof node.children[1] === 'object' &&
        node.children[1]?.type === 'View' &&
        node.children[1]?.children?.length === 1 &&
        typeof node.children[2] === 'object' &&
        node.children[2]?.type === 'Text'
      ) {
        const label = node.children[0].children?.[0];
        if (typeof label === 'string') found.push(label);
        return;
      }
      for (const child of node.children) walk(child);
    };
    walk(json as Node);
    return found;
  };

  const npsQuestion = makeUploadSurvey({
    id: 'q-nps',
    text: 'How likely are you to recommend us?',
    type: 'rating',
    minValue: 0,
    maxValue: 10,
  });

  it('buckets 0, 5, and 10 accurately in both SurveyResponseUIStore and SurveyStore', () => {
    const parsed = [
      { userId: 'u1', createdAt: '2026-06-01T00:00:00.000Z', responses: { 'q-nps': 0 }, isComplete: true },
      { userId: 'u2', createdAt: '2026-06-01T00:00:00.000Z', responses: { 'q-nps': 5 }, isComplete: true },
      { userId: 'u3', createdAt: '2026-06-01T00:00:00.000Z', responses: { 'q-nps': 10 }, isComplete: true },
    ];

    const uiAgg = computeUIAggregate(npsQuestion, parsed);
    const storeAgg = computeStoreAggregate(npsQuestion, parsed);

    for (const agg of [uiAgg, storeAgg]) {
      expect(agg.minRating).toBe(0);
      expect(agg.maxRating).toBe(10);
      expect(agg.ratingDistribution).toHaveLength(11);
      expect(agg.ratingDistribution![0]).toBe(1);
      expect(agg.ratingDistribution![5]).toBe(1);
      expect(agg.ratingDistribution![10]).toBe(1);
      expect(agg.averageRating).toBe(5);
    }
  });

  it('caps visual star row at 5 proportional stars for 0–10 scales and renders 0 label', () => {
    const { toJSON } = renderWithProviders(
      <RatingDisplay
        average={5}
        distribution={[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]}
        total={3}
        minRating={0}
        maxRating={10}
      />,
    );

    expect(screen.getAllByText('★')).toHaveLength(5);
    expect(readBarLabels(toJSON())).toEqual(['10', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0']);
    expect(screen.getByText('3 responses')).toBeOnTheScreen();
  });

  it('preserves 5-star row for 1–5 scales', () => {
    const { toJSON } = renderWithProviders(
      <RatingDisplay
        average={4}
        distribution={[0, 0, 1, 2, 1]}
        total={4}
      />,
    );

    expect(screen.getAllByText('★')).toHaveLength(5);
    expect(readBarLabels(toJSON())).toEqual(['5', '4', '3', '2', '1']);
  });

  it('caps huge maxValue safely to 100 buckets, rejects inverted/equal bounds, and parses numeric strings', () => {
    const huge = makeUploadSurvey({ id: 'q-huge', text: 'Huge', type: 'rating', minValue: 0, maxValue: 1e9 });
    const inverted = makeUploadSurvey({ id: 'q-inv', text: 'Inv', type: 'rating', minValue: 10, maxValue: 5 });
    const equal = makeUploadSurvey({ id: 'q-eq', text: 'Eq', type: 'rating', minValue: 0, maxValue: 0 });
    const parsed = [
      { userId: 'u1', createdAt: '2026-06-01T00:00:00.000Z', responses: { 'q-huge': '0', 'q-inv': 3, 'q-eq': 2 }, isComplete: true },
    ];

    for (const fn of [computeUIAggregate, computeStoreAggregate]) {
      const h = fn(huge, parsed);
      expect(h.minRating).toBe(0);
      expect(h.maxRating).toBe(99);
      expect(h.ratingDistribution).toHaveLength(100);
      expect(h.ratingDistribution![0]).toBe(1);

      const inv = fn(inverted, parsed);
      expect(inv.minRating).toBe(1);
      expect(inv.maxRating).toBe(5);
      expect(inv.ratingDistribution).toHaveLength(5);

      const eq = fn(equal, parsed);
      expect(eq.minRating).toBe(1);
      expect(eq.maxRating).toBe(5);
      expect(eq.ratingDistribution).toHaveLength(5);
    }
  });

  it('handles mismatched distribution length, inverted, equal, and NaN bounds without negative labels', () => {
    const r1 = renderWithProviders(
      <RatingDisplay
        average={3}
        distribution={[1, 2, 1, 0, 1, 0, 1, 0, 0, 0, 1]}
        total={7}
        minRating={NaN}
        maxRating={NaN}
      />,
    );
    expect(readBarLabels(r1.toJSON())).toEqual(['11', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1']);

    const r2 = renderWithProviders(
      <RatingDisplay average={2} distribution={[1, 2, 3]} total={6} minRating={10} maxRating={5} />,
    );
    expect(readBarLabels(r2.toJSON())).toEqual(['3', '2', '1']);

    const r3 = renderWithProviders(
      <RatingDisplay average={0} distribution={[1, 0]} total={1} minRating={0} maxRating={0} />,
    );
    expect(readBarLabels(r3.toJSON())).toEqual(['2', '1']);
  });
});

describe('useSurveyResponseData infinite pagination', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('fetches multiple pages past 100 responses, deduplicates overlapping ids, and loads all pages', async () => {
    const survey = makeSurvey({ id: 's-page', userId: 'owner-1' });
    jest.spyOn(surveyApi, 'getById').mockResolvedValue({ success: true, data: survey });
    jest.spyOn(surveyApi, 'getAnalytics').mockResolvedValue({
      success: true,
      data: {
        surveyId: 's-page',
        title: survey.title,
        totalResponses: 102,
        completionRate: 100,
        averageTime: 60,
        responsesByDay: [],
        questionStats: [],
      },
    });
    const getResponsesSpy = jest.spyOn(surveyApi, 'getResponses').mockImplementation(async (_id, page) => {
      if (page === 1) {
        return {
          success: true,
          data: [makeSurveyResponse({ id: 'r-1' }), makeSurveyResponse({ id: 'r-overlap' })],
          pagination: { page: 1, limit: 100, total: 3, totalPages: 2 },
        };
      }
      return {
        success: true,
        data: [makeSurveyResponse({ id: 'r-overlap' }), makeSurveyResponse({ id: 'r-3' })],
        pagination: { page: 2, limit: 100, total: 3, totalPages: 2 },
      };
    });

    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useSurveyResponseData('s-page', 'owner-1'), {
      wrapper: createProvidersWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.responses).toHaveLength(2);
      expect(result.current.hasNextPage).toBe(true);
    });

    let loadSummary: { loadedCount: number; totalCount: number; truncated: boolean } | undefined;
    await act(async () => {
      loadSummary = await result.current.loadAllResponses();
    });

    expect(getResponsesSpy).toHaveBeenCalledWith('s-page', 1, 100);
    expect(getResponsesSpy).toHaveBeenCalledWith('s-page', 2, 100);
    await waitFor(() => {
      expect(result.current.responses.map((r) => r.id)).toEqual(['r-1', 'r-overlap', 'r-3']);
      expect(result.current.hasNextPage).toBe(false);
    });
    expect(loadSummary).toEqual({ loadedCount: 3, totalCount: 3, truncated: false });
  });

  it('invalidates both list and infiniteList keys for a surveyId', () => {
    const queryClient = createTestQueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useInvalidateSurveyResponses(), {
      wrapper: createProvidersWrapper(queryClient),
    });

    act(() => {
      result.current.invalidateResponses('s-1');
    });

    const arg = invalidateSpy.mock.calls[0]?.[0] as { predicate?: (q: { queryKey: readonly unknown[] }) => boolean };
    expect(typeof arg?.predicate).toBe('function');
    expect(arg.predicate!({ queryKey: surveyResponseKeys.list('s-1') })).toBe(true);
    expect(arg.predicate!({ queryKey: surveyResponseKeys.infiniteList('s-1') })).toBe(true);
    expect(arg.predicate!({ queryKey: surveyResponseKeys.infiniteList('s-other') })).toBe(false);
    expect(arg.predicate!({ queryKey: surveyResponseKeys.infiniteList('infinite') })).toBe(false);
  });

  it('keeps page 1 loaded with isLoadMoreError when page 2 fails', async () => {
    const survey = makeSurvey({ id: 's-err', userId: 'owner-1' });
    jest.spyOn(surveyApi, 'getById').mockResolvedValue({ success: true, data: survey });
    jest.spyOn(surveyApi, 'getAnalytics').mockResolvedValue({
      success: true,
      data: {
        surveyId: 's-err',
        title: survey.title,
        totalResponses: 2,
        completionRate: 100,
        averageTime: 30,
        responsesByDay: [],
        questionStats: [],
      },
    });
    jest.spyOn(surveyApi, 'getResponses').mockImplementation(async (_id, page) => {
      if (page === 1) {
        return {
          success: true,
          data: [makeSurveyResponse({ id: 'r-1' })],
          pagination: { page: 1, limit: 100, total: 2, totalPages: 2 },
        };
      }
      return {
        success: false,
        data: [],
        pagination: { page: 2, limit: 100, total: 2, totalPages: 2 },
        error: 'Page 2 unavailable',
      };
    });

    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useSurveyResponseData('s-err', 'owner-1'), {
      wrapper: createProvidersWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.responses).toHaveLength(1));

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => expect(result.current.isLoadMoreError).toBe(true));
    expect(result.current.isError).toBe(false);
    expect(result.current.responses.map((r) => r.id)).toEqual(['r-1']);
    expect(result.current.loadMoreError?.message).toBe('Page 2 unavailable');
  });

  it('terminates loadAllResponses with truncated: true when pagination makes no progress', async () => {
    const survey = makeSurvey({ id: 's-stall', userId: 'owner-1' });
    jest.spyOn(surveyApi, 'getById').mockResolvedValue({ success: true, data: survey });
    jest.spyOn(surveyApi, 'getAnalytics').mockResolvedValue({
      success: true,
      data: {
        surveyId: 's-stall',
        title: survey.title,
        totalResponses: 5,
        completionRate: 100,
        averageTime: 30,
        responsesByDay: [],
        questionStats: [],
      },
    });
    jest.spyOn(surveyApi, 'getResponses').mockResolvedValue({
      success: true,
      data: [makeSurveyResponse({ id: 'r-1' })],
      pagination: { page: 1, limit: 100, total: 5, totalPages: 3 },
    });

    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useSurveyResponseData('s-stall', 'owner-1'), {
      wrapper: createProvidersWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.responses).toHaveLength(1));

    let summary: { loadedCount: number; totalCount: number; truncated: boolean } | undefined;
    await act(async () => {
      summary = await result.current.loadAllResponses();
    });
    expect(summary?.loadedCount).toBe(1);
    expect(summary?.totalCount).toBe(5);
    expect(summary?.truncated).toBe(true);
  });

  it('marks loadAllResponses truncated when overlap drops unique count below server total on the last page', async () => {
    const survey = makeSurvey({ id: 's-drift', userId: 'owner-1' });
    jest.spyOn(surveyApi, 'getById').mockResolvedValue({ success: true, data: survey });
    jest.spyOn(surveyApi, 'getAnalytics').mockResolvedValue({
      success: true,
      data: {
        surveyId: 's-drift',
        title: survey.title,
        totalResponses: 3,
        completionRate: 100,
        averageTime: 30,
        responsesByDay: [],
        questionStats: [],
      },
    });
    jest.spyOn(surveyApi, 'getResponses').mockImplementation(async (_id, page) => {
      if (page === 1) {
        return {
          success: true,
          data: [makeSurveyResponse({ id: 'r-1' })],
          pagination: { page: 1, limit: 100, total: 2, totalPages: 2 },
        };
      }
      return {
        success: true,
        data: [makeSurveyResponse({ id: 'r-1' }), makeSurveyResponse({ id: 'r-2' })],
        pagination: { page: 2, limit: 100, total: 3, totalPages: 2 },
      };
    });

    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useSurveyResponseData('s-drift', 'owner-1'), {
      wrapper: createProvidersWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.responses).toHaveLength(1));

    let summary: { loadedCount: number; totalCount: number; truncated: boolean } | undefined;
    await act(async () => {
      summary = await result.current.loadAllResponses();
    });

    expect(summary).toEqual({ loadedCount: 2, totalCount: 3, truncated: true });
  });
});
