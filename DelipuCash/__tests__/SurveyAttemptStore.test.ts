/**
 * Unit regression tests for SurveyAttemptStore navigation bounds.
 *
 * The take screen renders the *visible* question set (conditional logic hides/shows
 * questions), while the store owns `currentQuestionIndex` and the navigation guards.
 * Before the fix, `totalQuestions` was frozen at the full upload count, so `goNext`
 * and `setCurrentIndex` could advance past the last *reachable* question into an
 * `undefined` slot. `setTotalQuestions` keeps the store's count in sync with the
 * visible set, so navigation can never overshoot. These tests lock that in.
 */
import { useSurveyAttemptStore } from '@/store/SurveyAttemptStore';

const store = () => useSurveyAttemptStore.getState();

beforeEach(() => {
  store().reset();
});

describe('SurveyAttemptStore — setTotalQuestions', () => {
  it('updates the active question count', () => {
    store().startAttempt('s-1', 5);
    expect(store().totalQuestions).toBe(5);

    store().setTotalQuestions(3);
    expect(store().totalQuestions).toBe(3);
  });

  it('clamps currentQuestionIndex down when the visible set shrinks', () => {
    store().startAttempt('s-1', 5);
    store().setCurrentIndex(4); // on the last of 5
    expect(store().currentQuestionIndex).toBe(4);

    // Conditional logic hides two questions → only 3 remain visible.
    store().setTotalQuestions(3);
    expect(store().totalQuestions).toBe(3);
    expect(store().currentQuestionIndex).toBe(2); // clamped to last visible
  });

  it('leaves a still-valid currentQuestionIndex untouched', () => {
    store().startAttempt('s-1', 5);
    store().setCurrentIndex(1);

    store().setTotalQuestions(3);
    expect(store().currentQuestionIndex).toBe(1);
  });

  it('does not clamp to -1 when the visible set is momentarily empty', () => {
    store().startAttempt('s-1', 5);
    store().setCurrentIndex(2);

    store().setTotalQuestions(0); // transient (e.g. survey still loading)
    expect(store().currentQuestionIndex).toBe(2); // unchanged, never negative
  });
});

describe('SurveyAttemptStore — navigation respects the visible count', () => {
  it('goNext cannot advance past the last visible question', () => {
    store().startAttempt('s-1', 5);
    // Visible set is only 2 questions (conditional logic hid 3).
    store().setTotalQuestions(2);
    store().setCurrentIndex(1); // last visible

    store().goNext();
    expect(store().currentQuestionIndex).toBe(1); // stayed — did NOT overshoot to 2

    // Reveal the hidden questions again; now goNext may advance.
    store().setTotalQuestions(5);
    store().goNext();
    expect(store().currentQuestionIndex).toBe(2);
  });

  it('setCurrentIndex ignores an index beyond the visible count', () => {
    store().startAttempt('s-1', 5);
    store().setTotalQuestions(2);

    store().setCurrentIndex(4);
    expect(store().currentQuestionIndex).toBe(0);
  });
});

describe('SurveyAttemptStore — reset clears pending draft timer', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('cancels debounced draft persistence when reset() runs', () => {
    jest.useFakeTimers();
    store().startAttempt('s-timer', 2);
    store().setAnswer('q-1', 'hello');
    store().reset();
    store().startAttempt('s-other', 2);
    store().setAnswer('q-other', 'world');

    jest.advanceTimersByTime(600);
    expect(store().drafts['s-timer']).toBeUndefined();
    expect(store().drafts['s-other']?.answers).toEqual({ 'q-other': 'world' });
  });

  it('cancels debounced draft persistence on setSubmitted and clearDraft', () => {
    jest.useFakeTimers();
    store().startAttempt('s-sub', 2);
    store().setAnswer('q-1', 'done');
    store().setSubmitted(10);
    jest.advanceTimersByTime(600);
    expect(store().drafts['s-sub']).toBeUndefined();

    store().startAttempt('s-clr', 2);
    store().setAnswer('q-1', 'draft');
    store().clearDraft('s-clr');
    jest.advanceTimersByTime(600);
    expect(store().drafts['s-clr']).toBeUndefined();
  });
});

describe('SurveyAttemptStore — numeric 0/negative answers and progress clamp', () => {
  it('treats 0 and negative finite numbers as answered and clamps progress to 0..100', () => {
    store().startAttempt('s-num', 2);
    store().setAnswer('q-zero', 0);
    store().setAnswer('q-neg', -5);
    store().setAnswer('q-extra', 'bonus');

    expect(store().isAnswered('q-zero')).toBe(true);
    expect(store().isAnswered('q-neg')).toBe(true);
    expect(store().getAnsweredCount()).toBe(3);
    expect(store().getProgress()).toBe(100);
  });

  it('clears active session on abandonAttempt after submit without re-saving submitted draft or losing other drafts', () => {
    jest.useFakeTimers();
    try {
      store().startAttempt('s-other', 1);
      store().setAnswer('q-o', 'keep me');
      jest.advanceTimersByTime(600);

      store().startAttempt('s-done', 1);
      store().setAnswer('q-d', 'submitted answer');
      store().setSubmitted(10);
      store().abandonAttempt();

      expect(store().activeSurveyId).toBeNull();
      expect(store().submissionStatus).toBe('idle');
      expect(store().drafts['s-done']).toBeUndefined();
      expect(store().drafts['s-other']?.answers).toEqual({ 'q-o': 'keep me' });
    } finally {
      jest.useRealTimers();
    }
  });
});
