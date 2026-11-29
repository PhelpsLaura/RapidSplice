// The shortest clip that can be added, in seconds (10 ms). The mark buttons
// show hundredths, so below this both could show the same time while a
// near-empty clip is still valid.
export const MIN_CLIP_LENGTH = 0.01

// Absorbs floating-point error, so e.g. In 0.1 and Out 0.11 (whose difference
// is 0.009999999…) count as exactly 10 ms apart
const EPSILON = 1e-9

// Whether Out is at least MIN_CLIP_LENGTH after In. In >= Out, or Out less
// than MIN_CLIP_LENGTH after In, is still a legitimate state to be in; it just
// can't be added.
export function isValidRange(inPoint: number, outPoint: number): boolean {
  return outPoint - inPoint >= MIN_CLIP_LENGTH - EPSILON
}

// Whether In and Out each lie within the video, 0 to `duration`. A mark
// exactly at either edge (allowing for float error) is in bounds. Each mark
// is checked against both edges, so the result is correct whichever order
// In and Out are in; isValidRange checks the order.
export function isWithinBounds(inPoint: number, outPoint: number, duration: number): boolean {
  const inBounds = (t: number): boolean => t >= -EPSILON && t <= duration + EPSILON
  return inBounds(inPoint) && inBounds(outPoint)
}

// Whether In and Out make a clip that can be added. The store, the mark
// controls and the region box all use this, so they agree on the edge cases.
export function canAddClip(inPoint: number, outPoint: number, duration: number): boolean {
  return isValidRange(inPoint, outPoint) && isWithinBounds(inPoint, outPoint, duration)
}

// Whether swapping In and Out is offered: only when In is after Out and the
// swapped range could be added. The store and the swap button both use this.
export function canSwap(inPoint: number, outPoint: number, duration: number): boolean {
  return inPoint > outPoint && canAddClip(outPoint, inPoint, duration)
}
