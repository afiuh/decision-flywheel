import { createRoot } from 'react-dom/client'
import { AppShell } from './desktop/AppShell.tsx'
import './styles/theme.css'
import './styles/desk.css'

createRoot(document.getElementById('root')!).render(<AppShell />)
