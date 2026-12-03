import React, { useState, useEffect, useRef, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  FileCheck2,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  ShieldCheck,
  Building,
  UserCheck,
  Lock,
  Mail,
  Eye,
  EyeOff,
  LogOut,
  Save,
  Send,
  ArrowLeft,
  BookOpen,
  Calendar,
  Award,
  Layers,
  HelpCircle,
  FileText,
  Clock,
  Sparkles,
  ChevronRight,
  Info,
  Check,
  RotateCcw,
  Printer,
  RefreshCw,
  Landmark,
  Upload,
  Trash2,
  DollarSign,
  Download,
  BookMarked,
  X,
  Table as TableIcon,
  LineChart,
  Grid,
  FileCode2,
  FileSpreadsheet,
  Globe,
  Building2
} from "lucide-react";
import DocumentEmbedViewer from "../../components/DocumentEmbedViewer";
import {
  DEFAULT_PERMITTED_MATERIALS,
  hasAnyPermittedMaterial,
  getPermittedMaterialsList,
  formatPermittedMaterialsNotice
} from "../../utils/permittedMaterialsUtils";
import { db, auth } from "../../firebase";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from "firebase/firestore";
import { signInAnonymously } from "firebase/auth";
import {
  SCRUTINY_CHECKLIST_ITEMS,
  SCRUTINY_DECLARATION_TEXT
} from "../../components/ScrutinyReportModal";
import ScrutinyReportModal from "../../components/ScrutinyReportModal";
import {
  ScrutinyAppointmentOrderDoc,
  ScrutinyAcceptanceModal,
  formatDMY,
  formatDMYWithTime,
  generateScrutinyRefNo
} from "../../components/ScrutinyAppointmentAndAcceptanceModal";
import ScrutinyRemunerationClaimModal from "../../components/ScrutinyRemunerationClaimModal";
import { generateAppointmentOrderPdf } from "../../utils/appointmentOrderPdf";
import { typesetMath } from "../../utils/mathJaxUtils";
import MathTemplateToolbar from "../../components/MathTemplateToolbar";
import { uploadFile, uploadBase64 } from "../../utils/fileUpload";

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

// Reusable CKEditor component with MathTemplateToolbar for suggested corrections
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
        height: 140,
        removePlugins: 'elementspath,exportpdf',
        resize_enabled: false,
        extraPlugins: 'uploadimage,mathjax',
        mathJaxLib: 'https://cdnjs.cloudflare.com/ajax/libs/mathjax/2.7.9/MathJax.js?config=TeX-AMS-MML_HTMLorMML',
        toolbar: [
          { name: 'document', items: ['Source'] },
          { name: 'clipboard', items: ['Cut', 'Copy', 'Paste', 'Undo', 'Redo'] },
          { name: 'editing', items: ['Find', 'Replace', 'SelectAll'] },
          { name: 'basicstyles', items: ['Bold', 'Italic', 'Underline', 'Strike', 'Subscript', 'Superscript', '-', 'RemoveFormat'] },
          { name: 'paragraph', items: ['NumberedList', 'BulletedList', '-', 'Outdent', 'Indent', '-', 'Blockquote', '-', 'JustifyLeft', 'JustifyCenter', 'JustifyRight', 'JustifyBlock'] },
          { name: 'links', items: ['Link', 'Unlink'] },
          { name: 'insert', items: ['Image', 'Table', 'HorizontalRule', 'SpecialChar', 'Mathjax'] },
          { name: 'styles', items: ['Styles', 'Format', 'Font', 'FontSize'] },
          { name: 'colors', items: ['TextColor', 'BGColor'] },
          { name: 'tools', items: ['Maximize'] }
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
    if (!editor) return;
    try {
      if (editor.status === 'ready') {
        const cur = editor.getData();
        const incoming = value || "";

        if (incoming === lastEmittedValueRef.current || incoming.trim() === (cur || "").trim()) {
          return;
        }

        if (cur && cur.trim().length > 0 && incoming.trim().length === 0) {
          return;
        }

        if (editor.focusManager && editor.focusManager.hasFocus) {
          return;
        }

        editor.setData(incoming);
        lastEmittedValueRef.current = incoming;
      }
    } catch (e) { }
  }, [value, id]);

  return (
    <div className="w-full rounded-xl overflow-hidden border border-zinc-200 bg-white shadow-2xs">
      <MathTemplateToolbar editorId={id} />
      <div ref={containerRef} />
    </div>
  );
}

// Memoized Question Statement Viewer with MathJax automatic typesetting
const QuestionStatementViewer = React.memo(
  function QuestionStatementViewer({ html }) {
    const containerRef = useRef(null);

    useEffect(() => {
      if (containerRef.current) {
        typesetMath(containerRef.current);
      }
    }, [html]);

    return (
      <div
        ref={containerRef}
        style={{ fontFamily: "'Times New Roman', Times, serif" }}
        className="text-base sm:text-[18px] text-slate-950 leading-[1.75] font-normal tracking-normal select-text break-words [&_img]:max-w-full [&_img]:h-auto [&_img]:my-3 [&_img]:mx-auto [&_img]:rounded-lg [&_img]:border [&_img]:border-slate-300 [&_img]:shadow-sm [&_img]:block [&_img]:bg-white [&_img]:p-1.5 [&_p]:my-1.5 [&_table]:border-collapse [&_table]:border [&_table]:border-slate-300 [&_th]:border [&_th]:border-slate-300 [&_th]:p-2 [&_td]:border [&_td]:border-slate-300 [&_td]:p-2"
        dangerouslySetInnerHTML={{
          __html: html && html.trim().length > 0
            ? html
            : "<span class='text-rose-600 font-sans font-bold bg-rose-50 px-2.5 py-1 rounded-md border border-rose-200 text-xs italic'>[Question statement not entered]</span>"
        }}
      />
    );
  },
  (prevProps, nextProps) => prevProps.html === nextProps.html
);

// Bloom's Taxonomy - Cognitive Domain levels with action verbs and definitions
const STANDARD_COGNITIVE_BLOOMS = [
  {
    code: "K1",
    name: "Remembering",
    actionVerbs: "Define, list, recall, repeat, state, identify",
    definition: "Recall facts and basic concepts without necessarily understanding their meaning."
  },
  {
    code: "K2",
    name: "Understanding",
    actionVerbs: "Classify, describe, discuss, explain, identify, locate, recognize, translate",
    definition: "Explain ideas or concepts; demonstrate comprehension by organizing, comparing, and interpreting."
  },
  {
    code: "K3",
    name: "Applying",
    actionVerbs: "Apply, execute, implement, solve, use, demonstrate, interpret, operate, sketch",
    definition: "Use information, rules, formulas, and methods in new and concrete situations to solve problems."
  },
  {
    code: "K4",
    name: "Analyzing",
    actionVerbs: "Analyze, differentiate, organize, relate, compare, contrast, distinguish, examine",
    definition: "Draw connections among ideas; break material into constituent parts to understand its organizational structure."
  },
  {
    code: "K5",
    name: "Evaluating",
    actionVerbs: "Appraise, argue, defend, judge, select, support, value, critique, weigh",
    definition: "Justify a stand, decision, or course of action; make judgments based on criteria and standards."
  },
  {
    code: "K6",
    name: "Creating",
    actionVerbs: "Design, assemble, construct, conjecture, develop, formulate, author, investigate",
    definition: "Compile information together in a novel way by combining elements in a new pattern or structure."
  }
];

export default function ScrutinyWorkbench() {
  const location = useLocation();
  const navigate = useNavigate();

  // URL query params
  const queryParams = new URLSearchParams(location.search);
  const urlMemberId = queryParams.get("memberId");

  // Auth & Session Storage Key
  const SCRUTINY_AUTH_STORAGE_KEY = "coe_scrutiny_auth_member";

  // Auth & Session States (Synchronously restored from localStorage on mount/refresh)
  const [authenticatedMember, setAuthenticatedMember] = useState(() => {
    try {
      const saved = localStorage.getItem(SCRUTINY_AUTH_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.id) return parsed;
      }
    } catch (_) { }
    return null;
  });
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [authenticating, setAuthenticating] = useState(false);
  const [activeExamSessionName, setActiveExamSessionName] = useState("Nov./Dec. 2026");

  // Fetch active exam session
  useEffect(() => {
    const q = query(collection(db, "coe_exam_sessions"), where("status", "==", "active"));
    const unsub = onSnapshot(q, (snapshot) => {
      if (!snapshot.empty) {
        const activeDoc = snapshot.docs[0].data();
        if (activeDoc?.sessionName) {
          setActiveExamSessionName(activeDoc.sessionName);
        }
      }
    }, (err) => {
      console.warn("coe_exam_sessions listener note:", err?.message || err);
    });
    return () => unsub();
  }, []);

  // Dashboard Data
  const [allocatedAssignments, setAllocatedAssignments] = useState([]);
  const [scrutinyReportsMap, setScrutinyReportsMap] = useState({});
  const [loadingDashboard, setLoadingDashboard] = useState(false);

  // Inspection Studio States
  const [activeInspectionAssignment, setActiveInspectionAssignment] = useState(null);
  const [activeSet, setActiveSet] = useState("setA"); // "setA" | "setB"
  const [setAObservations, setSetAObservations] = useState({});
  const [setBObservations, setSetBObservations] = useState({});
  // Independent verification checklists for Set A and Set B
  const [checklistResponsesA, setChecklistResponsesA] = useState({});
  const [checklistResponsesB, setChecklistResponsesB] = useState({});
  const [remarks, setRemarks] = useState("");
  const [memberSignature, setMemberSignature] = useState(() => {
    try {
      const saved = localStorage.getItem("coe_scrutiny_auth_member");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.signatureUrl) return parsed.signatureUrl;
      }
    } catch (_) { }
    return "";
  });
  const [signatureMode, setSignatureMode] = useState("upload"); // "upload" | "draw"
  const [uploadingSig, setUploadingSig] = useState(false);
  const [agreedDeclaration, setAgreedDeclaration] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Cognitive Domain Bloom's Taxonomy Levels from Firestore blooms_taxonomy
  const [cognitiveBlooms, setCognitiveBlooms] = useState(STANDARD_COGNITIVE_BLOOMS);

  // Syllabus & Question Bank Drawer States & Docked Side-by-Side Reference Panel
  // "syllabus" | "qb" | null (defaults to "syllabus" so scrutiny members have immediate side-by-side reference)
  const [editorRefPanel, setEditorRefPanel] = useState("syllabus");
  const [showSyllabusDrawer, setShowSyllabusDrawer] = useState(false);
  const [showQbDrawer, setShowQbDrawer] = useState(false);
  const [syllabusData, setSyllabusData] = useState(null);

  // Permitted Reference Materials State
  const [permittedMaterials, setPermittedMaterials] = useState(DEFAULT_PERMITTED_MATERIALS);

  // Helper for immutable permitted materials state updates
  const handleUpdatePermittedMaterials = (updater) => {
    setPermittedMaterials((prev) => {
      const current = prev || DEFAULT_PERMITTED_MATERIALS;
      const patch = typeof updater === "function" ? updater(current) : updater;
      const updated = {
        ...current,
        ...patch,
        enabled: patch.enabled !== undefined ? patch.enabled : true
      };
      return updated;
    });
  };

  // Preview Modal
  const [previewReport, setPreviewReport] = useState(null);

  // Digital Signature Canvas Ref
  const sigCanvasRef = useRef(null);
  const [isDrawingSig, setIsDrawingSig] = useState(false);

  // --------------------------------------------------------------------------
  // 1st-Time Appointment Order & Form of Acceptance States
  // --------------------------------------------------------------------------
  const [coeOfficialSignature, setCoeOfficialSignature] = useState("");
  const [acceptanceAgreed, setAcceptanceAgreed] = useState(false);
  const [acceptanceSigMode, setAcceptanceSigMode] = useState("upload"); // "upload" | "draw"
  const [acceptanceSignature, setAcceptanceSignature] = useState(() => {
    try {
      const saved = localStorage.getItem("coe_scrutiny_auth_member");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.signatureUrl) return parsed.signatureUrl;
      }
    } catch (_) { }
    return "";
  });
  const [uploadingAcceptanceSig, setUploadingAcceptanceSig] = useState(false);
  const [submittingAcceptance, setSubmittingAcceptance] = useState(false);
  const [showAppointmentModal, setShowAppointmentModal] = useState(false);
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [isDownloadingOrderPdf, setIsDownloadingOrderPdf] = useState(false);
  const [showOrderPdfPreview, setShowOrderPdfPreview] = useState(false);
  const [orderPdfPreviewData, setOrderPdfPreviewData] = useState(null); // { doc, blobUrl, filename, download }
  const acceptanceCanvasRef = useRef(null);
  const [isDrawingAcceptanceSig, setIsDrawingAcceptanceSig] = useState(false);

  // Fetch official COE signature from settings or authenticated member data
  useEffect(() => {
    (async () => {
      try {
        if (authenticatedMember?.coeSignatureUrl) {
          setCoeOfficialSignature(authenticatedMember.coeSignatureUrl);
          return;
        }
        const snap = await getDoc(doc(db, "coe_settings", "official_signature"));
        if (snap.exists()) {
          const d = snap.data();
          if (d.signatureUrl) setCoeOfficialSignature(d.signatureUrl);
        }
      } catch (e) { }
    })();
  }, [authenticatedMember?.coeSignatureUrl]);

  // Sync Bloom's Taxonomy Cognitive Domain from Firestore blooms_taxonomy
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "blooms_taxonomy"), (snapshot) => {
      let matchedDomain = null;
      snapshot.forEach((d) => {
        const data = d.data();
        const dName = String(data.name || "").toLowerCase();
        if (dName.includes("cognitive")) {
          matchedDomain = data;
        }
      });

      if (matchedDomain && Array.isArray(matchedDomain.levels) && matchedDomain.levels.length > 0) {
        const mapped = matchedDomain.levels.map((lvl, idx) => {
          const rawCode = String(lvl.code || `K${idx + 1}`).toUpperCase().trim();
          const code = `K${rawCode.replace(/[^0-9]/g, "") || (idx + 1)}`;
          const fallback = STANDARD_COGNITIVE_BLOOMS.find(b => b.code === code) || STANDARD_COGNITIVE_BLOOMS[idx] || {};
          return {
            code: code,
            name: lvl.name || fallback.name || `Level ${idx + 1}`,
            actionVerbs: lvl.actionVerbs || fallback.actionVerbs || "",
            definition: lvl.definition || fallback.definition || `${lvl.name || code} cognitive domain level.`
          };
        });
        mapped.sort((a, b) => {
          const na = parseInt(a.code.replace(/[^0-9]/g, '')) || 0;
          const nb = parseInt(b.code.replace(/[^0-9]/g, '')) || 0;
          return na - nb;
        });
        setCognitiveBlooms(mapped);
      }
    }, (err) => {
      console.warn("Blooms taxonomy fetch note:", err?.message || err);
    });
    return () => unsub();
  }, []);

  // Fetch Syllabus Units & Course Outcomes for Active Assignment dynamically from Firestore
  useEffect(() => {
    if (!activeInspectionAssignment?.subjectCode) {
      setSyllabusData(null);
      return;
    }
    const ass = activeInspectionAssignment;
    let isSubscribed = true;

    const fetchSyllabus = async () => {
      try {
        const rawCode = ass.subjectCode;
        const rawTitle = ass.subjectTitle || "";
        const cleanTargetCode = String(rawCode).replace(/[^A-Za-z0-9]/g, "").toUpperCase();

        let foundUnits = null;
        let foundCos = null;

        // 1st Check: courses collection
        try {
          const coursesSnap = await getDocs(collection(db, "courses"));
          coursesSnap.forEach(d => {
            if (foundUnits) return;
            const data = d.data();
            const docCode = String(data.code || data.subjectCode || data.courseCode || d.id).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
            if (docCode && (docCode.includes(cleanTargetCode) || cleanTargetCode.includes(docCode))) {
              if (Array.isArray(data.units) && data.units.length > 0) {
                foundUnits = data.units.map((u, idx) => ({
                  unit: u.unit || idx + 1,
                  title: u.title || u.name || `Unit ${idx + 1}`,
                  topics: u.topics || u.content || (typeof u === "string" ? u : "")
                }));
              }
              if (Array.isArray(data.co) && data.co.length > 0) {
                foundCos = data.co;
              }
            }
          });
        } catch (e) { }

        // 2nd Check: co_configuration collection
        if (!foundUnits) {
          try {
            const coConfigSnap = await getDocs(collection(db, "co_configuration"));
            coConfigSnap.forEach(d => {
              if (foundUnits) return;
              const data = d.data();
              const docCode = String(data.subjectCode || data.courseCode || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
              if (docCode && (docCode.includes(cleanTargetCode) || cleanTargetCode.includes(docCode))) {
                if (Array.isArray(data.units) && data.units.length > 0) {
                  foundUnits = data.units.map((u, idx) => ({
                    unit: u.unit || idx + 1,
                    title: u.title || u.name || `Unit ${idx + 1}`,
                    topics: u.topics || u.content || (typeof u === "string" ? u : "")
                  }));
                }
                if (Array.isArray(data.coData) && data.coData.length > 0) {
                  foundCos = data.coData;
                }
              }
            });
          } catch (e) { }
        }

        // 3rd Check: syllabus_data collection
        if (!foundUnits) {
          try {
            const syllSnap = await getDocs(collection(db, "syllabus_data"));
            syllSnap.forEach(d => {
              if (foundUnits) return;
              const data = d.data();
              const sems = data.semesters || {};
              Object.values(sems).forEach(semObj => {
                const subList = semObj.subjects || semObj || [];
                if (Array.isArray(subList)) {
                  subList.forEach(s => {
                    const sCode = String(s.code || s.subjectCode || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
                    if (sCode && sCode === cleanTargetCode) {
                      if (Array.isArray(s.units) && s.units.length > 0) {
                        foundUnits = s.units.map((u, idx) => ({
                          unit: u.unit || idx + 1,
                          title: u.title || u.name || `Unit ${idx + 1}`,
                          topics: u.topics || u.content || (typeof u === "string" ? u : "")
                        }));
                      }
                    }
                  });
                }
              });
            });
          } catch (e) { }
        }

        if (isSubscribed) {
          if (foundUnits && foundUnits.length > 0) {
            setSyllabusData({
              subjectCode: rawCode,
              subjectTitle: rawTitle,
              units: foundUnits,
              cos: foundCos
            });
          } else {
            setSyllabusData(null);
          }
        }
      } catch (err) {
        console.error("Error resolving syllabus:", err);
        if (isSubscribed) setSyllabusData(null);
      }
    };

    fetchSyllabus();
    return () => { isSubscribed = false; };
  }, [activeInspectionAssignment]);

  // Sync Permitted Reference Materials from Assignment or Existing Report
  useEffect(() => {
    if (!activeInspectionAssignment) return;
    const ass = activeInspectionAssignment;
    const existingReport = scrutinyReportsMap[ass.id];
    if (existingReport?.permittedMaterials) {
      setPermittedMaterials(existingReport.permittedMaterials);
    } else if (ass.permittedMaterials) {
      setPermittedMaterials(ass.permittedMaterials);
    } else {
      setPermittedMaterials(DEFAULT_PERMITTED_MATERIALS);
    }
  }, [activeInspectionAssignment, scrutinyReportsMap]);

  // Handle Acceptance Signature File Upload
  const handleAcceptanceSigUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validTypes = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
    if (!validTypes.includes(file.type.toLowerCase()) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
      alert("Unsupported file format. Please upload a PNG, JPG, or JPEG signature image.");
      e.target.value = "";
      return;
    }

    setUploadingAcceptanceSig(true);
    try {
      const ext = file.name.split('.').pop() || "png";
      const sanitizedMemberId = String(authenticatedMember?.id || "member").replace(/[^a-zA-Z0-9_]/g, "_");
      const storagePath = `scrutiny_signatures/${sanitizedMemberId}_acceptance_${Date.now()}.${ext}`;

      const downloadUrl = await uploadFile(storagePath, file, file.type);
      setAcceptanceSignature(downloadUrl);
      setMemberSignature(downloadUrl);

      // Persist signature to member profile in Firestore & localStorage so it's auto-reused everywhere
      if (authenticatedMember?.id) {
        try {
          await updateDoc(doc(db, "coe_scrutiny_members", authenticatedMember.id), {
            signatureUrl: downloadUrl,
            updatedAt: serverTimestamp()
          });
          setAuthenticatedMember((prev) => {
            const updated = { ...prev, signatureUrl: downloadUrl };
            try { localStorage.setItem(SCRUTINY_AUTH_STORAGE_KEY, JSON.stringify(updated)); } catch (_) { }
            return updated;
          });
        } catch (e) {
          console.warn("Could not sync acceptance signature to profile:", e);
        }
      }
    } catch (err) {
      console.error("Signature upload failed, using Base64 fallback:", err);
      try {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            setAcceptanceSignature(reader.result);
            setMemberSignature(reader.result);
          }
        };
        reader.readAsDataURL(file);
      } catch (fbErr) {
        alert("Failed to process signature: " + (err.message || "Unknown error"));
      }
    } finally {
      setUploadingAcceptanceSig(false);
      if (e.target) e.target.value = "";
    }
  };

  // Acceptance Canvas Drawing Handlers
  const startDrawingAcceptance = (e) => {
    setIsDrawingAcceptanceSig(true);
    const canvas = acceptanceCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || e.touches?.[0]?.clientX) - rect.left;
    const y = (e.clientY || e.touches?.[0]?.clientY) - rect.top;
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const drawAcceptance = (e) => {
    if (!isDrawingAcceptanceSig) return;
    const canvas = acceptanceCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || e.touches?.[0]?.clientX) - rect.left;
    const y = (e.clientY || e.touches?.[0]?.clientY) - rect.top;
    ctx.lineTo(x, y);
    ctx.strokeStyle = "#120c7a";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.stroke();
  };

  const endDrawingAcceptance = () => {
    if (!isDrawingAcceptanceSig) return;
    setIsDrawingAcceptanceSig(false);
    const canvas = acceptanceCanvasRef.current;
    if (canvas) {
      setAcceptanceSignature(canvas.toDataURL("image/png"));
    }
  };

  const clearAcceptanceSignature = () => {
    const canvas = acceptanceCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setAcceptanceSignature("");
  };

  // Submit Official Form of Acceptance
  const handleSubmitAcceptance = async () => {
    if (!authenticatedMember) return;
    if (!acceptanceSignature) {
      alert("Please upload or draw your digital signature before submitting.");
      return;
    }
    if (!acceptanceAgreed) {
      alert("Please confirm the declaration checkbox to accept the appointment.");
      return;
    }

    setSubmittingAcceptance(true);
    try {
      let finalSig = acceptanceSignature;
      if (finalSig && finalSig.startsWith("data:")) {
        try {
          const sanitizedMemberId = String(authenticatedMember?.id || "member").replace(/[^a-zA-Z0-9_]/g, "_");
          const storagePath = `scrutiny_signatures/${sanitizedMemberId}_acceptance_${Date.now()}.png`;
          finalSig = await uploadBase64(storagePath, finalSig);
        } catch (uploadErr) {
          console.warn("Storage upload fallback note:", uploadErr);
        }
      }

      const refNo = authenticatedMember.refNo || generateScrutinyRefNo(authenticatedMember, activeExamSessionName);
      const orderDate = formatDMYWithTime(authenticatedMember.orderDate || authenticatedMember.createdAt);
      const acceptedDate = formatDMYWithTime(new Date());

      const updateData = {
        accepted: true,
        acceptedAt: new Date().toISOString(),
        acceptedDate: acceptedDate,
        signatureUrl: finalSig,
        refNo: refNo,
        orderDate: orderDate,
        status: "accepted",
        updatedAt: serverTimestamp()
      };

      await updateDoc(doc(db, "coe_scrutiny_members", authenticatedMember.id), updateData);

      setAuthenticatedMember((prev) => {
        const updated = {
          ...prev,
          ...updateData
        };
        try {
          localStorage.setItem(SCRUTINY_AUTH_STORAGE_KEY, JSON.stringify(updated));
        } catch (_) { }
        return updated;
      });

      // Prepopulate memberSignature for subsequent scrutiny reports
      if (!memberSignature) {
        setMemberSignature(finalSig);
      }

      alert("Appointment Accepted Successfully!\n\nYou now have full access to scrutinize your allocated question papers.");
    } catch (err) {
      console.error("Submit acceptance error:", err);
      alert("Failed to submit acceptance: " + err.message);
    } finally {
      setSubmittingAcceptance(false);
    }
  };

  // Direct PDF generator & Preview Modal Handler
  const handleDownloadOrderPdf = async () => {
    try {
      setIsDownloadingOrderPdf(true);
      const result = await generateAppointmentOrderPdf({
        member: authenticatedMember,
        examSession: activeExamSessionName || authenticatedMember?.examSession || "APR/MAY 2026",
        coeSignatureUrl: coeOfficialSignature || authenticatedMember?.coeSignatureUrl || authenticatedMember?.senderSignatureUrl || "",
        coeSignatoryName: "Dr. N.KAMALAKANNAN",
        coeSignatoryTitle: "Controller of Examinations",
        allocatedAssignments,
        autoSave: false
      });
      setOrderPdfPreviewData(result);
      setShowOrderPdfPreview(true);
    } catch (err) {
      console.error("Failed to generate PDF:", err);
      alert("Failed to generate PDF preview: " + err.message);
    } finally {
      setIsDownloadingOrderPdf(false);
    }
  };

  const handleClosePdfPreview = () => {
    setShowOrderPdfPreview(false);
  };

  // Helper to strip HTML for text display
  const stripHtml = (html) => {
    if (!html) return "";
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    return tmp.textContent || tmp.innerText || "";
  };

  // Helper to clean any undefined values recursively from payloads and heal any previously corrupted ";base64," image URIs
  const cleanFirestorePayload = (obj) => {
    if (obj === undefined) return null;
    if (obj === null || typeof obj !== "object") {
      if (typeof obj === "string" && obj.includes(";base64,")) {
        return obj.replace(/(src=["'])\s*;base64,([A-Za-z0-9+/=\s]+)/gi, (_m, prefix, b64) => {
          const head = b64.trim().slice(0, 8);
          let mime = "image/png";
          if (head.startsWith("/9j/")) mime = "image/jpeg";
          else if (head.startsWith("R0lGOD")) mime = "image/gif";
          else if (head.startsWith("UklGR")) mime = "image/webp";
          return `${prefix}data:${mime};base64,${b64}`;
        });
      }
      return obj;
    }
    if (Array.isArray(obj)) {
      return obj
        .filter((item) => item !== undefined)
        .map((item) => cleanFirestorePayload(item));
    }
    const cleaned = {};
    for (const [key, val] of Object.entries(obj)) {
      if (val !== undefined) {
        cleaned[key] = cleanFirestorePayload(val);
      }
    }
    return cleaned;
  };

  // Sanitizes question statement for the scrutiny report document to prevent exceeding Firestore's 1 MiB document limit.
  // Questions in engineering subjects (e.g. Mechanics) often contain heavy inline base64 images (diagrams) inserted by setters (300KB-800KB each).
  // The actual question papers in coe_setter_assignments already hold the full diagrams.
  // Replacing inline base64 image data URIs with a lightweight marker keeps the report document tiny (< 50 KB).
  const sanitizeTextForReport = (text) => {
    if (!text) return "";
    return String(text).replace(/src=["']data:image\/[^"']+["']/gi, 'src="" data-diagram="true" alt="[Diagram]"');
  };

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

  // Helper to extract question list for scrutiny
  const extractQuestionsForScrutiny = (paper) => {
    if (!paper || !Array.isArray(paper.sections)) return [];
    const list = [];
    paper.sections.forEach((sec, secIdx) => {
      const partName = sec.name || `PART – ${String.fromCharCode(65 + secIdx)}`;
      (sec.questions || []).forEach((q) => {
        const isEitherOr = q.optionB !== undefined;
        const baseLabel = isEitherOr ? `${q.qNo}(a)` : `${q.qNo}`;

        // Main Question / Option A
        if (q.isSplit && Array.isArray(q.subParts) && q.subParts.length > 0) {
          q.subParts.forEach((sp, idx) => {
            const subLabel = sp.label || `(${String.fromCharCode(105 + idx)})`;
            const qKey = `Q.${baseLabel} ${subLabel}`;
            const resolvedBloom = formatBloomDisplay(sp.bloom || sp.blooms || sp.kLevel || sp.kl || q.bloom || q.blooms || q.kLevel, q.qNo);
            const resolvedCo = formatCoDisplay(sp.co || sp.courseOutcome || q.co, q.qNo);
            list.push({
              key: qKey,
              qNo: qKey,
              part: partName,
              text: sp.text || "",
              marks: sp.marks || "",
              co: resolvedCo,
              bloom: resolvedBloom
            });
          });
        } else {
          const qKey = `Q.${baseLabel}`;
          const resolvedBloom = formatBloomDisplay(q.bloom || q.blooms || q.kLevel || q.kl || q.suggestedKLevel, q.qNo);
          const resolvedCo = formatCoDisplay(q.co || q.courseOutcome, q.qNo);
          list.push({
            key: qKey,
            qNo: qKey,
            part: partName,
            text: q.text || "",
            marks: q.marks || "",
            co: resolvedCo,
            bloom: resolvedBloom
          });
        }

        // Option B (if Either / Or)
        if (isEitherOr) {
          const baseLabelB = `${q.qNo}(b)`;
          if (q.isSplitOptionB && Array.isArray(q.subPartsOptionB) && q.subPartsOptionB.length > 0) {
            q.subPartsOptionB.forEach((sp, idx) => {
              const subLabel = sp.label || `(${String.fromCharCode(105 + idx)})`;
              const qKey = `Q.${baseLabelB} ${subLabel}`;
              const resolvedBloom = formatBloomDisplay(sp.bloom || sp.blooms || sp.kLevel || sp.kl || q.bloomOptionB || q.optionBBlooms || q.blooms || q.kLevel, q.qNo);
              const resolvedCo = formatCoDisplay(sp.co || sp.courseOutcome || q.coOptionB || q.optionBCo || q.co, q.qNo);
              list.push({
                key: qKey,
                qNo: qKey,
                part: partName,
                text: sp.text || "",
                marks: sp.marks || "",
                co: resolvedCo,
                bloom: resolvedBloom
              });
            });
          } else {
            const qKey = `Q.${baseLabelB}`;
            const resolvedBloom = formatBloomDisplay(q.bloomOptionB || q.optionBBlooms || q.bloom || q.blooms || q.kLevel || q.kl, q.qNo);
            const resolvedCo = formatCoDisplay(q.coOptionB || q.optionBCo || q.co, q.qNo);
            list.push({
              key: qKey,
              qNo: qKey,
              part: partName,
              text: q.optionB || "",
              marks: q.marks || "",
              co: resolvedCo,
              bloom: resolvedBloom
            });
          }
        }
      });
    });
    return list;
  };

  // 1. Pre-fill registered email if memberId is present in URL, but DO NOT auto-login
  useEffect(() => {
    if (urlMemberId) {
      const fetchMemberEmail = async () => {
        try {
          if (!auth.currentUser) {
            try { await signInAnonymously(auth); } catch (_) { }
          }
          const snap = await getDoc(doc(db, "coe_scrutiny_members", urlMemberId));
          if (snap.exists()) {
            const data = snap.data();
            if (data.email) {
              setLoginEmail(data.email);
            }
          }
        } catch (err) {
          console.warn("Could not prefill scrutiny member email:", err);
        }
      };
      fetchMemberEmail();
    }
  }, [urlMemberId]);

  // 2. Login Form Submission - Requires explicit correct credentials
  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setLoginError("");
    setAuthenticating(true);

    try {
      if (!auth.currentUser) {
        try { await signInAnonymously(auth); } catch (_) { }
      }

      const cleanEmail = loginEmail.trim().toLowerCase();
      const cleanPass = loginPassword.trim();

      if (!cleanEmail || !cleanPass) {
        throw new Error("Please enter both your registered email address and password.");
      }

      let matched = null;

      // Check against specific member record if urlMemberId exists in URL
      if (urlMemberId) {
        try {
          const docSnap = await getDoc(doc(db, "coe_scrutiny_members", urlMemberId));
          if (docSnap.exists()) {
            const d = docSnap.data();
            const dEmail = (d.email || "").trim().toLowerCase();
            const dPass = (d.password || "").trim();

            if (dEmail === cleanEmail && dPass === cleanPass) {
              matched = { id: docSnap.id, ...d };
            } else if (dEmail === cleanEmail && dPass !== cleanPass) {
              throw new Error("Incorrect password. Please verify your credentials sent by COE.");
            }
          }
        } catch (mErr) {
          if (mErr.message?.includes("Incorrect password")) {
            throw mErr;
          }
        }
      }

      // Query across all scrutiny committee accounts by email
      if (!matched) {
        const qMembers = query(
          collection(db, "coe_scrutiny_members"),
          where("email", "==", cleanEmail)
        );
        const snap = await getDocs(qMembers);

        if (snap.empty) {
          throw new Error("No Scrutiny Committee account found with this email address.");
        }

        snap.forEach((d) => {
          const md = d.data();
          if ((md.password || "").trim() === cleanPass) {
            matched = { id: d.id, ...md };
          }
        });

        if (!matched) {
          throw new Error("Incorrect password. Please verify your credentials sent by COE.");
        }
      }

      setAuthenticatedMember(matched);
      try {
        localStorage.setItem(SCRUTINY_AUTH_STORAGE_KEY, JSON.stringify(matched));
      } catch (_) { }
      loadAllocatedPapers(matched);
    } catch (err) {
      setLoginError(err.message);
    } finally {
      setAuthenticating(false);
    }
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem(SCRUTINY_AUTH_STORAGE_KEY);
    } catch (_) { }
    setAuthenticatedMember(null);
    setActiveInspectionAssignment(null);
    setAllocatedAssignments([]);
    setLoginEmail("");
    setLoginPassword("");
  };

  // 3. Load Allocated Question Papers
  const loadAllocatedPapers = async (member) => {
    if (!member?.allocatedQpIds || member.allocatedQpIds.length === 0) {
      setAllocatedAssignments([]);
      return;
    }

    setLoadingDashboard(true);
    try {
      const qpList = [];
      for (const qpId of member.allocatedQpIds) {
        const assSnap = await getDoc(doc(db, "coe_setter_assignments", qpId));
        if (assSnap.exists()) {
          const assData = assSnap.data();
          const hasTwoSets = Boolean(Number(assData.numSets) === 2 || assData.submittedPaperB || assData.draftPaperB);
          const rawScope = member.allocatedQpSets?.[qpId] || assData.scrutinyAllocations?.[member.id]?.allocatedSets || assData.allocatedSets || "setA";
          const allocatedScope = !hasTwoSets ? "setA" : rawScope;
          qpList.push({ id: assSnap.id, ...assData, allocatedSets: allocatedScope });
        }
      }
      setAllocatedAssignments(qpList);

      // Auto-heal / sync semester and regulation from primary allocated paper if missing from member document
      if (qpList.length > 0 && member?.id) {
        const primaryPaper = qpList[0];
        const updates = {};
        if (!member.semester && primaryPaper.semester) updates.semester = primaryPaper.semester;
        if (!member.regulation && primaryPaper.regulation) updates.regulation = primaryPaper.regulation;
        if (!member.programme && primaryPaper.programme) updates.programme = primaryPaper.programme;
        if (!member.subjectCode && primaryPaper.subjectCode) updates.subjectCode = primaryPaper.subjectCode;
        if (!member.subjectTitle && primaryPaper.subjectTitle) updates.subjectTitle = primaryPaper.subjectTitle;
        if (!member.qpDepartment && (primaryPaper.deptDisplay || primaryPaper.department)) {
          updates.qpDepartment = primaryPaper.deptDisplay || primaryPaper.department;
        }
        if (!member.department && (primaryPaper.department || primaryPaper.deptDisplay)) {
          updates.department = primaryPaper.department || primaryPaper.deptDisplay;
        }
        if (Object.keys(updates).length > 0) {
          try {
            await updateDoc(doc(db, "coe_scrutiny_members", member.id), updates);
            setAuthenticatedMember((prev) => {
              const merged = { ...prev, ...updates };
              try {
                localStorage.setItem(SCRUTINY_AUTH_STORAGE_KEY, JSON.stringify(merged));
              } catch (_) { }
              return merged;
            });
          } catch (_) { }
        }
      }

      // Fetch existing scrutiny reports submitted by this member
      const reportsQuery = query(
        collection(db, "coe_scrutiny_reports"),
        where("memberId", "==", member.id)
      );
      const reportsSnap = await getDocs(reportsQuery);
      const rMap = {};
      reportsSnap.forEach((rd) => {
        const rData = rd.data();
        if (rData.assignmentId) {
          rMap[rData.assignmentId] = { id: rd.id, ...rData };
        }
      });
      setScrutinyReportsMap(rMap);
    } catch (err) {
      console.error("Error loading allocated papers:", err);
    } finally {
      setLoadingDashboard(false);
    }
  };

  // On page mount / refresh: automatically fetch allocated papers & sync latest Firestore profile
  useEffect(() => {
    if (!authenticatedMember?.id) return;
    let isMounted = true;

    (async () => {
      try {
        if (!auth.currentUser) {
          try { await signInAnonymously(auth); } catch (_) { }
        }
        await loadAllocatedPapers(authenticatedMember);

        // Fetch fresh member record from Firestore
        const snap = await getDoc(doc(db, "coe_scrutiny_members", authenticatedMember.id));
        if (snap.exists()) {
          const freshData = { id: snap.id, ...snap.data() };
          if (freshData.status === "disabled") {
            try { localStorage.removeItem(SCRUTINY_AUTH_STORAGE_KEY); } catch (_) { }
            if (isMounted) {
              setAuthenticatedMember(null);
              setLoginError("Your scrutiny account has been disabled by the Controller of Examinations.");
            }
          } else {
            if (isMounted) {
              setAuthenticatedMember((prev) => {
                const merged = { ...prev, ...freshData };
                try {
                  localStorage.setItem(SCRUTINY_AUTH_STORAGE_KEY, JSON.stringify(merged));
                } catch (_) { }
                return merged;
              });
              if (freshData.signatureUrl) {
                setAcceptanceSignature((prev) => prev || freshData.signatureUrl);
                setMemberSignature((prev) => prev || freshData.signatureUrl);
              }
            }
          }
        }
      } catch (err) {
        console.warn("Background sync for scrutiny member note:", err);
      }
    })();

    return () => { isMounted = false; };
  }, [authenticatedMember?.id]);

  // 4. Open Inspection Studio for an Allocated Question Paper
  const handleOpenInspection = (ass) => {
    const existingReport = scrutinyReportsMap[ass.id];
    const isLockedByCoe = Boolean(
      existingReport?.testLocked ||
      ass?.testLocked ||
      existingReport?.actionTakenVisited ||
      ass?.actionTakenVisited ||
      existingReport?.coeReviewed ||
      ass?.coeReviewed ||
      existingReport?.finalized ||
      ass?.finalized ||
      (existingReport?.status === "submitted" && existingReport?.setA?.length > 0 && existingReport.setA.every(item => item.actionTaken && item.actionTaken.trim().length > 0))
    );
    if (isLockedByCoe) {
      alert("This question paper has been reviewed and finalized by the Office of the Controller of Examinations. No further editing is permitted.");
      return;
    }

    setActiveInspectionAssignment(ass);
    const allocatedScope = authenticatedMember?.allocatedQpSets?.[ass.id] || ass.allocatedSets || ass.scrutinyAllocations?.[authenticatedMember?.id]?.allocatedSets || "setA";
    setActiveSet(allocatedScope === "setB" ? "setB" : "setA");

    // Pre-populate if report already exists
    if (existingReport) {
      const mapA = {};
      (existingReport.setA || []).forEach((item) => {
        mapA[item.qNo] = item;
      });
      setSetAObservations(mapA);

      const mapB = {};
      (existingReport.setB || []).forEach((item) => {
        mapB[item.qNo] = item;
      });
      setSetBObservations(mapB);

      // Separate independent Set A and Set B checklists
      const savedChecklistA = existingReport.checklistA || (existingReport.allocatedSets === "setB" ? {} : existingReport.checklist) || {};
      const savedChecklistB = existingReport.checklistB || (existingReport.allocatedSets === "setB" ? existingReport.checklist : {}) || {};
      setChecklistResponsesA(savedChecklistA);
      setChecklistResponsesB(savedChecklistB);

      setRemarks(existingReport.remarks || "");
      // Pre-fill signature from report, or member profile, or current signature state
      setMemberSignature(existingReport.memberSignature || authenticatedMember?.signatureUrl || memberSignature || "");
      setAgreedDeclaration(Boolean(existingReport.status === "submitted"));
    } else {
      // Default blank inspection state - independent clean checklists
      setSetAObservations({});
      setSetBObservations({});
      setChecklistResponsesA({});
      setChecklistResponsesB({});
      setRemarks("");
      // Automatically pre-fill member's stored digital signature so they don't have to re-upload it
      setMemberSignature(authenticatedMember?.signatureUrl || memberSignature || "");
      setAgreedDeclaration(false);
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Typeset MathJax formulas on question statements whenever paper inspection or active set changes
  useEffect(() => {
    if (activeInspectionAssignment) {
      typesetMath();
    }
  }, [activeInspectionAssignment, activeSet]);

  // Toggle observation status for question: "CORRECT" or "NEEDS_CORRECTION"
  const handleToggleQuestionStatus = (qItem, newStatus) => {
    const isSetB = activeSet === "setB";
    const setter = isSetB ? setSetBObservations : setSetAObservations;

    setter((prev) => {
      const existing = prev[qItem.qNo] || {};
      const targetStatus = existing.status === newStatus ? null : newStatus;
      return {
        ...prev,
        [qItem.qNo]: {
          ...existing,
          qNo: qItem.qNo,
          part: qItem.part,
          status: targetStatus,
          observation: targetStatus === "CORRECT" ? "" : (existing.observation || ""),
          suggestedCorrection: targetStatus === "CORRECT" ? "" : (existing.suggestedCorrection || "")
        }
      };
    });

    // Re-trigger MathJax to ensure formula rendering is never lost
    setTimeout(() => typesetMath(), 50);
    setTimeout(() => typesetMath(), 300);
  };

  const handleUpdateObservationField = (qNo, field, val) => {
    const isSetB = activeSet === "setB";
    const setter = isSetB ? setSetBObservations : setSetAObservations;

    setter((prev) => ({
      ...prev,
      [qNo]: {
        ...(prev[qNo] || {}),
        qNo,
        status: "NEEDS_CORRECTION",
        [field]: val
      }
    }));
  };

  // Update Checklist Item for the actively selected set (Set A or Set B)
  const handleChecklistChange = (itemId, statusVal, commentsVal) => {
    const isSetB = activeSet === "setB";
    const setter = isSetB ? setChecklistResponsesB : setChecklistResponsesA;
    setter((prev) => {
      const current = prev[`item_${itemId}`] || {};
      return {
        ...prev,
        [`item_${itemId}`]: {
          status: statusVal !== undefined ? statusVal : current.status,
          comments: commentsVal !== undefined ? commentsVal : current.comments
        }
      };
    });
  };

  // Signature Canvas Drawing
  const startDrawing = (e) => {
    setIsDrawingSig(true);
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || e.touches?.[0]?.clientX) - rect.left;
    const y = (e.clientY || e.touches?.[0]?.clientY) - rect.top;
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const draw = (e) => {
    if (!isDrawingSig) return;
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || e.touches?.[0]?.clientX) - rect.left;
    const y = (e.clientY || e.touches?.[0]?.clientY) - rect.top;
    ctx.lineTo(x, y);
    ctx.strokeStyle = "#120c7a";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.stroke();
  };

  const endDrawing = () => {
    if (!isDrawingSig) return;
    setIsDrawingSig(false);
    const canvas = sigCanvasRef.current;
    if (canvas) {
      setMemberSignature(canvas.toDataURL("image/png"));
    }
  };

  const clearSignature = () => {
    const canvas = sigCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setMemberSignature("");
  };

  // Handle Official Signature File Upload (Strict Max 30 KB, Stored in Firebase Storage)
  const handleSignatureFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Strict 30 KB limit check: 30 * 1024 = 30,720 bytes
    const MAX_SIZE_BYTES = 30 * 1024;
    if (file.size > MAX_SIZE_BYTES) {
      const fileSizeKB = (file.size / 1024).toFixed(1);
      alert(`Signature file size (${fileSizeKB} KB) exceeds the maximum allowed limit of 30 KB. Please select a smaller file under 30 KB.`);
      e.target.value = "";
      return;
    }

    const validTypes = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
    if (!validTypes.includes(file.type.toLowerCase()) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
      alert("Unsupported file format. Please upload a PNG, JPG, or JPEG signature image.");
      e.target.value = "";
      return;
    }

    setUploadingSig(true);
    try {
      const ext = file.name.split('.').pop() || "png";
      const sanitizedMemberId = String(authenticatedMember?.id || "member").replace(/[^a-zA-Z0-9_]/g, "_");
      const sanitizedAssId = String(activeInspectionAssignment?.id || "scrutiny").replace(/[^a-zA-Z0-9_]/g, "_");
      const storagePath = `scrutiny_signatures/${sanitizedMemberId}_${sanitizedAssId}_${Date.now()}.${ext}`;

      const downloadUrl = await uploadFile(storagePath, file, file.type);
      setMemberSignature(downloadUrl);
      setAcceptanceSignature(downloadUrl);

      // Persist signature to member profile in Firestore & localStorage so it's auto-reused across all papers and forms
      if (authenticatedMember?.id) {
        try {
          await updateDoc(doc(db, "coe_scrutiny_members", authenticatedMember.id), {
            signatureUrl: downloadUrl,
            updatedAt: serverTimestamp()
          });
          setAuthenticatedMember((prev) => {
            const updated = { ...prev, signatureUrl: downloadUrl };
            try { localStorage.setItem(SCRUTINY_AUTH_STORAGE_KEY, JSON.stringify(updated)); } catch (_) { }
            return updated;
          });
        } catch (e) {
          console.warn("Could not sync member signature to profile:", e);
        }
      }
    } catch (err) {
      console.error("Signature upload to storage failed:", err);
      // Fallback to Base64 data URL so reviewer is never blocked
      try {
        const reader = new FileReader();
        reader.onload = () => {
          setMemberSignature(reader.result);
          setAcceptanceSignature(reader.result);
        };
        reader.readAsDataURL(file);
      } catch (fbErr) {
        alert("Failed to process signature image: " + (err.message || "Unknown error"));
      }
    } finally {
      setUploadingSig(false);
      if (e.target) e.target.value = "";
    }
  };

  // Dynamic Inspection & Validation States for Unlocking COE Submission
  const activePaperA = activeInspectionAssignment
    ? (activeInspectionAssignment.submittedPaperA || activeInspectionAssignment.submittedPaper || activeInspectionAssignment.draftPaperA || activeInspectionAssignment.draftPaper)
    : null;
  const activePaperB = activeInspectionAssignment
    ? (activeInspectionAssignment.submittedPaperB || activeInspectionAssignment.draftPaperB)
    : null;
  const activeAllocScope = activeInspectionAssignment
    ? (authenticatedMember?.allocatedQpSets?.[activeInspectionAssignment.id] || activeInspectionAssignment.allocatedSets || activeInspectionAssignment.scrutinyAllocations?.[authenticatedMember?.id]?.allocatedSets || "setA")
    : "setA";
  const activeHasTwoSets = Boolean(activePaperB || Number(activeInspectionAssignment?.numSets) === 2);
  const activeAllowSetA = activeAllocScope === "both" || activeAllocScope === "setA";
  const activeAllowSetB = activeHasTwoSets && (activeAllocScope === "both" || activeAllocScope === "setB");

  const qListToCheckA = useMemo(() => {
    return (activeInspectionAssignment && activeAllowSetA) ? extractQuestionsForScrutiny(activePaperA) : [];
  }, [activeInspectionAssignment, activeAllowSetA, activePaperA]);

  const qListToCheckB = useMemo(() => {
    return (activeInspectionAssignment && activeAllowSetB) ? extractQuestionsForScrutiny(activePaperB) : [];
  }, [activeInspectionAssignment, activeAllowSetB, activePaperB]);

  const isQuestionChecked = (obs) => {
    if (!obs || !obs.status) return false;
    if (obs.status === "CORRECT") return true;
    if (obs.status === "NEEDS_CORRECTION") {
      return Boolean(
        (obs.observation && obs.observation.trim().length > 0) ||
        (obs.suggestedCorrection && obs.suggestedCorrection.trim().length > 0)
      );
    }
    return false;
  };

  const checkedCountA = qListToCheckA.filter((q) => isQuestionChecked(setAObservations[q.qNo])).length;
  const checkedCountB = qListToCheckB.filter((q) => isQuestionChecked(setBObservations[q.qNo])).length;

  const totalQuestionsA = qListToCheckA.length;
  const totalQuestionsB = qListToCheckB.length;
  const totalRequiredQuestions = (activeAllowSetA ? totalQuestionsA : 0) + (activeAllowSetB ? totalQuestionsB : 0);
  const totalCompletedQuestions = (activeAllowSetA ? checkedCountA : 0) + (activeAllowSetB ? checkedCountB : 0);

  const isSetAFullyChecked = !activeAllowSetA || (totalQuestionsA > 0 && checkedCountA >= totalQuestionsA);
  const isSetBFullyChecked = !activeAllowSetB || (totalQuestionsB > 0 && checkedCountB >= totalQuestionsB);
  const allQuestionsChecked = isSetAFullyChecked && isSetBFullyChecked && totalRequiredQuestions > 0;

  const isChecklistCompleteA = !activeAllowSetA || SCRUTINY_CHECKLIST_ITEMS.every((item) => {
    const resp = checklistResponsesA[`item_${item.id}`] || checklistResponsesA[item.id];
    return resp && (resp.status === "Yes" || resp.status === "No");
  });
  const isChecklistCompleteB = !activeAllowSetB || SCRUTINY_CHECKLIST_ITEMS.every((item) => {
    const resp = checklistResponsesB[`item_${item.id}`] || checklistResponsesB[item.id];
    return resp && (resp.status === "Yes" || resp.status === "No");
  });
  const isChecklistComplete = isChecklistCompleteA && isChecklistCompleteB;
  const isChecklistVerified = isChecklistComplete && Boolean(agreedDeclaration);

  const isSignatureUploaded = Boolean(memberSignature && String(memberSignature).trim().length > 0);

  const canSubmit = allQuestionsChecked && isChecklistVerified && isSignatureUploaded;

  const checklistPendingNotice = (() => {
    if (activeAllowSetA && activeAllowSetB) {
      if (!isChecklistCompleteA && !isChecklistCompleteB) return "Complete 11-point checklist for Set A & Set B";
      if (!isChecklistCompleteA) return "Complete 11-point checklist for Set A";
      if (!isChecklistCompleteB) return "Complete 11-point checklist for Set B";
      if (!agreedDeclaration) return "Accept declaration";
      return null;
    }
    if (!isChecklistComplete) return `Complete 11-point checklist for Set ${activeAllowSetB && !activeAllowSetA ? "B" : "A"}`;
    if (!agreedDeclaration) return "Accept declaration";
    return null;
  })();

  const pendingSummary = [
    !allQuestionsChecked ? `Check all questions (${totalCompletedQuestions}/${totalRequiredQuestions} completed)` : null,
    checklistPendingNotice,
    !isSignatureUploaded ? "Upload official signature" : null
  ].filter(Boolean).join(" • ");

  // 5. Save Draft or Final Submit Scrutiny
  const handleSaveScrutiny = async (isFinalSubmit = false) => {
    if (!activeInspectionAssignment || !authenticatedMember) return;

    if (isFinalSubmit) {
      if (!allQuestionsChecked) {
        alert(`Please inspect and check all questions before submitting to COE. (${totalCompletedQuestions}/${totalRequiredQuestions} questions checked)`);
        return;
      }
      if (!isChecklistCompleteA) {
        alert("Please complete all 11 points in the verification checklist for Set A before final submission.");
        return;
      }
      if (!isChecklistCompleteB) {
        alert("Please complete all 11 points in the verification checklist for Set B before final submission.");
        return;
      }
      if (!agreedDeclaration) {
        alert("Please accept the Confidentiality Declaration before final submission.");
        return;
      }
      if (!isSignatureUploaded) {
        alert("Please upload your official signature before final submission.");
        return;
      }

      const confirmed = window.confirm(
        "Are you sure you want to finalize and submit this Question Paper Scrutiny Report to the Office of the Controller of Examinations?\n\nOnce submitted, the report will be immediately reviewed by the Examination Board."
      );
      if (!confirmed) return;
      setIsSubmitting(true);
    } else {
      setIsSaving(true);
    }

    try {
      const ass = activeInspectionAssignment;
      const reportId = `${ass.id}_${authenticatedMember.id}`;

      // Upload drawn canvas signature to Firebase Storage if still raw data URL
      let finalSignatureUrl = memberSignature;
      if (finalSignatureUrl && finalSignatureUrl.startsWith("data:")) {
        try {
          const sanitizedMemberId = String(authenticatedMember?.id || "member").replace(/[^a-zA-Z0-9_]/g, "_");
          const sanitizedAssId = String(ass.id || "scrutiny").replace(/[^a-zA-Z0-9_]/g, "_");
          const storagePath = `scrutiny_signatures/${sanitizedMemberId}_${sanitizedAssId}_${Date.now()}.png`;
          finalSignatureUrl = await uploadBase64(storagePath, finalSignatureUrl);
          setMemberSignature(finalSignatureUrl);
        } catch (e) {
          console.warn("Could not upload drawn signature to storage:", e);
        }
      }

      // Convert observation maps to ordered arrays matching paper structure, capturing any live un-blurred CKEditor text
      const paperA = ass.submittedPaperA || ass.submittedPaper || ass.draftPaperA || ass.draftPaper;
      const paperB = ass.submittedPaperB || ass.draftPaperB;

      const qListA = extractQuestionsForScrutiny(paperA);
      const qListB = extractQuestionsForScrutiny(paperB);

      const arrayA = qListA.map((q) => {
        let obs = setAObservations[q.qNo] || {};
        const instId = `scrutiny_edit_setA_${String(q.qNo).replace(/[^a-zA-Z0-9_]/g, "_")}`;
        if (window.CKEDITOR?.instances?.[instId]) {
          try {
            const liveData = window.CKEDITOR.instances[instId].getData();
            if (liveData !== undefined && liveData !== null && liveData !== "") {
              obs = { ...obs, suggestedCorrection: liveData };
            }
          } catch (e) { }
        }
        const rawSuggestedK = obs.suggestedKLevel || "";
        const cleanSugK = rawSuggestedK ? formatBloomDisplay(rawSuggestedK, q.qNo) : "";
        const cleanSetterK = formatBloomDisplay(q.bloom, q.qNo);
        const isKChanged = Boolean(cleanSugK && cleanSugK !== cleanSetterK);

        return {
          qNo: q.qNo,
          part: q.part,
          questionText: sanitizeTextForReport(q.text),
          marks: q.marks || "",
          co: formatCoDisplay(q.co, q.qNo),
          setterBloom: cleanSetterK,
          bloom: isKChanged ? cleanSugK : cleanSetterK,
          suggestedKLevel: isKChanged ? cleanSugK : "",
          status: obs.status || null,
          observation: obs.observation || "",
          suggestedCorrection: sanitizeTextForReport(obs.suggestedCorrection || ""),
          actionTaken: obs.actionTaken || ""
        };
      });

      const arrayB = qListB.map((q) => {
        let obs = setBObservations[q.qNo] || {};
        const instId = `scrutiny_edit_setB_${String(q.qNo).replace(/[^a-zA-Z0-9_]/g, "_")}`;
        if (window.CKEDITOR?.instances?.[instId]) {
          try {
            const liveData = window.CKEDITOR.instances[instId].getData();
            if (liveData !== undefined && liveData !== null && liveData !== "") {
              obs = { ...obs, suggestedCorrection: liveData };
            }
          } catch (e) { }
        }
        const rawSuggestedK = obs.suggestedKLevel || "";
        const cleanSugK = rawSuggestedK ? formatBloomDisplay(rawSuggestedK, q.qNo) : "";
        const cleanSetterK = formatBloomDisplay(q.bloom, q.qNo);
        const isKChanged = Boolean(cleanSugK && cleanSugK !== cleanSetterK);

        return {
          qNo: q.qNo,
          part: q.part,
          questionText: sanitizeTextForReport(q.text),
          marks: q.marks || "",
          co: formatCoDisplay(q.co, q.qNo),
          setterBloom: cleanSetterK,
          bloom: isKChanged ? cleanSugK : cleanSetterK,
          suggestedKLevel: isKChanged ? cleanSugK : "",
          status: obs.status || null,
          observation: obs.observation || "",
          suggestedCorrection: sanitizeTextForReport(obs.suggestedCorrection || ""),
          actionTaken: obs.actionTaken || ""
        };
      });

      const hasTwoSets = Boolean(paperB || Number(ass.numSets) === 2);
      const rawScope = authenticatedMember?.allocatedQpSets?.[ass.id] || ass.allocatedSets || ass.scrutinyAllocations?.[authenticatedMember?.id]?.allocatedSets || "setA";
      const allocatedScope = !hasTwoSets ? "setA" : rawScope;

      const reportPayload = {
        id: reportId,
        assignmentId: ass.id,
        memberId: authenticatedMember.id,
        memberName: authenticatedMember.name || "Scrutiny Member",
        memberEmail: authenticatedMember.email || "",
        memberAffiliation: authenticatedMember.affiliation || authenticatedMember.department || "Scrutiny Committee",
        allocatedSets: allocatedScope,
        subjectCode: ass.subjectCode || "",
        subjectTitle: ass.subjectTitle || "",
        department: ass.department || "",
        degree: ass.degree || "",
        examSession: ass.examSession || "Nov./Dec. 2026",
        dateOfVerification: new Date().toLocaleDateString("en-IN"),
        status: isFinalSubmit ? "submitted" : "draft",
        setA: arrayA,
        setB: arrayB,
        permittedMaterials: permittedMaterials,
        checklistA: checklistResponsesA,
        checklistB: checklistResponsesB,
        checklist: activeAllocScope === "setB" ? checklistResponsesB : checklistResponsesA,
        remarks: remarks || "The question paper satisfies all autonomous examination standards.",
        memberSignature: finalSignatureUrl || memberSignature || "",
        submittedAt: isFinalSubmit ? new Date().toISOString() : null,
        updatedAt: new Date().toISOString()
      };

      await setDoc(doc(db, "coe_scrutiny_reports", reportId), cleanFirestorePayload(reportPayload), { merge: true });

      // Persist digital signature to member profile if drawn or updated so it's auto-reused
      if (finalSignatureUrl && authenticatedMember?.id && (!authenticatedMember.signatureUrl || authenticatedMember.signatureUrl !== finalSignatureUrl)) {
        try {
          await updateDoc(doc(db, "coe_scrutiny_members", authenticatedMember.id), {
            signatureUrl: finalSignatureUrl,
            updatedAt: serverTimestamp()
          });
          setAuthenticatedMember((prev) => {
            const updated = { ...prev, signatureUrl: finalSignatureUrl };
            try { localStorage.setItem(SCRUTINY_AUTH_STORAGE_KEY, JSON.stringify(updated)); } catch (_) { }
            return updated;
          });
        } catch (e) {
          console.warn("Could not sync final signature to member profile:", e);
        }
      }

      // Apply scrutiny K-levels and corrected text directly to question paper sections
      const applyScrutinyToPaper = (paper, obsMap) => {
        if (!paper || !Array.isArray(paper.sections)) return paper;
        const newSecs = paper.sections.map(sec => {
          const newQuestions = (sec.questions || []).map(q => {
            const isEitherOr = q.optionB !== undefined;
            const updated = { ...q };

            const obsA = obsMap[`Q.${isEitherOr ? `${q.qNo}(a)` : q.qNo}`] || obsMap[q.qNo];
            if (obsA) {
              if (obsA.suggestedKLevel) {
                updated.blooms = obsA.suggestedKLevel;
                updated.kLevel = obsA.suggestedKLevel;
              }
              if (obsA.suggestedCorrection && obsA.suggestedCorrection.trim()) {
                updated.text = obsA.suggestedCorrection;
                updated.question = obsA.suggestedCorrection;
                updated.questionText = obsA.suggestedCorrection;
              }
            }

            if (q.isSplit && Array.isArray(q.subParts)) {
              updated.subParts = q.subParts.map((sp, sIdx) => {
                const subLabel = sp.label || `(${String.fromCharCode(105 + sIdx)})`;
                const spObs = obsMap[`Q.${isEitherOr ? `${q.qNo}(a)` : q.qNo} ${subLabel}`];
                if (spObs) {
                  return {
                    ...sp,
                    bloom: spObs.suggestedKLevel || sp.bloom || sp.blooms,
                    blooms: spObs.suggestedKLevel || sp.blooms || sp.bloom,
                    text: spObs.suggestedCorrection && spObs.suggestedCorrection.trim() ? spObs.suggestedCorrection : sp.text
                  };
                }
                return sp;
              });
            }

            if (isEitherOr) {
              const obsB = obsMap[`Q.${q.qNo}(b)`];
              if (obsB) {
                if (obsB.suggestedKLevel) {
                  updated.optionBBlooms = obsB.suggestedKLevel;
                  updated.bloomOptionB = obsB.suggestedKLevel;
                }
                if (obsB.suggestedCorrection && obsB.suggestedCorrection.trim()) {
                  updated.optionB = obsB.suggestedCorrection;
                }
              }

              if (q.isSplitOptionB && Array.isArray(q.subPartsOptionB)) {
                updated.subPartsOptionB = q.subPartsOptionB.map((sp, sIdx) => {
                  const subLabel = sp.label || `(${String.fromCharCode(105 + sIdx)})`;
                  const spObs = obsMap[`Q.${q.qNo}(b) ${subLabel}`];
                  if (spObs) {
                    return {
                      ...sp,
                      bloom: spObs.suggestedKLevel || sp.bloom || sp.blooms,
                      blooms: spObs.suggestedKLevel || sp.blooms || sp.bloom,
                      text: spObs.suggestedCorrection && spObs.suggestedCorrection.trim() ? spObs.suggestedCorrection : sp.text
                    };
                  }
                  return sp;
                });
              }
            }

            return updated;
          });
          return { ...sec, questions: newQuestions };
        });
        return { ...paper, sections: newSecs };
      };

      const updatedSubmittedA = applyScrutinyToPaper(paperA, setAObservations);
      const updatedSubmittedB = paperB ? applyScrutinyToPaper(paperB, setBObservations) : null;

      const assUpdatePayload = {
        permittedMaterials: permittedMaterials,
        scrutinyStatus: isFinalSubmit ? "submitted" : "in_progress",
        scrutinizedAt: new Date().toISOString(),
        scrutinizedBy: authenticatedMember.name || "Scrutiny Committee Member",
        scrutinyMemberId: authenticatedMember.id
      };
      if (ass.submittedPaperA) assUpdatePayload.submittedPaperA = updatedSubmittedA;
      if (ass.submittedPaper) assUpdatePayload.submittedPaper = updatedSubmittedA;
      if (ass.submittedPaperB && updatedSubmittedB) assUpdatePayload.submittedPaperB = updatedSubmittedB;

      await setDoc(doc(db, "coe_setter_assignments", ass.id), cleanFirestorePayload(assUpdatePayload), { merge: true });

      setScrutinyReportsMap((prev) => ({
        ...prev,
        [ass.id]: reportPayload
      }));

      if (isFinalSubmit) {
        alert("Success! Question Paper Scrutiny Report successfully submitted to the Office of the Controller of Examinations.");
        setActiveInspectionAssignment(null);
      } else {
        alert("Progress saved as Draft successfully!");
      }
    } catch (err) {
      console.error("Save scrutiny error:", err);
      alert("Failed to save scrutiny: " + err.message);
    } finally {
      setIsSaving(false);
      setIsSubmitting(false);
    }
  };

  // ==========================================
  // RENDER SCREEN 1: LOGIN
  // ==========================================
  if (!authenticatedMember) {
    return (
      <div className="min-h-screen relative font-sans text-slate-800 flex flex-col justify-between overflow-x-hidden bg-slate-900">
        {/* Full-width Actual Campus Photo Background with subtle 15-25% translucent overlay */}
        <div
          className="absolute inset-0 bg-cover bg-center bg-no-repeat pointer-events-none"
          style={{ backgroundImage: `url('/ckcet_campus.png')` }}
        >
          {/* Subtle translucent overlay (15–25%) ensuring campus buildings, sky, and greenery remain clearly visible */}
          <div className="absolute inset-0 bg-white/20" />
          <div className="absolute inset-0 bg-gradient-to-r from-blue-900/15 via-transparent to-slate-900/20" />
        </div>

        {/* TOP INSTITUTIONAL BRANDING HEADER */}
        <header className="relative z-20 shrink-0 border-b border-slate-200/90 bg-white/95 backdrop-blur-md px-4 sm:px-8 lg:px-12 py-2.5 sm:py-3 shadow-xs w-full">
          <div className="w-full max-w-7xl mx-auto flex items-center justify-between gap-4">

            {/* Left: Clean CKCET Banner Logo and College Details */}
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div className="h-10 sm:h-12 lg:h-14 shrink-0 flex items-center">
                <img
                  src="/logo.png"
                  alt="CKCET Logo"
                  className="h-full w-auto max-w-[260px] sm:max-w-[440px] lg:max-w-[620px] object-contain"
                />
              </div>
            </div>

            {/* Right: Office of Controller of Examinations + Portal Badge */}
            <div className="flex items-center gap-3 sm:gap-4 shrink-0">
              <div className="hidden lg:flex flex-col items-end text-right">
                <span className="text-xs sm:text-sm font-black text-[#120c7a] uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap">
                  <ShieldCheck className="h-4 w-4 text-blue-700" />
                  OFFICE OF THE CONTROLLER OF EXAMINATIONS
                </span>
                <span className="text-[11px] sm:text-xs text-slate-500 font-semibold mt-0.5 whitespace-nowrap">
                  End Semester Examinations {activeExamSessionName || "Nov. / Dec. 2026"}
                </span>
              </div>
              <div className="h-8 sm:h-10 w-px bg-slate-200/80 hidden lg:block" />
              <div className="px-3.5 sm:px-4 py-2 rounded-xl bg-blue-50/90 border border-blue-200/90 text-[#120c7a] text-xs sm:text-sm font-black flex items-center gap-2 shadow-2xs whitespace-nowrap">
                <Landmark className="h-4 w-4 text-[#120c7a] shrink-0" />
                <span className="hidden sm:inline">ESE - QP Scrutiny Portal</span>
                <span className="sm:hidden text-[11px]">Scrutiny Portal</span>
              </div>
            </div>

          </div>
        </header>

        {/* HERO + LOGIN CONTAINER */}
        <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-8 sm:px-6 md:px-8 lg:px-12 w-full my-auto">
          <div className="w-full max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">

            {/* LEFT COLUMN: HERO CONTENT (UPPER-MIDDLE AREA, HORIZONTALLY CENTERED) */}
            <div className="lg:col-span-7 flex flex-col items-center justify-center text-center">
              <div
                className="w-full max-w-[760px] rounded-[20px] px-6 py-7 sm:px-8 sm:py-8 shadow-xs flex flex-col items-center text-center space-y-5"
                style={{
                  backgroundColor: "rgba(255, 255, 255, 0.35)",
                  backdropFilter: "blur(6px)",
                  WebkitBackdropFilter: "blur(6px)",
                  border: "1px solid rgba(255, 255, 255, 0.55)"
                }}
              >
                {/* Small, Elegant Pill */}
                <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/95 border border-blue-200/90 shadow-2xs">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#101943]" />
                  <span className="text-[11px] sm:text-xs font-black tracking-widest text-[#101943] uppercase">
                    CONFIDENTIAL SCRUTINY COMMITTEE WORKBENCH
                  </span>
                </div>

                {/* Main Heading: "Autonomous Question Paper Scrutiny & Quality Certification Portal" */}
                <h1
                  className="text-3xl sm:text-4xl lg:text-[44px] font-extrabold leading-[1.18] tracking-tight text-center"
                  style={{
                    textShadow: "0 1px 2px rgba(255, 255, 255, 0.95)"
                  }}
                >
                  <span className="text-[#101943] block">Autonomous ESE Question Paper</span>
                  <span className="text-[#234FE8] block mt-1.5 font-extrabold">
                    Scrutiny Portal
                  </span>
                </h1>

                {/* Description directly below heading */}
                <p
                  className="text-base sm:text-lg lg:text-[19px] font-semibold leading-[1.5] text-[#172554] text-center max-w-[720px] mx-auto"
                  style={{
                    textShadow: "0 1px 2px rgba(255, 255, 255, 0.95)"
                  }}
                >
                  A premier autonomous examination initiative of <strong className="font-extrabold text-[#101943]">CKCET</strong>, empowering appointed <strong className="font-extrabold text-[#101943]">Expert Member - Scrutiny</strong> to thoroughly evaluate question papers, verify syllabus alignment, validate Bloom's levels, and ensure institutional quality standards.
                </p>
              </div>
            </div>

            {/* RIGHT COLUMN: REFINED LOGIN CARD (360-400px width on desktop) */}
            <div className="lg:col-span-5 flex justify-center lg:justify-end w-full">
              <div className="w-full max-w-[390px] bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-[22px] p-6 sm:p-8 shadow-xl shadow-slate-950/10 space-y-5">

                {/* Card Header */}
                <div className="text-center space-y-2">
                  <div className="inline-flex items-center justify-center h-12 w-12 bg-[#120c7a] rounded-xl text-white shadow-md mx-auto mb-1">
                    <Lock className="h-6 w-6 text-amber-400" />
                  </div>
                  <h2 className="text-2xl font-black text-slate-900 tracking-tight font-serif">
                    Scrutiny - Expert Member Sign In
                  </h2>
                  <p className="text-slate-500 text-xs font-semibold max-w-xs mx-auto">
                    Sign in using the official credentials provided in your COE scrutiny appointment.
                  </p>
                </div>

                {/* Error Banner */}
                {loginError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2.5 shadow-2xs">
                    <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{loginError}</span>
                  </div>
                )}

                {/* Form */}
                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  <div>
                    <label className="text-xs font-extrabold text-slate-700 tracking-wider flex items-center gap-1.5 mb-1.5 uppercase">
                      <Mail className="h-3.5 w-3.5 text-[#120c7a]" />
                      REGISTERED EMAIL ADDRESS
                    </label>
                    <input
                      type="email"
                      autoComplete="username email"
                      placeholder="member@institution.edu.in"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      className="w-full bg-slate-50/80 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 font-semibold placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/15 transition-all shadow-inner"
                      required
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-extrabold text-slate-700 tracking-wider flex items-center gap-1.5 uppercase">
                        <Lock className="h-3.5 w-3.5 text-[#120c7a]" />
                        SECURE ACCESS PASSWORD
                      </label>
                      <span className="text-[10px] font-black text-[#120c7a] bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200/80 uppercase">
                        COE ISSUED
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder="Enter confidential scrutiny password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        className="w-full bg-slate-50/80 border border-slate-200 rounded-xl px-3.5 py-2.5 pr-10 text-sm text-slate-900 font-semibold placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/15 transition-all shadow-inner"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors p-0.5 cursor-pointer"
                        tabIndex={-1}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={authenticating}
                    className="w-full bg-[#120c7a] hover:bg-[#0d0961] text-white font-black py-3 px-5 rounded-xl shadow-md hover:shadow-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm cursor-pointer disabled:opacity-50 mt-2"
                  >
                    {authenticating ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin text-amber-300" />
                        <span>Verifying COE Credentials...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4 text-amber-400" />
                        <span>Log In to Scrutiny Workbench</span>
                        <ChevronRight className="h-4 w-4 text-amber-400" />
                      </>
                    )}
                  </button>
                </form>

                {/* Card Security Footer */}
                <div className="pt-3.5 border-t border-slate-100 text-center space-y-1">
                  <p className="text-[11px] text-slate-500 font-semibold flex items-center justify-center gap-1.5">
                    <Lock className="h-3 w-3 text-[#120c7a]" />
                    Strictly Confidential · Authorized Personnel Only
                  </p>
                  <p className="text-[10px] text-slate-400 font-semibold">
                    C.K. College of Engineering & Technology · COE Division
                  </p>
                </div>

              </div>
            </div>

          </div>
        </main>

        {/* SLIM INSTITUTIONAL FOOTER */}
        <footer className="relative z-20 shrink-0 border-t border-slate-200/80 bg-white/90 backdrop-blur-md px-6 py-2.5 sm:py-3 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-600 font-semibold gap-2">
          <span>© 2026 C.K. College of Engineering & Technology. All rights reserved.</span>
          <span>Designed for End Semester Examinations ({activeExamSessionName || "Nov. / Dec. 2026"}) Autonomous Scrutiny & Quality Certification</span>
        </footer>
      </div>
    );
  }

  // =========================================================================
  // RENDER SCREEN 1.5: 1ST-TIME APPOINTMENT ORDER & FORM OF ACCEPTANCE
  // Displays on initial login until the expert signs and accepts the appointment
  // =========================================================================
  if (!authenticatedMember.accepted) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col font-sans select-text">
        {/* Scoped Print Isolation: When clicking "Print Order", ONLY the Appointment Order document prints on a single page */}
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
            #printable-appointment-order,
            #printable-appointment-order * {
              visibility: visible !important;
            }
            #printable-appointment-order {
              position: absolute !important;
              left: 0 !important;
              top: 0 !important;
              width: 100% !important;
              max-width: 100% !important;
              margin: 0 !important;
              padding: 0 !important;
              border: none !important;
              box-shadow: none !important;
              border-radius: 0 !important;
              background: transparent !important;
              display: block !important;
              page-break-inside: avoid !important;
              break-inside: avoid !important;
              page-break-before: avoid !important;
              break-before: avoid !important;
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

        {/* Top Header with Centered Autonomous Scrutiny Board */}
        <header className="border-b border-slate-200 bg-white sticky top-0 z-30 shadow-xs px-4 sm:px-8 py-3 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 shrink-0">
            <img src="/logo.png" alt="CKCET Logo" className="h-10 sm:h-12 w-auto object-contain" />
          </div>

          {/* Centered Autonomous Scrutiny Board Title matching User Request */}
          <div className="flex-1 text-center px-2">
            <h3 className="font-serif font-black text-sm sm:text-base md:text-lg text-[#120c7a] uppercase tracking-wider">
              AUTONOMOUS SCRUTINY BOARD
            </h3>
            <p className="text-[11px] sm:text-xs font-semibold text-slate-500 mt-0.5">
              Official Appointment &amp; Expert Acceptance
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right hidden sm:block">
              <div className="text-xs font-black text-slate-900">{authenticatedMember.name}</div>
              <div className="text-[10px] font-semibold text-slate-500">{authenticatedMember.department} • {authenticatedMember.designation || "External Expert"}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Log Out</span>
            </button>
          </div>
        </header>

        {/* Ribbon Banner */}
        <div className="bg-gradient-to-r from-[#120c7a] via-[#1a1490] to-indigo-900 text-white px-4 sm:px-8 py-4 shadow-md no-print">
          <div className="max-w-5xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400 text-[#120c7a] text-[10px] font-black uppercase tracking-wider">
                Action Required • 1st Time Login
              </div>
              <h2 className="text-lg sm:text-xl font-serif font-black">
                Review Appointment Order &amp; Sign Acceptance
              </h2>
              <p className="text-xs text-indigo-100 max-w-2xl">
                Please review your official appointment order below. To accept this appointment and access your assigned question papers, confirm the declaration and provide your signature.
              </p>
            </div>

            <button
              type="button"
              onClick={handleDownloadOrderPdf}
              disabled={isDownloadingOrderPdf}
              className="self-start sm:self-center px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-black flex items-center gap-2 transition-all cursor-pointer shadow-md disabled:opacity-50 shrink-0"
              title="Preview & Download Appointment Order PDF"
            >
              <Download className="h-4 w-4" />
              <span>{isDownloadingOrderPdf ? "Opening Preview..." : "Download PDF"}</span>
            </button>
          </div>
        </div>

        {/* Main Body */}
        <main className="flex-1 p-4 sm:p-8 max-w-5xl mx-auto w-full space-y-8">
          {/* STEP 1: APPOINTMENT ORDER OF EXTERNAL EXPERT (Matching Image 1) */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-600 no-print">
              <span className="w-6 h-6 rounded-full bg-[#120c7a] text-white flex items-center justify-center text-xs font-black">1</span>
              <span>Official Appointment Order</span>
            </div>
            <ScrutinyAppointmentOrderDoc
              member={authenticatedMember}
              examSession={activeExamSessionName}
              coeSignatureUrl={authenticatedMember.coeSignatureUrl || coeOfficialSignature}
              allocatedAssignments={allocatedAssignments}
            />
          </div>

          {/* STEP 2: ACCEPT APPOINTMENT & UPLOAD SIGNATURE */}
          <div className="space-y-4 pt-2 no-print">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-600">
              <span className="w-6 h-6 rounded-full bg-emerald-700 text-white flex items-center justify-center text-xs font-black">2</span>
              <span>Accept Appointment &amp; Upload Digital Signature</span>
            </div>

            {/* Signature & Confirmation Interactive Card */}
            <div className="bg-white rounded-2xl border-2 border-indigo-200 p-6 sm:p-8 shadow-lg space-y-6 max-w-[850px] mx-auto">
              <div className="border-b border-slate-200 pb-3 flex items-center gap-2.5">
                <FileCheck2 className="h-6 w-6 text-[#120c7a]" />
                <div>
                  <h3 className="font-black text-base text-slate-900 font-serif">
                    Sign &amp; Accept Appointment
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Please confirm the non-appearance declaration and upload or draw your official digital signature below to accept the appointment.
                  </p>
                </div>
              </div>

              {/* Relative Declaration Checkbox */}
              <label className="flex items-start gap-3 p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 cursor-pointer hover:bg-indigo-50 transition-colors">
                <input
                  type="checkbox"
                  checked={acceptanceAgreed}
                  onChange={(e) => setAcceptanceAgreed(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded text-[#120c7a] focus:ring-[#120c7a] border-slate-300"
                />
                <div className="text-xs text-slate-800 leading-relaxed font-semibold">
                  I accept the offered appointment as External Expert member in Question Paper Scrutiny Board for the Department of <strong className="font-black text-[#120c7a]">{authenticatedMember.department || "MECH"}</strong>. I solemnly declare that none of my close relatives are appearing for the Autonomous End Semester Examinations conducted by C.K. College of Engineering &amp; Technology.
                </div>
              </label>

              {/* Signature Mode Selector */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <span>Expert Signature</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setAcceptanceSigMode("upload")}
                      className={`px-3 py-1 rounded-md transition-all cursor-pointer ${acceptanceSigMode === "upload" ? "bg-white text-[#120c7a] shadow-xs" : "text-slate-600"
                        }`}
                    >
                      Upload Image (PNG/JPG)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAcceptanceSigMode("draw")}
                      className={`px-3 py-1 rounded-md transition-all cursor-pointer ${acceptanceSigMode === "draw" ? "bg-white text-[#120c7a] shadow-xs" : "text-slate-600"
                        }`}
                    >
                      Draw Signature
                    </button>
                  </div>
                </div>

                {acceptanceSigMode === "upload" ? (
                  <div className="space-y-2">
                    <label className="border-2 border-dashed border-indigo-300 hover:border-indigo-500 rounded-xl p-6 flex flex-col items-center justify-center text-center cursor-pointer bg-slate-50/60 hover:bg-indigo-50/30 transition-all">
                      <Upload className="h-8 w-8 text-indigo-600 mb-2" />
                      <span className="text-xs font-bold text-slate-800">
                        {uploadingAcceptanceSig ? "Processing signature..." : "Click to browse or drop signature image"}
                      </span>
                      <span className="text-[11px] text-slate-500 mt-1">PNG, JPG, or JPEG format</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/jpg,image/webp"
                        onChange={handleAcceptanceSigUpload}
                        disabled={uploadingAcceptanceSig}
                        className="hidden"
                      />
                    </label>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="border border-slate-300 rounded-xl overflow-hidden bg-white shadow-inner flex flex-col items-center">
                      <canvas
                        ref={acceptanceCanvasRef}
                        width={460}
                        height={120}
                        onMouseDown={startDrawingAcceptance}
                        onMouseMove={drawAcceptance}
                        onMouseUp={endDrawingAcceptance}
                        onMouseLeave={endDrawingAcceptance}
                        onTouchStart={startDrawingAcceptance}
                        onTouchMove={drawAcceptance}
                        onTouchEnd={endDrawingAcceptance}
                        className="cursor-crosshair w-full max-w-[460px] h-[120px] touch-none"
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 italic">Sign within the box above using mouse or touch</span>
                      <button
                        type="button"
                        onClick={clearAcceptanceSignature}
                        className="text-rose-600 hover:underline font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Clear</span>
                      </button>
                    </div>
                  </div>
                )}

                {acceptanceSignature && (
                  <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                    <div className="flex items-center gap-3">
                      <div className="bg-white p-2 rounded-lg border border-slate-300 shadow-inner flex items-center justify-center">
                        <img
                          src={acceptanceSignature}
                          alt="Captured Signature Preview"
                          className="h-12 w-auto max-w-[200px] object-contain"
                        />
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                          <span>Signature captured successfully!</span>
                        </div>
                        <p className="text-[11px] text-emerald-700 font-medium">
                          Signed by {authenticatedMember.name} • Ready for official acceptance submission.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAcceptanceSignature("")}
                      className="text-xs font-bold text-rose-600 hover:text-rose-800 hover:underline cursor-pointer self-end sm:self-center"
                    >
                      Change Signature
                    </button>
                  </div>
                )}
              </div>

              {/* Submit Button */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="text-xs text-slate-500 font-medium">
                  Once submitted, your acceptance is officially filed with COE and question papers will be unlocked.
                </div>
                <button
                  type="button"
                  onClick={handleSubmitAcceptance}
                  disabled={submittingAcceptance || !acceptanceSignature || !acceptanceAgreed}
                  className="w-full sm:w-auto px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submittingAcceptance ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>Filing Official Acceptance...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Submit Acceptance &amp; Enter Workbench →</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </main>

        {/* PDF Preview Modal: Inspect high-res vector PDF before downloading */}
        {showOrderPdfPreview && orderPdfPreviewData && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200 no-print">
            <div className="relative w-full max-w-5xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[95vh]">
              {/* Modal Header */}
              <div className="bg-gradient-to-r from-[#120c7a] via-[#1a1490] to-indigo-900 px-6 py-4 text-white flex items-center justify-between gap-4 shrink-0 shadow-md">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
                    <FileText className="h-5 w-5 text-amber-300" />
                  </div>
                  <div>
                    <h3 className="font-serif font-black text-base sm:text-lg text-white">
                      Appointment Order — PDF Preview
                    </h3>
                    <p className="text-xs text-indigo-200">
                      Review your official appointment order before downloading
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => orderPdfPreviewData.download()}
                    className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-black flex items-center gap-2 transition-all cursor-pointer shadow-md"
                    title="Download Appointment Order PDF"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleClosePdfPreview}
                    className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 hover:text-white transition-all cursor-pointer"
                    title="Close Preview"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Modal Body: Embedded High-Resolution PDF Iframe */}
              <div className="flex-1 p-2 sm:p-4 bg-slate-200/80 overflow-hidden flex flex-col">
                <iframe
                  src={orderPdfPreviewData.blobUrl}
                  className="w-full flex-1 min-h-[65vh] sm:min-h-[75vh] rounded-2xl border border-slate-300 shadow-md bg-white"
                  title="Appointment Order PDF Preview"
                />
              </div>

              {/* Modal Footer */}
              <div className="px-6 py-3 bg-white border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 font-semibold shrink-0">
                <span className="font-mono text-slate-500 truncate max-w-xs sm:max-w-md">
                  {orderPdfPreviewData.filename}
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleClosePdfPreview}
                    className="px-4 py-1.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold transition-all cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => orderPdfPreviewData.download()}
                    className="px-4 py-1.5 rounded-xl bg-[#120c7a] hover:bg-indigo-900 text-white font-bold flex items-center gap-2 transition-all cursor-pointer shadow-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download PDF</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==========================================
  // RENDER SCREEN 2: ALLOCATED QUESTION PAPERS DASHBOARD
  // ==========================================
  if (!activeInspectionAssignment) {
    const totalAllocated = allocatedAssignments.length;
    const completedCount = allocatedAssignments.filter(
      (a) => scrutinyReportsMap[a.id]?.status === "submitted"
    ).length;
    const pendingCount = totalAllocated - completedCount;
    const isAllCompleted = totalAllocated > 0 && completedCount === totalAllocated;
    const isClaimSubmitted = Boolean(
      authenticatedMember?.claimSubmitted === true ||
      authenticatedMember?.claimStatus === "SUBMITTED" ||
      authenticatedMember?.claimSubmittedAt ||
      (authenticatedMember?.bankDetails?.accountNumber && authenticatedMember?.claimGeneratedAt)
    );

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col font-sans">

        {/* Elite Top Institutional Header */}
        <header className="border-b border-slate-200/90 bg-white/95 backdrop-blur-md sticky top-0 z-30 shadow-xs">
          <div className="w-full px-4 sm:px-8 lg:px-12 py-3 flex items-center justify-between gap-6">

            {/* Left: CKCET Logo & Institutional Identity */}
            <div className="flex items-center gap-4 min-w-0">
              <img src="/logo.png" alt="CKCET Logo" className="h-10 sm:h-12 w-auto object-contain shrink-0" />
              <div className="h-9 w-px bg-slate-200 hidden sm:block" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm sm:text-base font-black text-[#120c7a] uppercase tracking-wider whitespace-nowrap">
                    Office of the Controller of Examinations
                  </span>
                  <span className="inline-block text-[10px] font-black px-2.5 py-0.5 rounded-full bg-blue-100 text-[#120c7a] border border-blue-200 uppercase tracking-wider">
                    Autonomous
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-semibold mt-0.5">
                  Confidential Question Paper Scrutiny &amp; Quality Certification Committee
                </p>
              </div>
            </div>

            {/* Right: Member Info & Logout */}
            <div className="flex items-center gap-3.5 shrink-0">
              <div className="hidden md:flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200/90 text-left">
                <div className="h-8.5 w-8.5 rounded-lg bg-[#120c7a] text-white flex items-center justify-center font-black text-xs shrink-0 shadow-2xs">
                  <UserCheck className="h-4.5 w-4.5" />
                </div>
                <div className="text-left">
                  <div className="flex items-center gap-1.5">
                    <span className="block text-xs font-black text-slate-800 leading-tight">
                      {authenticatedMember.name}
                    </span>
                    {String(authenticatedMember.mode || "").toLowerCase() === "online" ? (
                      <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 border border-sky-300">
                        Online
                      </span>
                    ) : (
                      <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">
                        Physical
                      </span>
                    )}
                  </div>
                  <span className="block text-[10px] font-bold text-slate-500">
                    {authenticatedMember.affiliation || authenticatedMember.department}
                  </span>
                </div>
              </div>

              <div className="px-3.5 py-2 rounded-xl bg-purple-50 border border-purple-200 text-purple-900 text-xs font-black hidden sm:flex items-center gap-1.5 shadow-2xs">
                <Calendar className="h-3.5 w-3.5 text-purple-700" />
                <span>{activeExamSessionName || "Nov./Dec. 2026"}</span>
              </div>

              {/* View Signed Appointment Order & Form of Acceptance */}
              <button
                type="button"
                onClick={() => setShowAppointmentModal(true)}
                className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-[#120c7a] border border-indigo-200 text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                title="View Official Appointment Order & Signed Acceptance Form"
              >
                <FileCheck2 className="h-4 w-4 text-emerald-600" />
                <span className="hidden lg:inline">Appointment &amp; Acceptance</span>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              </button>

              {/* Remuneration & TA Claim Form (Available when all scrutiny work is complete) */}
              {isAllCompleted && (
                <button
                  type="button"
                  onClick={() => setShowClaimModal(true)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs ${
                    isClaimSubmitted
                      ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300"
                      : "bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300"
                  }`}
                  title={
                    isClaimSubmitted
                      ? "Remuneration Claim Form Submitted & Locked - Click to View / Print"
                      : "All Question Papers Scrutinised - File Remuneration Claim Form"
                  }
                >
                  <DollarSign className={`h-4 w-4 ${isClaimSubmitted ? "text-emerald-600" : "text-amber-600"}`} />
                  <span className="hidden sm:inline">Claim Form</span>
                  {isClaimSubmitted ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-amber-600" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={handleLogout}
                className="px-3.5 sm:px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-black border border-rose-200 flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                title="Sign Out from Scrutiny Session"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>

          </div>
        </header>

        {/* Dashboard Main View */}
        <main className="flex-1 w-full px-4 sm:px-8 lg:px-12 py-8 space-y-6">

          {/* Remuneration Claim Form Callout when all work is finished */}
          {isAllCompleted && (
            isClaimSubmitted ? (
              <div className="rounded-2xl p-5 bg-gradient-to-r from-emerald-500/15 via-teal-500/10 to-indigo-500/15 border-2 border-emerald-400 shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white flex items-center justify-center font-black shadow-md shrink-0">
                    <CheckCircle2 className="h-6 w-6 text-white" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm sm:text-base font-black text-slate-900">
                        Remuneration &amp; TA Claim Form Submitted!
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-black uppercase flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3 text-emerald-600" /> Claim Submitted &amp; Locked
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-medium mt-1">
                      Your official Remuneration &amp; Travelling Allowance (TA) claim has been submitted to the Examination Cell and locked. You can view or print your claim bill anytime.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowClaimModal(true)}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-extrabold text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer shrink-0"
                >
                  <DollarSign className="h-4 w-4" />
                  <span>View Submitted Claim</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-200" />
                </button>
              </div>
            ) : (
              <div className="rounded-2xl p-5 bg-gradient-to-r from-amber-500/15 via-emerald-500/10 to-indigo-500/15 border-2 border-amber-300 shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-600 text-white flex items-center justify-center font-black shadow-md shrink-0">
                    <DollarSign className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm sm:text-base font-black text-slate-900">
                        All Assigned Question Papers Completed!
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-black uppercase">
                        Scrutiny Certified 100%
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-medium mt-1">
                      You have scrutinized and submitted all {totalAllocated} assigned question papers. You can now generate and submit your official Remuneration &amp; Travelling Allowance (TA) Claim Form.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowClaimModal(true)}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-extrabold text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer shrink-0"
                >
                  <DollarSign className="h-4 w-4" />
                  <span>Open Claim Form</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )
          )}

          {/* Welcome & Member Banner */}
          <div className="rounded-2xl p-6 sm:p-8 bg-gradient-to-r from-[#120c7a] via-[#1b149c] to-[#0c0852] text-white shadow-md relative overflow-hidden flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="relative z-10 space-y-2 flex-1">
              <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/15 border border-white/20 text-[11px] font-black uppercase tracking-wider text-amber-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Authorized Scrutiny Committee Workbench</span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                Welcome, {authenticatedMember.name}
              </h2>
              <p className="text-xs sm:text-sm text-blue-100/90 font-medium leading-relaxed">
                You have been appointed by the Office of the Controller of Examinations to perform confidential quality scrutiny and syllabus alignment certification for autonomous end semester examination question papers.
              </p>
            </div>

            <div className="relative z-10 flex items-center gap-3 shrink-0">
              <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-xl p-3.5 text-center min-w-[120px]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200 block">Session</span>
                <span className="text-xs font-black text-white block mt-0.5">{activeExamSessionName || "Nov./Dec. 2026"}</span>
              </div>
              <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-xl p-3.5 text-center min-w-[120px]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200 block">Role</span>
                <span className="text-xs font-black text-amber-300 block mt-0.5">Scrutiny Member</span>
              </div>
            </div>
          </div>

          {/* Quick Metrics Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <div className="p-6 rounded-2xl bg-white border border-slate-200/90 shadow-xs hover:shadow-sm transition-all flex items-center justify-between">
              <div className="space-y-1">
                <p className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Allocated Question Papers</p>
                <h3 className="text-3xl font-black text-slate-900 tracking-tight">
                  {totalAllocated} <span className="text-sm text-slate-400 font-bold">/ Max 10</span>
                </h3>
                <p className="text-xs text-slate-400 font-medium">Confidential allocations by COE</p>
              </div>
              <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center shadow-2xs">
                <BookOpen className="h-7 w-7" />
              </div>
            </div>

            <div className="p-6 rounded-2xl bg-white border border-slate-200/90 shadow-xs hover:shadow-sm transition-all flex items-center justify-between">
              <div className="space-y-1">
                <p className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Scrutiny Certified &amp; Submitted</p>
                <h3 className="text-3xl font-black text-emerald-600 tracking-tight">{completedCount}</h3>
                <p className="text-xs text-emerald-600 font-semibold flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Digitally certified &amp; archived</span>
                </p>
              </div>
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shadow-2xs">
                <CheckCircle2 className="h-7 w-7" />
              </div>
            </div>

            <div className="p-6 rounded-2xl bg-white border border-slate-200/90 shadow-xs hover:shadow-sm transition-all flex items-center justify-between">
              <div className="space-y-1">
                <p className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Pending Inspection</p>
                <h3 className="text-3xl font-black text-amber-600 tracking-tight">{pendingCount}</h3>
                <p className="text-xs text-amber-600 font-semibold flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  <span>Action required by member</span>
                </p>
              </div>
              <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-100 text-amber-700 flex items-center justify-center shadow-2xs">
                <Clock className="h-7 w-7" />
              </div>
            </div>
          </div>

          {/* Protocol & Verification Instructions Banner */}
          <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-r from-blue-50/90 via-indigo-50/60 to-blue-50/90 border border-blue-200/80 text-xs text-blue-950 flex items-start gap-4 shadow-2xs">
            <div className="p-2.5 rounded-xl bg-[#120c7a] text-white shrink-0 mt-0.5 shadow-2xs">
              <ShieldCheck className="h-6 w-6 text-amber-300" />
            </div>
            <div className="space-y-1.5 flex-1">
              <span className="font-black uppercase tracking-wider text-xs text-[#120c7a] block">
                Autonomous Scrutiny Committee Protocol:
              </span>
              <p className="leading-relaxed text-slate-700 font-medium text-xs sm:text-sm">
                Please inspect each question paper thoroughly for syllabus alignment, clarity, Bloom's taxonomy mapping, formula accuracy, and diagram clarity. Mark any error identified with suggested corrections in the Q-Wise report, complete all 11 points in the verification checklist, and digitally sign your declaration.
              </p>
            </div>
          </div>

          {/* Allocated Papers Section */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                  <span>Allocated Question Papers for Inspection</span>
                  <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-indigo-100 text-[#120c7a] border border-indigo-200">
                    {totalAllocated} Available
                  </span>
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 font-medium mt-0.5">
                  Select a question paper below to inspect question statements, verify Bloom's levels, and submit the certification report.
                </p>
              </div>
            </div>

            {loadingDashboard ? (
              <div className="p-16 text-center bg-white rounded-2xl border border-slate-200 shadow-xs">
                <div className="h-9 w-9 rounded-full border-4 border-indigo-200 border-t-[#120c7a] animate-spin mx-auto mb-3" />
                <p className="text-xs text-slate-600 font-bold">Loading allocated question papers...</p>
              </div>
            ) : totalAllocated === 0 ? (
              <div className="p-16 text-center bg-white rounded-2xl border border-slate-200 space-y-3 shadow-xs">
                <BookOpen className="h-12 w-12 text-slate-300 mx-auto" />
                <h3 className="font-black text-base text-slate-800">No Question Papers Allocated Yet</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto font-medium">
                  The Office of the Controller of Examinations has not yet assigned any question papers to your scrutiny profile. Please contact the COE Office.
                </p>
              </div>
            ) : (
              <div className={`grid gap-6 ${allocatedAssignments.length === 1
                ? "grid-cols-1"
                : allocatedAssignments.length === 2
                  ? "grid-cols-1 lg:grid-cols-2"
                  : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3"
                }`}>
                {allocatedAssignments.map((ass) => {
                  const rep = scrutinyReportsMap[ass.id];
                  const isSubmitted = rep?.status === "submitted";
                  const isDraft = rep?.status === "draft";
                  const numSets = Number(ass.numSets) || 1;
                  const isCoeActionCompleted = Boolean(
                    rep?.testLocked ||
                    ass?.testLocked ||
                    rep?.actionTakenVisited ||
                    ass?.actionTakenVisited ||
                    rep?.coeReviewed ||
                    ass?.coeReviewed ||
                    rep?.finalized ||
                    ass?.finalized ||
                    (isSubmitted && rep?.setA?.length > 0 && rep.setA.every(item => item.actionTaken && item.actionTaken.trim().length > 0))
                  );

                  return (
                    <div
                      key={ass.id}
                      className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-7 shadow-xs hover:border-indigo-400 hover:shadow-md transition-all flex flex-col justify-between space-y-5"
                    >
                      <div className="space-y-4">
                        {/* Card Top Pill Strip */}
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <span className="font-mono text-sm font-black px-3.5 py-1 rounded-lg bg-indigo-50 text-[#120c7a] border border-indigo-200">
                            {ass.subjectCode || "COURSE"}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className={`text-[11px] font-black uppercase px-3 py-1 rounded-full border ${isSubmitted
                              ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                              : isDraft
                                ? "bg-blue-50 text-blue-800 border-blue-300"
                                : "bg-amber-50 text-amber-800 border-amber-300"
                              }`}>
                              {isSubmitted ? "Scrutiny Completed ✓" : isDraft ? "Draft in Progress" : "Pending Inspection"}
                            </span>
                          </div>
                        </div>

                        {/* Course Title & Department */}
                        <div>
                          <h3 className="font-black text-lg sm:text-xl text-slate-900 leading-snug">
                            {ass.subjectTitle || "Untitled Course"}
                          </h3>
                          <p className="text-xs sm:text-sm text-slate-500 font-bold mt-1">
                            {ass.department} • Regulation R-{ass.regulation || "2021"}
                          </p>
                        </div>

                        {/* Meta Grid Strip */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-slate-50/90 p-3.5 rounded-xl border border-slate-100">
                          <div>
                            <span className="text-slate-400 block font-bold text-[10px] uppercase">Exam Session</span>
                            <span className="font-extrabold text-slate-800 text-xs sm:text-sm">{ass.examSession || "Nov./Dec. 2026"}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block font-bold text-[10px] uppercase">Scope Allocated</span>
                            <span className="font-extrabold text-slate-800 text-xs sm:text-sm">
                              {ass.allocatedSets === "setB" ? (
                                <span className="text-amber-700 font-black">Set B Only</span>
                              ) : ass.allocatedSets === "both" && numSets === 2 ? (
                                <span className="text-purple-700 font-black">Both Sets (A &amp; B)</span>
                              ) : ass.allocatedSets === "setA" ? (
                                <span className="text-blue-700 font-black">Set A Only</span>
                              ) : (
                                <span className="text-blue-700 font-black">Single Set (Set A)</span>
                              )}
                            </span>
                          </div>
                          <div className="col-span-2 sm:col-span-1">
                            <span className="text-slate-400 block font-bold text-[10px] uppercase">Paper Setter</span>
                            <span className="font-extrabold text-slate-800 truncate block">
                              {ass.setterName || "External Setter"}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Card Action Button */}
                      <div className="pt-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
                        {isSubmitted ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setPreviewReport(rep)}
                              className="flex-1 py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center justify-center gap-2"
                            >
                              <FileCheck2 className="h-4 w-4 text-emerald-600" />
                              <span>View Official Report</span>
                            </button>

                            {isCoeActionCompleted ? (
                              <div className="flex-1 py-3 px-4 rounded-xl bg-emerald-50 text-emerald-800 text-xs sm:text-sm font-black flex items-center justify-center gap-2 border border-emerald-300 shadow-2xs select-none">
                                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                <span>Submitted</span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenInspection(ass)}
                                className="flex-1 py-3 px-4 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-[#120c7a] text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center justify-center gap-2 border border-indigo-200"
                              >
                                <span>Edit / Review</span>
                                <ChevronRight className="h-4 w-4" />
                              </button>
                            )}
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleOpenInspection(ass)}
                            className="w-full py-3.5 rounded-xl bg-[#120c7a] hover:bg-[#0d0961] text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-sm hover:shadow-md transition-all cursor-pointer duration-200"
                          >
                            <span>{isDraft ? "Continue Scrutiny Inspection" : "Start Question Paper Scrutiny"}</span>
                            <ChevronRight className="h-4 w-4 text-amber-300" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

          </div>

        </main>

        {/* Report Preview Modal */}
        {previewReport && (
          <ScrutinyReportModal
            report={previewReport}
            assignment={allocatedAssignments.find((a) => a.id === previewReport?.assignmentId)}
            isCoeView={false}
            onClose={() => setPreviewReport(null)}
          />
        )}

        {/* Official Appointment Order & Form of Acceptance Modal */}
        {showAppointmentModal && (
          <ScrutinyAcceptanceModal
            member={authenticatedMember}
            isOpen={showAppointmentModal}
            onClose={() => setShowAppointmentModal(false)}
            examSession={activeExamSessionName}
            coeSignatureUrl={authenticatedMember.coeSignatureUrl || coeOfficialSignature}
            allocatedAssignments={allocatedAssignments}
          />
        )}

        {/* Remuneration & TA Claim Form Modal */}
        {showClaimModal && (
          <ScrutinyRemunerationClaimModal
            member={authenticatedMember}
            isOpen={showClaimModal}
            onClose={() => setShowClaimModal(false)}
            examSession={activeExamSessionName}
            initialStep={isClaimSubmitted ? "dossier" : "intake"}
            allocatedAssignments={
              allocatedAssignments.filter((a) => scrutinyReportsMap[a.id]?.status === "submitted").length > 0
                ? allocatedAssignments.filter((a) => scrutinyReportsMap[a.id]?.status === "submitted")
                : allocatedAssignments
            }
            scrutinyReportsMap={scrutinyReportsMap}
            onKmSaved={(updatedMember) => {
              setAuthenticatedMember((prev) => {
                const merged = { ...prev, ...updatedMember, claimSubmitted: true, claimStatus: "SUBMITTED" };
                try {
                  localStorage.setItem(SCRUTINY_AUTH_STORAGE_KEY, JSON.stringify(merged));
                } catch (_) { }
                return merged;
              });
            }}
          />
        )}

      </div>
    );
  }

  // ==========================================
  // RENDER SCREEN 3: SCRUTINY STUDIO (QUESTION INSPECTOR)
  // ==========================================
  const currentAss = activeInspectionAssignment;
  const paperA = currentAss.submittedPaperA || currentAss.submittedPaper || currentAss.draftPaperA || currentAss.draftPaper;
  const paperB = currentAss.submittedPaperB || currentAss.draftPaperB;
  const hasTwoSets = Boolean(paperB || Number(currentAss.numSets) === 2);
  const allocatedScope = !hasTwoSets ? "setA" : (authenticatedMember?.allocatedQpSets?.[currentAss.id] || currentAss.allocatedSets || currentAss.scrutinyAllocations?.[authenticatedMember?.id]?.allocatedSets || "setA");
  const allowSetA = allocatedScope === "both" || allocatedScope === "setA";
  const allowSetB = hasTwoSets && (allocatedScope === "both" || allocatedScope === "setB");

  const effectiveSet = (activeSet === "setB" && allowSetB) ? "setB" : (allowSetA ? "setA" : "setB");
  const activePaper = (effectiveSet === "setB" && paperB) ? paperB : paperA;
  const questionsList = extractQuestionsForScrutiny(activePaper);

  const activeObservations = effectiveSet === "setB" ? setBObservations : setAObservations;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">

      {/* Studio Sticky Header */}
      <header className="bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#0c0852] text-white sticky top-0 z-30 shadow-md">
        <div className="w-full px-4 sm:px-8 lg:px-12 py-3 flex items-center justify-between gap-6">

          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveInspectionAssignment(null)}
              className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer shadow-2xs"
              title="Return to Allocated Papers"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="font-mono text-xs font-black px-2.5 py-0.5 rounded-md bg-amber-400 text-black">
                  {currentAss.subjectCode}
                </span>
                <h1 className="text-base sm:text-lg font-black truncate">
                  {currentAss.subjectTitle}
                </h1>
              </div>
              <p className="text-xs text-blue-200 truncate mt-0.5">
                Scrutiny Studio • Member: <strong>{authenticatedMember.name}</strong> ({authenticatedMember.affiliation || authenticatedMember.department})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
            {/* View Syllabus & Outcomes Button */}
            {/* View Subject Syllabus Side-by-Side Toggle Button */}
            <button
              type="button"
              onClick={() => setEditorRefPanel(editorRefPanel === "syllabus" ? null : "syllabus")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all cursor-pointer shadow-2xs ${editorRefPanel === "syllabus"
                  ? "bg-white text-[#120c7a] border-white ring-2 ring-blue-300 font-black shadow-sm"
                  : "bg-white/10 hover:bg-white/20 text-white border-white/20"
                }`}
              title="Toggle Subject Syllabus Side-by-Side View"
            >
              <BookOpen className={`h-4 w-4 ${editorRefPanel === "syllabus" ? "text-[#120c7a]" : "text-blue-300"}`} />
              <span className="hidden sm:inline">
                {editorRefPanel === "syllabus" ? "Syllabus (Side-by-Side)" : "View Syllabus"}
              </span>
            </button>

            {/* View Question Bank Side-by-Side Toggle Button */}
            <button
              type="button"
              onClick={() => setEditorRefPanel(editorRefPanel === "qb" ? null : "qb")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all cursor-pointer shadow-2xs ${editorRefPanel === "qb"
                  ? "bg-amber-400 text-slate-950 border-amber-300 ring-2 ring-amber-300 font-black shadow-sm"
                  : "bg-white/10 hover:bg-white/20 text-white border-white/20"
                }`}
              title="Toggle Question Bank Side-by-Side View"
            >
              <FileText className={`h-4 w-4 ${editorRefPanel === "qb" ? "text-slate-950" : "text-amber-300"}`} />
              <span className="hidden sm:inline">
                {editorRefPanel === "qb" ? "Question Bank (Side-by-Side)" : "Question Bank"}
              </span>
            </button>

            {/* Full Editor / Side-by-Side Quick Switcher */}
            <button
              type="button"
              onClick={() => setEditorRefPanel(editorRefPanel ? null : "syllabus")}
              className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer shadow-2xs ${!editorRefPanel
                  ? "bg-indigo-600 text-white border-indigo-500 ring-2 ring-indigo-300 font-black"
                  : "bg-white/10 hover:bg-white/20 text-white border-white/20"
                }`}
              title={editorRefPanel ? "Hide side reference panel for Full Editor" : "Open Side-by-Side Reference View"}
            >
              <span className="hidden sm:inline">{editorRefPanel ? "Full Editor" : "Side-by-Side"}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSaveScrutiny(false)}
              disabled={isSaving || isSubmitting}
              className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-black text-xs flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50 shadow-2xs"
            >
              <Save className="h-4 w-4" />
              <span className="hidden sm:inline">{isSaving ? "Saving..." : "Save Draft"}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSaveScrutiny(true)}
              disabled={!canSubmit || isSaving || isSubmitting}
              title={
                !canSubmit
                  ? `Submission Locked: ${pendingSummary}`
                  : "All requirements completed! Submit Scrutiny Report to COE"
              }
              className={`px-5 py-2.5 rounded-xl font-black text-xs flex items-center gap-2 transition-all duration-200 ${canSubmit
                ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-md cursor-pointer ring-2 ring-emerald-400/50"
                : "bg-white/10 text-white/40 border border-white/10 cursor-not-allowed shadow-none"
                }`}
            >
              {canSubmit ? (
                <Send className="h-4 w-4 text-white" />
              ) : (
                <Lock className="h-4 w-4 text-white/40" />
              )}
              <span>{isSubmitting ? "Submitting..." : canSubmit ? "Submit to COE" : "Submit to COE (Locked)"}</span>
            </button>
          </div>

        </div>
      </header>

      {/* Studio Workspace Content */}
      <main className="flex-1 w-full px-4 sm:px-8 lg:px-12 py-6 space-y-6">

        {/* Course Meta Banner */}
        <div className="p-5 sm:p-6 rounded-2xl bg-white border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-black text-slate-500 uppercase tracking-wider">Degree &amp; Department:</span>
              <span className="text-xs sm:text-sm font-black text-[#120c7a] bg-blue-50 px-3 py-1 rounded-lg border border-blue-200">
                {currentAss.department}
              </span>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600 font-bold flex-wrap">
              <span>Regulation: R-{currentAss.regulation || "2021"}</span>
              <span>•</span>
              <span>Duration: {activePaper?.duration || "3 Hours"}</span>
              <span>•</span>
              <span>Max Marks: {activePaper?.maxMarks || 100}</span>
              {currentAss.setterName && (
                <>
                  <span>•</span>
                  <span>Setter: {currentAss.setterName} {currentAss.setterCollege ? `(${currentAss.setterCollege})` : ""}</span>
                </>
              )}
            </div>
          </div>

          {/* Set A / Set B Switcher & Scope Indicators */}
          {hasTwoSets ? (
            <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
              <span className="text-[10px] font-black text-slate-500 uppercase px-2.5">Scope:</span>
              {allowSetA && (
                <button
                  type="button"
                  onClick={() => setActiveSet("setA")}
                  className={`px-4 py-2 rounded-lg text-xs font-black transition-all cursor-pointer ${effectiveSet === "setA" ? "bg-[#120c7a] text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  Set A {allocatedScope === "setA" ? "(Allocated)" : ""}
                </button>
              )}
              {allowSetB && (
                <button
                  type="button"
                  onClick={() => setActiveSet("setB")}
                  className={`px-4 py-2 rounded-lg text-xs font-black transition-all cursor-pointer ${effectiveSet === "setB" ? "bg-[#120c7a] text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  Set B {allocatedScope === "setB" ? "(Allocated)" : ""}
                </button>
              )}
              {!allowSetA && (
                <span className="text-[10px] font-bold text-slate-400 italic px-2">
                  (Set A not allocated)
                </span>
              )}
              {!allowSetB && hasTwoSets && (
                <span className="text-[10px] font-bold text-slate-400 italic px-2">
                  (Set B not allocated)
                </span>
              )}
            </div>
          ) : (
            <span className="text-xs font-black text-slate-700 px-3.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200">
              Single Set (Set A)
            </span>
          )}
        </div>

        {/* Dual-Pane Split Layout (Left: Inspection + Materials + Checklist, Right: Docked Reference Panel) */}
        <div className="flex flex-col lg:flex-row items-start gap-6 relative">

          {/* Left Column: Inspection + Permitted Materials + Verification Checklist */}
          <div className={`space-y-6 min-w-0 transition-all ${editorRefPanel ? "w-full lg:w-[53%] xl:w-[54%] shrink-0" : "flex-1 w-full"}`}>

            {/* SECTION 1: QUESTION-BY-QUESTION SCRUTINY INSPECTOR (IMAGE 1) */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2">
                    <FileCheck2 className="h-5 w-5 text-[#120c7a]" />
                    <span>1. Question-by-Question Scrutiny Inspection ({effectiveSet.toUpperCase()})</span>
                  </h2>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    Inspect every question statement, formula, diagram, Bloom's level, and CO mapping below. Mark as "Correct" or "Recorrect" to provide observations &amp; corrections.
                  </p>
                </div>

                {/* Quick Toggle Side-by-Side vs Full Editor */}
                <div className="shrink-0">
                  {editorRefPanel ? (
                    <button
                      type="button"
                      onClick={() => setEditorRefPanel(null)}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border border-slate-200 shadow-2xs"
                      title="Hide reference panel to expand to full width"
                    >
                      <span className="hidden sm:inline">Full Editor</span>
                      <X className="h-3.5 w-3.5 text-slate-500" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditorRefPanel("syllabus")}
                      className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#120c7a] text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border border-blue-200 shadow-2xs"
                      title="Open Syllabus Side-by-Side Reference Panel"
                    >
                      <BookOpen className="h-3.5 w-3.5 text-[#120c7a]" />
                      <span className="hidden sm:inline">Side-by-Side Reference</span>
                    </button>
                  )}
                </div>
              </div>

              {questionsList.length === 0 ? (
                <div className="p-12 text-center bg-white rounded-2xl border border-slate-200 shadow-xs">
                  <p className="text-xs text-slate-500 font-bold">No questions found in this paper set.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {questionsList.map((qItem) => {
                    const obs = activeObservations[qItem.qNo] || {};
                    const isNeedsCorrection = obs.status === "NEEDS_CORRECTION";
                    const isCorrect = obs.status === "CORRECT";
                    const cleanBloom = (qItem.bloom || qItem.kLevel || "").replace(/^KL/i, "K");
                    const cleanSuggestedK = (obs.suggestedKLevel || "").replace(/^KL/i, "K");

                    return (
                      <div
                        key={qItem.qNo}
                        className={`rounded-2xl border transition-all p-5 sm:p-6 bg-white space-y-4 shadow-xs hover:shadow-md ${isNeedsCorrection
                          ? "border-amber-300 ring-2 ring-amber-100/80 shadow-xs"
                          : isCorrect
                            ? "border-emerald-300 ring-1 ring-emerald-50"
                            : "border-slate-200"
                          }`}
                      >
                        {/* Top Row: Meta Tags & Action Buttons */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">

                          {/* Left: Question Badges */}
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-sm font-black px-3 py-1 rounded-lg bg-indigo-50 text-[#120c7a] border border-indigo-200 shadow-2xs">
                              {qItem.qNo}
                            </span>
                            <span className="text-xs font-extrabold px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 uppercase tracking-wide border border-slate-200">
                              {qItem.part}
                            </span>
                            {qItem.marks && (
                              <span className="text-xs font-black px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                                {qItem.marks} Marks
                              </span>
                            )}
                            {cleanSuggestedK && cleanSuggestedK !== cleanBloom ? (
                              <span className="text-xs font-black px-2.5 py-1 rounded-md bg-purple-700 text-white shadow-2xs flex items-center gap-1 border border-purple-800">
                                <span>KL: {cleanBloom || "K1"} ➔ {cleanSuggestedK}</span>
                              </span>
                            ) : (
                              <span className="text-xs font-black px-2.5 py-1 rounded-md bg-purple-50 text-purple-800 border border-purple-200 flex items-center gap-1">
                                <span className="text-[10px] font-extrabold uppercase text-purple-600">KL:</span>
                                <span>{cleanBloom || "K1"}</span>
                              </span>
                            )}
                            <span className="text-xs font-black px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1">
                              <span className="text-[10px] font-extrabold uppercase text-emerald-600">CO:</span>
                              <span>{qItem.co?.startsWith("CO") ? qItem.co : `CO${qItem.co || "1"}`}</span>
                            </span>

                            {/* Review Status Pill */}
                            {!obs.status && (
                              <span className="text-xs font-bold px-2.5 py-1 rounded-md bg-slate-100 text-slate-400 border border-slate-200 italic">
                                Not Reviewed
                              </span>
                            )}
                            {isCorrect && (
                              <span className="text-xs font-black px-2.5 py-1 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                <span>Verified Correct</span>
                              </span>
                            )}
                            {isNeedsCorrection && (
                              <span className="text-xs font-black px-2.5 py-1 rounded-md bg-amber-100 text-amber-900 border border-amber-300 flex items-center gap-1">
                                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                                <span>Correction Requested</span>
                              </span>
                            )}
                          </div>

                          {/* Right: Decision Buttons (Neutral by default, only active when clicked) */}
                          <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-auto">
                            <button
                              type="button"
                              onClick={() => handleToggleQuestionStatus(qItem, "CORRECT")}
                              className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 transition-all cursor-pointer shadow-xs ${isCorrect
                                ? "bg-emerald-600 text-white ring-2 ring-emerald-500/50 shadow-sm"
                                : "bg-slate-100 hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-300 hover:border-emerald-400"
                                }`}
                            >
                              <Check className="h-4 w-4" />
                              <span>Correct ✓</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleToggleQuestionStatus(qItem, "NEEDS_CORRECTION")}
                              className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 transition-all cursor-pointer shadow-xs ${isNeedsCorrection
                                ? "bg-amber-600 text-white ring-2 ring-amber-500/50 shadow-sm"
                                : "bg-slate-100 hover:bg-amber-50 text-slate-700 hover:text-amber-900 border border-slate-300 hover:border-amber-400"
                                }`}
                            >
                              <AlertTriangle className="h-4 w-4" />
                              <span>Recorrect ⚠️</span>
                            </button>
                          </div>

                        </div>

                        {/* Middle: Full-Width Question Statement in Times New Roman with full Image & MathJax Support */}
                        <div className="pt-3 border-t border-slate-100">
                          <QuestionStatementViewer html={qItem.text} />
                        </div>

                        {/* Expandable Inputs if "Needs Correction" */}
                        {isNeedsCorrection && (
                          <div className="mt-4 pt-4 border-t border-amber-200 space-y-4 bg-amber-50/70 p-4 sm:p-5 rounded-2xl border border-amber-200/80">
                            {/* Observation / Error Identified */}
                            <div>
                              <div className="flex items-center justify-between mb-1.5">
                                <label className="block text-xs font-black text-amber-950 uppercase tracking-wide">
                                  Observation / Error Identified:
                                </label>
                                <span className="text-[11px] font-semibold text-amber-800">
                                  Describe specific errors (typos, formula mistakes, syllabus mismatch, diagram flaws)
                                </span>
                              </div>
                              <textarea
                                rows={3}
                                value={obs.observation || ""}
                                onChange={(e) => handleUpdateObservationField(qItem.qNo, "observation", e.target.value)}
                                placeholder="e.g. Typo in equation, ambiguous question statement, question out of syllabus unit, diagram illegible..."
                                className="w-full text-xs sm:text-sm font-medium p-3 rounded-xl border border-amber-300 focus:border-amber-600 focus:ring-2 focus:ring-amber-500/20 bg-white placeholder-slate-400 text-slate-800 shadow-2xs"
                              />
                            </div>

                            {/* Modify Bloom's Taxonomy Cognitive Level */}
                            <div className="pt-3 border-t border-amber-200/60 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <label className="block text-xs font-black text-purple-950 uppercase tracking-wide flex items-center gap-1.5">
                                    <Layers className="h-3.5 w-3.5 text-purple-700" />
                                    <span>Modify Bloom&apos;s Taxonomy Level (Cognitive Domain):</span>
                                  </label>
                                  <span className="text-[11px] font-semibold text-purple-800">
                                    Current Setter Level: <strong className="font-mono">{cleanBloom || "None"}</strong>. Select revised K-Level if cognitive depth requires adjustment.
                                  </span>
                                </div>
                                {cleanSuggestedK && cleanSuggestedK !== cleanBloom && (
                                  <span className="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-purple-700 text-white shadow-2xs">
                                    Revised to {cleanSuggestedK}
                                  </span>
                                )}
                              </div>

                              {/* K-Level Option Buttons */}
                              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                                {cognitiveBlooms.map((kb) => {
                                  const isSelected = (cleanSuggestedK || cleanBloom) === kb.code;
                                  return (
                                    <button
                                      key={kb.code}
                                      type="button"
                                      onClick={() => handleUpdateObservationField(qItem.qNo, "suggestedKLevel", kb.code)}
                                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${isSelected
                                          ? "bg-purple-700 text-white border-purple-800 ring-2 ring-purple-400/50 shadow-sm"
                                          : "bg-white hover:bg-purple-50/70 text-zinc-800 border-zinc-200 hover:border-purple-300"
                                        }`}
                                    >
                                      <div className="flex items-center justify-between w-full">
                                        <span className={`font-mono text-xs font-black ${isSelected ? "text-white" : "text-purple-700"}`}>
                                          {kb.code}
                                        </span>
                                        {isSelected && <Check className="h-3.5 w-3.5 text-white" />}
                                      </div>
                                      <span className={`text-[11px] font-extrabold truncate mt-0.5 ${isSelected ? "text-purple-100" : "text-zinc-700"}`}>
                                        {kb.name}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>

                              {/* Active Selected K-Level Definition Box */}
                              {(() => {
                                const activeLevelCode = cleanSuggestedK || cleanBloom;
                                const activeLevelObj = cognitiveBlooms.find(b => b.code === activeLevelCode);
                                if (!activeLevelObj) return null;
                                return (
                                  <div className="p-3 rounded-xl bg-purple-50/80 border border-purple-200/80 text-xs text-purple-950 flex items-start gap-2.5">
                                    <Info className="h-4 w-4 text-purple-700 shrink-0 mt-0.5" />
                                    <div className="space-y-0.5">
                                      <p className="font-extrabold text-purple-900">
                                        {activeLevelObj.code} — {activeLevelObj.name}
                                      </p>
                                      <p className="text-[11px] text-purple-800 leading-relaxed font-medium">
                                        <strong>Definition:</strong> {activeLevelObj.definition}
                                      </p>
                                      {activeLevelObj.actionVerbs && (
                                        <p className="text-[10px] text-purple-700 font-semibold">
                                          <strong>Action Verbs:</strong> {activeLevelObj.actionVerbs}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>

                            {/* Suggested Corrected Question / Revision with Full CKEditor 4 + MathTemplateToolbar */}
                            <div className="pt-3 border-t border-amber-200/60">
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                <div>
                                  <label className="block text-xs font-black text-indigo-950 uppercase tracking-wide">
                                    Suggested Corrected Question / Revision:
                                  </label>
                                  <span className="text-[11px] font-semibold text-indigo-800">
                                    Rich editor with Times New Roman typography, LaTeX equations, and diagram support
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    const rawHtml = qItem.text || "";
                                    handleUpdateObservationField(qItem.qNo, "suggestedCorrection", rawHtml);
                                    const instId = `scrutiny_edit_${effectiveSet}_${String(qItem.qNo).replace(/[^a-zA-Z0-9_]/g, "_")}`;
                                    if (window.CKEDITOR && window.CKEDITOR.instances && window.CKEDITOR.instances[instId]) {
                                      try {
                                        window.CKEDITOR.instances[instId].setData(rawHtml);
                                      } catch (e) { }
                                    }
                                  }}
                                  className="text-xs font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer active:scale-95"
                                  title="Load original question statement into CKEditor to easily edit typos or formulas"
                                >
                                  <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                                  <span>Copy Original Question into Editor</span>
                                </button>
                              </div>

                              <QuestionCKEditor
                                id={`scrutiny_edit_${effectiveSet}_${String(qItem.qNo).replace(/[^a-zA-Z0-9_]/g, "_")}`}
                                value={obs.suggestedCorrection || ""}
                                onChange={(val) => handleUpdateObservationField(qItem.qNo, "suggestedCorrection", val)}
                                placeholder="Type or paste the revised question statement with equations, diagrams, or formatting..."
                              />
                            </div>
                          </div>
                        )}

                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* SECTION 1.5: PERMITTED REFERENCE MATERIALS / DATA BOOKS (BEFORE CHECKLIST) */}
            <div className="bg-white rounded-2xl border border-zinc-200 p-6 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0 border border-indigo-100">
                    <BookMarked className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-base font-black text-zinc-900">
                        Permitted Reference Materials / Data Books in Exam Hall
                      </h2>
                      <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border ${permittedMaterials.enabled
                        ? "bg-purple-100 text-purple-900 border-purple-300"
                        : "bg-zinc-100 text-zinc-600 border-zinc-200"
                        }`}>
                        {permittedMaterials.enabled ? "Active for Exam Hall" : "Standard Exam"}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 font-medium mt-0.5">
                      Specify if candidates require Tables, Charts, Data Books, Drawing Sheets, Graph Papers, or Code Books for this course in the exam hall.
                    </p>
                  </div>
                </div>

                {/* Master Toggle Switch */}
                <button
                  type="button"
                  onClick={() => handleUpdatePermittedMaterials({ enabled: !permittedMaterials.enabled })}
                  className={`flex items-center gap-3 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer self-start sm:self-auto select-none ${permittedMaterials.enabled
                    ? "bg-[#120c7a] text-white border-[#120c7a] shadow-xs"
                    : "bg-white text-zinc-700 border-zinc-300 hover:border-indigo-300 hover:bg-indigo-50/40"
                    }`}
                >
                  <span className="font-extrabold tracking-wide">
                    {permittedMaterials.enabled ? "Materials Permitted ✓" : "Provide Permitted Materials"}
                  </span>
                  <div className={`w-8 h-4 rounded-full p-0.5 transition-colors ${permittedMaterials.enabled ? "bg-white/30" : "bg-zinc-300"
                    }`}>
                    <div className={`w-3 h-3 rounded-full bg-white transition-transform ${permittedMaterials.enabled ? "translate-x-4" : "translate-x-0"
                      }`} />
                  </div>
                </button>
              </div>

              {!permittedMaterials.enabled ? (
                <div className="p-3.5 rounded-xl bg-white border border-indigo-100 text-zinc-600 text-xs font-medium flex items-center justify-between gap-3 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <Info className="h-4 w-4 text-indigo-600 shrink-0" />
                    <span>
                      Standard Autonomous Protocol: No external reference materials required for this course. Click <strong>"Provide Permitted Materials"</strong> above if this subject allows specific reference materials in the exam hall.
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 animate-in fade-in duration-300">
                  {/* Materials 2-Column Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">

                    {/* 1. Tables */}
                    <div className={`rounded-xl border transition-all ${permittedMaterials.tables?.allowed
                      ? "bg-white border-blue-400 ring-2 ring-blue-100 shadow-xs p-3.5 space-y-3"
                      : "bg-white border-zinc-200 hover:border-blue-300 hover:bg-blue-50/20 p-2.5"
                      }`}>
                      <div
                        onClick={() => {
                          const nextAllowed = !permittedMaterials.tables?.allowed;
                          handleUpdatePermittedMaterials((prev) => ({
                            tables: {
                              ...prev.tables,
                              allowed: nextAllowed,
                              details: nextAllowed ? (prev.tables?.details || "Steam Tables (MKS/SI Units)") : prev.tables?.details
                            }
                          }));
                        }}
                        className="flex items-center justify-between cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={Boolean(permittedMaterials.tables?.allowed)}
                            onChange={() => { }}
                            className="h-4 w-4 rounded text-blue-600 border-zinc-300 focus:ring-blue-500 cursor-pointer pointer-events-none shrink-0"
                          />
                          <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-800 flex items-center justify-center shrink-0">
                            <TableIcon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-zinc-900 block truncate">
                              1. Approved Tables
                            </span>
                            {!permittedMaterials.tables?.allowed && (
                              <span className="text-[11px] text-zinc-400 font-medium block truncate">
                                Steam, thermodynamic, statistical tables
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ml-2 ${permittedMaterials.tables?.allowed
                          ? "bg-blue-50 text-blue-700 border-blue-200"
                          : "bg-zinc-100 text-zinc-500 border-zinc-200"
                          }`}>
                          {permittedMaterials.tables?.allowed ? "Allowed ✓" : "+ Allow"}
                        </span>
                      </div>

                      {permittedMaterials.tables?.allowed && (
                        <div className="space-y-2 pt-2 border-t border-zinc-100" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="text"
                            value={permittedMaterials.tables?.details || ""}
                            onChange={(e) => {
                              const details = e.target.value;
                              handleUpdatePermittedMaterials((prev) => ({
                                tables: { ...prev.tables, details }
                              }));
                            }}
                            placeholder="e.g. Steam Tables (MKS/SI Units), Mathematical Tables"
                            className="w-full text-xs font-medium px-3 py-1.5 rounded-lg border border-zinc-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 bg-white"
                          />
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="text-zinc-500 font-bold">Suggestions:</span>
                            {["Steam Tables", "Statistical Tables (Normal, t, F)", "Mathematical Tables", "Thermodynamic Tables"].map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                onClick={() => {
                                  handleUpdatePermittedMaterials((prev) => ({
                                    tables: { ...prev.tables, details: suggestion }
                                  }));
                                }}
                                className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-semibold cursor-pointer transition-all"
                              >
                                + {suggestion}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 2. Charts */}
                    <div className={`rounded-xl border transition-all ${permittedMaterials.charts?.allowed
                      ? "bg-white border-cyan-400 ring-2 ring-cyan-100 shadow-xs p-3.5 space-y-3"
                      : "bg-white border-zinc-200 hover:border-cyan-300 hover:bg-cyan-50/20 p-2.5"
                      }`}>
                      <div
                        onClick={() => {
                          const nextAllowed = !permittedMaterials.charts?.allowed;
                          handleUpdatePermittedMaterials((prev) => ({
                            charts: {
                              ...prev.charts,
                              allowed: nextAllowed,
                              details: nextAllowed ? (prev.charts?.details || "Psychrometric Chart") : prev.charts?.details
                            }
                          }));
                        }}
                        className="flex items-center justify-between cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={Boolean(permittedMaterials.charts?.allowed)}
                            onChange={() => { }}
                            className="h-4 w-4 rounded text-cyan-600 border-zinc-300 focus:ring-cyan-500 cursor-pointer pointer-events-none shrink-0"
                          />
                          <div className="w-7 h-7 rounded-lg bg-cyan-100 text-cyan-800 flex items-center justify-center shrink-0">
                            <LineChart className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-zinc-900 block truncate">
                              2. Approved Charts
                            </span>
                            {!permittedMaterials.charts?.allowed && (
                              <span className="text-[11px] text-zinc-400 font-medium block truncate">
                                Psychrometric, Mollier, Smith charts
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ml-2 ${permittedMaterials.charts?.allowed
                          ? "bg-cyan-50 text-cyan-700 border-cyan-200"
                          : "bg-zinc-100 text-zinc-500 border-zinc-200"
                          }`}>
                          {permittedMaterials.charts?.allowed ? "Allowed ✓" : "+ Allow"}
                        </span>
                      </div>

                      {permittedMaterials.charts?.allowed && (
                        <div className="space-y-2 pt-2 border-t border-zinc-100" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="text"
                            value={permittedMaterials.charts?.details || ""}
                            onChange={(e) => {
                              const details = e.target.value;
                              handleUpdatePermittedMaterials((prev) => ({
                                charts: { ...prev.charts, details }
                              }));
                            }}
                            placeholder="e.g. Psychrometric Chart, Mollier Diagram"
                            className="w-full text-xs font-medium px-3 py-1.5 rounded-lg border border-zinc-300 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 bg-white"
                          />
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="text-zinc-500 font-bold">Suggestions:</span>
                            {["Psychrometric Chart", "Mollier Diagram", "Smith Chart", "Moody Diagram"].map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                onClick={() => {
                                  handleUpdatePermittedMaterials((prev) => ({
                                    charts: { ...prev.charts, details: suggestion }
                                  }));
                                }}
                                className="px-2 py-0.5 rounded-md bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-200 font-semibold cursor-pointer transition-all"
                              >
                                + {suggestion}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 3. Data Books */}
                    <div className={`rounded-xl border transition-all ${permittedMaterials.dataBooks?.allowed
                      ? "bg-white border-purple-400 ring-2 ring-purple-100 shadow-xs p-3.5 space-y-3"
                      : "bg-white border-zinc-200 hover:border-purple-300 hover:bg-purple-50/20 p-2.5"
                      }`}>
                      <div
                        onClick={() => {
                          const nextAllowed = !permittedMaterials.dataBooks?.allowed;
                          handleUpdatePermittedMaterials((prev) => ({
                            dataBooks: {
                              ...prev.dataBooks,
                              allowed: nextAllowed,
                              details: nextAllowed ? (prev.dataBooks?.details || "Design Data Book (PSG College of Technology)") : prev.dataBooks?.details
                            }
                          }));
                        }}
                        className="flex items-center justify-between cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={Boolean(permittedMaterials.dataBooks?.allowed)}
                            onChange={() => { }}
                            className="h-4 w-4 rounded text-purple-600 border-zinc-300 focus:ring-purple-500 cursor-pointer pointer-events-none shrink-0"
                          />
                          <div className="w-7 h-7 rounded-lg bg-purple-100 text-purple-800 flex items-center justify-center shrink-0">
                            <BookMarked className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-zinc-900 block truncate">
                              3. Data Books
                            </span>
                            {!permittedMaterials.dataBooks?.allowed && (
                              <span className="text-[11px] text-zinc-400 font-medium block truncate">
                                PSG Design Data Book, HMT Data Book
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ml-2 ${permittedMaterials.dataBooks?.allowed
                          ? "bg-purple-50 text-purple-700 border-purple-200"
                          : "bg-zinc-100 text-zinc-500 border-zinc-200"
                          }`}>
                          {permittedMaterials.dataBooks?.allowed ? "Allowed ✓" : "+ Allow"}
                        </span>
                      </div>

                      {permittedMaterials.dataBooks?.allowed && (
                        <div className="space-y-2 pt-2 border-t border-zinc-100" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="text"
                            value={permittedMaterials.dataBooks?.details || ""}
                            onChange={(e) => {
                              const details = e.target.value;
                              handleUpdatePermittedMaterials((prev) => ({
                                dataBooks: { ...prev.dataBooks, details }
                              }));
                            }}
                            placeholder="e.g. Design Data Book (PSG College of Tech), HMT Data Book"
                            className="w-full text-xs font-medium px-3 py-1.5 rounded-lg border border-zinc-300 focus:border-purple-500 focus:ring-1 focus:ring-purple-500 bg-white"
                          />
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="text-zinc-500 font-bold">Suggestions:</span>
                            {["Design Data Book (PSG College of Tech)", "HMT Data Book (Kothandaraman)", "Refrigeration & AC Data Book", "PSG Data Book & Steam Tables"].map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                onClick={() => {
                                  handleUpdatePermittedMaterials((prev) => ({
                                    dataBooks: { ...prev.dataBooks, details: suggestion }
                                  }));
                                }}
                                className="px-2 py-0.5 rounded-md bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 font-semibold cursor-pointer transition-all"
                              >
                                + {suggestion}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 4. Drawing Sheets */}
                    <div className={`rounded-xl border transition-all ${permittedMaterials.drawingSheets?.allowed
                      ? "bg-white border-amber-400 ring-2 ring-amber-100 shadow-xs p-3.5 space-y-3"
                      : "bg-white border-zinc-200 hover:border-amber-300 hover:bg-amber-50/20 p-2.5"
                      }`}>
                      <div
                        onClick={() => {
                          const nextAllowed = !permittedMaterials.drawingSheets?.allowed;
                          handleUpdatePermittedMaterials((prev) => ({
                            drawingSheets: {
                              ...prev.drawingSheets,
                              allowed: nextAllowed,
                              sheetSize: prev.drawingSheets?.sheetSize || "A3",
                              sheetCount: prev.drawingSheets?.sheetCount || 1,
                              details: prev.drawingSheets?.details || "For Machine Drawing / Engineering Graphics"
                            }
                          }));
                        }}
                        className="flex items-center justify-between cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={Boolean(permittedMaterials.drawingSheets?.allowed)}
                            onChange={() => { }}
                            className="h-4 w-4 rounded text-amber-600 border-zinc-300 focus:ring-amber-500 cursor-pointer pointer-events-none shrink-0"
                          />
                          <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                            <FileSpreadsheet className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-zinc-900 block truncate">
                              4. Drawing Sheets
                            </span>
                            {!permittedMaterials.drawingSheets?.allowed && (
                              <span className="text-[11px] text-zinc-400 font-medium block truncate">
                                A2 / A3 / A4 drawing paper
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ml-2 ${permittedMaterials.drawingSheets?.allowed
                          ? "bg-amber-50 text-amber-800 border-amber-300"
                          : "bg-zinc-100 text-zinc-500 border-zinc-200"
                          }`}>
                          {permittedMaterials.drawingSheets?.allowed
                            ? `${permittedMaterials.drawingSheets.sheetSize || "A3"} (${permittedMaterials.drawingSheets.sheetCount || 1} No.)`
                            : "+ Allow"}
                        </span>
                      </div>

                      {permittedMaterials.drawingSheets?.allowed && (
                        <div className="space-y-2 pt-2 border-t border-zinc-100" onClick={(e) => e.stopPropagation()}>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1">Sheet Size</label>
                              <select
                                value={permittedMaterials.drawingSheets?.sheetSize || "A3"}
                                onChange={(e) => {
                                  const sheetSize = e.target.value;
                                  handleUpdatePermittedMaterials((prev) => ({
                                    drawingSheets: { ...prev.drawingSheets, sheetSize }
                                  }));
                                }}
                                className="w-full text-xs font-semibold px-2 py-1.5 rounded-lg border border-zinc-300 bg-white"
                              >
                                <option value="A2">A2 Sheet (420 x 594 mm)</option>
                                <option value="A3">A3 Sheet (297 x 420 mm)</option>
                                <option value="A4">A4 Sheet</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1">Sheets Per Student</label>
                              <select
                                value={permittedMaterials.drawingSheets?.sheetCount || 1}
                                onChange={(e) => {
                                  const sheetCount = Number(e.target.value) || 1;
                                  handleUpdatePermittedMaterials((prev) => ({
                                    drawingSheets: { ...prev.drawingSheets, sheetCount }
                                  }));
                                }}
                                className="w-full text-xs font-semibold px-2 py-1.5 rounded-lg border border-zinc-300 bg-white"
                              >
                                <option value="1">1 Sheet</option>
                                <option value="2">2 Sheets</option>
                                <option value="3">3 Sheets</option>
                                <option value="4">4 Sheets</option>
                              </select>
                            </div>
                          </div>
                          <input
                            type="text"
                            value={permittedMaterials.drawingSheets?.details || ""}
                            onChange={(e) => {
                              const details = e.target.value;
                              handleUpdatePermittedMaterials((prev) => ({
                                drawingSheets: { ...prev.drawingSheets, details }
                              }));
                            }}
                            placeholder="Notes (e.g. For Engineering Graphics / Machine Drawing)"
                            className="w-full text-xs font-medium px-3 py-1.5 rounded-lg border border-zinc-300 focus:border-amber-500 bg-white"
                          />
                        </div>
                      )}
                    </div>

                    {/* 5. Graph Paper */}
                    <div className={`rounded-xl border transition-all ${permittedMaterials.graphSheets?.allowed
                      ? "bg-white border-emerald-400 ring-2 ring-emerald-100 shadow-xs p-3.5 space-y-3"
                      : "bg-white border-zinc-200 hover:border-emerald-300 hover:bg-emerald-50/20 p-2.5"
                      }`}>
                      <div
                        onClick={() => {
                          const nextAllowed = !permittedMaterials.graphSheets?.allowed;
                          handleUpdatePermittedMaterials((prev) => ({
                            graphSheets: {
                              ...prev.graphSheets,
                              allowed: nextAllowed,
                              graphType: prev.graphSheets?.graphType || "Ordinary Graph Sheet (1cm)",
                              sheetCount: prev.graphSheets?.sheetCount || 1,
                              details: prev.graphSheets?.details || "For curves / plotting"
                            }
                          }));
                        }}
                        className="flex items-center justify-between cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={Boolean(permittedMaterials.graphSheets?.allowed)}
                            onChange={() => { }}
                            className="h-4 w-4 rounded text-emerald-600 border-zinc-300 focus:ring-emerald-500 cursor-pointer pointer-events-none shrink-0"
                          />
                          <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                            <Grid className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-zinc-900 block truncate">
                              5. Graph Paper
                            </span>
                            {!permittedMaterials.graphSheets?.allowed && (
                              <span className="text-[11px] text-zinc-400 font-medium block truncate">
                                Ordinary, Semi-log, Log-log, Polar
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ml-2 ${permittedMaterials.graphSheets?.allowed
                          ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                          : "bg-zinc-100 text-zinc-500 border-zinc-200"
                          }`}>
                          {permittedMaterials.graphSheets?.allowed
                            ? `${permittedMaterials.graphSheets.graphType?.replace("Graph Sheet", "").trim() || "Graph"} (${permittedMaterials.graphSheets.sheetCount || 1} No.)`
                            : "+ Allow"}
                        </span>
                      </div>

                      {permittedMaterials.graphSheets?.allowed && (
                        <div className="space-y-2 pt-2 border-t border-zinc-100" onClick={(e) => e.stopPropagation()}>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1">Graph Paper Type</label>
                              <select
                                value={permittedMaterials.graphSheets?.graphType || "Ordinary Graph Sheet (1cm)"}
                                onChange={(e) => {
                                  const graphType = e.target.value;
                                  handleUpdatePermittedMaterials((prev) => ({
                                    graphSheets: { ...prev.graphSheets, graphType }
                                  }));
                                }}
                                className="w-full text-xs font-semibold px-2 py-1.5 rounded-lg border border-zinc-300 bg-white"
                              >
                                <option value="Ordinary Graph Sheet (1cm)">Ordinary Graph Sheet (1cm / 2mm)</option>
                                <option value="Semi-log Sheet (1 Cycle)">Semi-log Sheet (1 Cycle)</option>
                                <option value="Semi-log Sheet (2 Cycle)">Semi-log Sheet (2 Cycles)</option>
                                <option value="Semi-log Sheet (3 Cycle)">Semi-log Sheet (3 Cycles)</option>
                                <option value="Log-log Graph Sheet">Log-log Graph Sheet</option>
                                <option value="Polar Graph Sheet">Polar Graph Sheet</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1">Sheets Per Student</label>
                              <select
                                value={permittedMaterials.graphSheets?.sheetCount || 1}
                                onChange={(e) => {
                                  const sheetCount = Number(e.target.value) || 1;
                                  handleUpdatePermittedMaterials((prev) => ({
                                    graphSheets: { ...prev.graphSheets, sheetCount }
                                  }));
                                }}
                                className="w-full text-xs font-semibold px-2 py-1.5 rounded-lg border border-zinc-300 bg-white"
                              >
                                <option value="1">1 Sheet</option>
                                <option value="2">2 Sheets</option>
                                <option value="3">3 Sheets</option>
                                <option value="4">4 Sheets</option>
                              </select>
                            </div>
                          </div>
                          <input
                            type="text"
                            value={permittedMaterials.graphSheets?.details || ""}
                            onChange={(e) => {
                              const details = e.target.value;
                              handleUpdatePermittedMaterials((prev) => ({
                                graphSheets: { ...prev.graphSheets, details }
                              }));
                            }}
                            placeholder="Notes (e.g. For Semi-log plots / Frequency response)"
                            className="w-full text-xs font-medium px-3 py-1.5 rounded-lg border border-zinc-300 focus:border-emerald-500 bg-white"
                          />
                        </div>
                      )}
                    </div>

                    {/* 6. Code Books */}
                    <div className={`rounded-xl border transition-all ${permittedMaterials.codeBooks?.allowed
                      ? "bg-white border-indigo-400 ring-2 ring-indigo-100 shadow-xs p-3.5 space-y-3"
                      : "bg-white border-zinc-200 hover:border-indigo-300 hover:bg-indigo-50/20 p-2.5"
                      }`}>
                      <div
                        onClick={() => {
                          const nextAllowed = !permittedMaterials.codeBooks?.allowed;
                          handleUpdatePermittedMaterials((prev) => ({
                            codeBooks: {
                              ...prev.codeBooks,
                              allowed: nextAllowed,
                              details: nextAllowed ? (prev.codeBooks?.details || "IS 456 - 2000") : prev.codeBooks?.details
                            }
                          }));
                        }}
                        className="flex items-center justify-between cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={Boolean(permittedMaterials.codeBooks?.allowed)}
                            onChange={() => { }}
                            className="h-4 w-4 rounded text-indigo-600 border-zinc-300 focus:ring-indigo-500 cursor-pointer pointer-events-none shrink-0"
                          />
                          <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-800 flex items-center justify-center shrink-0">
                            <FileCode2 className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-zinc-900 block truncate">
                              6. Standard Code Books
                            </span>
                            {!permittedMaterials.codeBooks?.allowed && (
                              <span className="text-[11px] text-zinc-400 font-medium block truncate">
                                IS 456, IS 800, SP 16, IRC codes
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ml-2 ${permittedMaterials.codeBooks?.allowed
                          ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                          : "bg-zinc-100 text-zinc-500 border-zinc-200"
                          }`}>
                          {permittedMaterials.codeBooks?.allowed ? "Allowed ✓" : "+ Allow"}
                        </span>
                      </div>

                      {permittedMaterials.codeBooks?.allowed && (
                        <div className="space-y-2 pt-2 border-t border-zinc-100" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="text"
                            value={permittedMaterials.codeBooks?.details || ""}
                            onChange={(e) => {
                              const details = e.target.value;
                              handleUpdatePermittedMaterials((prev) => ({
                                codeBooks: { ...prev.codeBooks, details }
                              }));
                            }}
                            placeholder="e.g. IS 456 - 2000, IS 800 - 2007, SP 16"
                            className="w-full text-xs font-medium px-3 py-1.5 rounded-lg border border-zinc-300 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 bg-white"
                          />
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="text-zinc-500 font-bold">Suggestions:</span>
                            {["IS 456 - 2000", "IS 800 - 2007", "SP 16", "IS 875", "IRC 37 / IRC 58", "NBC"].map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                onClick={() => {
                                  handleUpdatePermittedMaterials((prev) => ({
                                    codeBooks: { ...prev.codeBooks, details: suggestion }
                                  }));
                                }}
                                className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-semibold cursor-pointer transition-all"
                              >
                                + {suggestion}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                  </div>

                  {/* Special Instructions for Hall Superintendents */}
                  <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-1.5">
                    <label className="text-xs font-bold text-zinc-700 block">
                      Special Instructions for Hall Superintendents / COE Exam Cell:
                    </label>
                    <textarea
                      rows={2}
                      value={permittedMaterials.specialInstructions || ""}
                      onChange={(e) => {
                        const specialInstructions = e.target.value;
                        handleUpdatePermittedMaterials({ specialInstructions });
                      }}
                      placeholder="e.g. Only clean, unannotated original copies of data books are permitted. Non-programmable scientific calculators (Fx-82/991 series) allowed."
                      className="w-full text-xs font-medium p-2.5 rounded-lg border border-zinc-300 focus:border-indigo-500 bg-white"
                    />
                  </div>

                  {/* Live Question Paper Notice Preview */}
                  {formatPermittedMaterialsNotice(permittedMaterials) && (
                    <div className="p-3 rounded-xl bg-purple-50/80 border border-purple-200 text-purple-950 text-xs font-medium flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-purple-700 shrink-0" />
                      <span>
                        <strong>Official Notice to Candidates:</strong>{" "}
                        <span className="font-serif italic font-bold">
                          {formatPermittedMaterialsNotice(permittedMaterials)}
                        </span>
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* SECTION 2: 11-POINT VERIFICATION CHECKLIST & DECLARATION (IMAGE 2) */}
            <div className="bg-white rounded-2xl border border-zinc-200 p-6 sm:p-8 shadow-xs space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-black text-zinc-900 flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    <span>2. Verification Checklist &amp; Confidential Declaration</span>
                  </h2>
                  <p className="text-xs text-zinc-500 font-medium mt-0.5">
                    Review and answer all 11 mandatory verification checklist points as required by the Autonomous Examination Board.
                  </p>
                </div>

                {/* If both sets are allocated, provide direct Set A / Set B checklist switchers with live completion tags */}
                {activeAllowSetA && activeAllowSetB && (
                  <div className="inline-flex rounded-xl border border-zinc-300 p-1 bg-zinc-100 self-start sm:self-center">
                    <button
                      type="button"
                      onClick={() => setActiveSet("setA")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${activeSet === "setA" ? "bg-[#120c7a] text-white shadow-xs" : "text-zinc-700 hover:text-zinc-900"
                        }`}
                    >
                      <span>Set A Checklist</span>
                      {isChecklistCompleteA ? (
                        <span className="text-[10px] bg-emerald-500 text-white px-1.5 py-0.2 rounded-full font-bold">✓ Complete</span>
                      ) : (
                        <span className="text-[10px] bg-amber-200 text-amber-900 px-1.5 py-0.2 rounded-full font-bold">Pending</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSet("setB")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${activeSet === "setB" ? "bg-[#120c7a] text-white shadow-xs" : "text-zinc-700 hover:text-zinc-900"
                        }`}
                    >
                      <span>Set B Checklist</span>
                      {isChecklistCompleteB ? (
                        <span className="text-[10px] bg-emerald-500 text-white px-1.5 py-0.2 rounded-full font-bold">✓ Complete</span>
                      ) : (
                        <span className="text-[10px] bg-amber-200 text-amber-900 px-1.5 py-0.2 rounded-full font-bold">Pending</span>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Informative banner for dual-set inspection */}
              {activeAllowSetA && activeAllowSetB && (
                <div className={`p-3 rounded-xl border flex items-center justify-between text-xs font-medium ${activeSet === "setB" ? "bg-purple-50 border-purple-200 text-purple-950" : "bg-blue-50 border-blue-200 text-blue-950"
                  }`}>
                  <div className="flex items-center gap-2">
                    <span className="font-bold uppercase tracking-wider text-[11px] px-2.5 py-0.5 rounded-md bg-white border border-current shadow-2xs">
                      Active: Set {activeSet === "setB" ? "B" : "A"} Checklist
                    </span>
                    <span className="text-zinc-600 hidden sm:inline">
                      Each question paper set has its own independent 11-point verification criteria.
                    </span>
                  </div>
                  <span className="font-bold text-[11px]">
                    {activeSet === "setB"
                      ? (isChecklistCompleteB ? "✓ Set B Answered (11/11)" : "Pending answers for Set B")
                      : (isChecklistCompleteA ? "✓ Set A Answered (11/11)" : "Pending answers for Set A")}
                  </span>
                </div>
              )}

              {/* 11 Items Table */}
              <div className="border border-zinc-300 rounded-xl overflow-hidden overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-zinc-100 text-zinc-900 font-bold border-b border-zinc-300">
                      <th className="p-3 w-14 text-center">Sl.No.</th>
                      <th className="p-3">Description</th>
                      <th className="p-3 w-32 text-center">Status (Yes / No)</th>
                      <th className="p-3 w-48 sm:w-64">Comments</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {SCRUTINY_CHECKLIST_ITEMS.map((item) => {
                      const activeResponses = activeSet === "setB" ? checklistResponsesB : checklistResponsesA;
                      const currentItem = activeResponses[`item_${item.id}`] || { status: "", comments: "" };

                      return (
                        <tr key={item.id} className="hover:bg-slate-50/70">
                          <td className="p-3 text-center font-bold text-zinc-500 font-mono align-top">
                            {item.id}
                          </td>
                          <td className="p-3 font-semibold text-zinc-800 leading-relaxed align-top">
                            {item.text}
                          </td>
                          <td className="p-3 text-center align-top">
                            <div className="inline-flex rounded-lg border border-zinc-300 p-0.5 bg-zinc-100">
                              <button
                                type="button"
                                onClick={() => handleChecklistChange(item.id, "Yes", currentItem.comments || "Verified")}
                                className={`px-3 py-1 rounded text-xs font-black transition-all cursor-pointer ${currentItem.status === "Yes"
                                  ? "bg-emerald-600 text-white shadow-2xs"
                                  : "text-zinc-600 hover:text-zinc-900"
                                  }`}
                              >
                                Yes
                              </button>
                              <button
                                type="button"
                                onClick={() => handleChecklistChange(item.id, "No", currentItem.comments || "Review needed")}
                                className={`px-3 py-1 rounded text-xs font-black transition-all cursor-pointer ${currentItem.status === "No"
                                  ? "bg-rose-600 text-white shadow-2xs"
                                  : "text-zinc-600 hover:text-zinc-900"
                                  }`}
                              >
                                No
                              </button>
                            </div>
                          </td>
                          <td className="p-3 align-top">
                            <input
                              type="text"
                              value={currentItem.comments || ""}
                              onChange={(e) => handleChecklistChange(item.id, undefined, e.target.value)}
                              placeholder="Comments / Specific notes"
                              className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-zinc-300 focus:border-[#120c7a] bg-white font-medium"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Remarks / Observation */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-zinc-800">
                  Remarks / General Observation:
                </label>
                <textarea
                  rows={3}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="e.g. The question paper conforms well to syllabus units. High quality analytical questions provided."
                  className="w-full text-xs p-3 rounded-xl border border-zinc-300 focus:border-[#120c7a] focus:ring-1 focus:ring-[#120c7a]"
                />
              </div>

              {/* Declaration Box */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-zinc-300 space-y-3">
                <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wide">
                  Declaration of the Scrutiny Committee:
                </h4>
                <p className="text-xs text-zinc-700 italic leading-relaxed">
                  "{SCRUTINY_DECLARATION_TEXT}"
                </p>

                <label className="flex items-center gap-2 cursor-pointer select-none pt-2">
                  <input
                    type="checkbox"
                    checked={agreedDeclaration}
                    onChange={(e) => setAgreedDeclaration(e.target.checked)}
                    className="h-4 w-4 rounded text-indigo-600 border-zinc-300 focus:ring-indigo-500 cursor-pointer"
                  />
                  <span className="text-xs font-bold text-zinc-900">
                    I accept and certify the above declaration as an authorized member of the Scrutiny Committee.
                  </span>
                </label>
              </div>

              {/* Committee Member's Official Signature (Upload under 30KB to Cloud Storage) */}
              <div className="space-y-3 pt-3 border-t border-zinc-200 font-sans">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="text-xs font-black text-zinc-900 uppercase tracking-wide flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      <span>Committee Member's Official Signature</span>
                    </label>
                    <p className="text-[11px] text-zinc-500 font-medium">
                      Upload official signature image (Strictly under 30 KB, PNG/JPG). Securely stored in cloud examination archives.
                    </p>
                  </div>

                  {/* Mode Toggle: Upload (Primary) vs Draw */}
                  <div className="inline-flex rounded-lg border border-zinc-300 p-0.5 bg-zinc-100 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setSignatureMode("upload")}
                      className={`px-3 py-1 rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${signatureMode === "upload"
                        ? "bg-white text-[#120c7a] shadow-xs font-black"
                        : "text-zinc-600 hover:text-zinc-900"
                        }`}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Upload Signature (&lt; 30 KB)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSignatureMode("draw")}
                      className={`px-3 py-1 rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${signatureMode === "draw"
                        ? "bg-white text-[#120c7a] shadow-xs font-black"
                        : "text-zinc-600 hover:text-zinc-900"
                        }`}
                    >
                      <span>Draw Signature</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch p-4 bg-zinc-50 rounded-2xl border border-zinc-200">
                  {/* Left Column: Signature Placement Box */}
                  <div className="md:col-span-7 flex flex-col justify-center">
                    {signatureMode === "upload" ? (
                      <div>
                        {memberSignature ? (
                          /* Display Uploaded Signature in place */
                          <div className="border-2 border-emerald-300 rounded-xl bg-white p-4 flex flex-col items-center justify-center min-h-[120px] shadow-2xs">
                            <img
                              src={memberSignature}
                              alt="Committee Member Signature"
                              className="max-h-20 max-w-full object-contain"
                            />
                            <div className="mt-2.5 flex items-center gap-2">
                              <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                <span>Signature Placed &amp; Stored in Cloud</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setMemberSignature("")}
                                className="text-[11px] font-bold text-rose-600 hover:text-rose-800 flex items-center gap-1 cursor-pointer bg-rose-50 hover:bg-rose-100 px-2.5 py-0.5 rounded border border-rose-200 transition-all"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Remove / Re-upload</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          /* Upload Input & Dropzone */
                          <div className="border-2 border-dashed border-zinc-300 hover:border-indigo-500 rounded-xl bg-white p-5 flex flex-col items-center justify-center text-center transition-all">
                            <input
                              type="file"
                              id="scrutiny-sig-upload"
                              accept="image/png,image/jpeg,image/jpg,image/webp"
                              onChange={handleSignatureFileUpload}
                              disabled={uploadingSig}
                              className="hidden"
                            />
                            <label
                              htmlFor="scrutiny-sig-upload"
                              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-extrabold text-xs text-white cursor-pointer shadow-md transition-all ${uploadingSig
                                ? "bg-zinc-400 cursor-not-allowed"
                                : "bg-[#120c7a] hover:bg-[#0e0a60] active:scale-95"
                                }`}
                            >
                              {uploadingSig ? (
                                <>
                                  <RefreshCw className="h-4 w-4 animate-spin text-white" />
                                  <span>Uploading to Storage...</span>
                                </>
                              ) : (
                                <>
                                  <Upload className="h-4 w-4 text-white" />
                                  <span>Upload Signature Image</span>
                                </>
                              )}
                            </label>

                            <div className="mt-2.5 flex items-center gap-2 text-[11px]">
                              <span className="text-zinc-500 font-medium">PNG, JPG, or JPEG</span>
                              <span className="text-zinc-300">•</span>
                              <span className="text-amber-800 font-bold bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                Strict Limit: Under 30 KB
                              </span>
                            </div>
                            <p className="text-[10px] text-zinc-400 mt-1 italic">
                              The uploaded signature will be placed here and securely stored in cloud examination storage
                            </p>
                          </div>
                        )}
                      </div>
                    ) : (
                      /* Draw Mode */
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-zinc-500">Draw with mouse / stylus:</span>
                          <button
                            type="button"
                            onClick={clearSignature}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-800 flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Clear &amp; Re-draw</span>
                          </button>
                        </div>
                        <div className="w-full h-28 border-2 border-dashed border-zinc-300 rounded-xl bg-white relative overflow-hidden flex items-center justify-center cursor-crosshair">
                          <canvas
                            ref={sigCanvasRef}
                            width={400}
                            height={110}
                            onMouseDown={startDrawing}
                            onMouseMove={draw}
                            onMouseUp={endDrawing}
                            onMouseLeave={endDrawing}
                            onTouchStart={startDrawing}
                            onTouchMove={draw}
                            onTouchEnd={endDrawing}
                            className="w-full h-full"
                          />
                          {!memberSignature && (
                            <span className="absolute text-[11px] text-zinc-400 font-bold pointer-events-none select-none">
                              Sign inside box with mouse or touch/stylus
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Right Column: Signatory Credentials & Info */}
                  <div className="md:col-span-5 bg-white p-4 rounded-xl border border-zinc-200 text-xs space-y-2.5 flex flex-col justify-center">
                    <div className="border-b border-zinc-100 pb-2">
                      <span className="text-[10px] uppercase font-bold text-zinc-400 block tracking-wider">
                        Signatory Committee Member
                      </span>
                      <p className="font-extrabold text-zinc-900 text-sm mt-0.5">
                        {authenticatedMember.name}
                      </p>
                    </div>
                    <div className="space-y-1.5 text-zinc-600 text-xs">
                      <p>
                        <strong className="text-zinc-800">Affiliation:</strong>{" "}
                        {authenticatedMember.affiliation || authenticatedMember.department || "Examination Scrutiny Board"}
                      </p>
                      <p>
                        <strong className="text-zinc-800">Email:</strong>{" "}
                        <span className="font-mono text-zinc-700">{authenticatedMember.email}</span>
                      </p>
                      <p>
                        <strong className="text-zinc-800">Date:</strong>{" "}
                        <span>{new Date().toLocaleDateString("en-IN", { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Submission Readiness Checklist Strip */}
              <div className="p-4 rounded-xl border transition-all duration-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50 border-slate-200">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-700 mr-1 flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-indigo-700" />
                    <span>Submission Requirements:</span>
                  </span>

                  {/* Requirement 1: Questions Checked */}
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold border transition-all ${allQuestionsChecked
                      ? "bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs"
                      : "bg-amber-50 text-amber-900 border-amber-300"
                      }`}
                  >
                    {allQuestionsChecked ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Clock className="h-3.5 w-3.5 text-amber-600" />}
                    <span>
                      1. Questions Checked: {totalCompletedQuestions}/{totalRequiredQuestions}
                      {activeAllowSetA && activeAllowSetB && (
                        <span className="text-[10px] ml-1.5 opacity-80 font-mono">
                          (Set A: {checkedCountA}/{totalQuestionsA}, Set B: {checkedCountB}/{totalQuestionsB})
                        </span>
                      )}
                    </span>
                  </span>

                  {/* Requirement 2: Checklist & Declaration */}
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold border transition-all ${isChecklistVerified
                      ? "bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs"
                      : "bg-amber-50 text-amber-900 border-amber-300"
                      }`}
                  >
                    {isChecklistVerified ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Clock className="h-3.5 w-3.5 text-amber-600" />}
                    <span>
                      2. Checklist &amp; Declaration {isChecklistVerified ? "Verified ✓" : (!agreedDeclaration ? "(Accept Declaration)" : "(Review Checklist)")}
                    </span>
                  </span>

                  {/* Requirement 3: Signature Uploaded */}
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold border transition-all ${isSignatureUploaded
                      ? "bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs"
                      : "bg-amber-50 text-amber-900 border-amber-300"
                      }`}
                  >
                    {isSignatureUploaded ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Clock className="h-3.5 w-3.5 text-amber-600" />}
                    <span>3. Official Signature {isSignatureUploaded ? "Uploaded ✓" : "(Required < 30 KB)"}</span>
                  </span>
                </div>

                {canSubmit ? (
                  <span className="text-xs font-black text-emerald-700 bg-emerald-100/70 border border-emerald-300 px-3 py-1 rounded-lg flex items-center gap-1.5 animate-pulse">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span>All Verified — Submission Unlocked</span>
                  </span>
                ) : (
                  <span className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-slate-400" />
                    <span>Complete all 3 items to unlock COE submission</span>
                  </span>
                )}
              </div>

              {/* Action Submission Footer */}
              <div className="pt-4 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setActiveInspectionAssignment(null)}
                  className="px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-bold text-xs transition-all cursor-pointer"
                >
                  Back to Allocated Papers
                </button>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleSaveScrutiny(false)}
                    disabled={isSaving || isSubmitting}
                    className="px-4 py-2.5 rounded-xl bg-white border border-zinc-300 hover:bg-zinc-50 text-zinc-800 font-extrabold text-xs flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    <span>{isSaving ? "Saving Draft..." : "Save Draft"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSaveScrutiny(true)}
                    disabled={!canSubmit || isSaving || isSubmitting}
                    title={
                      !canSubmit
                        ? `Submission Locked: ${pendingSummary}`
                        : "Finalize and submit official scrutiny report to COE"
                    }
                    className={`px-6 py-2.5 rounded-xl font-black text-xs flex items-center gap-2 transition-all duration-200 ${canSubmit
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-md cursor-pointer ring-2 ring-emerald-400/50"
                      : "bg-zinc-200 text-zinc-400 border border-zinc-300 cursor-not-allowed shadow-none"
                      }`}
                  >
                    {canSubmit ? (
                      <Send className="h-4 w-4 text-white" />
                    ) : (
                      <Lock className="h-4 w-4 text-zinc-400" />
                    )}
                    <span>
                      {isSubmitting
                        ? "Submitting..."
                        : canSubmit
                          ? "Final Submit Scrutiny to COE"
                          : "Final Submit Scrutiny to COE (Locked)"}
                    </span>
                  </button>
                </div>
              </div>

            </div>

          </div>

          {/* Right Column: Docked Side-by-Side Reference Panel */}
          {editorRefPanel && (
            <aside className="w-full lg:w-[47%] xl:w-[46%] flex-1 min-w-0 sticky top-20 self-start z-20">
              <div className="bg-white border border-zinc-200 rounded-3xl p-3 sm:p-3.5 shadow-sm flex flex-col space-y-2.5 max-h-[calc(100vh-6rem)] overflow-hidden">

                {/* Panel Header: Tab Switcher & Full Editor Toggle */}
                <div className="flex items-center justify-between pb-2.5 border-b border-zinc-100 shrink-0 gap-2">
                  <div className="flex items-center bg-zinc-100 p-0.5 rounded-xl border border-zinc-200 text-xs font-bold gap-0.5">
                    {/* 1. Syllabus */}
                    <button
                      type="button"
                      onClick={() => setEditorRefPanel("syllabus")}
                      className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${editorRefPanel === "syllabus"
                          ? "bg-[#120c7a] text-white shadow-2xs font-black"
                          : "text-zinc-600 hover:text-zinc-900"
                        }`}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>Syllabus &amp; Outcomes</span>
                    </button>

                    {/* 2. Question Bank */}
                    <button
                      type="button"
                      onClick={() => setEditorRefPanel("qb")}
                      className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${editorRefPanel === "qb"
                          ? "bg-amber-600 text-white shadow-2xs font-black"
                          : "text-zinc-600 hover:text-zinc-900"
                        }`}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Question Bank</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditorRefPanel(null)}
                      className="px-2.5 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-600 hover:text-zinc-900 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                      title="Hide reference panel to expand Question Inspection (Full Editor)"
                    >
                      <span className="hidden sm:inline">Full Editor</span>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Course / Reference Badge */}
                <div className={`p-2.5 px-3 border rounded-xl text-xs font-bold flex items-center justify-between shrink-0 ${editorRefPanel === "syllabus"
                    ? "bg-blue-50/80 border-blue-200 text-[#120c7a]"
                    : "bg-amber-50/80 border-amber-200 text-amber-950"
                  }`}>
                  <span className="truncate">
                    {currentAss?.subjectCode || syllabusData?.subjectCode} — {currentAss?.subjectTitle || syllabusData?.subjectTitle}
                  </span>
                  <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md border shrink-0 ml-2 ${editorRefPanel === "syllabus"
                      ? "bg-blue-100/80 border-blue-300 text-[#120c7a]"
                      : "bg-amber-100/80 border-amber-300 text-amber-900"
                    }`}>
                    {editorRefPanel === "syllabus"
                      ? ((currentAss?.syllabusUrl || currentAss?.syllabusFileUrl) ? "Official PDF" : "Curriculum Units")
                      : ((currentAss?.qbUrl || currentAss?.qbFileUrl) ? "Official PDF" : "Question Bank")}
                  </span>
                </div>

                {/* Panel Content Viewer */}
                <div className="flex-1 min-h-[460px] max-h-[calc(100vh-14rem)] overflow-y-auto flex flex-col">
                  {editorRefPanel === "syllabus" ? (
                    (currentAss?.syllabusUrl || currentAss?.syllabusFileUrl || currentAss?.syllabusRawLink) ? (
                      <DocumentEmbedViewer
                        docUrl={currentAss.syllabusUrl || currentAss.syllabusFileUrl}
                        rawLink={currentAss.syllabusRawLink}
                        title={`${currentAss?.subjectCode || syllabusData?.subjectCode} - Course Syllabus`}
                        fileName={currentAss.syllabusFileName}
                        minHeight="calc(100vh - 16rem)"
                      />
                    ) : syllabusData ? (
                      <div className="space-y-3 flex-1 overflow-y-auto pr-1">
                        {syllabusData.units?.map((u, idx) => (
                          <div key={idx} className="p-3 rounded-xl bg-zinc-50 border border-zinc-200 space-y-1">
                            <span className="font-extrabold text-[#120c7a] text-xs block">
                              {u.title || `Unit ${u.unit || idx + 1}`}
                            </span>
                            <p className="text-zinc-600 text-xs leading-relaxed font-medium">
                              {u.topics}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="py-16 text-center text-zinc-400 text-xs font-semibold flex flex-col items-center justify-center gap-2">
                        <BookOpen className="h-8 w-8 text-zinc-300" />
                        <p>No syllabus document uploaded.</p>
                      </div>
                    )
                  ) : (
                    (currentAss?.qbUrl || currentAss?.qbFileUrl || currentAss?.qbRawLink) ? (
                      <DocumentEmbedViewer
                        docUrl={currentAss.qbUrl || currentAss.qbFileUrl}
                        rawLink={currentAss.qbRawLink}
                        title={`${currentAss?.subjectCode} - Official Question Bank`}
                        fileName={currentAss.qbFileName}
                        minHeight="calc(100vh - 16rem)"
                      />
                    ) : (
                      <div className="py-16 text-center text-zinc-400 text-xs font-semibold flex flex-col items-center justify-center gap-2">
                        <FileText className="h-8 w-8 text-zinc-300" />
                        <p>No Question Bank document linked for this assignment.</p>
                      </div>
                    )
                  )}
                </div>

              </div>
            </aside>
          )}

        </div>

      </main>

      {/* ========================================================================= */}
      {/* FLOATING SYLLABUS & OUTCOMES DRAWER */}
      {/* ========================================================================= */}
      {showSyllabusDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-zinc-900/60 backdrop-blur-xs">
          <div className="w-full max-w-xl lg:max-w-2xl bg-white border-l border-zinc-200 h-full p-5 shadow-2xl flex flex-col space-y-3.5 overflow-y-auto animate-in slide-in-from-right duration-300">
            <div className="flex items-center justify-between pb-3.5 border-b border-zinc-100 shrink-0">
              <div className="flex items-center gap-2 text-[#120c7a] font-black text-sm">
                <BookOpen className="h-5 w-5 text-[#120c7a]" />
                <span>Subject Syllabus &amp; Course Outcomes</span>
              </div>
              <button
                type="button"
                onClick={() => setShowSyllabusDrawer(false)}
                className="h-8 w-8 rounded-xl bg-zinc-100 text-zinc-500 hover:text-zinc-900 flex items-center justify-center cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-3 bg-blue-50 border border-blue-200/90 rounded-2xl text-xs font-bold text-[#120c7a] flex items-center justify-between shrink-0">
              <span>{currentAss?.subjectCode || syllabusData?.subjectCode} — {currentAss?.subjectTitle || syllabusData?.subjectTitle}</span>
              <span className="text-[10px] bg-blue-200/80 text-blue-900 font-extrabold px-2 py-0.5 rounded-md uppercase tracking-wider">
                {(currentAss?.syllabusUrl || currentAss?.syllabusFileUrl) ? "Official PDF" : "Curriculum Units"}
              </span>
            </div>

            {(currentAss?.syllabusUrl || currentAss?.syllabusFileUrl) ? (
              <DocumentEmbedViewer
                docUrl={currentAss.syllabusUrl || currentAss.syllabusFileUrl}
                rawLink={currentAss.syllabusRawLink}
                title={`${currentAss?.subjectCode} - Course Syllabus`}
                fileName={currentAss.syllabusFileName}
                minHeight="680px"
              />
            ) : syllabusData ? (
              <div className="space-y-4 flex-1 overflow-y-auto pr-1">
                {syllabusData.units?.map((u, idx) => (
                  <div key={idx} className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200 space-y-1.5">
                    <span className="font-extrabold text-[#120c7a] text-xs block">
                      {u.title || `Unit ${u.unit || idx + 1}`}
                    </span>
                    <p className="text-zinc-600 text-xs leading-relaxed font-medium">
                      {u.topics}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-20 text-center text-zinc-400 text-xs font-semibold flex flex-col items-center justify-center gap-2">
                <BookOpen className="h-10 w-10 text-zinc-300" />
                <p>No syllabus document or curriculum units registered for this subject code ({currentAss?.subjectCode}).</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* FLOATING QUESTION BANK DRAWER */}
      {/* ========================================================================= */}
      {showQbDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-zinc-900/60 backdrop-blur-xs">
          <div className="w-full max-w-xl lg:max-w-2xl bg-white border-l border-zinc-200 h-full p-5 shadow-2xl flex flex-col space-y-3.5 overflow-y-auto animate-in slide-in-from-right duration-300">
            <div className="flex items-center justify-between pb-3.5 border-b border-zinc-100 shrink-0">
              <div className="flex items-center gap-2 text-amber-900 font-black text-sm">
                <FileText className="h-5 w-5 text-amber-700" />
                <span>Question Bank Reference Document</span>
              </div>
              <button
                type="button"
                onClick={() => setShowQbDrawer(false)}
                className="h-8 w-8 rounded-xl bg-zinc-100 text-zinc-500 hover:text-zinc-900 flex items-center justify-center cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs font-bold text-amber-950 flex items-center justify-between shrink-0">
              <span>{currentAss?.subjectCode} — {currentAss?.subjectTitle}</span>
              <span className="text-[10px] bg-amber-200 text-amber-900 font-extrabold px-2 py-0.5 rounded-md uppercase tracking-wider">
                Question Bank
              </span>
            </div>

            {(currentAss?.qbUrl || currentAss?.qbFileUrl || currentAss?.qbRawLink) ? (
              <DocumentEmbedViewer
                docUrl={currentAss.qbUrl || currentAss.qbFileUrl}
                rawLink={currentAss.qbRawLink}
                title={`${currentAss?.subjectCode} - Official Question Bank`}
                fileName={currentAss.qbFileName}
                minHeight="680px"
              />
            ) : (
              <div className="py-20 text-center text-zinc-400 text-xs font-semibold flex flex-col items-center justify-center gap-2">
                <FileText className="h-10 w-10 text-zinc-300" />
                <p>No official Question Bank PDF uploaded for this course ({currentAss?.subjectCode}).</p>
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
}

