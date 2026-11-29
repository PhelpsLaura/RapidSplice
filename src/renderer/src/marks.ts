import { EPSILON, isValidRange } from '../../shared/clips'

// The pending clip's In and Out, in seconds from the start of the video
export interface Marks {
  inPoint: number
  outPoint: number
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
