import { Button, Stack, Text, Title } from '@mantine/core'
import log from 'electron-log/renderer'
import { Component, ErrorInfo, ReactNode } from 'react'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    log.error('[renderer] Unhandled render error:', error, errorInfo.componentStack)
  }

  private handleReload = (): void => {
    window.location.reload()
  }

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children
    }

    return (
      <Stack align="center" justify="center" gap="sm" p="xl" style={{ height: '100vh' }}>
        <Title order={3}>Something went wrong</Title>
        <Text size="sm" c="dimmed">
          {this.state.error.message}
        </Text>
        <Button onClick={this.handleReload}>Reload</Button>
      </Stack>
    )
  }
}
