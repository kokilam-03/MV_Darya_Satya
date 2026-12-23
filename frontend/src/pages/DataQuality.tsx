import React, { useState } from 'react';
import { RotateCcw, Wrench } from 'lucide-react';
import { reopenIssue } from '../api/client';
import type { DashboardOverview, UserRole, ValidationIssue } from '../types/dashboard';
import { DataTable, type ColumnDef } from '../components/DataTable';
import { fmtInt, fmtNum } from '../components/Formatters';

interface Props {
  data: DashboardOverview;
  role?: UserRole;
  onInspectIssue: (issue: ValidationIssue) => void;
  onFixIssue?: (issue: ValidationIssue) => void;
  onDataChanged?: () => void;
}

const FRIENDLY_CATEGORY: Record<string, string> = {
  INVALID_DATE: 'Wrong Date Typo',
  MISSING_DATE: 'Missing Date',
  MERGED_DATE_CELL: 'Grouped Excel Date',
  DUPLICATE_CANDIDATE: 'Possible Repeat Load',
  CROSS_SHEET_MISMATCH: 'Sheet Difference',
  UNIT_CONFLICT: 'Unit Label Note',
  WHITESPACE_VARIANT: 'Extra Space in Name',
  MISSING_FIELD: 'Blank Excel Column',
  UNCONFIRMED_UNIT: 'Weight Unit Note',
  FORMULA_AUDIT: 'Excel Formula Check',
  STOCK_RECONCILIATION: 'Stock Balance Check',
  STOCK_PARTICULARS: 'Blank Party Name',
};

export const DataQuality: React.FC<Props> = ({
  data,
  role = 'Administrator',
  onInspectIssue,
  onFixIssue,
  onDataChanged,
}) => {
  const [selectedCat, setSelectedCat] = useState<string>('');
  const [showResolved, setShowResolved] = useState<boolean>(false);
  const { by_severity, by_category, issues, resolved_issues = [], resolved_count = 0 } = data.data_quality;

  const activeList = showResolved ? resolved_issues : issues;
  const filteredIssues = selectedCat ? activeList.filter((i) => i.category === selectedCat) : activeList;
  const canEdit = role === 'Administrator' || role === 'Accounts / Stock';

  const handleReopen = async (issueId: string) => {
    try {
      await reopenIssue(issueId, role, role);
      onDataChanged?.();
    } catch {
      // ignore
    }
  };

  const cols: ColumnDef<ValidationIssue>[] = [
    {
      key: 'category',
      header: 'Problem',
      render: (r) => (
        <span className="font-semibold text-[#0F2744]">
          {FRIENDLY_CATEGORY[r.category] || r.category}
        </span>
      ),
    },
    {
      key: 'source_sheet',
      header: 'Where',
      render: (r) => (
        <span className="text-slate-600">
          {r.source_sheet} (Row {r.source_row})
        </span>
      ),
    },
    {
      key: 'message',
      header: 'What to Check',
      render: (r) => <span className="whitespace-normal block max-w-md leading-snug">{r.message}</span>,
    },
    {
      key: 'affected_qty',
      header: 'MT / Bags',
      align: 'right',
      render: (r) => (
        <span className="font-mono-num">
          {r.affected_qty ? `${fmtNum(r.affected_qty, 2)} MT` : '—'}
          {r.affected_bags ? ` / ${fmtInt(r.affected_bags)}` : ''}
        </span>
      ),
    },
    ...(canEdit
      ? [
          {
            key: 'fix_action',
            header: 'Action',
            align: 'center' as const,
            render: (r: ValidationIssue) =>
              showResolved ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleReopen(r.issue_id);
                  }}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reopen
                </button>
              ) : onFixIssue ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onFixIssue(r);
                  }}
                  className="px-3 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                >
                  <Wrench className="w-3 h-3" />
                  Fix
                </button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      {/* 3 Simple Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Problems to Check</div>
          <div className="text-2xl font-bold font-mono-num text-[#0F2744] mt-1">{issues.length}</div>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-4 shadow-xs">
          <div className="text-xs font-medium text-amber-800">Date &amp; Repeat Checks</div>
          <div className="text-2xl font-bold font-mono-num text-amber-900 mt-1">
            {(by_severity.WARNING || 0) + (by_severity.CRITICAL || 0)}
          </div>
        </div>
        <div className="bg-white border border-emerald-200 rounded-xl p-4 shadow-xs">
          <div className="text-xs font-medium text-emerald-700">Already Fixed</div>
          <div className="text-2xl font-bold font-mono-num text-emerald-800 mt-1">{resolved_count}</div>
        </div>
      </div>

      {/* Category Filter Pills + Open/Fixed Toggle */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCat('')}
            className={`px-3 py-1 rounded-full text-xs font-medium border ${
              selectedCat === '' ? 'bg-[#0F2744] text-white border-[#0F2744]' : 'bg-slate-50 text-slate-700 border-slate-200'
            }`}
          >
            All ({activeList.length})
          </button>
          {!showResolved &&
            Object.entries(by_category).map(([cat, count]) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCat(selectedCat === cat ? '' : cat)}
                className={`px-3 py-1 rounded-full text-xs font-medium border ${
                  selectedCat === cat ? 'bg-teal-600 text-white border-teal-600' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {FRIENDLY_CATEGORY[cat] || cat} ({count})
              </button>
            ))}
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs no-print">
          <button
            type="button"
            onClick={() => {
              setShowResolved(false);
              setSelectedCat('');
            }}
            className={`px-2.5 py-1 rounded-md font-semibold ${
              !showResolved ? 'bg-[#0F2744] text-white' : 'text-slate-600'
            }`}
          >
            To Fix ({issues.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setShowResolved(true);
              setSelectedCat('');
            }}
            className={`px-2.5 py-1 rounded-md font-semibold ${
              showResolved ? 'bg-emerald-600 text-white' : 'text-slate-600'
            }`}
          >
            Fixed ({resolved_count})
          </button>
        </div>
      </div>

      <DataTable
        rows={filteredIssues}
        columns={cols}
        rowKey={(r) => r.issue_id}
        onRowClick={onInspectIssue}
        searchPlaceholder="Search date typos, sheets, customer..."
        pageSize={20}
      />
    </div>
  );
};
