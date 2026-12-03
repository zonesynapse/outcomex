import React, { useState, useEffect, useRef } from "react";
import {
  FileText,
  FileCheck2,
  Printer,
  Download,
  X,
  CheckCircle2,
  ShieldCheck,
  Building,
  Calendar,
  Lock,
  UserCheck,
  ExternalLink
} from "lucide-react";
import { db, auth } from "../firebase";
import { doc, getDoc, collection, query, where, getDocs } from "firebase/firestore";

/**
 * Universal date parser that reliably parses Firestore Timestamps (object or stringified),
 * Date instances, numbers, and ISO strings.
 */
export const parseToDate = (input) => {
  if (!input) return new Date();
  if (input instanceof Date) return input;
  if (typeof input.toDate === "function") {
    try { return input.toDate(); } catch { }
  }
  if (typeof input === "object" && input !== null) {
    if (typeof input.seconds === "number") {
      return new Date(input.seconds * 1000);
    }
    if (typeof input._seconds === "number") {
      return new Date(input._seconds * 1000);
    }
  }
  if (typeof input === "string") {
    if (input.includes("seconds=")) {
      const m = input.match(/seconds=(\d+)/);
      if (m) return new Date(Number(m[1]) * 1000);
    }
    const d = new Date(input);
    if (!isNaN(d.getTime())) return d;
  }
  if (typeof input === "number") {
    return new Date(input < 1e11 ? input * 1000 : input);
  }
  return new Date();
};

/**
 * Format helper for DD-MM-YYYY dates
 */
export const formatDMY = (dateInput) => {
  if (typeof dateInput === "string" && /^\d{2}-\d{2}-\d{4}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = parseToDate(dateInput);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
};

/**
 * Cleanly format semester display (e.g., '7' -> 'VII SEM', 'VII' -> 'VII SEM', '4' -> 'IV SEM')
 */
export const formatScrutinySemester = (sem) => {
  if (!sem && sem !== 0) return "";
  const str = String(sem).trim();
  const romanMap = {
    "1": "I", "2": "II", "3": "III", "4": "IV",
    "5": "V", "6": "VI", "7": "VII", "8": "VIII"
  };
  if (romanMap[str]) {
    return `${romanMap[str]} SEM`;
  }
  const upper = str.toUpperCase();
  if (["I", "II", "III", "IV", "V", "VI", "VII", "VIII"].includes(upper)) {
    return `${upper} SEM`;
  }
  if (/sem/i.test(str)) {
    return str;
  }
  return `${str} SEM`;
};

/**
 * Format helper for Date and Time: DD-MM-YYYY (HH:MM AM/PM)
 * Guaranteed to never display raw Firestore Timestamps.
 */
export const formatDMYWithTime = (dateInput) => {
  if (typeof dateInput === "string" && /\d{2}-\d{2}-\d{4}\s*\(\d{2}:\d{2}\s*(?:AM|PM|am|pm)\)/i.test(dateInput)) {
    return dateInput;
  }
  const d = parseToDate(dateInput);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();

  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  hours = hours ? hours : 12;
  const formattedHours = String(hours).padStart(2, "0");

  return `${day}-${month}-${year} (${formattedHours}:${minutes} ${ampm})`;
};

/**
 * Helper to generate official Scrutiny Reference Number:
 * Format: CKCET/ESE/{SESSION}-QPS{INDEX}
 * e.g., CKCET/ESE/APR/MAY2026-QPS001 or CKCET/ESE/NOV/DEC2026-QPS001
 */
export const generateScrutinyRefNo = (member, examSession = "APR/MAY 2026", index = 1) => {
  if (member?.refNo) return member.refNo;
  const s = String(examSession || "APR/MAY 2026").toUpperCase();
  let sessionTag = "APR/MAY2026";
  if (s.includes("NOV") || s.includes("DEC")) {
    sessionTag = "NOV/DEC2026";
  } else if (s.includes("APR") || s.includes("MAY")) {
    sessionTag = "APR/MAY2026";
  } else {
    sessionTag = s.replace(/[^A-Z0-9]/g, "");
  }

  const numPart = member?.id?.replace(/[^\d]/g, "").slice(-3) || String(index || 1).padStart(3, "0");
  return `CKCET/ESE/${sessionTag}-QPS${numPart.padStart(3, "0")}`;
};

/**
 * Reusable Document 1: Official Appointment Order of External Expert for QP Scrutiny Board
 * Strictly matching Image 1 (media_1795098521876_be24a3de.jpg)
 */
export function ScrutinyAppointmentOrderDoc({
  member,
  examSession = "APR/MAY 2026",
  coeSignatureUrl = "",
  coeSignatoryName = "Dr. N.KAMALAKANNAN",
  coeSignatoryTitle = "Controller of Examinations",
  allocatedAssignments = []
}) {
  const [internalSig, setInternalSig] = useState("");
  const [fetchedPaper, setFetchedPaper] = useState(null);

  // If allocatedAssignments is empty, fetch primary paper details directly from coe_setter_assignments
  useEffect(() => {
    if (allocatedAssignments && allocatedAssignments.length > 0) return;
    const qpId = member?.allocatedQpIds?.[0];
    if (!qpId) return;

    let isMounted = true;
    (async () => {
      try {
        const snap = await getDoc(doc(db, "coe_setter_assignments", qpId));
        if (snap.exists() && isMounted) {
          setFetchedPaper({ id: snap.id, ...snap.data() });
        }
      } catch (err) {
        console.warn("Could not fetch paper for scrutiny appointment order:", err);
      }
    })();
    return () => { isMounted = false; };
  }, [member?.allocatedQpIds, allocatedAssignments]);

  // Dynamically resolve sender/COE signature from props, member data, active logged-in user profile, or official COE settings
  useEffect(() => {
    let isMounted = true;
    (async () => {
      if (coeSignatureUrl || member?.coeSignatureUrl || member?.senderSignatureUrl) return;
      try {
        // Priority 1: Check active logged in user profile (e.g. COE user in CoeDashboard)
        if (auth?.currentUser?.uid) {
          const userSnap = await getDoc(doc(db, "users", auth.currentUser.uid));
          if (userSnap.exists() && isMounted) {
            const ud = userSnap.data();
            const uSig = ud.signatureUrl || ud.signature || ud.coeSignatureUrl;
            if (uSig) {
              setInternalSig(uSig);
              return;
            }
          }
        }

        // Priority 2: Check institutional COE settings official_signature
        const snap = await getDoc(doc(db, "coe_settings", "official_signature"));
        if (snap.exists() && isMounted) {
          const d = snap.data();
          if (d.signatureUrl) {
            setInternalSig(d.signatureUrl);
            return;
          }
        }

        // Priority 3: Check users collection for COE role signature
        const coeQ = query(collection(db, "users"), where("role", "in", ["COE", "coe", "Controller", "exam_cell"]));
        const qSnap = await getDocs(coeQ);
        for (const docSnap of qSnap.docs) {
          const uData = docSnap.data();
          const s = uData.signatureUrl || uData.signature || uData.coeSignatureUrl;
          if (s && isMounted) {
            setInternalSig(s);
            return;
          }
        }
      } catch (e) { }
    })();
    return () => { isMounted = false; };
  }, [coeSignatureUrl, member?.coeSignatureUrl, member?.senderSignatureUrl]);

  if (!member) return null;

  const resolvedSignature = coeSignatureUrl || member?.coeSignatureUrl || member?.senderSignatureUrl || internalSig;

  const refNo = member.refNo || generateScrutinyRefNo(member, examSession);
  const orderDate = formatDMYWithTime(member.orderDate || member.createdAt);
  const scrutinyDate = formatDMY(member.scrutinyDate || new Date(Date.now() + 86400000));
  const acceptanceDeadline = formatDMYWithTime(member.acceptanceDeadline || member.orderDate || member.createdAt);

  // Determine semester, regulation, department & programme accurately matching ExternalSetterWorkbench
  const targetPaper = (allocatedAssignments && allocatedAssignments.length > 0)
    ? allocatedAssignments[0]
    : (fetchedPaper || {});

  const rawSemester = targetPaper.semester || member.semester || "";
  const semesterDisplay = formatScrutinySemester(rawSemester) || (rawSemester ? `${rawSemester} SEM` : "VII SEM");

  const rawRegulation = targetPaper.regulation || member.regulation || "";
  const regulationDisplay = rawRegulation || "AU - R2021";

  // 1. Question Paper Department (for Details Table "Name of the Department")
  const rawQpDept = targetPaper.deptDisplay ||
    targetPaper.department ||
    member.qpDepartment ||
    (member.department && member.department.toUpperCase().startsWith("COMMON") ? member.department : "");
  const qpDepartmentDisplay = rawQpDept.toUpperCase().includes("COMMON")
    ? rawQpDept
    : (rawQpDept || "Engineering & Technology");

  // 2. Member's own Department (for "To" address and Body of letter)
  const rawMemberDept = member.memberDepartment ||
    (member.department && !member.department.toUpperCase().startsWith("COMMON") ? member.department : "") ||
    targetPaper.department ||
    "Mechanical Engineering";
  const memberDepartmentDisplay = rawMemberDept;

  // 3. Date of Scrutiny (shows in Details Table under "Date")
  const scrutinyDateDisplay = formatDMY(member.scrutinyDate || new Date(Date.now() + 86400000));

  return (
    <div
      id="printable-appointment-order"
      className="printable-appointment-order bg-white text-black p-8 sm:p-14 rounded-2xl shadow-lg border border-zinc-300 max-w-[850px] mx-auto font-sans leading-relaxed text-[13px] sm:text-[14px] select-text print:p-0 print:border-none print:shadow-none print:rounded-none print:max-w-full print:m-0 print:text-[11.5px] print:leading-snug"
      style={{
        pageBreakInside: 'avoid',
        breakInside: 'avoid'
      }}
    >
      {/* 1. Header Banner Logo */}
      <div className="pb-3 print:pb-1.5 text-center border-b border-black">
        <img
          src="/logo.png"
          alt="C.K. College of Engineering & Technology"
          className="h-14 sm:h-16 print:h-12 w-auto max-w-full object-contain mx-auto"
        />
      </div>

      {/* 2. Document Title */}
      <div className="py-4 print:py-2 text-center">
        <h4 className="font-serif font-black text-base sm:text-[17px] print:text-[13.5px] text-zinc-950 uppercase tracking-tight">
          Appointment Order of External Expert for Question Paper Scrutiny Board
        </h4>
      </div>

      {/* 3. Controller of Examinations & Ref No / Date */}
      <div className="space-y-1 print:space-y-0.5">
        <div className="font-serif font-black text-zinc-950 text-[14px] print:text-[12px]">
          {coeSignatoryName},
        </div>
        <div className="font-serif text-zinc-800 text-[13px] print:text-[11px]">
          {coeSignatoryTitle},
        </div>
      </div>

      <div className="flex items-center justify-between font-bold text-[13px] print:text-[11px] pt-3 pb-2 print:pt-1.5 print:pb-1 text-zinc-900">
        <div>
          <span>Ref No : </span>
          <span className="font-mono font-black">{refNo}</span>
        </div>
        <div>
          <span>Date : </span>
          <span className="font-semibold">{orderDate}</span>
        </div>
      </div>

      {/* 4. To Address */}
      <div className="pt-2 pb-3 print:pt-1 print:pb-1.5 space-y-1 print:space-y-0.5">
        <div className="font-bold print:text-[11.5px]">To</div>
        <div className="pl-6 print:pl-4 space-y-0.5 print:space-y-0 text-zinc-900 font-medium">
          <div className="font-bold text-[14px] print:text-[12px]">{member.name}</div>
          <div>{member.designation || "Assistant Professor"}</div>
          <div className="font-semibold">{memberDepartmentDisplay}</div>
          <div>{member.affiliation || "University College of Engineering, Panruti"}</div>
          {member.phone && <div>Mobile.No : {member.phone}</div>}
        </div>
      </div>

      {/* 5. Salutation & Subject */}
      <div className="space-y-2 print:space-y-1 pt-1 pb-3 print:pt-0.5 print:pb-1 text-zinc-900">
        <div className="print:text-[11.5px]">Sir / Madam,</div>
        <div className="pl-6 print:pl-4 font-bold leading-normal print:leading-tight">
          Sub : End Semester Examinations {examSession} - Appointment of External
          <br className="hidden sm:inline" /> Expert for Question Paper Scrutiny - Reg.
        </div>
      </div>

      {/* 6. Body Paragraph 1 */}
      <div className="space-y-3 print:space-y-1.5 text-justify text-zinc-900 leading-relaxed print:leading-snug">
        <p className="indent-8 print:indent-5">
          I am pleased to inform you that you have been appointed as an External Expert Member of the{" "}
          <strong className="font-bold">{memberDepartmentDisplay}</strong> Question Paper Scrutiny Board for the End Semester Examinations{" "}
          <strong className="font-bold">{examSession}</strong>, to be conducted under the Autonomous Examination System of our Institution.
        </p>

        {/* 7. Details Table */}
        <div className="pt-2 pb-2 print:pt-1 print:pb-1">
          <div className="font-semibold mb-1 print:mb-0.5 print:text-[11.5px]">The details are as follows:</div>
          <table className="w-full max-w-md ml-4 print:ml-2 text-[13px] print:text-[11px] border-collapse">
            <tbody>
              <tr>
                <td className="py-1 print:py-0.5 w-44 font-bold text-zinc-900">Date</td>
                <td className="py-1 print:py-0.5 w-4 font-bold">:</td>
                <td className="py-1 print:py-0.5 font-semibold text-zinc-900">{scrutinyDateDisplay}</td>
              </tr>
              <tr>
                <td className="py-1 print:py-0.5 font-bold text-zinc-900">Name of the Department</td>
                <td className="py-1 print:py-0.5 font-bold">:</td>
                <td className="py-1 print:py-0.5 font-semibold text-zinc-900">{qpDepartmentDisplay}</td>
              </tr>
              <tr>
                <td className="py-1 print:py-0.5 font-bold text-zinc-900">Semester</td>
                <td className="py-1 print:py-0.5 font-bold">:</td>
                <td className="py-1 print:py-0.5 font-semibold text-zinc-900">{semesterDisplay}</td>
              </tr>
              <tr>
                <td className="py-1 print:py-0.5 font-bold text-zinc-900">Regulation</td>
                <td className="py-1 print:py-0.5 font-bold">:</td>
                <td className="py-1 print:py-0.5 font-semibold text-zinc-900">{regulationDisplay}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* 8. Instructions & Norms */}
        <p className="indent-8 print:indent-5">
          You are requested to log in to the QP Scrutiny Portal and formally submit your acceptance for the assigned scrutiny work.
        </p>
        {/* <p className="indent-8">
          In case any one of your relative is appearing for the above examinations, you are requested to kindly decline the offer.
        </p> */}
        <p className="indent-8 print:indent-5">
          TA / DA &amp; Honorarium will be paid as per norms.
        </p>
      </div>

      {/* 9. Signatures Block */}
      <div className="pt-6 print:pt-2 space-y-3 print:space-y-1">
        {/* Centered "With kind regards," above "Yours faithfully," */}
        <div className="text-center text-zinc-800 font-medium text-[13px] sm:text-[14px] print:text-[11.5px]">
          With kind regards,
        </div>

        {/* Right-aligned "Yours faithfully," and Digital Signature of sending user */}
        <div className="flex justify-end pt-1 print:pt-0.5">
          <div className="text-center space-y-0.5 min-w-[200px]">
            <div className="font-semibold text-zinc-900 mb-1 print:mb-0.5 print:text-[11.5px]">Yours faithfully,</div>
            <div className="h-16 print:h-12 flex items-center justify-center">
              {resolvedSignature ? (
                <img
                  src={resolvedSignature}
                  alt="Controller of Examinations Signature"
                  className="h-14 print:h-10 w-auto object-contain max-w-[180px]"
                />
              ) : (
                <div className="h-12 w-44 border-b border-dashed border-zinc-400 flex items-center justify-center text-xs text-zinc-400 italic">
                  (Digital Signature)
                </div>
              )}
            </div>
            <div className="font-serif font-black text-zinc-950 text-[14px] print:text-[12px] leading-tight">
              {coeSignatoryTitle}.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Reusable Document 2: Official Form of Acceptance Signed by Scrutiny Expert
 * Strictly matching Image 2 (media_1795098772933_694b7b5c.png)
 */
export function ScrutinyAcceptanceFormDoc({
  member,
  examSession = "APR/MAY 2026",
  signaturePreview = null,
  allocatedAssignments = []
}) {
  if (!member) return null;

  const firstPaper = (allocatedAssignments && allocatedAssignments.length > 0) ? allocatedAssignments[0] : {};
  const refNo = member.refNo || generateScrutinyRefNo(member, examSession);
  const orderDate = formatDMYWithTime(member.orderDate || member.createdAt);
  const acceptedDate = formatDMYWithTime(member.acceptedDate || member.acceptedAt || new Date());
  const rawMemberDept = member.memberDepartment ||
    (member.department && !member.department.toUpperCase().startsWith("COMMON") ? member.department : "") ||
    firstPaper.department ||
    "Mechanical Engineering";
  const memberDepartmentDisplay = rawMemberDept;
  const expertSig = signaturePreview || member.signatureUrl;

  return (
    <div
      id="printable-acceptance-form"
      className="printable-acceptance-form bg-white text-black p-8 sm:p-14 rounded-2xl shadow-lg border border-zinc-300 max-w-[850px] mx-auto font-sans leading-relaxed text-[13px] sm:text-[14px] select-text print:p-0 print:border-none print:shadow-none print:rounded-none print:max-w-full print:m-0"
    >
      {/* 1. Official Header Banner Logo */}
      <div className="pb-3 text-center border-b border-black">
        <img
          src="/logo.png"
          alt="C.K. College of Engineering & Technology"
          className="h-14 sm:h-16 w-auto max-w-full object-contain mx-auto"
        />
      </div>

      {/* 2. Top Meta: CONFIDENTIAL & Date */}
      <div className="pt-4 flex items-center justify-between text-[13px] font-bold">
        <div className="uppercase tracking-wider font-mono font-black text-zinc-900">
          CONFIDENTIAL
        </div>
        <div className="text-zinc-900">
          <span>Date : </span>
          <span className="font-semibold underline decoration-dotted underline-offset-4">{acceptedDate}</span>
        </div>
      </div>

      {/* 3. Document Title */}
      <div className="py-4 text-center">
        <h2 className="font-serif font-black text-base sm:text-[18px] text-zinc-950 uppercase tracking-wide">
          FORM OF ACCEPTANCE
        </h2>
      </div>

      {/* 4. From Address */}
      <div className="pb-4 space-y-1 text-zinc-900">
        <div className="font-bold">From</div>
        <div className="pl-6 space-y-0.5 font-medium">
          <div className="font-bold text-[14px]">{member.name}</div>
          <div>{member.designation || "Assistant Professor"}</div>
          <div className="font-semibold">{memberDepartmentDisplay}</div>
          <div>{member.affiliation || "University College of Engineering, Panruti"}</div>
          {member.phone && <div>Mobile.No : {member.phone}</div>}
        </div>
      </div>

      {/* 5. To Address */}
      <div className="pb-4 space-y-1 text-zinc-900">
        <div className="font-bold">To</div>
        <div className="pl-6 space-y-0.5 font-medium">
          <div className="font-bold">The Controller of Examinations,</div>
          <div>C.K. College of Engineering and Technology (Autonomous)</div>
          <div>Jayaram Nagar, Chellangkuppam</div>
          <div>Cuddalore – 607 003.</div>
        </div>
      </div>

      {/* 6. Salutation & Subject & Reference */}
      <div className="space-y-2 pt-1 pb-4 text-zinc-900">
        <div>Sir / Madam,</div>
        <div className="pl-6 font-bold leading-normal">
          Sub : Accept / Decline as External Expert for Question Paper Scrutiny Board - Reg.
        </div>
        <div className="pl-6 font-medium text-zinc-800">
          <span>Ref : Your letter No : </span>
          <strong className="font-mono font-bold text-zinc-950">{refNo}</strong>
          <span> dated : </span>
          <strong className="font-bold text-zinc-950">{orderDate}</strong>
        </div>
      </div>

      {/* 7. Acceptance Body Statement */}
      <div className="py-3 text-justify text-zinc-900 leading-relaxed">
        <p className="indent-8 text-[14px]">
          I <strong className="font-bold text-emerald-900 bg-emerald-50 px-1 py-0.5 rounded border border-emerald-200">accept</strong> the offered appointment as External Expert member in Question Paper Scrutiny Board for the Department of{" "}
          <strong className="font-bold">{memberDepartmentDisplay}</strong>.
        </p>

        <p className="indent-8 text-xs text-zinc-600 italic mt-3">
          I hereby declare that none of my close relatives are appearing for the above Autonomous End Semester Examinations conducted by C.K. College of Engineering &amp; Technology.
        </p>
      </div>

      {/* 8. Signature Block */}
      <div className="pt-10 flex flex-col items-end text-right space-y-1">
        <div className="font-semibold text-zinc-900 mb-2">Yours faithfully,</div>

        <div className="h-20 min-w-[220px] flex items-center justify-end p-1">
          {expertSig ? (
            <img
              src={expertSig}
              alt="Expert Digital Signature"
              className="h-16 w-auto object-contain max-w-[260px] border-b border-zinc-300 pb-1"
            />
          ) : (
            <div className="h-14 w-52 border-b-2 border-dashed border-zinc-400 flex items-center justify-center text-xs text-zinc-400 italic">
              [Signature Required]
            </div>
          )}
        </div>

        <div className="font-serif font-bold text-zinc-950 text-[13px] pt-1">
          Name &amp; Signature of the Expert with Date
        </div>
        <div className="text-xs font-semibold text-zinc-700">
          {member.name} ({acceptedDate})
        </div>
      </div>
    </div>
  );
}

/**
 * Fullscreen / High-Fidelity Modal for COE to View the Official Signed Acceptance Form
 */
export function ScrutinyAcceptanceModal({
  member,
  isOpen,
  onClose,
  examSession = "APR/MAY 2026",
  coeSignatureUrl = "",
  allocatedAssignments = []
}) {
  const [activeDocTab, setActiveDocTab] = useState("acceptance"); // "acceptance" | "order"

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "auto";
    }
    return () => {
      document.body.style.overflow = "auto";
    };
  }, [isOpen]);

  if (!isOpen || !member) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto animate-in fade-in duration-200">
      {/* Dedicated Print Isolation Stylesheet */}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 6mm 10mm 6mm 10mm;
          }
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            width: 100% !important;
            height: 100% !important;
            max-height: 100% !important;
            overflow: hidden !important;
          }
          body * {
            visibility: hidden !important;
          }
          #printable-scrutiny-dossier,
          #printable-scrutiny-dossier *,
          #printable-appointment-order,
          #printable-appointment-order *,
          #printable-acceptance-form,
          #printable-acceptance-form * {
            visibility: visible !important;
          }
          #printable-scrutiny-dossier {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: transparent !important;
            display: block !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            page-break-after: avoid !important;
            break-after: avoid !important;
          }
          #printable-appointment-order,
          #printable-acceptance-form {
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
            margin: 0 !important;
            border-radius: 0 !important;
            max-width: 100% !important;
            width: 100% !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            page-break-after: avoid !important;
            break-after: avoid !important;
          }
          .no-print,
          header,
          nav,
          footer {
            display: none !important;
          }
        }
      `}</style>
      <div className="relative w-full max-w-4xl bg-zinc-100 rounded-3xl shadow-2xl border border-zinc-300 overflow-hidden flex flex-col max-h-[95vh]">
        {/* Modal Top Header */}
        <div className="bg-gradient-to-r from-[#120c7a] via-[#1a1490] to-indigo-900 px-6 py-4 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shrink-0 shadow-md">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
              <FileCheck2 className="h-5 w-5 text-emerald-300" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-serif font-black text-base sm:text-lg tracking-wide text-white">
                  {member.name} — Scrutiny Dossier
                </h3>
                {member.accepted ? (
                  <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>Signed Acceptance Verified</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/40">
                    Acceptance Pending
                  </span>
                )}
              </div>
              <p className="text-xs text-indigo-200 font-medium">
                {member.department} • {member.designation || "External Expert"} • {member.affiliation || "Scrutiny Member"}
              </p>
            </div>
          </div>

          {/* Action Tabs & Controls */}
          <div className="flex items-center gap-2 self-end sm:self-center">
            {/* Tab switch between Acceptance Form and Appointment Order */}
            <div className="inline-flex rounded-xl bg-white/10 p-1 border border-white/15 text-xs font-bold">
              <button
                type="button"
                onClick={() => setActiveDocTab("acceptance")}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${activeDocTab === "acceptance"
                  ? "bg-white text-[#120c7a] shadow-xs"
                  : "text-white/80 hover:text-white"
                  }`}
              >
                Form of Acceptance
              </button>
              <button
                type="button"
                onClick={() => setActiveDocTab("order")}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${activeDocTab === "order"
                  ? "bg-white text-[#120c7a] shadow-xs"
                  : "text-white/80 hover:text-white"
                  }`}
              >
                Appointment Order
              </button>
            </div>

            {/* Print Button */}
            <button
              type="button"
              onClick={() => window.print()}
              className="p-2 sm:px-3 sm:py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 border border-white/20 transition-all cursor-pointer"
              title="Print Document"
            >
              <Printer className="h-4 w-4" />
              <span className="hidden sm:inline">Print / PDF</span>
            </button>

            {/* Close Button */}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 hover:text-white transition-all cursor-pointer"
              title="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Canvas */}
        <div id="printable-scrutiny-dossier" className="flex-1 overflow-y-auto p-4 sm:p-8 bg-zinc-200/60">
          {activeDocTab === "acceptance" ? (
            <ScrutinyAcceptanceFormDoc
              member={member}
              examSession={examSession}
              allocatedAssignments={allocatedAssignments}
            />
          ) : (
            <ScrutinyAppointmentOrderDoc
              member={member}
              examSession={examSession}
              coeSignatureUrl={coeSignatureUrl}
              allocatedAssignments={allocatedAssignments}
            />
          )}
        </div>

        {/* Modal Footer */}
        <div className="bg-white px-6 py-3 border-t border-zinc-200 flex items-center justify-between text-xs text-zinc-500 font-semibold shrink-0">
          <div className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-zinc-400" />
            <span>Autonomous Examination Board • Strictly Confidential COE Record</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold transition-all cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

