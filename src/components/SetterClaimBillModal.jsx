import React from "react";
import { X, Printer, CheckCircle2, Landmark } from "lucide-react";
import { formatReportDate } from "../utils/scrutinyMasterReportPdf";
import { numberToWordsIndian } from "./ScrutinyRemunerationClaimModal";

/**
 * Official Question Paper Setter Claim Bill Modal (COE View & Print)
 */
export default function SetterClaimBillModal({
  assignment,
  isOpen,
  onClose,
  examSession = "Nov. /Dec. 2026"
}) {
  if (!isOpen || !assignment) return null;

  const c = assignment.claimBillData || {};
  const numSets = Number(c.numSets || assignment.numSets) || 1;
  const isTwoSets = numSets === 2;
  const remuneration = Number(c.remunerationAmount) || (isTwoSets ? 3000 : 2000);
  const amountInWords = numberToWordsIndian(remuneration);
  const setterName = c.setterName || assignment.setterName || "—";
  const designation = c.designation || "Professor";
  const departmentInstitution = c.departmentInstitution || assignment.setterCollege || "—";
  const mobileNumber = c.mobileNumber || c.phone || assignment.setterPhone || assignment.phone || "—";
  const emailId = c.emailId || assignment.setterEmail || "—";
  const subDate = formatReportDate(
    c.submissionDate || assignment.paperSubmittedAt || assignment.submittedAt || assignment.updatedAt
  );
  const examMonthYear = assignment.examMonthYear || assignment.examSession || examSession;
  const isSubmitted = Boolean(assignment.status === "submitted" || assignment.paperSubmittedAt || assignment.submittedPaper);
  const claimRef = c.claimNo || `QPS-${String(assignment.subjectCode || "COURSE").replace(/[^A-Z0-9]/gi, "")}-${String(assignment.id || "").slice(-5).toUpperCase()}`;

  const handlePrint = () => {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Claim Bill - ${assignment.subjectCode || ""} - ${setterName}</title>
          <style>
            @page { size: A4 portrait; margin: 10mm 12mm; }
            * { box-sizing: border-box; margin: 0; padding: 0; }
            body {
              font-family: 'Times New Roman', Times, serif;
              color: #18181b;
              background: #fff;
              font-size: 11.5px;
              line-height: 1.35;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .header-container { text-align: center; border-bottom: 2px solid #120c7a; padding-bottom: 6px; margin-bottom: 8px; }
            .logo-img { height: 46px; object-fit: contain; margin: 0 auto 3px; display: block; }
            .sub-title { font-size: 11px; font-weight: bold; text-transform: uppercase; letter-spacing: 0.6px; color: #27272a; }
            .main-title { font-size: 14px; font-weight: 900; text-transform: uppercase; color: #120c7a; margin-top: 2px; text-decoration: underline; }
            .meta-bar { display: flex; justify-content: space-between; font-size: 11px; font-weight: bold; color: #27272a; margin-bottom: 6px; }
            .section-title { font-size: 10.5px; font-weight: 900; text-transform: uppercase; color: #120c7a; background: #eef2ff; padding: 3.5px 8px; border-left: 3.5px solid #120c7a; margin: 8px 0 4px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
            td { border: 1px solid #cbd5e1; padding: 4.5px 8px; font-size: 11px; }
            .label-cell { width: 36%; font-weight: bold; background: #f8fafc; color: #334155; }
            .val-cell { width: 64%; color: #09090b; }
            .total-row td { border-top: 2px solid #120c7a; background: #fef3c7; }
            .total-amount { font-weight: 900; font-size: 13.5px; color: #120c7a; font-family: monospace; }
            .words-box { font-size: 11px; font-weight: bold; color: #18181b; padding: 4px 2px 6px; }
            .decl-box { font-size: 10.5px; font-style: italic; color: #3f3f46; border-top: 1px dashed #cbd5e1; padding-top: 6px; margin-top: 4px; }
            .footer-sig-block { margin-top: 14px; padding-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-end; page-break-inside: avoid; }
            .sig-img { height: 34px; object-fit: contain; display: block; margin: 3px 0; }
            .badge-verified { display: inline-block; font-size: 10px; font-weight: 800; color: #065f46; background: #d1fae5; padding: 2px 7px; border-radius: 4px; border: 1px solid #6ee7b7; font-family: sans-serif; }
            .office-box { border: 1.5px solid #18181b; padding: 8px 12px; margin-top: 6px; page-break-inside: avoid; }
            .office-title { text-align: center; font-weight: 900; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.8px; border-bottom: 1px solid #18181b; padding-bottom: 3px; margin-bottom: 8px; }
            .office-meta { display: flex; justify-content: space-between; font-size: 10.5px; font-weight: bold; margin-bottom: 22px; }
            .office-sigs { display: flex; justify-content: space-between; font-size: 10.5px; font-weight: bold; text-align: center; }
            .office-sigs > div { width: 32%; }
          </style>
        </head>
        <body>
          <div class="header-container">
            <img class="logo-img" src="/logo.png" alt="CKCET" />
            <div class="sub-title">Office of the Controller of Examinations</div>
            <div class="main-title">QUESTION PAPER SETTER – CLAIM BILL</div>
          </div>

          <div class="meta-bar">
            <span>Claim Ref: <span style="font-family:monospace;">${claimRef}</span></span>
            <span>Session: ${examMonthYear}</span>
            <span>Date: ${subDate}</span>
          </div>

          <div class="section-title">I. SETTER &amp; EXAMINATION DETAILS</div>
          <table>
            <tr><td class="label-cell">Name of the Paper Setter:</td><td class="val-cell"><strong>${setterName}</strong></td></tr>
            <tr><td class="label-cell">Designation:</td><td class="val-cell">${designation}</td></tr>
            <tr><td class="label-cell">Department &amp; Institution:</td><td class="val-cell">${departmentInstitution}</td></tr>
            <tr><td class="label-cell">Mobile Number:</td><td class="val-cell">${mobileNumber}</td></tr>
            <tr><td class="label-cell">Email ID:</td><td class="val-cell" style="font-family:sans-serif;">${emailId}</td></tr>
            <tr><td class="label-cell">Subject Code and Name:</td><td class="val-cell" style="color:#120c7a;font-weight:800;">${assignment.subjectCode || ""} - ${assignment.subjectTitle || ""}</td></tr>
            <tr><td class="label-cell">Examination (Month &amp; Year):</td><td class="val-cell"><strong>${examMonthYear}</strong></td></tr>
            <tr><td class="label-cell">Date of Submission of QP:</td><td class="val-cell">${subDate}</td></tr>
          </table>

          <div class="section-title">II. BANK ACCOUNT DETAILS FOR REMITTANCE (NEFT / RTGS)</div>
          <table>
            <tr><td class="label-cell">Account Holder Name:</td><td class="val-cell"><strong>${c.accHolderName || setterName}</strong></td></tr>
            <tr><td class="label-cell">Bank Name:</td><td class="val-cell"><strong>${c.bankName || "—"}</strong></td></tr>
            <tr><td class="label-cell">Branch Name:</td><td class="val-cell">${c.branchName || "—"}</td></tr>
            <tr><td class="label-cell">Account Number:</td><td class="val-cell" style="font-family:monospace;font-weight:800;letter-spacing:1px;color:#065f46;">${c.accountNumber || "—"}</td></tr>
            <tr><td class="label-cell">IFSC Code:</td><td class="val-cell" style="font-family:monospace;font-weight:800;letter-spacing:1px;color:#312e81;">${(c.ifscCode || "—").toUpperCase()}</td></tr>
            <tr><td class="label-cell">Account Type (SB / CA):</td><td class="val-cell">${c.accountType || "Savings (SB)"}</td></tr>
          </table>

          <div class="section-title">III. REMUNERATION CLAIM CALCULATION</div>
          <table>
            <tr><td class="label-cell">No. of Question Paper Sets:</td><td class="val-cell" style="font-weight:800;color:#120c7a;">${isTwoSets ? "2 Sets (Set A & Set B)" : "1 Set (Set A)"}</td></tr>
            <tr><td class="label-cell">Remuneration Rate:</td><td class="val-cell">${isTwoSets ? "Rs. 3,000/- (for setting two Question Papers: Set A & Set B)" : "Rs. 2,000/- (for setting a single Question Paper: Set A)"}</td></tr>
            <tr class="total-row"><td class="label-cell" style="background:#fef3c7;font-weight:900;">Total Remuneration Claim Payable:</td><td class="total-amount">₹${remuneration.toLocaleString("en-IN")}.00 /-</td></tr>
          </table>

          <div class="words-box">
            Amount in Words: <span style="text-transform:uppercase;">(Rupees ${amountInWords} ONLY)</span>
          </div>

          <div class="decl-box">
            Certified that the Question Paper(s) have been prepared strictly as per the prescribed syllabus and examination pattern, and no duplicate claim has been submitted for the same assignment.
          </div>

          <div class="footer-sig-block">
            <div>
              <div style="font-weight:bold;margin-bottom:2px;">Paper Setter Signature:</div>
              ${assignment.signatureUrl ? `<img class="sig-img" src="${assignment.signatureUrl}" alt="Signature" />` : `<div style="font-style:italic;color:#71717a;margin:4px 0;">Digitally Verified &amp; Signed</div>`}
              <div style="font-size:11px;font-weight:700;color:#18181b;">${setterName}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:10.5px;font-weight:600;color:#52525b;margin-bottom:4px;">Submitted Date: ${subDate}</div>
              <span class="badge-verified">${isSubmitted ? "Transmitted to COE ✓" : "Claim Submitted ✓"}</span>
            </div>
          </div>

          <div class="office-box">
            <div class="office-title">FOR OFFICE USE ONLY</div>
            <div class="office-meta">
              <span>Verified &amp; Passed for Payment: Rs. ${remuneration.toLocaleString("en-IN")}.00</span>
              <span>Payment Mode: NEFT / RTGS / Direct Credit</span>
            </div>
            <div class="office-sigs">
              <div style="text-align:left;">Verified by</div>
              <div>Deputy Controller of Examinations</div>
              <div style="text-align:right;">Controller of Examinations</div>
            </div>
          </div>
        </body>
      </html>
    `);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (err) {
        console.error("Print claim bill error:", err);
      } finally {
        setTimeout(() => {
          try { document.body.removeChild(iframe); } catch (e) { /* ignore */ }
        }, 3000);
      }
    }, 250);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl w-full max-w-3xl max-h-[92vh] flex flex-col shadow-2xl border border-zinc-200 overflow-hidden font-sans">
        {/* Header Bar */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#2b1fb0] text-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
              <Landmark className="h-5 w-5 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-black text-xs text-amber-300">{assignment.subjectCode}</span>
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                  Claim Submitted ✓
                </span>
              </div>
              <h3 className="font-extrabold text-sm sm:text-base text-white">
                Question Paper Setter – Claim Bill ({setterName})
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-extrabold text-xs flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>Print Claim Bill</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer"
              title="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Official Claim Document Preview */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-100 select-text">
          <div className="bg-white rounded-2xl border border-zinc-300 p-6 sm:p-8 shadow-sm font-serif space-y-4">
            {/* Institutional Title */}
            <div className="text-center border-b-2 border-[#120c7a] pb-3">
              <img src="/logo.png" alt="CKCET" className="h-12 w-auto object-contain mx-auto mb-1.5" />
              <div className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                Office of the Controller of Examinations
              </div>
              <h4 className="text-base font-black uppercase text-[#120c7a] underline mt-0.5">
                QUESTION PAPER SETTER – CLAIM BILL
              </h4>
            </div>

            {/* Meta Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-zinc-700">
              <span>Claim Ref: <span className="font-mono text-zinc-900">{claimRef}</span></span>
              <span>Session: {examMonthYear}</span>
              <span>Date: {subDate}</span>
            </div>

            {/* Section I */}
            <div>
              <div className="text-[11px] font-sans font-black uppercase text-[#120c7a] bg-indigo-50 px-3 py-1.5 border-l-4 border-[#120c7a] mb-2">
                I. Setter &amp; Examination Details
              </div>
              <table className="w-full border-collapse text-xs">
                <tbody>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 w-2/5 text-zinc-700">Name of the Paper Setter:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold text-zinc-950">{setterName}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Designation:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 text-zinc-900">{designation}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Department &amp; Institution:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 text-zinc-900">{departmentInstitution}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Mobile Number:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-mono text-zinc-900">{mobileNumber}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Email ID:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-sans text-zinc-900">{emailId}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Subject Code and Name:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-extrabold text-[#120c7a]">
                      {assignment.subjectCode} - {assignment.subjectTitle}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Examination (Month &amp; Year):</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold text-zinc-900">{examMonthYear}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Date of Submission of QP:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-mono text-zinc-900">{subDate}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Section II */}
            <div>
              <div className="text-[11px] font-sans font-black uppercase text-[#120c7a] bg-indigo-50 px-3 py-1.5 border-l-4 border-[#120c7a] mb-2">
                II. Bank Account Details for Remittance (NEFT / RTGS)
              </div>
              <table className="w-full border-collapse text-xs">
                <tbody>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 w-2/5 text-zinc-700">Account Holder Name:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold text-zinc-950">{c.accHolderName || setterName}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Bank Name:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold text-zinc-900">{c.bankName || "—"}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Branch Name:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 text-zinc-900">{c.branchName || "—"}</td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Account Number:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-mono font-extrabold text-emerald-800 tracking-wider">
                      {c.accountNumber || "—"}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">IFSC Code:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-mono font-extrabold text-indigo-900 tracking-wider">
                      {(c.ifscCode || "—").toUpperCase()}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Account Type (SB / CA):</td>
                    <td className="border border-zinc-300 px-3 py-1.5 text-zinc-900">{c.accountType || "Savings (SB)"}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Section III */}
            <div>
              <div className="text-[11px] font-sans font-black uppercase text-[#120c7a] bg-indigo-50 px-3 py-1.5 border-l-4 border-[#120c7a] mb-2">
                III. Remuneration Claim Calculation
              </div>
              <table className="w-full border-collapse text-xs">
                <tbody>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 w-2/5 text-zinc-700">No. of Question Paper Sets:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 font-extrabold text-[#120c7a]">
                      {isTwoSets ? "2 Sets (Set A & Set B)" : "1 Set (Set A)"}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-zinc-300 px-3 py-1.5 font-bold bg-zinc-50 text-zinc-700">Remuneration Rate:</td>
                    <td className="border border-zinc-300 px-3 py-1.5 text-zinc-900">
                      {isTwoSets
                        ? "Rs. 3,000/- (for setting two Question Papers: Set A & Set B)"
                        : "Rs. 2,000/- (for setting a single Question Paper: Set A)"}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-[#120c7a]">
                    <td className="border border-zinc-300 px-3 py-2 font-black bg-amber-100 text-zinc-950">
                      Total Remuneration Claim Payable:
                    </td>
                    <td className="border border-zinc-300 px-3 py-2 font-mono font-black text-base text-[#120c7a] bg-amber-100">
                      ₹{remuneration.toLocaleString("en-IN")}.00 /-
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="mt-2 text-xs font-bold text-zinc-900">
                Amount in Words:{" "}
                <span className="uppercase font-black">(Rupees {amountInWords} ONLY)</span>
              </div>
            </div>

            {/* Declaration */}
            <div className="pt-2 border-t border-dashed border-zinc-300 text-[11px] italic text-zinc-600">
              Certified that the Question Paper(s) have been prepared strictly as per the prescribed syllabus and examination pattern, and no duplicate claim has been submitted for the same assignment.
            </div>

            {/* Signature Footer */}
            <div className="pt-2 flex items-end justify-between">
              <div>
                <div className="text-xs font-bold text-zinc-800 mb-1">Paper Setter Signature:</div>
                {assignment.signatureUrl ? (
                  <img src={assignment.signatureUrl} alt="Setter Signature" className="h-10 w-auto object-contain mb-1" />
                ) : (
                  <div className="text-xs italic text-zinc-500 my-2">Digitally Verified &amp; Signed</div>
                )}
                <div className="text-xs font-bold text-zinc-900">{setterName}</div>
              </div>
              <div className="text-right space-y-1">
                <div className="text-xs font-semibold text-zinc-600">Submitted Date: {subDate}</div>
                <span className="inline-flex items-center gap-1 text-[11px] font-sans font-extrabold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 rounded">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  {isSubmitted ? "Transmitted to COE ✓" : "Claim Submitted ✓"}
                </span>
              </div>
            </div>

            {/* For Office Use Only */}
            <div className="border-2 border-zinc-900 p-3.5 space-y-5 mt-3">
              <div className="text-center font-sans font-black text-[11px] uppercase tracking-widest border-b border-zinc-900 pb-1">
                FOR OFFICE USE ONLY
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-zinc-900">
                <span>Verified &amp; Passed for Payment: ₹{remuneration.toLocaleString("en-IN")}.00</span>
                <span>Payment Mode: NEFT / RTGS / Direct Credit</span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-3 text-xs font-bold text-zinc-900">
                <div className="text-left">Verified by</div>
                <div className="text-center">Deputy Controller of Examinations</div>
                <div className="text-right">Controller of Examinations</div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-zinc-50 border-t border-zinc-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-white border border-zinc-300 text-zinc-700 text-xs font-bold hover:bg-zinc-100 transition-all cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="px-4 py-1.5 rounded-xl bg-[#120c7a] hover:bg-[#0e0a60] text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Claim Bill</span>
          </button>
        </div>
      </div>
    </div>
  );
}
