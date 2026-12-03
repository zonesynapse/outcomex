import React, { useState, useMemo } from "react";
import {
  FileText,
  Download,
  Printer,
  X,
  Search,
  ShieldCheck,
  Calendar,
  Landmark,
  FileSpreadsheet
} from "lucide-react";
import {
  compileSetterClaimData,
  generateSetterClaimReportPdf,
  exportSetterClaimReportExcel
} from "../utils/setterClaimReportPdf";

export default function SetterClaimReportModal({
  isOpen,
  onClose,
  assignments = [],
  examSession = "NOV. / DEC. 2026"
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedDept, setSelectedDept] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [reportFormat, setReportFormat] = useState("pdf"); // "pdf" | "excel"
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  const departmentsList = useMemo(() => {
    const set = new Set();
    assignments.forEach((a) => {
      const d = a.deptDisplay || a.department;
      if (d) set.add(d.trim());
    });
    return Array.from(set).sort();
  }, [assignments]);

  const claimData = useMemo(() => {
    return compileSetterClaimData({
      assignments,
      filterDepartment: selectedDept,
      fromDate,
      toDate
    });
  }, [assignments, selectedDept, fromDate, toDate]);

  const filteredRows = useMemo(() => {
    if (!searchTerm.trim()) return claimData.rows;
    const term = searchTerm.toLowerCase();
    return claimData.rows.filter((r) => {
      return (
        r.setterName.toLowerCase().includes(term) ||
        r.college.toLowerCase().includes(term) ||
        r.email.toLowerCase().includes(term) ||
        r.subjectCode.toLowerCase().includes(term) ||
        r.subjectTitle.toLowerCase().includes(term) ||
        r.department.toLowerCase().includes(term) ||
        r.bank.accountNumber.toLowerCase().includes(term) ||
        r.bank.ifscCode.toLowerCase().includes(term) ||
        r.bank.bankName.toLowerCase().includes(term) ||
        r.submissionDate.toLowerCase().includes(term)
      );
    });
  }, [claimData.rows, searchTerm]);

  const uniqueSettersCount = useMemo(() => {
    const set = new Set();
    filteredRows.forEach((r) => set.add((r.email || r.setterName).toLowerCase().trim()));
    return set.size;
  }, [filteredRows]);

  const totalSetsCount = useMemo(
    () => filteredRows.reduce((acc, r) => acc + r.numSets, 0),
    [filteredRows]
  );

  const totalRemunAmount = useMemo(
    () => filteredRows.reduce((acc, r) => acc + r.remuneration, 0),
    [filteredRows]
  );

  const handleDownloadReport = async () => {
    setIsGeneratingPdf(true);
    try {
      if (reportFormat === "excel") {
        await exportSetterClaimReportExcel({
          assignments: filteredRows.map((r) => r.assignment),
          examSession,
          filterDepartment: selectedDept,
          fromDate,
          toDate
        });
      } else {
        const doc = await generateSetterClaimReportPdf({
          assignments: filteredRows.map((r) => r.assignment),
          examSession,
          filterDepartment: selectedDept,
          fromDate,
          toDate
        });
        const cleanSession = String(examSession || "NOV_2026").replace(/[^a-zA-Z0-9]/g, "_");
        const dateSuffix = fromDate || toDate ? `_${fromDate || "START"}_to_${toDate || "END"}` : "";
        doc.save(`QP_Setter_Claim_Report_${cleanSession}${dateSuffix}.pdf`);
      }
    } catch (err) {
      console.error("Failed to generate setter claim report:", err);
      alert("Failed to generate report: " + err.message);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleDirectPrint = async () => {
    setIsGeneratingPdf(true);
    try {
      const doc = await generateSetterClaimReportPdf({
        assignments: filteredRows.map((r) => r.assignment),
        examSession,
        filterDepartment: selectedDept,
        fromDate,
        toDate
      });
      const blob = doc.output("blob");
      const blobUrl = URL.createObjectURL(blob);
      const printWindow = window.open(blobUrl, "_blank");
      if (printWindow) printWindow.focus();
    } catch (err) {
      console.error("Print generation failed:", err);
      alert("Print failed: " + err.message);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl w-full max-w-6xl max-h-[94vh] flex flex-col shadow-2xl border border-zinc-200 overflow-hidden font-sans">
        {/* Top Gradient Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#2b1fb0] text-white flex items-center justify-between gap-4 shrink-0 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center shadow-inner shrink-0">
              <Landmark className="h-5 w-5 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-black text-xs text-amber-300">CONFIDENTIAL</span>
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-white/10 text-blue-100">
                  External QP Setter Claim Register
                </span>
              </div>
              <h3 className="font-extrabold text-sm sm:text-base text-white">
                Submitted Question Paper Setters — Remuneration &amp; Bank Remittance Claim Report
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Report Type Selector: PDF vs Excel */}
            <div className="flex items-center bg-white/10 border border-white/20 rounded-xl p-0.5 text-xs font-extrabold">
              <button
                type="button"
                onClick={() => setReportFormat("pdf")}
                className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1 transition-all cursor-pointer ${
                  reportFormat === "pdf"
                    ? "bg-white text-[#120c7a] shadow-xs"
                    : "text-white/80 hover:text-white"
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setReportFormat("excel")}
                className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1 transition-all cursor-pointer ${
                  reportFormat === "excel"
                    ? "bg-emerald-400 text-zinc-950 shadow-xs"
                    : "text-white/80 hover:text-white"
                }`}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Excel</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleDirectPrint}
              disabled={isGeneratingPdf || filteredRows.length === 0}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
              title="Print or Preview Official PDF"
            >
              <Printer className="h-4 w-4 text-white" />
              <span className="hidden sm:inline">Print</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadReport}
              disabled={isGeneratingPdf || filteredRows.length === 0}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-extrabold text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
              title={`Download Setter Claim Report (${reportFormat === "excel" ? "Excel" : "PDF"})`}
            >
              {isGeneratingPdf ? (
                <div className="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
              ) : reportFormat === "excel" ? (
                <FileSpreadsheet className="h-4 w-4 text-amber-200" />
              ) : (
                <Download className="h-4 w-4 text-amber-300" />
              )}
              <span>
                {isGeneratingPdf
                  ? "Generating..."
                  : reportFormat === "excel"
                  ? "Download Excel (.xlsx)"
                  : "Download Official PDF"}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer ml-1"
              title="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Live Metrics KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-zinc-50 border-b border-zinc-200">
          <div className="p-3.5 rounded-2xl bg-white border border-zinc-200 shadow-2xs">
            <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">
              Claims Submitted
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-black text-[#120c7a]">{filteredRows.length}</span>
              <span className="text-xs text-zinc-500 font-semibold">Papers Claimed</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-zinc-200 shadow-2xs">
            <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">
              External Setters
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-black text-zinc-900">{uniqueSettersCount}</span>
              <span className="text-xs text-zinc-500 font-semibold">Unique Faculty</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-zinc-200 shadow-2xs">
            <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">
              Total Sets
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-black text-blue-700">{totalSetsCount}</span>
              <span className="text-xs text-zinc-500 font-semibold">Sets Submitted</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-zinc-200 shadow-2xs">
            <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">
              Total Remuneration
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-black text-emerald-700">
                ₹{totalRemunAmount.toLocaleString("en-IN")}.00
              </span>
              <span className="text-xs text-zinc-500 font-semibold">Payable</span>
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="p-4 bg-white border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative min-w-[230px] flex-1 max-w-sm">
              <Search className="h-4 w-4 text-zinc-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search setter, course, college, A/C, IFSC..."
                className="w-full pl-9 pr-3 py-1.5 bg-zinc-50 border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-900 placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:bg-white"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <label className="text-xs font-bold text-zinc-600">Dept:</label>
              <select
                value={selectedDept}
                onChange={(e) => setSelectedDept(e.target.value)}
                className="px-2.5 py-1.5 bg-zinc-50 border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#120c7a]"
              >
                <option value="all">All Departments</option>
                {departmentsList.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 bg-indigo-50/60 border border-indigo-200/80 px-2.5 py-1 rounded-xl">
              <Calendar className="h-3.5 w-3.5 text-[#120c7a]" />
              <label className="text-xs font-bold text-zinc-700">From:</label>
              <input
                type="date"
                value={fromDate}
                max={toDate || undefined}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2 py-1 bg-white border border-zinc-300 rounded-lg text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#120c7a]"
              />
              <label className="text-xs font-bold text-zinc-700 ml-1">To:</label>
              <input
                type="date"
                value={toDate}
                min={fromDate || undefined}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2 py-1 bg-white border border-zinc-300 rounded-lg text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#120c7a]"
              />
              {(fromDate || toDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setFromDate("");
                    setToDate("");
                  }}
                  className="ml-1 px-2 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 text-[11px] font-bold transition-colors cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Preview Table */}
        <div className="flex-1 overflow-auto p-4 select-text">
          {filteredRows.length === 0 ? (
            <div className="text-center py-16">
              <FileText className="h-10 w-10 text-zinc-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-zinc-600">No submitted setter claims match the active filters.</p>
              <p className="text-xs text-zinc-400 mt-1">Only assignments with submitted claim &amp; bank details appear here.</p>
            </div>
          ) : (
            <div className="border border-zinc-300 rounded-2xl overflow-hidden shadow-2xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#120c7a] text-white font-extrabold text-[11px] uppercase tracking-wider">
                    <th className="py-2.5 px-3 border-r border-indigo-900 text-center w-12">S.No</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 w-24">Submitted</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900">Subject &amp; Department</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900">External Setter Details</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 text-center w-20">Sets</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 text-right w-28">Remun. (₹)</th>
                    <th className="py-2.5 px-3 w-64">Bank Remittance Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {filteredRows.map((r, i) => (
                    <tr key={r.assignment.id || i} className={i % 2 === 0 ? "bg-white" : "bg-zinc-50/70"}>
                      <td className="py-3 px-3 text-center font-bold text-zinc-500 border-r border-zinc-200 align-top">
                        {i + 1}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-zinc-800 border-r border-zinc-200 align-top whitespace-nowrap">
                        {r.submissionDate}
                      </td>
                      <td className="py-3 px-3 border-r border-zinc-200 align-top">
                        <div className="font-mono font-extrabold text-[#120c7a]">{r.subjectCode}</div>
                        <div className="font-bold text-zinc-900">{r.subjectTitle}</div>
                        <div className="text-[11px] text-zinc-500 font-medium mt-0.5">{r.department}</div>
                        <div className="text-[10px] text-zinc-400 font-bold">
                          Batch: {r.batch} | R-{r.regulation}
                        </div>
                      </td>
                      <td className="py-3 px-3 border-r border-zinc-200 align-top">
                        <div className="font-extrabold text-zinc-900 text-[13px]">{r.setterName}</div>
                        <div className="text-zinc-600 text-[11px] font-medium">{r.designation}</div>
                        <div className="text-zinc-500 text-[11px]">{r.college}</div>
                        {(r.mobile || r.email) && (
                          <div className="text-[10px] text-zinc-400 font-mono mt-0.5">
                            {[r.mobile ? `Ph: ${r.mobile}` : null, r.email].filter(Boolean).join(" | ")}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center border-r border-zinc-200 align-top font-mono font-extrabold text-zinc-900">
                        {r.numSets} Set{r.numSets > 1 ? "s" : ""}
                      </td>
                      <td className="py-3 px-3 text-right border-r border-zinc-200 align-top font-mono font-black text-[#120c7a] text-[13px]">
                        ₹{r.remuneration.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 align-top font-mono text-[11px] text-zinc-700">
                        <div className="font-sans font-bold text-zinc-900">{r.bank.accHolderName}</div>
                        <div><span className="font-semibold text-zinc-500">A/C:</span> {r.bank.accountNumber}</div>
                        <div><span className="font-semibold text-zinc-500">IFSC:</span> {r.bank.ifscCode}</div>
                        <div className="text-[10px] text-zinc-600">
                          {r.bank.bankName} • {r.bank.branchName} ({r.bank.accountType})
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-indigo-50 border-t-2 border-[#120c7a] font-black text-xs">
                    <td colSpan={4} className="py-3 px-4 text-right text-[#120c7a] uppercase">
                      Grand Total ({filteredRows.length} Claims)
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-zinc-900">
                      {totalSetsCount} Sets
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-[#120c7a] text-sm">
                      ₹{totalRemunAmount.toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-xs text-zinc-500 font-semibold">
                      NEFT / RTGS Direct Credit
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-zinc-50 border-t border-zinc-200 flex items-center justify-between text-xs text-zinc-500 shrink-0">
          <div className="flex items-center gap-2 font-semibold">
            <ShieldCheck className="h-4 w-4 text-[#120c7a]" />
            <span>C.K. College of Engineering &amp; Technology (Autonomous) • Controller of Examinations • {examSession}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl bg-white border border-zinc-300 text-zinc-700 font-bold hover:bg-zinc-100 transition-all cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleDownloadReport}
              disabled={isGeneratingPdf || filteredRows.length === 0}
              className="px-4 py-1.5 rounded-xl bg-[#120c7a] hover:bg-[#0e0a60] text-white font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
            >
              {reportFormat === "excel" ? <FileSpreadsheet className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
              <span>{reportFormat === "excel" ? "Download Claim Report Excel" : "Download Claim Report PDF"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
