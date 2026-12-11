import { describe, it, expect } from 'vitest'
import { splitRefusal } from './splitRefusal'

describe('what refuses a cut', () => {
  const straight = { elementType: 'straight', length: 50 }

  it('takes a cut inside the element', () => {
    expect(splitRefusal(straight, 25)).toBeNull()
    expect(splitRefusal(straight, 0.01)).toBeNull()
  })

  it('refuses a cut at or past an end, or no number', () => {
    expect(splitRefusal(straight, 0)).toBe('split_element_range')
    expect(splitRefusal(straight, 49.995)).toBe('split_element_range')
    expect(splitRefusal(straight, 60)).toBe('split_element_range')
    expect(splitRefusal(straight, NaN)).toBe('split_element_range')
  })

  it('refuses a switch element and a Bloss curve, and asks for a pick first', () => {
    expect(splitRefusal({ ...straight, switchId: 'w' }, 25)).toBe('split_element_switch')
    expect(splitRefusal({ elementType: 'transition', transitionType: 'bloss', length: 50 }, 25)).toBe('split_element_bloss')
    expect(splitRefusal(null, 25)).toBe('split_element_pick')
  })
})
