import { useState, useEffect, useMemo, Fragment } from "react";
import { useNavigate } from "react-router-dom";
import { db, auth } from "../../firebase";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp
} from "firebase/firestore";
import * as OTPAuth from "otpauth";
import QRCode from "qrcode";
import {
  Users, UserPlus, FileText, CheckCircle2, XCircle, X, Link as LinkIcon,
  Upload, Copy, Eye, Lock, FileCheck, Layers, BookOpen, AlertCircle,
  Trash2, RefreshCw, Search, ExternalLink, Sparkles, ArrowLeft, ArrowRight, Landmark, Plus, Edit3, Mail, Calendar,
  Shield, QrCode, Key, ShieldCheck, AlertTriangle, ChevronRight, Split,
  Package, Table as TableIcon, LineChart, BookMarked, Grid, FileCode2,
  FileCheck2, Share2, UserCheck, Download, Clock, Save, Printer, FileDown, CheckSquare, DollarSign,
  Globe, Building2
} from "lucide-react";
import Layout from "../../components/Layout";
import { uploadFile } from "../../utils/fileUpload";
import { getEmbeddableDocumentUrl } from "../../utils/documentEmbedUtils";
import AppointmentOrderCopyModal from "../../components/AppointmentOrderCopyModal";
import ScrutinyReportModal from "../../components/ScrutinyReportModal";
import { ScrutinyAcceptanceModal } from "../../components/ScrutinyAppointmentAndAcceptanceModal";
import ScrutinyRemunerationClaimModal from "../../components/ScrutinyRemunerationClaimModal";
import ScrutinyMasterReportModal from "../../components/ScrutinyMasterReportModal";
import SetterClaimReportModal from "../../components/SetterClaimReportModal";
import SetterClaimBillModal from "../../components/SetterClaimBillModal";
import { hasSetterClaimSubmitted } from "../../utils/setterClaimReportPdf";
import {
  generateDocx,
  mapPaperToDocxData,
  formatSemesterDisplay,
  resolveOfferingDepartment,
  resolveCommonToText,
  healCorruptedBase64Html
} from "../../utils/qpConverter";
import { typesetMath } from "../../utils/mathJaxUtils";
import {
  formatPermittedMaterialsNotice,
  getPermittedMaterialsList,
  hasAnyPermittedMaterial,
  formatMaterialsRequisitionText
} from "../../utils/permittedMaterialsUtils";

import { useDepartments } from "../../hooks/useDepartments";
import { useRegulations } from "../../hooks/useRegulations";
import { useBatches } from "../../hooks/useBatches";
import { formatProgrammeKey, matchRegulation, sanitizeKey, formatDepartmentDisplay } from "../../lib/utils";

const ROMAN_LABELS = ["i)", "ii)", "iii)", "iv)", "v)", "vi)", "vii)", "viii)"];
const getRomanLabel = (idx) => ROMAN_LABELS[idx] || `${idx + 1})`;
const ROMAN_NUMERALS = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];

export default function CoeDashboard() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("users"); // "users" | "patterns" | "assignment" | "submitted"

  // --------------------------------------------------------------------------
  // 2FA AUTHENTICATOR (TOTP) SECURITY GATE FOR COE DASHBOARD
  // --------------------------------------------------------------------------
  const [currentUser, setCurrentUser] = useState(() => auth.currentUser);
  const [is2FaVerified, setIs2FaVerified] = useState(false);
  const [loading2Fa, setLoading2Fa] = useState(true);
  const [user2FaSecret, setUser2FaSecret] = useState(null); // Base32 secret string if 2FA set up

  // Setup & Input States
  const [isSetupMode, setIsSetupMode] = useState(false);
  const [newSetupSecret, setNewSetupSecret] = useState("");
  const [qrCodeUrl, setQrCodeUrl] = useState("");
  const [totpInput, setTotpInput] = useState("");
  const [totpError, setTotpError] = useState("");
  const [verifyingTotp, setVerifyingTotp] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (usr) => {
      setCurrentUser(usr);
      if (usr) {
        checkUser2Fa(usr);
      } else {
        checkUser2Fa({ uid: "coe_master_user", email: "admin@ckcet.ac.in" });
      }
    });
    return () => unsubAuth();
  }, []);

  const checkUser2Fa = async (usr) => {
    setLoading2Fa(true);
    try {
      // Global Master 2FA Key doc ID: global_master_coe_2fa
      const masterDocRef = doc(db, "coe_2fa_secrets", "global_master_coe_2fa");
      const docSnap = await getDoc(masterDocRef);

      if (docSnap.exists() && docSnap.data()?.secret) {
        setUser2FaSecret(docSnap.data().secret);
        setIsSetupMode(false);
      } else {
        await initNew2FaSetup(usr);
      }
    } catch (err) {
      console.warn("2FA fetch note:", err?.message || err);
      await initNew2FaSetup(usr);
    } finally {
      setLoading2Fa(false);
    }
  };

  const initNew2FaSetup = async (usr) => {
    setIsSetupMode(true);
    const secretObj = new OTPAuth.Secret({ size: 20 });
    const b32Secret = secretObj.base32;
    setNewSetupSecret(b32Secret);

    const emailToUse = usr?.email || "coe.master@ckcet.ac.in";

    const totp = new OTPAuth.TOTP({
      issuer: "CKCET-COE",
      label: emailToUse,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: secretObj
    });

    const uri = totp.toString();
    try {
      const qrData = await QRCode.toDataURL(uri, {
        margin: 2,
        width: 240,
        color: { dark: "#120c7a", light: "#ffffff" }
      });
      setQrCodeUrl(qrData);
    } catch (qrErr) {
      console.error("QR generation error:", qrErr);
    }
  };

  const handleVerify2FaCode = async (e) => {
    e?.preventDefault();
    const cleanCode = String(totpInput || "").trim();
    if (!cleanCode || cleanCode.length < 6) {
      setTotpError("Please enter all 6 digits of the Authenticator passcode.");
      return;
    }

    setVerifyingTotp(true);
    setTotpError("");

    try {
      const activeEmail = (currentUser?.email || currentUserProfile?.email || auth.currentUser?.email || "").toLowerCase().trim();
      const masterEmail = (import.meta.env.VITE_MASTER_ADMIN_EMAIL || "cselab2022@gmail.com").toLowerCase().trim();
      const masterOtp = String(import.meta.env.VITE_COE_MASTER_OTP || "572701").trim();
      const isMasterAccount = activeEmail === masterEmail;

      // Master Account Verification via Dedicated Master OTP
      if (isMasterAccount && cleanCode === masterOtp) {
        if (isSetupMode && newSetupSecret) {
          try {
            await setDoc(doc(db, "coe_2fa_secrets", "global_master_coe_2fa"), {
              keyType: "global_master_coe_2fa",
              setupByEmail: activeEmail,
              setupByUid: currentUser?.uid || auth.currentUser?.uid || "coe_master_user",
              secret: newSetupSecret,
              isEnabled: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
            setUser2FaSecret(newSetupSecret);
            setIsSetupMode(false);
          } catch (e) {
            console.warn("Could not save 2FA secret:", e);
          }
        }
        setIs2FaVerified(true);
        setTotpInput("");
        return;
      }

      if (isSetupMode) {
        const totp = new OTPAuth.TOTP({
          issuer: "CKCET-COE",
          label: currentUser?.email || "coe.master@ckcet.ac.in",
          algorithm: "SHA1",
          digits: 6,
          period: 30,
          secret: OTPAuth.Secret.fromBase32(newSetupSecret)
        });

        const delta = totp.validate({ token: cleanCode, window: 1 });
        if (delta !== null) {
          // Save to Global Master 2FA Firestore document
          await setDoc(doc(db, "coe_2fa_secrets", "global_master_coe_2fa"), {
            keyType: "global_master_coe_2fa",
            setupByEmail: currentUser?.email || "admin@ckcet.ac.in",
            setupByUid: currentUser?.uid || "coe_master_user",
            secret: newSetupSecret,
            isEnabled: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });

          setUser2FaSecret(newSetupSecret);
          setIsSetupMode(false);
          setIs2FaVerified(true);
          setTotpInput("");
        } else {
          setTotpError("Invalid 6-digit code! Please check your Authenticator app (Google Authenticator / Authy / Microsoft Authenticator) and try again.");
        }
      } else {
        const totp = new OTPAuth.TOTP({
          issuer: "CKCET-COE",
          label: currentUser?.email || "coe.master@ckcet.ac.in",
          algorithm: "SHA1",
          digits: 6,
          period: 30,
          secret: OTPAuth.Secret.fromBase32(user2FaSecret)
        });

        const delta = totp.validate({ token: cleanCode, window: 1 });
        if (delta !== null) {
          setIs2FaVerified(true);
          setTotpInput("");
        } else {
          setTotpError("Invalid Authenticator Passcode! Please check your Authenticator app and enter the current 6-digit code.");
        }
      }
    } catch (err) {
      console.error("2FA Verification error:", err);
      setTotpError("Verification failed: " + (err?.message || "Invalid code"));
    } finally {
      setVerifyingTotp(false);
    }
  };

  // --------------------------------------------------------------------------
  // DYNAMIC HOOKS & METADATA (Matching IAScheduleCreation.jsx)
  // --------------------------------------------------------------------------
  const { departments: deptMap, durations } = useDepartments();
  const { getRegulationForBatch } = useRegulations();
  const { getActiveBatches } = useBatches(durations);

  const formatPublicAccessLink = (rawUrl, assignmentId) => {
    let targetId = assignmentId;
    if (!targetId && rawUrl) {
      const match = rawUrl.match(/assignmentId=([^&]+)/);
      if (match) targetId = match[1];
    }
    if (!targetId) return rawUrl || "";
    const baseUrl = (typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"))
      ? "https://zonesynapse-ckcet-obe.pages.dev"
      : (typeof window !== "undefined" ? window.location.origin : "https://zonesynapse-ckcet-obe.pages.dev");
    return `${baseUrl}/coe-setter-login?assignmentId=${targetId}`;
  };

  const programmes = useMemo(() => Object.keys(deptMap || {}), [deptMap]);

  // Tab 2 & 3 Filter States
  const [selectedProgramme, setSelectedProgramme] = useState("");
  const [assignBatch, setAssignBatch] = useState("2023-2027");
  const [assignSemester, setAssignSemester] = useState("");
  const [courseSearchQuery, setCourseSearchQuery] = useState("");

  const availableBatches = useMemo(() => {
    const set = new Set(["2021-2025", "2022-2026", "2023-2027", "2024-2028", "2025-2029"]);
    const progsToUse = selectedProgramme ? [selectedProgramme] : programmes;
    progsToUse.forEach(p => {
      getActiveBatches(p).forEach(b => set.add(b));
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [selectedProgramme, programmes, getActiveBatches]);

  // DYNAMIC ACADEMIC YEARS DERIVED FROM ACTIVE BATCHES (ZERO HARDCODING)
  const availableAcademicYears = useMemo(() => {
    const aySet = new Set();
    availableBatches.forEach(b => {
      const parts = String(b).split("-");
      if (parts.length === 2) {
        const start = parseInt(parts[0], 10);
        const end = parseInt(parts[1], 10);
        if (!isNaN(start) && !isNaN(end) && end > start) {
          for (let y = start; y < end; y++) {
            aySet.add(`${y}-${y + 1}`);
          }
        }
      }
    });
    if (aySet.size === 0) {
      const currentYear = new Date().getFullYear();
      for (let y = currentYear - 3; y <= currentYear + 3; y++) {
        aySet.add(`${y}-${y + 1}`);
      }
    }
    return Array.from(aySet).sort((a, b) => a.localeCompare(b));
  }, [availableBatches]);

  // --------------------------------------------------------------------------
  // EXAM SESSION / EVENT MANAGEMENT STATE & DYNAMIC FIRESTORE LISTENER
  // --------------------------------------------------------------------------
  const [examSessions, setExamSessions] = useState([]);
  const [selectedExamSession, setSelectedExamSession] = useState("");
  const [showAddSessionModal, setShowAddSessionModal] = useState(false);
  const [newSessionName, setNewSessionName] = useState("");
  const [newAcademicYear, setNewAcademicYear] = useState("");

  useEffect(() => {
    if (availableAcademicYears.length > 0 && !newAcademicYear) {
      setNewAcademicYear(availableAcademicYears[0]);
    }
  }, [availableAcademicYears, newAcademicYear]);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "coe_exam_sessions"), (snap) => {
      const list = [];
      snap.forEach((doc) => {
        list.push({ id: doc.id, ...doc.data() });
      });
      setExamSessions(list);
      if (list.length > 0) {
        setSelectedExamSession(prev => {
          if (prev && list.some(s => s.sessionName === prev)) return prev;
          const active = list.find(s => s.isCurrent) || list[0];
          return active ? active.sessionName : "";
        });
      } else {
        setSelectedExamSession("");
      }
    }, (err) => {
      console.warn("Firestore listener coe_exam_sessions error:", err);
      setExamSessions([]);
      setSelectedExamSession("");
    });
    return () => unsub();
  }, []);

  const formatExamSessionName = (prefix, academicYear) => {
    if (!prefix || !prefix.trim()) return "";
    const raw = prefix.trim();
    if (/\b20\d{2}\b/.test(raw)) {
      return raw; // Already has a year (e.g. "Nov. / Dec. 2026")
    }
    const ay = academicYear || (availableAcademicYears[0] || "2026-2027");
    const parts = ay.split("-");
    const startYear = parts[0] ? parts[0].trim() : "2026";
    const endYear = parts[1] ? parts[1].trim() : "2027";

    const lower = raw.toLowerCase();
    if (lower.includes("apr") || lower.includes("may") || lower.includes("even")) {
      return `${raw} ${endYear}`;
    } else {
      return `${raw} ${startYear}`;
    }
  };

  const handleCreateExamSession = async (e) => {
    e.preventDefault();
    if (!newSessionName.trim()) {
      alert("Please enter an Examination Session Name (e.g. 'Nov. / Dec.' or 'April / May').");
      return;
    }

    const rawName = newSessionName.trim();
    const selectedAY = newAcademicYear || (availableAcademicYears[0] || "2026-2027");
    const finalSessionName = formatExamSessionName(rawName, selectedAY);

    try {
      const sessionId = `coe_session_${Date.now()}`;
      const sessionData = {
        id: sessionId,
        sessionName: finalSessionName,
        rawPrefix: rawName,
        academicYear: selectedAY,
        isCurrent: true,
        createdAt: serverTimestamp()
      };

      // Mark other sessions as non-current in Firestore if needed
      for (const s of examSessions) {
        if (s.isCurrent) {
          try {
            await updateDoc(doc(db, "coe_exam_sessions", s.id), { isCurrent: false });
          } catch (err) {
            console.warn("Update prior session error:", err);
          }
        }
      }

      await setDoc(doc(db, "coe_exam_sessions", sessionId), sessionData);
      setSelectedExamSession(finalSessionName);
      setShowAddSessionModal(false);
      setNewSessionName("");
      alert(`Exam Session "${finalSessionName}" created and set as Active Session!`);
    } catch (err) {
      alert("Failed to create Exam Session: " + err.message);
    }
  };

  const handleDeleteExamSession = async (sessionObj) => {
    if (!sessionObj) return;
    if (window.confirm(`Are you sure you want to delete Exam Session "${sessionObj.sessionName}"?`)) {
      try {
        await deleteDoc(doc(db, "coe_exam_sessions", sessionObj.id));
        if (selectedExamSession === sessionObj.sessionName) {
          const remaining = examSessions.filter(s => s.id !== sessionObj.id);
          setSelectedExamSession(remaining.length > 0 ? remaining[0].sessionName : "");
        }
        alert(`Exam Session "${sessionObj.sessionName}" deleted successfully!`);
      } catch (err) {
        alert("Failed to delete exam session: " + err.message);
      }
    }
  };

  const handleSelectExamSession = async (newSessionName) => {
    setSelectedExamSession(newSessionName);
    if (!newSessionName) return;

    const selectedObj = examSessions.find(s => s.sessionName === newSessionName);
    if (!selectedObj) return;

    try {
      for (const s of examSessions) {
        const isTarget = s.id === selectedObj.id;
        if (Boolean(s.isCurrent) !== isTarget) {
          await updateDoc(doc(db, "coe_exam_sessions", s.id), { isCurrent: isTarget });
        }
      }
    } catch (err) {
      console.warn("Failed to update active exam session in Firestore:", err);
    }
  };

  // AUTO-SELECTED REGULATION BASED ON BATCH & PROGRAMME (READ-ONLY / DISABLED)
  const autoRegulation = useMemo(() => {
    if (!assignBatch) return "";
    const progKey = selectedProgramme ? formatProgrammeKey(selectedProgramme) : (programmes[0] ? formatProgrammeKey(programmes[0]) : "");
    const reg = getRegulationForBatch(progKey, assignBatch);
    return reg || "2021";
  }, [selectedProgramme, assignBatch, programmes, getRegulationForBatch]);

  // --------------------------------------------------------------------------
  // EXACT SUBJECT FETCHING LOGIC MATCHING IAScheduleCreation.jsx
  // --------------------------------------------------------------------------
  const [allSyllabusDocs, setAllSyllabusDocs] = useState([]);
  const [coConfigDocs, setCoConfigDocs] = useState([]);
  const [courseBankDocs, setCourseBankDocs] = useState([]);
  const [loadingSubjects, setLoadingSubjects] = useState(true);

  useEffect(() => {
    // 1. Listen to syllabus_data collection
    const unsubSyll = onSnapshot(collection(db, "syllabus_data"), (snap) => {
      const docs = [];
      snap.forEach(d => {
        const data = d.data() || {};
        docs.push({ id: d.id, data });
      });
      setAllSyllabusDocs(docs);
      setLoadingSubjects(false);
    }, () => setAllSyllabusDocs([]));

    // 2. Listen to co_configuration collection
    const unsubCO = onSnapshot(collection(db, "co_configuration"), (snap) => {
      const docs = [];
      snap.forEach(d => {
        const data = d.data() || {};
        if (data.subjectCode || data.courseCode) {
          docs.push({ id: d.id, ...data });
        }
      });
      setCoConfigDocs(docs);
    }, () => setCoConfigDocs([]));

    // 3. Listen to courses collection
    const unsubCourses = onSnapshot(collection(db, "courses"), (snap) => {
      const docs = [];
      snap.forEach(d => {
        const data = d.data() || {};
        if (data.code || data.subjectCode || data.courseCode) {
          docs.push({ id: d.id, ...data });
        }
      });
      setCourseBankDocs(docs);
    }, () => setCourseBankDocs([]));

    return () => {
      unsubSyll();
      unsubCO();
      unsubCourses();
    };
  }, []);

  // Compute Subjects matching selected Programme, Batch, Semester, and Auto Regulation
  // Handles course code space removal (e.g., GE 3751 -> GE3751) & Common subject detection across departments
  const fetchedSubjects = useMemo(() => {
    const byCode = {};
    const targetProgKey = selectedProgramme ? formatProgrammeKey(selectedProgramme) : "";
    const activeProgs = selectedProgramme ? [selectedProgramme] : programmes;

    // Helper to sanitize code: GE 3751 -> GE3751
    const cleanCode = (raw) => String(raw || "").replace(/\s+/g, "").toUpperCase();

    // 1. Process syllabus_data (IAScheduleCreation pattern)
    activeProgs.forEach(prog => {
      const pKey = formatProgrammeKey(prog);
      const regForProg = getRegulationForBatch(pKey, assignBatch) || autoRegulation;

      allSyllabusDocs.forEach(sDoc => {
        const docIdLower = sDoc.id.toLowerCase();
        // Check if doc matches programme and regulation
        const regMatches = !regForProg || matchRegulation(sDoc.id, regForProg) || docIdLower.includes(regForProg.toLowerCase());
        const progMatches = !targetProgKey || docIdLower.includes(targetProgKey.toLowerCase()) || docIdLower.includes(pKey.toLowerCase());

        if (regMatches || progMatches) {
          const sems = sDoc.data?.semesters || {};
          const docDept = sDoc.data?.department || sDoc.data?.dept || "CSE";

          Object.entries(sems).forEach(([semKey, subList]) => {
            if (assignSemester && String(semKey) !== String(assignSemester)) return;
            if (Array.isArray(subList)) {
              subList.forEach(sub => {
                if (!sub || sub.isNonOBE === true) return;
                const rawCode = String(sub.code || sub.subjectCode || sub.courseCode || "").trim();
                const code = cleanCode(rawCode);
                const name = String(sub.name || sub.subjectName || sub.courseName || sub.title || "").trim();
                if (!code) return;

                if (!byCode[code]) {
                  byCode[code] = {
                    id: `${code}_${sDoc.id}`,
                    code,
                    title: name || `Subject ${code}`,
                    department: docDept,
                    departments: [docDept],
                    regulation: regForProg,
                    batch: assignBatch,
                    semester: semKey
                  };
                } else {
                  if (name && (!byCode[code].title || byCode[code].title.startsWith("Subject"))) {
                    byCode[code].title = name;
                  }
                  if (docDept && !byCode[code].departments.includes(docDept)) {
                    byCode[code].departments.push(docDept);
                  }
                }
              });
            }
          });
        }
      });
    });

    // 2. Process co_configuration
    coConfigDocs.forEach(docData => {
      const rawCode = String(docData.subjectCode || docData.courseCode || "").trim();
      const code = cleanCode(rawCode);
      const title = String(docData.subjectTitle || docData.courseName || docData.subjectName || "").trim();
      const sem = String(docData.semester || "1");
      const docDept = docData.department || docData.dept || "CSE";

      if (code && !code.includes("_")) {
        if (assignSemester && sem !== String(assignSemester)) return;
        if (!byCode[code]) {
          byCode[code] = {
            id: docData.id,
            code,
            title: title || `Subject ${code}`,
            department: docDept,
            departments: [docDept],
            regulation: docData.regulation || autoRegulation,
            batch: docData.batchYear || docData.batch || assignBatch,
            semester: sem
          };
        } else {
          if (docDept && !byCode[code].departments.includes(docDept)) {
            byCode[code].departments.push(docDept);
          }
        }
      }
    });

    // 3. Process courses
    courseBankDocs.forEach(docData => {
      const rawCode = String(docData.code || docData.subjectCode || docData.courseCode || "").trim();
      const code = cleanCode(rawCode);
      const title = String(docData.name || docData.courseName || docData.title || "").trim();
      const sem = String(docData.semester || "1");
      const docDept = docData.dept || docData.department || "CSE";

      if (code) {
        if (assignSemester && sem !== String(assignSemester)) return;
        if (!byCode[code]) {
          byCode[code] = {
            id: docData.id,
            code,
            title: title || `Course ${code}`,
            department: docDept,
            departments: [docDept],
            regulation: autoRegulation,
            batch: assignBatch,
            semester: sem
          };
        } else {
          if (docDept && !byCode[code].departments.includes(docDept)) {
            byCode[code].departments.push(docDept);
          }
        }
      }
    });

    // Helper to get compact department short code (e.g. CSE, ECE, EEE, MECH, AI&DS)
    const getDeptShortCode = (deptStr) => {
      if (!deptStr) return "";
      const s = String(deptStr).toUpperCase();
      if (s.includes("COMPUTER SCIENCE") || s.includes("CSE")) return "CSE";
      if (s.includes("ARTIFICIAL INTELLIGENCE") || s.includes("AI") || s.includes("DATA SCIENCE")) return "AI&DS";
      if (s.includes("ELECTRONICS AND COMMUNICATION") || s.includes("ECE")) return "ECE";
      if (s.includes("ELECTRICAL AND ELECTRONICS") || s.includes("EEE")) return "EEE";
      if (s.includes("MECHANICAL") || s.includes("MECH")) return "MECH";
      if (s.includes("CIVIL")) return "CIVIL";
      if (s.includes("INFORMATION TECHNOLOGY") || s.includes("IT")) return "IT";
      if (s.includes("BIOMEDICAL") || s.includes("BME")) return "BME";
      if (s.includes("AGRICULTURAL") || s.includes("AGRI")) return "AGRI";
      if (s.includes("CHEMICAL") || s.includes("CHEM")) return "CHEM";
      const formatted = formatDepartmentDisplay(deptStr);
      return formatted.replace(/^(B\.E\.|B\.Tech\.|M\.E\.|M\.Tech\.)\s*/i, "").trim() || String(deptStr);
    };

    // Format common subjects & department lists
    const subjectList = Object.values(byCode).map(s => {
      const depts = s.departments.filter(Boolean);
      const isCommon = depts.length > 1 || depts.includes("Overall") || s.department === "Overall";

      const shortDepts = Array.from(new Set(depts.map(getDeptShortCode))).filter(Boolean);
      const deptDisplay = isCommon
        ? (shortDepts.length > 0 ? `COMMON (${shortDepts.join(", ")})` : "COMMON (All Depts)")
        : formatDepartmentDisplay(depts[0] || s.department || "CSE");

      return {
        ...s,
        departments: depts,
        shortDepts,
        isCommon,
        deptDisplay
      };
    });

    // Sort: Common subjects first, then alphabetically by code
    return subjectList.sort((a, b) => {
      if (a.isCommon && !b.isCommon) return -1;
      if (!a.isCommon && b.isCommon) return 1;
      return a.code.localeCompare(b.code);
    });
  }, [allSyllabusDocs, coConfigDocs, courseBankDocs, selectedProgramme, programmes, assignBatch, assignSemester, autoRegulation, getRegulationForBatch]);

  // LIVE SEARCH FILTERED SUBJECTS
  const filteredSubjects = useMemo(() => {
    if (!courseSearchQuery.trim()) return fetchedSubjects;
    const q = courseSearchQuery.toLowerCase().replace(/\s+/g, "").trim();
    return fetchedSubjects.filter(s =>
      s.code.toLowerCase().replace(/\s+/g, "").includes(q) ||
      s.title.toLowerCase().includes(q) ||
      s.department.toLowerCase().includes(q) ||
      s.deptDisplay.toLowerCase().includes(q) ||
      s.departments.some(d => d.toLowerCase().includes(q))
    );
  }, [fetchedSubjects, courseSearchQuery]);

  // --------------------------------------------------------------------------
  // TAB 1: USER MANAGEMENT (EXTERNAL QUESTION PAPER SETTERS)
  // --------------------------------------------------------------------------
  const [setters, setSetters] = useState([]);
  const [loadingSetters, setLoadingSetters] = useState(true);
  const [setterSearch, setSetterSearch] = useState("");

  const [newSetterName, setNewSetterName] = useState("");
  const [newSetterCollege, setNewSetterCollege] = useState("");
  const [newSetterEmail, setNewSetterEmail] = useState("");
  const [newSetterPassword, setNewSetterPassword] = useState("");
  const [creatingSetter, setCreatingSetter] = useState(false);
  const [setterFeedback, setSetterFeedback] = useState({ type: "", message: "" });

  const generatePassword = () => {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@#$";
    let pwd = "";
    for (let i = 0; i < 10; i++) {
      pwd += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setNewSetterPassword(pwd);
  };

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "coe_external_setters"), (snap) => {
      const list = [];
      snap.forEach((doc) => {
        list.push({ id: doc.id, ...doc.data() });
      });
      setSetters(list);
      setLoadingSetters(false);
    });
    return () => unsub();
  }, []);

  const handleCreateSetter = async (e) => {
    e.preventDefault();
    if (!newSetterName.trim() || !newSetterCollege.trim() || !newSetterEmail.trim()) {
      setSetterFeedback({ type: "error", message: "Please fill in Setter Name, College Name, and Email." });
      return;
    }

    const pwdToSave = newSetterPassword.trim() || Math.random().toString(36).slice(-8) + "A1!";

    setCreatingSetter(true);
    setSetterFeedback({ type: "", message: "" });
    try {
      const setterId = "setter_" + Date.now();
      await setDoc(doc(db, "coe_external_setters", setterId), {
        name: newSetterName.trim(),
        collegeName: newSetterCollege.trim(),
        email: newSetterEmail.trim().toLowerCase(),
        password: pwdToSave,
        status: "active",
        createdAt: serverTimestamp(),
      });

      setSetterFeedback({
        type: "success",
        message: `External Setter ${newSetterName} created successfully with password: ${pwdToSave}`
      });

      setNewSetterName("");
      setNewSetterCollege("");
      setNewSetterEmail("");
      setNewSetterPassword("");
    } catch (err) {
      console.error("Error creating external setter:", err);
      setSetterFeedback({ type: "error", message: "Failed to create setter: " + err.message });
    } finally {
      setCreatingSetter(false);
    }
  };

  const handleToggleSetterStatus = async (setter) => {
    const newStatus = setter.status === "active" ? "disabled" : "active";
    try {
      await updateDoc(doc(db, "coe_external_setters", setter.id), {
        status: newStatus,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      alert("Failed to update status: " + err.message);
    }
  };

  const handleDeleteSetter = async (setterId) => {
    if (!window.confirm("Are you sure you want to delete this external setter?")) return;
    try {
      await deleteDoc(doc(db, "coe_external_setters", setterId));
    } catch (err) {
      alert("Failed to delete setter: " + err.message);
    }
  };

  const filteredSetters = useMemo(() => {
    return setters.filter(s =>
      s.name?.toLowerCase().includes(setterSearch.toLowerCase()) ||
      s.collegeName?.toLowerCase().includes(setterSearch.toLowerCase()) ||
      s.email?.toLowerCase().includes(setterSearch.toLowerCase())
    );
  }, [setters, setterSearch]);

  // --------------------------------------------------------------------------
  // TAB 2: ESE QUESTION PATTERN MANAGEMENT (DYNAMIC SECTIONS / PARTS)
  // --------------------------------------------------------------------------
  const [patterns, setPatterns] = useState([]);
  const [coursePatternMap, setCoursePatternMap] = useState({});
  const [loadingPatterns, setLoadingPatterns] = useState(true);

  // Dynamic Pattern Creator Form State
  const [newPatternTitle, setNewPatternTitle] = useState("");
  const [newPatternDuration, setNewPatternDuration] = useState("3 Hours");

  const buildDefaultQuestionConfig = (count, marksPerQ) => {
    return Array.from({ length: Math.max(1, Number(count) || 1) }, (_, i) => ({
      qIndex: i + 1,
      co: `CO${(i % 5) + 1}`,
      marks: Number(marksPerQ || 2)
    }));
  };

  const [newPatternSections, setNewPatternSections] = useState([
    {
      id: "part_a",
      name: "Part A",
      count: 10,
      marksPerQ: 2,
      choiceType: "compulsory",
      allowSubparts: false, // Part A 2-mark short questions do not allow sub-parts
      instructions: "Answer ALL Questions (10 x 2 = 20 Marks)",
      questionConfig: [
        { qIndex: 1, co: "CO1", marks: 2 },
        { qIndex: 2, co: "CO1", marks: 2 },
        { qIndex: 3, co: "CO2", marks: 2 },
        { qIndex: 4, co: "CO2", marks: 2 },
        { qIndex: 5, co: "CO3", marks: 2 },
        { qIndex: 6, co: "CO3", marks: 2 },
        { qIndex: 7, co: "CO4", marks: 2 },
        { qIndex: 8, co: "CO4", marks: 2 },
        { qIndex: 9, co: "CO5", marks: 2 },
        { qIndex: 10, co: "CO5", marks: 2 }
      ]
    },
    {
      id: "part_b",
      name: "Part B",
      count: 5,
      marksPerQ: 13,
      choiceType: "either_or",
      allowSubparts: true, // Part B 13/16-mark essay questions allow sub-parts
      instructions: "Answer ALL Questions (Either OR Choice) (5 x 13 = 65 Marks)",
      questionConfig: [
        { qIndex: 1, co: "CO1", marks: 13 },
        { qIndex: 2, co: "CO2", marks: 13 },
        { qIndex: 3, co: "CO3", marks: 13 },
        { qIndex: 4, co: "CO4", marks: 13 },
        { qIndex: 5, co: "CO5", marks: 13 }
      ]
    }
  ]);

  const [savingPattern, setSavingPattern] = useState(false);
  const [viewPatternDetailsModal, setViewPatternDetailsModal] = useState(null);

  // Multi-course assignment state
  const [selectedPatternForAssign, setSelectedPatternForAssign] = useState("");
  const [selectedCoursesToAssign, setSelectedCoursesToAssign] = useState([]);
  const [assigningPatternToCourses, setAssigningPatternToCourses] = useState(false);

  const calculatedTotalMarks = useMemo(() => {
    return newPatternSections.reduce((sum, sec) => {
      if (Array.isArray(sec.questionConfig) && sec.questionConfig.length > 0) {
        return sum + sec.questionConfig.reduce((qSum, q) => qSum + (Number(q.marks) || 0), 0);
      }
      return sum + ((sec.count || 0) * (sec.marksPerQ || 0));
    }, 0);
  }, [newPatternSections]);

  const mappedSubjectsForPattern = useMemo(() => {
    if (!viewPatternDetailsModal) return [];
    const targetId = viewPatternDetailsModal.id;
    const mappedCodes = Object.entries(coursePatternMap)
      .filter(([_, patternId]) => patternId === targetId)
      .map(([code]) => code);
    return fetchedSubjects.filter(s => mappedCodes.includes(s.code));
  }, [viewPatternDetailsModal, coursePatternMap, fetchedSubjects]);

  const handleDeletePattern = async (patternId) => {
    if (!window.confirm("Are you sure you want to delete this question paper pattern?")) return;
    try {
      await deleteDoc(doc(db, "coe_patterns", patternId));
      alert("Pattern deleted successfully.");
      if (viewPatternDetailsModal?.id === patternId) {
        setViewPatternDetailsModal(null);
      }
    } catch (err) {
      alert("Failed to delete pattern: " + err.message);
    }
  };

  useEffect(() => {
    const unsubP = onSnapshot(collection(db, "coe_patterns"), (snap) => {
      const list = [];
      snap.forEach((doc) => {
        list.push({ id: doc.id, ...doc.data() });
      });
      setPatterns(list);
    });

    const unsubM = onSnapshot(collection(db, "coe_course_patterns"), (snap) => {
      const map = {};
      snap.forEach((doc) => {
        const data = doc.data();
        if (data.subjectCode && data.patternId && (!data.examSession || data.examSession === selectedExamSession)) {
          map[data.subjectCode] = data.patternId;
        }
      });
      setCoursePatternMap(map);
      setLoadingPatterns(false);
    });

    return () => {
      unsubP();
      unsubM();
    };
  }, [selectedExamSession]);

  const filteredPatterns = useMemo(() => {
    if (!selectedExamSession) return patterns;
    return patterns.filter(p => !p.examSession || p.examSession === selectedExamSession);
  }, [patterns, selectedExamSession]);

  const handleSectionCountChange = (secIdx, newCount) => {
    const countNum = Math.max(1, Number(newCount) || 1);
    const updated = [...newPatternSections];
    const sec = { ...updated[secIdx] };
    sec.count = countNum;

    // Resync questionConfig array length
    const existingConfig = sec.questionConfig || [];
    const newConfig = Array.from({ length: countNum }, (_, i) => {
      if (existingConfig[i]) {
        return { ...existingConfig[i], qIndex: i + 1 };
      }
      return {
        qIndex: i + 1,
        co: `CO${(i % 5) + 1}`,
        marks: Number(sec.marksPerQ || 2)
      };
    });
    sec.questionConfig = newConfig;
    updated[secIdx] = sec;
    setNewPatternSections(updated);
  };

  const handleSectionMarksPerQChange = (secIdx, newMarks) => {
    const marksNum = Math.max(1, Number(newMarks) || 1);
    const updated = [...newPatternSections];
    const sec = { ...updated[secIdx] };
    sec.marksPerQ = marksNum;

    const existingConfig = sec.questionConfig || buildDefaultQuestionConfig(sec.count, marksNum);
    sec.questionConfig = existingConfig.map(q => ({
      ...q,
      marks: marksNum
    }));
    updated[secIdx] = sec;
    setNewPatternSections(updated);
  };

  const handleUpdateQuestionInPattern = (secIdx, qIdx, field, val) => {
    const updated = [...newPatternSections];
    const sec = { ...updated[secIdx] };
    const config = [...(sec.questionConfig || buildDefaultQuestionConfig(sec.count, sec.marksPerQ))];
    config[qIdx] = {
      ...config[qIdx],
      [field]: field === "marks" ? Number(val) : val
    };
    sec.questionConfig = config;
    updated[secIdx] = sec;
    setNewPatternSections(updated);
  };

  const handleAutoDistributeCos = (secIdx) => {
    const updated = [...newPatternSections];
    const sec = { ...updated[secIdx] };
    const count = Number(sec.count) || 1;
    sec.questionConfig = Array.from({ length: count }, (_, i) => ({
      qIndex: i + 1,
      co: `CO${(i % 5) + 1}`,
      marks: sec.questionConfig?.[i]?.marks ?? (sec.marksPerQ || 2)
    }));
    updated[secIdx] = sec;
    setNewPatternSections(updated);
  };

  const handleAddSection = () => {
    const nextChar = String.fromCharCode(65 + newPatternSections.length);
    const secId = `part_${nextChar.toLowerCase()}`;
    const secName = `Part ${nextChar}`;
    const count = 5;
    const marksPerQ = 10;

    setNewPatternSections([
      ...newPatternSections,
      {
        id: secId,
        name: secName,
        count,
        marksPerQ,
        choiceType: "either_or",
        allowSubparts: true,
        instructions: `Answer ALL Questions in ${secName}`,
        questionConfig: buildDefaultQuestionConfig(count, marksPerQ)
      }
    ]);
  };

  const handleRemoveSection = (indexToRemove) => {
    if (newPatternSections.length <= 1) {
      alert("At least one section / part is required in the pattern.");
      return;
    }
    setNewPatternSections(newPatternSections.filter((_, idx) => idx !== indexToRemove));
  };

  const [editingPatternId, setEditingPatternId] = useState(null);

  const handleEditPattern = (pattern) => {
    setEditingPatternId(pattern.id);
    setNewPatternTitle(pattern.title || "");
    setNewPatternDuration(pattern.duration || "3 Hours");
    const formattedSections = (pattern.sections || []).map((sec, secIdx) => {
      const count = Number(sec.count) || 5;
      const marksPerQ = Number(sec.marksPerQ) || 2;
      return {
        ...sec,
        allowSubparts: sec.allowSubparts !== undefined ? Boolean(sec.allowSubparts) : (marksPerQ >= 10),
        questionConfig: Array.isArray(sec.questionConfig) && sec.questionConfig.length === count
          ? sec.questionConfig
          : buildDefaultQuestionConfig(count, marksPerQ)
      };
    });
    setNewPatternSections(formattedSections);
    setViewPatternDetailsModal(null);
    setActiveTab("patterns");
    window.scrollTo({ top: 300, behavior: "smooth" });
  };

  const handleCancelEditPattern = () => {
    setEditingPatternId(null);
    setNewPatternTitle("");
    setNewPatternDuration("3 Hours");
    setNewPatternSections([
      {
        id: "part_a",
        name: "Part A",
        count: 10,
        marksPerQ: 2,
        choiceType: "compulsory",
        allowSubparts: false,
        instructions: "Answer ALL Questions (10 x 2 = 20 Marks)",
        questionConfig: buildDefaultQuestionConfig(10, 2)
      },
      {
        id: "part_b",
        name: "Part B",
        count: 5,
        marksPerQ: 13,
        choiceType: "either_or",
        allowSubparts: true,
        instructions: "Answer ALL Questions (Either OR Choice) (5 x 13 = 65 Marks)",
        questionConfig: buildDefaultQuestionConfig(5, 13)
      }
    ]);
  };

  const handleCreatePattern = async (e) => {
    e.preventDefault();
    if (!newPatternTitle.trim()) {
      alert("Pattern title is required.");
      return;
    }
    if (newPatternSections.length === 0) {
      alert("Please add at least one question section to the pattern.");
      return;
    }

    setSavingPattern(true);
    try {
      const patternId = editingPatternId || ("pattern_" + Date.now());
      const patternData = {
        title: newPatternTitle.trim(),
        duration: newPatternDuration,
        totalMarks: Number(calculatedTotalMarks),
        sections: newPatternSections.map((sec, sIdx) => {
          const count = Number(sec.count) || 1;
          const marksPerQ = Number(sec.marksPerQ) || 2;
          const config = Array.isArray(sec.questionConfig) && sec.questionConfig.length === count
            ? sec.questionConfig
            : buildDefaultQuestionConfig(count, marksPerQ);

          return {
            id: sec.id || `section_${sIdx}`,
            name: sec.name || `Part ${String.fromCharCode(65 + sIdx)}`,
            count,
            marksPerQ,
            choiceType: sec.choiceType || "compulsory",
            allowSubparts: sec.allowSubparts !== undefined ? Boolean(sec.allowSubparts) : (marksPerQ >= 10),
            instructions: sec.instructions || `Answer ALL Questions in ${sec.name || 'Section'}`,
            questionConfig: config.map((qc, i) => ({
              qIndex: i + 1,
              co: qc.co || `CO${(i % 5) + 1}`,
              marks: Number(qc.marks) || marksPerQ
            }))
          };
        }),
        examSession: selectedExamSession,
        updatedAt: serverTimestamp(),
        ...(editingPatternId ? {} : { createdAt: serverTimestamp() })
      };

      await setDoc(doc(db, "coe_patterns", patternId), patternData, { merge: true });

      alert(editingPatternId ? "Question Paper Pattern updated successfully!" : "Question Paper Pattern created successfully!");
      handleCancelEditPattern();
    } catch (err) {
      alert("Error saving pattern: " + err.message);
    } finally {
      setSavingPattern(false);
    }
  };

  const handleAssignPatternToSelectedCourses = async () => {
    if (!selectedPatternForAssign) {
      alert("Please select a Question Paper Pattern first.");
      return;
    }
    if (selectedCoursesToAssign.length === 0) {
      alert("Please select at least one course to assign this pattern.");
      return;
    }

    setAssigningPatternToCourses(true);
    try {
      const sanitizeKey = (str) => String(str || "").replace(/[^a-zA-Z0-9_-]/g, "_");
      const promises = selectedCoursesToAssign.map(courseCode => {
        const mapDocId = `map_${sanitizeKey(selectedExamSession)}_${sanitizeKey(assignBatch)}_${sanitizeKey(autoRegulation)}_${sanitizeKey(courseCode)}`;
        return setDoc(doc(db, "coe_course_patterns", mapDocId), {
          examSession: selectedExamSession,
          batch: assignBatch,
          regulation: autoRegulation,
          subjectCode: courseCode,
          patternId: selectedPatternForAssign,
          updatedAt: serverTimestamp()
        });
      });

      await Promise.all(promises);
      alert(`Pattern assigned successfully to ${selectedCoursesToAssign.length} course(s)!`);
      setSelectedCoursesToAssign([]);
    } catch (err) {
      alert("Error assigning pattern to courses: " + err.message);
    } finally {
      setAssigningPatternToCourses(false);
    }
  };

  // --------------------------------------------------------------------------
  // TAB 3: SETTER SUBJECT ASSIGNMENT & ORDER COPY LINK GENERATION
  // --------------------------------------------------------------------------
  const [assSubjectCode, setAssSubjectCode] = useState("");
  const [assSetterId, setAssSetterId] = useState("");

  // Order Copy Upload (<= 30 KB)
  const [orderFile, setOrderFile] = useState(null);
  const [orderFileBase64, setOrderFileBase64] = useState("");
  const [orderFileSizeKb, setOrderFileSizeKb] = useState(0);
  const [orderSizeError, setOrderSizeError] = useState("");
  const [uploadingOrder, setUploadingOrder] = useState(false);

  // Number of Question Paper Sets: 1 or 2
  const [assNumSets, setAssNumSets] = useState(1);
  // Submission Deadline Date (defaults to 10 days from today)
  const [assDeadline, setAssDeadline] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 10);
    return d.toISOString().split("T")[0];
  });
  const [previewOrderAssignment, setPreviewOrderAssignment] = useState(null);
  const [creatingAssignment, setCreatingAssignment] = useState(false);
  const [reviewActiveSet, setReviewActiveSet] = useState("setA");

  // Signatory & Digital Signature State (Captures active user signature)
  const [currentUserProfile, setCurrentUserProfile] = useState(null);
  const [activeCoeSignature, setActiveCoeSignature] = useState("");
  const [activeCoeSignatureBase64, setActiveCoeSignatureBase64] = useState("");
  const [activeSignatoryName, setActiveSignatoryName] = useState("Dr. N. Kamalakannan");
  const [activeSignatoryTitle, setActiveSignatoryTitle] = useState("Controller of Examinations");

  // Pre-cache signature as Base64 so generated assignment documents contain zero-CORS Base64 data
  useEffect(() => {
    if (!activeCoeSignature) {
      setActiveCoeSignatureBase64("");
      return;
    }
    if (activeCoeSignature.startsWith("data:")) {
      setActiveCoeSignatureBase64(activeCoeSignature);
      return;
    }
    let isMounted = true;
    (async () => {
      try {
        const corsProxyUrl = `https://wsrv.nl/?url=${encodeURIComponent(activeCoeSignature)}&output=png`;
        const resp = await fetch(corsProxyUrl);
        if (resp.ok) {
          const blob = await resp.blob();
          const reader = new FileReader();
          reader.onload = () => {
            if (isMounted && reader.result) {
              setActiveCoeSignatureBase64(reader.result);
            }
          };
          reader.readAsDataURL(blob);
        }
      } catch (e) {
        // Fallback silently
      }
    })();
    return () => { isMounted = false; };
  }, [activeCoeSignature]);

  // Automatically fetch signatory details & digital signature directly from active user profile
  useEffect(() => {
    let unsubUser = null;
    let unsubCoe = null;

    try {
      if (currentUser?.uid) {
        unsubUser = onSnapshot(doc(db, "users", currentUser.uid), (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            setCurrentUserProfile(data);
            const profileSig = data.signatureUrl || data.signature || data.coeSignatureUrl || "";
            if (profileSig) {
              setActiveCoeSignature(profileSig);
            }
            if (data.displayName || data.name) {
              setActiveSignatoryName(data.displayName || data.name);
            }
            if (data.designation) {
              setActiveSignatoryTitle(data.designation);
            }
          }
        }, (err) => console.warn("User profile listener:", err));
      }

      // Secondary institutional fallback if user profile hasn't loaded
      unsubCoe = onSnapshot(doc(db, "coe_settings", "official_signature"), (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          if (d.signatureUrl) {
            setActiveCoeSignature(prev => prev || d.signatureUrl);
          }
          if (d.signatoryName) {
            setActiveSignatoryName(prev => (prev === "Dr. N. Kamalakannan" ? d.signatoryName : prev));
          }
          if (d.signatoryTitle) {
            setActiveSignatoryTitle(prev => (prev === "Controller of Examinations" ? d.signatoryTitle : prev));
          }
        }
      }, (err) => console.warn("COE signature listener:", err));
    } catch (e) {
      console.warn("Sig listener init error:", e);
    }

    return () => {
      if (unsubUser) unsubUser();
      if (unsubCoe) unsubCoe();
    };
  }, [currentUser]);

  // Question Bank OneDrive / Cloud Share Link
  const [qbLink, setQbLink] = useState("");

  // Syllabus OneDrive / Cloud Share Link
  const [syllabusLink, setSyllabusLink] = useState("");

  // Link Generation Result
  const [generatedAssignment, setGeneratedAssignment] = useState(null);

  // TAB 3 SUBJECTS FILTER: Show ONLY subjects that have an assigned ESE pattern
  const mappedSubjectsForTab3 = useMemo(() => {
    return filteredSubjects.filter(s => {
      const patternId = coursePatternMap[s.code];
      return Boolean(patternId && patterns.some(p => p.id === patternId));
    });
  }, [filteredSubjects, coursePatternMap, patterns]);

  const selectedSubjectObj = useMemo(() => {
    return mappedSubjectsForTab3.find(s => s.code === assSubjectCode || s.id === assSubjectCode);
  }, [mappedSubjectsForTab3, assSubjectCode]);

  const currentSubjectPatternId = useMemo(() => {
    return coursePatternMap[assSubjectCode];
  }, [coursePatternMap, assSubjectCode]);

  const currentSubjectPatternObj = useMemo(() => {
    return patterns.find(p => p.id === currentSubjectPatternId);
  }, [patterns, currentSubjectPatternId]);

  const handleGenerateAssignmentLink = async () => {
    if (!assSubjectCode) {
      alert("Please select a Course / Subject.");
      return;
    }
    if (!currentSubjectPatternId) {
      alert("Cannot assign setter! Please assign an ESE Question Pattern to this subject first under 'Question Patterns' tab.");
      return;
    }
    if (!assSetterId) {
      alert("Please select an External Question Paper Setter.");
      return;
    }

    const setterObj = setters.find(s => s.id === assSetterId);
    if (!setterObj) {
      alert("Selected setter record not found.");
      return;
    }

    setCreatingAssignment(true);
    try {
      const assignmentId = `coe_assign_${Date.now()}`;
      const numSetsToAssign = Number(assNumSets) || 1;

      const processedQbUrl = qbLink.trim() ? getEmbeddableDocumentUrl(qbLink.trim()) : null;
      const processedSyllabusUrl = syllabusLink.trim() ? getEmbeddableDocumentUrl(syllabusLink.trim()) : null;

      const baseUrl = (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
        ? "https://zonesynapse-ckcet-obe.pages.dev"
        : window.location.origin;
      const generatedUrl = `${baseUrl}/coe-setter-login?assignmentId=${assignmentId}`;

      const degreeToUse = selectedSubjectObj?.programme?.includes("M.E.") ? "M.E." : selectedSubjectObj?.programme?.includes("MBA") ? "MBA" : "B.E.";
      const programmeToUse = selectedSubjectObj?.programme || (selectedProgramme !== "ALL" ? selectedProgramme : "B.E.");
      const regulationToUse = autoRegulation || selectedSubjectObj?.regulation || "AU - R2021";
      const semesterToUse = assignSemester !== "ALL" ? assignSemester : (selectedSubjectObj?.semester || "III");
      const durationToUse = currentSubjectPatternObj?.duration || "3 Hrs";
      const maxMarksToUse = currentSubjectPatternObj?.totalMarks || 100;

      const activeSignatureToEmbed = activeCoeSignature || currentUserProfile?.signatureUrl || "";
      const finalSignatoryName = activeSignatoryName || currentUserProfile?.displayName || currentUserProfile?.name || "Dr. N. Kamalakannan";
      const finalSignatoryTitle = "Controller of Examinations";
      const finalSignatoryContact = currentUserProfile?.phone || "94884 93434";

      // Resolve full department name or COMMON (Dept1, Dept2, ...) list
      const isCommonSubject = Boolean(
        selectedSubjectObj?.isCommon ||
        (selectedSubjectObj?.departments && selectedSubjectObj.departments.length > 1) ||
        selectedSubjectObj?.deptDisplay?.startsWith("COMMON")
      );
      const deptToUse = selectedSubjectObj?.deptDisplay ||
        (isCommonSubject && selectedSubjectObj?.shortDepts?.length
          ? `COMMON (${selectedSubjectObj.shortDepts.join(", ")})`
          : (selectedSubjectObj?.department || "ECE"));

      const orderCopyData = {
        examSession: selectedExamSession,
        setterName: setterObj.name,
        setterCollege: setterObj.collegeName,
        setterEmail: setterObj.email,
        degree: degreeToUse,
        programme: programmeToUse,
        department: deptToUse,
        isCommon: isCommonSubject,
        departments: selectedSubjectObj?.departments || selectedSubjectObj?.shortDepts || null,
        regulation: regulationToUse,
        semester: semesterToUse,
        duration: durationToUse,
        maxMarks: maxMarksToUse,
        subjectCode: assSubjectCode,
        subjectTitle: selectedSubjectObj?.title || assSubjectCode,
        numSets: numSetsToAssign,
        submissionDeadline: assDeadline,
        remuneration: numSetsToAssign === 2 ? 3000 : 2000,
        coeName: finalSignatoryName,
        coeTitle: "Controller of Examinations",
        coeCollege: "C.K. College of Engineering & Technology",
        coeLocation: "Cuddalore – 607 003",
        coeContact: finalSignatoryContact,
        coeSignatureUrl: activeSignatureToEmbed,
        coeSignatureBase64: activeCoeSignatureBase64 || null,
        generatedByUid: auth.currentUser?.uid || null,
        generatedByName: finalSignatoryName,
        generatedByEmail: auth.currentUser?.email || "",
        generatedAt: new Date().toISOString()
      };

      const assignmentData = {
        id: assignmentId,
        examSession: selectedExamSession,
        programme: programmeToUse,
        degree: degreeToUse,
        batch: assignBatch,
        semester: semesterToUse,
        regulation: regulationToUse,
        department: deptToUse,
        isCommon: isCommonSubject,
        departments: selectedSubjectObj?.departments || selectedSubjectObj?.shortDepts || null,
        subjectCode: assSubjectCode,
        subjectTitle: selectedSubjectObj?.title || assSubjectCode,
        duration: durationToUse,
        maxMarks: maxMarksToUse,
        patternId: currentSubjectPatternId,
        setterId: setterObj.id,
        setterName: setterObj.name,
        setterCollege: setterObj.collegeName,
        setterEmail: (setterObj.email || "").trim().toLowerCase(),
        setterPassword: setterObj.password || "",
        setterPhone: setterObj.phone || "",
        numSets: numSetsToAssign,
        submissionDeadline: assDeadline,
        coeSignatureUrl: activeSignatureToEmbed,
        coeSignatureBase64: activeCoeSignatureBase64 || null,
        coeName: finalSignatoryName,
        orderCopyData: {
          ...orderCopyData,
          setterPassword: setterObj.password || "",
          coeSignatureUrl: activeSignatureToEmbed,
          coeSignatureBase64: activeCoeSignatureBase64 || null,
          coeName: finalSignatoryName
        },
        orderCopyUrl: null,
        qbUrl: processedQbUrl || null,
        qbRawLink: qbLink.trim() || null,
        qbFileName: qbLink.trim() ? "Official Question Bank Document" : null,
        qbFileSizeKb: 0,
        syllabusUrl: processedSyllabusUrl || null,
        syllabusRawLink: syllabusLink.trim() || null,
        syllabusFileName: syllabusLink.trim() ? "Course Syllabus Reference" : null,
        syllabusFileSizeKb: 0,
        accessLink: generatedUrl,
        status: "assigned",
        acceptanceStatus: null,
        signatureUrl: null,
        submittedPaper: null,
        submittedPaperB: null,
        createdAt: serverTimestamp()
      };

      await setDoc(doc(db, "coe_setter_assignments", assignmentId), assignmentData);

      setGeneratedAssignment({
        ...assignmentData,
        setterPassword: setterObj.password
      });

      // Clear links
      setQbLink("");
      setSyllabusLink("");

      alert("External Setter Assignment created and Link Generated successfully!");
    } catch (err) {
      alert("Failed to generate assignment link: " + err.message);
    } finally {
      setCreatingAssignment(false);
    }
  };

  // --------------------------------------------------------------------------
  // TAB 4: SUBMITTED QUESTION PAPERS REVIEW
  // --------------------------------------------------------------------------
  const [assignments, setAssignments] = useState([]);
  const [loadingAssignments, setLoadingAssignments] = useState(true);
  const [selectedReviewAssignment, setSelectedReviewAssignment] = useState(null);
  const [submittedTabFilter, setSubmittedTabFilter] = useState("all"); // "all" | "submitted"
  const [isMovingToTestLock, setIsMovingToTestLock] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "coe_setter_assignments"), (snap) => {
      const list = [];
      snap.forEach((doc) => {
        const d = doc.data();
        if (d.isSetBStandaloneDoc) return; // Ignore standalone Set B documents from root listing
        list.push({ id: doc.id, ...d });
      });
      setAssignments(list);
      setLoadingAssignments(false);
    });
    return () => unsub();
  }, []);

  // Hydrate Set B for review if it was saved as a standalone document due to Firestore 1MB limits
  useEffect(() => {
    if (!selectedReviewAssignment) return;
    if (!selectedReviewAssignment.submittedPaperB && (selectedReviewAssignment.hasSeparateSetBDoc || selectedReviewAssignment.setBDocId)) {
      const setBDocId = selectedReviewAssignment.setBDocId || `${selectedReviewAssignment.id}__setB`;
      getDoc(doc(db, "coe_setter_assignments", setBDocId)).then((snap) => {
        if (snap.exists()) {
          const bData = snap.data();
          if (bData.submittedPaperB) {
            setSelectedReviewAssignment((prev) => prev ? {
              ...prev,
              submittedPaperB: bData.submittedPaperB,
              checklistResponsesB: bData.checklistResponsesB || prev.checklistResponsesB,
              permittedMaterialsB: bData.permittedMaterialsB || prev.permittedMaterialsB
            } : prev);
          }
        }
      }).catch(console.warn);
    }
  }, [selectedReviewAssignment?.id, selectedReviewAssignment?.hasSeparateSetBDoc]);

  // Resiliently sync/backfill setterPassword in coe_setter_assignments for any legacy records
  useEffect(() => {
    if (!assignments.length || !setters.length) return;
    assignments.forEach(async (ass) => {
      if (!ass.setterPassword && (ass.setterId || ass.setterEmail)) {
        const matchingSetter = setters.find(
          (s) => s.id === ass.setterId || (s.email && s.email.toLowerCase() === (ass.setterEmail || "").toLowerCase())
        );
        if (matchingSetter && matchingSetter.password) {
          try {
            await updateDoc(doc(db, "coe_setter_assignments", ass.id), {
              setterPassword: matchingSetter.password,
              setterEmail: (matchingSetter.email || ass.setterEmail || "").toLowerCase().trim(),
              setterName: matchingSetter.name || ass.setterName || "",
              setterCollege: matchingSetter.collegeName || ass.setterCollege || ""
            });
          } catch (e) {
            console.warn("Backfill password note:", e);
          }
        }
      }
    });
  }, [assignments, setters]);

  const normalizeSessionStr = (s) => (s || "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();

  const isMatchingSession = (assSession, curSession) => {
    if (!curSession || curSession === "ALL") return true;
    if (!assSession) return true; // Include assignments without explicit examSession tag so they are never lost
    const a = normalizeSessionStr(assSession);
    const b = normalizeSessionStr(curSession);
    return a === b || a.includes(b) || b.includes(a);
  };

  const filteredAssignments = useMemo(() => {
    return assignments.filter((a) => isMatchingSession(a.examSession, selectedExamSession));
  }, [assignments, selectedExamSession]);

  const filteredSubmittedAssignments = useMemo(() => {
    return filteredAssignments.filter((a) => a.submittedPaper || a.submittedPaperB || a.status === "submitted" || a.paperSubmittedAt);
  }, [filteredAssignments]);

  const displayedAssignments = useMemo(() => {
    if (submittedTabFilter === "submitted") {
      return filteredSubmittedAssignments;
    }
    return filteredAssignments;
  }, [filteredAssignments, filteredSubmittedAssignments, submittedTabFilter]);

  const inputCls = "w-full bg-white border border-zinc-200 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-semibold placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all cursor-pointer";
  const labelCls = "text-[11px] font-black text-zinc-500 uppercase tracking-wider mb-1 block";

  // --------------------------------------------------------------------------
  // TAB 5: QUESTION SETTER GUIDELINES CONFIGURATION
  // --------------------------------------------------------------------------
  const [guidelines, setGuidelines] = useState([]);
  const [loadingGuidelines, setLoadingGuidelines] = useState(true);
  const [newGuidelineText, setNewGuidelineText] = useState("");
  const [newGuidelineCategory, setNewGuidelineCategory] = useState("Mandatory");
  const [guidelineFeedback, setGuidelineFeedback] = useState({ type: "", message: "" });
  const [savingGuideline, setSavingGuideline] = useState(false);

  // Guidelines Document Cloud Link (Google Drive / Docs / OneDrive / Web link)
  const [guidelinesDocLink, setGuidelinesDocLink] = useState("");
  const [savingGuidelinesLink, setSavingGuidelinesLink] = useState(false);
  const [sessionGuidelinesDoc, setSessionGuidelinesDoc] = useState(null);

  useEffect(() => {
    if (!selectedExamSession) return;
    const docId = sanitizeKey(selectedExamSession);
    const unsub = onSnapshot(doc(db, "coe_session_guidelines_doc", docId), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setSessionGuidelinesDoc(data);
        setGuidelinesDocLink(data.rawLink || data.url || "");
      } else {
        setSessionGuidelinesDoc(null);
        setGuidelinesDocLink("");
      }
    });
    return () => unsub();
  }, [selectedExamSession]);

  const handleSaveGuidelinesLink = async () => {
    if (!guidelinesDocLink.trim()) {
      alert("Please enter a valid Guidelines document link (Google Drive, Google Docs, OneDrive, or Web link).");
      return;
    }
    setSavingGuidelinesLink(true);
    try {
      const docId = sanitizeKey(selectedExamSession);
      const raw = guidelinesDocLink.trim();
      const embedUrl = getEmbeddableDocumentUrl(raw);

      await setDoc(doc(db, "coe_session_guidelines_doc", docId), {
        examSession: selectedExamSession,
        url: embedUrl,
        rawLink: raw,
        fileName: "Official Guidelines Document",
        updatedAt: serverTimestamp()
      }, { merge: true });

      alert("Question Setting Guidelines link saved successfully!");
    } catch (err) {
      alert("Failed to save guidelines link: " + err.message);
    } finally {
      setSavingGuidelinesLink(false);
    }
  };

  const handleDeleteGuidelinesDoc = async () => {
    if (!window.confirm("Are you sure you want to remove the Guidelines document link for this session?")) return;
    try {
      const docId = sanitizeKey(selectedExamSession);
      await deleteDoc(doc(db, "coe_session_guidelines_doc", docId));
      setGuidelinesDocLink("");
      alert("Guidelines document link removed.");
    } catch (err) {
      alert("Failed to delete Guidelines document: " + err.message);
    }
  };

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "coe_qp_guidelines"), (snap) => {
      const list = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      list.sort((a, b) => (a.order || 0) - (b.order || 0));
      setGuidelines(list);
      setLoadingGuidelines(false);
    });
    return () => unsub();
  }, []);

  const filteredGuidelines = useMemo(() => {
    if (!selectedExamSession) return guidelines;
    return guidelines.filter(g => !g.examSession || g.examSession === selectedExamSession);
  }, [guidelines, selectedExamSession]);

  const handleAddGuideline = async (e) => {
    e.preventDefault();
    if (!newGuidelineText.trim()) {
      setGuidelineFeedback({ type: "error", message: "Please enter guideline text." });
      return;
    }

    setSavingGuideline(true);
    setGuidelineFeedback({ type: "", message: "" });
    try {
      const gId = "g_" + Date.now();
      await setDoc(doc(db, "coe_qp_guidelines", gId), {
        text: newGuidelineText.trim(),
        category: newGuidelineCategory,
        examSession: selectedExamSession,
        order: guidelines.length + 1,
        createdAt: serverTimestamp()
      });
      setGuidelineFeedback({ type: "success", message: "Guideline added successfully!" });
      setNewGuidelineText("");
    } catch (err) {
      console.error("Error adding guideline:", err);
      setGuidelineFeedback({ type: "error", message: "Failed to save guideline." });
    } finally {
      setSavingGuideline(false);
    }
  };

  const handleDeleteGuideline = async (id) => {
    try {
      await deleteDoc(doc(db, "coe_qp_guidelines", id));
      setGuidelineFeedback({ type: "success", message: "Guideline removed." });
    } catch (err) {
      console.error("Error deleting guideline:", err);
    }
  };

  const handleSeedDefaultGuidelines = async () => {
    const defaultList = [
      { text: "Ensure all questions strictly align with the designated Bloom's Taxonomy cognitive levels (K1 to K6).", category: "Mandatory" },
      { text: "Each question must map directly to its corresponding Course Outcome (CO1 to CO5).", category: "CO Mapping" },
      { text: "For Either-OR choice questions (Part B/C), maintain equal difficulty and mark distribution across Option (a) and Option (b).", category: "Format" },
      { text: "Use the built-in CKEditor MathJax tool for mathematical formulas and upload clear vector/image diagrams.", category: "Formatting" },
      { text: "Strictly maintain absolute secrecy and confidentiality of the question paper framed.", category: "Confidential" }
    ];

    setSavingGuideline(true);
    try {
      for (let i = 0; i < defaultList.length; i++) {
        const item = defaultList[i];
        const gId = "g_default_" + (i + 1);
        await setDoc(doc(db, "coe_qp_guidelines", gId), {
          ...item,
          examSession: selectedExamSession,
          order: i + 1,
          createdAt: serverTimestamp()
        });
      }
      setGuidelineFeedback({ type: "success", message: "Standard ESE Guidelines loaded successfully!" });
    } catch (err) {
      console.error("Error seeding default guidelines:", err);
    } finally {
      setSavingGuideline(false);
    }
  };

  // --------------------------------------------------------------------------
  // TAB 6: QUESTION PAPER SCRUTINY BOARD
  // --------------------------------------------------------------------------
  const [scrutinyMembers, setScrutinyMembers] = useState([]);
  const [loadingScrutinyMembers, setLoadingScrutinyMembers] = useState(true);
  const [scrutinyReports, setScrutinyReports] = useState([]);
  const [showAddScrutinyModal, setShowAddScrutinyModal] = useState(false);
  const [editingScrutinyMember, setEditingScrutinyMember] = useState(null);

  // Form Fields for Scrutiny Member
  const [scrutinyName, setScrutinyName] = useState("");
  const [scrutinyEmail, setScrutinyEmail] = useState("");
  const [scrutinyPhone, setScrutinyPhone] = useState("");
  const [scrutinyDept, setScrutinyDept] = useState("");
  const [scrutinyDesignation, setScrutinyDesignation] = useState("Associate Professor");
  const [scrutinyAffiliation, setScrutinyAffiliation] = useState("");
  const [scrutinyMode, setScrutinyMode] = useState("Physical"); // "Physical" | "Online"
  const [scrutinyPassword, setScrutinyPassword] = useState("");
  const [scrutinyDate, setScrutinyDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  });
  const [allocatedQpIds, setAllocatedQpIds] = useState([]);
  const [allocatedQpSets, setAllocatedQpSets] = useState({}); // { [assId]: "both" | "setA" | "setB" }
  const [savingScrutinyMember, setSavingScrutinyMember] = useState(false);
  const [scrutinySearchTerm, setScrutinySearchTerm] = useState("");
  const [qpAllocationSearch, setQpAllocationSearch] = useState("");
  const [qpAllocationFilter, setQpAllocationFilter] = useState("all"); // "all" | "available" | "allocated"

  // Report Modal view
  const [selectedScrutinyReport, setSelectedScrutinyReport] = useState(null);
  const [selectedScrutinyAssignment, setSelectedScrutinyAssignment] = useState(null);
  const [copiedMemberId, setCopiedMemberId] = useState(null);
  const [selectedScrutinyDossierMember, setSelectedScrutinyDossierMember] = useState(null);
  const [selectedClaimMember, setSelectedClaimMember] = useState(null);
  const [selectedScrutinyEmailMember, setSelectedScrutinyEmailMember] = useState(null);
  const [scrutinyEmailCopied, setScrutinyEmailCopied] = useState(false);
  const [isScrutinyMasterReportModalOpen, setIsScrutinyMasterReportModalOpen] = useState(false);
  const [isSetterClaimReportModalOpen, setIsSetterClaimReportModalOpen] = useState(false);
  const [selectedSetterClaimAssignment, setSelectedSetterClaimAssignment] = useState(null);

  useEffect(() => {
    const unsubMembers = onSnapshot(collection(db, "coe_scrutiny_members"), (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setScrutinyMembers(list);
      setLoadingScrutinyMembers(false);
    });

    const unsubReports = onSnapshot(collection(db, "coe_scrutiny_reports"), (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setScrutinyReports(list);
    });

    return () => {
      unsubMembers();
      unsubReports();
    };
  }, []);

  const openAddScrutinyModal = (member = null) => {
    if (member) {
      setEditingScrutinyMember(member);
      setScrutinyName(member.name || "");
      setScrutinyEmail(member.email || "");
      setScrutinyPhone(member.phone || "");
      setScrutinyDept(member.memberDepartment || member.department || "");
      setScrutinyDesignation(member.designation || "Associate Professor");
      setScrutinyAffiliation(member.affiliation || "");
      setScrutinyMode(member.mode || "Physical");
      setScrutinyPassword(member.password || "");
      let rawDate = member.scrutinyDate;
      if (rawDate && /^\d{4}-\d{2}-\d{2}$/.test(String(rawDate).trim())) {
        setScrutinyDate(String(rawDate).trim());
      } else if (rawDate && /^\d{2}-\d{2}-\d{4}$/.test(String(rawDate).trim())) {
        const [d, m, y] = String(rawDate).trim().split("-");
        setScrutinyDate(`${y}-${m}-${d}`);
      } else {
        const d = new Date();
        d.setDate(d.getDate() + 1);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const dd = String(d.getDate()).padStart(2, "0");
        setScrutinyDate(`${yyyy}-${mm}-${dd}`);
      }
      setAllocatedQpIds(Array.isArray(member.allocatedQpIds) ? member.allocatedQpIds : []);
      setAllocatedQpSets(member.allocatedQpSets && typeof member.allocatedQpSets === "object" ? { ...member.allocatedQpSets } : {});
    } else {
      setEditingScrutinyMember(null);
      setScrutinyName("");
      setScrutinyEmail("");
      setScrutinyPhone("");
      setScrutinyDept("");
      setScrutinyDesignation("Associate Professor");
      setScrutinyAffiliation("");
      setScrutinyMode("Physical");
      // Generate clean random 8-character password
      const randPass = "SC@" + Math.random().toString(36).substring(2, 7).toUpperCase();
      setScrutinyPassword(randPass);
      const d = new Date();
      d.setDate(d.getDate() + 1);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      setScrutinyDate(`${yyyy}-${mm}-${dd}`);
      setAllocatedQpIds([]);
      setAllocatedQpSets({});
    }
    setQpAllocationSearch("");
    setQpAllocationFilter("all");
    setShowAddScrutinyModal(true);
  };

  const handleToggleQpAllocation = (assId, defaultSet = "setA") => {
    // Safety check: Cannot allocate if already allocated to another member
    const alreadyAllocatedMember = scrutinyMembers.find(
      (m) => (!editingScrutinyMember || m.id !== editingScrutinyMember.id) &&
             Array.isArray(m.allocatedQpIds) &&
             m.allocatedQpIds.includes(assId)
    );
    if (alreadyAllocatedMember) {
      alert(`Cannot Allocate Paper:\n\nThis question paper is already allocated to "${alreadyAllocatedMember.name}".\n\nEach question paper can only be allocated to one scrutiny committee member.`);
      return;
    }

    setAllocatedQpIds((prev) => {
      if (prev.includes(assId)) {
        setAllocatedQpSets((sPrev) => {
          const next = { ...sPrev };
          delete next[assId];
          return next;
        });
        return prev.filter((id) => id !== assId);
      } else {
        if (prev.length >= 10) {
          alert("Maximum Allocation Limit Reached!\n\nA maximum of 10 Question Papers can be allocated per Scrutiny Committee Member.");
          return prev;
        }
        setAllocatedQpSets((sPrev) => ({
          ...sPrev,
          [assId]: defaultSet
        }));
        return [...prev, assId];
      }
    });
  };

  const handleSelectSetForQp = (assId, setChoice) => {
    setAllocatedQpIds((prev) => {
      if (!prev.includes(assId)) {
        if (prev.length >= 10) {
          alert("Maximum Allocation Limit Reached!\n\nA maximum of 10 Question Papers can be allocated per Scrutiny Committee Member.");
          return prev;
        }
        return [...prev, assId];
      }
      return prev;
    });
    setAllocatedQpSets((prev) => ({
      ...prev,
      [assId]: setChoice
    }));
  };

  const handleSaveScrutinyMember = async (e) => {
    e.preventDefault();
    if (!scrutinyName.trim() || !scrutinyEmail.trim() || !scrutinyPassword.trim()) {
      alert("Please fill in Member Name, Email Address, and Access Password.");
      return;
    }
    if (allocatedQpIds.length > 10) {
      alert("Cannot allocate more than 10 Question Papers to one scrutiny member.");
      return;
    }

    setSavingScrutinyMember(true);
    try {
      const memberId = editingScrutinyMember?.id || "sc_" + Date.now();
      const activeSignatureToEmbed = activeCoeSignature || currentUserProfile?.signatureUrl || "";

      // Find first allocated assignment to store subject semester, regulation, department & programme
      const firstAssId = allocatedQpIds[0];
      const firstAss = assignments.find((a) => a.id === firstAssId);

      const payload = {
        name: scrutinyName.trim(),
        email: scrutinyEmail.trim().toLowerCase(),
        phone: scrutinyPhone.trim(),
        department: scrutinyDept.trim(), // Member's own department (e.g. Mechanical Engineering)
        memberDepartment: scrutinyDept.trim(),
        qpDepartment: firstAss?.deptDisplay || firstAss?.department || "",
        scrutinyDate: scrutinyDate, // Date of Scrutiny entered in modal!
        designation: scrutinyDesignation.trim(),
        affiliation: scrutinyAffiliation.trim() || "Scrutiny Committee Member",
        mode: scrutinyMode || "Physical",
        password: scrutinyPassword.trim(),
        allocatedQpIds: allocatedQpIds,
        allocatedQpSets: allocatedQpSets,
        semester: firstAss?.semester || "",
        regulation: firstAss?.regulation || "",
        programme: firstAss?.programme || "",
        subjectCode: firstAss?.subjectCode || "",
        subjectTitle: firstAss?.subjectTitle || "",
        examSession: selectedExamSession || "Nov./Dec. 2026",
        coeSignatureUrl: activeSignatureToEmbed,
        senderSignatureUrl: activeSignatureToEmbed,
        signatoryName: activeSignatoryName,
        signatoryTitle: activeSignatoryTitle,
        updatedAt: serverTimestamp()
      };

      // Strict Mode Transition Handling: If switching to Online, reduce TA amount and adjust claim total
      if (scrutinyMode === "Online") {
        payload.travelKm = 0;
        payload.taAmount = 0;
        if (editingScrutinyMember) {
          const prevTa = Number(editingScrutinyMember.taAmount) || 0;
          const prevTotal = Number(editingScrutinyMember.totalClaimAmount) || 0;
          if (prevTotal > 0 || prevTa > 0) {
            payload.totalClaimAmount = Math.max(0, prevTotal - prevTa);
          }
          if (editingScrutinyMember.claimBillData) {
            payload.claimBillData = {
              ...editingScrutinyMember.claimBillData,
              travelKm: 0,
              taAmount: 0,
              totalAmount: Math.max(0, (Number(editingScrutinyMember.claimBillData.totalAmount) || prevTotal) - prevTa)
            };
          }
        }
      }

      if (!editingScrutinyMember) {
        payload.createdAt = serverTimestamp();
      }

      await setDoc(doc(db, "coe_scrutiny_members", memberId), payload, { merge: true });

      // Clear scrutiny metadata from assignments that were un-allocated during edit
      if (editingScrutinyMember?.allocatedQpIds) {
        const removedAssIds = editingScrutinyMember.allocatedQpIds.filter((id) => !allocatedQpIds.includes(id));
        for (const remId of removedAssIds) {
          try {
            await updateDoc(doc(db, "coe_setter_assignments", remId), {
              scrutinyAllocatedTo: "",
              scrutinyMemberId: "",
              scrutinyMemberAffiliation: "",
              scrutinyAllocatedSets: ""
            });
          } catch (e) { }
        }
      }

      // Update allocated assignments with scrutiny metadata
      for (const assId of allocatedQpIds) {
        try {
          const chosenSet = allocatedQpSets[assId] || "setA";
          await updateDoc(doc(db, "coe_setter_assignments", assId), {
            scrutinyAllocatedTo: scrutinyName.trim(),
            scrutinyMemberId: memberId,
            scrutinyMemberAffiliation: scrutinyAffiliation.trim() || "Scrutiny Committee Member",
            scrutinyAllocatedAt: new Date().toISOString(),
            [`scrutinyAllocations.${memberId}`]: {
              allocatedSets: chosenSet,
              memberName: scrutinyName.trim(),
              allocatedAt: new Date().toISOString()
            }
          });
        } catch (e) { }
      }

      setShowAddScrutinyModal(false);
      alert("Scrutiny Committee Member successfully saved!");
    } catch (err) {
      console.error("Save scrutiny member error:", err);
      alert("Failed to save Scrutiny Member: " + err.message);
    } finally {
      setSavingScrutinyMember(false);
    }
  };

  const handleToggleScrutinyMode = async (member) => {
    const currentMode = String(member.mode || "Physical").toLowerCase();
    const newMode = currentMode === "online" ? "Physical" : "Online";

    const prevTa = Number(member.taAmount) || 0;
    const confirmMsg = newMode === "Online"
      ? `Switch "${member.name}" to ONLINE Scrutiny Mode?\n\nInstitutional Rule:\nTravelling Allowance (TA) is strictly NOT valid for online mode.\n${
          prevTa > 0
            ? `Their previously submitted TA amount (₹${prevTa.toFixed(2)}) will be reduced to ₹0.00 and deducted from their claim.`
            : "TA will be set to ₹0.00."
        }`
      : `Switch "${member.name}" to PHYSICAL (In-Person) Scrutiny Mode?\n\nTravelling Allowance (TA) will be allowed according to travel distance.`;

    if (!window.confirm(confirmMsg)) return;

    try {
      const updateData = {
        mode: newMode,
        updatedAt: serverTimestamp()
      };

      if (newMode === "Online") {
        const prevTotal = Number(member.totalClaimAmount) || 0;
        updateData.travelKm = 0;
        updateData.taAmount = 0;
        if (prevTotal > 0 || prevTa > 0) {
          updateData.totalClaimAmount = Math.max(0, prevTotal - prevTa);
        }
        if (member.claimBillData) {
          updateData["claimBillData.travelKm"] = 0;
          updateData["claimBillData.taAmount"] = 0;
          if (member.claimBillData.totalAmount) {
            updateData["claimBillData.totalAmount"] = Math.max(0, Number(member.claimBillData.totalAmount) - prevTa);
          }
        }
      }

      await updateDoc(doc(db, "coe_scrutiny_members", member.id), updateData);
    } catch (err) {
      console.error("Failed to toggle scrutiny member mode:", err);
      alert("Failed to update scrutiny mode: " + err.message);
    }
  };

  const handleDeleteScrutinyMember = async (memberId) => {
    if (!window.confirm("Are you sure you want to remove this Scrutiny Committee Member?")) return;
    try {
      const memberToDelete = scrutinyMembers.find((m) => m.id === memberId);
      if (memberToDelete?.allocatedQpIds) {
        for (const assId of memberToDelete.allocatedQpIds) {
          try {
            await updateDoc(doc(db, "coe_setter_assignments", assId), {
              scrutinyAllocatedTo: "",
              scrutinyMemberId: "",
              scrutinyMemberAffiliation: "",
              scrutinyAllocatedSets: ""
            });
          } catch (e) { }
        }
      }
      await deleteDoc(doc(db, "coe_scrutiny_members", memberId));
    } catch (err) {
      alert("Failed to remove member: " + err.message);
    }
  };

  const handleCopyScrutinyLink = (member) => {
    const link = `${window.location.origin}/coe-scrutiny-workbench?memberId=${member.id}`;
    navigator.clipboard.writeText(link);
    setCopiedMemberId(member.id);
    setTimeout(() => setCopiedMemberId(null), 2500);
  };

  const handleSendEmailScrutinyLink = (member) => {
    setSelectedScrutinyEmailMember(member);
    setScrutinyEmailCopied(false);
  };

  const getScrutinyReportForAssignment = (assignmentId, memberId) => {
    return (
      scrutinyReports.find(
        (r) => r.assignmentId === assignmentId && (!memberId || r.memberId === memberId)
      ) || scrutinyReports.find((r) => r.assignmentId === assignmentId) || null
    );
  };

  // --------------------------------------------------------------------------
  // TAB 7: QP DESK (TEST LOCKED QUESTION PAPERS, TEST PRINT, FINALIZATION)
  // --------------------------------------------------------------------------
  const [qpDeskSearch, setQpDeskSearch] = useState("");
  const [qpDeskFilter, setQpDeskFilter] = useState("all"); // "all" | "pending" | "finalized"
  const [selectedTestPrintAssignment, setSelectedTestPrintAssignment] = useState(null);
  const [testPrintActiveSet, setTestPrintActiveSet] = useState("setA"); // "setA" | "setB"
  const [isGeneratingDocx, setIsGeneratingDocx] = useState(false);
  const [testPrintQpCode, setTestPrintQpCode] = useState("");
  const [testPrintOfferingDept, setTestPrintOfferingDept] = useState("");

  // Common Subject parameter prompt modal
  const [commonSubjectPromptAss, setCommonSubjectPromptAss] = useState(null);
  const [promptOfferingDept, setPromptOfferingDept] = useState("");
  const [promptQpCode, setPromptQpCode] = useState("");

  const isCommonSubject = (ass) => {
    if (!ass) return false;
    const dept = String(ass.department || "").toUpperCase();
    return Boolean(
      ass.isCommon ||
      dept.includes("COMMON") ||
      dept.startsWith("ALL") ||
      (Array.isArray(ass.departments) && ass.departments.length > 1) ||
      Boolean(ass.branchNote)
    );
  };

  const handleInitiateTestPrint = (ass) => {
    if (!ass) return;
    if (isCommonSubject(ass)) {
      setCommonSubjectPromptAss(ass);
      setPromptOfferingDept(
        ass.offeringDepartment ||
        (ass.department && !ass.department.toUpperCase().includes("COMMON") ? ass.department : "")
      );
      setPromptQpCode(ass.qpCode || ass.subjectCode || "");
    } else {
      setTestPrintOfferingDept(ass.department || "");
      setTestPrintQpCode(ass.qpCode || ass.subjectCode || "");
      setSelectedTestPrintAssignment(ass);
      setTestPrintActiveSet("setA");
    }
  };

  const handleConfirmCommonSubjectPrompt = () => {
    if (!commonSubjectPromptAss) return;
    setTestPrintOfferingDept(promptOfferingDept.trim());
    setTestPrintQpCode(promptQpCode.trim() || commonSubjectPromptAss.subjectCode || "");
    setSelectedTestPrintAssignment(commonSubjectPromptAss);
    setTestPrintActiveSet("setA");
    setCommonSubjectPromptAss(null);
  };

  // Finalize confirmation modal
  const [selectedFinalizeAssignment, setSelectedFinalizeAssignment] = useState(null);
  const [finalizeConfirmText, setFinalizeConfirmText] = useState("");
  const [isFinalizing, setIsFinalizing] = useState(false);

  // Hydrate Set B for Test Print if stored separately
  useEffect(() => {
    if (!selectedTestPrintAssignment) return;
    if (!selectedTestPrintAssignment.submittedPaperB && (selectedTestPrintAssignment.hasSeparateSetBDoc || selectedTestPrintAssignment.setBDocId)) {
      const setBDocId = selectedTestPrintAssignment.setBDocId || `${selectedTestPrintAssignment.id}__setB`;
      getDoc(doc(db, "coe_setter_assignments", setBDocId)).then((snap) => {
        if (snap.exists()) {
          const bData = snap.data();
          if (bData.submittedPaperB) {
            setSelectedTestPrintAssignment((prev) => prev ? {
              ...prev,
              submittedPaperB: bData.submittedPaperB
            } : prev);
          }
        }
      }).catch(console.warn);
    }
  }, [selectedTestPrintAssignment?.id, selectedTestPrintAssignment?.hasSeparateSetBDoc]);

  // Typeset math equations whenever test print modal or active set changes
  useEffect(() => {
    if (selectedTestPrintAssignment) {
      typesetMath();
      const t1 = setTimeout(() => typesetMath(), 100);
      const t2 = setTimeout(() => typesetMath(), 400);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
  }, [selectedTestPrintAssignment, testPrintActiveSet]);

  const testLockedAssignments = useMemo(() => {
    return assignments.filter((ass) => {
      if (ass.testLocked) return true;
      const rep = scrutinyReports.find((r) => r.assignmentId === ass.id);
      return Boolean(rep?.testLocked);
    });
  }, [assignments, scrutinyReports]);

  const filteredQpDeskAssignments = useMemo(() => {
    return testLockedAssignments.filter((ass) => {
      const rep = scrutinyReports.find((r) => r.assignmentId === ass.id);
      const isFinalized = Boolean(ass.finalized || rep?.finalized);

      if (qpDeskFilter === "finalized" && !isFinalized) return false;
      if (qpDeskFilter === "pending" && isFinalized) return false;

      if (!qpDeskSearch.trim()) return true;
      const s = qpDeskSearch.toLowerCase();
      const code = (ass.subjectCode || "").toLowerCase();
      const title = (ass.subjectTitle || ass.subjectName || "").toLowerCase();
      const dept = (ass.department || "").toLowerCase();
      const setter = (ass.setterName || "").toLowerCase();
      return code.includes(s) || title.includes(s) || dept.includes(s) || setter.includes(s);
    });
  }, [testLockedAssignments, scrutinyReports, qpDeskFilter, qpDeskSearch]);

  const handleDownloadTestPrintDocx = async (ass, setChoice) => {
    if (!ass) return;
    setIsGeneratingDocx(true);
    try {
      const isSetB = setChoice === "setB";
      const targetPaper = (isSetB && ass.submittedPaperB)
        ? ass.submittedPaperB
        : (ass.submittedPaperA || ass.submittedPaper);

      if (!targetPaper) {
        alert("Question paper data not found for " + setChoice);
        return;
      }

      const matchingReport = scrutinyReports.find((r) => r.assignmentId === ass.id) || null;
      const overrides = {
        setChoice: isSetB ? "setB" : "setA",
        offeringDepartment: testPrintOfferingDept?.trim() || "",
        qpCode: testPrintQpCode?.trim() || ass.qpCode || ass.subjectCode || "",
        examSession: ass.examSession || selectedExamSession || "Nov./Dec. 2026",
        scrutinyReport: matchingReport
      };

      const docxData = mapPaperToDocxData(ass, targetPaper, overrides);
      const blob = await generateDocx(docxData);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const cleanCode = (testPrintQpCode || ass.qpCode || ass.subjectCode || "QP").replace(/[^a-zA-Z0-9_-]/g, "");
      a.download = `QP_${cleanCode}_${(isSetB ? "SETB" : "SETA")}_Formatted.docx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Docx generation failed:", err);
      alert("Failed to generate Word document: " + err.message);
    } finally {
      setIsGeneratingDocx(false);
    }
  };

  const handleMoveToTestLock = async (ass) => {
    if (!ass?.id) return;
    setIsMovingToTestLock(true);
    try {
      const timestamp = new Date().toISOString();
      const userEmail = auth?.currentUser?.email || "COE Office";

      await updateDoc(doc(db, "coe_setter_assignments", ass.id), {
        testLocked: true,
        testLockedAt: timestamp,
        testLockedBy: userEmail,
        actionTakenVisited: true,
        coeReviewed: true,
        updatedAt: serverTimestamp()
      });

      // Optimistically update assignments state
      setAssignments((prev) =>
        prev.map((a) =>
          a.id === ass.id
            ? {
                ...a,
                testLocked: true,
                testLockedAt: timestamp,
                testLockedBy: userEmail,
                actionTakenVisited: true,
                coeReviewed: true
              }
            : a
        )
      );

      // Close review paper modal
      setSelectedReviewAssignment(null);

      // Switch directly to QP Desk tab and filter for this course
      setActiveTab("qpdesk");
      setQpDeskFilter("all");
      if (ass.subjectCode) {
        setQpDeskSearch(ass.subjectCode);
      }
    } catch (err) {
      console.error("Failed to move to test lock:", err);
      alert("Failed to lock paper for test printing: " + (err.message || err));
    } finally {
      setIsMovingToTestLock(false);
    }
  };

  const handleConfirmFinalize = async (ass) => {
    if (!ass?.id) return;
    setIsFinalizing(true);
    try {
      const timestamp = new Date().toISOString();
      const userEmail = auth?.currentUser?.email || "COE Office";

      // 1. Update assignment
      await updateDoc(doc(db, "coe_setter_assignments", ass.id), {
        finalized: true,
        finalizedAt: timestamp,
        finalizedBy: userEmail,
        updatedAt: timestamp
      });

      // 2. Update matching scrutiny reports
      const matchingReports = scrutinyReports.filter((r) => r.assignmentId === ass.id);
      for (const rep of matchingReports) {
        await updateDoc(doc(db, "coe_scrutiny_reports", rep.id), {
          finalized: true,
          finalizedAt: timestamp,
          finalizedBy: userEmail,
          updatedAt: timestamp
        });
      }

      setAssignments((prev) =>
        prev.map((a) => (a.id === ass.id ? { ...a, finalized: true, finalizedAt: timestamp } : a))
      );
      setScrutinyReports((prev) =>
        prev.map((r) => (r.assignmentId === ass.id ? { ...r, finalized: true, finalizedAt: timestamp } : r))
      );

      setSelectedFinalizeAssignment(null);
      setFinalizeConfirmText("");
      alert(`Question Paper ${ass.subjectCode} has been officially finalized and locked!`);
    } catch (err) {
      console.error("Failed to finalize assignment:", err);
      alert("Error finalizing question paper: " + err.message);
    } finally {
      setIsFinalizing(false);
    }
  };

  // --------------------------------------------------------------------------
  // RENDER: 2FA SECURITY GATE MODAL (If 2FA is not yet verified for this session)
  // --------------------------------------------------------------------------
  if (!is2FaVerified) {
    return (
      <Layout title="Controller of Examinations (COE) - 2FA Security Gate">
        <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 relative overflow-hidden font-sans">
          {/* Ambient Lighting Background Orbs */}
          <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-blue-600/20 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-indigo-600/20 rounded-full blur-3xl pointer-events-none" />

          <div className="w-full max-w-lg bg-white/95 backdrop-blur-2xl border border-blue-200/90 rounded-3xl p-7 sm:p-9 shadow-2xl shadow-blue-950/40 relative z-10 space-y-6 text-slate-800">

            {/* Header Branding */}
            <div className="text-center space-y-2">
              <div className="inline-flex items-center justify-center h-16 w-16 bg-[#120c7a] rounded-2xl text-white shadow-xl shadow-[#120c7a]/20 ring-4 ring-blue-50 mb-1">
                <ShieldCheck className="h-9 w-9 text-amber-300 animate-pulse" />
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#120c7a] text-[10px] font-black uppercase tracking-widest">
                <Lock className="h-3 w-3 text-[#120c7a]" /> 2FA Authenticator Security Gate
              </div>
              <h2 className="text-2xl font-black text-[#120c7a] tracking-tight font-serif">
                COE Dashboard Access
              </h2>
              <p className="text-slate-500 text-xs font-semibold max-w-xs mx-auto">
                {currentUser?.email ? (
                  <span>Authenticated Account: <strong className="text-slate-800 font-extrabold">{currentUser.email}</strong></span>
                ) : (
                  <span>Office of the Controller of Examinations Security Protection</span>
                )}
              </p>
            </div>

            {loading2Fa ? (
              <div className="py-12 text-center space-y-3">
                <RefreshCw className="h-8 w-8 text-[#120c7a] animate-spin mx-auto" />
                <p className="text-xs font-bold text-slate-600">Verifying 2FA Security Credentials...</p>
              </div>
            ) : isSetupMode ? (
              /* FIRST TIME 2FA SETUP FORM (QR CODE) */
              <div className="space-y-5 animate-in fade-in duration-300">
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold space-y-1">
                  <span className="font-extrabold flex items-center gap-1.5 text-amber-950">
                    <Sparkles className="h-4 w-4 text-amber-600" /> First-Time 2FA Security Setup Required
                  </span>
                  <p className="text-[11px] leading-relaxed">
                    Scan the QR code below using <strong>Google Authenticator</strong>, <strong>Authy</strong>, or <strong>Microsoft Authenticator</strong> app on your mobile phone.
                  </p>
                </div>

                {/* QR Code Container */}
                <div className="flex flex-col items-center justify-center p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  {qrCodeUrl ? (
                    <img src={qrCodeUrl} alt="2FA QR Code" className="h-48 w-48 rounded-xl border border-blue-200 p-2 bg-white shadow-md" />
                  ) : (
                    <div className="h-48 w-48 bg-slate-200 animate-pulse rounded-xl" />
                  )}
                  <span className="text-[10px] font-mono text-slate-500 font-bold uppercase tracking-wider">
                    CKCET COE • TOTP Standard (RFC 6238)
                  </span>
                </div>

                {/* Secret Key Manual Fallback */}
                <div className="p-3 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-between text-xs font-mono">
                  <div className="truncate mr-2">
                    <span className="text-[10px] text-slate-500 font-sans block font-bold uppercase">Secret Key (Manual Entry):</span>
                    <strong className="text-slate-800 text-xs tracking-wider">{newSetupSecret}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(newSetupSecret);
                      setCopySuccess(true);
                      setTimeout(() => setCopySuccess(false), 2000);
                    }}
                    className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-[10px] font-sans font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Copy className="h-3 w-3" /> {copySuccess ? "Copied!" : "Copy"}
                  </button>
                </div>

                {/* Verification Form */}
                <form onSubmit={handleVerify2FaCode} className="space-y-4">
                  <div>
                    <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                      <span>Enter 6-Digit Code From App</span>
                      <span className="text-[10px] text-blue-700 font-bold">Step 2 of 2</span>
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      autoFocus
                      placeholder="• • • • • •"
                      value={totpInput}
                      onChange={(e) => setTotpInput(e.target.value.replace(/\D/g, ""))}
                      className="w-full bg-white border-2 border-blue-200 focus:border-[#120c7a] rounded-2xl px-4 py-3 text-center text-2xl font-mono font-black tracking-[0.5em] text-[#120c7a] outline-none shadow-xs transition-all"
                    />
                  </div>

                  {totpError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{totpError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={verifyingTotp || totpInput.length < 6}
                    className="w-full bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold py-3.5 px-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 text-xs cursor-pointer disabled:opacity-50"
                  >
                    {verifyingTotp ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin text-amber-300" />
                        <span>Verifying & Saving Secret...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4 text-amber-300" />
                        <span>Verify & Save 2FA Setup</span>
                      </>
                    )}
                  </button>
                </form>
              </div>
            ) : (
              /* SUBSEQUENT VISIT 2FA PASSCODE PROMPT */
              <div className="space-y-5 animate-in fade-in duration-300">
                <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-[#120c7a] text-xs font-semibold space-y-1">
                  <span className="font-extrabold flex items-center gap-1.5 text-[#120c7a]">
                    <Shield className="h-4 w-4 text-[#120c7a]" /> Enter 6-Digit Authenticator Code
                  </span>
                  <p className="text-[11px] leading-relaxed">
                    Open your <strong>Google Authenticator</strong> or <strong>Authy</strong> app and enter the current 6-digit passcode for <strong>CKCET-COE</strong>.
                  </p>
                </div>

                <form onSubmit={handleVerify2FaCode} className="space-y-4">
                  <div>
                    <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider mb-1.5 block">
                      6-Digit Security Passcode
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      autoFocus
                      placeholder="• • • • • •"
                      value={totpInput}
                      onChange={(e) => setTotpInput(e.target.value.replace(/\D/g, ""))}
                      className="w-full bg-white border-2 border-blue-200 focus:border-[#120c7a] rounded-2xl px-4 py-3.5 text-center text-3xl font-mono font-black tracking-[0.5em] text-[#120c7a] outline-none shadow-xs transition-all"
                    />
                  </div>

                  {totpError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{totpError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={verifyingTotp || totpInput.length < 6}
                    className="w-full bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold py-3.5 px-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 text-xs cursor-pointer disabled:opacity-50"
                  >
                    {verifyingTotp ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin text-amber-300" />
                        <span>Verifying Code...</span>
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-amber-300" />
                        <span>Verify & Access COE Dashboard</span>
                      </>
                    )}
                  </button>
                </form>

                <div className="pt-3 border-t border-slate-200/80 flex items-center justify-end text-[11px] font-semibold text-slate-500">
                  <button
                    type="button"
                    onClick={() => navigate("/exam-cell")}
                    className="text-slate-600 hover:text-slate-900 cursor-pointer flex items-center gap-1"
                  >
                    Exit to Exam Cell →
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>
      </Layout>
    );
  }

  return (
    <Layout title="Controller of Examinations (COE)">
      <div className="min-h-screen bg-gradient-to-br from-[#f0f0fa] to-[#BBDEFB] p-4 md:p-6 font-sans">

        {/* Header Banner - Matches Global Application Theme */}
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-blue-800 via-[#120c7a] to-indigo-950 p-6 md:p-8 text-white shadow-2xl mb-6">
          <div className="absolute -top-10 -right-10 w-48 h-48 rounded-full bg-white/10 blur-2xl"></div>
          <div className="absolute -bottom-16 -left-10 w-56 h-56 rounded-full bg-white/5 blur-2xl"></div>

          <div className="relative flex flex-col md:flex-row md:items-center md:justify-between gap-6">
            <div className="flex items-center gap-4">
              <button
                onClick={() => navigate("/exam-cell")}
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center transition-all cursor-pointer text-white"
              >
                <ArrowLeft size={18} />
              </button>
              <div className="w-14 h-14 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center border border-white/20">
                <Landmark size={28} />
              </div>
              <div>
                <span className="inline-block px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-200 bg-white/10 border border-white/20 rounded-full mb-1">
                  Controller of Examinations
                </span>
                <h1 className="text-2xl md:text-3xl font-black leading-tight text-white">
                  COE ESE Question Paper Management Module
                </h1>
                <p className="text-sm text-blue-100/90 font-medium mt-0.5">
                  Manage external question paper setters, ESE patterns, subject order links & review submitted papers.
                </p>
              </div>
            </div>

            {/* Active Examination Session Selector Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="bg-white/10 backdrop-blur border border-white/20 p-2.5 rounded-2xl flex items-center gap-2.5 shadow-sm">
                <div className="p-2 rounded-xl bg-amber-400 text-amber-950 font-black shrink-0">
                  <Calendar className="h-4 w-4" />
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-200 block">
                    Active Examination Session
                  </span>
                  <select
                    value={selectedExamSession}
                    onChange={(e) => handleSelectExamSession(e.target.value)}
                    className="bg-white/95 text-[#120c7a] font-black text-xs px-2.5 py-1 rounded-lg border border-white/30 focus:outline-none cursor-pointer mt-0.5"
                  >
                    {examSessions.length === 0 ? (
                      <option value="" className="text-zinc-500 italic">-- No Exam Session Created Yet --</option>
                    ) : (
                      examSessions.map((s) => (
                        <option key={s.id} value={s.sessionName} className="text-zinc-900 font-bold">
                          {s.sessionName} {s.isCurrent ? "(Active Session)" : ""}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                {selectedExamSession && (
                  <button
                    type="button"
                    onClick={() => {
                      const sessionObj = examSessions.find(s => s.sessionName === selectedExamSession);
                      if (sessionObj) handleDeleteExamSession(sessionObj);
                    }}
                    className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500/30 text-rose-200 hover:text-rose-100 border border-white/20 cursor-pointer transition-all ml-1 shrink-0"
                    title="Delete Selected Exam Session"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowAddSessionModal(true)}
                className="px-3.5 py-2.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-amber-950 font-black text-xs inline-flex items-center justify-center gap-1.5 shadow-md cursor-pointer transition-all shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>+ New Exam Session</span>
              </button>

              <div className="bg-white/10 backdrop-blur border border-white/20 px-3.5 py-2 rounded-2xl text-center min-w-[85px]">
                <span className="text-[10px] font-bold text-blue-200 uppercase tracking-wider block">Active Setters</span>
                <span className="text-lg font-black text-emerald-300">{setters.filter(s => s.status === "active").length}</span>
              </div>
              <div className="bg-white/10 backdrop-blur border border-white/20 px-3.5 py-2 rounded-2xl text-center min-w-[85px]">
                <span className="text-[10px] font-bold text-blue-200 uppercase tracking-wider block">Assignments</span>
                <span className="text-lg font-black text-white">{filteredAssignments.length}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Tabs Bar */}
        <div className="bg-white rounded-2xl border border-zinc-200/80 p-1.5 shadow-sm mb-6 flex flex-wrap gap-2">
          <button
            onClick={() => setActiveTab("users")}
            className={`flex items-center gap-2 px-5 py-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${activeTab === "users"
              ? "bg-[#120c7a] text-white shadow-md"
              : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
          >
            <Users className="h-4 w-4" />
            <span>User Management</span>
            <span className={`ml-1 text-[10px] px-2 py-0.5 rounded-full font-black ${activeTab === "users" ? "bg-white/20 text-white" : "bg-zinc-100 text-zinc-600"
              }`}>
              {setters.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("patterns")}
            className={`flex items-center gap-2 px-5 py-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${activeTab === "patterns"
              ? "bg-[#120c7a] text-white shadow-md"
              : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
          >
            <Layers className="h-4 w-4" />
            <span>Question Paper Patterns</span>
            <span className={`ml-1 text-[10px] px-2 py-0.5 rounded-full font-black ${activeTab === "patterns" ? "bg-white/20 text-white" : "bg-zinc-100 text-zinc-600"
              }`}>
              {filteredPatterns.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("assignment")}
            className={`flex items-center gap-2 px-5 py-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${activeTab === "assignment"
              ? "bg-[#120c7a] text-white shadow-md"
              : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
          >
            <LinkIcon className="h-4 w-4" />
            <span>Assign Subject & Order Copy</span>
            <span className={`ml-1 text-[10px] px-2 py-0.5 rounded-full font-black ${activeTab === "assignment" ? "bg-white/20 text-white" : "bg-zinc-100 text-zinc-600"
              }`}>
              {filteredAssignments.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("submitted")}
            className={`flex items-center gap-2 px-5 py-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${activeTab === "submitted"
              ? "bg-[#120c7a] text-white shadow-md"
              : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
          >
            <FileCheck className="h-4 w-4" />
            <span>Submitted Question Papers</span>
            <span className="ml-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
              {filteredSubmittedAssignments.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("guidelines")}
            className={`flex items-center gap-2 px-5 py-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${activeTab === "guidelines"
              ? "bg-[#120c7a] text-white shadow-md"
              : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>QP Guidelines Config</span>
            <span className={`ml-1 text-[10px] px-2 py-0.5 rounded-full font-black ${activeTab === "guidelines" ? "bg-white/20 text-white" : "bg-zinc-100 text-zinc-600"
              }`}>
              {filteredGuidelines.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("scrutiny")}
            className={`flex items-center gap-2 px-5 py-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${activeTab === "scrutiny"
              ? "bg-[#120c7a] text-white shadow-md"
              : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
          >
            <ShieldCheck className="h-4 w-4 text-amber-300" />
            <span>QP Scrutiny Board</span>
            <span className={`ml-1 text-[10px] px-2 py-0.5 rounded-full font-black ${activeTab === "scrutiny" ? "bg-amber-400 text-black" : "bg-zinc-100 text-zinc-600"
              }`}>
              {scrutinyMembers.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("qpdesk")}
            className={`flex items-center gap-2 px-5 py-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${activeTab === "qpdesk"
              ? "bg-[#120c7a] text-white shadow-md"
              : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
          >
            <Printer className="h-4 w-4 text-emerald-400" />
            <span>QP Desk</span>
            <span className={`ml-1 text-[10px] px-2 py-0.5 rounded-full font-black ${activeTab === "qpdesk" ? "bg-emerald-400 text-black" : "bg-zinc-100 text-zinc-600"
              }`}>
              {testLockedAssignments.length}
            </span>
          </button>
        </div>

        {/* ========================================================================= */}
        {/* TAB 1: USER MANAGEMENT (EXTERNAL QUESTION PAPER SETTERS) */}
        {/* ========================================================================= */}
        {activeTab === "users" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Create New External Setter Form */}
            <div className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6 h-fit">
              <div className="flex items-center gap-3 mb-5 pb-3 border-b border-zinc-100">
                <div className="p-2.5 rounded-xl bg-blue-50 text-[#120c7a]">
                  <UserPlus className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-black text-[#120c7a]">Add External QP Setter</h2>
                  <p className="text-[11px] font-semibold text-zinc-500">Create new external setter credentials</p>
                </div>
              </div>

              {setterFeedback.message && (
                <div className={`p-3 rounded-xl mb-4 text-xs font-bold border flex items-start gap-2 ${setterFeedback.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-rose-50 border-rose-200 text-rose-800"
                  }`}>
                  {setterFeedback.type === "success" ? <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" /> : <AlertCircle className="h-4 w-4 text-rose-600 mt-0.5 shrink-0" />}
                  <div className="break-all">{setterFeedback.message}</div>
                </div>
              )}

              <form onSubmit={handleCreateSetter} className="space-y-4">
                <div>
                  <label className={labelCls}>
                    Setter Full Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Dr. K. Ramesh"
                    value={newSetterName}
                    onChange={(e) => setNewSetterName(e.target.value)}
                    className={inputCls}
                    required
                  />
                </div>

                <div>
                  <label className={labelCls}>
                    External College / Institution Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. PSG College of Technology, Coimbatore"
                    value={newSetterCollege}
                    onChange={(e) => setNewSetterCollege(e.target.value)}
                    className={inputCls}
                    required
                  />
                </div>

                <div>
                  <label className={labelCls}>
                    Email Address <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="email"
                    placeholder="e.g. ramesh@psgtech.ac.in"
                    value={newSetterEmail}
                    onChange={(e) => setNewSetterEmail(e.target.value)}
                    className={inputCls}
                    required
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className={labelCls}>Generated Password</label>
                    <button
                      type="button"
                      onClick={generatePassword}
                      className="text-[11px] font-bold text-[#120c7a] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3 text-amber-500" /> Auto Generate
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="Enter or generate password"
                      value={newSetterPassword}
                      onChange={(e) => setNewSetterPassword(e.target.value)}
                      className={`${inputCls} font-mono text-indigo-900 font-bold bg-zinc-50/50 pr-9`}
                    />
                    <Lock className="h-4 w-4 text-zinc-400 absolute right-3 top-3" />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={creatingSetter}
                  className="w-full bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold py-3 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-xs cursor-pointer disabled:opacity-50"
                >
                  {creatingSetter ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>Creating Setter Account...</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" />
                      <span>Generate Credentials & Create User</span>
                    </>
                  )}
                </button>
              </form>
            </div>

            {/* External Setters Table Directory */}
            <div className="lg:col-span-2 bg-white rounded-3xl border border-zinc-200 shadow-sm p-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6 pb-4 border-b border-zinc-100">
                <div>
                  <h2 className="text-base font-black text-[#120c7a] flex items-center gap-2">
                    <Users className="h-5 w-5 text-indigo-600" />
                    External Question Paper Setters Directory
                  </h2>
                  <p className="text-xs font-semibold text-zinc-500 mt-0.5">
                    Enable or disable external setter access at any time.
                  </p>
                </div>

                <div className="relative w-full sm:w-64">
                  <input
                    type="text"
                    placeholder="Search by name, college, email..."
                    value={setterSearch}
                    onChange={(e) => setSetterSearch(e.target.value)}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl pl-9 pr-3 py-2 text-xs text-zinc-800 font-medium placeholder-zinc-400 focus:outline-none focus:border-[#120c7a]"
                  />
                  <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-2.5" />
                </div>
              </div>

              {loadingSetters ? (
                <div className="py-12 text-center text-zinc-500 flex flex-col items-center justify-center gap-2">
                  <RefreshCw className="h-6 w-6 animate-spin text-[#120c7a]" />
                  <span className="text-xs font-bold">Loading external setters directory...</span>
                </div>
              ) : filteredSetters.length === 0 ? (
                <div className="py-12 text-center border-2 border-dashed border-zinc-200 rounded-2xl p-6 text-zinc-500">
                  <Users className="h-10 w-10 mx-auto mb-2 text-zinc-400" />
                  <p className="font-extrabold text-zinc-800 text-sm">No External Setters Found</p>
                  <p className="text-xs text-zinc-500 mt-1">Use the form on the left to add a new external question paper setter.</p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-zinc-200 rounded-2xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-zinc-50 text-zinc-600 uppercase tracking-wider font-black border-b border-zinc-200">
                        <th className="py-3.5 px-4">Setter Details</th>
                        <th className="py-3.5 px-4">College / Institution</th>
                        <th className="py-3.5 px-4">Credentials</th>
                        <th className="py-3.5 px-4 text-center">Status</th>
                        <th className="py-3.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {filteredSetters.map((s) => (
                        <tr key={s.id} className="hover:bg-blue-50/30 transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="font-extrabold text-zinc-900 text-xs">{s.name}</div>
                            <div className="text-zinc-500 text-[11px] font-medium">{s.email}</div>
                          </td>
                          <td className="py-3.5 px-4 text-zinc-700 font-semibold text-xs">
                            {s.collegeName}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-mono text-indigo-900 text-xs bg-zinc-100 px-2.5 py-1 rounded-lg border border-zinc-200 inline-flex items-center gap-1.5 font-bold">
                              <Lock className="h-3 w-3 text-zinc-500" />
                              <span>{s.password || "••••••••"}</span>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-center">
                            <button
                              onClick={() => handleToggleSetterStatus(s)}
                              className={`px-3 py-1 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1.5 transition-all cursor-pointer border ${s.status === "active"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                : "bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100"
                                }`}
                            >
                              {s.status === "active" ? (
                                <>
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                  <span>Active</span>
                                </>
                              ) : (
                                <>
                                  <XCircle className="h-3.5 w-3.5 text-rose-600" />
                                  <span>Disabled</span>
                                </>
                              )}
                            </button>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              <button
                                onClick={() => handleToggleSetterStatus(s)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border ${s.status === "active"
                                  ? "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                                  : "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                  }`}
                              >
                                {s.status === "active" ? "Disable" : "Enable"}
                              </button>

                              <button
                                onClick={() => handleDeleteSetter(s.id)}
                                className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-all cursor-pointer"
                                title="Delete Setter"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 2: ESE QUESTION PATTERN CONFIGURATION & MULTI-COURSE ASSIGNMENT */}
        {/* ========================================================================= */}
        {activeTab === "patterns" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Dynamic ESE Question Paper Pattern Builder */}
            <div className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6">
              <div className="flex items-center justify-between mb-5 pb-3 border-b border-zinc-100">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-blue-50 text-[#120c7a]">
                    <Layers className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-black text-[#120c7a]">
                        {editingPatternId ? "Edit Question Paper Pattern" : "Create ESE Question Paper Pattern"}
                      </h2>
                      {editingPatternId && (
                        <span className="text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full">
                          Editing Mode
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-semibold text-zinc-500">Add any number of custom sections/parts</p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {editingPatternId && (
                    <button
                      type="button"
                      onClick={handleCancelEditPattern}
                      className="px-2.5 py-1 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 border border-zinc-300 text-xs font-bold transition-all cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <div className="text-right">
                    <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">Calculated Marks</span>
                    <span className="text-base font-black text-emerald-700">{calculatedTotalMarks} Marks</span>
                  </div>
                </div>
              </div>

              <form onSubmit={handleCreatePattern} className="space-y-4">
                <div>
                  <label className={labelCls}>
                    Pattern Title <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. ESE Autonomous Pattern 100 Marks (Part A + Part B + Part C)"
                    value={newPatternTitle}
                    onChange={(e) => setNewPatternTitle(e.target.value)}
                    className={inputCls}
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Exam Duration</label>
                    <input
                      type="text"
                      value={newPatternDuration}
                      onChange={(e) => setNewPatternDuration(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Total Maximum Marks</label>
                    <input
                      type="number"
                      value={calculatedTotalMarks}
                      readOnly
                      className={`${inputCls} bg-zinc-50 text-emerald-700 font-extrabold cursor-not-allowed`}
                    />
                  </div>
                </div>

                {/* DYNAMIC PATTERN SECTIONS BUILDER */}
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-black text-[#120c7a] uppercase tracking-wider">
                      Pattern Question Sections ({newPatternSections.length} Parts)
                    </label>
                    <button
                      type="button"
                      onClick={handleAddSection}
                      className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#120c7a] border border-blue-200 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Part / Section</span>
                    </button>
                  </div>

                  {newPatternSections.map((sec, idx) => {
                    let startQNo = 1;
                    for (let p = 0; p < idx; p++) {
                      startQNo += Number(newPatternSections[p].count || 0);
                    }
                    const secTotalMarks = (Array.isArray(sec.questionConfig) && sec.questionConfig.length > 0)
                      ? sec.questionConfig.reduce((acc, q) => acc + (Number(q.marks) || 0), 0)
                      : ((sec.count || 0) * (sec.marksPerQ || 0));

                    return (
                      <div key={idx} className="p-4 sm:p-5 rounded-2xl bg-zinc-50 border border-zinc-200 space-y-4 relative group">
                        {/* Section Header */}
                        <div className="flex items-center justify-between border-b border-zinc-200 pb-2.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <input
                              type="text"
                              value={sec.name}
                              onChange={(e) => {
                                const updated = [...newPatternSections];
                                updated[idx].name = e.target.value;
                                setNewPatternSections(updated);
                              }}
                              className="bg-white border border-zinc-200 rounded-lg px-2.5 py-1 text-xs font-black text-[#120c7a] w-32 shadow-2xs"
                              placeholder="Section Name"
                            />
                            <span className="text-[11px] text-zinc-500 font-extrabold bg-white border border-zinc-200 px-2.5 py-1 rounded-md">
                              Total: <span className="text-emerald-700">{secTotalMarks} Marks</span>
                            </span>
                            <span className="text-[10px] text-zinc-400 font-bold hidden sm:inline">
                              (Q.{startQNo} to Q.{startQNo + (Number(sec.count) || 1) - 1})
                            </span>
                          </div>

                          {newPatternSections.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSection(idx)}
                              className="p-1 rounded-lg text-rose-600 hover:bg-rose-100 border border-transparent hover:border-rose-200 transition-all cursor-pointer"
                              title="Remove Section"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        {/* Basic Metrics Row: No. of Questions, Default Marks per Q, Choice Type */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-zinc-500 mb-1">No. of Questions</label>
                            <input
                              type="number"
                              min="1"
                              value={sec.count}
                              onChange={(e) => handleSectionCountChange(idx, e.target.value)}
                              className="w-full bg-white border border-zinc-200 rounded-lg px-2.5 py-1.5 text-xs text-zinc-800 font-bold"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-zinc-500 mb-1">Default Marks per Q</label>
                            <input
                              type="number"
                              min="1"
                              value={sec.marksPerQ}
                              onChange={(e) => handleSectionMarksPerQChange(idx, e.target.value)}
                              className="w-full bg-white border border-zinc-200 rounded-lg px-2.5 py-1.5 text-xs text-zinc-800 font-bold"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-zinc-500 mb-1">Choice Type</label>
                            <select
                              value={sec.choiceType}
                              onChange={(e) => {
                                const updated = [...newPatternSections];
                                updated[idx].choiceType = e.target.value;
                                setNewPatternSections(updated);
                              }}
                              className="w-full bg-white border border-zinc-200 rounded-lg px-2 py-1.5 text-xs text-zinc-800 font-bold"
                            >
                              <option value="compulsory">Compulsory</option>
                              <option value="either_or">Either-OR (Internal)</option>
                              <option value="any_n">Choice of N</option>
                            </select>
                          </div>
                        </div>

                        {/* Sub-parts Splitting Option Toggle Row */}
                        <div className="p-3 bg-white border border-zinc-200 rounded-xl space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <label className="text-[11px] font-black text-zinc-800 uppercase tracking-wider block">
                                Allow Sub-parts Splitting Option?
                              </label>
                              <p className="text-[10px] text-zinc-500 font-semibold mt-0.5">
                                {sec.allowSubparts
                                  ? "✓ Setters CAN split questions in this section into sub-parts (e.g. i, ii). Sub-part marks are editable."
                                  : "✕ Disabled: Single question only. Sub-part split prompt will be completely HIDDEN in setter workbench."}
                              </p>
                            </div>

                            <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-lg border border-zinc-200">
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = [...newPatternSections];
                                  updated[idx].allowSubparts = false;
                                  setNewPatternSections(updated);
                                }}
                                className={`px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                                  !sec.allowSubparts
                                    ? "bg-rose-600 text-white shadow-xs"
                                    : "bg-transparent text-zinc-600 hover:text-zinc-900"
                                }`}
                              >
                                ✕ Disabled
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = [...newPatternSections];
                                  updated[idx].allowSubparts = true;
                                  setNewPatternSections(updated);
                                }}
                                className={`px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                                  sec.allowSubparts
                                    ? "bg-emerald-600 text-white shadow-xs"
                                    : "bg-transparent text-zinc-600 hover:text-zinc-900"
                                }`}
                              >
                                ✓ Enabled
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Section Instructions */}
                        <div>
                          <label className="block text-[10px] font-bold text-zinc-500 mb-1">Section Instructions</label>
                          <input
                            type="text"
                            value={sec.instructions}
                            onChange={(e) => {
                              const updated = [...newPatternSections];
                              updated[idx].instructions = e.target.value;
                              setNewPatternSections(updated);
                            }}
                            className="w-full bg-white border border-zinc-200 rounded-lg px-2.5 py-1 text-xs text-zinc-700 font-semibold"
                            placeholder="e.g. Answer ALL Questions"
                          />
                        </div>

                        {/* Question-wise CO & Marks Mapping (CO1 to CO5 and Marks) */}
                        <div className="bg-white border border-zinc-200 rounded-xl p-3 space-y-2.5">
                          <div className="flex items-center justify-between flex-wrap gap-2 border-b border-zinc-100 pb-2">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-black text-[#120c7a] uppercase tracking-wide">
                                Question-wise CO & Marks Mapping
                              </span>
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                {sec.count} Questions
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleAutoDistributeCos(idx)}
                              className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-extrabold flex items-center gap-1 cursor-pointer transition-all shadow-2xs"
                              title="Automatically distribute CO1, CO2, CO3, CO4, CO5 across questions"
                            >
                              <Sparkles className="h-3 w-3 text-indigo-600" />
                              <span>Auto Distribute CO1–CO5</span>
                            </button>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 max-h-56 overflow-y-auto p-1">
                            {Array.from({ length: Number(sec.count) || 1 }, (_, qI) => {
                              const qCfg = sec.questionConfig?.[qI] || {
                                qIndex: qI + 1,
                                co: `CO${(qI % 5) + 1}`,
                                marks: sec.marksPerQ || 2
                              };
                              const actualQNo = startQNo + qI;

                              return (
                                <div key={qI} className="p-2 rounded-lg bg-zinc-50 border border-zinc-200 space-y-1.5 shadow-2xs">
                                  <div className="flex items-center justify-between text-[11px] font-black text-[#120c7a]">
                                    <span>Q.{actualQNo} {sec.choiceType === "either_or" ? "(a/b)" : ""}</span>
                                  </div>

                                  <div className="space-y-1">
                                    <div>
                                      <label className="block text-[9px] font-bold text-zinc-400">CO (CO1-CO5)</label>
                                      <select
                                        value={qCfg.co || `CO${(qI % 5) + 1}`}
                                        onChange={(e) => handleUpdateQuestionInPattern(idx, qI, "co", e.target.value)}
                                        className="w-full bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 text-xs font-black text-[#120c7a] cursor-pointer"
                                      >
                                        <option value="CO1">CO1</option>
                                        <option value="CO2">CO2</option>
                                        <option value="CO3">CO3</option>
                                        <option value="CO4">CO4</option>
                                        <option value="CO5">CO5</option>
                                      </select>
                                    </div>

                                    <div>
                                      <label className="block text-[9px] font-bold text-zinc-400">Marks</label>
                                      <input
                                        type="number"
                                        min="1"
                                        value={qCfg.marks ?? (sec.marksPerQ || 2)}
                                        onChange={(e) => handleUpdateQuestionInPattern(idx, qI, "marks", e.target.value)}
                                        className="w-full bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 text-xs font-black text-emerald-800 text-center"
                                      />
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="submit"
                  disabled={savingPattern}
                  className="w-full bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-xs cursor-pointer"
                >
                  <Layers className="h-4 w-4" />
                  <span>
                    {editingPatternId
                      ? `Update Question Paper Pattern (${calculatedTotalMarks} Marks)`
                      : `Save Question Paper Pattern (${calculatedTotalMarks} Marks)`}
                  </span>
                </button>
              </form>

              {/* Created ESE Question Paper Patterns List */}
              <div className="mt-6 pt-6 border-t border-zinc-200">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-[#120c7a]" />
                    <h3 className="text-xs font-black text-[#120c7a] uppercase tracking-wider">
                      Created Patterns Directory ({filteredPatterns.length})
                    </h3>
                  </div>
                  <span className="text-[10px] text-zinc-500 font-bold">Click pattern to view details</span>
                </div>

                {filteredPatterns.length === 0 ? (
                  <div className="p-4 text-center border border-dashed border-zinc-200 rounded-2xl bg-zinc-50 text-zinc-500 text-xs">
                    No patterns created yet for {selectedExamSession || "active session"}. Create your first pattern above.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                    {filteredPatterns.map((p) => {
                      const mappedCount = Object.values(coursePatternMap).filter(id => id === p.id).length;
                      return (
                        <div
                          key={p.id}
                          className="p-3.5 rounded-2xl border border-zinc-200 bg-white hover:border-[#120c7a]/40 transition-all flex items-center justify-between gap-3 shadow-2xs group"
                        >
                          <div
                            onClick={() => setViewPatternDetailsModal(p)}
                            className="min-w-0 flex-1 cursor-pointer"
                          >
                            <div className="font-extrabold text-zinc-900 text-xs line-clamp-1 group-hover:text-[#120c7a] transition-colors">
                              {p.title}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-1">
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                                {p.totalMarks} Marks
                              </span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-600 border border-zinc-200">
                                {p.duration || "3 Hours"}
                              </span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                                {p.sections?.length || 0} Parts
                              </span>
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200">
                                {mappedCount} Subjects Mapped
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setViewPatternDetailsModal(p)}
                              className="px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#120c7a] border border-blue-200 text-xs font-black inline-flex items-center gap-1 cursor-pointer transition-all shadow-xs"
                              title="View Pattern Details & Mapped Subjects"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>Details</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleEditPattern(p)}
                              className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-black inline-flex items-center gap-1 cursor-pointer transition-all shadow-xs"
                              title="Edit Question Paper Pattern"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDeletePattern(p.id)}
                              className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-all cursor-pointer"
                              title="Delete Pattern"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Assign Pattern to Multiple Courses Grid (Matching IAScheduleCreation filters) */}
            <div className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6 flex flex-col">
              <div className="flex items-center gap-3 mb-5 pb-3 border-b border-zinc-100">
                <div className="p-2.5 rounded-xl bg-blue-50 text-[#120c7a]">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-black text-[#120c7a]">Assign Pattern to Multiple Courses</h2>
                  <p className="text-[11px] font-semibold text-zinc-500">Filter courses by Programme, Batch & Semester to map pattern</p>
                </div>
              </div>

              <div className="space-y-4 flex-1 flex flex-col">
                {/* Select Pattern */}
                <div>
                  <label className={labelCls}>
                    Select Question Paper Pattern <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={selectedPatternForAssign}
                    onChange={(e) => setSelectedPatternForAssign(e.target.value)}
                    className={inputCls}
                  >
                    {filteredPatterns.length === 0 ? (
                      <option value="">-- No ESE Patterns Created Yet for Active Session --</option>
                    ) : (
                      <>
                        <option value="">-- Choose Pattern --</option>
                        {filteredPatterns.map(p => (
                          <option key={p.id} value={p.id}>
                            {p.title} ({p.totalMarks} Marks - {p.duration})
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                </div>

                {/* FILTERS MATCHING IAScheduleCreation: Programme, Batch, Semester & Auto Regulation */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Programme</label>
                    <select
                      value={selectedProgramme}
                      onChange={(e) => setSelectedProgramme(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">All Programmes</option>
                      {programmes.map(p => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelCls}>Batch Year</label>
                    <select
                      value={assignBatch}
                      onChange={(e) => setAssignBatch(e.target.value)}
                      className={inputCls}
                    >
                      {availableBatches.map(b => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {/* REGULATION IS AUTO-SELECTED BASED ON BATCH & READ-ONLY (DISABLED) */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-black text-zinc-500 uppercase tracking-wider block">Regulation</label>
                      <span className="text-[10px] font-extrabold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 inline-flex items-center gap-1">
                        <Lock className="h-3 w-3" /> Auto-Selected
                      </span>
                    </div>
                    <input
                      type="text"
                      value={autoRegulation ? `R-${autoRegulation.replace(/^AU\s*-\s*/i, '')}` : "R-2021"}
                      disabled
                      className={`${inputCls} bg-zinc-100 text-zinc-500 font-extrabold cursor-not-allowed border-zinc-300`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Semester</label>
                    <select
                      value={assignSemester}
                      onChange={(e) => setAssignSemester(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">All Semesters</option>
                      {Array.from({ length: 8 }, (_, i) => String(i + 1)).map(sem => (
                        <option key={sem} value={sem}>Semester {sem}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* LIVE COURSE SEARCH BAR */}
                <div>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="Search course by code or title..."
                      value={courseSearchQuery}
                      onChange={(e) => setCourseSearchQuery(e.target.value)}
                      className="w-full bg-white border border-zinc-300 rounded-xl pl-9 pr-4 py-2.5 text-xs text-zinc-800 font-semibold placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 shadow-xs"
                    />
                    <Search className="h-4 w-4 text-zinc-400 absolute left-3 top-3" />
                  </div>
                </div>

                {/* Dynamic Course List Checkboxes */}
                <div className="flex-1 flex flex-col min-h-[220px]">
                  <div className="flex items-center justify-between mb-2">
                    <label className={labelCls}>
                      Select Courses ({selectedCoursesToAssign.length} selected / {filteredSubjects.length} available)
                    </label>
                    {filteredSubjects.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedCoursesToAssign.length === filteredSubjects.length) {
                            setSelectedCoursesToAssign([]);
                          } else {
                            setSelectedCoursesToAssign(filteredSubjects.map(s => s.code));
                          }
                        }}
                        className="text-[11px] font-bold text-[#120c7a] hover:underline cursor-pointer"
                      >
                        {selectedCoursesToAssign.length === filteredSubjects.length ? "Clear All" : "Select All"}
                      </button>
                    )}
                  </div>

                  {loadingSubjects ? (
                    <div className="py-12 text-center text-zinc-500 flex flex-col items-center justify-center gap-2">
                      <RefreshCw className="h-6 w-6 animate-spin text-[#120c7a]" />
                      <span className="text-xs font-bold">Loading real subjects from Firestore...</span>
                    </div>
                  ) : filteredSubjects.length === 0 ? (
                    <div className="py-12 text-center border border-zinc-200 rounded-2xl bg-zinc-50 text-zinc-500">
                      <BookOpen className="h-8 w-8 mx-auto mb-2 text-zinc-400" />
                      <p className="font-extrabold text-zinc-800 text-xs">No Matching Subjects Found</p>
                      <p className="text-[11px] text-zinc-500 mt-1">Try changing Programme, Semester or Search query.</p>
                    </div>
                  ) : (
                    <div className="min-h-[360px] max-h-[540px] overflow-y-auto space-y-2.5 p-2 bg-zinc-50 border border-zinc-200 rounded-2xl flex-1">
                      {filteredSubjects.map(subj => {
                        const isSelected = selectedCoursesToAssign.includes(subj.code);
                        const assignedPId = coursePatternMap[subj.code];
                        const assignedP = patterns.find(p => p.id === assignedPId);

                        return (
                          <label
                            key={subj.code}
                            className={`flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-2xl border text-xs cursor-pointer transition-all gap-3 ${isSelected
                              ? "bg-blue-50/80 border-[#120c7a] text-zinc-900 shadow-xs"
                              : "bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-100/80"
                              }`}
                          >
                            <div className="flex items-start gap-3 flex-1 min-w-0">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedCoursesToAssign([...selectedCoursesToAssign, subj.code]);
                                  } else {
                                    setSelectedCoursesToAssign(selectedCoursesToAssign.filter(c => c !== subj.code));
                                  }
                                }}
                                className="mt-1 rounded border-zinc-300 text-[#120c7a] focus:ring-[#120c7a] shrink-0"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap mb-1">
                                  <span className="font-mono font-black text-[#120c7a] text-xs px-2 py-0.5 rounded bg-blue-100/70 border border-blue-200/80">
                                    {subj.code}
                                  </span>

                                  {subj.isCommon ? (
                                    <span className="text-[10px] font-black text-purple-800 bg-purple-100 border border-purple-300 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                                      <span className="w-1.5 h-1.5 rounded-full bg-purple-600 animate-pulse"></span>
                                      {subj.deptDisplay}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-extrabold text-zinc-700 bg-zinc-100 border border-zinc-200 px-2 py-0.5 rounded-md">
                                      {subj.department}
                                    </span>
                                  )}

                                  <span className="text-[10px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                                    Sem {subj.semester}
                                  </span>
                                </div>

                                <div className="text-zinc-900 font-bold text-xs leading-snug break-words mt-1">
                                  {subj.title}
                                </div>
                              </div>
                            </div>

                            <div className="shrink-0 self-start sm:self-center">
                              {assignedP ? (
                                <span className="text-[10px] font-black px-2.5 py-1 rounded-xl bg-emerald-100/90 text-emerald-800 border border-emerald-300 whitespace-nowrap shadow-2xs inline-block">
                                  ✓ {assignedP.title.split("(")[0].trim()}
                                </span>
                              ) : (
                                <span className="text-[10px] font-bold px-2.5 py-1 rounded-xl bg-amber-50 text-amber-800 border border-amber-300/80 whitespace-nowrap inline-block">
                                  No Pattern Mapped
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleAssignPatternToSelectedCourses}
                  disabled={assigningPatternToCourses || selectedCoursesToAssign.length === 0}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-xs cursor-pointer disabled:opacity-50 mt-4"
                >
                  {assigningPatternToCourses ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>Mapping Pattern to Courses...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Assign Selected Pattern to {selectedCoursesToAssign.length} Course(s)</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 3: SETTER SUBJECT ASSIGNMENT & ORDER COPY LINK GENERATION */}
        {/* ========================================================================= */}
        {activeTab === "assignment" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Assignment Configuration Form */}
            <div className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6">
              <div className="flex items-center gap-3 mb-5 pb-3 border-b border-zinc-100">
                <div className="p-2.5 rounded-xl bg-blue-50 text-[#120c7a]">
                  <LinkIcon className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-black text-[#120c7a]">Question Paper Setter Assignment & Link Generator</h2>
                  <p className="text-[11px] font-semibold text-zinc-500">Assign external setter and generate secure access order link</p>
                </div>
              </div>

              <div className="space-y-4">
                {/* Programme, Batch, Semester Filters */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Programme</label>
                    <select
                      value={selectedProgramme}
                      onChange={(e) => setSelectedProgramme(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">All Programmes</option>
                      {programmes.map(p => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelCls}>Batch Year</label>
                    <select
                      value={assignBatch}
                      onChange={(e) => setAssignBatch(e.target.value)}
                      className={inputCls}
                    >
                      {availableBatches.map(b => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-black text-zinc-500 uppercase tracking-wider block">Regulation</label>
                      <span className="text-[10px] font-extrabold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 inline-flex items-center gap-1">
                        <Lock className="h-3 w-3" /> Auto-Selected
                      </span>
                    </div>
                    <input
                      type="text"
                      value={autoRegulation ? `R-${autoRegulation.replace(/^AU\s*-\s*/i, '')}` : "R-2021"}
                      disabled
                      className={`${inputCls} bg-zinc-100 text-zinc-500 font-extrabold cursor-not-allowed border-zinc-300`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Semester</label>
                    <select
                      value={assignSemester}
                      onChange={(e) => setAssignSemester(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">All Semesters</option>
                      {Array.from({ length: 8 }, (_, i) => String(i + 1)).map(sem => (
                        <option key={sem} value={sem}>Semester {sem}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Course Selection with Search (Pattern-Mapped Subjects Only) */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className={labelCls}>
                      Select Subject / Course <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[10px] font-extrabold text-[#120c7a] bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                      Pattern Mapped Subjects Only
                    </span>
                  </div>
                  <select
                    value={assSubjectCode}
                    onChange={(e) => setAssSubjectCode(e.target.value)}
                    className={inputCls}
                  >
                    {mappedSubjectsForTab3.length === 0 ? (
                      <option value="">-- No Pattern-Mapped Subjects Available for Selected Filter --</option>
                    ) : (
                      <>
                        <option value="">-- Choose Mapped Subject ({mappedSubjectsForTab3.length} available) --</option>
                        {mappedSubjectsForTab3.map(s => {
                          const existingAss = filteredAssignments.find(
                            (a) => (a.subjectCode === s.code || a.courseCode === s.code) && a.setterName
                          );
                          return (
                            <option key={s.code} value={s.code}>
                              {s.code} - {s.title} ({s.deptDisplay} | Sem {s.semester})
                              {existingAss ? ` — [Assigned: ${existingAss.setterName}]` : ""}
                            </option>
                          );
                        })}
                      </>
                    )}
                  </select>

                  {mappedSubjectsForTab3.length === 0 && (
                    <div className="mt-2.5 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                        <span className="font-semibold text-[11px]">
                          No subjects have an ESE Pattern mapped yet for this filter. Map patterns under 'Question Paper Patterns' tab first.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab("patterns")}
                        className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[10px] font-bold transition-all shrink-0 ml-2 cursor-pointer shadow-xs"
                      >
                        Assign Pattern Now
                      </button>
                    </div>
                  )}
                </div>

                {/* Pattern Check Status Banner */}
                {assSubjectCode && (
                  <div className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between ${currentSubjectPatternObj
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                    : "bg-rose-50 border-rose-200 text-rose-800"
                    }`}>
                    <div className="flex items-center gap-2">
                      {currentSubjectPatternObj ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                      )}
                      <div>
                        {currentSubjectPatternObj ? (
                          <>
                            <span className="font-extrabold text-emerald-900">Pattern Mapped: </span>
                            <span>{currentSubjectPatternObj.title} ({currentSubjectPatternObj.totalMarks} Marks)</span>
                          </>
                        ) : (
                          <>
                            <span className="font-extrabold text-rose-900">No ESE Pattern Mapped! </span>
                            <span>Assign a pattern under 'Question Patterns' tab first.</span>
                          </>
                        )}
                      </div>
                    </div>

                    {currentSubjectPatternObj ? (
                      <button
                        type="button"
                        onClick={() => setViewPatternDetailsModal(currentSubjectPatternObj)}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold transition-all shrink-0 ml-2 cursor-pointer inline-flex items-center gap-1 shadow-xs"
                      >
                        <Eye className="h-3 w-3" />
                        <span>View Details</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveTab("patterns")}
                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-bold transition-all shrink-0 ml-2 cursor-pointer"
                      >
                        Assign Now
                      </button>
                    )}
                  </div>
                )}

                {/* External Setter Picker */}
                <div>
                  <label className={labelCls}>
                    Assign External Question Paper Setter <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={assSetterId}
                    onChange={(e) => setAssSetterId(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">-- Choose Active External Setter --</option>
                    {setters.filter(s => s.status === "active").map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.collegeName}) - {s.email}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Question Bank Document Link (OneDrive / Cloud Share Link) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className={labelCls}>
                      Question Bank Document Link <span className="text-zinc-400 font-normal">(Optional)</span>
                    </label>
                    <span className="text-[11px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-md">
                      OneDrive / SharePoint "Anyone can view" Link
                    </span>
                  </div>

                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-amber-600">
                      <LinkIcon className="h-4 w-4" />
                    </div>
                    <input
                      type="url"
                      placeholder="Paste OneDrive / SharePoint link (e.g. https://ckcet-my.sharepoint.com/... or 1drv.ms/...)"
                      value={qbLink}
                      onChange={(e) => setQbLink(e.target.value)}
                      className="w-full bg-[#f8fafc] border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-900 font-semibold placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/15 transition-all shadow-inner"
                    />
                  </div>
                  <p className="text-[11px] text-zinc-500 font-medium mt-1">
                    Paste OneDrive / SharePoint link, or Google Drive ("Anyone with link") link for direct in-app preview.
                  </p>
                </div>

                {/* Syllabus Document Link (OneDrive / Cloud Share Link) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className={labelCls}>
                      Course Syllabus Document Link <span className="text-zinc-400 font-normal">(Optional)</span>
                    </label>
                    <span className="text-[11px] font-extrabold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-md">
                      OneDrive / SharePoint / Google Drive Link
                    </span>
                  </div>

                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#120c7a]">
                      <LinkIcon className="h-4 w-4" />
                    </div>
                    <input
                      type="url"
                      placeholder="Paste OneDrive / SharePoint / Google Drive link"
                      value={syllabusLink}
                      onChange={(e) => setSyllabusLink(e.target.value)}
                      className="w-full bg-[#f8fafc] border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-900 font-semibold placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/15 transition-all shadow-inner"
                    />
                  </div>
                  <p className="text-[11px] text-zinc-500 font-medium mt-1">
                    Paste OneDrive / SharePoint or Google Drive ("Anyone can view") link. Embedded seamlessly for external setters.
                  </p>
                </div>

                {/* Number of Question Paper Sets & Submission Deadline Configuration */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-2xl bg-amber-50/50 border border-amber-200/80">
                  {/* Number of Sets Choice (1 Set vs 2 Sets) */}
                  <div className="space-y-2">
                    <label className={labelCls}>
                      No. of Question Paper Sets <span className="text-rose-500">*</span>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setAssNumSets(1)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${assNumSets === 1 ? "bg-white border-[#120c7a] ring-2 ring-[#120c7a]/20 shadow-xs" : "bg-white/60 border-zinc-200 hover:bg-white"}`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-black text-[#120c7a]">1 Set</span>
                          <span className={`h-3 w-3 rounded-full border flex items-center justify-center ${assNumSets === 1 ? "bg-[#120c7a] border-[#120c7a]" : "border-zinc-300"}`}>
                            {assNumSets === 1 && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                          </span>
                        </div>
                        <p className="text-[10px] text-zinc-500 font-semibold">Single Paper (Set A)</p>
                        <span className="inline-block mt-1 text-[10px] font-black text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                          ₹2,000 Remun.
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setAssNumSets(2)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${assNumSets === 2 ? "bg-white border-[#120c7a] ring-2 ring-[#120c7a]/20 shadow-xs" : "bg-white/60 border-zinc-200 hover:bg-white"}`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-black text-[#120c7a]">2 Sets</span>
                          <span className={`h-3 w-3 rounded-full border flex items-center justify-center ${assNumSets === 2 ? "bg-[#120c7a] border-[#120c7a]" : "border-zinc-300"}`}>
                            {assNumSets === 2 && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                          </span>
                        </div>
                        <p className="text-[10px] text-zinc-500 font-semibold">Dual Papers (Set A & B)</p>
                        <span className="inline-block mt-1 text-[10px] font-black text-indigo-800 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">
                          ₹3,000 Remun.
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Submission Deadline Date Picker */}
                  <div className="space-y-2">
                    <label className={labelCls}>
                      Last Date for Submission <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-zinc-400">
                        <Calendar className="h-4 w-4" />
                      </div>
                      <input
                        type="date"
                        value={assDeadline}
                        onChange={(e) => setAssDeadline(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-3 py-2.5 text-xs text-slate-900 font-semibold focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/15 transition-all shadow-inner"
                        required
                      />
                    </div>
                    <p className="text-[10px] text-zinc-500 font-semibold">
                      Specified in the appointment letter and agreement terms.
                    </p>
                  </div>
                </div>

                {/* Official Signatory & Digital Signature Card (Directly from User Profile) */}
                <div className="p-4 rounded-2xl bg-gradient-to-r from-slate-50 to-indigo-50/50 border border-slate-200/90 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-blue-100 text-[#120c7a]">
                        <ShieldCheck className="h-4 w-4" />
                      </div>
                      <div>
                        <span className="text-xs font-black text-slate-900 block">
                          Official Signatory & Profile Signature
                        </span>
                        <span className="text-[10px] text-slate-500 font-semibold">
                          Automatically resolved from your active CKCET staff profile
                        </span>
                      </div>
                    </div>
                    {activeCoeSignature ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 shadow-2xs">
                        <CheckCircle2 className="h-3 w-3 text-emerald-600" /> Profile Signature Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                        Profile Signature Missing
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2 border-t border-slate-200/60">
                    <div className="space-y-0.5">
                      <p className="text-xs font-bold text-slate-900">{activeSignatoryName}</p>
                      <p className="text-[11px] font-semibold text-[#120c7a]">{activeSignatoryTitle}</p>
                      <p className="text-[10px] text-slate-500">C.K. College of Engineering & Technology</p>
                    </div>

                    <div className="flex items-center gap-2">
                      {activeCoeSignature ? (
                        <div className="flex flex-col items-end">
                          <img
                            src={activeCoeSignature}
                            alt="Profile Signature"
                            className="h-11 w-32 object-contain bg-white rounded-xl border border-slate-300 p-1 shadow-2xs mix-blend-multiply"
                          />
                          <span className="text-[9px] text-slate-400 font-semibold mt-0.5">
                            Auto-synced from User Profile
                          </span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl font-bold">
                          Add signature under Profile in top navbar
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Automatic Appointment Order Generation Banner */}
                <div className="p-3.5 rounded-2xl bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 text-xs text-[#120c7a] flex items-center gap-3 shadow-xs">
                  <ShieldCheck className="h-6 w-6 text-blue-700 shrink-0" />
                  <div className="flex-1">
                    <span className="font-extrabold block">
                      ✓ Official Appointment Order Copy will be Generated Automatically
                    </span>
                    <span className="text-[11px] text-slate-600 font-semibold">
                      Includes CKCET Autonomous Letterhead, QP Details, Remuneration Terms ({assNumSets === 2 ? "Rs. 3,000/- for 2 Sets" : "Rs. 2,000/- for 1 Set"}), and COE Digital Signature.
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleGenerateAssignmentLink}
                  disabled={creatingAssignment}
                  className="w-full bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-xs cursor-pointer disabled:opacity-50"
                >
                  {creatingAssignment ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>Generating Assignment & Link...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4 text-amber-300" />
                      <span>Generate Setter Appointment & Link</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Link Generation Output Card */}
            <div className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-3 mb-5 pb-3 border-b border-zinc-100">
                  <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700">
                    <ExternalLink className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-black text-[#120c7a]">Generated Setter Access Link & Credentials</h2>
                    <p className="text-[11px] font-semibold text-zinc-500">Copy and dispatch access details to faculty</p>
                  </div>
                </div>

                {generatedAssignment ? (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                      <span>Link generated successfully! Share the credentials and URL below with the setter.</span>
                    </div>

                    <div className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200 space-y-3 text-xs font-semibold text-zinc-800">
                      <div>
                        <span className="text-zinc-400 block text-[10px] uppercase font-black tracking-wider">Assigned Subject</span>
                        <span className="font-black text-[#120c7a] text-sm">{generatedAssignment.subjectCode} - {generatedAssignment.subjectTitle}</span>
                      </div>

                      <div>
                        <span className="text-zinc-400 block text-[10px] uppercase font-black tracking-wider">Setter Name & College</span>
                        <span className="font-bold text-zinc-900">{generatedAssignment.setterName} ({generatedAssignment.setterCollege})</span>
                      </div>

                      <div>
                        <span className="text-zinc-400 block text-[10px] uppercase font-black tracking-wider">Setter Login Email</span>
                        <span className="font-mono text-emerald-700 font-bold">{generatedAssignment.setterEmail}</span>
                      </div>

                      <div>
                        <span className="text-zinc-400 block text-[10px] uppercase font-black tracking-wider">Login Password</span>
                        <span className="font-mono text-indigo-900 font-bold">{generatedAssignment.setterPassword || "••••••••"}</span>
                      </div>

                      {/* Public Production URL (For Live Sharing) */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-zinc-500 text-[10px] uppercase font-black tracking-wider">
                            Public Production Access URL (For External Experts)
                          </span>
                          <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                            Live Domain
                          </span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white border border-zinc-300 font-mono text-[#120c7a] font-bold text-xs break-all select-all flex items-center justify-between gap-2 shadow-2xs">
                          <span className="truncate">
                            https://zonesynapse-ckcet-obe.pages.dev/coe-setter-login?assignmentId={generatedAssignment.id}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const pubUrl = `https://zonesynapse-ckcet-obe.pages.dev/coe-setter-login?assignmentId=${generatedAssignment.id}`;
                              navigator.clipboard.writeText(pubUrl);
                              alert("Public Production Link copied to clipboard!");
                            }}
                            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#120c7a] text-[10px] font-black rounded-lg border border-blue-200 shrink-0 cursor-pointer transition-all"
                          >
                            Copy Public Link
                          </button>
                        </div>
                      </div>

                      {/* Localhost Access URL (For Dev Testing) */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-zinc-500 text-[10px] uppercase font-black tracking-wider">
                            Localhost Access URL (For Local Testing)
                          </span>
                          <span className="text-[10px] font-black text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                            Local Dev Test
                          </span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white border border-zinc-300 font-mono text-amber-900 font-bold text-xs break-all select-all flex items-center justify-between gap-2 shadow-2xs">
                          <span className="truncate">
                            {window.location.origin}/coe-setter-login?assignmentId={generatedAssignment.id}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={`${window.location.origin}/coe-setter-login?assignmentId=${generatedAssignment.id}`}
                              target="_blank"
                              rel="noreferrer"
                              className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[10px] font-black rounded-lg border border-amber-300 cursor-pointer inline-flex items-center gap-1"
                            >
                              <ExternalLink className="h-3 w-3 text-amber-700" /> Open Local
                            </a>
                            <button
                              type="button"
                              onClick={() => {
                                const locUrl = `${window.location.origin}/coe-setter-login?assignmentId=${generatedAssignment.id}`;
                                navigator.clipboard.writeText(locUrl);
                                alert("Localhost Testing Link copied to clipboard!");
                              }}
                              className="px-2 py-1 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-[10px] font-black rounded-lg border border-zinc-300 cursor-pointer"
                            >
                              Copy Local
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-3">
                      <div className="flex items-center justify-between border-b border-indigo-100 pb-2">
                        <div className="flex items-center gap-2 text-indigo-900 font-extrabold text-xs">
                          <Mail className="h-4 w-4 text-indigo-700" />
                          <span>Official Email Invitation Draft</span>
                        </div>
                        <span className="text-[10px] font-black bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full border border-indigo-300">
                          Ready to Dispatch
                        </span>
                      </div>

                      {/* Email Subject Line */}
                      <div className="bg-white p-2.5 rounded-xl border border-indigo-100 text-xs">
                        <span className="text-zinc-400 text-[10px] uppercase font-black tracking-wider block mb-0.5">Subject:</span>
                        <span className="font-bold text-zinc-900">
                          End Semester Examinations – {generatedAssignment?.examSession || selectedExamSession || "Nov./Dec. 2026"} – Appointment of Question Paper Setter – Reg.
                        </span>
                      </div>

                      {/* Email Body Preview */}
                      <div className="bg-white p-3.5 rounded-xl border border-indigo-100 text-[11px] text-zinc-800 font-mono leading-relaxed max-h-64 overflow-y-auto whitespace-pre-wrap select-all">
                        {`Dear Prof. ${generatedAssignment.setterName || "Faculty"},
Good Morning!

Greetings from C.K. College of Engineering & Technology, Cuddalore!

Sub: End Semester Examinations – ${generatedAssignment?.examSession || selectedExamSession || "Nov./Dec. 2026"} – Appointment of Question Paper Setter – Reg.

I am, by direction, to inform you that you have been appointed as a Question Paper Setter for the End Semester Theory Examinations to be held in ${generatedAssignment?.examSession || selectedExamSession || "Nov./Dec. 2026"}, under the Autonomous Scheme of C.K. College of Engineering & Technology, for the subject mentioned below. You are requested to kindly set the question paper as per the prescribed format, syllabus, regulations and examination requirements.

The details of the question paper assignment are as follows:

QUESTION PAPER DETAILS:
• Department: ${formatDepartmentDisplay(generatedAssignment.department || "ECE")}
• Programme: ${generatedAssignment.programme || "B.E."}
• Regulations: ${generatedAssignment.regulation || "AU - R2021"}
• Semester: ${generatedAssignment.semester || "III"}
• Duration: ${generatedAssignment.duration || "3 Hours"}
• Max. Marks: ${generatedAssignment.maxMarks || "100"}

SUBJECT DETAILS:
• Subject Code: ${generatedAssignment.subjectCode}
• Subject Name: ${generatedAssignment.subjectTitle}
• No. of Question Papers: ${generatedAssignment.noOfQuestionPapers || "1"}
• Last Date for Submission: ${generatedAssignment.submissionDeadline || "10.10.2026"}

NEXT-GENERATION DIGITAL QP SETTING PLATFORM:
As part of our continuous efforts to strengthen the confidentiality, quality and efficiency of the Autonomous Examination System, CKCET has introduced a secure Digital Question Paper Setting & Management Platform for the ${generatedAssignment?.examSession || selectedExamSession || "Nov./Dec. 2026"} End Semester Examinations.

You are requested to use the portal for preparing and securely submitting the question paper within the stipulated deadline.

• Portal Link: https://zonesynapse-ckcet-obe.pages.dev/coe-setter-login?assignmentId=${generatedAssignment.id}
• User ID: ${generatedAssignment.setterEmail}
• Password: ${generatedAssignment.setterPassword || "••••••••"}

KEY FEATURES OF THE DIGITAL PLATFORM:
• 🔐 Secure & Confidential – Ensures complete confidentiality of question papers.
• ✍️ Easy & Guided Setting – Simple workflow with syllabus, pattern and instructions.
• 🎯 Quality-Assured – Supports balanced and syllabus-aligned question papers.
• 📤 Secure Digital Submission – Direct submission through the portal.
• 📋 Trackable & Paperless – Enables acknowledgement and proper tracking.

A copy of the syllabus, question paper pattern and necessary instructions will also be available through the portal for your reference.

The question paper shall be submitted only through the Digital QP Setting Portal on or before ${generatedAssignment.submissionDeadline || "10.10.2026"}.

If any of your relatives are appearing for the above examination, you are requested to kindly decline the assignment and inform the Controller of Examinations immediately.

The remuneration for setting two Question Papers (Set A & Set B) is Rs. 3,000/-, while the remuneration for setting a single Question Paper (either Set A or Set B) is Rs. 2,000/-.

The appointment, login credentials, question paper contents and all related information shall be treated as STRICTLY CONFIDENTIAL.

We sincerely appreciate your valuable academic contribution and look forward to your cooperation and timely submission of the question paper through the new digital platform.

With regards,

Dr. N. Kamalakannan
Controller of Examinations
C.K. College of Engineering & Technology
Cuddalore – 607 003
Contact: 94884 93434`}
                      </div>

                      {/* Email Action Buttons */}
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const sessName = generatedAssignment?.examSession || selectedExamSession || "Nov./Dec. 2026";
                            const emailSubject = `End Semester Examinations – ${sessName} – Appointment of Question Paper Setter – Reg.`;
                            const remunClause = "The remuneration for setting two Question Papers (Set A & Set B) is Rs. 3,000/-, while the remuneration for setting a single Question Paper (either Set A or Set B) is Rs. 2,000/-.";
                            const emailBody = `Dear Prof. ${generatedAssignment.setterName || "Faculty"},\nGood Morning!\n\nGreetings from C.K. College of Engineering & Technology, Cuddalore!\n\nSub: End Semester Examinations – ${sessName} – Appointment of Question Paper Setter – Reg.\n\nI am, by direction, to inform you that you have been appointed as a Question Paper Setter for the End Semester Theory Examinations to be held in ${sessName}, under the Autonomous Scheme of C.K. College of Engineering & Technology, for the subject mentioned below. You are requested to kindly set the question paper as per the prescribed format, syllabus, regulations and examination requirements.\n\nThe details of the question paper assignment are as follows:\n\nQUESTION PAPER DETAILS:\n• Department: ${formatDepartmentDisplay(generatedAssignment.department || "ECE")}\n• Programme: ${generatedAssignment.programme || "B.E."}\n• Regulations: ${generatedAssignment.regulation || "AU - R2021"}\n• Semester: ${generatedAssignment.semester || "III"}\n• Duration: ${generatedAssignment.duration || "3 Hours"}\n• Max. Marks: ${generatedAssignment.maxMarks || "100"}\n\nSUBJECT DETAILS:\n• Subject Code: ${generatedAssignment.subjectCode}\n• Subject Name: ${generatedAssignment.subjectTitle}\n• No. of Question Papers: ${generatedAssignment.noOfQuestionPapers || "1"}\n• Last Date for Submission: ${generatedAssignment.submissionDeadline || "10.10.2026"}\n\nNEXT-GENERATION DIGITAL QP SETTING PLATFORM:\nAs part of our continuous efforts to strengthen the confidentiality, quality and efficiency of the Autonomous Examination System, CKCET has introduced a secure Digital Question Paper Setting & Management Platform for the ${sessName} End Semester Examinations.\n\nYou are requested to use the portal for preparing and securely submitting the question paper within the stipulated deadline.\n\n• Portal Link: https://zonesynapse-ckcet-obe.pages.dev/coe-setter-login?assignmentId=${generatedAssignment.id}\n• User ID: ${generatedAssignment.setterEmail}\n• Password: ${generatedAssignment.setterPassword || "••••••••"}\n\nKEY FEATURES OF THE DIGITAL PLATFORM:\n• 🔐 Secure & Confidential – Ensures complete confidentiality of question papers.\n• ✍️ Easy & Guided Setting – Simple workflow with syllabus, pattern and instructions.\n• 🎯 Quality-Assured – Supports balanced and syllabus-aligned question papers.\n• 📤 Secure Digital Submission – Direct submission through the portal.\n• 📋 Trackable & Paperless – Enables acknowledgement and proper tracking.\n\nA copy of the syllabus, question paper pattern and necessary instructions will also be available through the portal for your reference.\n\nThe question paper shall be submitted only through the Digital QP Setting Portal on or before ${generatedAssignment.submissionDeadline || "10.10.2026"}.\n\nIf any of your relatives are appearing for the above examination, you are requested to kindly decline the assignment and inform the Controller of Examinations immediately.\n\n${remunClause}\n\nThe appointment, login credentials, question paper contents and all related information shall be treated as STRICTLY CONFIDENTIAL.\n\nWe sincerely appreciate your valuable academic contribution and look forward to your cooperation and timely submission of the question paper through the new digital platform.\n\nWith regards,\n\nDr. N. Kamalakannan\nController of Examinations\nC.K. College of Engineering & Technology\nCuddalore – 607 003\nContact: 94884 93434`;

                            navigator.clipboard.writeText(`Subject: ${emailSubject}\n\n${emailBody}`);
                            alert("Official Email Draft copied to clipboard!");
                          }}
                          className="py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-all"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Email Draft</span>
                        </button>

                        <a
                          href={`mailto:${generatedAssignment.setterEmail}?subject=${encodeURIComponent(`End Semester Examinations – ${generatedAssignment?.examSession || selectedExamSession || "Nov./Dec. 2026"} – Appointment of Question Paper Setter – Reg.`)}&body=${encodeURIComponent(`Dear Prof. ${generatedAssignment.setterName || "Faculty"},\nGood Morning!\n\nGreetings from C.K. College of Engineering & Technology, Cuddalore!\n\nSub: End Semester Examinations – ${generatedAssignment?.examSession || selectedExamSession || "Nov./Dec. 2026"} – Appointment of Question Paper Setter – Reg.\n\nI am, by direction, to inform you that you have been appointed as a Question Paper Setter for the End Semester Theory Examinations to be held in ${generatedAssignment?.examSession || selectedExamSession || "Nov./Dec. 2026"}, under the Autonomous Scheme of C.K. College of Engineering & Technology, for the subject mentioned below.\n\n• Subject Code: ${generatedAssignment.subjectCode}\n• Subject Name: ${generatedAssignment.subjectTitle}\n\n• Portal Link: https://zonesynapse-ckcet-obe.pages.dev/coe-setter-login?assignmentId=${generatedAssignment.id}\n• User ID: ${generatedAssignment.setterEmail}\n• Password: ${generatedAssignment.setterPassword || "••••••••"}\n\nWith regards,\nDr. N. Kamalakannan\nController of Examinations\nC.K. College of Engineering & Technology`)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-all text-center inline-flex items-center justify-center"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          <span>Send Email (Mailto)</span>
                        </a>

                        {/* View & Print Official Appointment Order Copy */}
                        <button
                          type="button"
                          onClick={() => setPreviewOrderAssignment(generatedAssignment)}
                          className="col-span-2 py-3 px-3 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-xs cursor-pointer transition-all active:scale-98"
                        >
                          <FileText className="h-4 w-4" />
                          <span>View Official Appointment Order & Print / Download PDF</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-16 text-center text-zinc-400 flex flex-col items-center justify-center gap-3">
                    <LinkIcon className="h-12 w-12 text-zinc-300" />
                    <div>
                      <p className="font-extrabold text-zinc-700 text-sm">No Link Generated Yet</p>
                      <p className="text-xs font-semibold text-zinc-400 mt-1 max-w-xs mx-auto">
                        Fill in details on the left, upload appointment order (max 30 KB), and click "Generate Link".
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 4: SUBMITTED QUESTION PAPERS REVIEW */}
        {/* ========================================================================= */}
        {activeTab === "submitted" && (
          <div className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-4 border-b border-zinc-100">
              <div>
                <h2 className="text-base font-black text-[#120c7a] flex items-center gap-2">
                  <FileCheck className="h-5 w-5 text-indigo-600" />
                  Submitted ESE Question Papers
                </h2>
                <p className="text-xs font-semibold text-zinc-500 mt-0.5">
                  Review external setter acceptance status, signatures, order copy, and submitted question papers.
                </p>
              </div>

              {/* Filter Switcher & Claim Report */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSubmittedTabFilter("all")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    submittedTabFilter === "all"
                      ? "bg-[#120c7a] text-white shadow-xs"
                      : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                  }`}
                >
                  All Assignments ({filteredAssignments.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubmittedTabFilter("submitted")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                    submittedTabFilter === "submitted"
                      ? "bg-emerald-700 text-white shadow-xs"
                      : "bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200"
                  }`}
                >
                  <FileCheck className="h-3.5 w-3.5" />
                  Moved to COE ({filteredSubmittedAssignments.length})
                </button>
                <button
                  type="button"
                  onClick={() => setIsSetterClaimReportModalOpen(true)}
                  className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 shadow-xs"
                  title="View & Download External Setter Remuneration Claim Report (PDF)"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  <span>
                    Claim Report ({filteredAssignments.filter((a) => hasSetterClaimSubmitted(a)).length})
                  </span>
                </button>
              </div>
            </div>

            {loadingAssignments ? (
              <div className="py-12 text-center text-zinc-500 flex flex-col items-center justify-center gap-2">
                <RefreshCw className="h-6 w-6 animate-spin text-[#120c7a]" />
                <span className="text-xs font-bold">Loading assignments & submitted papers...</span>
              </div>
            ) : displayedAssignments.length === 0 ? (
              <div className="py-12 text-center border-2 border-dashed border-zinc-200 rounded-2xl p-6 text-zinc-500 space-y-2">
                <FileCheck className="h-10 w-10 mx-auto text-zinc-400" />
                <p className="font-extrabold text-zinc-800 text-sm">
                  {submittedTabFilter === "submitted"
                    ? `No Submitted Question Papers yet for ${selectedExamSession || "Active Session"}`
                    : `No Assignments for ${selectedExamSession || "Active Session"}`}
                </p>
                <p className="text-xs text-zinc-500">
                  {submittedTabFilter === "submitted"
                    ? "External setters who move question papers to COE will appear here."
                    : "Assign subjects to external setters under Tab 3 for this examination session."}
                </p>
                {selectedExamSession && selectedExamSession !== "ALL" && assignments.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedExamSession("ALL")}
                    className="mt-2 px-3.5 py-1.5 rounded-xl bg-blue-50 text-[#120c7a] hover:bg-blue-100 border border-blue-200 text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1"
                  >
                    View All Assignments Across All Sessions ({assignments.length})
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto border border-zinc-200 rounded-2xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-zinc-50 text-zinc-600 uppercase tracking-wider font-black border-b border-zinc-200">
                      <th className="py-3.5 px-4">Subject & Batch</th>
                      <th className="py-3.5 px-4">External Setter</th>
                      <th className="py-3.5 px-4">Acceptance Status</th>
                      <th className="py-3.5 px-4">Paper Status</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {displayedAssignments.map((ass) => (
                      <tr key={ass.id} className="hover:bg-blue-50/30 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-extrabold text-[#120c7a] text-xs">{ass.subjectCode}</div>
                          <div className="text-zinc-800 font-semibold text-xs">{ass.subjectTitle}</div>
                          <div className="text-zinc-400 text-[10px] font-bold">Batch: {ass.batch} | R-{ass.regulation}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-zinc-900">{ass.setterName}</div>
                          <div className="text-zinc-500 text-[11px] font-medium">{ass.setterCollege}</div>
                          <div className="text-zinc-400 text-[10px] font-mono">{ass.setterEmail}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          {ass.acceptanceStatus === "Interested" ? (
                            <span className="px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              Interested & Signed
                            </span>
                          ) : ass.acceptanceStatus === "Not Interested" ? (
                            <span className="px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200 inline-flex items-center gap-1">
                              <XCircle className="h-3.5 w-3.5 text-rose-600" />
                              Not Interested
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-amber-50 text-amber-700 border border-amber-200 inline-flex items-center gap-1">
                              <RefreshCw className="h-3.5 w-3.5 text-amber-600 animate-spin" />
                              Pending Acceptance
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          {(ass.status === "submitted" || ass.submittedPaper || ass.paperSubmittedAt) ? (
                            <span className="px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-blue-50 text-[#120c7a] border border-blue-200 inline-flex items-center gap-1">
                              <FileCheck className="h-3.5 w-3.5 text-[#120c7a]" />
                              Moved to COE
                            </span>
                          ) : (ass.draftPaper || ass.draftSavedAt) ? (
                            <span className="px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1.5 shadow-2xs" title={`Draft saved: ${ass.draftLastSavedTime || ass.draftSavedAt}`}>
                              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                              <span>Draft Saved {ass.draftLastSavedTime ? `(${ass.draftLastSavedTime})` : ""}</span>
                            </span>
                          ) : (
                            <span className="text-zinc-400 font-bold text-xs">In Progress</span>
                          )}

                          {(() => {
                            const mat = ass.permittedMaterials || ass.submittedPaper?.permittedMaterials || ass.draftPaper?.permittedMaterials;
                            if (!mat?.enabled) return null;
                            const list = getPermittedMaterialsList(mat);
                            return (
                              <div className="mt-1.5">
                                <span
                                  className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-purple-50 text-purple-900 border border-purple-200 inline-flex items-center gap-1 shadow-2xs"
                                  title={formatPermittedMaterialsNotice(mat)}
                                >
                                  <Package className="h-3 w-3 text-purple-600" />
                                  <span>Materials Attached ({list.length || 1})</span>
                                </span>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const pubUrl = formatPublicAccessLink(ass.accessLink, ass.id);
                                navigator.clipboard.writeText(pubUrl);
                                alert(`Public Access Link copied to clipboard:\n${pubUrl}`);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#120c7a] border border-blue-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-all"
                              title="Copy Public Access Link for External Setter"
                            >
                              <Copy className="h-3.5 w-3.5" /> Link
                            </button>

                            <button
                              type="button"
                              onClick={() => setPreviewOrderAssignment(ass)}
                              className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold inline-flex items-center gap-1 transition-all cursor-pointer"
                              title="View Official Appointment Order Copy"
                            >
                              <FileText className="h-3.5 w-3.5 text-amber-700" /> Order
                            </button>

                            {hasSetterClaimSubmitted(ass) && (
                              <button
                                type="button"
                                onClick={() => setSelectedSetterClaimAssignment(ass)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-extrabold inline-flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                                title="View & Print External Setter Remuneration Claim Bill"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Claim
                              </button>
                            )}

                            {(ass.status === "submitted" || ass.submittedPaper || ass.paperSubmittedAt) && (
                              <button
                                onClick={() => setSelectedReviewAssignment(ass)}
                                className="px-3 py-1 rounded-lg bg-[#120c7a] hover:bg-[#0e0a60] text-white text-xs font-extrabold inline-flex items-center gap-1 shadow-sm cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5" /> Review Paper
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={async () => {
                                if (window.confirm(`Are you sure you want to delete assignment for ${ass.subjectCode} (${ass.setterName})?`)) {
                                  try {
                                    await deleteDoc(doc(db, "coe_setter_assignments", ass.id));
                                    if (ass.hasSeparateSetBDoc || ass.setBDocId) {
                                      const setBDocId = ass.setBDocId || `${ass.id}__setB`;
                                      try { await deleteDoc(doc(db, "coe_setter_assignments", setBDocId)); } catch (e) { /* ignore */ }
                                    }
                                    alert("Assignment deleted successfully!");
                                  } catch (err) {
                                    alert("Failed to delete assignment: " + err.message);
                                  }
                                }
                              }}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-all"
                              title="Delete Assignment"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 5: QUESTION SETTER GUIDELINES CONFIGURATION */}
        {/* ========================================================================= */}
        {activeTab === "guidelines" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left Column: Add New Guideline Form */}
            <div className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6 h-fit space-y-5">
              <div className="flex items-center gap-3 pb-3 border-b border-zinc-100">
                <div className="p-2.5 rounded-xl bg-blue-50 text-[#120c7a]">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-black text-[#120c7a]">Add New Guideline</h2>
                  <p className="text-xs text-zinc-500 font-semibold">
                    Define rules shown on External Setter Workbench
                  </p>
                </div>
              </div>

              {guidelineFeedback.message && (
                <div className={`p-3.5 rounded-2xl text-xs font-bold flex items-center gap-2 ${guidelineFeedback.type === "success"
                  ? "bg-emerald-50 text-emerald-900 border border-emerald-200"
                  : "bg-rose-50 text-rose-900 border border-rose-200"
                  }`}>
                  {guidelineFeedback.type === "success" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                  )}
                  <span>{guidelineFeedback.message}</span>
                </div>
              )}

              <form onSubmit={handleAddGuideline} className="space-y-4">
                <div>
                  <label className="block text-xs font-extrabold text-zinc-700 uppercase tracking-wider mb-1.5">
                    Guideline Category / Tag
                  </label>
                  <select
                    value={newGuidelineCategory}
                    onChange={(e) => setNewGuidelineCategory(e.target.value)}
                    className="w-full bg-white border border-zinc-200 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-bold focus:outline-none focus:border-[#120c7a]"
                  >
                    <option value="Mandatory">Mandatory</option>
                    <option value="CO Mapping">CO Mapping</option>
                    <option value="Format">Format & Marks</option>
                    <option value="Formatting">CKEditor / MathJax</option>
                    <option value="Confidential">Confidentiality</option>
                    <option value="General">General Rule</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-zinc-700 uppercase tracking-wider mb-1.5">
                    Guideline Description
                  </label>
                  <textarea
                    rows={4}
                    value={newGuidelineText}
                    onChange={(e) => setNewGuidelineText(e.target.value)}
                    placeholder="Enter clear instruction for external setters..."
                    className="w-full bg-white border border-zinc-200 rounded-xl p-3 text-xs text-zinc-800 font-medium focus:outline-none focus:border-[#120c7a]"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingGuideline}
                  className="w-full bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold py-3 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingGuideline ? (
                    <RefreshCw className="h-4 w-4 animate-spin text-amber-300" />
                  ) : (
                    <Plus className="h-4 w-4 text-amber-300" />
                  )}
                  <span>Save Guideline</span>
                </button>
              </form>

              <div className="pt-4 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={handleSeedDefaultGuidelines}
                  disabled={savingGuideline}
                  className="w-full bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold py-2.5 px-4 rounded-xl text-xs transition-all flex items-center justify-center gap-2 cursor-pointer mb-4"
                >
                  <Sparkles className="h-4 w-4 text-amber-600" />
                  <span>Load Standard ESE Guidelines</span>
                </button>

                {/* Guidelines Cloud Document Link */}
                <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-[#120c7a] flex items-center gap-1.5">
                      <LinkIcon className="h-4 w-4 text-[#120c7a]" />
                      Question Setting Guidelines Document Link
                    </span>
                    <span className="text-[10px] font-extrabold text-blue-800 bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-md">
                      Cloud Link
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 font-semibold leading-tight">
                    Provide the official guidelines document link (Google Drive, Docs, OneDrive, or PDF URL) for {selectedExamSession || "Active Session"}. External setters will view this directly inside their workbench drawer.
                  </p>

                  <div className="space-y-2.5">
                    <input
                      type="url"
                      value={guidelinesDocLink}
                      onChange={(e) => setGuidelinesDocLink(e.target.value)}
                      placeholder="Paste link: https://drive.google.com/file/d/... or docs.google.com/..."
                      className="w-full text-xs bg-white border border-slate-300 rounded-xl px-3 py-2.5 font-mono text-zinc-800 focus:outline-none focus:ring-2 focus:ring-[#120c7a] focus:border-[#120c7a]"
                    />

                    {sessionGuidelinesDoc?.url && (
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center justify-between">
                        <div className="flex items-center gap-2 truncate">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                          <span className="truncate">Guidelines Document Configured ✓</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={sessionGuidelinesDoc.rawLink || sessionGuidelinesDoc.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] text-blue-700 underline font-extrabold hover:text-blue-900 flex items-center gap-1"
                          >
                            <ExternalLink className="h-3 w-3" />
                            View
                          </a>
                          <button
                            type="button"
                            onClick={handleDeleteGuidelinesDoc}
                            className="text-rose-600 hover:text-rose-800 p-1 cursor-pointer"
                            title="Remove Document Link"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleSaveGuidelinesLink}
                      disabled={savingGuidelinesLink || !guidelinesDocLink.trim()}
                      className="w-full bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold py-2.5 px-3 rounded-xl text-xs shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {savingGuidelinesLink ? (
                        <RefreshCw className="h-4 w-4 animate-spin text-amber-300" />
                      ) : (
                        <LinkIcon className="h-4 w-4 text-amber-300" />
                      )}
                      <span>Save Guidelines Link</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Active Guidelines List */}
            <div className="lg:col-span-2 bg-white rounded-3xl border border-zinc-200 shadow-sm p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
                <div>
                  <h2 className="text-base font-black text-[#120c7a]">Configured Question Setting Guidelines</h2>
                  <p className="text-xs text-zinc-500 font-semibold mt-0.5">
                    These rules are displayed live at the top of the External Setter Workbench editor.
                  </p>
                </div>
                <span className="text-xs font-mono bg-blue-50 text-[#120c7a] border border-blue-200 px-3 py-1 rounded-xl font-extrabold">
                  {filteredGuidelines.length} Active Rules
                </span>
              </div>

              {loadingGuidelines ? (
                <div className="py-12 text-center text-zinc-400 text-xs font-semibold">
                  Loading guidelines configuration...
                </div>
              ) : filteredGuidelines.length === 0 ? (
                <div className="py-12 text-center bg-zinc-50 rounded-2xl border border-dashed border-zinc-200 p-8 space-y-3">
                  <BookOpen className="h-10 w-10 text-zinc-300 mx-auto" />
                  <h3 className="font-bold text-zinc-700 text-sm">No Custom Guidelines Configured for {selectedExamSession || "Active Session"}</h3>
                  <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                    Click &quot;Load Standard ESE Guidelines&quot; on the left to populate standard rules or add custom ones above.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredGuidelines.map((g, idx) => (
                    <div key={g.id} className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200 flex items-start justify-between gap-4 transition-all hover:bg-white hover:shadow-xs">
                      <div className="flex items-start gap-3">
                        <div className="h-6 w-6 rounded-full bg-[#120c7a] text-white flex items-center justify-center font-black text-[11px] shrink-0 mt-0.5">
                          {idx + 1}
                        </div>
                        <div className="space-y-1">
                          {g.category && (
                            <span className="text-[10px] font-black uppercase tracking-wider text-blue-900 bg-blue-100 px-2 py-0.5 rounded-md inline-block">
                              {g.category}
                            </span>
                          )}
                          <p className="text-xs font-medium text-zinc-800 leading-relaxed font-serif">
                            {g.text}
                          </p>
                        </div>
                      </div>

                      <button
                        onClick={() => handleDeleteGuideline(g.id)}
                        className="p-2 text-zinc-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all shrink-0"
                        title="Delete Guideline"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 6: QUESTION PAPER SCRUTINY BOARD */}
        {/* ========================================================================= */}
        {activeTab === "scrutiny" && (
          <div className="space-y-6">
            
            {/* Scrutiny Metrics Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="p-5 rounded-3xl bg-white border border-zinc-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-black text-zinc-400 uppercase tracking-wider block">
                    Scrutiny Members
                  </span>
                  <h3 className="text-2xl font-black text-[#120c7a] mt-1">{scrutinyMembers.length}</h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-[#120c7a] flex items-center justify-center shrink-0">
                  <ShieldCheck className="h-6 w-6" />
                </div>
              </div>

              <div className="p-5 rounded-3xl bg-white border border-zinc-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-black text-zinc-400 uppercase tracking-wider block">
                    Papers Allocated
                  </span>
                  <h3 className="text-2xl font-black text-zinc-900 mt-1">
                    {scrutinyMembers.reduce((acc, m) => acc + (Array.isArray(m.allocatedQpIds) ? m.allocatedQpIds.length : 0), 0)}
                  </h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                  <Layers className="h-6 w-6" />
                </div>
              </div>

              <div className="p-5 rounded-3xl bg-white border border-zinc-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-black text-zinc-400 uppercase tracking-wider block">
                    Scrutiny Completed
                  </span>
                  <h3 className="text-2xl font-black text-emerald-600 mt-1">
                    {scrutinyReports.filter((r) => r.status === "submitted").length}
                  </h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
              </div>

              <div className="p-5 rounded-3xl bg-white border border-zinc-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-black text-zinc-400 uppercase tracking-wider block">
                    Pending Inspection
                  </span>
                  <h3 className="text-2xl font-black text-amber-600 mt-1">
                    {Math.max(
                      0,
                      scrutinyMembers.reduce((acc, m) => acc + (Array.isArray(m.allocatedQpIds) ? m.allocatedQpIds.length : 0), 0) -
                      scrutinyReports.filter((r) => r.status === "submitted").length
                    )}
                  </h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <Clock className="h-6 w-6" />
                </div>
              </div>
            </div>

            {/* Action Bar */}
            <div className="bg-white rounded-3xl border border-zinc-200/80 p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 flex-1 max-w-md">
                <div className="relative w-full">
                  <Search className="h-4 w-4 text-zinc-400 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    value={scrutinySearchTerm}
                    onChange={(e) => setScrutinySearchTerm(e.target.value)}
                    placeholder="Search member name, email, department, or subject code..."
                    className="w-full pl-9 pr-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-semibold text-zinc-800 placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:bg-white transition-all"
                  />
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsScrutinyMasterReportModalOpen(true)}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white text-xs font-black flex items-center gap-2 shadow-md transition-all cursor-pointer"
                  title="Generate and Download Official Scrutiny Attendance, Course Allocation & Remuneration Audit Report (PDF)"
                >
                  <FileDown className="h-4 w-4 text-amber-300" />
                  <span>Scrutiny &amp; Claim Report (PDF)</span>
                </button>

                <button
                  type="button"
                  onClick={() => openAddScrutinyModal()}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#120c7a] to-[#2b1fb0] hover:from-[#0e0a61] hover:to-[#22188c] text-white text-xs font-black flex items-center gap-2 shadow-md transition-all cursor-pointer"
                >
                  <UserPlus className="h-4 w-4 text-amber-300" />
                  <span>+ Add Scrutiny Member &amp; Allocate QPs</span>
                </button>
              </div>
            </div>

            {/* Scrutiny Committee Members Cards List */}
            {loadingScrutinyMembers ? (
              <div className="bg-white rounded-3xl border border-zinc-200 p-12 text-center">
                <div className="h-8 w-8 rounded-full border-4 border-indigo-200 border-t-[#120c7a] animate-spin mx-auto mb-3" />
                <p className="text-xs font-bold text-zinc-500">Loading Scrutiny Committee members...</p>
              </div>
            ) : scrutinyMembers.length === 0 ? (
              <div className="bg-white rounded-3xl border border-zinc-200 p-12 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-[#120c7a] flex items-center justify-center mx-auto">
                  <ShieldCheck className="h-7 w-7" />
                </div>
                <h3 className="font-black text-sm text-zinc-900">No Scrutiny Committee Members Added Yet</h3>
                <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
                  Click "+ Add Scrutiny Member &amp; Allocate QPs" above to register internal or external committee members and assign up to 10 submitted question papers for confidential scrutiny.
                </p>
                <button
                  type="button"
                  onClick={() => openAddScrutinyModal()}
                  className="px-4 py-2 rounded-xl bg-[#120c7a] text-white text-xs font-bold inline-flex items-center gap-2 shadow-sm cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Create First Scrutiny Member</span>
                </button>
              </div>
            ) : (
              <div className="space-y-5">
                {scrutinyMembers
                  .filter((m) => {
                    if (!scrutinySearchTerm) return true;
                    const term = scrutinySearchTerm.toLowerCase();
                    return (
                      (m.name || "").toLowerCase().includes(term) ||
                      (m.email || "").toLowerCase().includes(term) ||
                      (m.department || "").toLowerCase().includes(term) ||
                      (m.affiliation || "").toLowerCase().includes(term)
                    );
                  })
                  .map((member) => {
                    const memberAllocatedIds = Array.isArray(member.allocatedQpIds) ? member.allocatedQpIds : [];
                    const memberAllocatedAssignments = memberAllocatedIds.map((id) =>
                      assignments.find((a) => a.id === id) || { id, subjectCode: "COURSE", subjectTitle: "Allocated Paper" }
                    );

                    const completedForMember = memberAllocatedIds.filter(
                      (id) => getScrutinyReportForAssignment(id, member.id)?.status === "submitted"
                    ).length;

                    return (
                      <div
                        key={member.id}
                        className="bg-white rounded-3xl border border-zinc-200/90 shadow-xs overflow-hidden"
                      >
                        {/* Member Header Row */}
                        <div className="p-5 bg-gradient-to-r from-slate-50 via-indigo-50/30 to-white border-b border-zinc-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                          <div className="flex items-start gap-3.5">
                            <div className="w-12 h-12 rounded-2xl bg-[#120c7a] text-white flex items-center justify-center font-black text-base shadow-xs shrink-0">
                              {member.name ? member.name.charAt(0).toUpperCase() : "S"}
                            </div>
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="font-black text-base text-zinc-900">{member.name}</h3>
                                <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-200">
                                  {member.designation || "Scrutiny Member"}
                                </span>
                                <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-900 border border-purple-200">
                                  {member.department || "Engineering"}
                                </span>
                                {String(member.mode || "").toLowerCase() === "online" ? (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleScrutinyMode(member)}
                                    className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-sky-100 hover:bg-sky-200 text-sky-900 border border-sky-300 flex items-center gap-1 shadow-2xs transition-all cursor-pointer"
                                    title="Online Mode: Click to switch to Physical Mode"
                                  >
                                    <Globe className="h-3 w-3 text-sky-600" />
                                    <span>Online Mode</span>
                                    <span className="text-[9px] text-sky-700 font-bold ml-0.5 underline">Switch</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleScrutinyMode(member)}
                                    className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-emerald-100 hover:bg-emerald-200 text-emerald-900 border border-emerald-300 flex items-center gap-1 shadow-2xs transition-all cursor-pointer"
                                    title="Physical Mode: Click to switch to Online Mode (TA will be reduced to ₹0.00)"
                                  >
                                    <Building2 className="h-3 w-3 text-emerald-600" />
                                    <span>Physical Mode</span>
                                    <span className="text-[9px] text-emerald-700 font-bold ml-0.5 underline">Switch</span>
                                  </button>
                                )}
                              </div>
                              <p className="text-xs font-semibold text-zinc-600">
                                {member.affiliation || "Member, Scrutiny Committee"} • Email: <strong>{member.email}</strong> {member.phone ? `• Ph: ${member.phone}` : ""}
                              </p>
                            </div>
                          </div>

                          {/* Member Access Controls & Link Sharing */}
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-100 border border-zinc-200 text-xs font-mono">
                              <Lock className="h-3.5 w-3.5 text-zinc-500" />
                              <span className="font-bold text-zinc-800">{member.password || "••••••••"}</span>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleCopyScrutinyLink(member)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                                copiedMemberId === member.id
                                  ? "bg-emerald-600 text-white border-emerald-600"
                                  : "bg-white hover:bg-zinc-100 text-zinc-700 border-zinc-300"
                              }`}
                              title="Copy personal login link"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              <span>{copiedMemberId === member.id ? "Link Copied! ✓" : "Copy Portal Link"}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleSendEmailScrutinyLink(member)}
                              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-300 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
                              title={`Send Scrutiny Portal credentials to ${member.email}`}
                            >
                              <Mail className="h-3.5 w-3.5 text-blue-600" />
                              <span className="hidden sm:inline">Send Email</span>
                            </button>

                            {/* Acceptance Form / Appointment Order Dossier Button */}
                            {member.accepted ? (
                              <button
                                type="button"
                                onClick={() => setSelectedScrutinyDossierMember(member)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
                                title="View Official Signed Form of Acceptance"
                              >
                                <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                                <span>Acceptance Form</span>
                                <span className="text-[10px] bg-emerald-200/80 text-emerald-900 font-extrabold px-1.5 py-0.5 rounded-full">
                                  Signed ✓
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setSelectedScrutinyDossierMember(member)}
                                className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
                                title="View Official Appointment Order (Acceptance Pending)"
                              >
                                <FileText className="h-3.5 w-3.5 text-amber-600" />
                                <span>Appointment Order</span>
                                <span className="text-[10px] bg-amber-200/80 text-amber-900 font-medium px-1.5 py-0.5 rounded-full">
                                  Pending
                                </span>
                              </button>
                            )}

                            {/* Remuneration Claim Form Button for Scrutiny Member (Visible only after submission) */}
                            {(() => {
                              const isClaimDone = Boolean(
                                member.claimSubmitted === true ||
                                String(member.claimStatus || "").toUpperCase() === "SUBMITTED" ||
                                member.claimSubmittedAt ||
                                (member.claimGeneratedAt && member.bankDetails?.accountNumber)
                              );
                              if (!isClaimDone) return null;
                              return (
                                <button
                                  type="button"
                                  onClick={() => setSelectedClaimMember(member)}
                                  className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs border bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300"
                                  title="View Official Remuneration Claim Form (Submitted & Verified)"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                  <span>Claim Form</span>
                                  <span className="text-[10px] bg-emerald-200/80 text-emerald-900 font-extrabold px-1.5 py-0.5 rounded-full">
                                    Submitted ✓
                                  </span>
                                </button>
                              );
                            })()}

                            <button
                              type="button"
                              onClick={() => openAddScrutinyModal(member)}
                              className="p-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 transition-all cursor-pointer"
                              title="Edit Member Details or Paper Allocations"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDeleteScrutinyMember(member.id)}
                              className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 transition-all cursor-pointer"
                              title="Remove Scrutiny Member"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Allocated Papers Sub-Section */}
                        <div className="p-5 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-extrabold text-zinc-700 flex items-center gap-2">
                              <span>Allocated Question Papers</span>
                              <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-800 text-[10px] font-black">
                                {memberAllocatedIds.length} / 10 Papers
                              </span>
                              <span className="text-emerald-700 text-[11px] font-bold">
                                ({completedForMember} Completed, {memberAllocatedIds.length - completedForMember} Pending)
                              </span>
                            </span>

                            <button
                              type="button"
                              onClick={() => openAddScrutinyModal(member)}
                              className="text-xs font-bold text-[#120c7a] hover:underline flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>Manage / Add More QPs</span>
                            </button>
                          </div>

                          {memberAllocatedAssignments.length === 0 ? (
                            <div className="p-4 rounded-2xl bg-zinc-50 border border-dashed border-zinc-300 text-center text-xs text-zinc-500 font-medium">
                              No question papers currently allocated to this member. Click "Manage / Add More QPs" to assign papers.
                            </div>
                          ) : (
                            <div className="border border-zinc-200 rounded-2xl overflow-hidden overflow-x-auto">
                              <table className="w-full text-left text-xs border-collapse">
                                <thead>
                                  <tr className="bg-zinc-100/80 text-zinc-700 font-extrabold border-b border-zinc-200">
                                    <th className="p-3 w-28">Course Code</th>
                                    <th className="p-3">Course Title</th>
                                    <th className="p-3 w-40">Department / Reg</th>
                                    <th className="p-3 w-24 text-center">Sets</th>
                                    <th className="p-3 w-36 text-center">Scrutiny Status</th>
                                    <th className="p-3 text-right">Actions &amp; Reports</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-200">
                                  {memberAllocatedAssignments.map((ass) => {
                                    const report = getScrutinyReportForAssignment(ass.id, member.id);
                                    const isSubmitted = report?.status === "submitted";
                                    const isDraft = report?.status === "draft";
                                    const numSets = Number(ass.numSets) || 1;

                                    return (
                                      <tr key={ass.id} className="hover:bg-slate-50/70 transition-colors">
                                        <td className="p-3 font-mono font-black text-[#120c7a]">
                                          {ass.subjectCode || "—"}
                                        </td>

                                        <td className="p-3 font-bold text-zinc-900">
                                          <div>{ass.subjectTitle || "Untitled Course"}</div>
                                          <div className="text-[10px] text-zinc-400 font-normal">
                                            Setter: {ass.setterName || "External Setter"} ({ass.setterCollege || ""})
                                          </div>
                                        </td>

                                        <td className="p-3 text-zinc-600 font-medium">
                                          <div>{ass.department}</div>
                                          <div className="text-[10px] text-zinc-400">R-{ass.regulation || "2021"}</div>
                                        </td>

                                        <td className="p-3 text-center">
                                          {(() => {
                                            const allocatedScope = member.allocatedQpSets?.[ass.id] || "setA";
                                            if (allocatedScope === "setA") {
                                              return (
                                                <span className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200" title="Only Set A allocated for scrutiny">
                                                  <span>Set A Only</span>
                                                </span>
                                              );
                                            }
                                            if (allocatedScope === "setB") {
                                              return (
                                                <span className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200" title="Only Set B allocated for scrutiny">
                                                  <span>Set B Only</span>
                                                </span>
                                              );
                                            }
                                            return (
                                              <span className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200" title="Both Set A and Set B allocated">
                                                <span>Both Sets (A &amp; B)</span>
                                              </span>
                                            );
                                          })()}
                                        </td>

                                        <td className="p-3 text-center">
                                          <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-extrabold border ${
                                            isSubmitted
                                              ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                                              : isDraft
                                              ? "bg-blue-50 text-blue-800 border-blue-300"
                                              : "bg-amber-50 text-amber-800 border-amber-300"
                                          }`}>
                                            {isSubmitted ? "Scrutiny Completed ✓" : isDraft ? "Draft in Progress" : "Pending Inspection"}
                                          </span>
                                        </td>

                                        <td className="p-3 text-right">
                                          {report ? (
                                            <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setSelectedScrutinyReport(report);
                                                  setSelectedScrutinyAssignment({
                                                    ...ass,
                                                    allocatedSets: member.allocatedQpSets?.[ass.id] || "setA"
                                                  });
                                                }}
                                                className="px-3 py-1.5 rounded-xl bg-[#120c7a] hover:bg-[#1a129e] text-white text-xs font-bold flex items-center gap-1 shadow-2xs transition-all cursor-pointer"
                                                title="View Q-Wise Scrutiny Report (Image 1) and record Action Taken"
                                              >
                                                <FileCheck2 className="h-3.5 w-3.5 text-amber-300" />
                                                <span>View Report &amp; Action</span>
                                              </button>
                                            </div>
                                          ) : (
                                            <span className="text-[11px] text-zinc-400 font-semibold italic">
                                              Awaiting Submission
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>

                      </div>
                    );
                  })}
              </div>
            )}

          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 7: QP DESK (TEST LOCKED QUESTION PAPERS, TEST PRINT, FINALIZATION)   */}
        {/* ========================================================================= */}
        {activeTab === "qpdesk" && (
          <div className="space-y-6">

            {/* QP Desk Institutional Banner */}
            <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#2517b8] text-white shadow-xl relative overflow-hidden">
              <div className="absolute top-0 right-0 w-80 h-80 bg-white/5 rounded-full blur-3xl pointer-events-none" />
              <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div>
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-amber-300 text-xs font-bold mb-3 border border-white/15 shadow-inner">
                    <Printer className="h-3.5 w-3.5 text-amber-300" />
                    <span>Autonomous Examination Question Paper Desk</span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                    Question Paper Desk (QP Desk)
                  </h2>
                  <p className="text-sm text-blue-100 max-w-2xl mt-1.5 leading-relaxed font-medium">
                    Question Papers locked from Scrutiny are aggregated here. Review <strong>Test Prints</strong> in the official Autonomous format (Word .docx &amp; Print Preview), verify Bloom's levels and equation layouts, and <strong>Finalize</strong> papers to permanently lock master copies for secure printing.
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0 flex-wrap">
                  <div className="px-4 py-3 rounded-2xl bg-white/10 backdrop-blur-xs border border-white/20 text-center min-w-[120px]">
                    <span className="text-[10px] font-black uppercase text-blue-200 block tracking-wider">Test Locked</span>
                    <span className="text-2xl font-black text-amber-300">{testLockedAssignments.length}</span>
                  </div>
                  <div className="px-4 py-3 rounded-2xl bg-white/10 backdrop-blur-xs border border-white/20 text-center min-w-[120px]">
                    <span className="text-[10px] font-black uppercase text-blue-200 block tracking-wider">Finalized 🔒</span>
                    <span className="text-2xl font-black text-emerald-400">
                      {testLockedAssignments.filter(a => a.finalized || scrutinyReports.some(r => r.assignmentId === a.id && r.finalized)).length}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* QP Desk Metrics Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="p-5 rounded-3xl bg-white border border-zinc-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-black text-zinc-400 uppercase tracking-wider block">
                    Total Test-Locked QPs
                  </span>
                  <h3 className="text-2xl font-black text-[#120c7a] mt-1">
                    {testLockedAssignments.length}
                  </h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#120c7a] flex items-center justify-center shrink-0">
                  <Lock className="h-6 w-6 text-purple-700" />
                </div>
              </div>

              <div className="p-5 rounded-3xl bg-white border border-zinc-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-black text-zinc-400 uppercase tracking-wider block">
                    Pending Finalization
                  </span>
                  <h3 className="text-2xl font-black text-amber-600 mt-1">
                    {testLockedAssignments.filter(a => !a.finalized && !scrutinyReports.some(r => r.assignmentId === a.id && r.finalized)).length}
                  </h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <Clock className="h-6 w-6" />
                </div>
              </div>

              <div className="p-5 rounded-3xl bg-white border border-zinc-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-black text-zinc-400 uppercase tracking-wider block">
                    Officially Finalized
                  </span>
                  <h3 className="text-2xl font-black text-emerald-600 mt-1">
                    {testLockedAssignments.filter(a => a.finalized || scrutinyReports.some(r => r.assignmentId === a.id && r.finalized)).length}
                  </h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
              </div>

              <div className="p-5 rounded-3xl bg-white border border-zinc-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-black text-zinc-400 uppercase tracking-wider block">
                    Examination Session
                  </span>
                  <h3 className="text-sm font-black text-zinc-800 mt-1 truncate max-w-[150px]" title={selectedExamSession}>
                    {selectedExamSession || "Nov. / Dec. 2026"}
                  </h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
                  <Calendar className="h-6 w-6" />
                </div>
              </div>
            </div>

            {/* Filter and Search Bar */}
            <div className="p-4 bg-white rounded-3xl border border-zinc-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="relative flex-1 max-w-md">
                <Search className="h-4 w-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={qpDeskSearch}
                  onChange={(e) => setQpDeskSearch(e.target.value)}
                  placeholder="Search by course code, title, department, or setter..."
                  className="w-full pl-10 pr-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium text-zinc-900 focus:outline-none focus:border-[#120c7a] focus:bg-white transition-all"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                <button
                  type="button"
                  onClick={() => setQpDeskFilter("all")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    qpDeskFilter === "all"
                      ? "bg-[#120c7a] text-white shadow-2xs"
                      : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                  }`}
                >
                  All Locked ({testLockedAssignments.length})
                </button>
                <button
                  type="button"
                  onClick={() => setQpDeskFilter("pending")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    qpDeskFilter === "pending"
                      ? "bg-amber-600 text-white shadow-2xs"
                      : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                  }`}
                >
                  Pending Finalize
                </button>
                <button
                  type="button"
                  onClick={() => setQpDeskFilter("finalized")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    qpDeskFilter === "finalized"
                      ? "bg-emerald-600 text-white shadow-2xs"
                      : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                  }`}
                >
                  Finalized 🔒
                </button>
              </div>
            </div>

            {/* Test Locked Question Papers Table */}
            {filteredQpDeskAssignments.length === 0 ? (
              <div className="p-12 text-center bg-white rounded-3xl border border-dashed border-zinc-300">
                <div className="w-16 h-16 rounded-full bg-purple-50 text-purple-700 mx-auto flex items-center justify-center mb-4">
                  <Printer className="h-8 w-8 text-[#120c7a]" />
                </div>
                <h4 className="text-base font-black text-zinc-800">
                  {testLockedAssignments.length === 0 ? "No Question Papers Test-Locked Yet" : "No Matching Question Papers Found"}
                </h4>
                <p className="text-xs text-zinc-500 max-w-md mx-auto mt-1 leading-relaxed">
                  {testLockedAssignments.length === 0
                    ? "When you review question papers in the QP Scrutiny Board and click 'Test Lock', they will automatically appear here on the QP Desk for Test Printing and Finalization."
                    : "Try adjusting your search query or filter."}
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-3xl border border-zinc-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-zinc-50/80 border-b border-zinc-200 text-zinc-600 font-extrabold uppercase text-[11px] tracking-wider">
                        <th className="p-4">Course Code &amp; Title</th>
                        <th className="p-4">Department / Reg</th>
                        <th className="p-4">External Setter</th>
                        <th className="p-4 text-center">Sets Available</th>
                        <th className="p-4 text-center">Status</th>
                        <th className="p-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 font-sans">
                      {filteredQpDeskAssignments.map((ass) => {
                        const matchingReport = scrutinyReports.find((r) => r.assignmentId === ass.id);
                        const isFinalized = Boolean(ass.finalized || matchingReport?.finalized);
                        const hasTwoSets = Boolean(
                          ass.submittedPaperB ||
                          ass.numSets === 2 ||
                          matchingReport?.setB?.length > 0
                        );

                        return (
                          <tr key={ass.id} className="hover:bg-zinc-50/80 transition-colors">
                            <td className="p-4 align-middle">
                              <div className="flex items-center gap-2 mb-1">
                                <span className="px-2 py-0.5 rounded-md font-mono font-black text-[11px] bg-blue-50 text-[#120c7a] border border-blue-200">
                                  {ass.subjectCode}
                                </span>
                                {isFinalized && (
                                  <span className="px-2 py-0.5 rounded-md font-black text-[10px] bg-purple-100 text-purple-900 border border-purple-300 inline-flex items-center gap-1">
                                    <Lock className="h-2.5 w-2.5 text-purple-700" /> Finalized
                                  </span>
                                )}
                              </div>
                              <span className="font-extrabold text-zinc-900 text-sm block">
                                {ass.subjectTitle || ass.subjectName}
                              </span>
                              <span className="text-[11px] text-zinc-400 font-medium">
                                Session: {ass.examSession || selectedExamSession || "Nov. / Dec. 2026"}
                              </span>
                            </td>

                            <td className="p-4 align-middle">
                              <span className="font-bold text-zinc-800 block text-xs">
                                {ass.department}
                              </span>
                              <span className="text-[11px] text-zinc-500 font-medium">
                                Regulation: R-{ass.regulation || "2021"} • Sem: {ass.semester || "V"}
                              </span>
                            </td>

                            <td className="p-4 align-middle">
                              <span className="font-bold text-zinc-800 block text-xs">
                                {ass.setterName || "External Setter"}
                              </span>
                              <span className="text-[11px] text-zinc-500 truncate block max-w-xs" title={ass.setterCollege}>
                                {ass.setterCollege || "Confidential Institution"}
                              </span>
                            </td>

                            <td className="p-4 text-center align-middle">
                              {hasTwoSets ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200">
                                  <span>Set A &amp; Set B</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200">
                                  <span>Set A Only</span>
                                </span>
                              )}
                            </td>

                            <td className="p-4 text-center align-middle">
                              <div className="space-y-1">
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-purple-50 text-purple-900 border border-purple-300 shadow-2xs">
                                  <Lock className="h-3 w-3 text-purple-700" />
                                  Test Locked 🔒
                                </span>
                                {isFinalized ? (
                                  <span className="block text-[10px] font-black text-emerald-700">
                                    Finalized ✓
                                  </span>
                                ) : (
                                  <span className="block text-[10px] font-bold text-amber-700">
                                    Ready to Finalize
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="p-4 text-right align-middle">
                              <div className="flex items-center justify-end gap-2 flex-wrap">
                                {/* Test Print Button */}
                                <button
                                  type="button"
                                  onClick={() => handleInitiateTestPrint(ass)}
                                  className="px-3.5 py-2 rounded-xl bg-[#120c7a] hover:bg-[#1a129e] text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                                  title="Test Print Official Autonomous Question Paper format"
                                >
                                  <Printer className="h-3.5 w-3.5 text-amber-300" />
                                  <span>Test Print</span>
                                </button>

                                {/* Finalise Button */}
                                {isFinalized ? (
                                  <span
                                    className="px-3 py-2 rounded-xl bg-purple-100 text-purple-900 border border-purple-300 font-black text-xs inline-flex items-center gap-1.5 shadow-2xs cursor-default"
                                    title="Question paper is finalized and permanently locked"
                                  >
                                    <Lock className="h-3.5 w-3.5 text-purple-700" />
                                    <span>Finalized 🔒</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedFinalizeAssignment(ass);
                                      setFinalizeConfirmText("");
                                    }}
                                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                                    title="Finalize Question Paper (Type 'confirm' to lock permanently)"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5 text-white" />
                                    <span>Finalise</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

          </div>
        )}

        {/* ========================================================================= */}
        {/* MODAL: ADD / EDIT SCRUTINY MEMBER & ALLOCATE QUESTION PAPERS (MAX 10) */}
        {/* ========================================================================= */}
        {showAddScrutinyModal && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
            <div className="bg-white rounded-3xl w-full max-w-6xl max-h-[92vh] flex flex-col shadow-2xl border border-zinc-200 overflow-hidden">
              
              {/* Modal Top Header */}
              <div className="px-6 py-4.5 bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#2b1fb0] text-white flex items-center justify-between shrink-0 shadow-sm">
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center shadow-inner shrink-0">
                    <UserCheck className="h-5 w-5 text-amber-300" />
                  </div>
                  <div>
                    <h3 className="font-black text-base sm:text-lg tracking-tight">
                      {editingScrutinyMember ? "Edit Scrutiny Committee Member & Allocations" : "Add Scrutiny Committee Member & Allocate Papers"}
                    </h3>
                    <p className="text-xs text-blue-200 font-medium">
                      Allocate up to a maximum of 10 submitted question papers for confidential autonomous examination scrutiny.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAddScrutinyModal(false)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer"
                  title="Close Modal"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              {/* Modal Body - 2 Columns */}
              <form onSubmit={handleSaveScrutinyMember} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
                
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  
                  {/* Column 1: Member Profile (Span 5) */}
                  <div className="lg:col-span-5 space-y-3.5 bg-slate-50/80 p-5 rounded-2xl border border-zinc-200">
                    <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wider flex items-center gap-2 border-b border-zinc-200 pb-2.5">
                      <Users className="h-4 w-4 text-[#120c7a]" />
                      <span>Member Profile &amp; Credentials</span>
                    </h4>

                    <div>
                      <label className="block text-xs font-bold text-zinc-700 mb-1">
                        Full Name with Salutation *
                      </label>
                      <input
                        type="text"
                        required
                        value={scrutinyName}
                        onChange={(e) => setScrutinyName(e.target.value)}
                        placeholder="e.g. Dr. K. Ramanathan"
                        className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-semibold placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          Official Email Address *
                        </label>
                        <input
                          type="email"
                          required
                          value={scrutinyEmail}
                          onChange={(e) => setScrutinyEmail(e.target.value)}
                          placeholder="member@institution.edu.in"
                          className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-semibold placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          Phone / WhatsApp Number
                        </label>
                        <input
                          type="text"
                          value={scrutinyPhone}
                          onChange={(e) => setScrutinyPhone(e.target.value)}
                          placeholder="e.g. 9876543210"
                          className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-semibold placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          Academic Designation
                        </label>
                        <select
                          value={scrutinyDesignation}
                          onChange={(e) => setScrutinyDesignation(e.target.value)}
                          className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-semibold focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                        >
                          <option value="Professor">Professor</option>
                          <option value="Associate Professor">Associate Professor</option>
                          <option value="Assistant Professor (Sr. Gr.)">Assistant Professor (Sr. Gr.)</option>
                          <option value="Assistant Professor">Assistant Professor</option>
                          <option value="Head of Department">Head of Department</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          Department
                        </label>
                        <input
                          type="text"
                          value={scrutinyDept}
                          onChange={(e) => setScrutinyDept(e.target.value)}
                          placeholder="e.g. Mechanical Engineering"
                          className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-semibold placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-zinc-700 mb-1">
                        College / University Affiliation
                      </label>
                      <input
                        type="text"
                        value={scrutinyAffiliation}
                        onChange={(e) => setScrutinyAffiliation(e.target.value)}
                        placeholder="e.g. Government College of Technology, Coimbatore"
                        className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-semibold placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1">
                          Date of Scrutiny *
                        </label>
                        <input
                          type="date"
                          required
                          value={scrutinyDate}
                          onChange={(e) => setScrutinyDate(e.target.value)}
                          className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-semibold focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-zinc-700 mb-1 flex items-center justify-between">
                          <span>Scrutiny Mode *</span>
                          <span className={`text-[10px] font-black px-1.5 py-0.2 rounded ${
                            scrutinyMode === "Online"
                              ? "bg-sky-100 text-sky-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}>
                            {scrutinyMode === "Online" ? "TA Not Valid" : "TA Allowed"}
                          </span>
                        </label>
                        <select
                          value={scrutinyMode}
                          onChange={(e) => setScrutinyMode(e.target.value)}
                          className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-bold focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                        >
                          <option value="Physical">Physical (In-Person / TA Allowed)</option>
                          <option value="Online">Online (Virtual / TA Not Valid)</option>
                        </select>
                      </div>
                    </div>

                    <div className={`p-2.5 rounded-xl border text-[11px] font-semibold flex items-center gap-2 ${
                      scrutinyMode === "Online"
                        ? "bg-sky-50 border-sky-200 text-sky-900"
                        : "bg-emerald-50 border-emerald-200 text-emerald-900"
                    }`}>
                      {scrutinyMode === "Online" ? (
                        <>
                          <Globe className="h-4 w-4 text-sky-600 shrink-0" />
                          <span><strong>Online Mode:</strong> Travelling Allowance (TA) is strictly not valid / ₹0.00 on the remuneration claim form.</span>
                        </>
                      ) : (
                        <>
                          <Building2 className="h-4 w-4 text-emerald-600 shrink-0" />
                          <span><strong>Physical Mode:</strong> Travelling Allowance (TA) is valid and computed based on travel distance (km).</span>
                        </>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-zinc-700 mb-1">
                        Confidential Access Key / Password *
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          required
                          value={scrutinyPassword}
                          onChange={(e) => setScrutinyPassword(e.target.value)}
                          placeholder="Enter password"
                          className="w-full bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs text-zinc-800 font-mono font-bold placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/10 transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setScrutinyPassword("SC@" + Math.random().toString(36).substring(2, 7).toUpperCase())}
                          className="px-3.5 py-2.5 rounded-xl bg-zinc-200/90 hover:bg-zinc-300 text-zinc-800 text-xs font-bold shrink-0 cursor-pointer transition-colors"
                          title="Generate new password"
                        >
                          Regen
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Column 2: Question Paper Allocation (Span 7) */}
                  <div className="lg:col-span-7 space-y-3.5 flex flex-col">
                    {(() => {
                      // Helper to check if an assignment is already allocated to another member
                      const getAssignmentAllocInfo = (ass) => {
                        const otherMember = scrutinyMembers.find(
                          (m) => (!editingScrutinyMember || m.id !== editingScrutinyMember.id) &&
                                 Array.isArray(m.allocatedQpIds) &&
                                 m.allocatedQpIds.includes(ass.id)
                        );
                        if (otherMember) {
                          return {
                            isAllocatedToOther: true,
                            memberName: otherMember.name || "Scrutiny Member",
                            memberDept: otherMember.department || "",
                            memberAffiliation: otherMember.affiliation || "",
                            memberId: otherMember.id
                          };
                        }
                        if (ass.scrutinyMemberId && (!editingScrutinyMember || ass.scrutinyMemberId !== editingScrutinyMember.id)) {
                          const matched = scrutinyMembers.find((m) => m.id === ass.scrutinyMemberId);
                          return {
                            isAllocatedToOther: true,
                            memberName: matched?.name || ass.scrutinyAllocatedTo || "Scrutiny Member",
                            memberDept: matched?.department || "",
                            memberAffiliation: matched?.affiliation || ass.scrutinyMemberAffiliation || "",
                            memberId: ass.scrutinyMemberId
                          };
                        }
                        return {
                          isAllocatedToOther: false,
                          memberName: "",
                          memberDept: "",
                          memberAffiliation: "",
                          memberId: null
                        };
                      };

                      const totalSubmittedQps = filteredSubmittedAssignments.length;
                      const availableQpsCount = filteredSubmittedAssignments.filter((ass) => !getAssignmentAllocInfo(ass).isAllocatedToOther).length;
                      const alreadyAllocatedQpsCount = totalSubmittedQps - availableQpsCount;

                      const displayedAllocationAssignments = filteredSubmittedAssignments.filter((ass) => {
                        const allocInfo = getAssignmentAllocInfo(ass);
                        if (qpAllocationFilter === "available" && allocInfo.isAllocatedToOther) return false;
                        if (qpAllocationFilter === "allocated" && !allocInfo.isAllocatedToOther) return false;
                        if (!qpAllocationSearch) return true;
                        const term = qpAllocationSearch.toLowerCase();
                        return (
                          (ass.subjectCode || "").toLowerCase().includes(term) ||
                          (ass.subjectTitle || "").toLowerCase().includes(term) ||
                          (ass.department || "").toLowerCase().includes(term) ||
                          (ass.setterName || "").toLowerCase().includes(term) ||
                          (allocInfo.memberName || "").toLowerCase().includes(term)
                        );
                      });

                      return (
                        <>
                          <div className="flex items-center justify-between border-b border-zinc-200 pb-2.5">
                            <div className="flex items-center gap-2">
                              <Layers className="h-4.5 w-4.5 text-[#120c7a]" />
                              <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wider">
                                Allocate Question Papers for Inspection
                              </h4>
                            </div>
                            <span className={`text-xs font-black px-3 py-1 rounded-full border shadow-2xs ${
                              allocatedQpIds.length >= 10
                                ? "bg-rose-100 text-rose-800 border-rose-300"
                                : "bg-indigo-50 text-indigo-900 border-indigo-200"
                            }`}>
                              {allocatedQpIds.length} / 10 Selected (Max 10)
                            </span>
                          </div>

                          {/* Filter / Search Bar */}
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                            <div className="relative flex-1">
                              <Search className="h-4 w-4 text-zinc-400 absolute left-3.5 top-3" />
                              <input
                                type="text"
                                value={qpAllocationSearch}
                                onChange={(e) => setQpAllocationSearch(e.target.value)}
                                placeholder="Search by course code, title, setter, or allocated member..."
                                className="w-full pl-10 pr-4 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-xs font-medium text-zinc-800 placeholder-zinc-400 focus:outline-none focus:border-[#120c7a] focus:bg-white shadow-2xs transition-all"
                              />
                            </div>

                            {/* Filter Pills */}
                            <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-xl border border-zinc-200 shrink-0 text-xs">
                              <button
                                type="button"
                                onClick={() => setQpAllocationFilter("all")}
                                className={`px-2.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                                  qpAllocationFilter === "all"
                                    ? "bg-white text-zinc-900 shadow-2xs"
                                    : "text-zinc-600 hover:text-zinc-900"
                                }`}
                              >
                                All ({totalSubmittedQps})
                              </button>
                              <button
                                type="button"
                                onClick={() => setQpAllocationFilter("available")}
                                className={`px-2.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                                  qpAllocationFilter === "available"
                                    ? "bg-emerald-600 text-white shadow-2xs"
                                    : "text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50"
                                }`}
                              >
                                Available ({availableQpsCount})
                              </button>
                              <button
                                type="button"
                                onClick={() => setQpAllocationFilter("allocated")}
                                className={`px-2.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                                  qpAllocationFilter === "allocated"
                                    ? "bg-amber-600 text-white shadow-2xs"
                                    : "text-amber-700 hover:text-amber-900 hover:bg-amber-50"
                                }`}
                              >
                                Allocated ({alreadyAllocatedQpsCount})
                              </button>
                            </div>
                          </div>

                          {/* Scrollable List of Available Submitted QPs */}
                          <div className="max-h-[460px] min-h-[360px] overflow-y-auto border border-zinc-200 rounded-2xl p-3 bg-slate-50/60 space-y-3">
                            {displayedAllocationAssignments.length === 0 ? (
                              <div className="p-12 text-center text-xs text-zinc-400 font-bold">
                                {qpAllocationFilter === "available"
                                  ? "No available unallocated question papers found."
                                  : qpAllocationFilter === "allocated"
                                  ? "No allocated question papers found."
                                  : "No matching question papers found."}
                              </div>
                            ) : (
                              displayedAllocationAssignments.map((ass) => {
                                const allocInfo = getAssignmentAllocInfo(ass);
                                const isSelected = allocatedQpIds.includes(ass.id);
                                const hasTwoSets = Number(ass.numSets) === 2 || Boolean(ass.submittedPaperB || ass.draftPaperB);
                                const currentChosenSet = allocatedQpSets[ass.id] || "setA";

                                return (
                                  <div
                                    key={ass.id}
                                    onClick={() => {
                                      if (!allocInfo.isAllocatedToOther) {
                                        handleToggleQpAllocation(ass.id);
                                      }
                                    }}
                                    className={`p-4 rounded-2xl transition-all flex flex-col gap-2.5 ${
                                      allocInfo.isAllocatedToOther
                                        ? "bg-slate-100/75 border border-slate-300/80 cursor-not-allowed opacity-90 select-none shadow-none"
                                        : isSelected
                                        ? "bg-indigo-50/90 border-2 border-indigo-600 shadow-sm cursor-pointer"
                                        : "bg-white hover:bg-slate-50/90 border border-zinc-200 shadow-2xs cursor-pointer"
                                    }`}
                                  >
                                    {/* Row 1: Header (Code, Badges, Action Button) */}
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-2 min-w-0 flex-1">
                                        <input
                                          type="checkbox"
                                          checked={isSelected}
                                          disabled={allocInfo.isAllocatedToOther}
                                          onChange={() => {}}
                                          className={`h-4.5 w-4.5 rounded text-[#120c7a] border-zinc-300 focus:ring-blue-500 shrink-0 ${
                                            allocInfo.isAllocatedToOther
                                              ? "opacity-30 cursor-not-allowed"
                                              : "cursor-pointer pointer-events-none"
                                          }`}
                                        />
                                        <span className={`font-mono text-xs font-black px-2.5 py-0.5 rounded-lg border shrink-0 ${
                                          allocInfo.isAllocatedToOther
                                            ? "bg-zinc-200/80 text-zinc-600 border-zinc-300"
                                            : "bg-indigo-100 text-[#120c7a] border border-indigo-200"
                                        }`}>
                                          {ass.subjectCode}
                                        </span>
                                        <span className="text-xs font-bold text-zinc-600 truncate" title={`${ass.department} ${ass.regulation ? `(R-${ass.regulation})` : ""}`}>
                                          • {ass.department} {ass.regulation ? `(R-${ass.regulation})` : ""}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-2 shrink-0">
                                        {hasTwoSets && (
                                          <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-purple-100 text-purple-900 border border-purple-200 shrink-0">
                                            2 Sets (A &amp; B)
                                          </span>
                                        )}
                                        {allocInfo.isAllocatedToOther ? (
                                          <span
                                            className="text-[11px] font-black px-3 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs flex items-center gap-1.5 shrink-0"
                                            title={`This paper is already allocated to ${allocInfo.memberName}`}
                                          >
                                            <Lock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                                            <span>Allocated to: <strong className="font-black underline decoration-amber-500">{allocInfo.memberName}</strong></span>
                                          </span>
                                        ) : (
                                          <span className={`text-[11px] font-black px-3 py-1 rounded-lg transition-all shrink-0 ${
                                            isSelected
                                              ? "bg-[#120c7a] text-white shadow-2xs"
                                              : "bg-zinc-100 hover:bg-[#120c7a] hover:text-white text-zinc-700 border border-zinc-300"
                                          }`}>
                                            {isSelected ? "Selected ✓" : "+ Add Paper"}
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    {/* Row 2: Prominent Course Title */}
                                    <div className="pl-6.5">
                                      <h4 className={`text-sm font-extrabold leading-snug ${allocInfo.isAllocatedToOther ? "text-zinc-600" : "text-zinc-900"}`}>
                                        {ass.subjectTitle}
                                      </h4>
                                    </div>

                                    {/* Row 3: Meta Strip (Setter & Session Info filling the card) */}
                                    <div className="pl-6.5 flex items-center justify-between text-[11px] text-zinc-500 font-medium pt-1 border-t border-zinc-100 gap-2">
                                      <div className="flex items-center gap-1.5 truncate min-w-0 flex-1">
                                        <span className="text-zinc-400 shrink-0">Setter:</span>
                                        <strong className="text-zinc-800 font-bold truncate">
                                          {ass.setterName || "External Setter"}
                                        </strong>
                                        {ass.setterCollege && (
                                          <span className="text-zinc-400 truncate">({ass.setterCollege})</span>
                                        )}
                                      </div>
                                      <span className="shrink-0 text-zinc-400 font-medium">
                                        {ass.examSession || "Nov./Dec. 2026"}
                                      </span>
                                    </div>

                                    {/* Row 4: Allocated Info Strip if Allocated to Another Member */}
                                    {allocInfo.isAllocatedToOther && (
                                      <div className="pl-6.5 mt-0.5 flex items-center gap-2 text-[11px] font-bold text-amber-900 bg-amber-50/90 border border-amber-200/90 rounded-xl px-3 py-2">
                                        <UserCheck className="h-4 w-4 text-amber-700 shrink-0" />
                                        <span>
                                          Already allocated to Scrutiny Member: <strong className="font-black text-amber-950 underline decoration-amber-400">{allocInfo.memberName}</strong>{allocInfo.memberAffiliation ? ` (${allocInfo.memberAffiliation})` : ""}. Cannot re-allocate to this member.
                                        </span>
                                      </div>
                                    )}

                                    {/* Row 5: Set Allocation Selector if Course has 2 Sets */}
                                    {hasTwoSets && isSelected && !allocInfo.isAllocatedToOther && (
                                      <div
                                        className="mt-1.5 pt-2 border-t border-indigo-200/80 bg-indigo-50/50 p-2.5 rounded-xl border border-indigo-200/60"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <div className="flex items-center justify-between mb-1.5">
                                          <span className="text-[11px] font-black uppercase tracking-wider text-[#120c7a] flex items-center gap-1.5">
                                            <Split className="h-3.5 w-3.5 text-indigo-700" />
                                            <span>Scrutiny Allocation Scope:</span>
                                          </span>
                                          <span className="text-[10px] font-bold text-indigo-900 bg-white px-2 py-0.5 rounded-md border border-indigo-100">
                                            {currentChosenSet === "both" ? "Both Sets (A & B)" : currentChosenSet === "setA" ? "Set A Only" : "Set B Only"}
                                          </span>
                                        </div>
                                        <div className="grid grid-cols-3 gap-1.5 w-full bg-white p-1 rounded-lg border border-indigo-200 shadow-2xs">
                                          <button
                                            type="button"
                                            onClick={() => handleSelectSetForQp(ass.id, "both")}
                                            className={`w-full py-1.5 px-1 rounded-md text-[11px] font-black transition-all cursor-pointer text-center truncate ${
                                              currentChosenSet === "both"
                                                ? "bg-[#120c7a] text-white shadow-xs"
                                                : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
                                            }`}
                                            title="Allocate Both Sets (A & B)"
                                          >
                                            Both Sets (A &amp; B)
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleSelectSetForQp(ass.id, "setA")}
                                            className={`w-full py-1.5 px-1 rounded-md text-[11px] font-black transition-all cursor-pointer text-center truncate ${
                                              currentChosenSet === "setA"
                                                ? "bg-[#120c7a] text-white shadow-xs"
                                                : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
                                            }`}
                                            title="Allocate Set A Only"
                                          >
                                            Set A Only
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleSelectSetForQp(ass.id, "setB")}
                                            className={`w-full py-1.5 px-1 rounded-md text-[11px] font-black transition-all cursor-pointer text-center truncate ${
                                              currentChosenSet === "setB"
                                                ? "bg-[#120c7a] text-white shadow-xs"
                                                : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
                                            }`}
                                            title="Allocate Set B Only"
                                          >
                                            Set B Only
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </>
                      );
                    })()}

                    <p className="text-[11px] text-zinc-500 font-medium italic">
                      Tip: You can select up to 10 question papers. The member will inspect each paper individually and submit respective scrutiny reports.
                    </p>
                  </div>

                </div>

                {/* Modal Action Buttons */}
                <div className="pt-4 border-t border-zinc-200 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowAddScrutinyModal(false)}
                    className="px-5 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-bold transition-all cursor-pointer"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={savingScrutinyMember}
                    className="px-6 py-2.5 rounded-xl bg-[#120c7a] hover:bg-[#1a129e] text-white text-xs font-extrabold flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    <span>{savingScrutinyMember ? "Saving Member..." : "Save Member & Generate Link"}</span>
                  </button>
                </div>

              </form>

            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* MODAL: VIEW OFFICIAL SCRUTINY REPORT & VERIFICATION CHECKLIST */}
        {/* ========================================================================= */}
        {selectedScrutinyReport && (
          <ScrutinyReportModal
            report={selectedScrutinyReport}
            assignment={selectedScrutinyAssignment}
            isCoeView={true}
            onClose={() => {
              setSelectedScrutinyReport(null);
              setSelectedScrutinyAssignment(null);
            }}
            onReportUpdated={(updated) => {
              setSelectedScrutinyReport(updated);
              setScrutinyReports((prev) => prev.map((r) => r.id === updated.id ? updated : r));
            }}
          />
        )}

        {/* ========================================================================= */}
        {/* MODAL: VIEW SIGNED FORM OF ACCEPTANCE & APPOINTMENT ORDER DOSSIER */}
        {/* ========================================================================= */}
        {selectedScrutinyDossierMember && (
          <ScrutinyAcceptanceModal
            member={selectedScrutinyDossierMember}
            isOpen={Boolean(selectedScrutinyDossierMember)}
            onClose={() => setSelectedScrutinyDossierMember(null)}
            examSession={selectedExamSession}
            coeSignatureUrl={activeCoeSignature || currentUserProfile?.signatureUrl || selectedScrutinyDossierMember.coeSignatureUrl}
            allocatedAssignments={assignments.filter((a) => selectedScrutinyDossierMember?.allocatedQpIds?.includes(a.id))}
          />
        )}

        {/* ========================================================================= */}
        {/* MODAL: VIEW & PRINT REMUNERATION CLAIM FORM */}
        {/* ========================================================================= */}
        {selectedClaimMember && (() => {
          const liveMember = scrutinyMembers.find((m) => m.id === selectedClaimMember.id) || selectedClaimMember;
          const memberReportsMap = {};
          scrutinyReports.forEach((r) => {
            if (r.assignmentId && (r.memberId === liveMember.id || !r.memberId)) {
              memberReportsMap[r.assignmentId] = r;
            }
          });

          return (
            <ScrutinyRemunerationClaimModal
              member={liveMember}
              isOpen={Boolean(selectedClaimMember)}
              onClose={() => setSelectedClaimMember(null)}
              examSession={selectedExamSession}
              isCoeView={true}
              initialStep="dossier"
              scrutinyReportsMap={memberReportsMap}
              allocatedAssignments={(liveMember.allocatedQpIds || liveMember.allocatedPaperIds || [])
                .map((id) => assignments.find((a) => a.id === id))
                .filter(Boolean)}
              onKmSaved={(updatedMember) => {
                setSelectedClaimMember(updatedMember);
                setScrutinyMembers((prev) =>
                  prev.map((m) => (m.id === updatedMember.id ? { ...m, ...updatedMember } : m))
                );
              }}
            />
          );
        })()}

        {/* ========================================================================= */}
        {/* MODAL: MASTER SCRUTINY BOARD ATTENDANCE, COURSE ALLOCATION & CLAIM AUDIT REPORT */}
        {/* ========================================================================= */}
        <ScrutinyMasterReportModal
          isOpen={isScrutinyMasterReportModalOpen}
          onClose={() => setIsScrutinyMasterReportModalOpen(false)}
          members={scrutinyMembers}
          assignments={assignments}
          scrutinyReports={scrutinyReports}
          examSession={selectedExamSession || "Nov./Dec. 2026"}
        />

        {/* ========================================================================= */}
        {/* MODAL: EXTERNAL QUESTION PAPER SETTER REMUNERATION CLAIM REPORT */}
        {/* ========================================================================= */}
        <SetterClaimReportModal
          isOpen={isSetterClaimReportModalOpen}
          onClose={() => setIsSetterClaimReportModalOpen(false)}
          assignments={filteredAssignments}
          examSession={selectedExamSession || "Nov./Dec. 2026"}
        />

        <SetterClaimBillModal
          assignment={selectedSetterClaimAssignment}
          isOpen={Boolean(selectedSetterClaimAssignment)}
          onClose={() => setSelectedSetterClaimAssignment(null)}
          examSession={selectedExamSession || "Nov./Dec. 2026"}
        />

        {/* ========================================================================= */}
        {/* MODAL: PREVIEW & SEND OFFICIAL SCRUTINY COMMITTEE EMAIL INVITATION */}
        {/* ========================================================================= */}
        {selectedScrutinyEmailMember && (() => {
          const member = selectedScrutinyEmailMember;
          const session = selectedExamSession || "Nov./Dec. 2026";
          const link = `${window.location.origin}/coe-scrutiny-workbench?memberId=${member.id}`;
          const subject = `End Semester Examinations ${session} – Appointment of Question Paper Scrutiny Committee Member – Reg.`;

          const memberAllocatedAssignments = assignments.filter((a) =>
            member.allocatedQpIds?.includes(a.id)
          );

          const allocatedListText = memberAllocatedAssignments.length > 0
            ? memberAllocatedAssignments.map((a) => {
                const setChoice = member.allocatedQpSets?.[a.id] || "setA";
                const setLabel = setChoice === "both" ? "Set A & B" : setChoice === "setA" ? "Set A" : "Set B";
                return `• ${a.subjectCode} - ${a.subjectTitle} (${setLabel})`;
              }).join("\n")
            : "• Allocated question papers will be accessible directly upon portal login.";

          const fullBody = `Dear Prof. ${member.name || "Faculty"},\n\nGreetings from the Office of the Controller of Examinations, C.K. College of Engineering & Technology (Autonomous), Cuddalore!\n\nSub: End Semester Examinations ${session} – Appointment as External Expert for Question Paper Scrutiny Board – Reg.\n\nI am pleased to inform you that you have been nominated as an External Expert Member of the Question Paper Scrutiny Committee for the Autonomous End Semester Examinations (${session}).\n\nALLOCATED QUESTION PAPERS FOR SCRUTINY:\n${allocatedListText}\n\nYOUR SCRUTINY COMMITTEE PORTAL ACCESS CREDENTIALS:\n• Scrutiny Portal Link: ${link}\n• Registered Email ID: ${member.email || ""}\n• Confidential Password: ${member.password || ""}\n\nINSTRUCTIONS FOR SCRUTINY:\n1. Please log in to the QP Scrutiny Portal using the link and credentials provided above.\n2. Review your official Appointment Order and submit your digital Form of Acceptance.\n3. Conduct confidential question-by-question inspection for syllabus alignment, Bloom's cognitive taxonomy level, and typographical accuracy.\n4. Complete the 11-point Scrutiny Verification Checklist and digitally submit your confidential report to the Controller of Examinations.\n\nNote: All examination materials and portal credentials must be treated with utmost confidentiality.\n\nWith kind regards,\n\n${activeSignatoryName || "Dr. N. Kamalakannan"}\n${activeSignatoryTitle || "Controller of Examinations"}\nC.K. College of Engineering & Technology (Autonomous)\nCuddalore – 607 003, Tamil Nadu, India.`;

          const mailtoUrl = `mailto:${encodeURIComponent(member.email || "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(fullBody)}`;
          const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(member.email || "")}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(fullBody)}`;

          return (
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
              <div className="bg-white border border-zinc-200 rounded-2xl sm:rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
                {/* Header */}
                <div className="p-4 sm:p-5 border-b border-zinc-100 flex items-center justify-between bg-zinc-50 rounded-t-2xl sm:rounded-t-3xl">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shadow-xs">
                      <Mail className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="font-extrabold text-[#120c7a] text-base leading-tight">
                        Official Scrutiny Email Invitation Preview
                      </h3>
                      <p className="text-xs text-zinc-500 font-medium">
                        Review the formal letter and credentials before dispatching to the scrutiny member
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedScrutinyEmailMember(null)}
                    className="p-2 rounded-xl text-zinc-400 hover:text-zinc-700 hover:bg-zinc-200/60 transition-colors cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {/* Email Meta Card */}
                <div className="px-5 py-3.5 bg-blue-50/50 border-b border-blue-100/70 text-xs flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-zinc-500 w-16">To:</span>
                      <span className="font-extrabold text-zinc-900">{member.name}</span>
                      <span className="text-zinc-500">&lt;{member.email}&gt;</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                      {member.memberDepartment || member.department || "Academician"}
                    </span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="font-bold text-zinc-500 w-16 shrink-0">Subject:</span>
                    <span className="font-bold text-blue-900 leading-snug">{subject}</span>
                  </div>
                </div>

                {/* Email Content Body */}
                <div className="p-4 sm:p-5 overflow-y-auto flex-1 bg-zinc-50/40">
                  <div className="bg-white border border-zinc-200 rounded-xl p-4 sm:p-5 shadow-xs font-sans text-xs leading-relaxed text-zinc-800 whitespace-pre-wrap select-text">
                    {fullBody}
                  </div>
                </div>

                {/* Footer Controls */}
                <div className="p-4 sm:p-5 border-t border-zinc-200 bg-white flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="text-xs text-zinc-500 font-medium text-center sm:text-left">
                    Review completed? Select an action below:
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(`Subject: ${subject}\n\n${fullBody}`);
                        setScrutinyEmailCopied(true);
                        setTimeout(() => setScrutinyEmailCopied(false), 2500);
                      }}
                      className="flex-1 sm:flex-none px-3.5 py-2.5 rounded-xl border border-zinc-300 hover:bg-zinc-100 text-zinc-800 text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs"
                    >
                      {scrutinyEmailCopied ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          <span className="text-emerald-700">Copied to Clipboard!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 text-zinc-600" />
                          <span>Copy Draft</span>
                        </>
                      )}
                    </button>

                    <a
                      href={mailtoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs"
                    >
                      <Mail className="h-4 w-4" />
                      <span>Send via Default Mail</span>
                    </a>

                    <a
                      href={gmailUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs"
                    >
                      <ExternalLink className="h-4 w-4" />
                      <span>Open in Gmail Web</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => setSelectedScrutinyEmailMember(null)}
                      className="px-3.5 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-bold transition-all cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Review Submitted Paper Modal */}
        {selectedReviewAssignment && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white border border-zinc-200 rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl">
              <div className="p-5 border-b border-zinc-100 flex items-center justify-between bg-zinc-50 rounded-t-3xl">
                <div>
                  <h3 className="font-extrabold text-[#120c7a] text-base">
                    Submitted ESE Question Paper - {selectedReviewAssignment.subjectCode}
                  </h3>
                  <p className="text-xs font-semibold text-zinc-500">
                    Set by {selectedReviewAssignment.setterName} ({selectedReviewAssignment.setterCollege})
                  </p>
                </div>
                <button
                  onClick={() => setSelectedReviewAssignment(null)}
                  className="p-1.5 rounded-xl bg-zinc-200 text-zinc-600 hover:text-zinc-900 cursor-pointer"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-6 flex-1 text-zinc-800">
                {/* Acceptance Details */}
                <div className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200 grid grid-cols-2 gap-4 text-xs font-semibold">
                  <div>
                    <span className="text-zinc-400 block text-[10px] uppercase font-black">Acceptance Status</span>
                    <span className="font-extrabold text-emerald-700 text-sm">Accepted ("Interested")</span>
                  </div>
                  <div>
                    <span className="text-zinc-400 block text-[10px] uppercase font-black">Uploaded Signature</span>
                    {selectedReviewAssignment.signatureUrl ? (
                      <img
                        src={selectedReviewAssignment.signatureUrl}
                        alt="Setter Signature"
                        className="h-12 object-contain bg-white rounded-lg p-1 mt-1 border border-zinc-200"
                      />
                    ) : (
                      <span className="text-zinc-400">No signature image uploaded</span>
                    )}
                  </div>
                </div>

                {/* Remuneration Claim Bill Details */}
                {selectedReviewAssignment.claimBillData && (
                  <div className="p-4 rounded-2xl bg-amber-50/60 border border-amber-200 text-xs space-y-2">
                    <div className="flex items-center justify-between border-b border-amber-200/80 pb-2">
                      <span className="font-extrabold text-[#120c7a] uppercase text-[11px] flex items-center gap-1.5">
                        <Landmark className="h-4 w-4 text-amber-700" /> Question Paper Setter Claim Bill & Bank Details
                      </span>
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-2.5 py-0.5 rounded-md">
                        Submitted: {selectedReviewAssignment.claimBillData.submissionDate || "—"}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 font-semibold pt-1">
                      <div>
                        <span className="text-zinc-500 block text-[10px] uppercase font-bold">Account Holder</span>
                        <span className="font-extrabold text-zinc-900">{selectedReviewAssignment.claimBillData.accHolderName || "—"}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block text-[10px] uppercase font-bold">Bank Name</span>
                        <span className="font-bold text-zinc-900">{selectedReviewAssignment.claimBillData.bankName || "—"}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block text-[10px] uppercase font-bold">Branch Name</span>
                        <span className="font-bold text-zinc-900">{selectedReviewAssignment.claimBillData.branchName || "—"}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block text-[10px] uppercase font-bold">Account Number</span>
                        <span className="font-mono font-extrabold text-emerald-800 text-sm tracking-wider">{selectedReviewAssignment.claimBillData.accountNumber || "—"}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block text-[10px] uppercase font-bold">IFSC Code</span>
                        <span className="font-mono font-extrabold text-indigo-900 text-sm tracking-wider">{selectedReviewAssignment.claimBillData.ifscCode || "—"}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block text-[10px] uppercase font-bold">Account Type</span>
                        <span className="font-bold text-zinc-900">{selectedReviewAssignment.claimBillData.accountType || "Savings (SB)"}</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Permitted Materials Review Card for COE */}
                {(() => {
                  const activeMat = (reviewActiveSet === "setB")
                    ? (selectedReviewAssignment.submittedPaperB?.permittedMaterials || selectedReviewAssignment.permittedMaterialsB)
                    : (selectedReviewAssignment.submittedPaperA?.permittedMaterials || selectedReviewAssignment.submittedPaper?.permittedMaterials || selectedReviewAssignment.permittedMaterialsA || selectedReviewAssignment.permittedMaterials);
                  const mat = activeMat || selectedReviewAssignment.permittedMaterials;
                  if (!mat?.enabled) return null;
                  const list = getPermittedMaterialsList(mat);

                  return (
                    <div className="p-6 rounded-2xl bg-gradient-to-r from-purple-50/80 via-indigo-50/60 to-purple-50/80 border-2 border-purple-200/90 shadow-sm space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-purple-200 pb-3">
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 rounded-xl bg-purple-600 text-white shadow-xs shrink-0">
                            <Package className="h-5 w-5" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-black text-[#120c7a] text-sm sm:text-base">
                                Permitted Examination Materials {selectedReviewAssignment.submittedPaperB ? (reviewActiveSet === "setB" ? "(Set B)" : "(Set A)") : ""}
                              </h3>
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-purple-200/80 text-purple-900 border border-purple-300">
                                Exam Cell Action Required
                              </span>
                            </div>
                            <p className="text-zinc-600 text-xs font-semibold mt-0.5">
                              Approved reference materials to be supplied or permitted in the examination hall for candidates.
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            const reqText = formatMaterialsRequisitionText(selectedReviewAssignment, mat);
                            navigator.clipboard.writeText(reqText);
                            alert("Permitted Materials requisition copied to clipboard! You can paste this into circulars, exam cell logs, or invigilator notices.");
                          }}
                          className="px-3.5 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer shrink-0"
                          title="Copy text requisition for Exam Cell and Invigilators"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Requisition Slip</span>
                        </button>
                      </div>

                      {/* Itemized Materials Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {list.map((item, idx) => (
                          <div key={idx} className="p-3.5 rounded-xl bg-white border border-purple-200 shadow-2xs space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-black uppercase tracking-wider text-purple-800">
                                {item.category}
                              </span>
                              <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${item.badgeColor}`}>
                                Permitted
                              </span>
                            </div>
                            <div className="font-extrabold text-zinc-900 text-xs">
                              {item.label}
                            </div>
                            <div className="text-[11px] font-medium text-zinc-600 leading-relaxed">
                              {item.details}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Special Instructions for Hall Superintendent */}
                      {mat.specialInstructions?.trim() && (
                        <div className="p-3.5 rounded-xl bg-white border border-amber-300 text-xs text-amber-950 flex items-start gap-2.5 shadow-2xs">
                          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                          <div>
                            <span className="font-black uppercase tracking-wide text-[10px] text-amber-800 block">
                              Special Instructions for Hall Superintendent & Invigilators:
                            </span>
                            <span className="font-medium text-zinc-800 text-xs mt-0.5 block">
                              {mat.specialInstructions.trim()}
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Live Notice Banner on Question Paper */}
                      <div className="p-3 rounded-xl bg-white border border-purple-200 flex items-center gap-2.5 text-xs text-zinc-800">
                        <span className="font-black text-purple-900 shrink-0 uppercase text-[10px] tracking-wider">
                          QP Notice:
                        </span>
                        <span className="font-serif font-bold text-zinc-900">
                          {formatPermittedMaterialsNotice(mat)}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Dual Paper Switcher for COE Review (Set A vs Set B) */}
                {selectedReviewAssignment.submittedPaperB && (
                  <div className="flex flex-wrap items-center justify-between gap-3 p-2 bg-zinc-50 rounded-2xl border border-zinc-200">
                    <div className="flex items-center gap-1.5 p-1 bg-zinc-200/80 rounded-xl border border-zinc-300">
                      <button
                        type="button"
                        onClick={() => setReviewActiveSet("setA")}
                        className={`px-4 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${reviewActiveSet === "setA" ? "bg-[#120c7a] text-white shadow-xs" : "text-zinc-600 hover:text-zinc-900"}`}
                      >
                        Question Paper: Set A
                      </button>
                      <button
                        type="button"
                        onClick={() => setReviewActiveSet("setB")}
                        className={`px-4 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${reviewActiveSet === "setB" ? "bg-[#120c7a] text-white shadow-xs" : "text-zinc-600 hover:text-zinc-900"}`}
                      >
                        Question Paper: Set B
                      </button>
                    </div>

                    {selectedReviewAssignment.aiSimilarityResult && (
                      <div className="flex items-center gap-2">
                        <span className={`px-3 py-1.5 rounded-xl text-xs font-black border inline-flex items-center gap-1.5 ${
                          Number(selectedReviewAssignment.aiSimilarityResult.overallSimilarityPercent || 0) <= 25
                            ? "bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs"
                            : "bg-rose-50 text-rose-800 border-rose-300 shadow-2xs"
                        }`}>
                          <Sparkles className="h-3.5 w-3.5" />
                          AI Similarity: {selectedReviewAssignment.aiSimilarityResult.overallSimilarityPercent}%
                          <span className="text-[10px] font-semibold opacity-75">(Max: 25.0%)</span>
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Submitted Questions Content - Official ESE QP Table Template */}
                {((reviewActiveSet === "setB" && selectedReviewAssignment.submittedPaperB) ? selectedReviewAssignment.submittedPaperB : selectedReviewAssignment.submittedPaper) ? (
                  (() => {
                    const paperToReview = (reviewActiveSet === "setB" && selectedReviewAssignment.submittedPaperB)
                      ? selectedReviewAssignment.submittedPaperB
                      : selectedReviewAssignment.submittedPaper;
                    const setLabel = selectedReviewAssignment.submittedPaperB ? (reviewActiveSet === "setB" ? " (SET B)" : " (SET A)") : "";

                    return (
                      <div className="p-8 rounded-2xl bg-white text-zinc-900 border border-zinc-300 shadow-md font-serif space-y-6">

                        {/* Header Block */}
                        <div className="text-center border-b-2 border-black pb-4 space-y-1">
                          <h1 className="text-2xl font-bold uppercase tracking-wide font-serif text-black">
                            END SEMESTER EXAMINATION{setLabel}
                          </h1>
                          <h2 className="text-xl font-bold text-zinc-900 font-serif">
                            {selectedReviewAssignment.subjectCode} - {selectedReviewAssignment.subjectTitle}
                          </h2>
                          <div className="flex justify-between text-xs mt-3 font-sans font-medium text-zinc-800 px-2">
                            <span>Batch: {selectedReviewAssignment.batch || "2023-2027"}</span>
                            <span>Regulation: R-{selectedReviewAssignment.regulation || "AU - R2021"}</span>
                            <span>Max Marks: {paperToReview.maxMarks || 100}</span>
                            <span>Duration: {paperToReview.duration || "3 Hours"}</span>
                          </div>
                          {(() => {
                            const mat = paperToReview.permittedMaterials || selectedReviewAssignment.permittedMaterials;
                            const matNotice = formatPermittedMaterialsNotice(mat);
                            if (!matNotice) return null;
                            return (
                              <div className="mt-2.5 py-1.5 px-3 bg-zinc-50 border border-zinc-400 text-center text-xs font-bold font-sans text-zinc-900 rounded tracking-wide">
                                {matNotice}
                              </div>
                            );
                          })()}
                          {(() => {
                            const mat = paperToReview.permittedMaterials || selectedReviewAssignment.permittedMaterials;
                            if (!mat?.enabled || !mat?.specialInstructions?.trim()) return null;
                            return (
                              <div className="text-[11px] font-sans italic text-zinc-700 text-center mt-1">
                                Note for Hall Superintendent: {mat.specialInstructions.trim()}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Question Paper Sections & Tables */}
                        {paperToReview.sections?.map((sec) => (
                      <div key={sec.id || sec.name} className="space-y-2 my-6">
                        <div className="border-b-2 border-black pb-1">
                          <h3 className="font-bold text-base uppercase font-sans text-black tracking-wide">
                            {sec.name}
                          </h3>
                          <p className="text-xs italic text-zinc-700 font-sans">
                            {sec.instructions || (sec.name?.includes("A") ? "Answer ALL Questions (10 x 2 = 20 Marks)" : "Answer ALL Questions (Either OR Choice) (5 x 13 = 65 Marks)")}
                          </p>
                        </div>

                        <table className="w-full border-collapse border border-black text-xs font-serif my-2">
                          <thead>
                            <tr className="bg-zinc-200 border-b border-black text-center font-bold font-sans text-black">
                              <th className="border border-black p-2 w-16 text-center">Q. No.</th>
                              <th className="border border-black p-2 text-center">Question</th>
                              <th className="border border-black p-2 w-16 text-center">Marks</th>
                              <th className="border border-black p-2 w-20 text-center">K-Level</th>
                              <th className="border border-black p-2 w-16 text-center">CO</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sec.questions?.map((q, qIdx) => {
                              const isEitherOr = q.optionB !== undefined || q.type === "either_or";
                              const isPartA = !isEitherOr && (q.marks === 2 || !q.marks);
                              const qNoNum = q.qNo || (qIdx + 1);
                              const qNoDisplay = isPartA ? (String(qNoNum).padStart(2, '0') + '.') : String(qNoNum);

                              if (!isEitherOr) {
                                return (
                                  <tr key={qIdx} className="border-b border-black">
                                    <td className="border border-black p-2 text-center font-bold font-sans align-top whitespace-nowrap">
                                      {qNoDisplay}
                                    </td>
                                    <td className="border border-black p-2.5 align-top">
                                      {q.isSplit && q.subParts?.length > 0 ? (
                                        <div className="space-y-2 font-serif text-xs leading-relaxed">
                                          {q.subParts.map((sub, sIdx) => (
                                            <div key={sIdx} className="flex items-start justify-between gap-2">
                                              <div className="flex items-start gap-2 flex-1 min-w-0">
                                                <span className="font-bold font-sans text-xs w-6 shrink-0">{sub.label || getRomanLabel(sIdx)}</span>
                                                <div
                                                  className="prose prose-sm max-w-none text-zinc-900 leading-relaxed font-serif flex-1"
                                                  dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(sub.text || `(Sub-part ${sub.label || getRomanLabel(sIdx)} text pending)`) }}
                                                />
                                              </div>
                                              <span className="font-sans font-bold text-xs text-zinc-900 shrink-0 ml-2">
                                                ({sub.marks})
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        <div
                                          className="prose prose-sm max-w-none text-zinc-900 leading-relaxed font-serif"
                                          dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.text || q.questionText || "(Question text pending)") }}
                                        />
                                      )}
                                    </td>
                                    <td className="border border-black p-2 text-center font-sans font-bold align-middle">
                                      {q.marks || 2}
                                    </td>
                                    <td className="border border-black p-2 text-center font-bold font-sans align-middle whitespace-nowrap">
                                      {q.blooms || q.kLevel || "K1"}
                                    </td>
                                    <td className="border border-black p-2 text-center font-bold font-sans align-middle whitespace-nowrap">
                                      {q.co || "CO1"}
                                    </td>
                                  </tr>
                                );
                              }

                              return (
                                <Fragment key={qIdx}>
                                  {/* Option A Row */}
                                  <tr className="border-b border-black">
                                    <td className="border border-black p-2 text-center font-bold font-sans align-top whitespace-nowrap">
                                      {qNoNum}(a)
                                    </td>
                                    <td className="border border-black p-2.5 align-top">
                                      {q.isSplit && q.subParts?.length > 0 ? (
                                        <div className="space-y-2 font-serif text-xs leading-relaxed">
                                          {q.subParts.map((sub, sIdx) => (
                                            <div key={sIdx} className="flex items-start justify-between gap-2">
                                              <div className="flex items-start gap-2 flex-1 min-w-0">
                                                <span className="font-bold font-sans text-xs w-6 shrink-0">{sub.label || getRomanLabel(sIdx)}</span>
                                                <div
                                                  className="prose prose-sm max-w-none text-zinc-900 leading-relaxed font-serif flex-1"
                                                  dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(sub.text || `(Sub-part ${sub.label || getRomanLabel(sIdx)} text pending)`) }}
                                                />
                                              </div>
                                              <span className="font-sans font-bold text-xs text-zinc-900 shrink-0 ml-2">
                                                ({sub.marks})
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        <div
                                          className="prose prose-sm max-w-none text-zinc-900 leading-relaxed font-serif"
                                          dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.text || q.questionText || "(Question text pending)") }}
                                        />
                                      )}
                                    </td>
                                    <td className="border border-black p-2 text-center font-sans font-bold align-middle">
                                      {q.marks || 16}
                                    </td>
                                    <td className="border border-black p-2 text-center font-bold font-sans align-middle whitespace-nowrap">
                                      {q.blooms || q.kLevel || "K1"}
                                    </td>
                                    <td className="border border-black p-2 text-center font-bold font-sans align-middle whitespace-nowrap">
                                      {q.co || "CO1"}
                                    </td>
                                  </tr>

                                  {/* Centered (OR) Divider Row */}
                                  <tr className="border-b border-black">
                                    <td className="border border-black p-1 bg-zinc-50"></td>
                                    <td className="border border-black p-1.5 text-center font-bold font-sans text-xs tracking-widest text-zinc-900 bg-zinc-50">
                                      (OR)
                                    </td>
                                    <td className="border border-black p-1 bg-zinc-50"></td>
                                    <td className="border border-black p-1 bg-zinc-50"></td>
                                    <td className="border border-black p-1 bg-zinc-50"></td>
                                  </tr>

                                  {/* Option B Row */}
                                  <tr className="border-b border-black">
                                    <td className="border border-black p-2 text-center font-bold font-sans align-top whitespace-nowrap">
                                      {qNoNum}(b)
                                    </td>
                                    <td className="border border-black p-2.5 align-top">
                                      {q.isSplitOptionB && q.subPartsOptionB?.length > 0 ? (
                                        <div className="space-y-2 font-serif text-xs leading-relaxed">
                                          {q.subPartsOptionB.map((sub, sIdx) => (
                                            <div key={sIdx} className="flex items-start justify-between gap-2">
                                              <div className="flex items-start gap-2 flex-1 min-w-0">
                                                <span className="font-bold font-sans text-xs w-6 shrink-0">{sub.label || getRomanLabel(sIdx)}</span>
                                                <div
                                                  className="prose prose-sm max-w-none text-zinc-900 leading-relaxed font-serif flex-1"
                                                  dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(sub.text || `(Sub-part ${sub.label || getRomanLabel(sIdx)} text pending)`) }}
                                                />
                                              </div>
                                              <span className="font-sans font-bold text-xs text-zinc-900 shrink-0 ml-2">
                                                ({sub.marks})
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        <div
                                          className="prose prose-sm max-w-none text-zinc-900 leading-relaxed font-serif"
                                          dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.optionB || "(Option b text pending)") }}
                                        />
                                      )}
                                    </td>
                                    <td className="border border-black p-2 text-center font-sans font-bold align-middle">
                                      {q.marks || 16}
                                    </td>
                                    <td className="border border-black p-2 text-center font-bold font-sans align-middle whitespace-nowrap">
                                      {q.optionBBlooms || q.blooms || q.kLevel || "K1"}
                                    </td>
                                    <td className="border border-black p-2 text-center font-bold font-sans align-middle whitespace-nowrap">
                                      {q.optionBCo || q.co || "CO1"}
                                    </td>
                                  </tr>
                                </Fragment>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ))}

                    {/* Footer Block */}
                    <div className="pt-8 border-t border-zinc-300 flex items-end justify-between text-xs font-sans text-zinc-600">
                      <div>
                        <span className="block font-bold">External Setter Signature:</span>
                        {selectedReviewAssignment.signatureUrl ? (
                          <img src={selectedReviewAssignment.signatureUrl} alt="Signature" className="h-10 object-contain mt-1" />
                        ) : (
                          <span className="text-zinc-400 italic text-[11px] block mt-1">(Digital Signature On File)</span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="font-semibold text-zinc-500">Submitted to COE</span>
                      </div>
                    </div>
                  </div>
                );
              })()
                ) : (
                  <div className="p-8 text-center text-zinc-500">
                    No structured paper data found for this assignment.
                  </div>
                )}
              </div>

              <div className="p-4 border-t border-zinc-100 bg-zinc-50 rounded-b-3xl flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setSelectedReviewAssignment(null)}
                  className="px-4 py-2.5 rounded-xl bg-zinc-200 hover:bg-zinc-300 text-zinc-700 font-bold text-xs cursor-pointer transition-all"
                >
                  Close
                </button>

                <button
                  type="button"
                  disabled={isMovingToTestLock}
                  onClick={() => handleMoveToTestLock(selectedReviewAssignment)}
                  className="px-5 py-2.5 rounded-xl bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold text-xs cursor-pointer shadow-sm flex items-center gap-2 transition-all disabled:opacity-60"
                  title="Lock question paper for test printing and navigate to QP Desk"
                >
                  {isMovingToTestLock ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-300" />
                      <span>Locking & Moving...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5 text-amber-300" />
                      <span>Move to Test Lock</span>
                      <ArrowRight className="h-3.5 w-3.5 text-blue-200" />
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PATTERN DETAILS & MAPPED SUBJECTS MODAL */}
        {viewPatternDetailsModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl border border-zinc-200 shadow-2xl max-w-5xl lg:max-w-6xl w-full max-h-[92vh] overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200">

              {/* Modal Header */}
              <div className="p-6 bg-gradient-to-r from-blue-900 via-[#120c7a] to-indigo-950 text-white flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-3 rounded-2xl bg-white/10 backdrop-blur border border-white/20 text-white">
                    <Layers className="h-6 w-6" />
                  </div>
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-blue-200 block">
                      ESE Question Paper Pattern Details
                    </span>
                    <h2 className="text-lg md:text-xl font-black text-white">
                      {viewPatternDetailsModal.title}
                    </h2>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleEditPattern(viewPatternDetailsModal)}
                    className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 font-black text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer shadow-md"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Edit Pattern</span>
                  </button>

                  <button
                    onClick={() => setViewPatternDetailsModal(null)}
                    className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center text-white transition-all cursor-pointer"
                  >
                    <XCircle className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Modal Body */}
              <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-zinc-50/50">

                {/* Key Metrics Bar */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-white p-3.5 rounded-2xl border border-zinc-200 text-center shadow-xs">
                    <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">Total Marks</span>
                    <span className="text-lg font-black text-emerald-700">{viewPatternDetailsModal.totalMarks} Marks</span>
                  </div>
                  <div className="bg-white p-3.5 rounded-2xl border border-zinc-200 text-center shadow-xs">
                    <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">Duration</span>
                    <span className="text-lg font-black text-zinc-800">{viewPatternDetailsModal.duration || "3 Hours"}</span>
                  </div>
                  <div className="bg-white p-3.5 rounded-2xl border border-zinc-200 text-center shadow-xs">
                    <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">Sections / Parts</span>
                    <span className="text-lg font-black text-[#120c7a]">{viewPatternDetailsModal.sections?.length || 0} Parts</span>
                  </div>
                  <div className="bg-white p-3.5 rounded-2xl border border-zinc-200 text-center shadow-xs">
                    <span className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">Mapped Courses</span>
                    <span className="text-lg font-black text-purple-700">{mappedSubjectsForPattern.length} Subjects</span>
                  </div>
                </div>

                {/* Section 1: Question Parts Breakdown */}
                <div className="bg-white p-5 rounded-3xl border border-zinc-200 shadow-xs space-y-4">
                  <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                    <div className="flex items-center gap-2">
                      <Layers className="h-4 w-4 text-[#120c7a]" />
                      <h3 className="text-xs font-black text-[#120c7a] uppercase tracking-wider">
                        Pattern Question Sections ({viewPatternDetailsModal.sections?.length || 0} Parts)
                      </h3>
                    </div>
                    <span className="text-[11px] font-bold text-zinc-500">Full question structure breakdown</span>
                  </div>

                  <div className="overflow-x-auto border border-zinc-200 rounded-2xl">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-blue-50/50 text-[#120c7a] font-black uppercase text-[10px] tracking-wider border-b border-zinc-200">
                          <th className="py-3.5 px-4 whitespace-nowrap">Part / Section</th>
                          <th className="py-3.5 px-4 text-center whitespace-nowrap">No. of Qs</th>
                          <th className="py-3.5 px-4 text-center whitespace-nowrap">Marks / Q</th>
                          <th className="py-3.5 px-4 text-center whitespace-nowrap">Choice Type</th>
                          <th className="py-3.5 px-4 text-center whitespace-nowrap">Sub-parts Split</th>
                          <th className="py-3.5 px-4 text-center whitespace-nowrap">Section Marks</th>
                          <th className="py-3.5 px-4 min-w-[200px]">Question-wise CO Mapping</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 font-semibold text-zinc-800">
                        {(viewPatternDetailsModal.sections || []).map((sec, idx) => {
                          const secMarks = (Array.isArray(sec.questionConfig) && sec.questionConfig.length > 0)
                            ? sec.questionConfig.reduce((acc, q) => acc + (Number(q.marks) || 0), 0)
                            : ((sec.count || 0) * (sec.marksPerQ || 0));
                          const choiceLabel = sec.choiceType === "either_or"
                            ? "Either-OR (Internal)"
                            : sec.choiceType === "any_n"
                              ? "Choice of N"
                              : "Compulsory";

                          return (
                            <tr key={idx} className="hover:bg-blue-50/20 transition-colors">
                              <td className="py-3.5 px-4 font-black text-[#120c7a] whitespace-nowrap">
                                <div>{sec.name}</div>
                                <div className="text-[10px] text-zinc-500 font-normal">{sec.instructions || "—"}</div>
                              </td>
                              <td className="py-3.5 px-4 text-center font-bold whitespace-nowrap">
                                {sec.count} Qs
                              </td>
                              <td className="py-3.5 px-4 text-center font-bold whitespace-nowrap">
                                {sec.marksPerQ} Marks
                              </td>
                              <td className="py-3.5 px-4 text-center whitespace-nowrap">
                                <span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full border ${sec.choiceType === "either_or"
                                  ? "bg-purple-50 text-purple-700 border-purple-200"
                                  : "bg-blue-50 text-blue-700 border-blue-200"
                                  }`}>
                                  {choiceLabel}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-center whitespace-nowrap">
                                <span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full border ${
                                  sec.allowSubparts
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-rose-50 text-rose-700 border-rose-200"
                                }`}>
                                  {sec.allowSubparts ? "✓ Enabled" : "✕ Disabled"}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-center font-black text-emerald-700 whitespace-nowrap">
                                {secMarks} Marks
                              </td>
                              <td className="py-3.5 px-4 text-xs font-semibold leading-relaxed min-w-[200px]">
                                {Array.isArray(sec.questionConfig) && sec.questionConfig.length > 0 ? (
                                  <div className="flex flex-wrap gap-1 max-w-sm">
                                    {sec.questionConfig.map((qc, qci) => (
                                      <span key={qci} className="text-[10px] font-mono bg-zinc-100 border border-zinc-200 px-1.5 py-0.5 rounded text-zinc-800">
                                        Q{qci + 1}:{qc.co || "CO1"} ({qc.marks || sec.marksPerQ}M)
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-zinc-400 italic text-[11px]">CO1–CO5 Distributed</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Section 2: Assigned Subjects List */}
                <div className="bg-white p-5 rounded-3xl border border-zinc-200 shadow-xs space-y-4">
                  <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                    <div className="flex items-center gap-2">
                      <BookOpen className="h-4 w-4 text-[#120c7a]" />
                      <h3 className="text-xs font-black text-[#120c7a] uppercase tracking-wider">
                        Assigned Courses / Subjects ({mappedSubjectsForPattern.length})
                      </h3>
                    </div>
                    <span className="text-[11px] font-bold text-zinc-500">
                      Subjects mapped to this pattern
                    </span>
                  </div>

                  {mappedSubjectsForPattern.length === 0 ? (
                    <div className="py-8 text-center border-2 border-dashed border-zinc-200 rounded-2xl p-6 text-zinc-500">
                      <AlertCircle className="h-8 w-8 mx-auto mb-2 text-zinc-400" />
                      <p className="font-extrabold text-zinc-800 text-xs">No Subjects Assigned Yet</p>
                      <p className="text-[11px] text-zinc-500 mt-1">Use the "Assign Pattern to Multiple Courses" section in the Question Patterns tab to map subjects to this pattern.</p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-zinc-200 rounded-2xl">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-blue-50/50 text-[#120c7a] font-black uppercase text-[10px] tracking-wider border-b border-zinc-200">
                            <th className="py-3.5 px-4 whitespace-nowrap">Course Code</th>
                            <th className="py-3.5 px-4 min-w-[180px]">Course Title</th>
                            <th className="py-3.5 px-4 whitespace-nowrap">Department</th>
                            <th className="py-3.5 px-4 text-center whitespace-nowrap">Semester</th>
                            <th className="py-3.5 px-4 text-right whitespace-nowrap">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 font-semibold text-zinc-800">
                          {mappedSubjectsForPattern.map((subj) => (
                            <tr key={subj.code} className="hover:bg-blue-50/20 transition-colors">
                              <td className="py-3.5 px-4 font-mono font-black text-[#120c7a] whitespace-nowrap">
                                {subj.code}
                              </td>
                              <td className="py-3.5 px-4 font-bold text-zinc-900 min-w-[180px]">
                                {subj.title}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                {subj.isCommon ? (
                                  <span className="text-[10px] font-black text-purple-800 bg-purple-100 border border-purple-300 px-2.5 py-1 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shadow-2xs">
                                    <span className="w-1.5 h-1.5 rounded-full bg-purple-600 animate-pulse"></span>
                                    {subj.deptDisplay}
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-bold text-zinc-700 bg-zinc-100 border border-zinc-200 px-2.5 py-1 rounded-md whitespace-nowrap">
                                    {subj.department}
                                  </span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 text-center font-bold text-indigo-700 whitespace-nowrap">
                                Sem {subj.semester}
                              </td>
                              <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                <span className="text-[10px] font-black px-2.5 py-1 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-300 inline-block shadow-2xs">
                                  ✓ Mapped
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

              </div>

              {/* Modal Footer */}
              <div className="p-4 bg-zinc-100 border-t border-zinc-200 flex items-center justify-between">
                <button
                  onClick={() => handleEditPattern(viewPatternDetailsModal)}
                  className="px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit Pattern</span>
                </button>

                <button
                  onClick={() => setViewPatternDetailsModal(null)}
                  className="px-5 py-2.5 rounded-xl bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold text-xs transition-all cursor-pointer shadow-md"
                >
                  Close Pattern Details
                </button>
              </div>

            </div>
          </div>
        )}

        {/* CREATE NEW EXAM SESSION MODAL */}
        {showAddSessionModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl border border-zinc-200 shadow-2xl max-w-md w-full overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200">

              {/* Modal Header */}
              <div className="p-6 bg-gradient-to-r from-blue-900 via-[#120c7a] to-indigo-950 text-white flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-2xl bg-white/10 backdrop-blur border border-white/20 text-white">
                    <Calendar className="h-6 w-6 text-amber-300" />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white">Create New Exam Session</h2>
                    <p className="text-[11px] font-semibold text-blue-200">Set up new semester exam event (e.g. Nov/Dec or Apr/May)</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowAddSessionModal(false)}
                  className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all cursor-pointer"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              {/* Form Body */}
              <form onSubmit={handleCreateExamSession} className="p-6 space-y-4">
                <div>
                  <label className={labelCls}>Exam Session Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Nov./Dec. or April/May"
                    value={newSessionName}
                    onChange={(e) => setNewSessionName(e.target.value)}
                    className={inputCls}
                  />
                  <p className="text-[10px] text-zinc-500 mt-1 font-semibold">
                    Enter session prefix (e.g. Nov./Dec. or April/May). The selected Academic Year will be automatically joined!
                  </p>
                </div>

                <div>
                  <label className={labelCls}>Academic Year *</label>
                  <select
                    value={newAcademicYear}
                    onChange={(e) => setNewAcademicYear(e.target.value)}
                    className={inputCls}
                  >
                    {availableAcademicYears.map(ay => (
                      <option key={ay} value={ay}>{ay}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-zinc-500 mt-1 font-semibold">
                    Dynamically derived from active batches in current academic calendar.
                  </p>
                </div>

                {/* Live Session Name Preview Badge */}
                {newSessionName.trim() && (
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs">
                    <span className="text-[10px] uppercase font-black tracking-wider text-blue-700 block mb-0.5">
                      Live Exam Session Name Preview:
                    </span>
                    <span className="font-extrabold text-[#120c7a] font-mono text-sm">
                      {formatExamSessionName(newSessionName, newAcademicYear)}
                    </span>
                  </div>
                )}

                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-start gap-2.5">
                  <Sparkles className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Creating this new session will automatically switch your COE dashboard to manage question papers for the upcoming semester!
                  </span>
                </div>

                <div className="pt-3 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowAddSessionModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-zinc-200 text-zinc-600 font-extrabold text-xs hover:bg-zinc-100 transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-[#120c7a] hover:bg-[#0e0a60] text-white font-extrabold text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Create & Set Active</span>
                  </button>
                </div>
              </form>

            </div>
          </div>
        )}

        {/* OFFICIAL APPOINTMENT ORDER COPY PREVIEW MODAL */}
        {previewOrderAssignment && (
          <AppointmentOrderCopyModal
            assignment={previewOrderAssignment}
            onClose={() => setPreviewOrderAssignment(null)}
          />
        )}

        {/* ========================================================================= */}
        {/* MODAL: COMMON SUBJECT QUESTION PAPER PARAMETERS PROMPT                    */}
        {/* ========================================================================= */}
        {commonSubjectPromptAss && (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl border border-zinc-200 overflow-hidden font-sans animate-in fade-in-50 zoom-in-95 duration-200">
              {/* Header */}
              <div className="px-6 py-4 bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#2b1fb0] text-white flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-amber-300">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-300 bg-amber-400/20 px-2 py-0.5 rounded">
                      Common Subject Parameters
                    </span>
                    <h3 className="font-extrabold text-sm text-white mt-0.5">
                      Configure Test Print &amp; DOCX Details
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCommonSubjectPromptAss(null)}
                  className="p-1 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Body Form */}
              <div className="p-6 space-y-4">
                <div className="p-3.5 bg-blue-50 border border-blue-200/80 rounded-2xl text-xs space-y-1">
                  <div className="font-extrabold text-[#120c7a]">
                    {commonSubjectPromptAss.subjectCode} - {commonSubjectPromptAss.subjectTitle || commonSubjectPromptAss.subjectName}
                  </div>
                  <p className="text-zinc-600">
                    This subject is common across departments ({commonSubjectPromptAss.department || "Multiple Branches"}). Enter the Offering Department and Question Paper Code to place on the official Word (.docx) question paper.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-black text-zinc-800 flex items-center gap-1">
                    <span>Enter Offering Department</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={promptOfferingDept}
                    onChange={(e) => setPromptOfferingDept(e.target.value)}
                    placeholder="e.g. Science and Humanities / Mechanical Engineering"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 bg-white text-xs font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#120c7a] shadow-2xs"
                    autoFocus
                  />
                  <p className="text-[11px] text-zinc-500">
                    This offering department will be printed in bold above the course name on the question paper.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-black text-zinc-800 flex items-center gap-1">
                    <span>Enter Question Paper Code</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={promptQpCode}
                    onChange={(e) => setPromptQpCode(e.target.value)}
                    placeholder="e.g. GE3791 / 21GE301"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 bg-white text-xs font-mono font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#120c7a] shadow-2xs"
                  />
                  <p className="text-[11px] text-zinc-500">
                    This code will be printed inside the official "Question Paper Code" header box.
                  </p>
                </div>
              </div>

              {/* Footer */}
              <div className="px-6 py-3.5 bg-zinc-50 border-t border-zinc-200 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setCommonSubjectPromptAss(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-zinc-600 hover:bg-zinc-200/80 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmCommonSubjectPrompt}
                  className="px-5 py-2 rounded-xl text-xs font-extrabold bg-[#120c7a] hover:bg-[#1a129e] text-white shadow-sm flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5 text-amber-300" />
                  <span>Proceed to Test Print</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* MODAL: TEST PRINT QUESTION PAPER (OFFICIAL AUTONOMOUS FORMAT & DOCX)      */}
        {/* ========================================================================= */}
        {selectedTestPrintAssignment && (() => {
          const ass = selectedTestPrintAssignment;
          const hasTwoSets = Boolean(
            ass.submittedPaperB ||
            ass.numSets === 2 ||
            scrutinyReports.some((r) => r.assignmentId === ass.id && r.setB?.length > 0)
          );
          const targetPaper = (testPrintActiveSet === "setB" && ass.submittedPaperB)
            ? ass.submittedPaperB
            : (ass.submittedPaperA || ass.submittedPaper);
          const sections = targetPaper?.sections || [];
          const partA = sections.find((s) => s.name?.toUpperCase().includes("A") || s.id?.includes("A")) || sections[0];
          const partB = sections.find((s) => s.name?.toUpperCase().includes("B") || s.id?.includes("B")) || sections[1];

          return (
            <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
              <style>{`
                @media print {
                  @page {
                    size: A4 portrait;
                    margin: 15mm 15mm 15mm 15mm;
                  }
                  html, body {
                    background: #fff !important;
                    color: #000 !important;
                    margin: 0 !important;
                    padding: 0 !important;
                  }
                  body * {
                    visibility: hidden !important;
                  }
                  #printable-test-paper, #printable-test-paper * {
                    visibility: visible !important;
                    font-family: 'Times New Roman', Times, serif !important;
                  }
                  #printable-test-paper table,
                  #printable-test-paper th,
                  #printable-test-paper td,
                  #printable-test-paper p,
                  #printable-test-paper div,
                  #printable-test-paper span:not(.mjx-char):not(.mjx-box):not(sub):not(sup) {
                    font-size: 12px !important;
                  }
                  #printable-test-paper table td,
                  #printable-test-paper table th {
                    vertical-align: middle !important;
                  }
                  #printable-test-paper .college-header-lines,
                  #printable-test-paper .college-header-lines * {
                    line-height: 1.15 !important;
                  }
                  #printable-test-paper {
                    position: absolute !important;
                    left: 0 !important;
                    top: 0 !important;
                    width: 100% !important;
                    max-width: 100% !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    box-shadow: none !important;
                    border: none !important;
                    font-size: 12px !important;
                  }
                  tr {
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                  }
                }
              `}</style>

              <div className="bg-white rounded-3xl w-full max-w-5xl max-h-[94vh] flex flex-col shadow-2xl border border-zinc-200 overflow-hidden font-sans">
                {/* Modal Top Control Bar */}
                <div className="px-5 py-3.5 bg-gradient-to-r from-[#120c7a] via-[#1a129e] to-[#2b1fb0] text-white flex flex-wrap items-center justify-between gap-3 shrink-0 shadow-sm">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shadow-inner shrink-0">
                      <Printer className="h-4 w-4 text-amber-300" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-xs text-amber-300">
                          {ass.subjectCode}
                        </span>
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-white/10 text-blue-100">
                          Test Print Preview
                        </span>
                      </div>
                      <h3 className="font-extrabold text-sm text-white truncate max-w-sm sm:max-w-md">
                        {ass.subjectTitle || ass.subjectName}
                      </h3>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Set A / Set B Switcher */}
                    {hasTwoSets && (
                      <div className="flex items-center bg-black/20 p-1 rounded-xl border border-white/15">
                        <button
                          type="button"
                          onClick={() => setTestPrintActiveSet("setA")}
                          className={`px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                            testPrintActiveSet === "setA"
                              ? "bg-white text-[#120c7a] shadow-xs"
                              : "text-blue-100 hover:text-white"
                          }`}
                        >
                          Set A (Main)
                        </button>
                        <button
                          type="button"
                          onClick={() => setTestPrintActiveSet("setB")}
                          className={`px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                            testPrintActiveSet === "setB"
                              ? "bg-white text-[#120c7a] shadow-xs"
                              : "text-blue-100 hover:text-white"
                          }`}
                        >
                          Set B (Alt)
                        </button>
                      </div>
                    )}

                    {/* Download Word (.docx) Button */}
                    <button
                      type="button"
                      onClick={() => handleDownloadTestPrintDocx(ass, testPrintActiveSet)}
                      disabled={isGeneratingDocx}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-extrabold text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
                      title="Download formatted DOCX using Official Autonomous Word Template"
                    >
                      <FileDown className="h-4 w-4 text-white" />
                      <span>{isGeneratingDocx ? "Generating Word Document..." : "Download Word (.docx)"}</span>
                    </button>

                    {/* Close */}
                    <button
                      type="button"
                      onClick={() => setSelectedTestPrintAssignment(null)}
                      className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer ml-1"
                      title="Close Preview"
                    >
                      <XCircle className="h-5 w-5" />
                    </button>
                  </div>
                </div>

                {/* Quick Configuration Bar: QP Code & Offering Department */}
                <div className="bg-slate-100 border-b border-slate-300 px-6 py-2.5 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <Sparkles className="h-4 w-4 text-[#120c7a]" />
                    <span>Autonomous Question Paper Parameters:</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-extrabold text-slate-700">QP Code:</label>
                      <input
                        type="text"
                        value={testPrintQpCode}
                        onChange={(e) => setTestPrintQpCode(e.target.value)}
                        placeholder={ass.subjectCode || "e.g. GE3451"}
                        className="px-3 py-1 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#120c7a] w-36 shadow-2xs"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="text-xs font-extrabold text-slate-700">Offering Department:</label>
                      <input
                        type="text"
                        value={testPrintOfferingDept}
                        onChange={(e) => setTestPrintOfferingDept(e.target.value)}
                        placeholder="e.g. Civil Engineering"
                        className="px-3 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#120c7a] w-60 shadow-2xs"
                      />
                    </div>
                  </div>
                </div>

                {/* Printable Paper Canvas Container */}
                <div className="p-4 sm:p-8 overflow-y-auto bg-zinc-200/60 flex-1">
                  {!targetPaper ? (
                    <div className="p-12 text-center bg-white rounded-2xl border border-zinc-200 max-w-2xl mx-auto">
                      <AlertCircle className="h-10 w-10 text-amber-500 mx-auto mb-3" />
                      <h4 className="text-base font-bold text-zinc-800">No Paper Data Available</h4>
                      <p className="text-xs text-zinc-500 mt-1">The question paper content could not be found for {testPrintActiveSet}.</p>
                    </div>
                  ) : (
                    <div
                      id="printable-test-paper"
                      style={{ fontFamily: "'Times New Roman', Times, serif", fontSize: "12px" }}
                      className="bg-white text-black p-8 sm:p-14 max-w-[850px] mx-auto shadow-xl border border-zinc-300 text-zinc-950 text-[12px] leading-normal"
                    >
                      {/* Top Right Reg No Grid Boxes matching Image 1 */}
                      <div className="flex justify-end items-center gap-2 mb-2 mr-0.5" style={{ fontFamily: "'Times New Roman', Times, serif" }}>
                        <span className="font-bold text-[12px]">Reg. No:</span>
                        <table className="border-collapse p-0 m-0" style={{ borderCollapse: 'collapse', border: '1px solid black' }}>
                          <tbody>
                            <tr>
                              {[...Array(11)].map((_, i) => (
                                <td
                                  key={i}
                                  className="w-[18px] h-[20px] min-w-[18px] max-w-[18px] border border-black p-0 m-0 text-center"
                                  style={{ width: '18px', height: '20px', minWidth: '18px', border: '1px solid black', padding: 0 }}
                                />
                              ))}
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      {/* Centered Question Paper Code Box matching Image 1 */}
                      <div className="text-center my-2">
                        <div
                          className="inline-block border border-black px-6 py-0.5 font-bold text-[12px] tracking-wide"
                          style={{ fontFamily: "'Times New Roman', Times, serif" }}
                        >
                          Question Paper Code: {testPrintQpCode || ass.subjectCode}
                        </div>
                      </div>

                      {/* Centered College Institutional Header matching Image 1 */}
                      <div className="text-center space-y-0.5 my-3 text-[12px] leading-snug" style={{ fontFamily: "'Times New Roman', Times, serif" }}>
                        <div style={{ lineHeight: '1.15' }} className="space-y-0 college-header-lines mb-1">
                          <div className="font-bold text-[12px]" style={{ lineHeight: '1.15' }}>
                            C.K. College of Engineering &amp; Technology, Cuddalore – 607 003.
                          </div>
                          <p className="italic text-[11px]" style={{ lineHeight: '1.15' }}>
                            (An Autonomous Institution, Affiliated to Anna University, Chennai)
                          </p>
                          <p className="text-[12px]" style={{ lineHeight: '1.15' }}>
                            B.E. / B.Tech. End Semester Theory Examinations, {ass.examSession || selectedExamSession || "Nov./Dec. 2026"}.
                          </p>
                        </div>
                        <p className="font-bold text-[12px]">
                          {formatSemesterDisplay(ass.semester)}
                        </p>
                        <p className="font-bold text-[12px]">
                          {testPrintOfferingDept || (resolveOfferingDepartment(ass) || (isCommonSubject(ass) ? "Offering Department Required" : ass.department))}
                        </p>
                        <p className="font-bold text-[12px] uppercase tracking-wide">
                          {(testPrintQpCode || ass.subjectCode)}- {String(ass.subjectTitle || ass.subjectName || "").toUpperCase()}
                        </p>
                        <p className="text-[12px]">
                          {resolveCommonToText(ass)}
                        </p>
                        <p className="font-normal text-[12px]">
                          (Regulation {ass.regulation ? String(ass.regulation).replace(/[^\d]/g, '') : "2021"})
                        </p>
                      </div>

                      {/* Permitted Materials Notice (if any) */}
                      {(() => {
                        const mat = targetPaper.permittedMaterials || ass.permittedMaterials;
                        const matNotice = formatPermittedMaterialsNotice(mat);
                        if (!matNotice) return null;
                        return (
                          <div className="my-2 py-1 px-3 border border-black text-center text-[12px] font-bold font-serif text-black">
                            {matNotice}
                          </div>
                        );
                      })()}

                      {/* 3-Column Banner Row matching Image 1 */}
                      <div
                        className="flex justify-between items-center text-[12px] font-bold my-4 pt-1 border-t-0"
                        style={{ fontFamily: "'Times New Roman', Times, serif" }}
                      >
                        <div className="w-1/3 text-left">Time: {targetPaper.duration || "3 Hours"}</div>
                        <div className="w-1/3 text-center">Answer ALL Questions</div>
                        <div className="w-1/3 text-right">Maximum Marks: {targetPaper.maxMarks || 100}</div>
                      </div>

                      {/* PART – A Section matching Image 1 (or Engineering Graphics 5x20 Either-OR) */}
                      {partA && (() => {
                        const partAQs = partA.questions || [];
                        const isSinglePartEitherOr = !partB && partAQs.some((q) => q.optionB !== undefined || q.type === "either_or");
                        const qCount = partAQs.length || (isSinglePartEitherOr ? 5 : 10);
                        const qMarks = Number(partAQs[0]?.marks) || (isSinglePartEitherOr ? 20 : 2);
                        const partAHeading = isSinglePartEitherOr
                          ? `PART – A  (${qCount} × ${qMarks} = ${qCount * qMarks} Marks)`
                          : "PART – A (10 × 2 = 20 Marks)";

                        return (
                        <div className="mb-6">
                          <div className="text-center font-bold text-[12px] mt-4 mb-3" style={{ fontFamily: "'Times New Roman', Times, serif" }}>
                            {partAHeading}
                          </div>

                          <table className="w-full text-[12px] border-collapse" style={{ fontFamily: "'Times New Roman', Times, serif" }}>
                            <thead>
                              <tr className="font-bold text-center align-middle">
                                <th className="w-12 pb-2.5 font-bold text-center text-[12px] align-middle">Q.No</th>
                                <th className="pb-2.5 font-bold text-center px-4 text-[12px] align-middle">Question</th>
                                <th className="w-14 pb-2.5 font-bold text-center text-[12px] align-middle">Marks</th>
                                <th className="w-12 pb-2.5 font-bold text-center text-[12px] align-middle">KL</th>
                                <th className="w-12 pb-2.5 font-bold text-center text-[12px] align-middle">CO</th>
                              </tr>
                            </thead>
                            <tbody>
                              {partAQs.map((q, idx) => {
                                const defaultCoA = isSinglePartEitherOr
                                  ? (idx === 0 ? "CO1" : idx === 1 ? "CO2" : idx === 2 ? "CO3" : idx === 3 ? "CO4" : "CO5")
                                  : (idx < 2 ? "CO1" : idx < 4 ? "CO2" : idx < 6 ? "CO3" : idx < 8 ? "CO4" : "CO5");
                                const qNoNum = q.qNo || (idx + 1);
                                const isEitherOr = isSinglePartEitherOr && (q.optionB !== undefined || q.type === "either_or");

                                if (!isEitherOr) {
                                  return (
                                    <tr key={idx} className="align-top leading-relaxed text-[12px]">
                                      <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{qNoNum}.</td>
                                      <td className="py-1.5 pr-4 text-left align-top select-text text-[12px]">
                                        <div className="text-[12px]" dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.text || q.questionText || "") }} />
                                      </td>
                                      <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{q.marks || qMarks}</td>
                                      <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{(q.blooms || q.kLevel || (idx % 2 === 0 ? "K1" : "K2")).replace(/^KL/i, "K")}</td>
                                      <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{q.co || defaultCoA}</td>
                                    </tr>
                                  );
                                }

                                return (
                                  <Fragment key={idx}>
                                    <tr className="align-top leading-relaxed text-[12px]">
                                      <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{qNoNum}(a)</td>
                                      <td className="py-1.5 pr-4 text-left align-top select-text text-[12px]">
                                        <div className="text-[12px]" dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.text || q.questionText || "") }} />
                                      </td>
                                      <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{q.marks || qMarks}</td>
                                      <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{(q.blooms || q.kLevel || "K3").replace(/^KL/i, "K")}</td>
                                      <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{q.co || defaultCoA}</td>
                                    </tr>
                                    <tr className="align-middle">
                                      <td className="py-2 text-center align-middle font-normal text-[12px] select-none" colSpan={5}>(OR)</td>
                                    </tr>
                                    <tr className="align-top leading-relaxed text-[12px]">
                                      <td className="pt-1.5 pb-4 text-center align-top whitespace-nowrap text-[12px]">{qNoNum}(b)</td>
                                      <td className="pt-1.5 pb-4 pr-4 text-left align-top select-text text-[12px]">
                                        <div className="text-[12px]" dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.optionB || "") }} />
                                      </td>
                                      <td className="pt-1.5 pb-4 text-center align-top whitespace-nowrap text-[12px]">{q.optionBMarks || q.marks || qMarks}</td>
                                      <td className="pt-1.5 pb-4 text-center align-top whitespace-nowrap text-[12px]">{(q.optionBBlooms || q.blooms || q.kLevel || "K3").replace(/^KL/i, "K")}</td>
                                      <td className="pt-1.5 pb-4 text-center align-top whitespace-nowrap text-[12px]">{q.optionBCo || q.co || defaultCoA}</td>
                                    </tr>
                                  </Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        );
                      })()}

                      {/* PART – B Section matching Image 2 & Image 3 */}
                      {partB && (
                        <div className="mb-6">
                          <div className="text-center font-bold text-[12px] mt-8 mb-3" style={{ fontFamily: "'Times New Roman', Times, serif" }}>
                            PART – B (5 × 16 = 80 Marks)
                          </div>

                          <table className="w-full text-[12px] border-collapse" style={{ fontFamily: "'Times New Roman', Times, serif" }}>
                            <thead>
                              <tr className="font-bold text-center align-middle">
                                <th className="w-12 pb-2.5 font-bold text-center text-[12px] align-middle">Q.No</th>
                                <th className="pb-2.5 font-bold text-center px-4 text-[12px] align-middle">Question</th>
                                <th className="w-14 pb-2.5 font-bold text-center text-[12px] align-middle">Marks</th>
                                <th className="w-12 pb-2.5 font-bold text-center text-[12px] align-middle">KL</th>
                                <th className="w-12 pb-2.5 font-bold text-center text-[12px] align-middle">CO</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(partB.questions || []).map((q, idx) => {
                                const qNoNum = q.qNo || (idx + 11);
                                const isEitherOr = q.optionB !== undefined || q.type === "either_or";
                                const isLastPartBQuestion = idx === (partB.questions || []).length - 1;
                                const defaultCoB = idx === 0 ? "CO1" : idx === 1 ? "CO2" : idx === 2 ? "CO3" : idx === 3 ? "CO4" : "CO5";

                                if (!isEitherOr) {
                                  const hasSplit = q.isSplit && q.subParts?.length > 0;
                                  if (hasSplit) {
                                    return (
                                      <Fragment key={idx}>
                                        {q.subParts.map((sub, sIdx) => {
                                          const isLastSub = sIdx === q.subParts.length - 1;
                                          const extraBottomPad = (isLastSub && !isLastPartBQuestion) ? "pt-1 pb-4" : "py-1";
                                          return (
                                            <tr key={`single_sub_${sIdx}`} className="align-top leading-relaxed text-[12px]">
                                              <td className={`text-center align-top whitespace-nowrap text-[12px] ${extraBottomPad}`}>
                                                {sIdx === 0 ? `${qNoNum}.` : ""}
                                              </td>
                                              <td className={`pl-4 pr-4 text-left align-top select-text text-[12px] ${extraBottomPad}`}>
                                                <div className="flex items-start gap-1 text-[12px]">
                                                  <span className="shrink-0">({sub.label || ROMAN_NUMERALS[sIdx] || sIdx + 1}).</span>
                                                  <div className="flex-1 text-[12px]" dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(sub.text || "") }} />
                                                </div>
                                              </td>
                                              <td className={`text-center align-top whitespace-nowrap text-[12px] ${extraBottomPad}`}>
                                                {sub.marks || Math.round(16 / q.subParts.length)}
                                              </td>
                                              <td className={`text-center align-top whitespace-nowrap text-[12px] ${extraBottomPad}`}>
                                                {(sub.blooms || q.blooms || q.kLevel || "K2").replace(/^KL/i, "K")}
                                              </td>
                                              <td className={`text-center align-top whitespace-nowrap text-[12px] ${extraBottomPad}`}>
                                                {sub.co || q.co || defaultCoB}
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </Fragment>
                                    );
                                  }

                                  return (
                                    <tr key={idx} className="align-top leading-relaxed text-[12px]">
                                      <td className={`text-center align-top whitespace-nowrap text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>{qNoNum}.</td>
                                      <td className={`pr-4 text-left align-top select-text text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>
                                        <div className="text-[12px]" dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.text || q.questionText || "") }} />
                                      </td>
                                      <td className={`text-center align-top whitespace-nowrap text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>{q.marks || 16}</td>
                                      <td className={`text-center align-top whitespace-nowrap text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>{(q.blooms || q.kLevel || "K2").replace(/^KL/i, "K")}</td>
                                      <td className={`text-center align-top whitespace-nowrap text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>{q.co || defaultCoB}</td>
                                    </tr>
                                  );
                                }

                                const hasSplitA = q.isSplit && q.subParts?.length > 0;
                                const hasSplitB = q.isSplitOptionB && q.subPartsOptionB?.length > 0;

                                return (
                                  <Fragment key={idx}>
                                    {/* Option (a) */}
                                    {hasSplitA ? (
                                      q.subParts.map((sub, sIdx) => (
                                        <tr key={`a_sub_${sIdx}`} className="align-top leading-relaxed text-[12px]">
                                          <td className="py-1 text-center align-top whitespace-nowrap text-[12px]">
                                            {sIdx === 0 ? `${qNoNum}(a).` : ""}
                                          </td>
                                          <td className="py-1 pl-4 pr-4 text-left align-top select-text text-[12px]">
                                            <div className="flex items-start gap-1 text-[12px]">
                                              <span className="shrink-0">({sub.label || ROMAN_NUMERALS[sIdx] || sIdx + 1}).</span>
                                              <div className="flex-1 text-[12px]" dangerouslySetInnerHTML={{ __html: sub.text || "" }} />
                                            </div>
                                          </td>
                                          <td className="py-1 text-center align-top whitespace-nowrap text-[12px]">
                                            {sub.marks || Math.round(16 / q.subParts.length)}
                                          </td>
                                          <td className="py-1 text-center align-top whitespace-nowrap text-[12px]">
                                            {(sub.blooms || q.blooms || q.kLevel || "K2").replace(/^KL/i, "K")}
                                          </td>
                                          <td className="py-1 text-center align-top whitespace-nowrap text-[12px]">
                                            {sub.co || q.co || defaultCoB}
                                          </td>
                                        </tr>
                                      ))
                                    ) : (
                                      <tr className="align-top leading-relaxed text-[12px]">
                                        <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{qNoNum}(a).</td>
                                        <td className="py-1.5 pr-4 text-left align-top select-text text-[12px]">
                                          <div className="text-[12px]" dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.text || q.questionText || "") }} />
                                        </td>
                                        <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{q.marks || 16}</td>
                                        <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{(q.blooms || q.kLevel || "K2").replace(/^KL/i, "K")}</td>
                                        <td className="py-1.5 text-center align-top whitespace-nowrap text-[12px]">{q.co || defaultCoB}</td>
                                      </tr>
                                    )}

                                    {/* (OR) Row */}
                                    <tr className="align-middle">
                                      <td className="py-2.5 text-center align-middle font-normal text-[12px] select-none" colSpan={5}>
                                        (OR)
                                      </td>
                                    </tr>

                                    {/* Option (b) */}
                                    {hasSplitB ? (
                                      q.subPartsOptionB.map((sub, sIdx) => {
                                        const isLastSub = sIdx === q.subPartsOptionB.length - 1;
                                        const extraBottomPad = (isLastSub && !isLastPartBQuestion) ? "pt-1 pb-4" : "py-1";
                                        return (
                                          <tr key={`b_sub_${sIdx}`} className="align-top leading-relaxed text-[12px]">
                                            <td className={`text-center align-top whitespace-nowrap text-[12px] ${extraBottomPad}`}>
                                              {sIdx === 0 ? `${qNoNum}(b).` : ""}
                                            </td>
                                            <td className={`pl-4 pr-4 text-left align-top select-text text-[12px] ${extraBottomPad}`}>
                                              <div className="flex items-start gap-1 text-[12px]">
                                                <span className="shrink-0">({sub.label || ROMAN_NUMERALS[sIdx] || sIdx + 1}).</span>
                                                <div className="flex-1 text-[12px]" dangerouslySetInnerHTML={{ __html: sub.text || "" }} />
                                              </div>
                                            </td>
                                            <td className={`text-center align-top whitespace-nowrap text-[12px] ${extraBottomPad}`}>
                                              {sub.marks || Math.round(16 / q.subPartsOptionB.length)}
                                            </td>
                                            <td className={`text-center align-top whitespace-nowrap text-[12px] ${extraBottomPad}`}>
                                              {(sub.blooms || q.optionBBlooms || q.blooms || q.kLevel || "K2").replace(/^KL/i, "K")}
                                            </td>
                                            <td className={`text-center align-top whitespace-nowrap text-[12px] ${extraBottomPad}`}>
                                              {sub.co || q.optionBCo || q.co || defaultCoB}
                                            </td>
                                          </tr>
                                        );
                                      })
                                    ) : (
                                      <tr className="align-top leading-relaxed text-[12px]">
                                        <td className={`text-center align-top whitespace-nowrap text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>{qNoNum}(b).</td>
                                        <td className={`pr-4 text-left align-top select-text text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>
                                          <div className="text-[12px]" dangerouslySetInnerHTML={{ __html: healCorruptedBase64Html(q.optionB || "") }} />
                                        </td>
                                        <td className={`text-center align-top whitespace-nowrap text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>{q.optionBMarks || q.marks || 16}</td>
                                        <td className={`text-center align-top whitespace-nowrap text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>{(q.optionBBlooms || q.blooms || q.kLevel || "K2").replace(/^KL/i, "K")}</td>
                                        <td className={`text-center align-top whitespace-nowrap text-[12px] ${!isLastPartBQuestion ? "pt-1.5 pb-4" : "py-1.5"}`}>{q.optionBCo || q.co || defaultCoB}</td>
                                      </tr>
                                    )}
                                  </Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Ending Line indicating question paper end */}
                      <div className="text-center my-8 text-[13px] tracking-widest select-none font-bold text-zinc-800" style={{ fontFamily: "'Century Schoolbook', 'Times New Roman', Times, serif" }}>
                        --------------------
                      </div>
                    </div>
                  )}
                </div>

                {/* Modal Bottom Footer */}
                <div className="px-6 py-3 bg-zinc-100 border-t border-zinc-200 flex items-center justify-between text-xs">
                  <span className="text-zinc-500 font-medium">
                    Test Print preview renders live from database with MathJax and Autonomous ESE layout.
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedTestPrintAssignment(null)}
                    className="px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-zinc-800 font-bold border border-zinc-300 transition-all cursor-pointer"
                  >
                    Close Preview
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* ========================================================================= */}
        {/* MODAL: FINALISE QUESTION PAPER CONFIRMATION (TYPE 'confirm')               */}
        {/* ========================================================================= */}
        {selectedFinalizeAssignment && (() => {
          const ass = selectedFinalizeAssignment;
          const isMatch = finalizeConfirmText.trim().toLowerCase() === "confirm";

          return (
            <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
              <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl border border-zinc-200 overflow-hidden font-sans animate-in fade-in zoom-in-95 duration-150">
                {/* Modal Header */}
                <div className="px-6 py-5 bg-gradient-to-r from-emerald-700 to-teal-800 text-white flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
                      <Lock className="h-5 w-5 text-amber-300" />
                    </div>
                    <div>
                      <h3 className="font-black text-base">Finalise Master Question Paper</h3>
                      <p className="text-xs text-emerald-100">Permanent lock for autonomous examination printing</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setSelectedFinalizeAssignment(null); setFinalizeConfirmText(""); }}
                    className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer"
                  >
                    <XCircle className="h-5 w-5" />
                  </button>
                </div>

                {/* Modal Body */}
                <div className="p-6 space-y-4">
                  {/* Warning Notice Banner */}
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-2">
                    <div className="flex items-center gap-2 font-black text-amber-900">
                      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                      <span>Permanent Lock Action</span>
                    </div>
                    <p className="leading-relaxed font-medium">
                      Finalizing this Question Paper will <strong>permanently lock all question statements, sub-parts, and scrutiny resolutions</strong>. After finalization, <strong>NO further edits can be made</strong> by COE or scrutiny board members.
                    </p>
                    <p className="text-[11px] text-amber-800 font-semibold italic">
                      If you need to make changes, inspect the Test Print first, return to the QP Scrutiny Board, edit questions, and Test Lock again.
                    </p>
                  </div>

                  {/* Summary Card */}
                  <div className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-500 font-semibold">Course Code:</span>
                      <span className="font-mono font-black text-[#120c7a]">{ass.subjectCode}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-500 font-semibold">Course Title:</span>
                      <span className="font-bold text-zinc-900 truncate max-w-[250px]">{ass.subjectTitle || ass.subjectName}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-500 font-semibold">Department:</span>
                      <span className="font-bold text-zinc-800 truncate max-w-[250px]">{ass.department}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-500 font-semibold">Exam Session:</span>
                      <span className="font-bold text-zinc-800">{ass.examSession || selectedExamSession || "Nov. / Dec. 2026"}</span>
                    </div>
                  </div>

                  {/* Confirmation Input Verification */}
                  <div className="space-y-2 pt-2">
                    <label className="block text-xs font-bold text-zinc-800">
                      To confirm permanent finalization, type <strong className="text-rose-600 font-mono text-sm uppercase">confirm</strong> in the box below:
                    </label>
                    <input
                      type="text"
                      value={finalizeConfirmText}
                      onChange={(e) => setFinalizeConfirmText(e.target.value)}
                      placeholder="Type 'confirm' to unlock"
                      className="w-full px-4 py-2.5 rounded-xl border-2 border-zinc-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-400/20 text-sm font-mono font-bold text-zinc-900 bg-white"
                      autoFocus
                    />
                  </div>
                </div>

                {/* Modal Footer */}
                <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-200 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => { setSelectedFinalizeAssignment(null); setFinalizeConfirmText(""); }}
                    disabled={isFinalizing}
                    className="px-4 py-2.5 rounded-xl border border-zinc-300 text-zinc-700 font-bold text-xs hover:bg-zinc-100 transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmFinalize(ass)}
                    disabled={!isMatch || isFinalizing}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Lock className="h-4 w-4 text-white" />
                    <span>{isFinalizing ? "Finalizing Paper..." : "Finalise & Lock Question Paper"}</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </Layout>
  );
}
