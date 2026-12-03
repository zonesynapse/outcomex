import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import ExcelJS from "exceljs";
import {
  getEffectiveBankDetails,
  getScrutinySetsCount,
  numberToWordsIndian
} from "../components/ScrutinyRemunerationClaimModal";
import { formatDMY } from "../components/ScrutinyAppointmentAndAcceptanceModal";

/**
 * Universal Base64 image loader for Institutional Banner Logo
 * Handles local "/logo.png", remote mirrors, and canvas fallbacks safely
 */
export async function loadLogoBase64(url = "/logo.png") {
  if (!url) return null;
  if (typeof url === "string" && url.startsWith("data:")) return url;

  // 1. Try direct fetch and FileReader
  try {
    const resp = await fetch(url);
    if (resp.ok) {
      const blob = await resp.blob();
      const b64 = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
      if (b64 && typeof b64 === "string" && b64.startsWith("data:image")) {
        return b64;
      }
    }
  } catch (e) {
    // Continue to canvas fallback
  }

  // 2. Offscreen HTML Image + Canvas fallback
  if (typeof document !== "undefined") {
    try {
      const b64Canvas = await new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth || img.width || 800;
            canvas.height = img.naturalHeight || img.height || 100;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            resolve(canvas.toDataURL("image/png"));
          } catch (err) {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = url;
      });
      if (b64Canvas && b64Canvas.startsWith("data:image")) return b64Canvas;
    } catch (e) {
      // Continue to fallback URL
    }
  }

  // 3. Fallback to external mirrored logo if local fetch failed
  if (url === "/logo.png") {
    return loadLogoBase64("https://i.postimg.cc/QdgcKs7s/ckcet-logo.png");
  }

  return null;
}

/**
 * Parse and format any date format (YYYY-MM-DD, DD-MM-YYYY, Firestore Timestamp, ISO string, etc.)
 */
export function formatReportDate(raw) {
  if (!raw) return "—";
  if (typeof raw === "object" && raw.seconds) {
    return formatDMY(new Date(raw.seconds * 1000));
  }
  if (raw instanceof Date) {
    return formatDMY(raw);
  }
  const s = String(raw).trim();
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const parts = s.split("T")[0].split("-");
    if (parts.length === 3) return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  try {
    const d = new Date(s);
    if (!isNaN(d.getTime())) return formatDMY(d);
  } catch (e) {}
  return s;
}

/**
 * Normalize any date format into YYYY-MM-DD for accurate range comparisons
 */
export function toIsoDateString(raw) {
  if (!raw) return "";
  if (typeof raw === "object" && raw.seconds) {
    const d = new Date(raw.seconds * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  if (raw instanceof Date) {
    return `${raw.getFullYear()}-${String(raw.getMonth() + 1).padStart(2, "0")}-${String(raw.getDate()).padStart(2, "0")}`;
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 10);
  }
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("-");
    return `${yyyy}-${mm}-${dd}`;
  }
  try {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
  } catch (e) {}
  return "";
}

/**
 * Universal resolver to check if a scrutiny member has submitted their remuneration claim form
 * Matches COE Dashboard logic: checks claimSubmitted, claimStatus, claimSubmittedAt, claimBillData, or bankDetails
 */
export function isScrutinyClaimSubmitted(member) {
  if (!member) return false;
  const bank = getEffectiveBankDetails(member);
  return Boolean(
    member.claimSubmitted === true ||
    String(member.claimStatus || "").toUpperCase() === "SUBMITTED" ||
    String(member.claimStatus || "").toUpperCase() === "VERIFIED" ||
    String(member.claimStatus || "").toUpperCase() === "PASSED" ||
    String(member.claimStatus || "").toUpperCase() === "PAID" ||
    member.claimSubmittedAt ||
    member.claimDate ||
    member.claimGeneratedAt ||
    member.claimNo ||
    member.claimBillData?.accountNumber ||
    member.bankDetails?.accountNumber ||
    bank?.accountNumber
  );
}

/**
 * Universal resolver to check if a scrutiny member has accepted their appointment
 */
export function isScrutinyAcceptanceDone(member) {
  if (!member) return false;
  return Boolean(
    member.acceptanceSubmitted === true ||
    member.acceptanceSigned === true ||
    member.acceptanceDate ||
    member.acceptanceSubmittedAt ||
    member.signatureUrl
  );
}

/**
 * Compile detailed scrutiny member rows and metrics for the report
 */
export function compileScrutinyAuditData({
  members = [],
  assignments = [],
  scrutinyReports = [],
  filterDepartment = "all",
  filterDate = "all",
  filterStatus = "all",
  fromDate = "",
  toDate = ""
}) {
  const filteredMembers = members.filter((m) => {
    if (filterDepartment !== "all" && filterDepartment) {
      const dept = (m.department || m.memberDepartment || "").toLowerCase();
      if (!dept.includes(filterDepartment.toLowerCase())) return false;
    }
    if (filterDate !== "all" && filterDate) {
      const mDate = formatReportDate(m.scrutinyDate || m.claimDate || m.acceptanceDate);
      const targetDate = formatReportDate(filterDate);
      if (mDate !== targetDate) return false;
    }
    if (fromDate || toDate) {
      const mIso = toIsoDateString(
        m.scrutinyDate ||
        m.claimDate ||
        m.acceptanceDate ||
        m.claimSubmittedAt ||
        m.acceptanceSubmittedAt ||
        m.createdAt
      );
      if (!mIso) return false;
      if (fromDate && mIso < fromDate) return false;
      if (toDate && mIso > toDate) return false;
    }
    if (filterStatus === "completed") {
      const allocIds = Array.isArray(m.allocatedQpIds) ? m.allocatedQpIds : [];
      const hasCompleted = allocIds.some((id) =>
        scrutinyReports.some(
          (r) => r.assignmentId === id && (r.scrutinyMemberId === m.id || r.memberId === m.id) && r.status === "submitted"
        )
      );
      if (!hasCompleted) return false;
    }
    if (filterStatus === "claimed") {
      const isClaimed = isScrutinyClaimSubmitted(m);
      if (!isClaimed) return false;
    }
    return true;
  });

  let totalAllocatedCourses = 0;
  let totalSetsScrutinized = 0;
  let totalRemunerationSum = 0;
  let totalTaSum = 0;
  let totalGrandClaimSum = 0;

  const memberRows = filteredMembers.map((member, idx) => {
    const allocIds = Array.isArray(member.allocatedQpIds) ? member.allocatedQpIds : [];
    
    // Resolve visit date
    const visitDate = formatReportDate(
      member.scrutinyDate ||
      member.claimDate ||
      member.acceptanceDate ||
      member.claimSubmittedAt ||
      member.acceptanceSubmittedAt ||
      member.createdAt
    );

    // Member Personal / Academic Info
    const designation = member.designation || "Assistant Professor";
    const dept = member.memberDepartment || member.department || "Engineering";
    const affiliation = member.affiliation || "External Engineering College";
    const collegeCode = member.collegeCode ? `(${member.collegeCode}) ` : "";
    const contactInfo = [member.phone ? `Ph: ${member.phone}` : null, member.email].filter(Boolean).join(" | ");

    // Bank Details
    const bank = getEffectiveBankDetails(member);

    // Course Allocations & Sets Calculation
    const coursesDetail = allocIds.map((assId) => {
      const ass = assignments.find((a) => a.id === assId) || {
        id: assId,
        subjectCode: "COURSE",
        subjectTitle: "Allocated Question Paper",
        department: dept,
        regulation: "2021"
      };
      const report = scrutinyReports.find(
        (r) => r.assignmentId === assId && (r.scrutinyMemberId === member.id || r.memberId === member.id)
      ) || null;

      const setsCount = getScrutinySetsCount(ass, report, member); // 1 or 2
      const isCompleted = report?.status === "submitted";
      const setsLabel = setsCount === 2 ? "Both Sets (A & B)" : "Set A Only";

      return {
        ass,
        report,
        code: ass.subjectCode || "—",
        title: ass.subjectTitle || ass.subjectName || "—",
        deptReg: [ass.department, ass.regulation ? `R-${ass.regulation}` : ""].filter(Boolean).join(" / "),
        setterInfo: ass.setterName ? `${ass.setterName}${ass.setterCollege ? ` (${ass.setterCollege})` : ""}` : "Appointed Setter",
        setsCount,
        setsLabel,
        remuneration: setsCount * 350,
        isCompleted,
        status: isCompleted ? "Completed" : "Pending"
      };
    });

    const memberTotalSets = coursesDetail.reduce((sum, c) => sum + c.setsCount, 0);
    const memberRemuneration = memberTotalSets * 350;

    // Strict Mode-aware TA calculation:
    // Online mode: strictly 0 (TA not valid / not allowed)
    // Physical mode: if km > 100 => 500, if km > 0 and <= 100 => 350, if km = 0 => 0
    const isOnline = String(member.mode || "").toLowerCase() === "online";
    const kmNum = isOnline ? 0 : (Number(member.travelKm) || 0);
    const taAmount = isOnline ? 0 : (kmNum > 100 ? 500 : (kmNum > 0 ? 350 : 0));
    const memberTotalClaim = memberRemuneration + taAmount;

    totalAllocatedCourses += coursesDetail.length;
    totalSetsScrutinized += memberTotalSets;
    totalRemunerationSum += memberRemuneration;
    totalTaSum += taAmount;
    totalGrandClaimSum += memberTotalClaim;

    return {
      sNo: idx + 1,
      member,
      visitDate,
      name: member.name || "Scrutiny Member",
      designation,
      dept,
      affiliation: `${collegeCode}${affiliation}`,
      contactInfo,
      bank,
      coursesDetail,
      coursesCount: coursesDetail.length,
      totalSets: memberTotalSets,
      remuneration: memberRemuneration,
      travelKm: kmNum,
      taAmount,
      totalClaim: memberTotalClaim,
      claimSubmitted: isScrutinyClaimSubmitted(member),
      claimStatus: isScrutinyClaimSubmitted(member) ? "Claim Submitted" : "Pending Submission",
      acceptanceStatus: isScrutinyAcceptanceDone(member) ? "Signed & Accepted" : "Pending"
    };
  });

  return {
    filteredMembers,
    memberRows,
    metrics: {
      totalMembers: memberRows.length,
      totalCourses: totalAllocatedCourses,
      totalSets: totalSetsScrutinized,
      totalRemuneration: totalRemunerationSum,
      totalTa: totalTaSum,
      grandTotalClaim: totalGrandClaimSum,
      amountInWords: numberToWordsIndian(totalGrandClaimSum)
    }
  };
}

/**
 * Generate Master Confidential Scrutiny Board Audit Report in Professional PDF format
 */
export async function generateScrutinyMasterReportPdf({
  members = [],
  assignments = [],
  scrutinyReports = [],
  examSession = "NOV. / DEC. 2026",
  filterDepartment = "all",
  filterDate = "all",
  filterStatus = "all",
  fromDate = "",
  toDate = "",
  includeCourseBreakdown = true,
  includeBankDetails = true
}) {
  const auditData = compileScrutinyAuditData({
    members,
    assignments,
    scrutinyReports,
    filterDepartment,
    filterDate,
    filterStatus,
    fromDate,
    toDate
  });

  const { memberRows, metrics } = auditData;

  // Initialize jsPDF in Landscape A4 for wide financial and course table layout
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4"
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 297 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210 mm
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2; // 273 mm

  // Load Institutional Banner Logo (/logo.png)
  const logoBase64 = await loadLogoBase64("/logo.png");

  /**
   * Header Drawing Helper
   */
  const drawPageHeader = (pageNo, totalPagesPlaceholder = null) => {
    let curY = 8;

    if (logoBase64) {
      try {
        const logoWidth = 185;
        const logoHeight = 185 / (1206 / 127); // ~19.5 mm
        const logoX = (pageWidth - logoWidth) / 2;
        doc.addImage(logoBase64, "PNG", logoX, curY, logoWidth, logoHeight, undefined, "FAST");
        curY += logoHeight + 2;
      } catch (e) {
        curY += 6;
      }
    } else {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.setTextColor(18, 12, 122);
      doc.text("C.K. COLLEGE OF ENGINEERING & TECHNOLOGY (AUTONOMOUS)", pageWidth / 2, curY + 4, { align: "center" });
      curY += 9;
    }

    // Top border rule in institutional CKCET blue
    doc.setDrawColor(18, 12, 122);
    doc.setLineWidth(0.6);
    doc.line(marginX, curY, pageWidth - marginX, curY);
    curY += 4.5;

    // Subtitle block
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    doc.text("OFFICE OF THE CONTROLLER OF EXAMINATIONS", pageWidth / 2, curY, { align: "center" });
    curY += 4;

    doc.setFontSize(9);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(50, 50, 50);
    doc.text(`END SEMESTER THEORY EXAMINATIONS – ${String(examSession).toUpperCase()}`, pageWidth / 2, curY, { align: "center" });
    curY += 4.5;

    doc.setFontSize(10.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(18, 12, 122);
    doc.text(
      "QUESTION PAPER SCRUTINY BOARD: ATTENDANCE, COURSE ALLOCATION & CLAIM AUDIT REGISTER",
      pageWidth / 2,
      curY,
      { align: "center" }
    );
    curY += 4;

    return curY;
  };

  // Draw Page 1 Header
  let startY = drawPageHeader(1);

  // Executive Summary Chips / Meta Box
  const dateRangeLabel =
    fromDate && toDate
      ? `${formatReportDate(fromDate)} to ${formatReportDate(toDate)}`
      : fromDate
      ? `From ${formatReportDate(fromDate)}`
      : toDate
      ? `Up to ${formatReportDate(toDate)}`
      : "ALL DATES";

  autoTable(doc, {
    startY,
    theme: "plain",
    margin: { left: marginX, right: marginX },
    tableWidth: contentWidth,
    styles: { font: "helvetica", cellPadding: 2, textColor: [0, 0, 0] },
    body: [
      [
        {
          content: `Report Generation: ${formatDMY(new Date())} | Session: ${examSession} | Dept: ${filterDepartment.toUpperCase()} | Date Range: ${dateRangeLabel}`,
          styles: { fontStyle: "italic", fontSize: 8, textColor: [100, 100, 100], halign: "left" }
        },
        {
          content: `Total Members: ${metrics.totalMembers}  |  Courses: ${metrics.totalCourses}  |  Sets Inspected: ${metrics.totalSets}  |  Total Claim: Rs. ${metrics.totalRemuneration + metrics.totalTa}.00`,
          styles: { fontStyle: "bold", fontSize: 8.5, textColor: [18, 12, 122], halign: "right" }
        }
      ]
    ]
  });

  const summaryTableEnd = doc.lastAutoTable?.finalY || startY + 8;

  // ───────────────────────────────────────────────────────────────────────────
  // TABLE 1: MASTER SCRUTINY BOARD ATTENDANCE & REMUNERATION CLAIM REGISTER
  // ───────────────────────────────────────────────────────────────────────────
  const masterTableColumns = [
    { header: "S.No", dataKey: "sNo" },
    { header: "Date of Visit", dataKey: "visitDate" },
    { header: "Scrutiny Member Details", dataKey: "memberDetails" },
    { header: "Courses Scrutinized & Reg.", dataKey: "courses" },
    { header: "Sets", dataKey: "sets" },
    { header: "Remun. (Rs.)", dataKey: "remun" },
    { header: "TA (Rs.)", dataKey: "ta" },
    { header: "Total Claim (Rs.)", dataKey: "total" },
    ...(includeBankDetails ? [{ header: "Bank Remittance Details", dataKey: "bank" }] : []),
    { header: "Claim Status", dataKey: "status" }
  ];

  const masterTableRows = memberRows.map((m) => {
    // Format Courses column with code and title
    const coursesStr = m.coursesDetail
      .map((c, i) => `${i + 1}. [${c.code}] ${c.title} (${c.setsCount} Set${c.setsCount > 1 ? "s" : ""})`)
      .join("\n");

    const modeLabel = String(m.member.mode || "").toLowerCase() === "online" ? " [Online Mode]" : " [Physical Mode]";
    const memberDetailsStr = `${m.name}${modeLabel}\n${m.designation} - ${m.dept}\n${m.affiliation}${m.contactInfo ? `\n${m.contactInfo}` : ""}`;

    const bankStr = includeBankDetails
      ? m.bank.accountNumber
        ? `A/C: ${m.bank.accountNumber}\nIFSC: ${m.bank.ifscCode}\nBank: ${m.bank.bankName}\nBr: ${m.bank.branchName}`
        : "— (Details Pending)"
      : "";

    return {
      sNo: m.sNo,
      visitDate: m.visitDate,
      memberDetails: memberDetailsStr,
      courses: coursesStr || "— None Allocated —",
      sets: `${m.totalSets} Set${m.totalSets > 1 ? "s" : ""}\n(${m.coursesCount} Subj)`,
      remun: m.remuneration.toFixed(2),
      ta: m.taAmount.toFixed(2),
      total: m.totalClaim.toFixed(2),
      ...(includeBankDetails ? { bank: bankStr } : {}),
      status: m.claimStatus
    };
  });

  // Master autoTable
  autoTable(doc, {
    startY: summaryTableEnd + 2,
    head: [masterTableColumns.map((c) => c.header)],
    body: masterTableRows.map((row) => masterTableColumns.map((c) => row[c.dataKey])),
    theme: "grid",
    rowPageBreak: "avoid",
    showHead: "everyPage",
    showFoot: "lastPage",
    margin: { top: 14, bottom: 14, left: marginX, right: marginX },
    tableWidth: contentWidth,
    headStyles: {
      fillColor: [18, 12, 122],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8,
      halign: "center",
      valign: "middle",
      cellPadding: 2.5
    },
    styles: {
      font: "helvetica",
      fontSize: 7.5,
      textColor: [20, 20, 20],
      lineColor: [180, 180, 180],
      lineWidth: 0.15,
      cellPadding: 2,
      valign: "top"
    },
    columnStyles: {
      0: { cellWidth: 9, halign: "center" }, // S.No
      1: { cellWidth: 18, halign: "center" }, // Date of Visit
      2: { cellWidth: 48, halign: "left" }, // Member Details
      3: { cellWidth: includeBankDetails ? 64 : 96, halign: "left" }, // Courses
      4: { cellWidth: 17, halign: "center" }, // Sets
      5: { cellWidth: 19, halign: "right", fontStyle: "bold" }, // Remun
      6: { cellWidth: 14, halign: "right" }, // TA
      7: { cellWidth: 20, halign: "right", fontStyle: "bold", textColor: [18, 12, 122] }, // Total Claim
      ...(includeBankDetails
        ? {
            8: { cellWidth: 38, halign: "left", fontSize: 7 }, // Bank
            9: { cellWidth: 26, halign: "center", fontSize: 7 } // Status
          }
        : {
            8: { cellWidth: 32, halign: "center", fontSize: 7 } // Status
          })
    },
    alternateRowStyles: {
      fillColor: [248, 250, 254]
    },
    // Grand Total Row at bottom of table
    foot: [
      [
        { content: "GRAND TOTAL", colSpan: 4, styles: { halign: "right", fontStyle: "bold", fontSize: 8.5, fillColor: [235, 240, 252], textColor: [18, 12, 122] } },
        { content: `${metrics.totalSets} Sets`, styles: { halign: "center", fontStyle: "bold", fontSize: 8.5, fillColor: [235, 240, 252] } },
        { content: `${metrics.totalRemuneration.toFixed(2)}`, styles: { halign: "right", fontStyle: "bold", fontSize: 8.5, fillColor: [235, 240, 252] } },
        { content: `${metrics.totalTa.toFixed(2)}`, styles: { halign: "right", fontStyle: "bold", fontSize: 8.5, fillColor: [235, 240, 252] } },
        { content: `${metrics.grandTotalClaim.toFixed(2)}`, styles: { halign: "right", fontStyle: "bold", fontSize: 9, fillColor: [235, 240, 252], textColor: [18, 12, 122] } },
        ...(includeBankDetails
          ? [
              { content: `(Rupees ${metrics.amountInWords} ONLY)`, colSpan: 2, styles: { halign: "left", fontStyle: "italic", fontSize: 7.5, fillColor: [235, 240, 252] } }
            ]
          : [
              { content: `(Rupees ${metrics.amountInWords} ONLY)`, styles: { halign: "left", fontStyle: "italic", fontSize: 7.5, fillColor: [235, 240, 252] } }
            ])
      ]
    ],
    footStyles: {
      fillColor: [235, 240, 252],
      textColor: [0, 0, 0],
      fontStyle: "bold"
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TABLE 2: COURSE-BY-COURSE DETAILED INSPECTION AUDIT LOG (OPTIONAL)
  // ───────────────────────────────────────────────────────────────────────────
  if (includeCourseBreakdown) {
    doc.addPage("landscape");
    let cStartY = drawPageHeader(doc.internal.getNumberOfPages());

    // Sub-header for Course-wise register
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(18, 12, 122);
    doc.text(
      "ANNEXURE: COURSE-WISE QUESTION PAPER SCRUTINY & SETS ALLOCATION AUDIT LOG",
      pageWidth / 2,
      cStartY + 1,
      { align: "center" }
    );
    cStartY += 4.5;

    const courseTableColumns = [
      "Sl.",
      "Date",
      "Course Code",
      "Course Title",
      "Department & Reg.",
      "QP Setter Name & College",
      "Scrutiny Member (Auditor)",
      "Sets Inspected",
      "Sets",
      "Remun. (Rs.)",
      "Status"
    ];

    const courseTableRows = [];
    let sl = 1;
    memberRows.forEach((m) => {
      m.coursesDetail.forEach((c) => {
        courseTableRows.push([
          sl++,
          m.visitDate,
          c.code,
          c.title,
          c.deptReg || "—",
          c.setterInfo,
          `${m.name}\n${m.affiliation}`,
          c.setsLabel,
          c.setsCount,
          c.remuneration.toFixed(2),
          c.status
        ]);
      });
    });

    autoTable(doc, {
      startY: cStartY,
      head: [courseTableColumns],
      body: courseTableRows,
      theme: "grid",
      rowPageBreak: "avoid",
      showHead: "everyPage",
      margin: { top: 14, bottom: 14, left: marginX, right: marginX },
      tableWidth: contentWidth,
      headStyles: {
        fillColor: [40, 48, 80],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 7.5,
        halign: "center",
        valign: "middle",
        cellPadding: 2
      },
      styles: {
        font: "helvetica",
        fontSize: 7,
        textColor: [20, 20, 20],
        lineColor: [180, 180, 180],
        lineWidth: 0.15,
        cellPadding: 1.8,
        valign: "middle"
      },
      columnStyles: {
        0: { cellWidth: 7, halign: "center" }, // Sl
        1: { cellWidth: 16, halign: "center" }, // Date
        2: { cellWidth: 17, halign: "center", fontStyle: "bold" }, // Code
        3: { cellWidth: 46, halign: "left" }, // Title
        4: { cellWidth: 32, halign: "left" }, // Dept
        5: { cellWidth: 45, halign: "left" }, // Setter
        6: { cellWidth: 43, halign: "left" }, // Scrutiny Member
        7: { cellWidth: 25, halign: "center" }, // Sets Inspected
        8: { cellWidth: 8, halign: "center", fontStyle: "bold" }, // Sets count
        9: { cellWidth: 14, halign: "right", fontStyle: "bold" }, // Remun
        10: { cellWidth: 20, halign: "center" } // Status
      },
      alternateRowStyles: {
        fillColor: [248, 250, 254]
      }
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // OFFICIAL ATTESTATION & SIGNATURE BLOCK
  // ───────────────────────────────────────────────────────────────────────────
  const lastY = doc.lastAutoTable?.finalY || 160;
  let sigY = lastY + 12;

  // If near page bottom, append a new page for signatures
  if (sigY > pageHeight - 38) {
    doc.addPage("landscape");
    sigY = drawPageHeader(doc.internal.getNumberOfPages()) + 14;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(60, 60, 60);
  doc.text(
    `Certified that the above scrutiny members were duly appointed by the Office of the Controller of Examinations and have completed confidential inspection of all allocated question papers. Passed for payment of Grand Total Rs. ${metrics.grandTotalClaim.toFixed(2)} (${metrics.amountInWords} ONLY).`,
    marginX,
    sigY,
    { maxWidth: contentWidth }
  );

  sigY += 16;

  // 3 Signatures columns
  const sigColWidth = contentWidth / 3;

  const signatures = [
    { title: "Deputy Controller of Examination", sub: "Confidential Section" },
    { title: "Controller of Examination", sub: "C.K.C.E.T. (Autonomous)" },
    { title: "Principal", sub: "C.K.C.E.T. (Autonomous)" }
  ];

  signatures.forEach((sig, idx) => {
    const x = marginX + idx * sigColWidth + sigColWidth / 2;
    // Signature line
    doc.setDrawColor(120, 120, 120);
    doc.setLineWidth(0.3);
    doc.line(x - 32, sigY, x + 32, sigY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(0, 0, 0);
    doc.text(sig.title, x, sigY + 4, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(100, 100, 100);
    doc.text(sig.sub, x, sigY + 7.5, { align: "center" });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // PAGE NUMBERS & CONFIDENTIAL AUDIT FOOTER (All Pages)
  // ───────────────────────────────────────────────────────────────────────────
  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);

    // Left footer: Confidential tag
    doc.text(
      "CONFIDENTIAL & PRIVILEGED — Office of the Controller of Examinations, C.K. College of Engineering & Technology (Autonomous)",
      marginX,
      pageHeight - 5
    );

    // Right footer: Page count
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - marginX, pageHeight - 5, { align: "right" });
  }

  doc.setProperties({
    title: `Scrutiny_Board_Audit_Report_${String(examSession).replace(/[^a-zA-Z0-9]/g, "_")}`,
    subject: "Question Paper Scrutiny Board Attendance, Course Allocation & Remuneration Audit Register",
    author: "Office of the Controller of Examinations - CKCET Autonomous",
    keywords: "Scrutiny, COE, Autonomous, Examination, Remuneration, Audit",
    creator: "CKCET COE ERP"
  });

  return doc;
}

/**
 * Export Question Paper Scrutiny Board Claim & Audit Register to Excel (.xlsx)
 * Styled with /logo.png banner, colorful headers, AutoFilter, zebra rows, and Grand Total.
 */
export async function exportScrutinyMasterReportExcel({
  members = [],
  assignments = [],
  scrutinyReports = [],
  examSession = "NOV. / DEC. 2026",
  filterDepartment = "all",
  filterDate = "all",
  filterStatus = "all",
  fromDate = "",
  toDate = "",
  includeCourseBreakdown = true,
  includeBankDetails = true
}) {
  const { memberRows, metrics } = compileScrutinyAuditData({
    members,
    assignments,
    scrutinyReports,
    filterDepartment,
    filterDate,
    filterStatus,
    fromDate,
    toDate
  });

  const dateRangeLabel =
    fromDate && toDate
      ? `${formatReportDate(fromDate)} to ${formatReportDate(toDate)}`
      : fromDate
      ? `From ${formatReportDate(fromDate)}`
      : toDate
      ? `Up to ${formatReportDate(toDate)}`
      : "ALL DATES";

  const summaryHeader = [
    "S.No",
    "Date Attended",
    "Scrutiny Member Name",
    "Mode",
    "Designation",
    "Department",
    "College / Affiliation",
    "Contact Info",
    "Courses Scrutinized",
    "Total Courses",
    "Total Sets",
    "Remuneration (₹)",
    "TA (₹)",
    "Total Claim (₹)",
    ...(includeBankDetails
      ? ["Account Holder", "Account Number", "IFSC Code", "Bank Name", "Branch Name", "Account Type"]
      : []),
    "Claim Status",
    "Acceptance Status"
  ];

  const colWidths = [
    7, 14, 24, 10, 20, 22, 28, 26, 46, 12, 10, 16, 12, 17,
    ...(includeBankDetails ? [22, 19, 14, 20, 20, 14] : []),
    16, 16
  ];
  const totalCols = summaryHeader.length;
  const headerRowIdx = 8;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CKCET Autonomous ERP";
  workbook.lastModifiedBy = "Office of the Controller of Examinations";
  workbook.created = new Date();
  workbook.modified = new Date();

  const ws1 = workbook.addWorksheet("Scrutiny_Claim_Report", {
    views: [
      {
        state: "frozen",
        xSplit: 0,
        ySplit: headerRowIdx,
        activeCell: `A${headerRowIdx + 1}`,
        showGridLines: true
      }
    ],
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0
    }
  });

  const logoBase64 = await loadLogoBase64("/logo.png");

  const addLogoAndBanner = (ws, widths, titleText) => {
    const cols = widths.length;
    ws.getRow(1).height = 22;
    ws.getRow(2).height = 22;
    ws.getRow(3).height = 18;
    for (let r = 1; r <= 3; r++) {
      for (let c = 1; c <= cols; c++) {
        ws.getCell(r, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } };
      }
    }

    const pxPerChar = 7.8;
    const totalSheetWidthPx = widths.reduce((sum, w) => sum + w * pxPerChar, 0);
    const logoImgWidth = 550;
    const logoImgHeight = 58;
    const targetStartPx = Math.max(0, (totalSheetWidthPx - logoImgWidth) / 2);
    let accumPx = 0;
    let startColIndex = 0;
    for (let c = 0; c < widths.length; c++) {
      const colPx = widths[c] * pxPerChar;
      if (accumPx + colPx >= targetStartPx) {
        startColIndex = c + (targetStartPx - accumPx) / colPx;
        break;
      }
      accumPx += colPx;
    }

    if (logoBase64) {
      const imageId = workbook.addImage({ base64: logoBase64, extension: "png" });
      ws.addImage(imageId, {
        tl: { col: startColIndex, row: 0.1 },
        ext: { width: logoImgWidth, height: logoImgHeight }
      });
    } else {
      ws.mergeCells(1, 1, 1, cols);
      const fallbackCell = ws.getCell(1, 1);
      fallbackCell.value = "C.K. COLLEGE OF ENGINEERING & TECHNOLOGY (AUTONOMOUS), CUDDALORE";
      fallbackCell.font = { name: "Segoe UI", size: 13, bold: true, color: { argb: "FF120C7A" } };
      fallbackCell.alignment = { horizontal: "center", vertical: "middle" };
    }

    ws.getRow(4).height = 28;
    ws.mergeCells(4, 1, 4, cols);
    const titleCell = ws.getCell(4, 1);
    titleCell.value = titleText;
    titleCell.font = { name: "Segoe UI", size: 11.5, bold: true, color: { argb: "FFFFFFFF" } };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF120C7A" } };
  };

  addLogoAndBanner(
    ws1,
    colWidths,
    "OFFICE OF THE CONTROLLER OF EXAMINATIONS — QP SCRUTINY BOARD CLAIM & AUDIT REGISTER"
  );

  // ── Rows 5–6: Metadata Summary Strip ──
  ws1.getRow(5).height = 20;
  ws1.getRow(6).height = 20;
  const applyMeta = (rowNum, blocks) => {
    blocks.forEach(({ sCol, eCol, text, highlight }) => {
      if (eCol > sCol) ws1.mergeCells(rowNum, sCol, rowNum, eCol);
      const cell = ws1.getCell(rowNum, sCol);
      cell.value = text;
      cell.font = {
        name: "Segoe UI",
        size: 9.5,
        bold: true,
        color: { argb: highlight ? "FF065F46" : "FF1E293B" }
      };
      cell.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
      for (let c = sCol; c <= eCol; c++) {
        ws1.getCell(rowNum, c).fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: highlight ? "FFECFDF5" : "FFF1F5F9" }
        };
        ws1.getCell(rowNum, c).border = {
          top: { style: "thin", color: { argb: "FFCBD5E1" } },
          bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
          left: c === 1 ? { style: "thin", color: { argb: "FFCBD5E1" } } : undefined,
          right: c === totalCols ? { style: "thin", color: { argb: "FFCBD5E1" } } : undefined
        };
      }
    });
  };

  const midSplit = Math.floor(totalCols / 3);
  const midSplit2 = Math.floor((totalCols * 2) / 3);
  applyMeta(5, [
    { sCol: 1, eCol: midSplit, text: `Exam Session: ${examSession}` },
    { sCol: midSplit + 1, eCol: midSplit2, text: `Department: ${String(filterDepartment || "ALL").toUpperCase()}` },
    { sCol: midSplit2 + 1, eCol: totalCols, text: `Date Range: ${dateRangeLabel}` }
  ]);
  applyMeta(6, [
    { sCol: 1, eCol: midSplit, text: `Generated On: ${formatDMY(new Date())}` },
    { sCol: midSplit + 1, eCol: midSplit2, text: `Members: ${metrics.totalMembers}  |  Courses: ${metrics.totalCourses}  |  Sets: ${metrics.totalSets}` },
    { sCol: midSplit2 + 1, eCol: totalCols, text: `Grand Total Claim: ₹${metrics.grandTotalClaim.toLocaleString("en-IN")}.00`, highlight: true }
  ]);

  ws1.getRow(7).height = 8;

  // ── Row 8: Colorful Headers ──
  const hdrRow = ws1.getRow(headerRowIdx);
  hdrRow.height = 28;
  summaryHeader.forEach((h, idx) => {
    const colNum = idx + 1;
    const cell = hdrRow.getCell(colNum);
    cell.value = h;
    cell.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };

    let bg = "FF1E293B"; // Slate 800
    if (colNum >= 12 && colNum <= 14) bg = "FF065F46"; // Deep Emerald (Remun, TA, Total Claim)
    else if (includeBankDetails && colNum >= 15 && colNum <= 20) bg = "FF312E81"; // Deep Indigo (Bank)
    else if (colNum > (includeBankDetails ? 20 : 14)) bg = "FF1E3A8A"; // Deep Blue (Statuses)

    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
    cell.border = {
      top: { style: "thin", color: { argb: "FF475569" } },
      left: { style: "thin", color: { argb: "FF475569" } },
      bottom: { style: "medium", color: { argb: "FF0F172A" } },
      right: { style: "thin", color: { argb: "FF475569" } }
    };
  });

  // ── Data Rows ──
  memberRows.forEach((m, i) => {
    const row = ws1.getRow(headerRowIdx + 1 + i);
    row.height = 24;
    const isEven = i % 2 === 0;
    const rowBg = isEven ? "FFFFFFFF" : "FFF8FAFC";

    const modeStr = String(m.member?.mode || "").toLowerCase() === "online" ? "Online" : "Physical";
    const coursesStr = m.coursesDetail
      .map((c, idx) => `${idx + 1}. [${c.code}] ${c.title} (${c.setsCount} Set${c.setsCount > 1 ? "s" : ""})`)
      .join(" | ");

    const values = [
      m.sNo,
      m.visitDate,
      m.name,
      modeStr,
      m.designation,
      m.dept,
      m.affiliation,
      m.contactInfo || "—",
      coursesStr || "—",
      m.coursesCount,
      m.totalSets,
      m.remuneration,
      m.taAmount,
      m.totalClaim,
      ...(includeBankDetails
        ? [
            m.bank.accHolderName || m.name,
            m.bank.accountNumber || "—",
            m.bank.ifscCode || "—",
            m.bank.bankName || "—",
            m.bank.branchName || "—",
            m.bank.accountType || "Savings (SB)"
          ]
        : []),
      m.claimStatus,
      m.acceptanceStatus
    ];

    values.forEach((val, idx) => {
      const colNum = idx + 1;
      const cell = row.getCell(colNum);
      cell.value = val;
      cell.font = {
        name: "Segoe UI",
        size: 9.5,
        bold: colNum === 3 || colNum === 14 || (includeBankDetails && (colNum === 16 || colNum === 17)),
        color: { argb: colNum === 14 ? "FF065F46" : "FF1E293B" }
      };

      if (colNum >= 12 && colNum <= 14) {
        cell.numFmt = "#,##0.00";
        cell.alignment = { horizontal: "right", vertical: "middle" };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: colNum === 14 ? (isEven ? "FFF0FDF4" : "FFDCFCE7") : rowBg }
        };
      } else if (colNum === 1 || colNum === 2 || colNum === 4 || colNum === 10 || colNum === 11) {
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: rowBg } };
      } else {
        cell.alignment = { horizontal: "left", vertical: "middle" };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: rowBg } };
      }

      cell.border = {
        top: { style: "thin", color: { argb: "FFE2E8F0" } },
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        left: { style: "thin", color: { argb: "FFE2E8F0" } },
        right: { style: "thin", color: { argb: "FFE2E8F0" } }
      };
    });
  });

  // ── Grand Total Row ──
  const totalRowIdx = headerRowIdx + 1 + memberRows.length;
  const totalRow = ws1.getRow(totalRowIdx);
  totalRow.height = 26;

  ws1.mergeCells(totalRowIdx, 1, totalRowIdx, 9);
  const gLbl = totalRow.getCell(1);
  gLbl.value = `GRAND TOTAL (${memberRows.length} MEMBERS)`;
  gLbl.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
  gLbl.alignment = { horizontal: "right", vertical: "middle" };
  for (let c = 1; c <= 9; c++) {
    totalRow.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
  }

  [
    { col: 10, val: metrics.totalCourses, fmt: null, align: "center", bg: "FF1E1B4B" },
    { col: 11, val: metrics.totalSets, fmt: null, align: "center", bg: "FF1E1B4B" },
    { col: 12, val: metrics.totalRemuneration, fmt: "#,##0.00", align: "right", bg: "FF1E1B4B" },
    { col: 13, val: metrics.totalTa, fmt: "#,##0.00", align: "right", bg: "FF1E1B4B" },
    { col: 14, val: metrics.grandTotalClaim, fmt: "#,##0.00", align: "right", bg: "FF047857" }
  ].forEach(({ col, val, fmt, align, bg }) => {
    const cell = totalRow.getCell(col);
    cell.value = val;
    if (fmt) cell.numFmt = fmt;
    cell.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: align, vertical: "middle" };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
  });

  ws1.mergeCells(totalRowIdx, 15, totalRowIdx, totalCols);
  const gWords = totalRow.getCell(15);
  gWords.value = `(Rupees ${metrics.amountInWords.toUpperCase()} ONLY)`;
  gWords.font = { name: "Segoe UI", size: 9.5, italic: true, bold: true, color: { argb: "FFFFFFFF" } };
  gWords.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
  for (let c = 15; c <= totalCols; c++) {
    totalRow.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E1B4B" } };
  }

  for (let c = 1; c <= totalCols; c++) {
    totalRow.getCell(c).border = {
      top: { style: "medium", color: { argb: "FFCBD5E1" } },
      bottom: { style: "double", color: { argb: "FF000000" } },
      left: { style: "thin", color: { argb: "FF334155" } },
      right: { style: "thin", color: { argb: "FF334155" } }
    };
  }

  // Footer note
  const footerIdx = totalRowIdx + 2;
  ws1.getRow(footerIdx).height = 18;
  ws1.mergeCells(footerIdx, 1, footerIdx, totalCols);
  const fCell = ws1.getCell(footerIdx, 1);
  fCell.value = `* CONFIDENTIAL RECORD • Office of the Controller of Examinations, C.K. College of Engineering & Technology (Autonomous) • Generated on ${formatDMY(new Date())}`;
  fCell.font = { name: "Segoe UI", size: 8.5, italic: true, color: { argb: "FF64748B" } };

  // Enable Excel Auto-Filter
  ws1.autoFilter = {
    from: { row: headerRowIdx, column: 1 },
    to: { row: headerRowIdx, column: totalCols }
  };
  colWidths.forEach((w, idx) => { ws1.getColumn(idx + 1).width = w; });

  // ── Sheet 2: Course-Wise Annexure ──
  if (includeCourseBreakdown) {
    const cHeaders = [
      "Sl.No",
      "Date",
      "Course Code",
      "Course Title",
      "Department & Reg.",
      "QP Setter Name & College",
      "Scrutiny Member",
      "Sets Inspected",
      "Sets",
      "Remuneration (₹)",
      "Status"
    ];
    const cWidths = [7, 13, 13, 32, 26, 30, 30, 18, 8, 16, 14];
    const ws2 = workbook.addWorksheet("Course_Wise_Annexure", {
      views: [{ state: "frozen", xSplit: 0, ySplit: 6, activeCell: "A7", showGridLines: true }],
      pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });

    addLogoAndBanner(ws2, cWidths, "ANNEXURE: COURSE-WISE SCRUTINY ALLOCATION & REMUNERATION BREAKDOWN");
    ws2.getRow(5).height = 8;

    const cHdrRow = ws2.getRow(6);
    cHdrRow.height = 26;
    cHeaders.forEach((h, idx) => {
      const cell = cHdrRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: idx + 1 === 10 ? "FF065F46" : "FF1E293B" }
      };
      cell.border = {
        top: { style: "thin", color: { argb: "FF475569" } },
        left: { style: "thin", color: { argb: "FF475569" } },
        bottom: { style: "medium", color: { argb: "FF0F172A" } },
        right: { style: "thin", color: { argb: "FF475569" } }
      };
    });

    let sl = 1;
    let rIdx = 7;
    memberRows.forEach((m) => {
      m.coursesDetail.forEach((c) => {
        const row = ws2.getRow(rIdx);
        row.height = 21;
        const isEven = sl % 2 === 0;
        const bg = isEven ? "FFFFFFFF" : "FFF8FAFC";
        const vals = [
          sl++,
          m.visitDate,
          c.code,
          c.title,
          c.deptReg || "—",
          c.setterInfo,
          `${m.name} (${m.affiliation})`,
          c.setsLabel,
          c.setsCount,
          c.remuneration,
          c.status
        ];
        vals.forEach((v, idx) => {
          const colNum = idx + 1;
          const cell = row.getCell(colNum);
          cell.value = v;
          cell.font = { name: "Segoe UI", size: 9.5, bold: colNum === 3 || colNum === 10, color: { argb: colNum === 10 ? "FF065F46" : "FF1E293B" } };
          if (colNum === 10) {
            cell.numFmt = "#,##0.00";
            cell.alignment = { horizontal: "right", vertical: "middle" };
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: isEven ? "FFF0FDF4" : "FFDCFCE7" } };
          } else if (colNum === 1 || colNum === 2 || colNum === 9 || colNum === 11) {
            cell.alignment = { horizontal: "center", vertical: "middle" };
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
          } else {
            cell.alignment = { horizontal: "left", vertical: "middle" };
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
          }
          cell.border = {
            top: { style: "thin", color: { argb: "FFE2E8F0" } },
            bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
            left: { style: "thin", color: { argb: "FFE2E8F0" } },
            right: { style: "thin", color: { argb: "FFE2E8F0" } }
          };
        });
        rIdx++;
      });
    });

    ws2.autoFilter = {
      from: { row: 6, column: 1 },
      to: { row: 6, column: cHeaders.length }
    };
    cWidths.forEach((w, idx) => { ws2.getColumn(idx + 1).width = w; });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const cleanSession = String(examSession || "NOV_2026").replace(/[^a-zA-Z0-9]/g, "_");
  const dateSuffix = fromDate || toDate ? `_${fromDate || "START"}_to_${toDate || "END"}` : "";
  a.download = `Scrutiny_Board_Audit_Report_${cleanSession}${dateSuffix}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}