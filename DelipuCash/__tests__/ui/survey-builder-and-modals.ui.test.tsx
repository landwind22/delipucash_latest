import React from 'react';
import { Modal } from 'react-native';
import { renderWithProviders, screen, fireEvent } from '@/test-utils';
import { ConditionalLogicEditor } from '@/components/survey/ConditionalLogicEditor';
import SurveyForm from '@/components/SurveyForm';
import { AnalyticsDashboard } from '@/components/survey/AnalyticsDashboard';
import { SurveyTemplatesGallery } from '@/components/survey/SurveyTemplatesGallery';
import { ImportWizard } from '@/components/survey/ImportWizard';
import { useSurveyBuilderStore, type BuilderQuestionData } from '@/store/SurveyBuilderStore';
import { TEMPLATE_CATEGORIES, FEATURED_TEMPLATES } from '@/store/SurveyUIStore';
import { DARK_COLORS } from '@/utils/theme';

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
}));

jest.mock('@/services/hooks', () => ({
  ...jest.requireActual('@/services/hooks'),
  useCreateSurvey: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

jest.mock('@/utils/useUser', () => ({
  __esModule: true,
  default: () => ({ data: { id: 'u-1' } }),
}));

beforeEach(() => {
  useSurveyBuilderStore.getState().resetBuilder();
});

describe('ConditionalLogicEditor', () => {
  const q1Bool: BuilderQuestionData = {
    id: 'q1',
    text: 'Do you own a phone?',
    type: 'boolean',
    options: ['Yup', 'Nope'],
    required: true,
  };
  const q2Target: BuilderQuestionData = {
    id: 'q2',
    text: 'Which brand?',
    type: 'text',
    options: [],
    required: false,
  };

  it('enables Save Logic for valid backward rules and stores boolean values as "true"/"false"', () => {
    const onSave = jest.fn();
    const onClose = jest.fn();
    renderWithProviders(
      <ConditionalLogicEditor
        question={q2Target}
        allQuestions={[q1Bool, q2Target]}
        config={null}
        onSave={onSave}
        onClose={onClose}
        visible
      />,
    );

    fireEvent.press(screen.getByRole('button', { name: 'Add condition rule' }));
    const saveBtn = screen.getByRole('button', { name: 'Save conditional logic' });
    expect(saveBtn.props.accessibilityState?.disabled).toBe(false);

    fireEvent.press(screen.getByRole('button', { name: 'Nope' }));
    fireEvent.press(saveBtn);

    expect(onSave).toHaveBeenCalledWith({
      logicType: 'all',
      rules: [
        {
          sourceQuestionId: 'q1',
          operator: 'equals',
          value: 'false',
          action: 'show',
        },
      ],
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('resyncs local rules when config prop changes for a reopened question', () => {
    const { rerender } = renderWithProviders(
      <ConditionalLogicEditor
        question={q2Target}
        allQuestions={[q1Bool, q2Target]}
        config={null}
        onSave={jest.fn()}
        onClose={jest.fn()}
        visible
      />,
    );
    expect(screen.queryByRole('button', { name: 'Remove all conditions' })).toBeNull();

    rerender(
      <ConditionalLogicEditor
        question={q2Target}
        allQuestions={[q1Bool, q2Target]}
        config={{
          logicType: 'any',
          rules: [{ sourceQuestionId: 'q1', operator: 'equals', value: 'true', action: 'show' }],
        }}
        onSave={jest.fn()}
        onClose={jest.fn()}
        visible
      />,
    );
    expect(screen.getByRole('button', { name: 'Remove all conditions' })).toBeOnTheScreen();
  });

  it('resets rule value to "true" when switching boolean operator from is_empty back to equals', () => {
    const onSave = jest.fn();
    renderWithProviders(
      <ConditionalLogicEditor
        question={q2Target}
        allQuestions={[q1Bool, q2Target]}
        config={{
          logicType: 'all',
          rules: [{ sourceQuestionId: 'q1', operator: 'is_empty', value: '', action: 'show' }],
        }}
        onSave={onSave}
        onClose={jest.fn()}
        visible
      />,
    );

    fireEvent.press(screen.getByRole('button', { name: 'Select comparison operator' }));
    fireEvent.press(screen.getByText('is equal to'));
    fireEvent.press(screen.getByRole('button', { name: 'Save conditional logic' }));

    expect(onSave).toHaveBeenCalledWith({
      logicType: 'all',
      rules: [{ sourceQuestionId: 'q1', operator: 'equals', value: 'true', action: 'show' }],
    });
  });
});

describe('SurveyForm builder defaults & icon contrast', () => {
  it('seeds two options when switching a question to Multiple Choice', () => {
    renderWithProviders(<SurveyForm />);
    fireEvent.press(screen.getByRole('button', { name: 'Multiple Choice' }));
    const q = useSurveyBuilderStore.getState().questions[0];
    expect(q.type).toBe('radio');
    expect(q.options).toEqual(['Option 1', 'Option 2']);
    expect(screen.getByPlaceholderText('Option 1')).toBeOnTheScreen();
    expect(screen.getByPlaceholderText('Option 2')).toBeOnTheScreen();
  });
});

describe('AnalyticsDashboard', () => {
  it('omits fake +12% trend and displays highest rating count at 5★ first', () => {
    renderWithProviders(
      <AnalyticsDashboard
        surveyTitle="Pulse"
        analytics={{
          surveyId: 's-1',
          totalResponses: 25,
          completionRate: 80,
          averageCompletionTime: 0,
          responsesByDay: [],
          lastResponseAt: null,
          questionAggregates: [
            {
              questionId: 'q-r',
              questionText: 'Rate us',
              questionType: 'rating',
              totalResponses: 3,
              answerDistribution: { '5': 3 },
              averageRating: 5,
              ratingDistribution: [0, 0, 0, 0, 3],
            },
          ],
        }}
        onExport={jest.fn()}
        onShare={jest.fn()}
        onRefresh={jest.fn()}
      />,
    );

    expect(screen.queryByText('+12%')).toBeNull();
    expect(screen.getByText('—')).toBeOnTheScreen();

    fireEvent.press(screen.getByRole('button', { name: 'Question 1: Rate us' }));
    const starTexts = screen
      .getAllByText(/★$/)
      .map((node) =>
        Array.isArray(node.props.children) ? node.props.children.join('') : String(node.props.children),
      );
    expect(starTexts).toEqual(['5★', '4★', '3★', '2★', '1★']);
    expect(screen.getByText('/5')).toBeOnTheScreen();
  });
});

describe('SurveyTemplatesGallery & SurveyUIStore counts', () => {
  it('computes category counts dynamically from FEATURED_TEMPLATES', () => {
    for (const cat of TEMPLATE_CATEGORIES) {
      const expected = FEATURED_TEMPLATES.filter((t) => t.categoryId === cat.id).length;
      expect(cat.count).toBe(expected);
    }
  });

  it('uses a single Modal, hides zero-count categories, uses onWarning contrast, and calls onUpgrade', () => {
    const onUpgrade = jest.fn();
    const utils = renderWithProviders(
      <SurveyTemplatesGallery
        visible
        onClose={jest.fn()}
        onSelectTemplate={jest.fn()}
        hasSubscription={false}
        onUpgrade={onUpgrade}
      />,
    );

    expect(utils.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    expect(screen.queryByText('Education')).toBeNull();
    expect(screen.queryByText('Healthcare')).toBeNull();

    const proLabel = screen.getAllByText('PRO')[0];
    const proStyles = Array.isArray(proLabel.props.style) ? Object.assign({}, ...proLabel.props.style) : proLabel.props.style;
    expect(proStyles.color).toBe(DARK_COLORS.onWarning);

    fireEvent.press(screen.getByText('Product Discovery Interview'));
    expect(utils.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    fireEvent.press(screen.getByRole('button', { name: 'Upgrade to use this premium template' }));
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });
});

describe('ImportWizard', () => {
  it('mounts cleanly in select step with JSON and CSV/TSV only', () => {
    renderWithProviders(<ImportWizard visible onClose={jest.fn()} onImport={jest.fn()} />);
    expect(screen.getAllByText('JSON').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('CSV / TSV')).toBeOnTheScreen();
    expect(screen.queryByText(/Excel/i)).toBeNull();
  });
});
