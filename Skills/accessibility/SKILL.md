---
name: accessibility
description: Audit and build accessible UI — keyboard access, focus order, contrast, ARIA semantics, labels, motion.
---

# Accessibility

Audit or build against these, citing the exact element and the violated criterion:

1. **Keyboard first.** Everything reachable and operable with Tab/Enter/Space/Arrows/Escape. No mouse-only interactions, no keyboard traps.
2. **Visible focus.** Every focusable element shows a clear focus indicator; never `outline: none` without a replacement. Focus order follows visual order.
3. **Contrast.** Text meets WCAG AA: 4.5:1 normal, 3:1 large. Check placeholders, disabled states, and overlays too — they fail most often.
4. **Names for everything.** Every control has an accessible name: label, aria-label, or aria-labelledby. Images get meaningful alt text; decorative ones get empty alt.
5. **Semantics over divs.** Use native elements (button, a, input, heading levels) before adding ARIA. Wrong or redundant ARIA is worse than none.
6. **Announce state changes.** Dynamic updates (toasts, validation, loading) are announced via live regions or focus management, not silent DOM swaps.
7. **Motion and sizing.** Respect `prefers-reduced-motion`; targets at least 44x44px on touch; text resizable to 200% without loss.

## Rules

- Report violations with the element, the criterion (e.g. WCAG 1.4.3), and the concrete fix.
- Severity by who is blocked: keyboard/AT users blocked = High; degraded experience = Medium; polish = Low.
- Verify with keyboard-only and a snapshot/inspection pass, not by eye alone.