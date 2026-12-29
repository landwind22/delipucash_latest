/**
 * ConditionalLogicEditor — Per-question condition configuration modal
 *
 * Allows survey creators to set display conditions on questions:
 * "Show this question if [Question X] [operator] [value]"
 *
 * Features:
 * - Source question picker (only preceding questions)
 * - Dynamic operator list based on source question type
 * - Value input (text, option picker, numeric depending on type)
 * - Multiple rules with AND/OR toggle
 * - Validation with error display
 * - Accessible: roles, labels, focus management
 */

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  StyleSheet,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from '@/utils/haptics';
import {
  Plus,
  Trash2,
  X,
  GitBranch,
  ChevronDown,
  Check,
} from 'lucide-react-native';
import { useTheme, SPACING, TYPOGRAPHY, RADIUS, SHADOWS, withAlpha } from '@/utils/theme';
import { useReducedMotion } from '@/utils/accessibility';
import type {
  ConditionalLogicConfig,
  ConditionalRule,
  BuilderQuestionData,
} from '@/store/SurveyBuilderStore';
import {
  getOperatorsForType,
  getOperatorLabel,
  operatorRequiresValue,
  validateConditionalLogic,
} from '@/utils/conditionalLogic';

// ============================================================================
// TYPES
// ============================================================================

interface ConditionalLogicEditorProps {
  /** The question being configured */
  question: BuilderQuestionData;
  /** All questions in the survey (needed to populate source pickers) */
  allQuestions: BuilderQuestionData[];
  /** Current config (or null) */
  config: ConditionalLogicConfig | null;
  /** Callback when config changes */
  onSave: (config: ConditionalLogicConfig | null) => void;
  /** Close the editor */
  onClose: () => void;
  /** Whether the modal is visible */
  visible: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export const ConditionalLogicEditor: React.FC<ConditionalLogicEditorProps> = ({
  question,
  allQuestions,
  config,
  onSave,
  onClose,
  visible,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const scrollViewRef = useRef<ScrollView>(null);
  const shouldScrollToEndRef = useRef(false);

  // Local editing state
  const [rules, setRules] = useState<ConditionalRule[]>(config?.rules || []);
  const [logicType, setLogicType] = useState<'all' | 'any'>(config?.logicType || 'all');
  const [showSourcePicker, setShowSourcePicker] = useState<number | null>(null);
  const [showOperatorPicker, setShowOperatorPicker] = useState<number | null>(null);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);

  useEffect(() => {
    if (!visible) {
      setIsKeyboardVisible(false);
      return;
    }
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setIsKeyboardVisible(true),
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setIsKeyboardVisible(false),
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      shouldScrollToEndRef.current = false;
      setShowSourcePicker(null);
      setShowOperatorPicker(null);
      return;
    }
    setRules(config?.rules ? config.rules.map((r) => ({ ...r })) : []);
    setLogicType(config?.logicType || 'all');
    setShowSourcePicker(null);
    setShowOperatorPicker(null);
  }, [visible, question.id, config]);

  const availableSources = useMemo(() => {
    const currentIdx = allQuestions.findIndex((q) => q.id === question.id);
    if (currentIdx <= 0) return [];
    return allQuestions.slice(0, currentIdx);
  }, [allQuestions, question.id]);

  const getQuestionDisplayText = useCallback(
    (q: BuilderQuestionData) => {
      const trimmed = q.text.trim();
      if (trimmed) return trimmed;
      const idx = allQuestions.findIndex((item) => item.id === q.id);
      return idx >= 0 ? `Question ${idx + 1} (Untitled)` : 'Untitled Question';
    },
    [allQuestions],
  );

  // Validation
  const validationErrors = useMemo(() => {
    if (rules.length === 0) return [];
    const candidateQuestions = allQuestions.map((q) =>
      q.id === question.id ? { ...q, conditionalLogic: { rules, logicType } } : q,
    );
    return validateConditionalLogic(candidateQuestions).filter(
      (err) => err.questionId === question.id,
    );
  }, [rules, logicType, question, allQuestions]);

  const getSourceQuestion = useCallback(
    (sourceId: string) => allQuestions.find((q) => q.id === sourceId),
    [allQuestions],
  );

  const getSourceOptions = useCallback(
    (sourceId: string): { label: string; value: string }[] => {
      const source = getSourceQuestion(sourceId);
      if (!source) return [];
      if (['radio', 'checkbox', 'dropdown'].includes(source.type)) {
        return source.options
          .map((o) => o.trim())
          .filter(Boolean)
          .map((o) => ({ label: o, value: o }));
      }
      if (source.type === 'boolean') {
        return [
          { label: source.options[0]?.trim() || 'Yes', value: 'true' },
          { label: source.options[1]?.trim() || 'No', value: 'false' },
        ];
      }
      return [];
    },
    [getSourceQuestion],
  );

  const addRule = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const firstSource = availableSources[0];
    if (!firstSource) return;
    const ops = getOperatorsForType(firstSource.type);
    const nextOp = ops[0] || 'equals';
    const opts = getSourceOptions(firstSource.id);
    const defaultValue = operatorRequiresValue(nextOp)
      ? firstSource.type === 'boolean'
        ? 'true'
        : opts[0]?.value ?? ''
      : '';
    setRules((prev) => [
      ...prev,
      {
        sourceQuestionId: firstSource.id,
        operator: nextOp,
        value: defaultValue,
        action: 'show',
      },
    ]);
    shouldScrollToEndRef.current = true;
  }, [availableSources, getSourceOptions]);

  const removeRule = useCallback((index: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setShowSourcePicker(null);
    setShowOperatorPicker(null);
    setRules((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const updateRule = useCallback((index: number, updates: Partial<ConditionalRule>) => {
    setRules((prev) =>
      prev.map((r, i) => (i === index ? { ...r, ...updates } : r))
    );
  }, []);

  const handleSave = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    if (rules.length === 0) {
      onSave(null);
    } else {
      onSave({ rules, logicType });
    }
    onClose();
  }, [rules, logicType, onSave, onClose]);

  const handleClear = useCallback(() => {
    setRules([]);
    onSave(null);
    onClose();
  }, [onSave, onClose]);

  const renderRuleEditor = (rule: ConditionalRule, index: number) => {
    const sourceQuestion = getSourceQuestion(rule.sourceQuestionId);
    const operators = sourceQuestion ? getOperatorsForType(sourceQuestion.type) : [];
    const sourceOptions = getSourceOptions(rule.sourceQuestionId);
    const needsValue = operatorRequiresValue(rule.operator);

    return (
      <View
        key={index}
        style={[styles.ruleCard, { backgroundColor: colors.background, borderColor: withAlpha(colors.border, 0.5) }]}
        accessibilityRole="none"
        accessibilityLabel={`Rule ${index + 1}`}
      >
        {/* Rule header with delete */}
        <View style={styles.ruleHeader}>
          <Text style={[styles.ruleLabel, { color: colors.textMuted }]}>
            {index > 0 ? (logicType === 'all' ? 'AND' : 'OR') : 'IF'}
          </Text>
          <TouchableOpacity
            onPress={() => removeRule(index)}
            style={styles.deleteRuleBtn}
            accessibilityRole="button"
            accessibilityLabel={`Remove rule ${index + 1}`}
          >
            <Trash2 size={14} color={colors.error} />
          </TouchableOpacity>
        </View>

        {/* Source question picker */}
        <TouchableOpacity
          style={[styles.pickerButton, { borderColor: colors.border, backgroundColor: colors.card }]}
          onPress={() => setShowSourcePicker(showSourcePicker === index ? null : index)}
          accessibilityRole="button"
          accessibilityLabel="Select source question"
        >
          <Text style={[styles.pickerText, { color: sourceQuestion ? colors.text : colors.textMuted }]} numberOfLines={1}>
            {sourceQuestion ? getQuestionDisplayText(sourceQuestion) : 'Select a question...'}
          </Text>
          <ChevronDown size={16} color={colors.textMuted} />
        </TouchableOpacity>

        {/* Source picker dropdown */}
        {showSourcePicker === index && (
          <View style={[styles.dropdown, { backgroundColor: colors.card, borderColor: colors.border }, SHADOWS.md]}>
            {availableSources.map((src) => (
              <TouchableOpacity
                key={src.id}
                style={[styles.dropdownItem, rule.sourceQuestionId === src.id && { backgroundColor: withAlpha(colors.primary, 0.08) }]}
                onPress={() => {
                  const ops = getOperatorsForType(src.type);
                  const nextOp = ops.includes(rule.operator) ? rule.operator : ops[0] || 'equals';
                  const opts = getSourceOptions(src.id);
                  const defaultValue = operatorRequiresValue(nextOp)
                    ? src.type === 'boolean'
                      ? 'true'
                      : opts[0]?.value ?? ''
                    : '';
                  updateRule(index, { sourceQuestionId: src.id, operator: nextOp, value: defaultValue });
                  setShowSourcePicker(null);
                }}
              >
                <Text style={[styles.dropdownText, { color: colors.text }]} numberOfLines={1}>
                  {getQuestionDisplayText(src)}
                </Text>
                {rule.sourceQuestionId === src.id && <Check size={14} color={colors.primary} />}
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Operator picker */}
        <TouchableOpacity
          style={[styles.pickerButton, { borderColor: colors.border, backgroundColor: colors.card, marginTop: SPACING.xs }]}
          onPress={() => setShowOperatorPicker(showOperatorPicker === index ? null : index)}
          accessibilityRole="button"
          accessibilityLabel="Select comparison operator"
        >
          <Text style={[styles.pickerText, { color: colors.text }]}>
            {getOperatorLabel(rule.operator)}
          </Text>
          <ChevronDown size={16} color={colors.textMuted} />
        </TouchableOpacity>

        {/* Operator dropdown */}
        {showOperatorPicker === index && (
          <View style={[styles.dropdown, { backgroundColor: colors.card, borderColor: colors.border }, SHADOWS.md]}>
            {operators.map((op) => (
              <TouchableOpacity
                key={op}
                style={[styles.dropdownItem, rule.operator === op && { backgroundColor: withAlpha(colors.primary, 0.08) }]}
                onPress={() => {
                  const needsVal = operatorRequiresValue(op);
                  const prevNeedsVal = operatorRequiresValue(rule.operator);
                  let nextValue = rule.value;
                  if (!needsVal) {
                    nextValue = '';
                  } else if (!prevNeedsVal || String(rule.value ?? '') === '') {
                    nextValue =
                      sourceQuestion?.type === 'boolean'
                        ? 'true'
                        : sourceOptions[0]?.value ?? '';
                  }
                  updateRule(index, { operator: op, value: nextValue });
                  setShowOperatorPicker(null);
                }}
              >
                <Text style={[styles.dropdownText, { color: colors.text }]}>
                  {getOperatorLabel(op)}
                </Text>
                {rule.operator === op && <Check size={14} color={colors.primary} />}
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Value input (if operator requires it) */}
        {needsValue && (
          <View style={{ marginTop: SPACING.xs }}>
            {sourceOptions.length > 0 ? (
              // Option-based value picker
              <View style={styles.optionChips}>
                {sourceOptions.map((opt, optIdx) => (
                  <TouchableOpacity
                    key={`${opt.value}-${optIdx}`}
                    style={[
                      styles.optionChip,
                      {
                        backgroundColor: String(rule.value) === opt.value ? colors.primary : colors.background,
                        borderColor: String(rule.value) === opt.value ? colors.primary : colors.border,
                      },
                    ]}
                    onPress={() => updateRule(index, { value: opt.value })}
                    accessibilityRole="button"
                    accessibilityState={{ selected: String(rule.value) === opt.value }}
                    accessibilityLabel={opt.label}
                  >
                    <Text style={[styles.optionChipText, { color: String(rule.value) === opt.value ? colors.primaryText : colors.text }]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : (
              // Free-text/numeric value input
              <TextInput
                value={String(rule.value ?? '')}
                onChangeText={(text) => updateRule(index, { value: text })}
                placeholder="Enter value..."
                placeholderTextColor={colors.textMuted}
                style={[styles.valueInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
                keyboardType={sourceQuestion?.type === 'number' || sourceQuestion?.type === 'rating' ? 'numeric' : 'default'}
              />
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <Modal
      visible={visible}
      animationType={reduceMotion ? 'none' : 'slide'}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      accessibilityViewIsModal
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.overlay, { paddingTop: insets.top + SPACING.md }]}
        behavior="padding"
        keyboardVerticalOffset={0}
        enabled={Platform.OS === 'ios' || isKeyboardVisible}
      >
        <View
          style={[
            styles.modal,
            {
              backgroundColor: colors.card,
              maxHeight: isKeyboardVisible ? '100%' : '85%',
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: withAlpha(colors.border, 0.3) }]}>
            <View style={styles.headerLeft}>
              <GitBranch size={20} color={colors.primary} />
              <Text style={[styles.headerTitle, { color: colors.text }]}>Conditional Logic</Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <X size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          {/* Target question */}
          <View style={[styles.targetBanner, { backgroundColor: withAlpha(colors.primary, 0.06) }]}>
            <Text style={[styles.targetLabel, { color: colors.textMuted }]}>Show this question:</Text>
            <Text style={[styles.targetText, { color: colors.text }]} numberOfLines={2}>
              {question.text || 'Untitled Question'}
            </Text>
          </View>

          <ScrollView
            ref={scrollViewRef}
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => {
              if (shouldScrollToEndRef.current) {
                shouldScrollToEndRef.current = false;
                scrollViewRef.current?.scrollToEnd({ animated: !reduceMotion });
              }
            }}
          >
            {/* Logic type toggle (AND/OR) */}
            {rules.length > 1 && (
              <View style={styles.logicToggle}>
                <Text style={[styles.logicLabel, { color: colors.textMuted }]}>Match:</Text>
                {(['all', 'any'] as const).map((type) => (
                  <TouchableOpacity
                    key={type}
                    style={[
                      styles.logicButton,
                      {
                        backgroundColor: logicType === type ? colors.primary : colors.background,
                        borderColor: logicType === type ? colors.primary : colors.border,
                      },
                    ]}
                    onPress={() => setLogicType(type)}
                  >
                    <Text style={[styles.logicButtonText, { color: logicType === type ? colors.primaryText : colors.text }]}>
                      {type === 'all' ? 'All rules (AND)' : 'Any rule (OR)'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Rules */}
            {rules.map((rule, idx) => renderRuleEditor(rule, idx))}

            {/* Validation errors */}
            {validationErrors.length > 0 && (
              <View style={[styles.errorBanner, { backgroundColor: withAlpha(colors.error, 0.08) }]}>
                {validationErrors.map((err, i) => (
                  <Text key={i} style={[styles.errorText, { color: colors.error }]}>
                    {err.message}
                  </Text>
                ))}
              </View>
            )}

            {/* No sources available warning */}
            {availableSources.length === 0 && (
              <View style={[styles.emptyState, { backgroundColor: withAlpha(colors.warning, 0.08) }]}>
                <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                  Add questions before this one to use conditional logic.
                  Conditions can only reference preceding questions.
                </Text>
              </View>
            )}

            {/* Add rule button */}
            {availableSources.length > 0 && (
              <TouchableOpacity
                style={[styles.addRuleBtn, { borderColor: withAlpha(colors.primary, 0.3) }]}
                onPress={addRule}
                accessibilityRole="button"
                accessibilityLabel="Add condition rule"
              >
                <Plus size={16} color={colors.primary} />
                <Text style={[styles.addRuleText, { color: colors.primary }]}>Add Condition</Text>
              </TouchableOpacity>
            )}
          </ScrollView>

          {/* Footer actions */}
          <View
            style={[
              styles.footer,
              {
                borderTopColor: withAlpha(colors.border, 0.3),
                paddingBottom: isKeyboardVisible
                  ? SPACING.sm
                  : Math.max(SPACING.base, insets.bottom + SPACING.sm),
              },
            ]}
          >
            {rules.length > 0 && (
              <TouchableOpacity
                style={[styles.clearBtn, { borderColor: colors.border }]}
                onPress={handleClear}
                accessibilityRole="button"
                accessibilityLabel="Remove all conditions"
              >
                <Text style={[styles.clearText, { color: colors.error }]}>Remove Logic</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[
                styles.saveBtn,
                { backgroundColor: colors.primary, opacity: validationErrors.length > 0 ? 0.5 : 1 },
              ]}
              onPress={handleSave}
              disabled={validationErrors.length > 0}
              accessibilityRole="button"
              accessibilityLabel="Save conditional logic"
              accessibilityState={{ disabled: validationErrors.length > 0 }}
            >
              <Text style={[styles.saveText, { color: colors.primaryText }]}>
                {rules.length > 0 ? 'Save Logic' : 'Done'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

// ============================================================================
// STYLES
// ============================================================================

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modal: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.base,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  headerTitle: {
    fontSize: TYPOGRAPHY.fontSize.lg,
    fontWeight: '700',
  },
  closeBtn: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetBanner: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.base,
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  targetLabel: {
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontWeight: '500',
    marginBottom: 2,
  },
  targetText: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontWeight: '600',
  },
  body: {
  },
  bodyContent: {
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  logicToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  logicLabel: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontWeight: '500',
  },
  logicButton: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    minHeight: 48,
    justifyContent: 'center',
  },
  logicButtonText: {
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontWeight: '600',
  },
  ruleCard: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  ruleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.xs,
  },
  ruleLabel: {
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  deleteRuleBtn: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs + 2,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    minHeight: 48,
  },
  pickerText: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    flex: 1,
    marginRight: SPACING.xs,
  },
  dropdown: {
    marginTop: 2,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    maxHeight: 200,
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs + 2,
    minHeight: 48,
  },
  dropdownText: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    flex: 1,
  },
  optionChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  optionChip: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    minHeight: 48,
    justifyContent: 'center',
  },
  optionChipText: {
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontWeight: '500',
  },
  valueInput: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs + 2,
    fontSize: TYPOGRAPHY.fontSize.sm,
    minHeight: 48,
  },
  errorBanner: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    gap: 4,
  },
  errorText: {
    fontSize: TYPOGRAPHY.fontSize.xs,
  },
  emptyState: {
    padding: SPACING.base,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    textAlign: 'center',
    lineHeight: 20,
  },
  addRuleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    minHeight: 48,
  },
  addRuleText: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.base,
    borderTopWidth: 1,
  },
  clearBtn: {
    paddingHorizontal: SPACING.base,
    paddingVertical: SPACING.xs + 2,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    minHeight: 48,
    justifyContent: 'center',
  },
  clearText: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontWeight: '600',
  },
  saveBtn: {
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.xs + 4,
    borderRadius: RADIUS.sm,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  saveText: {
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontWeight: '700',
  },
});

export default ConditionalLogicEditor;
