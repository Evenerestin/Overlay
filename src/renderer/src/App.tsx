/**
 * Discord GIF Manager - Main Application Component
 */

import '@mantine/core/styles.css'
import '@mantine/dropzone/styles.css'
import React from 'react'
import { DndProvider } from 'react-dnd'
import { HTML5Backend } from 'react-dnd-html5-backend'
import Dashboard from './views/Dashboard'
import Overlay from './views/Overlay'

function App(): React.JSX.Element {
  // Detect if running in overlay mode
  const isOverlay = window.location.hash === '#overlay'

  // Render the appropriate view based on mode
  return <DndProvider backend={HTML5Backend}>{isOverlay ? <Overlay /> : <Dashboard />}</DndProvider>
}

export default App
