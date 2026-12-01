import React from 'react';
import {
  LayoutDashboard,
  Clock,
  BarChart3,
  Bell,
  Cpu,
  History,
  Bot,
  User,
  Sprout,
  Wifi,
} from 'lucide-react';
import { PageId, useSwift } from '../context/SwiftContext';

interface NavItem {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  badgeColor?: string;
}

export const Sidebar: React.FC = () => {
  const { activePage, setActivePage, activeAlerts, activeZones } = useSwift();

  const navItems: NavItem[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      badge: activeZones.length,
      badgeColor: 'bg-emerald-600 text-white',
    },
    {
      id: 'history',
      label: 'History & Field Data',
      icon: Clock,
    },
    {
      id: 'analytics',
      label: 'Water Analytics',
      icon: BarChart3,
    },
    {
      id: 'notifications',
      label: 'Notifications & Faults',
      icon: Bell,
      badge: activeAlerts.length > 0 ? activeAlerts.length : undefined,
      badgeColor: 'bg-amber-500 text-slate-950 font-bold',
    },
    {
      id: 'settings',
      label: 'Hardware & Zones',
      icon: Cpu,
    },
    {
      id: 'alert-history',
      label: 'Alert History',
      icon: History,
    },
    {
      id: 'ai-assistant',
      label: 'AI Assistant',
      icon: Bot,
    },
    {
      id: 'account',
      label: 'User Account',
      icon: User,
    },
  ];

  return (
    <aside className="w-64 bg-[#0a3321] text-emerald-100 flex flex-col shrink-0 min-h-screen border-r border-[#0d442c] select-none">
      {/* Brand Header matching user screenshot */}
      <div className="p-5 border-b border-[#124b32] flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-500 flex items-center justify-center text-slate-950 shadow-md shadow-emerald-950/40 shrink-0">
          <Sprout className="w-6 h-6 stroke-[2.5]" />
        </div>
        <div className="flex flex-col">
          <div className="text-xl font-bold tracking-tight text-white flex items-center gap-1.5">
            <span>SWIFT</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-900/80 text-emerald-300 font-mono border border-emerald-700/50">
              v2.4
            </span>
          </div>
          <span className="text-[10.5px] text-emerald-300/80 leading-tight">
            Smart Water Irrigation & Field Telemetry
          </span>
        </div>
      </div>

      {/* Navigation items */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map(item => {
          const Icon = item.icon;
          const isActive = activePage === item.id;

          return (
            <button
              key={item.id}
              onClick={() => setActivePage(item.id)}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 ${
                isActive
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-950/40 font-semibold'
                  : 'text-emerald-100/80 hover:bg-[#12422c] hover:text-white'
              }`}
            >
              <div className="flex items-center gap-3">
                <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-emerald-300'}`} />
                <span>{item.label}</span>
              </div>
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className={`text-[11px] px-2 py-0.5 rounded-full font-mono text-xs ${
                    item.badgeColor || 'bg-emerald-800 text-emerald-200'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Hardware Connection Status Footer */}
      <div className="p-3.5 m-3 rounded-xl bg-[#072417] border border-[#134932] text-xs space-y-2">
        <div className="flex items-center justify-between text-emerald-300">
          <span className="flex items-center gap-1.5 font-medium">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            ESP32 Node Online
          </span>
          <Wifi className="w-3.5 h-3.5 text-emerald-400" />
        </div>
        <div className="text-[11px] text-emerald-300/70 font-mono">
          ID: SWIFT-ESP32-NODE-7842
        </div>
        <div className="text-[10.5px] text-emerald-400/80 flex items-center justify-between border-t border-[#12422c] pt-1.5">
          <span>Firmware: v2.4-OTA</span>
          <span>12V / 5V DC OK</span>
        </div>
      </div>
    </aside>
  );
};
