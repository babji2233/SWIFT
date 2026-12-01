import React, { useState } from 'react';
import { SwiftProvider, useSwift } from './context/SwiftContext';
import { Sidebar } from './components/Sidebar';
import { TopStatusBar } from './components/TopStatusBar';
import { SimulationBar } from './components/SimulationBar';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { WaterAnalyticsPage } from './pages/WaterAnalyticsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AiAssistantPage } from './pages/AiAssistantPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { AlertHistoryPage } from './pages/AlertHistoryPage';
import { UserAccountPage } from './pages/UserAccountPage';

const AppContent: React.FC = () => {
  const { activePage } = useSwift();
  const [isSimulatorOpen, setIsSimulatorOpen] = useState(false);

  return (
    <div className="flex min-h-screen bg-[#f8fafc] text-slate-800 antialiased font-sans selection:bg-emerald-500 selection:text-white">
      {/* Fixed Left Sidebar matching user screenshot */}
      <Sidebar />

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        <TopStatusBar
          isSimulatorOpen={isSimulatorOpen}
          onToggleSimulator={() => setIsSimulatorOpen(!isSimulatorOpen)}
        />

        {/* Collapsible Hardware Test Bench */}
        {isSimulatorOpen && <SimulationBar />}

        {/* Main Routed Page View */}
        <main className="flex-1 pb-12">
          {activePage === 'dashboard' && <DashboardPage />}
          {activePage === 'history' && <HistoryPage />}
          {activePage === 'analytics' && <WaterAnalyticsPage />}
          {activePage === 'notifications' && <NotificationsPage />}
          {activePage === 'settings' && <SettingsPage />}
          {activePage === 'alert-history' && <AlertHistoryPage />}
          {activePage === 'ai-assistant' && <AiAssistantPage />}
          {activePage === 'account' && <UserAccountPage />}
        </main>
      </div>
    </div>
  );
};

export default function App() {
  return (
    <SwiftProvider>
      <AppContent />
    </SwiftProvider>
  );
}
