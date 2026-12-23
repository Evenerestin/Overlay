import { MantineColor, Text } from '@mantine/core'
import type { ReactNode } from 'react'

interface SectionLabelProps {
  children: ReactNode
  c?: MantineColor
}

export function SectionLabel({ children, c = 'dimmed' }: SectionLabelProps): React.JSX.Element {
  return (
    <Text size="xs" fw={600} tt="uppercase" lts={0.5} c={c} px={4}>
      {children}
    </Text>
  )
}
