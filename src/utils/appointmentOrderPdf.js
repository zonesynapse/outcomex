import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { formatDMY, formatDMYWithTime, generateScrutinyRefNo, formatScrutinySemester } from "../components/ScrutinyAppointmentAndAcceptanceModal";
import { db } from "../firebase";
import { doc, getDoc } from "firebase/firestore";

/**
 * Robust image loader to Base64 (supporting local and remote Firebase URLs)
 */
async function loadImageBase64(url) {
  if (!url) return null;
  if (typeof url === "string" && url.startsWith("data:")) return url;

  const convertBlobToBase64 = (blob) =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });

  const isLocalhost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

  // 1. Localhost proxy for Firebase Storage
  if (isLocalhost && typeof url === "string" && url.startsWith("https://firebasestorage.googleapis.com")) {
    try {
      const localProxyUrl = url.replace("https://firebasestorage.googleapis.com", "/fb-storage-proxy");
      const resp = await fetch(localProxyUrl);
      if (resp.ok) {
        const blob = await resp.blob();
        const b64 = await convertBlobToBase64(blob);
        if (b64 && b64.startsWith("data:image")) return b64;
      }
    } catch (e) {}
  }

  // 2. Direct fetch
  try {
    const resp = await fetch(url, { mode: "cors" });
    if (resp.ok) {
      const blob = await resp.blob();
      const b64 = await convertBlobToBase64(blob);
      if (b64 && b64.startsWith("data:image")) return b64;
    }
  } catch (e) {}

  // 3. Image tag fallback
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth || img.width;
          canvas.height = img.naturalHeight || img.height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0);
          resolve(canvas.toDataURL("image/png"));
        } catch (err) {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    } catch (err) {
      resolve(null);
    }
  });
}

/**
 * Generate official single-page A4 PDF for Scrutiny Appointment Order
 * Direct in-browser generation with jsPDF (executes in ~150ms)
 */
export async function generateAppointmentOrderPdf({
  member,
  examSession = "APR/MAY 2026",
  coeSignatureUrl = "",
  coeSignatoryName = "Dr. N.KAMALAKANNAN",
  coeSignatoryTitle = "Controller of Examinations",
  allocatedAssignments = [],
  autoSave = false
}) {
  if (!member) throw new Error("Member details required");

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4"
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const margin = 19;
  let currentY = 12;

  const refNo = member.refNo || generateScrutinyRefNo(member, examSession);
  const orderDate = formatDMYWithTime(member.orderDate || member.createdAt);
  const scrutinyDate = formatDMY(member.scrutinyDate || new Date(Date.now() + 86400000));

  // Determine paper details dynamically
  let targetPaper = (allocatedAssignments && allocatedAssignments.length > 0) ? allocatedAssignments[0] : null;
  if (!targetPaper && member?.allocatedQpIds?.[0]) {
    try {
      const snap = await getDoc(doc(db, "coe_setter_assignments", member.allocatedQpIds[0]));
      if (snap.exists()) {
        targetPaper = { id: snap.id, ...snap.data() };
      }
    } catch (_) {}
  }
  const paper = targetPaper || {};

  const rawSemester = paper.semester || member.semester || "";
  const semesterDisplay = formatScrutinySemester(rawSemester) || (rawSemester ? `${rawSemester} SEM` : "VII SEM");

  const rawRegulation = paper.regulation || member.regulation || "";
  const regulationDisplay = rawRegulation || "AU - R2021";

  // 1. Question Paper Department (for Details Table "Name of the Department")
  const rawQpDept = paper.deptDisplay ||
    paper.department ||
    member.qpDepartment ||
    (member.department && member.department.toUpperCase().startsWith("COMMON") ? member.department : "");
  const qpDepartmentDisplay = rawQpDept.toUpperCase().includes("COMMON")
    ? rawQpDept
    : (rawQpDept || "Engineering & Technology");

  // 2. Member's own Department (for "To" address and Body of letter)
  const rawMemberDept = member.memberDepartment ||
    (member.department && !member.department.toUpperCase().startsWith("COMMON") ? member.department : "") ||
    paper.department ||
    "Mechanical Engineering";
  const memberDepartmentDisplay = rawMemberDept;

  // 3. Date of Scrutiny (shows in Details Table under "Date")
  const scrutinyDateDisplay = formatDMY(member.scrutinyDate || new Date(Date.now() + 86400000));

  // 1. Header Banner Logo (Clean high-res centered institutional banner)
  const logoData = await loadImageBase64("/logo.png");
  if (logoData) {
    try {
      const logoWidth = 168;
      const logoHeight = 25;
      const logoX = (pageWidth - logoWidth) / 2;
      doc.addImage(logoData, "PNG", logoX, currentY, logoWidth, logoHeight, undefined, "FAST");
      currentY += logoHeight + 4;
    } catch (e) {
      currentY += 8;
    }
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.setTextColor(18, 12, 122);
    doc.text("C.K. COLLEGE OF ENGINEERING & TECHNOLOGY", pageWidth / 2, currentY + 6, { align: "center" });
    currentY += 14;
  }

  // Divider line
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.35);
  doc.line(margin, currentY, pageWidth - margin, currentY);
  currentY += 7;

  // 2. Document Title (Well-proportioned uppercase title)
  doc.setFont("times", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(0, 0, 0);
  doc.text("APPOINTMENT ORDER OF EXTERNAL EXPERT FOR", pageWidth / 2, currentY, { align: "center" });
  currentY += 5.5;
  doc.text("QUESTION PAPER SCRUTINY BOARD", pageWidth / 2, currentY, { align: "center" });
  currentY += 9;

  // 3. Controller Info
  doc.setFont("times", "bold");
  doc.setFontSize(11.5);
  doc.text(`${coeSignatoryName},`, margin, currentY);
  currentY += 5.2;
  doc.setFont("times", "normal");
  doc.setFontSize(11);
  doc.text(`${coeSignatoryTitle},`, margin, currentY);
  currentY += 7.5;

  // Ref No & Date
  doc.setFont("times", "bold");
  doc.setFontSize(11);
  doc.text(`Ref No : ${refNo}`, margin, currentY);
  doc.text(`Date : ${orderDate}`, pageWidth - margin, currentY, { align: "right" });
  currentY += 8;

  // 4. To Address
  doc.setFont("times", "bold");
  doc.setFontSize(11.5);
  doc.text("To", margin, currentY);
  currentY += 5.5;

  const toIndent = margin + 8;
  doc.setFont("times", "bold");
  doc.setFontSize(12);
  doc.text(String(member.name || ""), toIndent, currentY);
  currentY += 5.2;

  doc.setFont("times", "normal");
  doc.setFontSize(11);
  doc.text(String(member.designation || "Assistant Professor"), toIndent, currentY);
  currentY += 5.2;

  doc.setFont("times", "bold");
  doc.text(String(memberDepartmentDisplay), toIndent, currentY);
  currentY += 5.2;

  doc.setFont("times", "normal");
  doc.text(String(member.affiliation || "University College of Engineering, Panruti"), toIndent, currentY);
  currentY += 5.2;

  if (member.phone) {
    doc.text(`Mobile.No : ${member.phone}`, toIndent, currentY);
    currentY += 5.2;
  }
  currentY += 3.5;

  // 5. Salutation & Subject
  doc.setFont("times", "normal");
  doc.setFontSize(11.5);
  doc.text("Sir / Madam,", margin, currentY);
  currentY += 6.5;

  doc.setFont("times", "bold");
  doc.setFontSize(11);
  doc.setLineHeightFactor(1.35);
  const subText = `Sub : End Semester Examinations ${examSession} - Appointment of External Expert for Question Paper Scrutiny - Reg.`;
  const subLines = doc.splitTextToSize(subText, pageWidth - margin * 2 - 8);
  doc.text(subLines, margin + 8, currentY);
  currentY += subLines.length * 5.2 + 5.5;

  // 6. Body Paragraph 1
  doc.setFont("times", "normal");
  doc.setFontSize(11.5);
  doc.setLineHeightFactor(1.4);
  const bodyText = `       I am pleased to inform you that you have been appointed as an External Expert Member of the ${memberDepartmentDisplay} Question Paper Scrutiny Board for the End Semester Examinations ${examSession}, to be conducted under the Autonomous Examination System of our Institution.`;
  const bodyLines = doc.splitTextToSize(bodyText, pageWidth - margin * 2);
  doc.text(bodyLines, margin, currentY);
  currentY += bodyLines.length * 5.6 + 5.5;

  // 7. Details Table
  doc.setFont("times", "bold");
  doc.setFontSize(11.5);
  doc.text("The details are as follows:", margin, currentY);
  currentY += 3.5;

  autoTable(doc, {
    startY: currentY,
    margin: { left: margin + 8, right: margin + 20 },
    theme: "plain",
    styles: {
      font: "times",
      fontSize: 10.5,
      cellPadding: 2.8,
      textColor: [0, 0, 0]
    },
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 55 },
      1: { fontStyle: "bold", cellWidth: 8 },
      2: { fontStyle: "normal" }
    },
    body: [
      ["Date", ":", scrutinyDateDisplay],
      ["Name of the Department", ":", qpDepartmentDisplay],
      ["Semester", ":", semesterDisplay],
      ["Regulation", ":", regulationDisplay]
    ]
  });

  currentY = (doc.lastAutoTable?.finalY || (currentY + 28)) + 6;

  // 8. Instructions & Norms
  doc.setFont("times", "normal");
  doc.setFontSize(11);
  doc.setLineHeightFactor(1.35);

  const p1 = "       You are requested to log in to the QP Scrutiny Portal and formally submit your acceptance for the assigned scrutiny work.";
  const p1Lines = doc.splitTextToSize(p1, pageWidth - margin * 2);
  doc.text(p1Lines, margin, currentY);
  currentY += p1Lines.length * 5.2 + 4.5;

  const p2 = "       In case any one of your relative is appearing for the above examinations, you are requested to kindly decline the offer.";
  const p2Lines = doc.splitTextToSize(p2, pageWidth - margin * 2);
  doc.text(p2Lines, margin, currentY);
  currentY += p2Lines.length * 5.2 + 4.5;

  const p3 = "       TA / DA & Honorarium will be paid as per norms.";
  const p3Lines = doc.splitTextToSize(p3, pageWidth - margin * 2);
  doc.text(p3Lines, margin, currentY);
  currentY += p3Lines.length * 5.2 + 10;

  // 9. Signatures Block (Positioned perfectly in the lower quadrant)
  doc.setFont("times", "normal");
  doc.setFontSize(12);
  doc.text("With kind regards,", pageWidth / 2, currentY, { align: "center" });
  currentY += 9;

  const rightX = pageWidth - margin - 25;
  doc.setFontSize(11.5);
  doc.text("Yours faithfully,", rightX, currentY, { align: "center" });
  currentY += 4;

  // Signature image
  const resolvedSig = coeSignatureUrl || member?.coeSignatureUrl || member?.senderSignatureUrl;
  let embeddedSig = false;
  if (resolvedSig) {
    const sigData = await loadImageBase64(resolvedSig);
    if (sigData) {
      try {
        const sigW = 46;
        const sigH = 15;
        doc.addImage(sigData, "PNG", rightX - sigW / 2, currentY, sigW, sigH, undefined, "FAST");
        currentY += sigH + 2;
        embeddedSig = true;
      } catch (e) {}
    }
  }

  if (!embeddedSig) {
    doc.setFont("times", "italic");
    doc.setFontSize(10);
    doc.setTextColor(120, 120, 120);
    doc.text("(Digital Signature)", rightX, currentY + 7, { align: "center" });
    currentY += 15;
  }

  doc.setFont("times", "bold");
  doc.setFontSize(11.5);
  doc.setTextColor(0, 0, 0);
  doc.text(`${coeSignatoryTitle}.`, rightX, currentY, { align: "center" });

  const cleanName = (member.name || "Member").replace(/[^a-zA-Z0-9_-]/g, "");
  const cleanDept = (departmentDisplay || "QP").replace(/[^a-zA-Z0-9_-]/g, "");
  const filename = `Appointment_Order_${cleanDept}_${cleanName}.pdf`;

  if (autoSave) {
    doc.save(filename);
  }
  const blobUrl = doc.output("bloburl");
  return {
    doc,
    blobUrl,
    filename,
    download: () => doc.save(filename)
  };
}
