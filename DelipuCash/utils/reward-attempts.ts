import type { UserAttemptRecord } from '@/services/hooks';
import type { AttemptedRewardQuestion } from '@/store/InstantRewardStore';

export const DEFAULT_REGULAR_REWARD_AMOUNT = 200;

export function resolveDisplayedRewardEarned(params: {
  isCorrect: boolean;
  rewardAmount: number;
  localAttempt: AttemptedRewardQuestion | null;
}): number {
  const { isCorrect, rewardAmount, localAttempt } = params;
  if (localAttempt?.paymentStatus === 'FAILED') return 0;
  if (localAttempt?.rewardEarned && localAttempt.rewardEarned > 0) {
    return localAttempt.rewardEarned;
  }
  return isCorrect ? rewardAmount : 0;
}

export function hydrateMissingServerAttempts(
  serverAttempts: UserAttemptRecord[],
  hasAttemptedQuestion: (questionId: string) => boolean,
  markQuestionAttempted: (attempt: Omit<AttemptedRewardQuestion, 'attemptedAt'>) => void,
): void {
  for (const attempt of serverAttempts) {
    if (!hasAttemptedQuestion(attempt.rewardQuestionId)) {
      markQuestionAttempted({
        questionId: attempt.rewardQuestionId,
        isCorrect: attempt.isCorrect,
        selectedAnswer: attempt.selectedAnswer,
        rewardEarned: 0,
        pointsEarned: 0,
        isWinner: false,
        position: null,
        paymentStatus: null,
      });
    }
  }
}
