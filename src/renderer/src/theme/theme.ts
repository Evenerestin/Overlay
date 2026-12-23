import { createTheme, type MantineColorsTuple } from '@mantine/core'

// True-blue ramp for buttons/focus rings/interactive accents — hand-tuned to
// a ~215° hue (vs. the ~228° indigo/violet lean of the app's background
// gradients in theme/glass.ts) so controls read as blue rather than purple.
// Deliberately independent from glass.ts's gradient colors, which are kept
// as-is on purpose.
const accent: MantineColorsTuple = [
  '#EAF2FC',
  '#CFE4F9',
  '#A3CBF5',
  '#71ACEE',
  '#4589E3',
  '#2568D1',
  '#1D53AC',
  '#173F82',
  '#112C5C',
  '#091830'
]

// Neutral scale tinted toward the same navy hue as `accent`, so dark-mode
// surfaces read as part of one designed palette instead of generic charcoal.
const surface: MantineColorsTuple = [
  '#F8F9FC',
  '#EEF0F5',
  '#E1E4EC',
  '#C9CDDA',
  '#9FA4B5',
  '#6E7386',
  '#4C5165',
  '#33374A',
  '#1C1E2B',
  '#0E0F16'
]

export const theme = createTheme({
  primaryColor: 'accent',
  primaryShade: { light: 6, dark: 4 },
  defaultRadius: 'lg',
  fontFamily:
    '"Manrope Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  headings: {
    fontWeight: '600',
    sizes: {
      h1: { fontSize: '2rem', lineHeight: '1.25' },
      h2: { fontSize: '1.6rem', lineHeight: '1.3' },
      h3: { fontSize: '1.3rem', lineHeight: '1.35' },
      h4: { fontSize: '1.1rem', lineHeight: '1.4' },
      h5: { fontSize: '1rem', lineHeight: '1.45' },
      h6: { fontSize: '0.875rem', lineHeight: '1.5' }
    }
  },
  colors: {
    accent,
    surface
  },
  shadows: {
    glass: '0 8px 32px rgba(0, 0, 0, 0.28)'
  },
  other: {
    glass: {
      blur: '16px',
      // Always-dark transparent overlay picker window.
      overlayBg: 'rgba(20, 20, 24, 0.55)',
      overlayBorder: 'rgba(255, 255, 255, 0.08)',
      // Opaque Dashboard window chrome (Header/Sidebar/toolbar/DetailsPanel),
      // tuned per color scheme so the same glass language reads correctly
      // against a solid desktop background instead of the desktop itself.
      dashboardBgDark: 'rgba(255, 255, 255, 0.04)',
      dashboardBorderDark: 'rgba(255, 255, 255, 0.08)',
      dashboardBgLight: 'rgba(23, 32, 64, 0.035)',
      dashboardBorderLight: 'rgba(23, 32, 64, 0.12)'
    },
    transitions: {
      fast: '120ms ease',
      base: '180ms ease'
    }
  },
  components: {
    Paper: {
      defaultProps: {
        radius: 0
      }
    },
    ActionIcon: {
      defaultProps: {
        size: 'lg'
      }
    }
  }
})
