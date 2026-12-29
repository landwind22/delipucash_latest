/**
 * UI-consistency + a11y regression tests for app/survey/[id].tsx
 * (SurveyAttemptScreen — the respondent survey-taking flow).
 *
 * This is the most complex survey screen: 5 states (success / loading / already-attempted /
 * unavailable / main flow), step navigation, required-field gating, conditional-logic question
 * hiding, and a review→submit→success path. The data-hook surface is mocked; the real
 * SurveyAttemptStore and real conditionalLogic engine drive behaviour. The heavy success overlay
 * and the file-upload question (expo-document-picker) are stubbed so the screen renders in jsdom.
 */
import React from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text as MockText,
  TouchableOpacity as MockTouchableOpacity,
} from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { renderWithProviders, screen, fireEvent, act } from '@/test-utils';
import { surveyApi } from '@/services/surveyApi';
import { DARK_COLORS } from '@/utils/theme';
import { useSurvey, useCheckSurveyAttempt, useSubmitSurvey } from '@/services/hooks';
import { useSurveyAttemptStore } from '@/store/SurveyAttemptStore';
import {
  makeSurveyDetailQuery,
  makeSurveyWithQuestions,
  makeUploadSurvey,
  makeAttemptStatus,
} from '@/__tests__/fixtures/survey.factory';
import SurveyAttemptScreen from '@/app/survey/[id]';

let mockSurveyId = 's-1';

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({ id: mockSurveyId }),
}));
jest.mock('@/services/hooks', () => ({
  ...jest.requireActual('@/services/hooks'),
  useSurvey: jest.fn(),
  useCheckSurveyAttempt: jest.fn(),
  useSubmitSurvey: jest.fn(),
}));
jest.mock('@/utils/auth', () => ({
  ...jest.requireActual('@/utils/auth'),
  useAuth: () => ({ auth: { user: { id: 'u-1' } }, isReady: true }),
}));
// Reward honesty: the hero promises the config-driven completion points (what
// submission actually credits), never survey.rewardAmount. Pin the config:
// 10 pts → UGX 400.
jest.mock('@/services/configHooks', () => ({
  ...jest.requireActual('@/services/configHooks'),
  useRewardConfig: () => ({
    data: {
      surveyCompletionPoints: 10,
      pointsToCashNumerator: 2000,
      pointsToCashDenominator: 50,
      minWithdrawalPoints: 50,
      defaultRegularRewardAmount: 200,
      defaultInstantRewardAmount: 500,
      referralBonusPoints: 60,
    },
  }),
}));
// expo-document-picker lives behind this — stub so the top-level import doesn't pull native bindings.
jest.mock('@/components/survey/FileUploadQuestion', () => ({
  __esModule: true,
  FileUploadQuestion: () => null,
}));
// The success overlay is confetti/reanimated-heavy and non-deterministic. Stub it to a props
// renderer so the success branch (and the awarded points it receives) can be asserted.
jest.mock('@/components/survey/SurveyCompletionOverlay', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    SurveyCompletionOverlay: ({
      pointsEarned,
      onBackToSurveys,
    }: {
      pointsEarned: number;
      onBackToSurveys: () => void;
    }) =>
      React.createElement(
        MockTouchableOpacity,
        { accessibilityRole: 'button', accessibilityLabel: 'Back to surveys', onPress: onBackToSurveys },
        React.createElement(MockText, null, `Completed: ${pointsEarned} pts`)
      ),
  };
});

const mockUseSurvey = useSurvey as jest.Mock;
const mockUseCheckAttempt = useCheckSurveyAttempt as jest.Mock;
const mockUseSubmit = useSubmitSurvey as jest.Mock;

// A submit mutation whose .mutate immediately drives onSuccess with an awarded reward.
const submitMutate = jest.fn((_args: unknown, opts?: { onSuccess?: (d: unknown) => void }) => {
  opts?.onSuccess?.({ pointsAwarded: 500 });
});

// The builder serializes choice options as plain text strings (not {id,text}); the
// respondent submits the option TEXT as the answer, so fixtures use the real shape.
const RADIO_OPTS = JSON.stringify(['Yes', 'No']);

const radio = (overrides = {}) => makeUploadSurvey({ type: 'radio', options: RADIO_OPTS, ...overrides });

/**
 * Set the hook returns, render, and flush the post-mount async effects (the screen reads
 * AccessibilityInfo.isReduceMotionEnabled() and subscribes to Keyboard) inside act().
 */
async function render(detailQuery: ReturnType<typeof makeSurveyDetailQuery>, attempt = makeAttemptStatus()) {
  mockUseSurvey.mockReturnValue(detailQuery);
  mockUseCheckAttempt.mockReturnValue(attempt);
  const utils = renderWithProviders(<SurveyAttemptScreen />);
  await act(async () => {});
  return utils;
}

let alertSpy: jest.SpyInstance;

beforeEach(() => {
  mockSurveyId = 's-1';
  useSurveyAttemptStore.getState().reset();
  submitMutate.mockClear();
  mockUseSubmit.mockReturnValue({ mutate: submitMutate, isPending: false });
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

describe('SurveyAttemptScreen — states', () => {
  it('shows the loading state while the survey query is pending', async () => {
    await render(makeSurveyDetailQuery(null, { isLoading: true }));
    expect(screen.getByText('Loading survey...')).toBeOnTheScreen();
  });

  it('enforces single-attempt: shows "Already Completed" when the user has attempted', async () => {
    await render(
      makeSurveyDetailQuery(makeSurveyWithQuestions([radio()])),
      makeAttemptStatus({ data: { hasAttempted: true, attemptedAt: '2026-05-20T00:00:00.000Z' } })
    );
    expect(screen.getByText('Already Completed')).toBeOnTheScreen();
    expect(screen.getByText('Browse Other Surveys')).toBeOnTheScreen();
  });

  it('shows the unavailable state on error', async () => {
    await render(makeSurveyDetailQuery(null, { error: new Error('boom') }));
    expect(screen.getByText('Survey unavailable')).toBeOnTheScreen();
    expect(screen.getByText('Go back')).toBeOnTheScreen();
  });

  it('renders the hero, progress, and first question when loaded', async () => {
    await render(makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })])));
    expect(screen.getByText('Customer satisfaction survey')).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: 'Question 1 of 1' })).toBeOnTheScreen();
    expect(screen.getByText('Q one')).toBeOnTheScreen();
    expect(screen.getByText('Required')).toBeOnTheScreen();
  });

  it('promises the config-driven points in the hero, never survey.rewardAmount', async () => {
    await render(makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })])));
    expect(screen.getByText(/Earn 10 pts/)).toBeOnTheScreen();
    // The factory's rewardAmount (500) must NOT be promised to the respondent.
    expect(screen.queryByText(/Reward:.*500/)).toBeNull();
  });
});

describe('SurveyAttemptScreen — navigation & required gating', () => {
  it('keeps "Next" disabled until a required question is answered, then advances', async () => {
    await render(
      makeSurveyDetailQuery(
        makeSurveyWithQuestions([
          radio({ id: 'q1', text: 'Q one' }),
          radio({ id: 'q2', text: 'Q two' }),
        ])
      )
    );

    expect(screen.getByText('Question 1 of 2')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
    const next = screen.getByRole('button', { name: 'Next' });
    expect(next).toBeEnabled();

    fireEvent.press(next);
    expect(screen.getByText('Question 2 of 2')).toBeOnTheScreen();
    // Last question → the affordance becomes Review & Submit.
    expect(screen.getByRole('button', { name: 'Review & Submit' })).toBeOnTheScreen();
    expect(useSurveyAttemptStore.getState().currentQuestionIndex).toBe(1);
  });

  it('treats an optional question as immediately satisfiable', async () => {
    await render(
      makeSurveyDetailQuery(
        makeSurveyWithQuestions([makeUploadSurvey({ id: 'q1', text: 'Anything?', type: 'text', required: false })])
      )
    );
    expect(screen.getByText('(Optional)')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Review & Submit' })).toBeEnabled();
  });
});

describe('SurveyAttemptScreen — conditional logic (question hiding)', () => {
  it('hides a gated question until its source answer satisfies the rule', async () => {
    await render(
      makeSurveyDetailQuery(
        makeSurveyWithQuestions([
          radio({ id: 'q1', text: 'Do you want to add detail?' }),
          makeUploadSurvey({
            id: 'q2',
            text: 'Tell us more',
            type: 'text',
            conditionalLogic: {
              logicType: 'all',
              rules: [{ sourceQuestionId: 'q1', operator: 'equals', value: 'Yes', action: 'show' }],
            },
          }),
        ])
      )
    );

    // q2 is hidden initially — only one visible question.
    expect(screen.getByText('Questions: 1')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Go to question 2')).toBeNull();

    // Answering q1 with "Yes" satisfies the rule and reveals q2.
    fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
    expect(screen.getByText('Questions: 2')).toBeOnTheScreen();
    expect(screen.getByLabelText('Go to question 2')).toBeOnTheScreen();
  });

  it('keeps the store question count in sync with the visible set (navigation bound)', async () => {
    await render(
      makeSurveyDetailQuery(
        makeSurveyWithQuestions([
          radio({ id: 'q1', text: 'Add detail?' }),
          makeUploadSurvey({
            id: 'q2',
            text: 'Tell us more',
            type: 'text',
            conditionalLogic: {
              logicType: 'all',
              rules: [{ sourceQuestionId: 'q1', operator: 'equals', value: 'Yes', action: 'show' }],
            },
          }),
        ])
      )
    );

    // q2 hidden → store tracks the visible count (1), not the full upload count (2),
    // so goNext/setCurrentIndex cannot overshoot into the hidden question.
    expect(useSurveyAttemptStore.getState().totalQuestions).toBe(1);

    fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
    expect(useSurveyAttemptStore.getState().totalQuestions).toBe(2);
  });
});

describe('SurveyAttemptScreen — review & submit', () => {
  it('opens the review modal, submits the collected answers, and shows the success overlay', async () => {
    await render(makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })])));

    fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));
    expect(screen.getByText('Review your responses')).toBeOnTheScreen();

    // Submit drives onSuccess synchronously, then a modal-close animation flips state async —
    // wrap in act so that trailing update is flushed inside the test.
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
    });

    expect(submitMutate).toHaveBeenCalledTimes(1);
    // The answer is the option TEXT ("Yes") — not a synthetic "opt_0" id — so it
    // matches conditional-logic rule values and analytics buckets server-side.
    expect(submitMutate.mock.calls[0][0]).toEqual({
      surveyId: 's-1',
      responses: { q1: 'Yes' },
      startedAt: expect.any(String),
    });
    // onSuccess → success overlay (stubbed) receives the awarded points.
    expect(screen.getByText('Completed: 500 pts')).toBeOnTheScreen();
  });
});

describe('SurveyAttemptScreen — answer encoding', () => {
  it('submits checkbox answers as an array of option TEXT (not opt_N ids)', async () => {
    await render(
      makeSurveyDetailQuery(
        makeSurveyWithQuestions([
          makeUploadSurvey({
            id: 'q1',
            text: 'Pick colors',
            type: 'checkbox',
            options: JSON.stringify(['Red', 'Green', 'Blue']),
          }),
        ])
      )
    );

    fireEvent.press(screen.getByRole('checkbox', { name: 'Red' }));
    fireEvent.press(screen.getByRole('checkbox', { name: 'Blue' }));
    fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
    });

    expect(submitMutate.mock.calls[0][0]).toEqual({
      surveyId: 's-1',
      responses: { q1: ['Red', 'Blue'] },
      startedAt: expect.any(String),
    });
  });

  it('enforces number min/max, accepts 0, converts to number, and strips hidden conditional answers', async () => {
    await render(
      makeSurveyDetailQuery(
        makeSurveyWithQuestions([
          radio({ id: 'q1', text: 'Want detail?' }),
          makeUploadSurvey({
            id: 'q2',
            text: 'Hidden detail',
            type: 'text',
            required: false,
            conditionalLogic: {
              logicType: 'all',
              rules: [{ sourceQuestionId: 'q1', operator: 'equals', value: 'Yes', action: 'show' }],
            },
          }),
          makeUploadSurvey({
            id: 'q3',
            text: 'Weekly spend',
            type: 'number',
            minValue: 0,
            maxValue: 100,
          }),
        ])
      )
    );

    fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    fireEvent.changeText(screen.getByLabelText('Answer for: Hidden detail'), 'Secret');
    fireEvent.press(screen.getByRole('button', { name: 'Previous' }));
    fireEvent.press(screen.getByRole('radio', { name: 'No' }));
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));

    const numInput = screen.getByLabelText('Number input for: Weekly spend');
    fireEvent.changeText(numInput, '150');
    expect(screen.getByText('Value must be at most 100.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Review & Submit' })).toBeDisabled();

    fireEvent.changeText(numInput, '0');
    expect(screen.queryByText('Value must be at most 100.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Review & Submit' })).toBeEnabled();

    fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
    });

    expect(submitMutate.mock.calls[0][0]).toEqual({
      surveyId: 's-1',
      responses: { q1: 'No', q3: 0 },
      startedAt: expect.any(String),
    });
  });

  it('renders numbered radio buttons for 10-point rating scales', async () => {
    await render(
      makeSurveyDetailQuery(
        makeSurveyWithQuestions([
          makeUploadSurvey({ id: 'q1', text: 'NPS', type: 'rating', minValue: 1, maxValue: 10 }),
        ])
      )
    );
    expect(screen.getByRole('radio', { name: 'Rate 1 of 10' })).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'Rate 10 of 10' })).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('radio', { name: 'Rate 8 of 10' }));
    expect(screen.getByRole('button', { name: 'Review & Submit' })).toBeEnabled();
  });
});

describe('SurveyAttemptScreen — Android keyboard, offline guard & post-submit regressions', () => {
  it('preserves awarded points on SurveyCompletionOverlay when surveyData refetches post-submit', async () => {
    const initialSurvey = makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })]);
    const utils = await render(
      makeSurveyDetailQuery(initialSurvey),
      makeAttemptStatus({ data: { hasAttempted: false, attemptedAt: null } })
    );

    fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
    });
    expect(screen.getByText('Completed: 500 pts')).toBeOnTheScreen();

    mockUseSurvey.mockReturnValue(
      makeSurveyDetailQuery({ ...initialSurvey, responsesSubmitted: 1 })
    );
    mockUseCheckAttempt.mockReturnValue(
      makeAttemptStatus({ data: { hasAttempted: false, attemptedAt: null } })
    );
    await act(async () => {
      utils.rerender(<SurveyAttemptScreen />);
    });

    expect(screen.getByText('Completed: 500 pts')).toBeOnTheScreen();
    expect(useSurveyAttemptStore.getState().submissionStatus).toBe('submitted');
    expect(useSurveyAttemptStore.getState().submittedReward).toBe(500);
  });

  it('blocks submission while offline without flipping submissionStatus to submitting', async () => {
    onlineManager.setOnline(false);
    try {
      await render(makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })])));

      fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
      fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
      });

      expect(alertSpy).toHaveBeenCalledWith('Offline', expect.stringMatching(/offline/i));
      expect(submitMutate).not.toHaveBeenCalled();
      expect(useSurveyAttemptStore.getState().submissionStatus).toBe('idle');
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('disables KeyboardAvoidingView on Android when the keyboard is hidden and uses padding offset 0', async () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    try {
      const utils = await render(
        makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })]))
      );
      const kav = utils.UNSAFE_getByType(KeyboardAvoidingView);
      expect(kav.props.behavior).toBe('padding');
      expect(kav.props.keyboardVerticalOffset).toBe(0);
      expect(kav.props.enabled).toBe(false);
    } finally {
      Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    }
  });

  it('uses DARK_COLORS.primaryAccent for active step numeral and question badge in dark mode', async () => {
    await render(makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })])));

    const stepNum = screen.getByText('1');
    const questionBadge = screen.getByText('Question 1');
    expect(StyleSheet.flatten(stepNum.props.style).color).toBe(DARK_COLORS.primaryAccent);
    expect(StyleSheet.flatten(questionBadge.props.style).color).toBe(DARK_COLORS.primaryAccent);
  });

  it('clears active submitted session on unmount without re-creating a draft', async () => {
    const utils = await render(makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })])));

    fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
    });
    expect(useSurveyAttemptStore.getState().submissionStatus).toBe('submitted');

    utils.unmount();

    expect(useSurveyAttemptStore.getState().activeSurveyId).toBeNull();
    expect(useSurveyAttemptStore.getState().submissionStatus).toBe('idle');
    expect(useSurveyAttemptStore.getState().drafts['s-1']).toBeUndefined();
  });

  it('does not flash the previous survey completion overlay when switching id without unmounting', async () => {
    const s1 = makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })], { id: 's-1' });
    const s2 = makeSurveyWithQuestions([radio({ id: 'q2', text: 'Q two' })], { id: 's-2' });
    const utils = await render(makeSurveyDetailQuery(s1));

    fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
    });
    expect(screen.getByText('Completed: 500 pts')).toBeOnTheScreen();

    mockSurveyId = 's-2';
    mockUseSurvey.mockReturnValue(makeSurveyDetailQuery(s2));
    mockUseCheckAttempt.mockReturnValue(makeAttemptStatus());
    await act(async () => {
      utils.rerender(<SurveyAttemptScreen />);
    });

    expect(screen.queryByText('Completed: 500 pts')).toBeNull();
    expect(screen.getByText('Q two')).toBeOnTheScreen();
  });

  it('reconciles a timed-out submission via checkAttempt without claiming cached reward points', async () => {
    const timeoutMutate = jest.fn((_args: unknown, opts?: { onError?: (err: Error) => Promise<void> | void }) => {
      return opts?.onError?.(new Error('Request timed out. Please check your connection and try again.'));
    });
    mockUseSubmit.mockReturnValue({ mutate: timeoutMutate, isPending: false });
    const checkAttemptSpy = jest.spyOn(surveyApi, 'checkAttempt').mockResolvedValueOnce({
      success: true,
      data: { hasAttempted: true, attemptedAt: '2026-12-29T12:00:00.000Z', message: 'already completed' },
    });

    try {
      await render(makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })])));

      fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
      fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
      });

      expect(checkAttemptSpy).toHaveBeenCalledWith('s-1', 'u-1');
      expect(alertSpy).not.toHaveBeenCalledWith('Submission Failed', expect.anything(), expect.anything());
      expect(screen.getByText('Completed: 0 pts')).toBeOnTheScreen();
    } finally {
      checkAttemptSpy.mockRestore();
    }
  });

  it('ignores stale timeout reconciliation after leaving survey A and starting survey B', async () => {
    let resolveCheck!: (val: { success: true; data: { hasAttempted: true; attemptedAt: string; message: string } }) => void;
    const timeoutMutate = jest.fn((_args: unknown, opts?: { onError?: (err: Error) => Promise<void> | void }) => {
      return opts?.onError?.(new Error('Request timed out. Please check your connection and try again.'));
    });
    mockUseSubmit.mockReturnValue({ mutate: timeoutMutate, isPending: false });
    const checkAttemptSpy = jest.spyOn(surveyApi, 'checkAttempt').mockImplementationOnce(
      () => new Promise((resolve) => { resolveCheck = resolve; })
    );

    try {
      const utils = await render(makeSurveyDetailQuery(makeSurveyWithQuestions([radio({ id: 'q1', text: 'Q one' })])));
      fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
      fireEvent.press(screen.getByRole('button', { name: 'Review & Submit' }));
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: 'Submit survey responses' }));
      });

      utils.unmount();
      useSurveyAttemptStore.getState().startAttempt('s-b', 1);
      useSurveyAttemptStore.getState().setAnswer('qb-1', 'draft B');

      await act(async () => {
        resolveCheck({
          success: true,
          data: { hasAttempted: true, attemptedAt: '2026-12-29T12:00:00.000Z', message: 'already completed' },
        });
      });

      expect(useSurveyAttemptStore.getState().activeSurveyId).toBe('s-b');
      expect(useSurveyAttemptStore.getState().submissionStatus).toBe('idle');
      expect(useSurveyAttemptStore.getState().answers).toEqual({ 'qb-1': 'draft B' });
    } finally {
      checkAttemptSpy.mockRestore();
    }
  });
});
