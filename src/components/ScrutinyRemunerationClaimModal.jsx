import React, { useState, useEffect } from "react";
import {
  FileText,
  DollarSign,
  Printer,
  Download,
  X,
  CheckCircle2,
  Car,
  Save,
  Lock,
  Building,
  UserCheck,
  RefreshCw,
  AlertCircle,
  CreditCard,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  Edit3,
  Globe,
  Building2
} from "lucide-react";
import { db } from "../firebase";
import { doc, updateDoc, serverTimestamp, onSnapshot } from "firebase/firestore";
import { formatDMY } from "./ScrutinyAppointmentAndAcceptanceModal";

/**
 * Universal resolver to extract bank account details for a scrutiny member
 * Checks member.bankDetails, member.claimBillData, member.bank_details, or direct properties
 */
export function getEffectiveBankDetails(m) {
  if (!m) return {};
  const b = m.bankDetails || m.claimBillData || m.bank_details || {};
  return {
    accHolderName: b.accHolderName || b.accountHolderName || b.holderName || m.accHolderName || m.accountHolderName || m.name || "",
    bankName: b.bankName || b.bank_name || m.bankName || m.bank || "",
    branchName: b.branchName || b.branch_name || b.branch || m.branchName || m.branch || "",
    accountNumber: b.accountNumber || b.account_number || b.accNo || m.accountNumber || m.account_number || "",
    ifscCode: (b.ifscCode || b.ifsc_code || b.ifsc || m.ifscCode || m.ifsc || "").toUpperCase(),
    accountType: b.accountType || b.account_type || m.accountType || "Savings (SB)"
  };
}

/**
 * Convert number to words in Indian numbering system
 * e.g., 2800 -> TWO THOUSAND EIGHT HUNDRED
 */
export function numberToWordsIndian(num) {
  if (!num || isNaN(num)) return "ZERO";
  const a = [
    "", "ONE ", "TWO ", "THREE ", "FOUR ", "FIVE ", "SIX ", "SEVEN ", "EIGHT ", "NINE ", "TEN ",
    "ELEVEN ", "TWELVE ", "THIRTEEN ", "FOURTEEN ", "FIFTEEN ", "SIXTEEN ", "SEVENTEEN ", "EIGHTEEN ", "NINETEEN "
  ];
  const b = ["", "", "TWENTY ", "THIRTY ", "FORTY ", "FIFTY ", "SIXTY ", "SEVENTY ", "EIGHTY ", "NINETY "];

  const n = ("000000000" + Math.floor(num)).substr(-9).match(/^(\d{2})(\d{2})(\d{2})(\d{1})(\d{2})$/);
  if (!n) return "";
  let str = "";
  str += Number(n[1]) !== 0 ? (a[Number(n[1])] || b[n[1][0]] + a[n[1][1]]) + "CRORE " : "";
  str += Number(n[2]) !== 0 ? (a[Number(n[2])] || b[n[2][0]] + a[n[2][1]]) + "LAKH " : "";
  str += Number(n[3]) !== 0 ? (a[Number(n[3])] || b[n[3][0]] + a[n[3][1]]) + "THOUSAND " : "";
  str += Number(n[4]) !== 0 ? (a[Number(n[4])] || b[n[4][0]] + a[n[4][1]]) + "HUNDRED " : "";
  str += Number(n[5]) !== 0 ? ((str !== "") ? "AND " : "") + (a[Number(n[5])] || b[n[5][0]] + a[n[5][1]]) : "";
  return str.trim();
}

/**
 * Generate official Scrutiny Claim Number
 * e.g. APR-26/00004 or NOV-26/00004
 */
export function generateClaimNo(member, examSession = "APR / MAY 26", index = 4) {
  if (member?.claimNo) return member.claimNo;
  const s = String(examSession || "APR / MAY 26").toUpperCase();
  const tag = s.includes("APR") || s.includes("MAY") ? "APR" : "NOV";
  const yearMatch = s.match(/\d{2,4}/);
  const yr = yearMatch ? yearMatch[0].slice(-2) : "26";
  const numPart = member?.id?.replace(/[^\d]/g, "").slice(-5) || String(index).padStart(5, "0");
  return `${tag}-${yr}/${numPart.padStart(5, "0")}`;
}

/**
 * Resolve exact number of question papers / sets scrutinized for an assignment:
 * - Default: 1 question paper / 1 set (Rs. 350)
 * - Only if explicitly allocated both sets ("both" / 2 sets) -> count = 2 (Rs. 700)
 * - NOTE: Never fall back to paper setter's `numSets === 2`, because paper setters
 *   almost always create 2 sets, but a scrutiny member is often allocated only 1 paper.
 */
export function getScrutinySetsCount(ass, report = null, member = null) {
  // 1. Physical paper check: If the question paper only has 1 set in the assignment
  // (e.g. Engineering Graphics where setter created only 1 set, or numSets !== 2 and no paperB),
  // it is physically impossible to have scrutinized 2 sets. It MUST be 1.
  const hasTwoSets = Boolean(
    Number(ass?.numSets) === 2 ||
    ass?.submittedPaperB ||
    ass?.draftPaperB
  );
  if (!hasTwoSets) {
    return 1;
  }

  // 2. Check member's allocatedQpSets dictionary
  const memberScope = member?.allocatedQpSets?.[ass?.id];
  if (memberScope === "setA" || memberScope === "setB" || memberScope === "single" || memberScope === 1) return 1;
  if (memberScope === "both" || memberScope === 2) return 2;

  // 3. Check assignment-level scrutinyAllocations for this specific member
  const assMemberScope = ass?.scrutinyAllocations?.[member?.id]?.allocatedSets;
  if (assMemberScope === "setA" || assMemberScope === "setB" || assMemberScope === "single" || assMemberScope === 1) return 1;
  if (assMemberScope === "both" || assMemberScope === 2) return 2;

  // 4. Explicit allocatedSets on assignment
  const assScope = ass?.allocatedSets;
  if (assScope === "setA" || assScope === "setB" || assScope === "single" || assScope === 1) return 1;
  if (assScope === "both" || assScope === 2) return 2;

  // 5. Scrutiny report explicit allocatedSets (only valid if Set B was actually scrutinized)
  const reportScope = report?.allocatedSets;
  if (reportScope === "setA" || reportScope === "setB" || reportScope === "single" || reportScope === 1) return 1;
  if (reportScope === "both" || reportScope === 2) {
    const hasChecklistB = report?.checklistB && Object.keys(report.checklistB).length > 0;
    const hasSetBReviewed = report?.setB && Array.isArray(report.setB) && report.setB.some(q => q.status !== null || q.observation || q.suggestedCorrection);
    if (hasChecklistB || hasSetBReviewed) {
      return 2;
    }
  }

  // 6. Default is 1 question paper (Rs. 350.00)
  return 1;
}

/**
 * Printable Document: Claim Form for Scrutiny Board Member
 * Strictly matching autonomous examination claim format with Bank Account Remittance table
 * - Sets-based Question Paper count: 1 set = 1 paper (₹350), 2 sets = 2 papers (₹700)
 * - TA rule: km > 100 => Rs. 500, km > 0 && km <= 100 => Rs. 350, km === 0 => Rs. 0
 * - Remuneration per paper: Rs. 350
 */
export function ScrutinyRemunerationClaimDoc({
  member,
  allocatedAssignments = [],
  scrutinyReportsMap = {},
  travelKm = 0,
  bankDetails = null,
  examSession = "APR / MAY 26",
  claimDate = null
}) {
  if (!member) return null;

  const claimNo = member.claimNo || generateClaimNo(member, examSession);
  const formattedClaimDate = claimDate || member.claimDate || formatDMY(new Date());

  // Filter completed/submitted assignments for scrutiny
  const completedAssignments = allocatedAssignments.length > 0
    ? allocatedAssignments
    : [{ subjectCode: "COURSE", subjectTitle: "Allocated Question Paper" }];

  const memberBank = getEffectiveBankDetails(member);
  const b = {
    accHolderName: bankDetails?.accHolderName || memberBank.accHolderName || member.name || "—",
    bankName: bankDetails?.bankName || memberBank.bankName || "—",
    branchName: bankDetails?.branchName || memberBank.branchName || "—",
    accountNumber: bankDetails?.accountNumber || memberBank.accountNumber || "—",
    ifscCode: (bankDetails?.ifscCode || memberBank.ifscCode || "—").toUpperCase(),
    accountType: bankDetails?.accountType || memberBank.accountType || "Savings (SB)"
  };

  // Compute sets-based counts and amounts for each subject
  const itemsWithCounts = completedAssignments.map((ass) => {
    const report = scrutinyReportsMap?.[ass.id] || ass.scrutinyReport || null;
    const count = getScrutinySetsCount(ass, report, member);
    const amount = count * 350;
    return {
      ass,
      count,
      amount,
      setsLabel: count === 2 ? "2 Sets (Set A & Set B)" : "1 Set"
    };
  });

  const papersCount = itemsWithCounts.reduce((acc, it) => acc + it.count, 0);
  const subTotal = papersCount * 350;

  // TA calculation based on user rule:
  // For Physical: if km > 100 = Rs. 500, if km > 0 and <= 100 = Rs. 350, if km = 0 = Rs. 0
  // For Online: strictly Rs. 0.00 (TA not valid / not allowed)
  const isOnlineMode = String(member?.mode || "").toLowerCase() === "online";
  const kmNum = isOnlineMode ? 0 : (Number(travelKm !== undefined && travelKm !== null ? travelKm : member.travelKm) || 0);
  const taAmount = isOnlineMode ? 0 : (kmNum > 100 ? 500 : (kmNum > 0 ? 350 : 0));
  const totalAmount = subTotal + taAmount;
  const amountInWords = numberToWordsIndian(totalAmount);

  return (
    <div className="bg-white text-black p-8 sm:p-12 rounded-2xl shadow-lg border border-zinc-400 max-w-[850px] mx-auto font-sans leading-normal text-[12px] sm:text-[13px] select-text">
      {/* 1. Official Header */}
      <div className="text-center space-y-0.5 border-b-2 border-black pb-3">
        <h3 className="font-serif font-black text-base sm:text-[17px] text-zinc-950 tracking-tight">
          C.K.College of Engineering and Technology (Autonomous)
        </h3>
        <p className="font-serif text-[12px] text-zinc-800">
          Jayaram Nagar,Chellangkuppam
        </p>
        <h4 className="font-sans font-black text-[12px] sm:text-[13px] uppercase tracking-wider text-zinc-900 pt-1">
          OFFICE OF THE CONTROLLER OF EXAMINATIONS
        </h4>
        <h5 className="font-sans font-extrabold text-[12px] uppercase text-zinc-900">
          END SEMESTER EXAMINATIONS - {examSession.toUpperCase()}
        </h5>
        <h5 className="font-serif font-black text-sm sm:text-base underline uppercase text-zinc-950 pt-1.5">
          Claim form for Scrutiny Board Member
        </h5>
      </div>

      {/* 2. Claim No & Date Meta Bar */}
      <div className="flex items-center justify-between pt-3 pb-2 font-bold text-[13px] text-zinc-950">
        <div>
          <span>Claim No. : </span>
          <span className="font-mono font-black">{claimNo}</span>
        </div>
        <div>
          <span>Date : </span>
          <span>{formattedClaimDate}</span>
        </div>
      </div>

      {/* 3. Table 1: Personal Information */}
      <div className="border border-black overflow-hidden mb-3">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-black font-bold bg-zinc-100/60">
              <th className="p-2.5 border-r border-black w-1/2 text-center">
                Name, Designation &amp; Department
              </th>
              <th className="p-2.5 text-center">
                College Code &amp; Name
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="p-2.5 border-r border-black font-semibold align-middle text-center">
                <div>{member.name}, {member.designation || "Assistant professor"} &amp; {member.department || "MECH"}</div>
                <div className="text-[11px] font-bold text-zinc-600 mt-0.5">
                  [Scrutiny Mode: {isOnlineMode ? "Online (Virtual Session)" : "Physical (In-Person Attendance)"}]
                </div>
              </td>
              <td className="p-2.5 font-semibold align-middle text-center">
                {member.collegeCode ? `${member.collegeCode} - ` : ""}
                {member.affiliation || "University College of Engineering, Panruti"}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* 3B. Table 1B: Bank Account Details for Electronic Remittance */}
      <div className="border border-black overflow-hidden mb-4">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-black font-bold bg-zinc-100/60">
              <th colSpan={4} className="p-2 text-center uppercase tracking-wider text-xs">
                Bank Account Details for Remittance (NEFT / RTGS / Direct Credit)
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black text-xs">
            <tr>
              <td className="p-2 border-r border-black font-bold w-1/4">Account Holder Name:</td>
              <td className="p-2 border-r border-black font-semibold w-1/4">{b.accHolderName || member.name || "—"}</td>
              <td className="p-2 border-r border-black font-bold w-1/4">Bank Name:</td>
              <td className="p-2 font-semibold w-1/4">{b.bankName || "—"}</td>
            </tr>
            <tr>
              <td className="p-2 border-r border-black font-bold">Branch Name &amp; City:</td>
              <td className="p-2 border-r border-black font-semibold">{b.branchName || "—"}</td>
              <td className="p-2 border-r border-black font-bold">Account Type:</td>
              <td className="p-2 font-semibold">{b.accountType || "Savings (SB)"}</td>
            </tr>
            <tr>
              <td className="p-2 border-r border-black font-bold">Account Number:</td>
              <td className="p-2 border-r border-black font-mono font-bold text-emerald-900 tracking-wider">
                {b.accountNumber || "—"}
              </td>
              <td className="p-2 border-r border-black font-bold">IFSC Code:</td>
              <td className="p-2 font-mono font-bold text-indigo-950 tracking-wider">
                {b.ifscCode ? String(b.ifscCode).toUpperCase() : "—"}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* 4. Section Title: Details of papers */}
      <div className="text-center py-1">
        <h4 className="font-bold underline text-[13px] text-zinc-950">
          Details of the question papers scrutinised
        </h4>
      </div>

      {/* 5. Table 2: Scrutinised Question Papers & Remuneration (Accurate Sets Count) */}
      <div className="border border-black overflow-hidden mt-1 mb-3">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-black font-bold bg-zinc-100/60 text-center">
              <th className="p-2 border-r border-black w-12">
                Sl. No.
              </th>
              <th className="p-2 border-r border-black text-left">
                Course Code / Course Name
              </th>
              <th className="p-2 border-r border-black w-36">
                No. of question papers scrutinised
              </th>
              <th className="p-2 w-36 text-right">
                Renumeration Amount (Rs.)
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black">
            {itemsWithCounts.map((item, idx) => (
              <tr key={item.ass.id || idx}>
                <td className="p-2 border-r border-black text-center font-bold">
                  {idx + 1}
                </td>
                <td className="p-2 border-r border-black font-semibold">
                  <div>
                    <span className="font-mono font-bold">{item.ass.subjectCode}</span>
                    <span> - </span>
                    <span>{item.ass.subjectTitle || item.ass.subjectName || "Subject"}</span>
                  </div>
                  <div className="text-[11px] text-zinc-600 font-semibold mt-0.5">
                    [{item.setsLabel}]
                  </div>
                </td>
                <td className="p-2 border-r border-black text-center font-bold font-mono">
                  {item.count}
                </td>
                <td className="p-2 text-right font-mono font-bold">
                  {item.amount.toFixed(2)}
                </td>
              </tr>
            ))}

            {/* Sub Total Row */}
            <tr className="border-t-2 border-black font-bold bg-zinc-50">
              <td colSpan={2} className="p-2 border-r border-black text-right pr-4">
                Sub Total
              </td>
              <td className="p-2 border-r border-black text-center font-mono font-bold">
                {papersCount}
              </td>
              <td className="p-2 text-right font-mono font-black">
                {subTotal.toFixed(2)}
              </td>
            </tr>

            {/* TA Amount Row */}
            <tr className="border-t border-black bg-white">
              <td colSpan={3} className="p-2 border-r border-black text-xs text-zinc-700 italic">
                * TA - Travelling Allowance (only to the external examiners)
                {isOnlineMode ? (
                  <span className="font-sans font-bold text-sky-800 not-italic ml-1">
                    [Online Scrutiny Mode — Travelling Allowance (TA) Not Valid / Not Applicable]
                  </span>
                ) : kmNum > 0 ? (
                  <span className="font-sans font-bold text-zinc-900 not-italic ml-1">
                    [Distance: {kmNum} km {kmNum > 100 ? "(> 100 km → ₹500)" : "(1 – 100 km → ₹350)"}]
                  </span>
                ) : (
                  <span className="font-sans font-bold text-zinc-600 not-italic ml-1">
                    [Distance: 0 km (Local Examiner / No TA claim)]
                  </span>
                )}
              </td>
              <td className="p-2 text-right font-mono font-black">
                {taAmount.toFixed(2)}
              </td>
            </tr>

            {/* Total Row */}
            <tr className="border-t-2 border-black font-black bg-zinc-100/80 text-[13px]">
              <td colSpan={3} className="p-2 border-r border-black text-right pr-4 uppercase">
                Total
              </td>
              <td className="p-2 text-right font-mono text-[14px]">
                {totalAmount.toFixed(2)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* 6. Amount in Words */}
      <div className="pt-1 pb-4 font-bold text-[13px] text-zinc-950">
        <span>(Received Rs. </span>
        <span className="font-mono font-black">{totalAmount.toFixed(2)}</span>
        <span> (Rupees </span>
        <span className="uppercase font-black">{amountInWords}</span>
        <span> ONLY))</span>
      </div>

      {/* 7. Signature of Scrutiny Board Member */}
      <div className="pt-6 pb-6 flex flex-col items-end text-right">
        <div className="h-16 min-w-[200px] flex items-center justify-end mb-1">
          {member.signatureUrl ? (
            <img
              src={member.signatureUrl}
              alt="Member Digital Signature"
              className="h-14 w-auto object-contain max-w-[220px]"
            />
          ) : (
            <div className="w-48 border-b border-black pb-1"></div>
          )}
        </div>
        <div className="font-serif font-bold text-zinc-950 text-[13px]">
          Signature of the Scrutiny Board Member
        </div>
        <div className="text-[10px] text-zinc-600 font-medium">
          (To be signed on Revenue Stamp if exceed Rs.5000)
        </div>
      </div>

      {/* 8. Office Use Section */}
      <div className="border-t-2 border-black pt-3 space-y-4">
        <div className="text-center font-serif font-black text-xs uppercase tracking-wider">
          FOR OFFICE USE ONLY
        </div>

        <div className="flex items-center justify-between font-bold text-xs pt-1">
          <div>Verified: Passed for Payment</div>
          <div>Payment Mode: Cash / NFET</div>
        </div>

        <div className="flex items-center justify-between font-bold text-xs pt-6">
          <div className="w-1/3">
            <span>Date: </span>
            <span className="underline decoration-dotted underline-offset-4">{formattedClaimDate}</span>
          </div>
          <div className="w-1/3 text-center">Verified by</div>
          <div className="w-1/3 text-right">CONTROLLER OF EXAMINATIONS</div>
        </div>
      </div>
    </div>
  );
}

/**
 * Modal Wrapper for Generating & Printing the Remuneration Claim Form
 * Includes 2-Step Workflow:
 * - Step 1: Input Bank Account & Travel (KM) Details Intake Form
 * - Step 2: Official Printable Claim Dossier with direct NEFT/RTGS bank details & dynamic 2-sets calculation
 */
export default function ScrutinyRemunerationClaimModal({
  member,
  allocatedAssignments = [],
  scrutinyReportsMap = {},
  isOpen,
  onClose,
  examSession = "APR / MAY 26",
  isCoeView = false,
  initialStep = null,
  onKmSaved = null
}) {
  const [liveMember, setLiveMember] = useState(member);

  useEffect(() => {
    setLiveMember(member);
  }, [member]);

  // Real-time live Firestore listener for this specific member doc
  useEffect(() => {
    if (!isOpen || !member?.id) return;
    const unsub = onSnapshot(doc(db, "coe_scrutiny_members", member.id), (docSnap) => {
      if (docSnap.exists()) {
        setLiveMember({ id: docSnap.id, ...docSnap.data() });
      }
    }, (err) => {
      console.warn("Live scrutiny member listener error:", err);
    });
    return () => unsub();
  }, [isOpen, member?.id]);

  const effectiveMember = liveMember || member;
  const initialBank = getEffectiveBankDetails(effectiveMember);

  // Check if claim has already been submitted and locked
  const isClaimSubmitted = Boolean(
    effectiveMember?.claimSubmitted === true ||
    effectiveMember?.claimStatus === "SUBMITTED" ||
    effectiveMember?.claimSubmittedAt ||
    (initialBank.accountNumber && effectiveMember?.claimGeneratedAt)
  );

  // Step State: "intake" (Bank & Travel Details) or "dossier" (Official Claim Form)
  const [step, setStep] = useState(() => {
    if (initialStep) return initialStep;
    if (isCoeView) return "dossier";
    if (isClaimSubmitted) return "dossier";
    return "intake";
  });

  // Intake States
  const [kmInput, setKmInput] = useState(
    effectiveMember?.travelKm !== undefined && effectiveMember?.travelKm !== null ? String(effectiveMember.travelKm) : ""
  );
  const [accHolderName, setAccHolderName] = useState(
    initialBank.accHolderName || effectiveMember?.name || ""
  );
  const [bankName, setBankName] = useState(initialBank.bankName || "");
  const [branchName, setBranchName] = useState(initialBank.branchName || "");
  const [accountNumber, setAccountNumber] = useState(initialBank.accountNumber || "");
  const [confirmAccountNumber, setConfirmAccountNumber] = useState(initialBank.accountNumber || "");
  const [ifscCode, setIfscCode] = useState(initialBank.ifscCode || "");
  const [accountType, setAccountType] = useState(initialBank.accountType || "Savings (SB)");

  const [isSaving, setIsSaving] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    const m = effectiveMember;
    if (!m) return;
    const b = getEffectiveBankDetails(m);

    if (m.travelKm !== undefined && m.travelKm !== null) {
      const isOnline = String(m.mode || "").toLowerCase() === "online";
      setKmInput(isOnline ? "0" : String(m.travelKm));
    }
    if (b.accHolderName) setAccHolderName(b.accHolderName);
    if (b.bankName) setBankName(b.bankName);
    if (b.branchName) setBranchName(b.branchName);
    if (b.accountNumber) {
      setAccountNumber(b.accountNumber);
      setConfirmAccountNumber(b.accountNumber);
    }
    if (b.ifscCode) setIfscCode(b.ifscCode);
    if (b.accountType) setAccountType(b.accountType);

    if (isCoeView || b.accountNumber || isClaimSubmitted) {
      if (!initialStep || initialStep === "dossier") {
        setStep("dossier");
      }
    }
  }, [effectiveMember, isCoeView, isClaimSubmitted, initialStep]);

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

  // Question Papers calculation
  const completedAssignments = allocatedAssignments.length > 0
    ? allocatedAssignments
    : [{ subjectCode: "COURSE", subjectTitle: "Allocated Question Paper" }];

  const itemsWithCounts = completedAssignments.map((ass) => {
    const report = scrutinyReportsMap?.[ass.id] || ass.scrutinyReport || null;
    const count = getScrutinySetsCount(ass, report, member);
    const amount = count * 350;
    return {
      ass,
      count,
      amount,
      setsLabel: count === 2 ? "2 Sets (Set A & Set B)" : "1 Set"
    };
  });

  const totalPapers = itemsWithCounts.reduce((acc, it) => acc + it.count, 0);
  const subTotal = totalPapers * 350;

  // Strict Scrutiny Mode resolution
  const isOnlineMode = String(effectiveMember?.mode || member?.mode || "").toLowerCase() === "online";
  const currentKm = isOnlineMode ? 0 : (Number(kmInput) || 0);
  const calculatedTa = isOnlineMode ? 0 : (currentKm > 100 ? 500 : (currentKm > 0 ? 350 : 0));
  const totalAmount = subTotal + calculatedTa;

  // Handle Save Intake Details (KM and Bank Details)
  const handleSaveIntakeDetails = async (e) => {
    if (e) e.preventDefault();
    if (isClaimSubmitted) {
      setStep("dossier");
      return;
    }
    setValidationError("");

    // Validate Travel Distance (Strictly enforced: for Physical only; for Online, TA is strictly waived to 0)
    if (!isOnlineMode) {
      if (kmInput === "" || isNaN(kmInput) || Number(kmInput) < 0) {
        setValidationError("Please enter a valid travel distance in kilometers (e.g. 45 or 120). Enter 0 for Local.");
        return;
      }
    }

    // Validate Bank Details
    if (!bankName.trim()) {
      setValidationError("Please enter your Bank Name (e.g. State Bank of India, Indian Bank).");
      return;
    }
    if (!accountNumber.trim()) {
      setValidationError("Please enter your Bank Account Number.");
      return;
    }
    if (accountNumber.trim() !== confirmAccountNumber.trim()) {
      setValidationError("Account Number and Confirm Account Number do not match. Please verify.");
      return;
    }
    if (!ifscCode.trim() || ifscCode.trim().length < 4) {
      setValidationError("Please enter a valid Bank IFSC Code (e.g. SBIN0001234).");
      return;
    }

    setIsSaving(true);
    try {
      const valKm = isOnlineMode ? 0 : Number(kmInput);
      const valTa = isOnlineMode ? 0 : (valKm > 100 ? 500 : (valKm > 0 ? 350 : 0));
      const bankObj = {
        accHolderName: accHolderName.trim() || member.name || "",
        bankName: bankName.trim(),
        branchName: branchName.trim(),
        accountNumber: accountNumber.trim(),
        ifscCode: ifscCode.trim().toUpperCase(),
        accountType: accountType || "Savings (SB)"
      };

      const nowIso = new Date().toISOString();
      const updatedPayload = {
        travelKm: valKm,
        taAmount: valTa,
        mode: effectiveMember?.mode || member?.mode || "Physical",
        bankDetails: bankObj,
        claimSubmitted: true,
        claimStatus: "SUBMITTED",
        claimSubmittedAt: nowIso,
        claimGeneratedAt: nowIso,
        totalClaimAmount: totalAmount,
        totalPapersClaimed: totalPapers,
        claimNo: member.claimNo || generateClaimNo(member, examSession),
        updatedAt: serverTimestamp()
      };

      await updateDoc(doc(db, "coe_scrutiny_members", member.id), updatedPayload);

      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);

      const mergedMember = {
        ...member,
        ...updatedPayload
      };

      if (onKmSaved) {
        onKmSaved(mergedMember);
      }

      // Transition to Step 2: The Official Claim Dossier
      setStep("dossier");
    } catch (err) {
      console.error("Save claim remittance details error:", err);
      setValidationError("Failed to save details: " + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl bg-zinc-100 rounded-3xl shadow-2xl border border-zinc-300 overflow-hidden flex flex-col max-h-[96vh]">

        {/* ========================================================================= */}
        {/* TOP CONTROL HEADER */}
        {/* ========================================================================= */}
        <div className="bg-gradient-to-r from-[#120c7a] via-[#1a1490] to-indigo-900 px-6 py-4 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shrink-0 shadow-md">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
              <DollarSign className="h-5 w-5 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-serif font-black text-base sm:text-lg tracking-wide text-white">
                  Scrutiny Board Remuneration &amp; TA Claim
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/20 border border-white/30 text-amber-200">
                  {step === "intake" ? "Step 1: Remittance Details" : "Step 2: Official Claim Dossier"}
                </span>
              </div>
              <p className="text-xs text-indigo-200 font-medium mt-0.5">
                {member.name} • {member.department} • Rate: ₹350 / paper + TA
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center">
            {step === "dossier" && (
              <>
                {/* Back to Edit Button (Visible if NOT submitted, or if isCoeView to view intake details) */}
                {(!isClaimSubmitted || isCoeView) && (
                  <button
                    type="button"
                    onClick={() => setStep("intake")}
                    className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 border border-white/20 transition-all cursor-pointer shadow-xs"
                    title={isCoeView ? "View Member Bank and Travel Intake Details" : "Edit Bank and Travel Details"}
                  >
                    <Edit3 className="h-3.5 w-3.5 text-amber-300" />
                    <span>{isCoeView ? "View Intake Details" : "Edit Details"}</span>
                  </button>
                )}

                {isClaimSubmitted && (
                  <div className="px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 text-xs font-bold flex items-center gap-1.5 border border-emerald-400/40 shadow-xs">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Claim Submitted &amp; Locked</span>
                  </div>
                )}

                {/* Print Button */}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
                  title="Print Remuneration Claim Form"
                >
                  <Printer className="h-4 w-4" />
                  <span>Print Claim Form</span>
                </button>
              </>
            )}

            {step === "intake" && member.bankDetails?.accountNumber && (
              <button
                type="button"
                onClick={() => setStep("dossier")}
                className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 border border-white/20 transition-all cursor-pointer shadow-xs"
                title="View existing claim dossier"
              >
                <span>View Claim Form</span>
                <ChevronRight className="h-3.5 w-3.5 text-amber-300" />
              </button>
            )}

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

        {/* ========================================================================= */}
        {/* STEP 1: INTAKE VIEW (BANK ACCOUNT DETAILS & TRAVEL KM FORM) */}
        {/* ========================================================================= */}
        {step === "intake" && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50">

            {/* Banner explaining the intake step */}
            {isClaimSubmitted ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-300 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-emerald-950 font-medium">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-emerald-900">
                      Remuneration Claim Form Submitted &amp; Locked
                    </h4>
                    <p className="text-emerald-800 mt-0.5">
                      This claim form has already been officially submitted. Bank account and travel details are locked and cannot be edited.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStep("dossier")}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shrink-0 cursor-pointer shadow-xs transition-all"
                >
                  View Official Claim Form ➔
                </button>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-indigo-950 font-medium">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <CreditCard className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-indigo-900">
                      Provide Remittance &amp; Travel Details
                    </h4>
                    <p className="text-zinc-600 mt-0.5">
                      Please provide your travelling distance and bank account details. This information will be printed on the official claim bill for direct electronic remuneration transfer.
                    </p>
                  </div>
                </div>
                {member.bankDetails?.accountNumber && (
                  <button
                    type="button"
                    onClick={() => setStep("dossier")}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shrink-0 cursor-pointer shadow-xs transition-all"
                  >
                    Skip to Claim Form ➔
                  </button>
                )}
              </div>
            )}

            {validationError && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                <span>{validationError}</span>
              </div>
            )}

            {/* CARD 1: Question Papers Scrutinised Breakdown (Respecting 2-Sets Count) */}
            <div className="bg-white rounded-2xl border border-zinc-200 p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[#120c7a]" />
                  <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wide">
                    Question Papers Scrutinised Summary
                  </h4>
                </div>
                <div className="text-xs font-bold text-[#120c7a]">
                  Total: {totalPapers} {totalPapers === 1 ? "Paper" : "Papers"} (₹{subTotal.toFixed(2)})
                </div>
              </div>

              <div className="divide-y divide-zinc-100 text-xs">
                {itemsWithCounts.map((item, idx) => (
                  <div key={item.ass.id || idx} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex-1">
                      <div className="font-bold text-zinc-800">
                        <span className="font-mono text-[#120c7a]">{item.ass.subjectCode}</span>
                        <span> - </span>
                        <span>{item.ass.subjectTitle || item.ass.subjectName}</span>
                      </div>
                      <div className="text-[11px] text-zinc-500 font-medium flex items-center gap-2 mt-0.5">
                        <span className="font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                          {item.setsLabel}
                        </span>
                        <span>• Scrutinised Papers: <strong>{item.count}</strong></span>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-zinc-900">
                        ₹{item.amount.toFixed(2)}
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        ({item.count} × ₹350)
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* CARD 2: Travel Distance (KM) & Travelling Allowance (TA) */}
            <div className="bg-white rounded-2xl border border-zinc-200 p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <Car className="h-4 w-4 text-[#120c7a]" />
                  <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wide">
                    Travel Distance &amp; Travelling Allowance (TA)
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  {isOnlineMode ? (
                    <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 flex items-center gap-1">
                      <Globe className="h-3 w-3 text-sky-600" />
                      Online Mode — TA ₹0.00 (Not Valid)
                    </span>
                  ) : (
                    <span className="text-xs font-bold text-indigo-700">
                      {currentKm > 100 ? "> 100 km → ₹500.00" : currentKm > 0 ? "1 – 100 km → ₹350.00" : "0 km → ₹0.00"}
                    </span>
                  )}
                </div>
              </div>

              {isOnlineMode ? (
                <div className="p-4 rounded-xl bg-sky-50 border border-sky-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                      <Globe className="h-5 w-5" />
                    </div>
                    <div>
                      <h5 className="font-extrabold text-xs text-sky-950 uppercase tracking-wide">
                        Online Scrutiny Mode — TA Not Valid
                      </h5>
                      <p className="text-xs text-sky-900 font-medium mt-0.5">
                        This scrutiny board session was conducted online/virtually. As per institutional COE examination guidelines, Travelling Allowance (TA) is not applicable (TA Amount = ₹0.00). Paper scrutiny remuneration (₹350/set) will be directly transferred to your bank account.
                      </p>
                    </div>
                  </div>
                  <div className="px-3 py-1.5 rounded-lg bg-sky-100 border border-sky-300 text-sky-950 font-black text-xs shrink-0 font-mono">
                    TA: ₹0.00
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                  <div className="sm:col-span-6 space-y-1.5">
                    <label className="text-xs font-bold text-zinc-800 block">
                      Travel Distance (in Kilometers) *
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min="0"
                        max="3000"
                        step="1"
                        value={kmInput}
                        disabled={isClaimSubmitted || isSaving}
                        onChange={(e) => setKmInput(e.target.value)}
                        placeholder="e.g. 45 or 120"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/20 text-xs font-black font-mono bg-white text-zinc-900 disabled:bg-zinc-100 disabled:text-zinc-500"
                      />
                      <span className="absolute right-3.5 top-2.5 text-xs font-bold text-zinc-400">
                        KM
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 font-medium">
                      Distance from your institution / residence to CKCET Autonomous Exam Cell (0 for Local).
                    </p>
                  </div>

                  <div className="sm:col-span-6 p-3.5 rounded-xl bg-slate-50 border border-zinc-200 space-y-1.5">
                    <div className="text-xs font-bold text-zinc-700">Institutional TA Norms (Physical Mode):</div>
                    <div className="text-[11px] text-zinc-600 space-y-1">
                      <div className="flex items-center justify-between">
                        <span>• Local / 0 km:</span>
                        <span className="font-bold text-zinc-900">₹0.00</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>• Distance 1 – 100 km:</span>
                        <span className="font-bold text-zinc-900">₹350.00</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>• Distance &gt; 100 km:</span>
                        <span className="font-bold text-zinc-900">₹500.00</span>
                      </div>
                    </div>
                    <div className="pt-1.5 border-t border-zinc-200 flex items-center justify-between text-xs font-black text-emerald-800">
                      <span>Applicable TA Amount:</span>
                      <span className="font-mono">₹{calculatedTa.toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* CARD 3: Bank Account Details for Direct Remittance */}
            <form onSubmit={handleSaveIntakeDetails} className="bg-white rounded-2xl border border-zinc-200 p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <Building className="h-4 w-4 text-[#120c7a]" />
                  <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wide">
                    Bank Account Details for Remittance
                  </h4>
                </div>
                <span className="text-[10px] font-bold text-zinc-400 uppercase">
                  NEFT / RTGS Direct Credit
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                {/* Account Holder Name */}
                <div className="space-y-1">
                  <label className="font-bold text-zinc-800 block">
                    Account Holder Name *
                  </label>
                  <input
                    type="text"
                    value={accHolderName}
                    disabled={isClaimSubmitted || isSaving}
                    onChange={(e) => setAccHolderName(e.target.value)}
                    placeholder="Name as registered in bank account"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-300 focus:border-[#120c7a] font-medium disabled:bg-zinc-100 disabled:text-zinc-500"
                    required
                  />
                </div>

                {/* Bank Name */}
                <div className="space-y-1">
                  <label className="font-bold text-zinc-800 block">
                    Bank Name *
                  </label>
                  <input
                    type="text"
                    value={bankName}
                    disabled={isClaimSubmitted || isSaving}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g. State Bank of India, Indian Bank, HDFC"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-300 focus:border-[#120c7a] font-medium disabled:bg-zinc-100 disabled:text-zinc-500"
                    required
                  />
                </div>

                {/* Branch Name & City */}
                <div className="space-y-1">
                  <label className="font-bold text-zinc-800 block">
                    Branch Name &amp; City *
                  </label>
                  <input
                    type="text"
                    value={branchName}
                    disabled={isClaimSubmitted || isSaving}
                    onChange={(e) => setBranchName(e.target.value)}
                    placeholder="e.g. Panruti Branch, Cuddalore"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-300 focus:border-[#120c7a] font-medium disabled:bg-zinc-100 disabled:text-zinc-500"
                    required
                  />
                </div>

                {/* Account Type */}
                <div className="space-y-1">
                  <label className="font-bold text-zinc-800 block">
                    Account Type (SB / Current) *
                  </label>
                  <select
                    value={accountType}
                    disabled={isClaimSubmitted || isSaving}
                    onChange={(e) => setAccountType(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-300 focus:border-[#120c7a] font-medium bg-white disabled:bg-zinc-100 disabled:text-zinc-500"
                  >
                    <option value="Savings (SB)">Savings (SB)</option>
                    <option value="Current (CA)">Current (CA)</option>
                  </select>
                </div>

                {/* Account Number */}
                <div className="space-y-1">
                  <label className="font-bold text-zinc-800 block">
                    Bank Account Number *
                  </label>
                  <input
                    type="text"
                    value={accountNumber}
                    disabled={isClaimSubmitted || isSaving}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    placeholder="Enter bank account number"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-300 focus:border-[#120c7a] font-mono font-bold tracking-wider disabled:bg-zinc-100 disabled:text-zinc-500"
                    required
                  />
                </div>

                {/* Confirm Account Number */}
                <div className="space-y-1">
                  <label className="font-bold text-zinc-800 block">
                    Confirm Account Number *
                  </label>
                  <input
                    type="text"
                    value={confirmAccountNumber}
                    disabled={isClaimSubmitted || isSaving}
                    onChange={(e) => setConfirmAccountNumber(e.target.value)}
                    placeholder="Re-enter bank account number"
                    className={`w-full px-3 py-2 rounded-xl border font-mono font-bold tracking-wider disabled:bg-zinc-100 disabled:text-zinc-500 ${confirmAccountNumber && confirmAccountNumber !== accountNumber
                      ? "border-rose-400 bg-rose-50"
                      : "border-zinc-300 focus:border-[#120c7a]"
                      }`}
                    required
                  />
                  {confirmAccountNumber && confirmAccountNumber !== accountNumber && (
                    <span className="text-[10px] text-rose-600 font-bold block mt-0.5">
                      Account numbers do not match
                    </span>
                  )}
                </div>

                {/* IFSC Code */}
                <div className="space-y-1 sm:col-span-2">
                  <label className="font-bold text-zinc-800 block">
                    Bank IFSC Code *
                  </label>
                  <input
                    type="text"
                    value={ifscCode}
                    disabled={isClaimSubmitted || isSaving}
                    onChange={(e) => setIfscCode(e.target.value.toUpperCase())}
                    placeholder="e.g. SBIN0001234 or IDIB000P123"
                    maxLength={11}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-300 focus:border-[#120c7a] font-mono font-black tracking-widest uppercase text-xs disabled:bg-zinc-100 disabled:text-zinc-500"
                    required
                  />
                  <p className="text-[11px] text-zinc-500 font-medium">
                    11-character alphanumeric IFSC code found on your cheque book or passbook.
                  </p>
                </div>
              </div>

              {/* Total Summary Strip */}
              <div className="p-4 rounded-xl bg-gradient-to-r from-amber-50 to-indigo-50 border border-amber-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                <div>
                  <span className="text-zinc-600 font-medium">Claim Amount Breakdown:</span>
                  <div className="font-bold text-zinc-900 mt-0.5">
                    ₹{subTotal.toFixed(2)} ({totalPapers} {totalPapers === 1 ? "Paper" : "Papers"}){calculatedTa > 0 ? ` + ₹${calculatedTa.toFixed(2)} (TA for ${currentKm} km)` : " + ₹0.00 (No TA for 0 km)"}
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-zinc-500 uppercase text-[10px] font-black">Net Amount Payable</span>
                  <div className="text-base font-black text-[#120c7a] font-mono">
                    ₹{totalAmount.toFixed(2)}
                  </div>
                </div>
              </div>

              {/* Submit Buttons */}
              <div className="pt-2 flex items-center justify-end gap-3 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-zinc-200 hover:bg-zinc-300 text-zinc-700 text-xs font-bold transition-all cursor-pointer"
                >
                  Close
                </button>
                {isClaimSubmitted ? (
                  <button
                    type="button"
                    onClick={() => setStep("dossier")}
                    className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-2 shadow-md transition-all cursor-pointer"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>View Official Claim Form ➔</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#120c7a] to-indigo-700 hover:from-[#0d0959] hover:to-indigo-800 text-white text-xs font-extrabold flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isSaving ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin" />
                        <span>Saving Details...</span>
                      </>
                    ) : (
                      <>
                        <span>Submit &amp; Generate Claim Form</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                )}
              </div>
            </form>

          </div>
        )}

        {/* ========================================================================= */}
        {/* STEP 2: DOSSIER VIEW (OFFICIAL PRINTABLE CLAIM FORM) */}
        {/* ========================================================================= */}
        {step === "dossier" && (
          <>
            {/* Quick Distance & Bank Status bar */}
            <div className="bg-blue-50/90 border-b border-indigo-200 px-6 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-800">
                  Distance: <strong className="font-mono text-[#120c7a]">{currentKm} km</strong>
                </span>
                <span className="text-slate-400">•</span>
                <span className="font-bold text-slate-800">
                  TA: <strong className="text-emerald-700">₹{calculatedTa.toFixed(2)}</strong>
                </span>
                <span className="text-slate-400">•</span>
                <span className="font-bold text-slate-800">
                  Papers: <strong className="font-mono text-[#120c7a]">{totalPapers}</strong> (₹{subTotal.toFixed(2)})
                </span>
                <span className="text-slate-400">•</span>
                <span className="font-bold text-slate-800">
                  Bank: <strong className="text-zinc-900">{bankName || member.bankDetails?.bankName || "Linked"}</strong>
                </span>
              </div>
              {isClaimSubmitted ? (
                <div className="flex items-center gap-1.5 text-emerald-800 bg-emerald-100/90 px-2.5 py-1 rounded-lg border border-emerald-300 text-[11px] font-black self-start sm:self-auto shadow-2xs">
                  <Lock className="h-3 w-3 text-emerald-700" />
                  <span>Claim Finalized &amp; Locked</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setStep("intake")}
                  className="text-indigo-700 hover:text-indigo-900 font-bold hover:underline flex items-center gap-1 self-start sm:self-auto cursor-pointer"
                >
                  <Edit3 className="h-3 w-3" />
                  <span>Change Bank / Distance</span>
                </button>
              )}
            </div>

            {/* Scrollable Document Area */}
            <div id="printable-claim-dossier" className="flex-1 overflow-y-auto p-4 sm:p-8 bg-zinc-200/60">
              <ScrutinyRemunerationClaimDoc
                member={effectiveMember}
                allocatedAssignments={completedAssignments}
                scrutinyReportsMap={scrutinyReportsMap}
                travelKm={isOnlineMode ? 0 : (kmInput !== "" ? Number(kmInput) : (effectiveMember?.travelKm ?? 0))}
                bankDetails={{
                  accHolderName: accHolderName || initialBank.accHolderName || effectiveMember?.name || "",
                  bankName: bankName || initialBank.bankName || "",
                  branchName: branchName || initialBank.branchName || "",
                  accountNumber: accountNumber || initialBank.accountNumber || "",
                  ifscCode: (ifscCode || initialBank.ifscCode || "").toUpperCase(),
                  accountType: accountType || initialBank.accountType || "Savings (SB)"
                }}
                examSession={examSession}
              />
            </div>
          </>
        )}

        {/* Modal Footer */}
        <div className="bg-white px-6 py-3 border-t border-zinc-200 flex items-center justify-between text-xs text-zinc-500 font-semibold shrink-0">
          <div className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-zinc-400" />
            <span>Autonomous Examination Board • Remuneration &amp; Allowance Claim</span>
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
