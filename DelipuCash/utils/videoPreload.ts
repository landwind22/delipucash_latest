/**
 * Video source-load window policy for deciding which mounted feed items attach
 * a native player source:
 *  - active item always loads;
 *  - manual data saver: active item only;
 *  - auto cellular trim: 1 ahead / 0 behind;
 *  - Android Wi-Fi cap: ANDROID_PRELOAD_AHEAD (1) / ANDROID_PRELOAD_BEHIND (0);
 *  - default (iOS Wi-Fi): PRELOAD_AHEAD (2) / PRELOAD_BEHIND (1).
 */

export const PRELOAD_AHEAD = 2;
export const PRELOAD_BEHIND = 1;
export const CELLULAR_PRELOAD_AHEAD = 1;
export const CELLULAR_PRELOAD_BEHIND = 0;
export const ANDROID_PRELOAD_AHEAD = 1;
export const ANDROID_PRELOAD_BEHIND = 0;

export interface ShouldLoadOptions {
  /** This item is the active (playing) one — always loads. */
  isActive?: boolean;
  /** Manual data-saver mode — only the active item loads. */
  dataSaver?: boolean;
  /** Auto data-saver on cellular — narrows the window, keeps autoplay. */
  cellularTrim?: boolean;
  /** Override the look-ahead window (defaults per mode). */
  ahead?: number;
  /** Override the look-behind window (defaults per mode). */
  behind?: number;
}

export function computeShouldLoad(
  index: number,
  activeIndex: number,
  opts: ShouldLoadOptions = {},
): boolean {
  const { isActive = false, dataSaver = false, cellularTrim = false } = opts;

  if (isActive) return true;
  if (dataSaver) return false; // saver: nothing but the active item

  const ahead = opts.ahead ?? (cellularTrim ? CELLULAR_PRELOAD_AHEAD : PRELOAD_AHEAD);
  const behind = opts.behind ?? (cellularTrim ? CELLULAR_PRELOAD_BEHIND : PRELOAD_BEHIND);

  // Cold start (no active video yet): load the top of the feed so first play
  // is instant once viewability fires.
  if (activeIndex < 0) return index <= ahead;

  return index >= activeIndex - behind && index <= activeIndex + ahead;
}
