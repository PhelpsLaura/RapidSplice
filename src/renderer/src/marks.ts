// The shortest clip that can be added, in seconds (10 ms). The mark buttons
// show hundredths, so below this both could show the same time while a
// near-empty clip is still valid.
export const MIN_CLIP_LENGTH = 0.01

// Absorbs floating-point error, so e.g. In 0.1 and Out 0.11 (whose difference
// is 0.009999999…) count as exactly 10 ms apart
const EPSILON = 1e-9

// Whether In and Out make a clip that can be added. The store, the mark
// controls and the region box all use this, so they agree on the edge cases.
// In >= Out, or Out less than MIN_CLIP_LENGTH after In, is still a legitimate
// state to be in; it just can't be added.
export function isValidRange(inPoint: number, outPoint: number): boolean {
  return outPoint - inPoint >= MIN_CLIP_LENGTH - EPSILON
}

// Whether swapping In and Out is offered: only when In is after Out and the
// swap would give a valid range. The store and the swap button both use this.
// Not for In = Out, where a swap would change nothing, nor for In less than
// MIN_CLIP_LENGTH after Out, where the swapped range would still be invalid.
export function canSwap(inPoint: number, outPoint: number): boolean {
  return inPoint > outPoint && isValidRange(outPoint, inPoint)
}
