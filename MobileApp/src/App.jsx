import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import AIAssistantWidget from './components/AIAssistantWidget';
import { EnergyProvider } from './context/EnergyContext';
import './App.css';

// Route-level code splitting keeps the first load small
const Dashboard = lazy(() => import('./pages/Dashboard'));
const EquipmentControl = lazy(() => import('./pages/EquipmentControl'));
const TariffOptimization = lazy(() => import('./pages/TariffOptimization'));
const EnergyInsights = lazy(() => import('./pages/EnergyInsights'));
const CarbonFootprint = lazy(() => import('./pages/CarbonFootprint'));
const Billing = lazy(() => import('./pages/Billing'));
const EnergyTrade = lazy(() => import('./pages/EnergyTrade'));
const Settings = lazy(() => import('./pages/Settings'));

function App() {
  return (
    <EnergyProvider>
      <Router>
        <div className="app-container">
          <Sidebar />
          <main className="main-content">
            <Suspense fallback={<div className="loading-container">Loading…</div>}>
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/equipment" element={<EquipmentControl />} />
                <Route path="/tariff" element={<TariffOptimization />} />
                <Route path="/insights" element={<EnergyInsights />} />
                <Route path="/carbon" element={<CarbonFootprint />} />
                <Route path="/billing" element={<Billing />} />
                <Route path="/trading" element={<EnergyTrade />} />
                <Route path="/settings" element={<Settings />} />
              </Routes>
            </Suspense>
          </main>
          <AIAssistantWidget />
        </div>
      </Router>
    </EnergyProvider>
  );
}

export default App;
