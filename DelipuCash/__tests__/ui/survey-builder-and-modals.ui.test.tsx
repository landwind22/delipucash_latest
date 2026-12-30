import React from 'react';
import { KeyboardAvoidingView, Modal, ScrollView, StyleSheet } from 'react-native';
import { renderWithProviders, screen, fireEvent } from '@/test-utils';
import CreateSurveyScreen from '@/app/create-survey';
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
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

jest.mock('@/utils/auth', () => ({
  ...jest.requireActual('@/utils/auth'),
  useAuth: () => ({
    isAuthenticated: true,
    isReady: true,
    auth: { user: { id: 'u-1', role: 'ADMIN' } },
  }),
  useAuthModal: () => ({ open: jest.fn() }),
}));

jest.mock('@/services/purchasesHooks', () => ({
  useSurveyCreatorAccess: () => ({
    canCreateSurvey: true,
    isLoading: false,
    subscription: null,
  }),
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

  it('disables Save Logic when a text rule value is blank and wraps modal in KeyboardAvoidingView', () => {
    const q1Text: BuilderQuestionData = {
      id: 'q1',
      text: 'Tier',
      type: 'text',
      options: [],
      required: false,
    };
    const onSave = jest.fn();
    const utils = renderWithProviders(
      <ConditionalLogicEditor
        question={q2Target}
        allQuestions={[q1Text, q2Target]}
        config={null}
        onSave={onSave}
        onClose={jest.fn()}
        visible
      />,
    );

    const kav = utils.UNSAFE_getByType(KeyboardAvoidingView);
    expect(kav.props.behavior).toBe('padding');
    const scroll = utils.UNSAFE_getByType(ScrollView);
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');

    fireEvent.press(screen.getByRole('button', { name: 'Add condition rule' }));
    const saveBtn = screen.getByRole('button', { name: 'Save conditional logic' });
    expect(saveBtn.props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByText('Rule 1 requires a comparison value')).toBeOnTheScreen();

    fireEvent.changeText(screen.getByPlaceholderText('Enter value...'), 'VIP');
    expect(saveBtn.props.accessibilityState?.disabled).toBe(false);
    fireEvent.press(saveBtn);
    expect(onSave).toHaveBeenCalledWith({
      logicType: 'all',
      rules: [{ sourceQuestionId: 'q1', operator: 'equals', value: 'VIP', action: 'show' }],
    });
  });

  it('allows saving an empty value after switching a text rule operator to is empty', () => {
    const q1Text: BuilderQuestionData = {
      id: 'q1',
      text: 'Tier',
      type: 'text',
      options: [],
      required: false,
    };
    const onSave = jest.fn();
    renderWithProviders(
      <ConditionalLogicEditor
        question={q2Target}
        allQuestions={[q1Text, q2Target]}
        config={null}
        onSave={onSave}
        onClose={jest.fn()}
        visible
      />,
    );

    fireEvent.press(screen.getByRole('button', { name: 'Add condition rule' }));
    fireEvent.press(screen.getByRole('button', { name: 'Select comparison operator' }));
    fireEvent.press(screen.getByText('is empty'));

    const saveBtn = screen.getByRole('button', { name: 'Save conditional logic' });
    expect(saveBtn.props.accessibilityState?.disabled).toBe(false);
    fireEvent.press(saveBtn);
    expect(onSave).toHaveBeenCalledWith({
      logicType: 'all',
      rules: [{ sourceQuestionId: 'q1', operator: 'is_empty', value: '', action: 'show' }],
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

  it('separates Q2 logic and delete actions from the question header with 48dp targets and updated copy', () => {
    renderWithProviders(<SurveyForm />);
    const addBtn = screen.getByRole('button', { name: 'Add question' });
    expect(StyleSheet.flatten(addBtn.props.style).minHeight).toBeGreaterThanOrEqual(48);
    expect(
      screen.getByText('Budgeted reward per response in UGX (respondents earn platform reward points)'),
    ).toBeOnTheScreen();

    fireEvent.press(addBtn);

    const q2Group = screen.getByLabelText('Question 2: Untitled');
    const q2Logic = screen.getByRole('button', { name: 'Configure conditional logic for question 2' });
    const q2Delete = screen.getByRole('button', { name: 'Delete question 2' });
    expect(StyleSheet.flatten(q2Logic.props.style).minHeight).toBeGreaterThanOrEqual(48);
    expect(StyleSheet.flatten(q2Delete.props.style).minHeight).toBeGreaterThanOrEqual(48);

    const headerButton = q2Group.findAll(
      (node: { props?: { accessibilityRole?: string; accessibilityState?: { expanded?: boolean } } }) =>
        node.props?.accessibilityRole === 'button' && node.props?.accessibilityState?.expanded !== undefined,
    )[0];
    expect(headerButton).toBeTruthy();

    const headerChildrenLabels: string[] = [];
    const collect = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      const el = node as { props?: { accessibilityLabel?: string; children?: unknown } };
      if (el.props?.accessibilityLabel) headerChildrenLabels.push(el.props.accessibilityLabel);
      const kids = el.props?.children;
      if (Array.isArray(kids)) kids.forEach(collect);
      else collect(kids);
    };
    collect(headerButton);
    expect(headerChildrenLabels).not.toContain('Configure conditional logic for question 2');
    expect(headerChildrenLabels).not.toContain('Delete question 2');
  });
});

describe('CreateSurveyScreen tab switcher copy', () => {
  it('renders concise non-indented phone tab subtitles', () => {
    renderWithProviders(<CreateSurveyScreen />);
    for (const label of ['Manual', 'Describe it', 'From file']) {
      const node = screen.getByText(label);
      expect(node).toBeOnTheScreen();
      expect(StyleSheet.flatten(node.props.style).marginLeft).toBeUndefined();
    }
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
    expect(screen.getByLabelText('Customer Feedback category with 1 template')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/with 1 templates/)).toBeNull();

    const proLabel = screen.getAllByText('PRO')[0];
    const proStyles = Array.isArray(proLabel.props.style) ? Object.assign({}, ...proLabel.props.style) : proLabel.props.style;
    expect(proStyles.color).toBe(DARK_COLORS.onWarning);

    fireEvent.press(screen.getByText('Product Discovery Interview'));
    expect(utils.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    fireEvent.press(screen.getByRole('button', { name: 'Upgrade to use this premium template' }));
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });

  it('shows synced NPS preview question wording and singular remaining count', () => {
    renderWithProviders(
      <SurveyTemplatesGallery
        visible
        onClose={jest.fn()}
        onSelectTemplate={jest.fn()}
        hasSubscription
      />,
    );

    fireEvent.press(screen.getByText('Net Promoter Score (NPS)'));
    expect(screen.getByText('How likely are you to recommend us to a friend or colleague?')).toBeOnTheScreen();
    expect(screen.getByText('+ 1 more question')).toBeOnTheScreen();
    expect(screen.queryByText('+ 1 more questions')).toBeNull();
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
