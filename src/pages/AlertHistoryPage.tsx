import React, { useState } from 'react';
import {
  History,
  Search,
  Filter,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Bell,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';

export const AlertHistoryPage: React.FC = () => {
  const { alerts, zones } = useSwift();
  const [selectedSeverity, setSelectedSeverity] = useState<string>('ALL');
  const [selectedZone, setSelectedZone] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Zone options for filter including deleted zones
  const zoneOptions = [
    { id: 'ALL', label: 'All Zones (Active & Deleted)' },
    ...zones.map(z => ({
      id: z.id,
      label: z.isDeleted ? `${z.name} (Deleted)` : z.name,
    })),
  ];

  const filteredAlerts = alerts.filter(a => {
    if (selectedSeverity !== 'ALL' && a.severity !== selectedSeverity) return false;
    if (selectedZone !== 'ALL' && a.zoneId !== selectedZone) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        a.title.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        (a.zoneName && a.zoneName.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const handleExportCSV = () => {
    const headers = ['Alert ID', 'Timestamp', 'Severity', 'Title', 'Zone', 'Description', 'Resolution'];
    const rows = filteredAlerts.map(a => [
      a.id,
      a.timestamp,
      a.severity.toUpperCase(),
      a.title,
      a.zoneName || 'System',
      a.description,
      a.resolvedAt || 'Active',
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map(e => e.map(item => `"${item}"`).join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `SWIFT_Alert_History_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-800 tracking-tight flex items-center gap-2">
            <History className="w-5 h-5 text-emerald-600" />
            Alert & Notification History
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Chronological audit log of all hardware cutoffs, rain postponements, and watchdog events
          </p>
        </div>

        <button
          onClick={handleExportCSV}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-emerald-600" />
          <span>Export Alert Log CSV</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {/* Severity selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">Severity:</span>
            <select
              value={selectedSeverity}
              onChange={e => setSelectedSeverity(e.target.value)}
              className="bg-slate-50 border border-slate-300 rounded px-2.5 py-1 text-slate-700 cursor-pointer"
            >
              <option value="ALL">All Severities</option>
              <option value="critical">Critical Only</option>
              <option value="warning">Warning Only</option>
              <option value="info">Info Only</option>
            </select>
          </div>

          {/* Zone filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">Zone Filter:</span>
            <select
              value={selectedZone}
              onChange={e => setSelectedZone(e.target.value)}
              className="bg-slate-50 border border-slate-300 rounded px-2.5 py-1 text-slate-700 cursor-pointer"
            >
              {zoneOptions.map(opt => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search audit events..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded text-xs text-slate-700 w-48"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-slate-600 uppercase font-semibold text-[10px] tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Severity</th>
                <th className="px-4 py-3">Event Title</th>
                <th className="px-4 py-3">Target Entity</th>
                <th className="px-4 py-3">Details</th>
                <th className="px-4 py-3 text-right">Status / Resolution</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredAlerts.map(alert => (
                <tr key={alert.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap">
                    {alert.timestamp}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-bold ${
                        alert.severity === 'critical'
                          ? 'bg-red-100 text-red-900'
                          : alert.severity === 'warning'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-blue-100 text-blue-900'
                      }`}
                    >
                      {alert.severity.toUpperCase()}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-800">
                    {alert.title}
                  </td>
                  <td className="px-4 py-3">
                    {alert.zoneName ? (
                      <span className="font-medium text-slate-700">
                        {alert.zoneName}
                        {alert.isZoneDeleted && !alert.zoneName.includes('(Deleted)') && ' (Deleted)'}
                      </span>
                    ) : (
                      <span className="text-slate-400">System Wide</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600 max-w-md">
                    {alert.description}
                  </td>
                  <td className="px-4 py-3 text-right font-medium whitespace-nowrap">
                    {alert.active ? (
                      <span className="text-amber-600 font-bold">Active / Unresolved</span>
                    ) : (
                      <span className="text-emerald-600 flex items-center justify-end gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {alert.resolvedAt || 'Resolved'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}

              {filteredAlerts.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-slate-400 italic">
                    No historical alert logs match current criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
