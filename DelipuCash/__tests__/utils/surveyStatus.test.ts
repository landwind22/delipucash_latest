import { deriveSurveyStatus, getSurveyStatusLabel } from '@/utils/surveyStatus';

const FIXED_NOW = new Date('2026-06-15T12:00:00.000Z').getTime();

describe('deriveSurveyStatus', () => {
  it('returns null for missing survey', () => {
    expect(deriveSurveyStatus(null, FIXED_NOW)).toBeNull();
    expect(deriveSurveyStatus(undefined, FIXED_NOW)).toBeNull();
  });

  it('honors explicit status when provided', () => {
    expect(
      deriveSurveyStatus(
        {
          status: 'scheduled',
          startDate: '2026-01-01T00:00:00.000Z',
          endDate: '2026-02-01T00:00:00.000Z',
        },
        FIXED_NOW,
      ),
    ).toBe('scheduled');
    expect(
      deriveSurveyStatus(
        {
          status: 'running',
          startDate: '2026-01-01T00:00:00.000Z',
          endDate: '2026-02-01T00:00:00.000Z',
        },
        FIXED_NOW,
      ),
    ).toBe('running');
    expect(
      deriveSurveyStatus(
        {
          status: 'completed',
          startDate: '2026-06-01T00:00:00.000Z',
          endDate: '2026-07-01T00:00:00.000Z',
        },
        FIXED_NOW,
      ),
    ).toBe('completed');
  });

  it('derives running, scheduled, and completed from dates when status is absent', () => {
    expect(
      deriveSurveyStatus(
        { startDate: '2026-06-01T00:00:00.000Z', endDate: '2026-07-01T00:00:00.000Z' },
        FIXED_NOW,
      ),
    ).toBe('running');
    expect(
      deriveSurveyStatus(
        { startDate: '2026-06-20T00:00:00.000Z', endDate: '2026-07-01T00:00:00.000Z' },
        FIXED_NOW,
      ),
    ).toBe('scheduled');
    expect(
      deriveSurveyStatus(
        { startDate: '2026-05-01T00:00:00.000Z', endDate: '2026-06-10T00:00:00.000Z' },
        FIXED_NOW,
      ),
    ).toBe('completed');
  });

  it('marks survey completed when response cap is reached', () => {
    expect(
      deriveSurveyStatus(
        {
          startDate: '2026-06-01T00:00:00.000Z',
          endDate: '2026-07-01T00:00:00.000Z',
          maxResponses: 10,
          responsesCount: 10,
        },
        FIXED_NOW,
      ),
    ).toBe('completed');
  });

  it('prefers responsesSubmitted over truncated totalResponses', () => {
    expect(
      deriveSurveyStatus(
        {
          startDate: '2026-06-01T00:00:00.000Z',
          endDate: '2099-01-01T00:00:00.000Z',
          maxResponses: 150,
          responsesSubmitted: 150,
          totalResponses: 100,
        },
        FIXED_NOW,
      ),
    ).toBe('completed');
  });

  it('maps derived statuses to display labels', () => {
    expect(getSurveyStatusLabel('running')).toBe('Live');
    expect(getSurveyStatusLabel('scheduled')).toBe('Upcoming');
    expect(getSurveyStatusLabel('completed')).toBe('Completed');
  });
});
