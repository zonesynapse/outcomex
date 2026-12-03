import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  X,
  Printer,
  Download,
  FileCheck2,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  ShieldCheck,
  Building,
  Calendar,
  Save,
  BookOpen,
  UserCheck,
  Award,
  Layers,
  Check,
  Lock,
  Edit3
} from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { db, auth } from "../firebase";
import { doc, getDoc, updateDoc, setDoc } from "firebase/firestore";
import { typesetMath } from "../utils/mathJaxUtils";
import MathTemplateToolbar from "./MathTemplateToolbar";
import { decodeHtmlEntities } from "../utils/qpConverter";

// Global loader promise to guarantee CKEditor is injected only once across all editors
let ckEditorLoadingPromise = null;
const loadCKEditorScript = () => {
  if (window.CKEDITOR) return Promise.resolve(window.CKEDITOR);
  if (ckEditorLoadingPromise) return ckEditorLoadingPromise;

  ckEditorLoadingPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[src*="ckeditor.js"]');
    if (existing) {
      if (window.CKEDITOR) {
        resolve(window.CKEDITOR);
      } else {
        existing.addEventListener('load', () => resolve(window.CKEDITOR));
      }
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdn.ckeditor.com/4.22.1/full-all/ckeditor.js";
    script.crossOrigin = "anonymous";
    script.onload = () => {
      if (window.CKEDITOR) {
        window.CKEDITOR.config.versionCheck = false;
        window.CKEDITOR.config.font_defaultLabel = 'Times New Roman';
        window.CKEDITOR.config.fontSize_defaultLabel = '12pt';
        window.CKEDITOR.config.removePlugins = 'exportpdf';
      }
      resolve(window.CKEDITOR);
    };
    document.body.appendChild(script);
  });
  return ckEditorLoadingPromise;
};

// Reusable QuestionCKEditor component with Times New Roman & MathJax Toolbar
function QuestionCKEditor({ id, value, onChange, placeholder }) {
  const containerRef = useRef(null);
  const editorInstanceRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const lastEmittedValueRef = useRef(value || "");

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    let active = true;

    loadCKEditorScript().then((CK) => {
      if (!CK || !active || !containerRef.current) return;

      if (CK.instances && CK.instances[id]) {
        try { CK.instances[id].destroy(true); } catch (e) { }
      }

      containerRef.current.innerHTML = "";
      const textarea = document.createElement("textarea");
      textarea.id = id;
      textarea.value = value || "";
      containerRef.current.appendChild(textarea);

      const editor = CK.replace(id, {
        height: 120,
        removePlugins: 'elementspath,exportpdf',
        resize_enabled: false,
        extraPlugins: 'uploadimage,mathjax',
        mathJaxLib: 'https://cdnjs.cloudflare.com/ajax/libs/mathjax/2.7.9/MathJax.js?config=TeX-AMS-MML_HTMLorMML',
        toolbar: [
          { name: 'document', items: ['Source'] },
          { name: 'clipboard', items: ['Cut', 'Copy', 'Paste', 'Undo', 'Redo'] },
          { name: 'basicstyles', items: ['Bold', 'Italic', 'Underline', 'Strike', 'Subscript', 'Superscript', '-', 'RemoveFormat'] },
          { name: 'paragraph', items: ['NumberedList', 'BulletedList', '-', 'JustifyLeft', 'JustifyCenter', 'JustifyRight'] },
          { name: 'insert', items: ['SpecialChar', 'Mathjax'] },
          { name: 'styles', items: ['Font', 'FontSize'] },
          { name: 'colors', items: ['TextColor', 'BGColor'] }
        ],
        contentsStyle: `body { font-family: 'Times New Roman', Times, serif; font-size: 11pt; line-height: 1.4; padding: 6px; } p { margin: 0 0 4px 0; } img { max-width: 100%; height: auto; }`
      });

      editorInstanceRef.current = editor;

      editor.on('instanceReady', () => {
        try {
          if (value !== undefined && value !== null && value !== "") {
            editor.setData(value);
            lastEmittedValueRef.current = value;
          }
        } catch (e) { }
      });

      const handleSyncChange = () => {
        try {
          const rawData = editor.getData();
          lastEmittedValueRef.current = rawData;
          if (onChangeRef.current) {
            onChangeRef.current(rawData);
          }
        } catch (e) { }
      };

      editor.on('change', handleSyncChange);
      editor.on('blur', handleSyncChange);
      editor.on('key', () => {
        setTimeout(handleSyncChange, 50);
      });
    });

    return () => {
      active = false;
      if (window.CKEDITOR && window.CKEDITOR.instances && window.CKEDITOR.instances[id]) {
        try {
          window.CKEDITOR.instances[id].destroy(true);
        } catch (e) { }
      }
      editorInstanceRef.current = null;
    };
  }, [id]);

  useEffect(() => {
    const editor = editorInstanceRef.current || (window.CKEDITOR?.instances && window.CKEDITOR.instances[id]);
    if (!editor || !editor.instanceReady) return;
    try {
      const currentData = editor.getData();
      if (value !== currentData && value !== lastEmittedValueRef.current) {
        editor.setData(value || "");
        lastEmittedValueRef.current = value || "";
      }
    } catch (e) { }
  }, [value, id]);

  return (
    <div className="w-full relative">
      <div className="mb-1 flex items-center justify-between">
        <MathTemplateToolbar editorInstance={editorInstanceRef.current} targetEditorId={id} />
        <span className="text-[10px] text-zinc-400 font-serif italic">
          Times New Roman • MathJax LaTeX Supported
        </span>
      </div>
      <div ref={containerRef} className="rounded-lg overflow-hidden border border-amber-300 shadow-inner bg-white" />
    </div>
  );
}

// Helper to convert images (like /logo.png or digital signatures) to base64 for jsPDF
const getBase64ImageFromUrl = async (url) => {
  if (!url) return null;
  if (typeof url === "string" && url.startsWith("data:")) return url;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch (err) {
    console.warn("Could not load image as base64:", url, err);
    return null;
  }
};

export const SCRUTINY_CHECKLIST_ITEMS = [
  { id: 1, text: "Whether the regulations, program, branch, semester, course code and name of the given question paper are verified?" },
  { id: 2, text: "Does the Question paper Align with the Syllabus?" },
  { id: 3, text: "Are the questions clear, unambiguous, and free from errors?" },
  { id: 4, text: "Are the questions mapped to the course outcomes and Bloom's Taxonomy levels?" },
  { id: 5, text: "Do the Questions adhere to the appropriate Bloom's Taxonomy Levels?" },
  { id: 6, text: "Are there any typographical, formatting, superscript, subscript, or numbering errors?" },
  { id: 7, text: "Are all necessary diagrams, formulas, or attachments included and legible?" },
  { id: 8, text: "Is the question paper appropriately balanced in terms of difficulty (easy, moderate, challenging)?" },
  { id: 9, text: "Is the allocated time sufficient to answer all the questions?" },
  { id: 10, text: "Are the choices and instructions (e.g., use of tables, graph sheets, etc.) clear and adequate?" },
  { id: 11, text: "Whether repetition of questions across parts has been avoided?" }
];

export const SCRUTINY_DECLARATION_TEXT =
  "We, the members of the Scrutiny Committee, verify that the above-listed items have been reviewed and the question paper has been approved for final printing and secure storage. We further declare that we will maintain the confidentiality of the question paper and ensure that it will not be leaked or disclosed from our source.";

/**
 * ScrutinyReportModal
 * Renders official CKCET Question Paper Scrutiny Report (Image 1) and Verification Checklist (Image 2)
 * Supports Set A / Set B, inline Action Taken editing for COE, and direct vector PDF generation.
 */
export default function ScrutinyReportModal({
  report,
  assignment,
  isCoeView = true,
  onClose,
  onReportUpdated
}) {
  const [activeModalTab, setActiveModalTab] = useState("report"); // "report" | "checklist"
  const [activeSet, setActiveSet] = useState("setA"); // "setA" | "setB"
  const [isSavingAction, setIsSavingAction] = useState(false);

  // Local state for editable Action Taken fields (by COE)
  const [actionTakenState, setActionTakenState] = useState({});
  // Local state for question editing by COE (via Edit icon in Action Taken column)
  const [editingQuestionKey, setEditingQuestionKey] = useState(null); // `${setKey}_${qKey}`
  const [editedQuestionTexts, setEditedQuestionTexts] = useState({}); // { [`${setKey}_${qKey}`]: string }
  const [tempEditText, setTempEditText] = useState("");

  const isFinalized = Boolean(report?.finalized || assignment?.finalized);

  const allocatedScope = report?.allocatedSets || assignment?.allocatedSets || "both";
  const hasTwoSets = Boolean(
    report?.setB?.length > 0 ||
    assignment?.numSets === 2 ||
    assignment?.submittedPaperB
  );
  const allowSetA = allocatedScope === "both" || allocatedScope === "setA";
  const allowSetB = hasTwoSets && (allocatedScope === "both" || allocatedScope === "setB");
  const effectiveSet = (activeSet === "setB" && allowSetB) ? "setB" : (allowSetA ? "setA" : "setB");

  useEffect(() => {
    if (allowSetB && !allowSetA) {
      setActiveSet("setB");
    } else {
      setActiveSet("setA");
    }
  }, [allowSetA, allowSetB]);

  useEffect(() => {
    // Populate actionTaken and editedText from report
    const initialActions = {};
    const initialEdited = {};
    const populateFromList = (list, setKey) => {
      if (!Array.isArray(list)) return;
      list.forEach((item, idx) => {
        const key = `${setKey}_${item.qNo || idx}`;
        initialActions[key] = item.actionTaken || "";
        if (item.editedText) {
          initialEdited[key] = item.editedText;
        }
      });
    };
    populateFromList(report?.setA, "setA");
    populateFromList(report?.setB, "setB");
    setActionTakenState(initialActions);
    setEditedQuestionTexts(initialEdited);
  }, [report]);

  if (!report && !assignment) return null;

  // Helper to resolve standard default CO mapping based on autonomous curriculum pattern
  const resolveStandardCo = (qNoRaw) => {
    const num = parseInt(String(qNoRaw).replace(/[^0-9]/g, ""), 10);
    if (isNaN(num)) return "CO1";
    if (num <= 2) return "CO1";
    if (num <= 4) return "CO2";
    if (num <= 6) return "CO3";
    if (num <= 8) return "CO4";
    if (num <= 10) return "CO5";
    if (num === 11) return "CO1";
    if (num === 12) return "CO2";
    if (num === 13) return "CO3";
    if (num === 14) return "CO4";
    if (num >= 15) return "CO5";
    return "CO1";
  };

  // Helper to resolve standard default Bloom's level based on autonomous pattern
  const resolveStandardBloom = (qNoRaw) => {
    const num = parseInt(String(qNoRaw).replace(/[^0-9]/g, ""), 10);
    if (isNaN(num)) return "K1";
    if (num <= 10) return (num % 2 === 1) ? "K1" : "K2";
    if (num <= 12) return "K2";
    return "K3";
  };

  // Helper to format CO and Bloom tags
  const formatCoDisplay = (rawCo, qNoRaw) => {
    const str = String(rawCo || "").trim();
    if (!str) return resolveStandardCo(qNoRaw);
    if (/^CO/i.test(str)) return str.toUpperCase();
    return `CO${str}`;
  };

  const formatBloomDisplay = (rawBloom, qNoRaw) => {
    const str = String(rawBloom || "").trim().replace(/^KL/i, "K");
    if (!str) return resolveStandardBloom(qNoRaw);
    if (/^K\d/i.test(str)) return str.toUpperCase();
    return str;
  };

  // Extract original question statements map from assignment for fallback
  const originalQuestionsMap = useMemo(() => {
    const map = { setA: {}, setB: {} };
    const paperA = assignment?.submittedPaperA || assignment?.submittedPaper || assignment?.draftPaperA || assignment?.draftPaper;
    const paperB = assignment?.submittedPaperB || assignment?.draftPaperB;

    const extractToMap = (paper, setKey) => {
      if (!paper || !Array.isArray(paper.sections)) return;
      paper.sections.forEach((sec, secIdx) => {
        const partName = sec.name || `PART – ${String.fromCharCode(65 + secIdx)}`;
        (sec.questions || []).forEach((q) => {
          const isEitherOr = q.optionB !== undefined;
          const baseLabel = isEitherOr ? `${q.qNo}(a)` : `${q.qNo}`;
          if (q.isSplit && Array.isArray(q.subParts) && q.subParts.length > 0) {
            q.subParts.forEach((sp, idx) => {
              const subLabel = sp.label || `(${String.fromCharCode(105 + idx)})`;
              const key = `Q.${baseLabel} ${subLabel}`;
              map[setKey][key] = {
                text: sp.text || "",
                marks: sp.marks || "",
                co: formatCoDisplay(sp.co || q.co, q.qNo),
                bloom: formatBloomDisplay(sp.bloom || sp.blooms || sp.kLevel || q.bloom || q.blooms, q.qNo)
              };
            });
          } else {
            const key = `Q.${baseLabel}`;
            map[setKey][key] = {
              text: q.text || "",
              marks: q.marks || "",
              co: formatCoDisplay(q.co, q.qNo),
              bloom: formatBloomDisplay(q.bloom || q.blooms || q.kLevel, q.qNo)
            };
          }
          if (isEitherOr) {
            const baseLabelB = `${q.qNo}(b)`;
            if (q.isSplitOptionB && Array.isArray(q.subPartsOptionB) && q.subPartsOptionB.length > 0) {
              q.subPartsOptionB.forEach((sp, idx) => {
                const subLabel = sp.label || `(${String.fromCharCode(105 + idx)})`;
                const key = `Q.${baseLabelB} ${subLabel}`;
                map[setKey][key] = {
                  text: sp.text || "",
                  marks: sp.marks || "",
                  co: formatCoDisplay(sp.co || q.coOptionB || q.co, q.qNo),
                  bloom: formatBloomDisplay(sp.bloom || sp.blooms || sp.kLevel || q.bloomOptionB || q.optionBBlooms || q.blooms, q.qNo)
                };
              });
            } else {
              const key = `Q.${baseLabelB}`;
              map[setKey][key] = {
                text: q.optionB || "",
                marks: q.optionBMarks || q.marks || "",
                co: formatCoDisplay(q.coOptionB || q.co, q.qNo),
                bloom: formatBloomDisplay(q.bloomOptionB || q.optionBBlooms || q.bloom || q.blooms, q.qNo)
              };
            }
          }
        });
      });
    };

    extractToMap(paperA, "setA");
    extractToMap(paperB, "setB");
    return map;
  }, [assignment]);

  // Typeset math equations whenever modal tab, set, or report updates
  useEffect(() => {
    typesetMath();
    const t1 = setTimeout(() => typesetMath(), 100);
    const t2 = setTimeout(() => typesetMath(), 400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [activeModalTab, activeSet, report]);

  const currentObservations = effectiveSet === "setB" ? (report?.setB || []) : (report?.setA || []);

  const courseCode = report?.subjectCode || assignment?.subjectCode || "—";
  const courseName = report?.subjectTitle || assignment?.subjectTitle || "—";
  const department = report?.department || assignment?.department || "—";
  const programme = assignment?.degree || assignment?.programme || "B.E. / B.Tech";
  const examSession = report?.examSession || assignment?.examSession || "Nov./Dec. 2026";
  const verificationDate = report?.dateOfVerification || (report?.submittedAt ? new Date(report.submittedAt).toLocaleDateString("en-IN") : new Date().toLocaleDateString("en-IN"));
  const memberName = report?.memberName || "Scrutiny Committee Member";
  const memberAffiliation = report?.memberAffiliation || "Member, Scrutiny Committee";

  // Group current observations by part
  const groupedObservations = {};
  currentObservations.forEach((obs) => {
    const part = obs.part || "PART – A";
    if (!groupedObservations[part]) groupedObservations[part] = [];
    groupedObservations[part].push(obs);
  });

  const handleActionTakenChange = (setKey, qNoKey, val) => {
    setActionTakenState((prev) => ({
      ...prev,
      [`${setKey}_${qNoKey}`]: val
    }));
  };

  // Mark question as correct when user clicks the tick button in Action Taken column
  const handleMarkCorrect = (setKey, qKey) => {
    const rowKey = `${setKey}_${qKey}`;
    setActionTakenState((prev) => ({
      ...prev,
      [rowKey]: "Approved as Correct"
    }));
    if (editingQuestionKey === rowKey) {
      setEditingQuestionKey(null);
    }
  };

  // Start question editing when user clicks the edit icon in Action Taken column
  const handleStartEdit = (setKey, qKey, defaultText) => {
    const rowKey = `${setKey}_${qKey}`;
    if (editingQuestionKey === rowKey) {
      setEditingQuestionKey(null);
    } else {
      setEditingQuestionKey(rowKey);
      setTempEditText(editedQuestionTexts[rowKey] || defaultText || "");
    }
  };

  // Apply question edit by COE
  const handleApplyEdit = (setKey, qKey) => {
    const rowKey = `${setKey}_${qKey}`;
    const editorId = `scrutiny_coe_edit_${rowKey.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    let finalVal = tempEditText;
    if (window.CKEDITOR && window.CKEDITOR.instances && window.CKEDITOR.instances[editorId]) {
      try {
        finalVal = window.CKEDITOR.instances[editorId].getData();
      } catch (e) { }
    }
    setEditedQuestionTexts((prev) => ({
      ...prev,
      [rowKey]: finalVal
    }));
    setActionTakenState((prev) => ({
      ...prev,
      [rowKey]: prev[rowKey] && prev[rowKey] !== "Approved as Correct" ? prev[rowKey] : "Rectified in Master QP"
    }));
    setEditingQuestionKey(null);
    setTimeout(() => typesetMath(), 100);
  };

  // Cancel question edit
  const handleCancelEdit = () => {
    setEditingQuestionKey(null);
  };

  // Test Lock: Saves all Action Taken resolutions, question rectifications, and locks test
  const handleSaveActionTaken = async () => {
    if (!report?.id) return;
    setIsSavingAction(true);
    try {
      // 1. Update observations arrays with new actionTaken and editedText values
      const updatedSetA = (report?.setA || []).map((item, idx) => {
        const qKey = item.qNo || idx;
        const rowKey = `setA_${qKey}`;
        return {
          ...item,
          actionTaken: actionTakenState[rowKey] || item.actionTaken || "",
          editedText: editedQuestionTexts[rowKey] || item.editedText || null
        };
      });

      const updatedSetB = (report?.setB || []).map((item, idx) => {
        const qKey = item.qNo || idx;
        const rowKey = `setB_${qKey}`;
        return {
          ...item,
          actionTaken: actionTakenState[rowKey] || item.actionTaken || "",
          editedText: editedQuestionTexts[rowKey] || item.editedText || null
        };
      });

      // 2. Update scrutiny report in Firestore with test lock status
      const reportRef = doc(db, "coe_scrutiny_reports", report.id);
      const updateData = {
        setA: updatedSetA,
        setB: updatedSetB,
        testLocked: true,
        actionTakenVisited: true,
        coeReviewed: true,
        testLockedAt: new Date().toISOString(),
        testLockedBy: auth?.currentUser?.email || "COE Office",
        updatedAt: new Date().toISOString()
      };
      await updateDoc(reportRef, updateData);

      // 3. If assignment exists and questions were edited, also update question paper in coe_setter_assignments
      if (assignment?.id) {
        try {
          const assRef = doc(db, "coe_setter_assignments", assignment.id);
          const assSnap = await getDoc(assRef);
          if (assSnap.exists()) {
            const assData = assSnap.data();
            let paperAUpdated = false;
            let paperBUpdated = false;

            const updatePaperQuestions = (paper, setKey) => {
              if (!paper || !Array.isArray(paper.sections)) return false;
              let changed = false;
              paper.sections.forEach((sec) => {
                (sec.questions || []).forEach((q) => {
                  const isEitherOr = q.optionB !== undefined;
                  const baseLabel = isEitherOr ? `${q.qNo}(a)` : `${q.qNo}`;

                  const keyQ = `${setKey}_Q.${baseLabel}`;
                  const keySimple = `${setKey}_${q.qNo}`;
                  const newText = editedQuestionTexts[keyQ] || editedQuestionTexts[keySimple];
                  if (newText && newText !== q.text) {
                    q.text = newText;
                    changed = true;
                  }

                  if (q.isSplit && Array.isArray(q.subParts)) {
                    q.subParts.forEach((sp, sIdx) => {
                      const subLabel = sp.label || `(${String.fromCharCode(105 + sIdx)})`;
                      const spKey = `${setKey}_Q.${baseLabel} ${subLabel}`;
                      if (editedQuestionTexts[spKey] && editedQuestionTexts[spKey] !== sp.text) {
                        sp.text = editedQuestionTexts[spKey];
                        changed = true;
                      }
                    });
                  }

                  if (isEitherOr) {
                    const baseLabelB = `${q.qNo}(b)`;
                    const keyQB = `${setKey}_Q.${baseLabelB}`;
                    if (editedQuestionTexts[keyQB] && editedQuestionTexts[keyQB] !== q.optionB) {
                      q.optionB = editedQuestionTexts[keyQB];
                      changed = true;
                    }
                    if (q.isSplitOptionB && Array.isArray(q.subPartsOptionB)) {
                      q.subPartsOptionB.forEach((spB, sIdx) => {
                        const subLabelB = spB.label || `(${String.fromCharCode(105 + sIdx)})`;
                        const spBKey = `${setKey}_Q.${baseLabelB} ${subLabelB}`;
                        if (editedQuestionTexts[spBKey] && editedQuestionTexts[spBKey] !== spB.text) {
                          spB.text = editedQuestionTexts[spBKey];
                          changed = true;
                        }
                      });
                    }
                  }
                });
              });
              return changed;
            };

            const targetPaperA = assData.submittedPaperA || assData.submittedPaper;
            if (targetPaperA) {
              paperAUpdated = updatePaperQuestions(targetPaperA, "setA");
            }
            const targetPaperB = assData.submittedPaperB;
            if (targetPaperB) {
              paperBUpdated = updatePaperQuestions(targetPaperB, "setB");
            }

            const assUpdates = {
              testLocked: true,
              actionTakenVisited: true,
              coeReviewed: true,
              testLockedAt: new Date().toISOString()
            };
            if (paperAUpdated) {
              if (assData.submittedPaperA) assUpdates.submittedPaperA = targetPaperA;
              if (assData.submittedPaper) assUpdates.submittedPaper = targetPaperA;
            }
            if (paperBUpdated && assData.submittedPaperB) {
              assUpdates.submittedPaperB = targetPaperB;
            }

            await updateDoc(assRef, assUpdates);
          }
        } catch (assErr) {
          console.warn("Could not update assignment questions:", assErr);
        }
      }

      if (onReportUpdated) {
        onReportUpdated({
          ...report,
          ...updateData,
          setA: updatedSetA,
          setB: updatedSetB
        });
      }
      alert("Test Locked successfully! All Action Taken resolutions and question rectifications are securely saved.");
    } catch (err) {
      console.error("Error saving action taken & locking test:", err);
      alert("Failed to Test Lock: " + err.message);
    } finally {
      setIsSavingAction(false);
    }
  };

  // ==========================================
  // VECTOR PDF GENERATION (Image 1: Scrutiny Report)
  // ==========================================
  const handleDownloadReportPdf = async () => {
    try {
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4"
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      let curY = 12;

      // 1. Institutional Banner Logo (/logo.png) centered instead of raw text block
      const logoData = await getBase64ImageFromUrl("/logo.png");
      if (logoData) {
        try {
          const logoWidth = 168;
          const logoHeight = 168 / (1206 / 127); // ~17.7mm
          const logoX = (pageWidth - logoWidth) / 2;
          doc.addImage(logoData, "PNG", logoX, curY, logoWidth, logoHeight, undefined, "FAST");
          curY += logoHeight + 2;
        } catch (e) {
          console.warn("Could not add logo to PDF:", e);
          curY += 6;
        }
      } else {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(13);
        doc.setTextColor(18, 12, 122);
        doc.text("C.K. COLLEGE OF ENGINEERING & TECHNOLOGY", pageWidth / 2, curY, { align: "center" });
        curY += 8;
      }

      curY += 2;
      doc.setDrawColor(18, 12, 122);
      doc.setLineWidth(0.4);
      doc.line(14, curY, pageWidth - 14, curY);

      curY += 5;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(0, 0, 0);
      doc.text("Office of the Controller of Examinations", pageWidth / 2, curY, { align: "center" });

      curY += 4.5;
      doc.setFontSize(9.5);
      doc.text(`End Semester Examinations – ${examSession}`, pageWidth / 2, curY, { align: "center" });

      curY += 5;
      doc.setFontSize(10);
      doc.text(`QUESTION PAPER SCRUTINY REPORT ${hasTwoSets ? `(${effectiveSet === "setB" ? "SET B" : "SET A"})` : ""}`, pageWidth / 2, curY, { align: "center" });

      curY += 4;

      // Meta Table
      autoTable(doc, {
        startY: curY,
        theme: "grid",
        margin: { left: 14, right: 14 },
        styles: { font: "helvetica", fontSize: 8.5, cellPadding: 2, textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.2 },
        body: [
          [
            { content: "Date", styles: { fontStyle: "bold", fillColor: [245, 245, 250], width: 25 } },
            { content: String(verificationDate), styles: { width: 65 } },
            { content: "Department", styles: { fontStyle: "bold", fillColor: [245, 245, 250], width: 28 } },
            { content: String(department) }
          ],
          [
            { content: "Course Code", styles: { fontStyle: "bold", fillColor: [245, 245, 250] } },
            { content: String(courseCode) },
            { content: "Course Name", styles: { fontStyle: "bold", fillColor: [245, 245, 250] } },
            { content: String(courseName) }
          ]
        ]
      });

      curY = doc.lastAutoTable.finalY + 3;

      // Build Observations Table Rows (Grouped by Part)
      const tableRows = [];

      // Check if there are groups
      const parts = Object.keys(groupedObservations);
      if (parts.length === 0) {
        tableRows.push([
          { content: "All Questions", styles: { fontStyle: "bold", halign: "center" } },
          { content: "No errors identified. All questions verified clear and syllabus-aligned.", styles: { halign: "center" } },
          { content: "—", styles: { halign: "center" } },
          { content: "Approved for Exam", styles: { halign: "center" } }
        ]);
      } else {
        parts.forEach((partName) => {
          // Part Header Banner Row
          tableRows.push([
            {
              content: String(partName).toUpperCase(),
              colSpan: 4,
              styles: {
                fontStyle: "bold",
                halign: "center",
                fillColor: [240, 240, 245],
                textColor: [0, 0, 0],
                fontSize: 8.5
              }
            }
          ]);

          groupedObservations[partName].forEach((item, idx) => {
            const setKey = effectiveSet;
            const qKey = item.qNo || idx;
            const rowKey = `${setKey}_${qKey}`;
            const savedAction = actionTakenState[rowKey] || item.actionTaken || "";

            const origData = originalQuestionsMap[effectiveSet]?.[item.qNo] || {};
            const origText = origData.text || item.questionText || (typeof origData === "string" ? origData : "");
            const resolvedCo = formatCoDisplay(item.co || origData.co, item.qNo);
            const setterBloom = formatBloomDisplay(item.setterBloom || origData.bloom || item.bloom, item.qNo);
            const revisedBloom = item.suggestedKLevel ? formatBloomDisplay(item.suggestedKLevel, item.qNo) : null;
            const isKlRevised = Boolean(revisedBloom && setterBloom && revisedBloom !== setterBloom);
            const effectiveBloom = isKlRevised ? revisedBloom : (item.bloom ? formatBloomDisplay(item.bloom, item.qNo) : setterBloom);

            const hasError = item.status === "NEEDS_CORRECTION" || Boolean(item.observation || item.suggestedCorrection);
            const cleanObservation = typeof item.observation === "string" ? decodeHtmlEntities(item.observation.replace(/<[^>]*>/g, "")).trim() : (item.observation || "");
            const cleanSuggestion = typeof item.suggestedCorrection === "string" ? decodeHtmlEntities(item.suggestedCorrection.replace(/<[^>]*>/g, "")).trim() : (item.suggestedCorrection || "");
            const cleanOrigQuestion = typeof origText === "string" ? decodeHtmlEntities(typeof origText === "string" ? origText.replace(/<[^>]*>/g, "") : "").trim() : "";
            const editedQ = editedQuestionTexts[rowKey] || item.editedText;
            const cleanEditedQ = typeof editedQ === "string" ? decodeHtmlEntities(editedQ.replace(/<[^>]*>/g, "")).trim() : "";

            let suggestedColContent = "";
            const metaHeader = `[${resolvedCo} | KL: ${isKlRevised ? `${setterBloom} ➔ ${revisedBloom}` : effectiveBloom}]`;
            if (cleanEditedQ) {
              suggestedColContent = `${metaHeader}\n[Rectified Question Statement]\n${cleanEditedQ}`;
            } else if (hasError) {
              suggestedColContent = `${metaHeader}\n` + (cleanSuggestion ? `[Suggested Revision]\n${cleanSuggestion}` : "Revision provided");
            } else {
              suggestedColContent = `${metaHeader}\n` + (cleanOrigQuestion ? `[Original Question]\n${cleanOrigQuestion}` : "Verified — No errors identified");
            }

            const actionContent = cleanEditedQ
              ? `${savedAction || "Rectified in Master QP"}\n(Rectified by COE)`
              : (savedAction || (hasError ? "Pending COE Action" : "Approved as Correct"));

            let obsColContent = hasError ? (cleanObservation || "Correction needed") : "No Error Identified";
            if (isKlRevised) {
              obsColContent = `[Cognitive Level: ${setterBloom} ➔ ${revisedBloom}]\n${obsColContent}`;
            }

            const qNoColContent = isKlRevised
              ? `${String(item.qNo || `Q.${idx + 1}`)}\n${resolvedCo}\nKL: ${setterBloom}➔${revisedBloom}`
              : `${String(item.qNo || `Q.${idx + 1}`)}\n${resolvedCo}\nKL: ${effectiveBloom}`;

            tableRows.push([
              { content: qNoColContent, styles: { fontStyle: "bold", halign: "center", width: 22 } },
              { content: obsColContent },
              { content: suggestedColContent },
              { content: actionContent }
            ]);
          });
        });
      }

      autoTable(doc, {
        startY: curY,
        theme: "grid",
        margin: { left: 14, right: 14 },
        head: [["Q.No.", "Observation / Error Identified", "Suggested Correction", "Action Taken"]],
        headStyles: {
          fillColor: [230, 230, 238],
          textColor: [0, 0, 0],
          fontStyle: "bold",
          halign: "center",
          fontSize: 8.5,
          lineColor: [0, 0, 0],
          lineWidth: 0.25
        },
        styles: {
          font: "helvetica",
          fontSize: 8,
          cellPadding: 2.2,
          textColor: [0, 0, 0],
          lineColor: [0, 0, 0],
          lineWidth: 0.2
        },
        columnStyles: {
          0: { cellWidth: 15, halign: "center" },
          1: { cellWidth: 36 },
          2: { cellWidth: 98 },
          3: { cellWidth: 33 }
        },
        body: tableRows
      });

      // Signature Footer Section
      const finalY = doc.lastAutoTable.finalY + 12;
      const checkSpace = finalY + 25 > doc.internal.pageSize.getHeight() - 15;
      if (checkSpace) doc.addPage();
      const sigY = checkSpace ? 25 : finalY;

      doc.setFontSize(8.5);
      doc.setFont("helvetica", "normal");
      doc.text("Verified by Scrutiny Committee:", 14, sigY);

      if (report?.memberSignature) {
        try {
          const sigB64 = await getBase64ImageFromUrl(report.memberSignature);
          if (sigB64) {
            const format = sigB64.includes("image/jpeg") || sigB64.includes("image/jpg") ? "JPEG" : "PNG";
            doc.addImage(sigB64, format, 14, sigY + 2, 40, 14, undefined, "FAST");
          }
        } catch (e) { }
      }

      doc.setFont("helvetica", "bold");
      doc.text(String(memberName), 14, sigY + 19);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text(String(memberAffiliation), 14, sigY + 23);

      doc.setFontSize(8.5);
      doc.text("Controller of Examinations", pageWidth - 14, sigY + 19, { align: "right" });
      doc.setFontSize(7.5);
      doc.text("CK College of Engineering & Technology", pageWidth - 14, sigY + 23, { align: "right" });

      doc.save(`Scrutiny_Report_${courseCode}_${effectiveSet.toUpperCase()}.pdf`);
    } catch (err) {
      console.error("PDF generation failed:", err);
      alert("Failed to generate Scrutiny Report PDF: " + err.message);
    }
  };

  // ==========================================
  // VECTOR PDF GENERATION (Image 2: Verification Checklist)
  // ==========================================
  const handleDownloadChecklistPdf = async () => {
    try {
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4"
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      let curY = 12;

      // 1. Institutional Banner Logo (/logo.png) centered instead of raw text block
      const logoData = await getBase64ImageFromUrl("/logo.png");
      if (logoData) {
        try {
          const logoWidth = 168;
          const logoHeight = 168 / (1206 / 127); // ~17.7mm
          const logoX = (pageWidth - logoWidth) / 2;
          doc.addImage(logoData, "PNG", logoX, curY, logoWidth, logoHeight, undefined, "FAST");
          curY += logoHeight + 2;
        } catch (e) {
          console.warn("Could not add logo to PDF:", e);
          curY += 6;
        }
      } else {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(13);
        doc.setTextColor(18, 12, 122);
        doc.text("C.K. COLLEGE OF ENGINEERING & TECHNOLOGY", pageWidth / 2, curY, { align: "center" });
        curY += 8;
      }

      curY += 2;
      doc.setDrawColor(18, 12, 122);
      doc.setLineWidth(0.4);
      doc.line(14, curY, pageWidth - 14, curY);

      curY += 5;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(0, 0, 0);
      doc.text("Office of the Controller of Examinations", pageWidth / 2, curY, { align: "center" });

      curY += 4.5;
      doc.setFontSize(9.5);
      doc.text(`End Semester Examinations ${examSession} – Question Paper Scrutiny Report`, pageWidth / 2, curY, { align: "center" });

      curY += 5;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.text("Course Details:", 14, curY);
      curY += 1.5;

      // Course Details Table
      autoTable(doc, {
        startY: curY,
        theme: "grid",
        margin: { left: 14, right: 14 },
        styles: { font: "helvetica", fontSize: 8.5, cellPadding: 2, textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.2 },
        body: [
          [
            { content: "Programme:", styles: { fontStyle: "bold", fillColor: [245, 245, 250], width: 28 } },
            { content: String(programme), styles: { width: 62 } },
            { content: "Department:", styles: { fontStyle: "bold", fillColor: [245, 245, 250], width: 28 } },
            { content: String(department) }
          ],
          [
            { content: "Course Code:", styles: { fontStyle: "bold", fillColor: [245, 245, 250] } },
            { content: String(courseCode) },
            { content: "Course Name:", styles: { fontStyle: "bold", fillColor: [245, 245, 250] } },
            { content: String(courseName) }
          ]
        ]
      });

      curY = doc.lastAutoTable.finalY + 4;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.text(`Verification Checklist (${effectiveSet === "setB" ? "Set B" : "Set A"}):`, 14, curY);
      curY += 1.5;

      // 11-point Checklist Table
      const checklistMap = effectiveSet === "setB"
        ? (report?.checklistB || (report?.allocatedSets === "setB" ? report?.checklist : {}) || {})
        : (report?.checklistA || report?.checklist || {});
      const checklistRows = SCRUTINY_CHECKLIST_ITEMS.map((item) => {
        const itemVal = checklistMap[`item_${item.id}`] || checklistMap[item.id] || {};
        const status = itemVal.status || "Yes";
        const comments = itemVal.comments || "Satisfied";
        return [
          { content: String(item.id), styles: { halign: "center", fontStyle: "bold" } },
          { content: item.text },
          { content: status, styles: { halign: "center", fontStyle: "bold" } },
          { content: comments }
        ];
      });

      autoTable(doc, {
        startY: curY,
        theme: "grid",
        margin: { left: 14, right: 14 },
        head: [["Sl.No.", "Description", "Status\nYes / No", "Comments"]],
        headStyles: {
          fillColor: [230, 230, 238],
          textColor: [0, 0, 0],
          fontStyle: "bold",
          halign: "center",
          fontSize: 8,
          lineColor: [0, 0, 0],
          lineWidth: 0.25
        },
        styles: {
          font: "helvetica",
          fontSize: 7.5,
          cellPadding: 1.8,
          textColor: [0, 0, 0],
          lineColor: [0, 0, 0],
          lineWidth: 0.2
        },
        columnStyles: {
          0: { cellWidth: 14, halign: "center" },
          1: { cellWidth: 104 },
          2: { cellWidth: 22, halign: "center" },
          3: { cellWidth: 42 }
        },
        body: checklistRows
      });

      curY = doc.lastAutoTable.finalY + 4;

      // Remarks / Observation
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text("Remarks / Observation:", 14, curY);
      curY += 3.5;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      const remarksText = report?.remarks?.trim() || "The question paper satisfies all autonomous examination standards, bloom levels and syllabus requirements.";
      const splitRemarks = doc.splitTextToSize(remarksText, pageWidth - 28);
      doc.text(splitRemarks, 14, curY);
      curY += splitRemarks.length * 4 + 3;

      // Declaration Box
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text("Declaration:", 14, curY);
      curY += 3.5;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      const splitDecl = doc.splitTextToSize(SCRUTINY_DECLARATION_TEXT, pageWidth - 28);
      doc.text(splitDecl, 14, curY);
      curY += splitDecl.length * 3.5 + 4;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.text(`Date of Verification: ${verificationDate}`, 14, curY);
      curY += 4;

      // Committee Member's Verification Table
      doc.setFontSize(8.5);
      doc.text("Committee Member's Verification:", 14, curY);
      curY += 1.5;

      autoTable(doc, {
        startY: curY,
        theme: "grid",
        margin: { left: 14, right: 14 },
        head: [["Name of the Scrutiny Committee Member", "Affiliation", "Signature"]],
        headStyles: {
          fillColor: [240, 240, 245],
          textColor: [0, 0, 0],
          fontStyle: "bold",
          halign: "center",
          fontSize: 8,
          lineColor: [0, 0, 0],
          lineWidth: 0.25
        },
        styles: {
          font: "helvetica",
          fontSize: 8,
          cellPadding: 4,
          textColor: [0, 0, 0],
          lineColor: [0, 0, 0],
          lineWidth: 0.2
        },
        body: [
          [
            { content: String(memberName), styles: { fontStyle: "bold" } },
            { content: String(memberAffiliation) },
            { content: report?.memberSignature ? "Digitally Signed ✓" : "Signed", styles: { halign: "center", fontStyle: "bold" } }
          ]
        ]
      });

      doc.save(`Scrutiny_Checklist_${courseCode}.pdf`);
    } catch (err) {
      console.error("PDF generation failed:", err);
      alert("Failed to generate Verification Checklist PDF: " + err.message);
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 md:p-6 overflow-y-auto animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl w-full max-w-[1600px] shadow-2xl border border-zinc-200 flex flex-col max-h-[95vh] overflow-hidden">

        {/* Modal Top Navigation Bar */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#0c0852] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
              <FileCheck2 className="h-5 w-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-xs px-2 py-0.5 rounded-md bg-amber-400 text-black font-black">
                  {courseCode}
                </span>
                <h2 className="text-sm sm:text-base font-black truncate">
                  {courseName}
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                  {report?.status === "submitted" ? "Scrutiny Completed ✓" : "Draft Scrutiny"}
                </span>
              </div>
              <p className="text-[11px] text-blue-200 truncate mt-0.5 font-medium">
                Autonomous Scrutiny Dossier • Member: <strong>{memberName}</strong> ({memberAffiliation})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeModalTab === "report" ? (
              <button
                type="button"
                onClick={handleDownloadReportPdf}
                className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-extrabold text-xs flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                title="Download Scrutiny Report matching Image 1 format"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Download Report PDF</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleDownloadChecklistPdf}
                className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-extrabold text-xs flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                title="Download Verification Checklist matching Image 2 format"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Download Checklist PDF</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sub-Header Tabs & Set Toggles */}
        <div className="px-5 py-3 bg-zinc-100 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveModalTab("report")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${activeModalTab === "report"
                  ? "bg-[#120c7a] text-white shadow-xs"
                  : "bg-white text-zinc-700 hover:bg-zinc-200/80 border border-zinc-300"
                }`}
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              <span>1. Scrutiny Report (Q-Wise)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveModalTab("checklist")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${activeModalTab === "checklist"
                  ? "bg-[#120c7a] text-white shadow-xs"
                  : "bg-white text-zinc-700 hover:bg-zinc-200/80 border border-zinc-300"
                }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>2. Verification Checklist (11 Points)</span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {hasTwoSets && (
              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-zinc-300">
                <span className="text-[10px] font-bold text-zinc-500 uppercase px-2">QP Set:</span>
                {allowSetA && (
                  <button
                    type="button"
                    onClick={() => setActiveSet("setA")}
                    className={`px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${effectiveSet === "setA" ? "bg-[#120c7a] text-white" : "text-zinc-600 hover:text-zinc-900"
                      }`}
                  >
                    Set A {allocatedScope === "setA" ? "(Allocated)" : ""}
                  </button>
                )}
                {allowSetB && (
                  <button
                    type="button"
                    onClick={() => setActiveSet("setB")}
                    className={`px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${effectiveSet === "setB" ? "bg-[#120c7a] text-white" : "text-zinc-600 hover:text-zinc-900"
                      }`}
                  >
                    Set B {allocatedScope === "setB" ? "(Allocated)" : ""}
                  </button>
                )}
                {!allowSetA && (
                  <span className="text-[10px] font-bold text-zinc-400 italic px-2">
                    (Set A not allocated)
                  </span>
                )}
                {!allowSetB && (
                  <span className="text-[10px] font-bold text-zinc-400 italic px-2">
                    (Set B not allocated)
                  </span>
                )}
              </div>
            )}

            {/* Scope badge */}
            <span className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 border border-zinc-200">
              Scope: {allocatedScope === "setA" ? "Set A Only" : allocatedScope === "setB" ? "Set B Only" : "Both Sets (Set A & B)"}
            </span>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-50/50 space-y-6">

          {/* TAB 1: SCRUTINY REPORT (IMAGE 1 TEMPLATE) */}
          {activeModalTab === "report" && (
            <div className="bg-white rounded-2xl border-2 border-zinc-300 p-6 sm:p-8 shadow-xs space-y-6 font-serif text-zinc-900">

              {/* Institutional Header - Clean Official Banner Logo Only */}
              <div className="text-center space-y-1 pb-4 border-b-2 border-black">
                <div className="flex items-center justify-center mb-2">
                  <img src="/logo.png" alt="CKCET Logo" className="h-12 sm:h-16 w-auto max-w-full object-contain mx-auto" />
                </div>
                <div className="pt-1">
                  <h3 className="font-sans font-black text-xs sm:text-sm uppercase tracking-wider text-black">
                    Office of the Controller of Examinations
                  </h3>
                  <h4 className="font-sans font-semibold text-xs text-zinc-800">
                    End Semester Examinations - {examSession}
                  </h4>
                  <div className="mt-2 inline-block px-4 py-1 bg-zinc-100 border border-black font-sans font-extrabold text-xs tracking-wider uppercase">
                    QUESTION PAPER SCRUTINY REPORT {hasTwoSets ? `(${effectiveSet === "setB" ? "SET B" : "SET A"})` : ""}
                  </div>
                </div>
              </div>

              {/* Course Meta Grid */}
              <div className="border border-black grid grid-cols-1 sm:grid-cols-2 text-xs font-sans">
                <div className="p-2.5 border-b sm:border-b-0 sm:border-r border-black flex items-center justify-between">
                  <span className="font-bold">Date:</span>
                  <span className="font-semibold">{verificationDate}</span>
                </div>
                <div className="p-2.5 flex items-center justify-between">
                  <span className="font-bold">Department:</span>
                  <span className="font-semibold">{department}</span>
                </div>
                <div className="p-2.5 border-t border-black sm:border-r flex items-center justify-between">
                  <span className="font-bold">Course Code:</span>
                  <span className="font-semibold font-mono">{courseCode}</span>
                </div>
                <div className="p-2.5 border-t border-black flex items-center justify-between">
                  <span className="font-bold">Course Name:</span>
                  <span className="font-semibold truncate">{courseName}</span>
                </div>
              </div>

              {/* Notice Banner if COE is reviewing */}
              {isFinalized ? (
                <div className="p-3 bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-300 rounded-xl font-sans text-xs flex flex-wrap items-center justify-between gap-3 shadow-2xs">
                  <div className="flex items-center gap-2 text-purple-950 font-semibold">
                    <Lock className="h-4 w-4 text-purple-700 shrink-0" />
                    <span>
                      <strong>Officially Finalized Master Question Paper 🔒</strong> — This question paper has been finalized. Question statements and scrutiny resolutions are permanently secured against any further modifications.
                    </span>
                  </div>
                  <span className="px-3 py-1.5 rounded-xl bg-purple-200 text-purple-900 font-black text-xs inline-flex items-center gap-1.5 border border-purple-300 shadow-2xs">
                    <Lock className="h-3.5 w-3.5 text-purple-700" />
                    <span>Finalized &amp; Locked</span>
                  </span>
                </div>
              ) : isCoeView && (
                <div className="p-3 bg-gradient-to-r from-amber-50 to-emerald-50 border border-emerald-300 rounded-xl font-sans text-xs flex flex-wrap items-center justify-between gap-3 shadow-2xs">
                  <div className="flex items-center gap-2 text-zinc-900 font-semibold">
                    <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                    <span>
                      COE Scrutiny Action: Click <strong className="text-emerald-700">Correct ✓</strong> to approve questions, or <strong className="text-amber-700">Edit ✍️</strong> to rectify statements. When finished, click <strong>"Test Lock"</strong>.
                    </span>
                    {report?.testLocked && (
                      <span className="ml-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-100 text-purple-900 border border-purple-300 inline-flex items-center gap-1">
                        <Lock className="h-3 w-3 text-purple-700" />
                        Locked
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveActionTaken}
                    disabled={isSavingAction}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 shadow-sm transition-all cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <Lock className="h-3.5 w-3.5 text-white" />
                    <span>{isSavingAction ? "Locking Test..." : (report?.testLocked ? "Update & Test Lock" : "Test Lock")}</span>
                  </button>
                </div>
              )}

              {/* Q-Wise Observations Table matching Image 1 */}
              <div className="border border-black overflow-x-auto font-sans">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-zinc-200/90 text-black font-extrabold border-b border-black text-center">
                      <th className="p-2 border-r border-black w-14 sm:w-16 shrink-0">Q.No.</th>
                      <th className="p-2 border-r border-black w-36 sm:w-44 shrink-0">Observation / Error Identified</th>
                      <th className="p-2 border-r border-black">Suggested Correction</th>
                      <th className="p-2 w-32 sm:w-40 shrink-0">Action Taken</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.keys(groupedObservations).length === 0 ? (
                      <tr>
                        <td colSpan={4} className="p-6 text-center text-zinc-500 font-bold italic">
                          No question-by-question observations recorded for this set.
                        </td>
                      </tr>
                    ) : (
                      Object.keys(groupedObservations).map((partName) => (
                        <React.Fragment key={partName}>
                          {/* Part Divider Header */}
                          <tr className="bg-zinc-100 font-extrabold text-zinc-900 border-t border-b border-black">
                            <td colSpan={4} className="p-2 text-center uppercase tracking-wide text-xs">
                              {partName}
                            </td>
                          </tr>

                          {/* Part Question Rows */}
                          {groupedObservations[partName].map((item, idx) => {
                            const setKey = effectiveSet;
                            const qKey = item.qNo || idx;
                            const rowKey = `${setKey}_${qKey}`;
                            const currentVal = actionTakenState[rowKey] ?? item.actionTaken ?? "";

                            const origData = originalQuestionsMap[effectiveSet]?.[item.qNo] || {};
                            const origText = origData.text || item.questionText || (typeof origData === "string" ? origData : "");
                            const resolvedCo = formatCoDisplay(item.co || origData.co, item.qNo);
                            const setterBloom = formatBloomDisplay(item.setterBloom || origData.bloom || item.bloom, item.qNo);
                            const revisedBloom = item.suggestedKLevel ? formatBloomDisplay(item.suggestedKLevel, item.qNo) : null;
                            const isKlRevised = Boolean(revisedBloom && setterBloom && revisedBloom !== setterBloom);
                            const effectiveBloom = isKlRevised ? revisedBloom : (item.bloom ? formatBloomDisplay(item.bloom, item.qNo) : setterBloom);
                            const marksVal = item.marks || origData.marks || "";

                            const hasError = item.status === "NEEDS_CORRECTION" || Boolean(item.observation || item.suggestedCorrection);
                            const isEditing = editingQuestionKey === rowKey;
                            const editedQ = editedQuestionTexts[rowKey] ?? item.editedText;
                            const hasEditedText = Boolean(editedQ && editedQ.trim().length > 0);
                            const isMarkedCorrect = currentVal === "Approved as Correct" || currentVal === "Approved";

                            return (
                              <tr key={qKey} className="border-b border-zinc-300 hover:bg-slate-50/70 transition-colors">
                                <td className="p-2 border-r border-black font-bold font-mono text-center align-top whitespace-nowrap">
                                  <div className="text-xs font-black text-zinc-900">{item.qNo || `Q.${idx + 1}`}</div>
                                  <div className="flex flex-col items-center gap-1 mt-1 font-sans">
                                    <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 shadow-2xs">
                                      CO: {resolvedCo}
                                    </span>
                                    {isKlRevised ? (
                                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-purple-700 text-white shadow-2xs whitespace-nowrap" title={`Cognitive Level revised from ${setterBloom} to ${revisedBloom}`}>
                                        KL: {setterBloom} ➔ {revisedBloom}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-purple-50 text-purple-800 border border-purple-200 shadow-2xs whitespace-nowrap">
                                        KL: {effectiveBloom}
                                      </span>
                                    )}
                                  </div>
                                </td>

                                <td className="p-2 border-r border-black align-top font-medium text-zinc-800 space-y-1.5">
                                  {hasError ? (
                                    <span className="text-rose-900 font-bold block">{item.observation || "Correction requested"}</span>
                                  ) : (
                                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold shadow-2xs">
                                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                      <span>No Error Identified</span>
                                    </div>
                                  )}
                                  {isKlRevised && (
                                    <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 border border-purple-300 text-[10px] font-black shadow-2xs">
                                      <span>Cognitive Level Revised: {setterBloom} ➔ {revisedBloom}</span>
                                    </div>
                                  )}
                                </td>

                                <td className="p-2 border-r border-black align-top font-medium text-zinc-800">
                                  {/* Meta chips strip above question statement */}
                                  <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                                    <span className="text-[10px] font-black px-2 py-0.5 rounded bg-blue-50 text-blue-900 border border-blue-200">
                                      CO: {resolvedCo}
                                    </span>
                                    {isKlRevised ? (
                                      <span className="text-[10px] font-black px-2 py-0.5 rounded bg-purple-700 text-white shadow-2xs flex items-center gap-1">
                                        <span>KL: {setterBloom} ➔ {revisedBloom} (Revised by Scrutiny)</span>
                                      </span>
                                    ) : (
                                      <span className="text-[10px] font-black px-2 py-0.5 rounded bg-purple-50 text-purple-900 border border-purple-200">
                                        KL: {effectiveBloom}
                                      </span>
                                    )}
                                    {marksVal && (
                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                                        {marksVal} Marks
                                      </span>
                                    )}
                                  </div>

                                  {isEditing ? (
                                    <div className="space-y-2 bg-amber-50/80 p-3 rounded-xl border-2 border-amber-400 animate-in fade-in duration-150">
                                      <div className="flex items-center justify-between">
                                        <span className="text-[11px] font-black uppercase text-amber-900 tracking-wide flex items-center gap-1.5">
                                          <Edit3 className="h-3.5 w-3.5 text-amber-700" />
                                          Edit Question Statement (COE):
                                        </span>
                                        <span className="text-[10px] font-bold text-amber-800 bg-amber-200/80 px-2 py-0.5 rounded">
                                          Editing Mode
                                        </span>
                                      </div>
                                      <QuestionCKEditor
                                        id={`scrutiny_coe_edit_${rowKey.replace(/[^a-zA-Z0-9_]/g, "_")}`}
                                        value={tempEditText}
                                        onChange={(val) => setTempEditText(val)}
                                        placeholder="Type or format rectified question statement..."
                                      />
                                      <div className="flex items-center justify-end gap-2 pt-1">
                                        <button
                                          type="button"
                                          onClick={handleCancelEdit}
                                          className="px-3 py-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-900 bg-white border border-zinc-300 rounded-lg cursor-pointer transition-colors"
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleApplyEdit(setKey, qKey)}
                                          className="px-3.5 py-1.5 text-xs font-black text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
                                        >
                                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                                          Apply Edit
                                        </button>
                                      </div>
                                    </div>
                                  ) : hasEditedText ? (
                                    <div className="space-y-1">
                                      <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-black uppercase text-amber-800 tracking-wide flex items-center gap-1">
                                          <Edit3 className="h-3 w-3 text-amber-600" />
                                          Rectified Question Statement (COE):
                                        </span>
                                        <span className="text-[10px] font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
                                          Rectified in Master QP ✍️
                                        </span>
                                      </div>
                                      <div
                                        style={{ fontFamily: "'Times New Roman', Times, serif" }}
                                        className="text-slate-950 text-[13px] leading-relaxed [&_img]:max-h-24 [&_img]:rounded [&_p]:my-0.5 break-words bg-amber-50/70 p-2.5 rounded-lg border border-amber-300 select-text"
                                        dangerouslySetInnerHTML={{ __html: editedQ }}
                                      />
                                    </div>
                                  ) : hasError ? (
                                    <div className="space-y-1">
                                      <span className="text-[10px] font-black uppercase text-indigo-700 tracking-wide block">
                                        Suggested Revision:
                                      </span>
                                      <div
                                        className="text-indigo-950 font-semibold text-xs [&_img]:max-h-24 [&_img]:rounded [&_p]:my-0.5 break-words bg-indigo-50/60 p-2.5 rounded-lg border border-indigo-200"
                                        dangerouslySetInnerHTML={{ __html: item.suggestedCorrection || "—" }}
                                      />
                                    </div>
                                  ) : (
                                    <div className="space-y-1">
                                      <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-extrabold uppercase text-slate-500 tracking-wide block">
                                          Original Question Statement:
                                        </span>
                                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                          Verified Correct ✓
                                        </span>
                                      </div>
                                      <div
                                        style={{ fontFamily: "'Times New Roman', Times, serif" }}
                                        className="text-slate-800 text-[13px] leading-relaxed [&_img]:max-h-24 [&_img]:rounded [&_p]:my-0.5 break-words bg-slate-50 p-2.5 rounded-lg border border-slate-200 select-text"
                                        dangerouslySetInnerHTML={{
                                          __html: origText && origText.trim().length > 0
                                            ? origText
                                            : "<span class='italic text-slate-400'>Original question statement verified with no errors identified.</span>"
                                        }}
                                      />
                                    </div>
                                  )}
                                </td>

                                <td className="p-2 align-top">
                                  {isCoeView ? (
                                    <div className="space-y-1.5">
                                      {!isFinalized && !isEditing && (
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <button
                                            type="button"
                                            onClick={() => handleMarkCorrect(setKey, qKey)}
                                            className={`px-2 py-1 rounded text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer ${
                                              isMarkedCorrect
                                                ? "bg-emerald-600 text-white shadow-2xs"
                                                : "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300"
                                            }`}
                                            title="Approve this question as correct"
                                          >
                                            <Check className="h-3 w-3 stroke-[3]" />
                                            <span>Correct ✓</span>
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => handleStartEdit(setKey, qKey, item.suggestedCorrection || origText)}
                                            className={`px-2 py-1 rounded text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer ${
                                              hasEditedText
                                                ? "bg-amber-600 text-white shadow-2xs"
                                                : "bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300"
                                            }`}
                                            title="Edit/rectify question statement for Master QP"
                                          >
                                            <Edit3 className="h-3 w-3" />
                                            <span>{hasEditedText ? "Re-Edit ✎" : "Edit ✎"}</span>
                                          </button>
                                        </div>
                                      )}

                                      {/* Status display without textarea */}
                                      {hasEditedText ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                                          <Edit3 className="h-3 w-3 text-amber-700" />
                                          Rectified in Master QP
                                        </span>
                                      ) : isMarkedCorrect ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-bold">
                                          <Check className="h-3 w-3 text-emerald-700 stroke-[3]" />
                                          Verified &amp; Corrected ✓
                                        </span>
                                      ) : currentVal && currentVal !== "Pending COE Review" ? (
                                        <span className="inline-block px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 border border-zinc-200 text-[10px] font-bold">
                                          {currentVal}
                                        </span>
                                      ) : (
                                        <span className="text-[11px] text-zinc-400 font-medium italic block">
                                          Pending Review
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="space-y-1">
                                      <span className={`inline-block px-2.5 py-1 rounded text-xs font-bold ${
                                        currentVal && currentVal !== "Pending COE Review"
                                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                          : "bg-zinc-100 text-zinc-600 border border-zinc-200"
                                      }`}>
                                        {currentVal || "Pending COE Review"}
                                      </span>
                                      {item.editedText && (
                                        <span className="block text-[10px] text-amber-800 font-bold">
                                          (Rectified by COE)
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </React.Fragment>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Scrutiny Member Signatory */}
              <div className="pt-6 border-t border-black flex flex-col sm:flex-row items-start sm:items-end justify-between gap-6 font-sans">
                <div className="space-y-1">
                  <span className="text-xs text-zinc-500 font-bold block">Verified by Scrutiny Committee Member:</span>
                  {report?.memberSignature ? (
                    <div className="border border-zinc-200 rounded p-1 bg-white inline-block">
                      <img src={report.memberSignature} alt="Signature" className="h-10 max-w-[150px] object-contain" />
                    </div>
                  ) : (
                    <div className="h-10 text-xs italic text-zinc-400 flex items-center">
                      (Signature on file)
                    </div>
                  )}
                  <p className="font-bold text-xs text-zinc-900">{memberName}</p>
                  <p className="text-[11px] text-zinc-600">{memberAffiliation}</p>
                </div>

                <div className="text-left sm:text-right space-y-1">
                  <div className="h-10" />
                  <p className="font-bold text-xs text-zinc-900">Controller of Examinations</p>
                  <p className="text-[11px] text-zinc-600">CK College of Engineering &amp; Technology</p>
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: VERIFICATION CHECKLIST (IMAGE 2 TEMPLATE) */}
          {activeModalTab === "checklist" && (
            <div className="bg-white rounded-2xl border-2 border-zinc-300 p-6 sm:p-8 shadow-xs space-y-6 font-sans text-zinc-900">

              {/* Header - Clean Official Banner Logo Only */}
              <div className="text-center space-y-1 pb-4 border-b-2 border-black font-serif">
                <div className="flex items-center justify-center mb-2">
                  <img src="/logo.png" alt="CKCET Logo" className="h-12 sm:h-16 w-auto max-w-full object-contain mx-auto" />
                </div>
                <div className="pt-1 font-sans">
                  <h3 className="font-bold text-xs sm:text-sm uppercase tracking-wider text-black">
                    Office of the Controller of Examinations
                  </h3>
                  <h4 className="font-semibold text-xs text-zinc-800">
                    End Semester Examinations {examSession} – Question Paper Scrutiny Report ({effectiveSet === "setB" ? "SET B" : "SET A"})
                  </h4>
                </div>
              </div>

              {/* Course Details Box matching Image 2 */}
              <div className="space-y-1">
                <h4 className="font-bold text-xs text-black">Course Details:</h4>
                <div className="border border-black grid grid-cols-1 sm:grid-cols-2 text-xs">
                  <div className="p-2 border-b sm:border-b-0 sm:border-r border-black flex items-center justify-between">
                    <span className="font-bold">Programme:</span>
                    <span className="font-semibold">{programme}</span>
                  </div>
                  <div className="p-2 flex items-center justify-between">
                    <span className="font-bold">Department:</span>
                    <span className="font-semibold">{department}</span>
                  </div>
                  <div className="p-2 border-t border-black sm:border-r flex items-center justify-between">
                    <span className="font-bold">Course Code:</span>
                    <span className="font-semibold font-mono">{courseCode}</span>
                  </div>
                  <div className="p-2 border-t border-black flex items-center justify-between">
                    <span className="font-bold">Course Name:</span>
                    <span className="font-semibold truncate">{courseName}</span>
                  </div>
                </div>
              </div>

              {/* 11-point Verification Checklist Table matching Image 2 */}
              <div className="space-y-1">
                <h4 className="font-bold text-xs text-black">
                  Verification Checklist ({effectiveSet === "setB" ? "Set B" : "Set A"}):
                </h4>
                <div className="border border-black overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-zinc-200/90 text-black font-extrabold border-b border-black text-center">
                        <th className="p-2 border-r border-black w-14">Sl.No.</th>
                        <th className="p-2 border-r border-black text-left">Description</th>
                        <th className="p-2 border-r border-black w-24">Status<br />Yes / No</th>
                        <th className="p-2 w-48 sm:w-60">Comments</th>
                      </tr>
                    </thead>
                    <tbody>
                      {SCRUTINY_CHECKLIST_ITEMS.map((item) => {
                        const activeChecklist = effectiveSet === "setB"
                          ? (report?.checklistB || (report?.allocatedSets === "setB" ? report?.checklist : {}) || {})
                          : (report?.checklistA || report?.checklist || {});
                        const itemVal = activeChecklist[`item_${item.id}`] || activeChecklist[item.id] || {};
                        const status = itemVal.status || "Yes";
                        const comments = itemVal.comments || "Satisfied";

                        return (
                          <tr key={item.id} className="border-b border-zinc-300 hover:bg-slate-50/70 transition-colors">
                            <td className="p-2 border-r border-black text-center font-bold font-mono align-top">
                              {item.id}
                            </td>
                            <td className="p-2 border-r border-black align-top font-medium text-zinc-900">
                              {item.text}
                            </td>
                            <td className="p-2 border-r border-black text-center align-top font-bold">
                              <span className={`inline-block px-2.5 py-0.5 rounded text-[11px] font-black ${String(status).toUpperCase() === "YES"
                                  ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                                  : "bg-rose-100 text-rose-900 border border-rose-300"
                                }`}>
                                {status}
                              </span>
                            </td>
                            <td className="p-2 align-top text-zinc-700 font-medium">
                              {comments || "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Remarks / Observation Box */}
              <div className="space-y-1">
                <h4 className="font-bold text-xs text-black">Remarks / Observation:</h4>
                <div className="p-3 border border-black rounded-lg bg-zinc-50/50 text-xs text-zinc-800 leading-relaxed font-medium min-h-[50px]">
                  {report?.remarks || "All questions align accurately with the autonomous course syllabus, appropriate Bloom's levels, and duration."}
                </div>
              </div>

              {/* Declaration Box matching Image 2 */}
              <div className="space-y-1 p-3.5 border border-zinc-300 rounded-xl bg-zinc-50">
                <h4 className="font-bold text-xs text-black">Declaration:</h4>
                <p className="text-[11px] text-zinc-700 leading-relaxed italic">
                  "{SCRUTINY_DECLARATION_TEXT}"
                </p>
                <div className="pt-2 text-xs font-bold text-zinc-900">
                  Date of Verification: <span className="font-semibold underline ml-1">{verificationDate}</span>
                </div>
              </div>

              {/* Committee Member's Verification Table matching Image 2 */}
              <div className="space-y-1">
                <h4 className="font-bold text-xs text-black">Committee Member's Verification:</h4>
                <div className="border border-black overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-zinc-200/90 text-black font-extrabold border-b border-black">
                        <th className="p-2.5 border-r border-black w-1/3">Name of the Scrutiny Committee Member</th>
                        <th className="p-2.5 border-r border-black w-1/3">Affiliation</th>
                        <th className="p-2.5 w-1/3 text-center">Signature</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="p-3 border-r border-black font-bold align-middle">
                          {memberName}
                        </td>
                        <td className="p-3 border-r border-black font-medium align-middle">
                          {memberAffiliation}
                        </td>
                        <td className="p-3 text-center align-middle">
                          {report?.memberSignature ? (
                            <img src={report.memberSignature} alt="Member Signature" className="h-10 max-w-[150px] mx-auto object-contain" />
                          ) : (
                            <span className="font-mono text-emerald-800 font-extrabold text-[11px] px-2 py-1 bg-emerald-50 border border-emerald-200 rounded">
                              Digitally Verified &amp; Signed ✓
                            </span>
                          )}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="p-4 bg-zinc-100 border-t border-zinc-300 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-zinc-600 font-semibold">
            <Building className="h-4 w-4 text-[#120c7a]" />
            <span>Autonomous Examination Board • Office of the COE</span>
          </div>

          <div className="flex items-center gap-2">
            {activeModalTab === "report" && (
              isFinalized ? (
                <span className="px-5 py-2.5 rounded-xl bg-purple-100 text-purple-900 font-extrabold text-xs border border-purple-300 flex items-center gap-2 cursor-not-allowed">
                  <Lock className="h-4 w-4 text-purple-700" />
                  Finalized &amp; Locked 🔒
                </span>
              ) : isCoeView ? (
                <button
                  type="button"
                  onClick={handleSaveActionTaken}
                  disabled={isSavingAction}
                  className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  <Lock className="h-4 w-4 text-white" />
                  <span>{isSavingAction ? "Locking Test..." : (report?.testLocked ? "Update & Test Lock" : "Test Lock")}</span>
                </button>
              ) : null
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-xl bg-white hover:bg-zinc-200 text-zinc-800 font-extrabold text-xs border border-zinc-300 transition-all cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}

