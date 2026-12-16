import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './core-v2/core-v2.css'
import { HelysCoreApp } from './core-v2/HelysCoreApp.tsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <HelysCoreApp />
  </StrictMode>,
)
