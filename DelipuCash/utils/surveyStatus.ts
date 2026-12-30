import type { Survey } from '@/types';

export type DerivedSurveyStatus = 'running' | 'scheduled' | 'completed';

export type SurveyStatusInput = Pick<
  Survey,
  'status' | 'startDate' | 'endDate' | 'maxResponses' | 'responsesCount' | 'totalResponses' | 'responsesSubmitted'
>;

export function deriveSurveyStatus(
  survey: SurveyStatusInput,
  nowMs?: number,
): DerivedSurveyStatus;
export function deriveSurveyStatus(
  survey: SurveyStatusInput | null | undefined,
  nowMs?: number,
): DerivedSurveyStatus | null;
export function deriveSurveyStatus(
  survey: SurveyStatusInput | null | undefined,
  nowMs: number = Date.now(),
): DerivedSurveyStatus | null {
  if (!survey) return null;

  if (
    survey.status === 'running' ||
    survey.status === 'scheduled' ||
    survey.status === 'completed'
  ) {
    return survey.status;
  }

  const count = survey.responsesCount ?? survey.responsesSubmitted ?? survey.totalResponses ?? 0;
  if (typeof survey.maxResponses === 'number' && survey.maxResponses > 0 && count >= survey.maxResponses) {
    return 'completed';
  }

  const end = new Date(survey.endDate).getTime();
  if (Number.isFinite(end) && end < nowMs) return 'completed';

  const start = new Date(survey.startDate).getTime();
  if (Number.isFinite(start) && start > nowMs) return 'scheduled';

  return 'running';
}

export function getSurveyStatusLabel(status: DerivedSurveyStatus): string {
  switch (status) {
    case 'running':
      return 'Live';
    case 'scheduled':
      return 'Upcoming';
    case 'completed':
      return 'Completed';
  }
}
