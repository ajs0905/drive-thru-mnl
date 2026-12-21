import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// The road sign font (Overpass, OFL), bundled so it works offline and without a font service.
import '@fontsource-variable/overpass'
// The menu font (Montserrat Black Italic, OFL): the menu, page titles, loading screens and popups.
import '@fontsource/montserrat/latin-900-italic.css'
import './index.css'
import Root from './Root.tsx'
import { startAnalytics } from './analytics'

startAnalytics()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
