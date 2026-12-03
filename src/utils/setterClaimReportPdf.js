import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import ExcelJS from "exceljs";
import { formatDMY } from "../components/ScrutinyAppointmentAndAcceptanceModal";
import {
  loadLogoBase64,
  formatReportDate,
  toIsoDateString
} from "./scrutinyMasterReportPdf";
import { numberToWordsIndian } from "../components/ScrutinyRemunerationClaimModal";

/**
 * Determine whether an external setter assignment has a submitted claim bill.
 */
export function hasSetterClaimSubmitted(ass) {
  if (!ass || !ass.claimBillData) return false;
  const c = ass.claimBillData;
  return Boolean(
    c.accountNumber ||
    c.bankName ||
    c.ifscCode ||
    c.remunerationAmount ||
    c.submissionDate
  );
}

/**
 * Compile and filter external setter claim rows for preview & PDF generation.
 */
export function compileSetterClaimData({
  assignments = [],
  filterDepartment = "all",
  fromDate = "",
  toDate = ""
}) {
  const claimedAssignments = assignments.filter((ass) => {
    if (!hasSetterClaimSubmitted(ass)) return false;

    if (filterDepartment && filterDepartment !== "all") {
      const dept = (ass.deptDisplay || ass.department || "").toLowerCase();
      if (!dept.includes(filterDepartment.toLowerCase())) return false;
    }

    if (fromDate || toDate) {
      const mIso = toIsoDateString(
        ass.paperSubmittedAt ||
        ass.submittedAt ||
        ass.claimBillData?.submissionDate ||
        ass.updatedAt
      );
      if (!mIso) return false;
      if (fromDate && mIso < fromDate) return false;
      if (toDate && mIso > toDate) return false;
    }

    return true;
  });

  let totalSets = 0;
  let grandTotalRemuneration = 0;
  const uniqueSetterKeys = new Set();

  const rows = claimedAssignments.map((ass, idx) => {
    const c = ass.claimBillData || {};
    const numSets = Number(c.numSets || ass.numSets) || 1;
    const remuneration = Number(c.remunerationAmount) || (numSets === 2 ? 3000 : 2000);

    totalSets += numSets;
    grandTotalRemuneration += remuneration;

    const setterName = c.setterName || ass.setterName || "External Setter";
    const email = c.emailId || ass.setterEmail || "";
    const mobile = c.mobileNumber || ass.setterPhone || "";
    const designation = c.designation || "Professor";
    const college = c.departmentInstitution || ass.setterCollege || "External Institution";

    uniqueSetterKeys.add((email || setterName).toLowerCase().trim());

    const rawDate =
      ass.paperSubmittedAt ||
      ass.submittedAt ||
      c.submissionDate ||
      ass.updatedAt;
    const submissionDate = formatReportDate(rawDate);

    return {
      sNo: idx + 1,
      assignment: ass,
      submissionDate,
      subjectCode: c.subjectCode || ass.subjectCode || "—",
      subjectTitle: c.subjectTitle || ass.subjectTitle || "—",
      department: ass.deptDisplay || ass.department || "—",
      batch: ass.batch || "—",
      regulation: ass.regulation || "—",
      setterName,
      designation,
      college,
      mobile,
      email,
      numSets,
      remuneration,
      bank: {
        accHolderName: c.accHolderName || setterName,
        bankName: c.bankName || "—",
        branchName: c.branchName || "—",
        accountNumber: c.accountNumber || "—",
        ifscCode: (c.ifscCode || "—").toUpperCase(),
        accountType: c.accountType || "Savings (SB)"
      }
    };
  });

  return {
    rows,
    metrics: {
      totalClaims: rows.length,
      uniqueSetters: uniqueSetterKeys.size,
      totalSets,
      grandTotalRemuneration,
      amountInWords: numberToWordsIndian(grandTotalRemuneration)
    }
  };
}

/**
 * Generate Official Landscape A4 PDF for External Question Paper Setter Claim Report.
 */
export async function generateSetterClaimReportPdf({
  assignments = [],
  examSession = "NOV. / DEC. 2026",
  filterDepartment = "all",
  fromDate = "",
  toDate = ""
}) {
  const { rows, metrics } = compileSetterClaimData({
    assignments,
    filterDepartment,
    fromDate,
    toDate
  });

  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4"
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 297 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210 mm
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2; // 273 mm

  const logoBase64 = await loadLogoBase64("/logo.png");

  const drawPageHeader = () => {
    let curY = 8;

    if (logoBase64) {
      try {
        const bannerW = 148;
        const bannerH = 17.5;
        doc.addImage(logoBase64, "PNG", (pageWidth - bannerW) / 2, curY, bannerW, bannerH);
        curY += bannerH + 2;
      } catch (e) {
        curY += 12;
      }
    } else {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      doc.setTextColor(18, 12, 122);
      doc.text("C.K. COLLEGE OF ENGINEERING AND TECHNOLOGY (AUTONOMOUS)", pageWidth / 2, curY + 5, { align: "center" });
      curY += 11;
    }

    doc.setDrawColor(18, 12, 122);
    doc.setLineWidth(0.6);
    doc.line(marginX, curY, pageWidth - marginX, curY);
    curY += 4.5;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(0, 0, 0);
    doc.text("OFFICE OF THE CONTROLLER OF EXAMINATIONS", pageWidth / 2, curY, { align: "center" });
    curY += 4.2;

    doc.setFontSize(9.5);
    doc.setTextColor(40, 40, 40);
    doc.text(`END SEMESTER EXAMINATIONS — ${String(examSession).toUpperCase()}`, pageWidth / 2, curY, { align: "center" });
    curY += 4.5;

    doc.setFontSize(10);
    doc.setTextColor(18, 12, 122);
    doc.text("EXTERNAL QUESTION PAPER SETTER REMUNERATION CLAIM AUDIT REGISTER", pageWidth / 2, curY, { align: "center" });
    curY += 3;

    return curY;
  };

  const startY = drawPageHeader();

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
          content: `Claims: ${metrics.totalClaims}  |  Setters: ${metrics.uniqueSetters}  |  Total Sets: ${metrics.totalSets}  |  Total Claim: Rs. ${metrics.grandTotalRemuneration.toFixed(2)}`,
          styles: { fontStyle: "bold", fontSize: 8.5, textColor: [18, 12, 122], halign: "right" }
        }
      ]
    ]
  });

  const summaryTableEnd = doc.lastAutoTable?.finalY || startY + 8;

  const columns = [
    { header: "S.No", dataKey: "sNo" },
    { header: "Submitted Date", dataKey: "submissionDate" },
    { header: "Course Code, Title & Dept", dataKey: "course" },
    { header: "External Paper Setter Details", dataKey: "setter" },
    { header: "Sets", dataKey: "sets" },
    { header: "Remun. (Rs.)", dataKey: "remun" },
    { header: "Bank Remittance Details (NEFT / RTGS)", dataKey: "bank" }
  ];

  const tableBody = rows.map((r) => {
    const courseStr = `[${r.subjectCode}] ${r.subjectTitle}\n${r.department}\nBatch: ${r.batch} | R-${r.regulation}`;
    const contactParts = [r.mobile ? `Ph: ${r.mobile}` : null, r.email].filter(Boolean).join(" | ");
    const setterStr = `${r.setterName}\n${r.designation}\n${r.college}${contactParts ? `\n${contactParts}` : ""}`;
    const bankStr = `Holder: ${r.bank.accHolderName}\nA/C: ${r.bank.accountNumber}\nIFSC: ${r.bank.ifscCode}\nBank: ${r.bank.bankName} (${r.bank.accountType})\nBr: ${r.bank.branchName}`;

    return {
      sNo: r.sNo,
      submissionDate: r.submissionDate,
      course: courseStr,
      setter: setterStr,
      sets: `${r.numSets} Set${r.numSets > 1 ? "s" : ""}`,
      remun: r.remuneration.toFixed(2),
      bank: bankStr
    };
  });

  const tableFoot = [
    [
      { content: "", styles: { fillColor: [238, 242, 255] } },
      { content: "", styles: { fillColor: [238, 242, 255] } },
      { content: "", styles: { fillColor: [238, 242, 255] } },
      {
        content: "GRAND TOTAL",
        styles: { halign: "right", fontStyle: "bold", fillColor: [238, 242, 255], textColor: [18, 12, 122], fontSize: 8.5 }
      },
      {
        content: `${metrics.totalSets} Sets`,
        styles: { halign: "center", fontStyle: "bold", fillColor: [238, 242, 255], textColor: [0, 0, 0], fontSize: 8 }
      },
      {
        content: metrics.grandTotalRemuneration.toFixed(2),
        styles: { halign: "right", fontStyle: "bold", fillColor: [238, 242, 255], textColor: [18, 12, 122], fontSize: 9 }
      },
      {
        content: `(Rupees ${metrics.amountInWords.toUpperCase()} ONLY)`,
        styles: { halign: "left", fontStyle: "italic", fillColor: [238, 242, 255], textColor: [60, 60, 60], fontSize: 7.5 }
      }
    ]
  ];

  autoTable(doc, {
    startY: summaryTableEnd + 2,
    columns,
    body: tableBody,
    foot: tableFoot,
    showFoot: "lastPage",
    theme: "grid",
    rowPageBreak: "avoid",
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
      0: { cellWidth: 10, halign: "center" }, // S.No
      1: { cellWidth: 22, halign: "center" }, // Date
      2: { cellWidth: 64, halign: "left" }, // Course
      3: { cellWidth: 64, halign: "left" }, // Setter
      4: { cellWidth: 16, halign: "center", fontStyle: "bold" }, // Sets
      5: { cellWidth: 24, halign: "right", fontStyle: "bold", textColor: [18, 12, 122] }, // Remun
      6: { cellWidth: 73, halign: "left", fontSize: 7 } // Bank
    },
    alternateRowStyles: {
      fillColor: [249, 250, 252]
    }
  });

  // Official Attestation & 3-Column Signature Block
  const lastY = doc.lastAutoTable?.finalY || 160;
  let sigY = lastY + 12;

  if (sigY > pageHeight - 38) {
    doc.addPage("landscape");
    sigY = drawPageHeader() + 14;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(60, 60, 60);
  doc.text(
    `Certified that the above external question paper setters were duly appointed by the Office of the Controller of Examinations and have submitted their question papers along with verified bank remittance details. Passed for payment of Grand Total Rs. ${metrics.grandTotalRemuneration.toFixed(2)} (${metrics.amountInWords} ONLY).`,
    marginX,
    sigY,
    { maxWidth: contentWidth }
  );

  sigY += 16;

  const sigColWidth = contentWidth / 3;
  const signatures = [
    { title: "Deputy Controller of Examination", sub: "Confidential Section" },
    { title: "Controller of Examination", sub: "C.K.C.E.T. (Autonomous)" },
    { title: "Principal", sub: "C.K.C.E.T. (Autonomous)" }
  ];

  signatures.forEach((sig, idx) => {
    const x = marginX + idx * sigColWidth + sigColWidth / 2;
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

  // Page numbers & confidential footer
  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.text(
      "CONFIDENTIAL & PRIVILEGED — Office of the Controller of Examinations, C.K. College of Engineering & Technology (Autonomous)",
      marginX,
      pageHeight - 6
    );
    doc.text(
      `Page ${i} of ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 6,
      { align: "right" }
    );
  }

  return doc;
}

/**
 * Export External Question Paper Setter Claim Report to Excel (.xlsx)
 * Styled with /logo.png banner, colorful headers, AutoFilter, zebra rows, and Grand Total.
 */
export async function exportSetterClaimReportExcel({
  assignments = [],
  examSession = "NOV. / DEC. 2026",
  filterDepartment = "all",
  fromDate = "",
  toDate = ""
}) {
  const { rows, metrics } = compileSetterClaimData({
    assignments,
    filterDepartment,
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

  const headers = [
    "S.No",
    "Submitted Date",
    "Subject Code",
    "Subject Title",
    "Department",
    "Batch",
    "Regulation",
    "External Setter Name",
    "Designation",
    "College / Institution",
    "Mobile",
    "Email",
    "Sets",
    "Remuneration (₹)",
    "Account Holder Name",
    "Account Number",
    "IFSC Code",
    "Bank Name",
    "Branch Name",
    "Account Type"
  ];

  const colWidths = [
    7, 14, 13, 32, 26, 12, 11, 24, 18, 28, 14, 26, 8, 17, 24, 20, 14, 22, 22, 14
  ];
  const totalCols = headers.length;
  const headerRowIdx = 8;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CKCET Autonomous ERP";
  workbook.lastModifiedBy = "Office of the Controller of Examinations";
  workbook.created = new Date();
  workbook.modified = new Date();

  const worksheet = workbook.addWorksheet("Setter_Claim_Report", {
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

  // ── Rows 1–3: Centered /logo.png Banner ──
  worksheet.getRow(1).height = 22;
  worksheet.getRow(2).height = 22;
  worksheet.getRow(3).height = 18;
  for (let r = 1; r <= 3; r++) {
    for (let c = 1; c <= totalCols; c++) {
      worksheet.getCell(r, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } };
    }
  }

  const pxPerChar = 7.8;
  const totalSheetWidthPx = colWidths.reduce((sum, w) => sum + w * pxPerChar, 0);
  const logoImgWidth = 550;
  const logoImgHeight = 58;
  const targetStartPx = Math.max(0, (totalSheetWidthPx - logoImgWidth) / 2);
  let accumPx = 0;
  let startColIndex = 0;
  for (let c = 0; c < colWidths.length; c++) {
    const colPx = colWidths[c] * pxPerChar;
    if (accumPx + colPx >= targetStartPx) {
      startColIndex = c + (targetStartPx - accumPx) / colPx;
      break;
    }
    accumPx += colPx;
  }

  const logoBase64 = await loadLogoBase64("/logo.png");
  if (logoBase64) {
    const imageId = workbook.addImage({ base64: logoBase64, extension: "png" });
    worksheet.addImage(imageId, {
      tl: { col: startColIndex, row: 0.1 },
      ext: { width: logoImgWidth, height: logoImgHeight }
    });
  } else {
    worksheet.mergeCells(1, 1, 1, totalCols);
    const fallbackCell = worksheet.getCell(1, 1);
    fallbackCell.value = "C.K. COLLEGE OF ENGINEERING & TECHNOLOGY (AUTONOMOUS), CUDDALORE";
    fallbackCell.font = { name: "Segoe UI", size: 13, bold: true, color: { argb: "FF120C7A" } };
    fallbackCell.alignment = { horizontal: "center", vertical: "middle" };
  }

  // ── Row 4: Executive Title Bar ──
  worksheet.getRow(4).height = 28;
  worksheet.mergeCells(4, 1, 4, totalCols);
  const titleCell = worksheet.getCell(4, 1);
  titleCell.value = "OFFICE OF THE CONTROLLER OF EXAMINATIONS — EXTERNAL QP SETTER REMUNERATION CLAIM REGISTER";
  titleCell.font = { name: "Segoe UI", size: 11.5, bold: true, color: { argb: "FFFFFFFF" } };
  titleCell.alignment = { horizontal: "center", vertical: "middle" };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF120C7A" } };

  // ── Rows 5–6: Metadata Summary Strip ──
  worksheet.getRow(5).height = 20;
  worksheet.getRow(6).height = 20;
  const applyMetaBlock = (rowNum, blocks) => {
    blocks.forEach(({ sCol, eCol, text, highlight }) => {
      if (eCol > sCol) worksheet.mergeCells(rowNum, sCol, rowNum, eCol);
      const cell = worksheet.getCell(rowNum, sCol);
      cell.value = text;
      cell.font = {
        name: "Segoe UI",
        size: 9.5,
        bold: true,
        color: { argb: highlight ? "FF065F46" : "FF1E293B" }
      };
      cell.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
      for (let c = sCol; c <= eCol; c++) {
        worksheet.getCell(rowNum, c).fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: highlight ? "FFECFDF5" : "FFF1F5F9" }
        };
        worksheet.getCell(rowNum, c).border = {
          top: { style: "thin", color: { argb: "FFCBD5E1" } },
          bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
          left: c === 1 ? { style: "thin", color: { argb: "FFCBD5E1" } } : undefined,
          right: c === totalCols ? { style: "thin", color: { argb: "FFCBD5E1" } } : undefined
        };
      }
    });
  };

  applyMetaBlock(5, [
    { sCol: 1, eCol: 7, text: `Exam Session: ${examSession}` },
    { sCol: 8, eCol: 14, text: `Department Filter: ${String(filterDepartment || "ALL").toUpperCase()}` },
    { sCol: 15, eCol: 20, text: `Date Range: ${dateRangeLabel}` }
  ]);
  applyMetaBlock(6, [
    { sCol: 1, eCol: 7, text: `Generated On: ${formatDMY(new Date())}` },
    { sCol: 8, eCol: 14, text: `Total Claims: ${metrics.totalClaims}  |  Unique Setters: ${metrics.uniqueSetters}  |  Total Sets: ${metrics.totalSets}` },
    { sCol: 15, eCol: 20, text: `Grand Total Payable: ₹${metrics.grandTotalRemuneration.toLocaleString("en-IN")}.00`, highlight: true }
  ]);

  // ── Row 7: Spacer ──
  worksheet.getRow(7).height = 8;

  // ── Row 8: Colorful Column Headers ──
  const hdrRow = worksheet.getRow(headerRowIdx);
  hdrRow.height = 28;
  headers.forEach((h, idx) => {
    const colNum = idx + 1;
    const cell = hdrRow.getCell(colNum);
    cell.value = h;
    cell.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };

    let bg = "FF1E293B"; // Slate 800 (Course & Setter)
    if (colNum >= 13 && colNum <= 14) bg = "FF065F46"; // Deep Emerald (Sets & Remuneration)
    else if (colNum >= 15) bg = "FF312E81"; // Deep Indigo (Bank Remittance)

    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
    cell.border = {
      top: { style: "thin", color: { argb: "FF475569" } },
      left: { style: "thin", color: { argb: "FF475569" } },
      bottom: { style: "medium", color: { argb: "FF0F172A" } },
      right: { style: "thin", color: { argb: "FF475569" } }
    };
  });

  // ── Data Rows (Row 9 onwards) ──
  rows.forEach((r, i) => {
    const row = worksheet.getRow(headerRowIdx + 1 + i);
    row.height = 22;
    const isEven = i % 2 === 0;
    const rowBg = isEven ? "FFFFFFFF" : "FFF8FAFC";

    const values = [
      r.sNo,
      r.submissionDate,
      r.subjectCode,
      r.subjectTitle,
      r.department,
      r.batch,
      r.regulation,
      r.setterName,
      r.designation,
      r.college,
      r.mobile,
      r.email,
      r.numSets,
      r.remuneration,
      r.bank.accHolderName,
      r.bank.accountNumber,
      r.bank.ifscCode,
      r.bank.bankName,
      r.bank.branchName,
      r.bank.accountType
    ];

    values.forEach((val, idx) => {
      const colNum = idx + 1;
      const cell = row.getCell(colNum);
      cell.value = val;
      cell.font = {
        name: "Segoe UI",
        size: 9.5,
        bold: colNum === 3 || colNum === 8 || colNum === 14 || colNum === 16 || colNum === 17,
        color: { argb: colNum === 14 ? "FF065F46" : colNum === 3 ? "FF120C7A" : "FF1E293B" }
      };
      if (colNum === 14) {
        cell.numFmt = "#,##0.00";
        cell.alignment = { horizontal: "right", vertical: "middle" };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: isEven ? "FFF0FDF4" : "FFDCFCE7" } };
      } else if (colNum === 1 || colNum === 2 || colNum === 6 || colNum === 7 || colNum === 13) {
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
  const totalRowIdx = headerRowIdx + 1 + rows.length;
  const totalRow = worksheet.getRow(totalRowIdx);
  totalRow.height = 26;

  worksheet.mergeCells(totalRowIdx, 1, totalRowIdx, 12);
  const gLabelCell = totalRow.getCell(1);
  gLabelCell.value = `GRAND TOTAL (${rows.length} CLAIMS)`;
  gLabelCell.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
  gLabelCell.alignment = { horizontal: "right", vertical: "middle" };
  for (let c = 1; c <= 12; c++) {
    totalRow.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
  }

  const gSetsCell = totalRow.getCell(13);
  gSetsCell.value = metrics.totalSets;
  gSetsCell.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
  gSetsCell.alignment = { horizontal: "center", vertical: "middle" };
  gSetsCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E1B4B" } };

  const gAmtCell = totalRow.getCell(14);
  gAmtCell.value = metrics.grandTotalRemuneration;
  gAmtCell.numFmt = "#,##0.00";
  gAmtCell.font = { name: "Segoe UI", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
  gAmtCell.alignment = { horizontal: "right", vertical: "middle" };
  gAmtCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF047857" } };

  worksheet.mergeCells(totalRowIdx, 15, totalRowIdx, totalCols);
  const gWordsCell = totalRow.getCell(15);
  gWordsCell.value = `(Rupees ${metrics.amountInWords.toUpperCase()} ONLY)`;
  gWordsCell.font = { name: "Segoe UI", size: 9.5, italic: true, bold: true, color: { argb: "FFFFFFFF" } };
  gWordsCell.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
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

  // ── Confidential Footer ──
  const footerIdx = totalRowIdx + 2;
  worksheet.getRow(footerIdx).height = 18;
  worksheet.mergeCells(footerIdx, 1, footerIdx, totalCols);
  const footerCell = worksheet.getCell(footerIdx, 1);
  footerCell.value = `* CONFIDENTIAL RECORD • Office of the Controller of Examinations, C.K. College of Engineering & Technology (Autonomous) • Generated on ${formatDMY(new Date())}`;
  footerCell.font = { name: "Segoe UI", size: 8.5, italic: true, color: { argb: "FF64748B" } };
  footerCell.alignment = { horizontal: "left", vertical: "middle" };

  // ── Enable Excel Native Auto-Filter ──
  worksheet.autoFilter = {
    from: { row: headerRowIdx, column: 1 },
    to: { row: headerRowIdx, column: totalCols }
  };

  colWidths.forEach((w, idx) => {
    worksheet.getColumn(idx + 1).width = w;
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const cleanSession = String(examSession || "NOV_2026").replace(/[^a-zA-Z0-9]/g, "_");
  const dateSuffix = fromDate || toDate ? `_${fromDate || "START"}_to_${toDate || "END"}` : "";
  a.download = `QP_Setter_Claim_Report_${cleanSession}${dateSuffix}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
