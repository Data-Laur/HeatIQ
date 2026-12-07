import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import './index.css'
import { DatasetProvider } from './context/DatasetContext'
import { ViewModeProvider } from './context/ViewModeContext'
import { ThemeProvider } from './context/ThemeContext'
import { UnitsProvider } from './context/UnitsContext'
import Layout from './components/Layout'
import UploadPage from './pages/UploadPage'
import DashboardPage from './pages/DashboardPage'
import ForecastPage from './pages/ForecastPage'
import SustainabilityPage from './pages/SustainabilityPage'
import RetrofitPage from './pages/RetrofitPage'
import SystemPage from './pages/SystemPage'
import MethodsPage from './pages/MethodsPage'

// StrictMode intentionally runs effects twice in development to surface bugs
// such as effects that don't clean up after themselves. If you see two API
// calls in dev, that's why. Production runs them once.
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
    <UnitsProvider>
    <BrowserRouter>
      <DatasetProvider>
        <ViewModeProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<UploadPage />} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="system" element={<SystemPage />} />
            <Route path="forecast" element={<ForecastPage />} />
            <Route path="sustainability" element={<SustainabilityPage />} />
            <Route path="retrofit" element={<RetrofitPage />} />
            <Route path="methods" element={<MethodsPage />} />
          </Route>
        </Routes>
        </ViewModeProvider>
      </DatasetProvider>
    </BrowserRouter>
    </UnitsProvider>
    </ThemeProvider>
  </StrictMode>,
)
