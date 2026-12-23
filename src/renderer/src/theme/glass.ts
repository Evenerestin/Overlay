import type { CSSProperties } from 'react'

/**
 * Shared frosted-glass tokens/styles so the always-dark, OS-transparent
 * overlay picker window and the opaque Dashboard window's chrome both read
 * as the same material instead of maintaining two copies of these values.
 */

export const GLASS_BLUR = '20px'

// A single gradient spanning the entire overlay window, applied once to the
// outermost container so it reads as one continuous backdrop rather than
// each panel restarting its own gradient. Tinted with the app's accent hue
// (accent-8, #172040) fading into the overlay's base neutral dark.
export const overlayWindowBackground =
  'linear-gradient(165deg, rgba(23, 32, 64, 0.92) 0%, rgba(14, 14, 18, 0.5) 60%)'

// Overlay.tsx sits directly on the transparent desktop, so it always uses a
// dark tint regardless of the app's light/dark setting (forceColorScheme).
// Each panel is a flat, uniform tint (no gradient of its own) so the single
// overlayWindowBackground gradient behind it — visible through the blur —
// stays continuous across all the stacked panels instead of restarting per
// panel.
export const overlayGlassPanelStyle: CSSProperties = {
  backgroundColor: 'rgba(14, 14, 18, 0.35)',
  backdropFilter: `blur(${GLASS_BLUR})`,
  WebkitBackdropFilter: `blur(${GLASS_BLUR})`,
  borderColor: 'rgba(255, 255, 255, 0.08)'
}

// Mantine components (TextInput, Dropzone, ...) ship their own opaque
// per-component background by default — overriding Paper/Box doesn't touch
// those inner elements, so each needs an explicit transparent/tinted
// override here.
export const overlayGlassInputStyles = {
  input: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.15)',
    color: 'var(--mantine-color-white)'
  }
}

/**
 * A single gradient spanning the entire Dashboard window, applied once to
 * the root container behind Header/Sidebar/toolbar/GifGrid/DetailsPanel so
 * the whole window reads as one continuous surface instead of each panel
 * (and the main content area) painting its own disconnected background.
 */
export function getAppWindowBackground(colorScheme: 'light' | 'dark'): string {
  return colorScheme === 'dark'
    ? 'radial-gradient(1400px circle at 0% 0%, rgba(51, 82, 193, 0.14) 0%, rgba(14, 15, 22, 0) 55%), #0E0F16'
    : 'radial-gradient(1400px circle at 0% 0%, rgba(51, 82, 193, 0.07) 0%, rgba(248, 249, 252, 0) 55%), #F8F9FC'
}

/**
 * Dashboard chrome (Header/Sidebar/toolbar/DetailsPanel) sits on top of
 * getAppWindowBackground. Each panel is a flat, uniform tint (no gradient of
 * its own) so the single window-spanning gradient behind it — visible
 * through the blur — stays continuous across every panel instead of
 * restarting per panel.
 */
export function getDashboardGlassPanelStyle(colorScheme: 'light' | 'dark'): CSSProperties {
  return colorScheme === 'dark'
    ? {
        backgroundColor: 'rgba(255, 255, 255, 0.045)',
        backdropFilter: `blur(${GLASS_BLUR})`,
        WebkitBackdropFilter: `blur(${GLASS_BLUR})`,
        borderColor: 'rgba(255, 255, 255, 0.08)'
      }
    : {
        backgroundColor: 'rgba(23, 32, 64, 0.04)',
        backdropFilter: `blur(${GLASS_BLUR})`,
        WebkitBackdropFilter: `blur(${GLASS_BLUR})`,
        borderColor: 'rgba(23, 32, 64, 0.12)'
      }
}
