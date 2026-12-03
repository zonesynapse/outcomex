import React, { useState, useMemo } from "react";
import {
  FileText,
  Download,
  Printer,
  X,
  Search,
  CheckCircle2,
  Clock,
  Layers,
  ShieldCheck,
  Building,
  CreditCard,
  UserCheck,
  Filter,
  DollarSign,
  Calendar,
  FileSpreadsheet
} from "lucide-react";
import {
  generateScrutinyMasterReportPdf,
  compileScrutinyAuditData,
  exportScrutinyMasterReportExcel
} from "../utils/scrutinyMasterReportPdf";

export default function ScrutinyMasterReportModal({
  isOpen,
  onClose,
  members = [],
  assignments = [],
  scrutinyReports = [],
  examSession = "NOV. / DEC. 2026"
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedDept, setSelectedDept] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [includeCourseBreakdown, setIncludeCourseBreakdown] = useState(true);
  const [includeBankDetails, setIncludeBankDetails] = useState(true);
  const [reportFormat, setReportFormat] = useState("pdf"); // "pdf" | "excel"
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  // Extract unique departments from members
  const departmentsList = useMemo(() => {
    const set = new Set();
    members.forEach((m) => {
      const d = m.department || m.memberDepartment;
      if (d) set.add(d.trim());
    });
    return Array.from(set).sort();
  }, [members]);

  // Compile live audit rows & metrics
  const auditData = useMemo(() => {
    return compileScrutinyAuditData({
      members,
      assignments,
      scrutinyReports,
      filterDepartment: selectedDept,
      filterDate: "all",
      filterStatus: selectedStatus,
      fromDate,
      toDate
    });
  }, [members, assignments, scrutinyReports, selectedDept, selectedStatus, fromDate, toDate]);

  // Apply search filtering on top of auditData rows
  const filteredRows = useMemo(() => {
    if (!searchTerm) return auditData.memberRows;
    const term = searchTerm.toLowerCase();
    return auditData.memberRows.filter((r) => {
      return (
        r.name.toLowerCase().includes(term) ||
        r.dept.toLowerCase().includes(term) ||
        r.affiliation.toLowerCase().includes(term) ||
        r.visitDate.toLowerCase().includes(term) ||
        r.coursesDetail.some(
          (c) => c.code.toLowerCase().includes(term) || c.title.toLowerCase().includes(term)
        )
      );
    });
  }, [auditData.memberRows, searchTerm]);

  // Trigger PDF or Excel Download
  const handleDownloadReport = async () => {
    setIsGeneratingPdf(true);
    try {
      if (reportFormat === "excel") {
        await exportScrutinyMasterReportExcel({
          members: filteredRows.map((r) => r.member),
          assignments,
          scrutinyReports,
          examSession,
          filterDepartment: selectedDept,
          filterDate: "all",
          filterStatus: selectedStatus,
          fromDate,
          toDate,
          includeCourseBreakdown,
          includeBankDetails
        });
      } else {
        const doc = await generateScrutinyMasterReportPdf({
          members: filteredRows.map((r) => r.member),
          assignments,
          scrutinyReports,
          examSession,
          filterDepartment: selectedDept,
          filterDate: "all",
          filterStatus: selectedStatus,
          fromDate,
          toDate,
          includeCourseBreakdown,
          includeBankDetails
        });

        const cleanSession = String(examSession || "NOV_2026").replace(/[^a-zA-Z0-9]/g, "_");
        const dateSuffix = fromDate || toDate ? `_${fromDate || "START"}_to_${toDate || "END"}` : "";
        doc.save(`Scrutiny_Board_Audit_Report_${cleanSession}${dateSuffix}.pdf`);
      }
    } catch (err) {
      console.error("Failed to generate scrutiny report:", err);
      alert("Failed to generate report: " + err.message);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Direct In-Browser Print
  const handleDirectPrint = async () => {
    setIsGeneratingPdf(true);
    try {
      const doc = await generateScrutinyMasterReportPdf({
        members: filteredRows.map((r) => r.member),
        assignments,
        scrutinyReports,
        examSession,
        filterDepartment: selectedDept,
        filterDate: "all",
        filterStatus: selectedStatus,
        fromDate,
        toDate,
        includeCourseBreakdown,
        includeBankDetails
      });

      const blob = doc.output("blob");
      const blobUrl = URL.createObjectURL(blob);
      const printWindow = window.open(blobUrl, "_blank");
      if (printWindow) {
        printWindow.focus();
      }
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
        
        {/* Top Gradient Control Bar */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#2b1fb0] text-white flex items-center justify-between gap-4 shrink-0 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center shadow-inner shrink-0">
              <ShieldCheck className="h-5 w-5 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-black text-xs text-amber-300">CONFIDENTIAL</span>
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-white/10 text-blue-100">
                  Documentation Officer Audit Register
                </span>
              </div>
              <h3 className="font-extrabold text-sm sm:text-base text-white">
                Question Paper Scrutiny Board Attendance, Course Allocation &amp; Remuneration Report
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
              title="Print directly or preview in browser"
            >
              <Printer className="h-4 w-4 text-white" />
              <span className="hidden sm:inline">Print</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadReport}
              disabled={isGeneratingPdf || filteredRows.length === 0}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-extrabold text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
              title={`Download Scrutiny Audit Report (${reportFormat === "excel" ? "Excel" : "PDF"})`}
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

        {/* Live Metrics Summary Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-zinc-50 border-b border-zinc-200">
          <div className="p-3.5 rounded-2xl bg-white border border-zinc-200 shadow-2xs">
            <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">
              Scrutiny Members
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-black text-[#120c7a]">{filteredRows.length}</span>
              <span className="text-xs text-zinc-500 font-semibold">Attended / Reg.</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-zinc-200 shadow-2xs">
            <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">
              Courses Scrutinized
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-black text-zinc-900">
                {filteredRows.reduce((acc, r) => acc + r.coursesCount, 0)}
              </span>
              <span className="text-xs text-zinc-500 font-semibold">Subjects</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-zinc-200 shadow-2xs">
            <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">
              Sets Inspected
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-black text-blue-700">
                {filteredRows.reduce((acc, r) => acc + r.totalSets, 0)}
              </span>
              <span className="text-xs text-zinc-500 font-semibold">Sets (@ ₹350/set)</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-zinc-200 shadow-2xs">
            <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">
              Total Remuneration Claim
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xl font-black text-emerald-700">
                ₹{filteredRows.reduce((acc, r) => acc + r.totalClaim, 0).toLocaleString("en-IN")}.00
              </span>
              <span className="text-xs text-zinc-500 font-semibold">Total</span>
            </div>
          </div>
        </div>

        {/* Filter and Option Bar */}
        <div className="p-4 bg-white border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            {/* Search */}
            <div className="relative min-w-[240px] flex-1 max-w-sm">
              <Search className="h-4 w-4 text-zinc-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search member, course, college, date..."
                className="w-full pl-9 pr-3 py-1.5 bg-zinc-50 border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-900 placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:bg-white"
              />
            </div>

            {/* Department Filter */}
            <div className="flex items-center gap-1.5">
              <label className="text-xs font-bold text-zinc-600">Dept:</label>
              <select
                value={selectedDept}
                onChange={(e) => setSelectedDept(e.target.value)}
                className="px-2.5 py-1.5 bg-zinc-50 border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#120c7a]"
              >
                <option value="all">All Departments ({members.length})</option>
                {departmentsList.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>

            {/* Status Filter */}
            <div className="flex items-center gap-1.5">
              <label className="text-xs font-bold text-zinc-600">Status:</label>
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="px-2.5 py-1.5 bg-zinc-50 border border-zinc-300 rounded-xl text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#120c7a]"
              >
                <option value="all">All Status</option>
                <option value="completed">Scrutiny Completed Only</option>
                <option value="claimed">Claim Form Submitted Only</option>
              </select>
            </div>

            {/* Date Range Filter */}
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
                  title="Clear Date Range"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* PDF Format Toggles */}
          <div className="flex items-center gap-4 text-xs font-bold text-zinc-700">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeBankDetails}
                onChange={(e) => setIncludeBankDetails(e.target.checked)}
                className="rounded border-zinc-300 text-[#120c7a] focus:ring-[#120c7a]"
              />
              <span>Include Bank Account Details</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeCourseBreakdown}
                onChange={(e) => setIncludeCourseBreakdown(e.target.checked)}
                className="rounded border-zinc-300 text-[#120c7a] focus:ring-[#120c7a]"
              />
              <span>Include Course-Wise Annexure</span>
            </label>
          </div>
        </div>

        {/* Live Preview Table */}
        <div className="flex-1 overflow-auto p-4 select-text">
          {filteredRows.length === 0 ? (
            <div className="text-center py-16">
              <FileText className="h-10 w-10 text-zinc-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-zinc-600">No Scrutiny Board records match the active filters.</p>
              <p className="text-xs text-zinc-400 mt-1">Try resetting the department or search query.</p>
            </div>
          ) : (
            <div className="border border-zinc-300 rounded-2xl overflow-hidden shadow-2xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#120c7a] text-white font-extrabold text-[11px] uppercase tracking-wider">
                    <th className="py-2.5 px-3 border-r border-indigo-900 text-center w-12">S.No</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 w-24">Date Attended</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 w-64">Scrutiny Member Details</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900">Courses Scrutinized &amp; Sets</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 text-center w-20">Total Sets</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 text-right w-24">Remun. (₹)</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 text-right w-20">TA (₹)</th>
                    <th className="py-2.5 px-3 border-r border-indigo-900 text-right w-28">Total Claim (₹)</th>
                    {includeBankDetails && (
                      <th className="py-2.5 px-3 border-r border-indigo-900 w-52">Bank Remittance</th>
                    )}
                    <th className="py-2.5 px-3 text-center w-28">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {filteredRows.map((r, i) => (
                    <tr key={r.member.id || i} className={i % 2 === 0 ? "bg-white" : "bg-zinc-50/70"}>
                      <td className="py-3 px-3 text-center font-bold text-zinc-500 border-r border-zinc-200 align-top">
                        {i + 1}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-zinc-800 border-r border-zinc-200 align-top whitespace-nowrap">
                        {r.visitDate}
                      </td>
                      <td className="py-3 px-3 border-r border-zinc-200 align-top">
                        <div className="font-extrabold text-zinc-900 text-[13px] flex items-center gap-1.5 flex-wrap">
                          <span>{r.name}</span>
                          {String(r.member?.mode || "").toLowerCase() === "online" ? (
                            <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 border border-sky-300">
                              Online
                            </span>
                          ) : (
                            <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">
                              Physical
                            </span>
                          )}
                        </div>
                        <div className="text-zinc-600 text-[11px] font-medium">
                          {r.designation} – <span className="font-bold text-zinc-800">{r.dept}</span>
                        </div>
                        <div className="text-zinc-500 text-[11px] truncate max-w-xs">{r.affiliation}</div>
                        {r.contactInfo && (
                          <div className="text-[10px] text-zinc-400 font-mono mt-0.5">{r.contactInfo}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 border-r border-zinc-200 align-top space-y-1">
                        {r.coursesDetail.length === 0 ? (
                          <span className="text-zinc-400 italic">No courses allocated</span>
                        ) : (
                          r.coursesDetail.map((c, cIdx) => (
                            <div key={cIdx} className="flex items-start justify-between gap-2 text-[11px]">
                              <div>
                                <span className="font-mono font-bold text-[#120c7a] mr-1.5">{c.code}</span>
                                <span className="font-semibold text-zinc-800">{c.title}</span>
                              </div>
                              <span className="font-mono font-bold px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded text-[10px] shrink-0">
                                {c.setsCount} Set{c.setsCount > 1 ? "s" : ""}
                              </span>
                            </div>
                          ))
                        )}
                      </td>
                      <td className="py-3 px-3 text-center border-r border-zinc-200 align-top font-mono font-extrabold text-zinc-900">
                        {r.totalSets}
                      </td>
                      <td className="py-3 px-3 text-right border-r border-zinc-200 align-top font-mono font-bold text-zinc-800">
                        ₹{r.remuneration.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-right border-r border-zinc-200 align-top font-mono text-zinc-600">
                        <div>₹{r.taAmount.toFixed(2)}</div>
                        {String(r.member?.mode || "").toLowerCase() === "online" && (
                          <div className="text-[9px] font-bold text-sky-700">Online N/A</div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right border-r border-zinc-200 align-top font-mono font-black text-[#120c7a] text-[13px]">
                        ₹{r.totalClaim.toFixed(2)}
                      </td>
                      {includeBankDetails && (
                        <td className="py-3 px-3 border-r border-zinc-200 align-top font-mono text-[11px] text-zinc-700">
                          {r.bank.accountNumber ? (
                            <div>
                              <div><span className="font-semibold text-zinc-500">A/C:</span> {r.bank.accountNumber}</div>
                              <div><span className="font-semibold text-zinc-500">IFSC:</span> {r.bank.ifscCode}</div>
                              <div className="text-[10px] text-zinc-500 truncate">{r.bank.bankName}</div>
                            </div>
                          ) : (
                            <span className="text-zinc-400 italic">Pending Bank Info</span>
                          )}
                        </td>
                      )}
                      <td className="py-3 px-3 text-center align-top whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black ${
                            r.claimStatus.includes("Submitted")
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {r.claimStatus.includes("Submitted") ? "Claim Submitted" : "Pending Claim"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-indigo-50 font-black text-zinc-900 border-t-2 border-[#120c7a]">
                    <td colSpan={4} className="py-3 px-3 text-right uppercase text-xs text-[#120c7a] border-r border-indigo-200">
                      Total Disbursed / Claimed
                    </td>
                    <td className="py-3 px-3 text-center font-mono border-r border-indigo-200">
                      {filteredRows.reduce((acc, r) => acc + r.totalSets, 0)} Sets
                    </td>
                    <td className="py-3 px-3 text-right font-mono border-r border-indigo-200">
                      ₹{filteredRows.reduce((acc, r) => acc + r.remuneration, 0).toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono border-r border-indigo-200">
                      ₹{filteredRows.reduce((acc, r) => acc + r.taAmount, 0).toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-[#120c7a] text-sm border-r border-indigo-200">
                      ₹{filteredRows.reduce((acc, r) => acc + r.totalClaim, 0).toFixed(2)}
                    </td>
                    {includeBankDetails && (
                      <td colSpan={2} className="py-3 px-3 text-[11px] text-zinc-600 font-semibold italic">
                        Passed for Payment via Electronic NEFT / RTGS Remittance
                      </td>
                    )}
                    {!includeBankDetails && (
                      <td className="py-3 px-3 text-[11px] text-zinc-600 font-semibold italic">
                        Passed for Payment
                      </td>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-zinc-100 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-600">
          <div className="flex items-center gap-2">
            <span className="font-bold text-zinc-800">C.K. College of Engineering &amp; Technology (Autonomous)</span>
            <span>•</span>
            <span>Controller of Examinations</span>
            <span>•</span>
            <span className="font-mono">{examSession}</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white border border-zinc-300 hover:bg-zinc-50 font-bold text-zinc-700 transition-all cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleDownloadReport}
              disabled={isGeneratingPdf || filteredRows.length === 0}
              className="px-5 py-2 rounded-xl bg-[#120c7a] hover:bg-[#0e0a61] text-white font-extrabold flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
            >
              {reportFormat === "excel" ? (
                <FileSpreadsheet className="h-4 w-4 text-emerald-300" />
              ) : (
                <Download className="h-4 w-4 text-amber-300" />
              )}
              <span>
                {isGeneratingPdf
                  ? "Generating..."
                  : reportFormat === "excel"
                  ? "Download Master Audit Excel"
                  : "Download Master Audit PDF"}
              </span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}