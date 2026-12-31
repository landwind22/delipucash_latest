import { SPACING } from '@/utils/theme';

export const SEEK_HIT_AREA_HEIGHT = 48;
export const BOTTOM_INFO_CLEARANCE = 64;
export const DEFAULT_ACTION_COUNT = 6;
export const CREATOR_AVATAR_SLOT_HEIGHT = 66;
export const COMPACT_CREATOR_AVATAR_SLOT_HEIGHT = 58;
export const STANDARD_ACTION_SLOT_HEIGHT = 48;
export const COMPACT_ACTION_SLOT_HEIGHT = 44;
export const ACTION_BUTTONS_BASE_HEIGHT = DEFAULT_ACTION_COUNT * STANDARD_ACTION_SLOT_HEIGHT;

export function computeSideActionsLayout(
  itemHeight: number,
  bottomInset: number,
  hasCreatorAvatar: boolean,
  actionCount: number = DEFAULT_ACTION_COUNT,
): { bottom: number; gap: number; compact: boolean } {
  const safeActionCount = Math.max(0, actionCount);
  const minBottom = bottomInset + SEEK_HIT_AREA_HEIGHT;
  const preferredBottom = bottomInset + 96;
  const itemCount = (hasCreatorAvatar ? 1 : 0) + safeActionCount;
  const gapSlots = Math.max(1, itemCount - 1);
  const standardBaseHeight =
    (hasCreatorAvatar ? CREATOR_AVATAR_SLOT_HEIGHT : 0) +
    safeActionCount * STANDARD_ACTION_SLOT_HEIGHT;
  const standardAvailable = itemHeight - minBottom - SPACING.md;
  const compact =
    safeActionCount > 1 && standardAvailable < standardBaseHeight + gapSlots * SPACING.xs;
  const topClearance = compact ? SPACING.sm : SPACING.md;
  const baseHeight = compact
    ? (hasCreatorAvatar ? COMPACT_CREATOR_AVATAR_SLOT_HEIGHT : 0) +
      safeActionCount * COMPACT_ACTION_SLOT_HEIGHT
    : standardBaseHeight;
  const preferredGap = compact || itemHeight < 560 ? SPACING.xs : SPACING.md;
  const availableHeight = itemHeight - minBottom - topClearance;
  const maxFittingGap = Math.max(0, Math.floor((availableHeight - baseHeight) / gapSlots));
  const gap = itemCount <= 1 ? 0 : Math.min(preferredGap, maxFittingGap);
  const estimatedHeight = baseHeight + (itemCount > 1 ? (itemCount - 1) * gap : 0);
  const maxSafeBottom = itemHeight - estimatedHeight - topClearance;
  const bottom = Math.max(minBottom, Math.min(preferredBottom, maxSafeBottom));
  return { bottom, gap, compact };
}
