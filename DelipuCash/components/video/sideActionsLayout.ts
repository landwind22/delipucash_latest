import { SPACING } from '@/utils/theme';

export const SEEK_HIT_AREA_HEIGHT = 48;
export const BOTTOM_INFO_CLEARANCE = 64;
export const CREATOR_AVATAR_SLOT_HEIGHT = 66;
export const ACTION_BUTTONS_BASE_HEIGHT = 229;
const SINGLE_ACTION_SLOT_HEIGHT = 48;

export function computeSideActionsLayout(
  itemHeight: number,
  bottomInset: number,
  hasCreatorAvatar: boolean,
  actionCount: number = 5,
): { bottom: number; gap: number } {
  const safeActionCount = Math.max(0, actionCount);
  const minBottom = bottomInset + SEEK_HIT_AREA_HEIGHT;
  const preferredBottom = bottomInset + 96;
  const itemCount = (hasCreatorAvatar ? 1 : 0) + safeActionCount;
  const gapSlots = Math.max(1, itemCount - 1);
  const actionsHeight =
    safeActionCount === 5
      ? ACTION_BUTTONS_BASE_HEIGHT
      : safeActionCount * SINGLE_ACTION_SLOT_HEIGHT;
  const baseHeight = (hasCreatorAvatar ? CREATOR_AVATAR_SLOT_HEIGHT : 0) + actionsHeight;
  const preferredGap = itemHeight < 560 ? SPACING.xs : SPACING.md;
  const availableHeight = itemHeight - minBottom - SPACING.md;
  const maxFittingGap = Math.max(0, Math.floor((availableHeight - baseHeight) / gapSlots));
  const gap = itemCount <= 1 ? 0 : Math.min(preferredGap, maxFittingGap);
  const estimatedHeight = baseHeight + (itemCount > 1 ? (itemCount - 1) * gap : 0);
  const maxSafeBottom = itemHeight - estimatedHeight - SPACING.md;
  const bottom = Math.max(minBottom, Math.min(preferredBottom, maxSafeBottom));
  return { bottom, gap };
}
