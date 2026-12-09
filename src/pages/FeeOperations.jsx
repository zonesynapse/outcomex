import { useState, useEffect, useMemo, useCallback } from "react";
import { auth, db, functions } from "../firebase";
import { httpsCallable } from "firebase/functions";
import { collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc, getDoc, setDoc, Timestamp, query, where, getDocs, writeBatch, deleteField, runTransaction, serverTimestamp } from "firebase/firestore";
import {
  IndianRupee, Plus, Search, Edit3, Trash2, X, CheckCircle2, AlertCircle,
  CreditCard, Building2, Users, Download, Printer,
  ChevronDown, ChevronRight, FileText, Wallet, Percent, BadgeCheck,
  CalendarDays, Banknote, QrCode, ShieldCheck, Filter, Copy,
  Tags, Pencil, Layers, Save, Bus, BarChart3, ExternalLink,
  Upload, FileSpreadsheet, Check, RefreshCw, HelpCircle, FileUp, Landmark, Clock, UploadCloud,
  Eye, Paperclip
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useDepartments } from "../hooks/useDepartments";
import { useBatches } from "../hooks/useBatches";
import { getSeatConfigurationsRealtime } from "../services/seatService";
import { formatProgrammeKey, formatProgDisplay, sanitizeKey, getRecentBatches } from "../lib/utils";
import { isDeptMatch as isDeptMatchRegistry, getDeptFromRegNo } from "../lib/departmentRegistry";
import OfficialFeeReceiptModal from "../components/OfficialFeeReceiptModal";

const normAlpha = (str) => String(str || "").toLowerCase().replace(/[^a-z0-9]/g, "");
import { getCanonicalDept } from "./FeeDashboard";
import {
  computePaidByConfig,
  isBatchMatch,
  isProgMatch,
  normalizeQuotaStr,
  isQuotaMatchExact,
  isQuotaApplicable,
  normalizeCategoryStr,
  isCategoryMatchExact,
  isCategoryApplicable,
  parseYearStart,
  normHead,
  buildStudentCanonicalLookup,
  aggregatePaymentsByStudent,
  aggregateConcessionsByStudent,
  aggregateOpeningDuesByStudent,
  getActiveSemesterConfigs,
  normalizeStandardReceiptNo,
  isAcademicYearMatch,
  isConcessionApplicableToYear
} from "../utils/feeAllocation";
import Layout from "../components/Layout";
import DirectScholarshipSettlementModal from "../components/DirectScholarshipSettlementModal";
import { getPaymentMode, getPaymentAcademicYear, getPaymentAuditAcademicYear, getPaymentDateObj } from "./FeeDashboard";
import * as XLSX from "xlsx";
import ExcelJS from "exceljs";

const STUDENT_CATEGORY_OPTIONS = ["Regular", "Lateral Entry", "Transfer", "Readmission"];

export const CONCESSION_TYPES = [
  "Merit",
  "First Graduate (FG)",
  "Post Matric Scholarship (PMSS)",
  "Government Scholarship",
  "Management Concession",
  "Sports",
  "Staff",
  "Sibling",
  "SC/ST",
  "OBC",
  "EWS",
  "Income Based",
  "Alumni",
  "Special Waiver",
  "Other"
];

const INITIAL_CONCESSION_FORM = {
  studentId: "",
  studentName: "",
  regNo: "",
  examNumber: "",
  applicationNo: "",
  batch: "",
  department: "",
  programme: "",
  quota: "",
  category: "",
  transportStage: "",
  type: "Merit",
  amount: "",
  percentage: "",
  academicYears: [],
  academicYear: "ALL",
  feeHeads: [],
  feeHead: "",
  remarks: "",
  documentUrl: "",
  documentName: "",
  documentSize: 0,
  documentType: "",
  status: "pending"
};

export const getBatchAcademicYears = (batchStr) => {
  if (!batchStr) return [];
  const m = String(batchStr).match(/(\d{4})\s*[-_]\s*(\d{2,4})/);
  if (!m) return [];
  const startYear = parseInt(m[1], 10);
  let endYear = parseInt(m[2], 10);
  if (endYear < 100) endYear = 2000 + endYear;
  const duration = Math.max(1, Math.min(6, endYear - startYear));
  const years = [];
  for (let i = 0; i < duration; i++) {
    years.push(`${startYear + i}-${startYear + i + 1}`);
  }
  return years;
};

export const COE_FEE_HEADS = [
  "ESE registration Fee",
  "Photocopy Fee",
  "Revaluation Fee",
  "Review Fee"
];

const subscribeAppPaymentsForStudent = (student, setAppPayments) => {
  if (!student) {
    setAppPayments([]);
    return () => { };
  }

  const keys = new Set();
  const addKey = (k) => {
    if (k && typeof k === "string" && k.trim()) {
      keys.add(k.trim());
    }
  };

  addKey(student.applicationNo);
  addKey(student.enquiryId);
  addKey(student.regNo);
  addKey(student.examNumber);
  addKey(student.admissionNo);
  addKey(student.id);
  addKey(student._docId);
  addKey(student.uid);
  addKey(student._profile_data?.enquiryId);
  addKey(student._profile_data?.applicationNo);

  const email = (student.email || student.emailId || student._profile_data?.emailId || "").trim();
  const mobile = (student.mobile || student.parentMobile || student.studentMobile || student._profile_data?.mobile || "").trim();

  const matchingDocSnaps = new Map();

  const parseAndSet = () => {
    const collected = [];
    const seenPayments = new Set();

    matchingDocSnaps.forEach((data, docId) => {
      // 1. Array of payments
      if (Array.isArray(data.payments) && data.payments.length > 0) {
        data.payments.forEach((p, i) => {
          const amt = Number(p.feeAmount || p.amount || 0);
          if (!amt || amt <= 0) return;
          const pId = `app-${docId}-${i}`;
          if (!seenPayments.has(pId)) {
            seenPayments.add(pId);
            const dateVal = p.paymentDate
              ? (p.paymentDate.toDate ? p.paymentDate : Timestamp.fromDate(new Date(p.paymentDate)))
              : (data.createdAt ? (data.createdAt.toDate ? data.createdAt : Timestamp.fromDate(new Date(data.createdAt))) : Timestamp.now());
            collected.push({
              id: pId,
              status: "SUCCESS",
              feeHead: p.feeCategory || p.feeHead || p.head || "Application Fee",
              amount: amt,
              chargedAmount: amt,
              paymentDate: dateVal,
              createdAt: dateVal,
              mode: p.paymentMode || p.mode || "cash",
              receiptNo: `APP ${data.applicationNo || data.enquiryId || docId}`,
              orderId: `APP ${data.applicationNo || data.enquiryId || docId}`,
              _source: "Application",
            });
          }
        });
      }

      // 2. Single payment fields
      if (Number(data.feeAmount) > 0) {
        const amt = Number(data.feeAmount);
        const pId = `app-${docId}-single`;
        if (!seenPayments.has(pId)) {
          seenPayments.add(pId);
          const dateVal = data.paymentDate
            ? (data.paymentDate.toDate ? data.paymentDate : Timestamp.fromDate(new Date(data.paymentDate)))
            : (data.createdAt ? (data.createdAt.toDate ? data.createdAt : Timestamp.fromDate(new Date(data.createdAt))) : Timestamp.now());
          collected.push({
            id: pId,
            status: "SUCCESS",
            feeHead: data.feeCategory || "Application Fee",
            amount: amt,
            chargedAmount: amt,
            paymentDate: dateVal,
            createdAt: dateVal,
            mode: data.paymentMode || "cash",
            receiptNo: `APP ${data.applicationNo || data.enquiryId || docId}`,
            orderId: `APP ${data.applicationNo || data.enquiryId || docId}`,
            _source: "Application",
          });
        }
      }
    });

    setAppPayments(collected);
  };

  const handleSnapshot = (snap) => {
    snap.forEach((d) => matchingDocSnaps.set(d.id, d.data()));
    parseAndSet();
  };

  const unsubs = [];
  for (const k of keys) {
    unsubs.push(onSnapshot(query(collection(db, "enquiries"), where("applicationNo", "==", k)), handleSnapshot, () => { }));
    unsubs.push(onSnapshot(query(collection(db, "enquiries"), where("enquiryId", "==", k)), handleSnapshot, () => { }));
  }
  if (email) {
    unsubs.push(onSnapshot(query(collection(db, "enquiries"), where("emailId", "==", email)), handleSnapshot, () => { }));
  }
  if (mobile) {
    unsubs.push(onSnapshot(query(collection(db, "enquiries"), where("mobile", "==", mobile)), handleSnapshot, () => { }));
  }

  return () => {
    unsubs.forEach(u => u());
  };
};

const DEFAULT_FEE_HEADS = [
  { name: "Tuition Fee", splitType: "academic-year" },
  { name: "Development Fee", splitType: "academic-year" },
  { name: "Library Fee", splitType: "academic-year" },
  { name: "Lab Fee", splitType: "academic-year" },
  { name: "Exam Fee", splitType: "semester" },
  { name: "No Due Fee", splitType: "semester" },
  { name: "Sports Fee", splitType: "academic-year" },
  { name: "Transport Fee", splitType: "academic-year" },
  { name: "Hostel Fee", splitType: "academic-year" },
  { name: "Caution Deposit", splitType: "student" },
  { name: "Placement Fee", splitType: "student" },
  { name: "Revaluation Fee", splitType: "student" },
  { name: "Breakage Fee", splitType: "student" },
  { name: "Addon Fee", splitType: "student" },
  { name: "Alumni Fee", splitType: "student" },
  { name: "Other", splitType: "student" }
];

const PAYMENT_MODES = [
  { value: "cash", label: "Cash (Counter)", icon: "💵" },
  { value: "gateway", label: "HDFC SmartGateway", icon: "🌐" },
  { value: "upi", label: "UPI", icon: "📱" },
  { value: "dd", label: "Demand Draft", icon: "🏛️" },
  { value: "card", label: "Card", icon: "💳" },
  { value: "neft", label: "NEFT/RTGS", icon: "🏦" },
  { value: "cheque", label: "Cheque", icon: "📝" },
];

// QUOTA_OPTIONS now derived dynamically from seat configurations
const BRANCHES = ["CSE", "ECE", "EEE", "ME", "CE", "CSBS", "AIML", "DS", "IT", "AIDS"];

const displayDept = (v) => {
  if (typeof v !== 'string' || !v.trim()) return v || '—';
  let result = v.trim();

  // If it already starts with "Master of" or "Bachelor of", preserve the full name cleanly
  if (/^(?:PG|UG)?\s*[-–•:]*\s*(Master|Bachelor)\s+of/i.test(result)) {
    return result.replace(/^(?:PG|UG)\s*[-–•:]*\s*/i, "").replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim() || '—';
  }

  // Strip leading standalone PG / UG qualifiers if followed by a degree acronym
  result = result.replace(/^(?:PG|UG)\s*[-–•:]*\s*/i, "");

  result = result
    .replace(/^B[\._\s]*Tech[\._\s]*/gi, "B.Tech. ")
    .replace(/^B[\._\s]*E[\._\s]*/gi, "B.E. ")
    .replace(/^M[\._\s]*Tech[\._\s]*/gi, "M.Tech. ")
    .replace(/^M[\._\s]*E[\._\s]*/gi, "M.E. ")
    .replace(/^B[\._\s]*Sc[\._\s]*/gi, "B.Sc. ")
    .replace(/^M[\._\s]*Sc[\._\s]*/gi, "M.Sc. ")
    .replace(/^B[\._\s]*C[\._\s]*A[\._\s]*/gi, "B.C.A. ")
    .replace(/^M[\._\s]*C[\._\s]*A[\._\s]*/gi, "MCA ")
    .replace(/^B[\._\s]*B[\._\s]*A[\._\s]*/gi, "B.B.A. ")
    .replace(/^M[\._\s]*B[\._\s]*A[\._\s]*/gi, "MBA ")
    .replace(/^B[\._\s]*Com[\._\s]*/gi, "B.Com. ")
    .replace(/^M[\._\s]*Com[\._\s]*/gi, "M.Com. ")
    .replace(/^B[\._\s]+A[\._\s]*/gi, "B.A. ")
    .replace(/^M[\._\s]+A[\._\s]*/gi, "M.A. ");
  return result.replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim() || '—';
};

const numberToWordsINR = (num) => {
  if (!num || isNaN(num) || num <= 0) return "Zero Rupees Only";
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const convert = (n) => {
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : "");
    if (n < 1000) return ones[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " and " + convert(n % 100) : "");
    if (n < 100000) return convert(Math.floor(n / 1000)) + " Thousand" + (n % 1000 ? " " + convert(n % 1000) : "");
    if (n < 10000000) return convert(Math.floor(n / 100000)) + " Lakh" + (n % 100000 ? " " + convert(n % 100000) : "");
    return convert(Math.floor(n / 10000000)) + " Crore" + (n % 10000000 ? " " + convert(n % 10000000) : "");
  };
  const mainPart = Math.floor(num);
  const paisePart = Math.round((num - mainPart) * 100);
  let words = "Rupees " + convert(mainPart);
  if (paisePart > 0) {
    words += " and " + convert(paisePart) + " Paise";
  }
  return words + " Only";
};

const getQuota = (obj) => obj?.seatCategory || obj?.quotaAskedFor || obj?.quota || "";
const getCategory = (obj) => obj?.studentCategory || obj?.category || obj?.admissionType || obj?.entryType || "";

const parseStudentDoc = (docId, data) => {
  const meta = data?._meta || {};
  let batch = meta.batch || meta.Batch || meta.batch_name || data?.batch || "";
  let department = meta.department || meta.dept || meta.department_name || data?.department || "";
  let programme = meta.programme || meta.programme_name || meta.prog || data?.programme || "";
  let section = meta.section || data?.section || "";

  if (!batch) {
    const bMatch = String(docId).match(/(\d{4}\s*[-_]\s*\d{2,4})/);
    if (bMatch) {
      const parts = bMatch[1].split(/[-_]/);
      const y1 = parts[0].trim();
      let y2 = parts[1].trim();
      if (y2.length === 2) y2 = '20' + y2;
      batch = `${y1}-${y2}`;
    }
  }

  if (!section) {
    const sMatch = String(docId).match(/Sec-([A-Za-z0-9]+)/i);
    if (sMatch) section = sMatch[0];
  }

  if (!department && docId) {
    let clean = String(docId);
    if (batch) {
      const idx = clean.indexOf(batch);
      if (idx >= 0) clean = clean.slice(idx + batch.length).replace(/^[_-]+/, '');
    }
    if (section) {
      const sIdx = clean.lastIndexOf(section);
      if (sIdx >= 0) clean = clean.slice(0, sIdx).replace(/[_-]+$/, '');
    }
    clean = clean.replace(/^(UG|PG)[_-]+/i, '');
    department = displayDept(clean);
  }

  return { batch, department, programme, section };
};

const deriveBatch = (existingBatch, regNo, dept) => {
  if (existingBatch && existingBatch !== "—" && String(existingBatch).trim()) {
    return String(existingBatch).trim();
  }
  if (!regNo) return "—";
  const clean = String(regNo).trim();
  const match12 = clean.match(/^4207(\d{2})/);
  if (match12) {
    const yr = 2000 + parseInt(match12[1], 10);
    const isPG = (dept || "").toLowerCase().includes("m_b_a") || (dept || "").toLowerCase().includes("mba") || (dept || "").toLowerCase().includes("m_e") || (dept || "").toLowerCase().includes("master");
    const endYr = yr + (isPG ? 2 : 4);
    return `${yr}-${endYr}`;
  }
  const match7 = clean.match(/^(20\d{2})/);
  if (match7) {
    const yr = parseInt(match7[1], 10);
    const isPG = (dept || "").toLowerCase().includes("m_b_a") || (dept || "").toLowerCase().includes("mba") || (dept || "").toLowerCase().includes("m_e") || (dept || "").toLowerCase().includes("master");
    const endYr = yr + (isPG ? 2 : 4);
    return `${yr}-${endYr}`;
  }
  return "—";
};

const formatExcelDate = (dateVal) => {
  if (!dateVal) return "—";
  const d = dateVal.toDate ? dateVal.toDate() : new Date(dateVal);
  if (isNaN(d.getTime())) return "—";
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
};

const deriveStudyYear = (batchStr, academicYearStr) => {
  if (!batchStr) return "I";
  const bMatch = String(batchStr).match(/(20\d{2})/);
  if (!bMatch) return "I";
  const batchStart = parseInt(bMatch[1], 10);

  let ayStart = batchStart;
  if (academicYearStr) {
    const ayMatch = String(academicYearStr).match(/(20\d{2})/);
    if (ayMatch) ayStart = parseInt(ayMatch[1], 10);
  }

  const diff = (ayStart - batchStart) + 1;
  const romanMap = { 1: "I", 2: "II", 3: "III", 4: "IV", 5: "V" };
  if (diff <= 1) return "I";
  if (diff in romanMap) return romanMap[diff];
  if (diff > 5) return "Passed Out";
  return String(diff);
};

export default function FeeOperations() {
  const navigate = useNavigate();
  const location = useLocation();
  const { departments: PROGRAMME_DEPARTMENTS, durations } = useDepartments();
  const { getActiveBatches } = useBatches(durations);
  const [tab, setTab] = useState(() => {
    const qTab = new URLSearchParams(window.location.search).get("tab");
    if (qTab && ["structure", "collect", "receipts", "concessions", "reports", "transport"].includes(qTab)) {
      return qTab;
    }
    if (location.pathname.includes("/fee/operations")) return "collect";
    return "structure";
  });

  useEffect(() => {
    const qTab = new URLSearchParams(location.search).get("tab");
    if (qTab && ["structure", "collect", "receipts", "concessions", "reports", "transport", "calendar"].includes(qTab)) {
      setTab(qTab);
    }
  }, [location.search]);

  const handleTabChange = (targetTab) => {
    setTab(targetTab);
    navigate(`/fee/operations?tab=${targetTab}`, { replace: true });
  };

  const [payments, setPayments] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [concessions, setConcessions] = useState([]);
  const [students, setStudents] = useState([]);
  const [semesterConfigs, setSemesterConfigs] = useState([]);
  const [feeAuditRanges, setFeeAuditRanges] = useState([]);
  const [showFeeRangeModal, setShowFeeRangeModal] = useState(false);
  const [editFeeRangeId, setEditFeeRangeId] = useState(null);
  const [feeRangeForm, setFeeRangeForm] = useState({
    startDate: "",
    endDate: "",
    academicYear: "",
  });
  const [feeConfigs, setFeeConfigs] = useState([]);
  const [feeHeads, setFeeHeads] = useState([]);
  const [seatConfigs, setSeatConfigs] = useState({});
  const [feeFilter, setFeeFilter] = useState({ programme: "", department: "", batch: "", academicYear: "" });
  const filteredFeeConfigs = useMemo(() => {
    const { programme, department, batch, academicYear } = feeFilter;
    if (!programme && !department && !batch && !academicYear) return feeConfigs;
    return feeConfigs.filter(f => {
      if (programme && f.programme !== programme) return false;
      if (department && f.department !== department) return false;
      if (batch && f.batch !== batch) return false;
      if (academicYear && f.academicYear !== academicYear) return false;
      return true;
    });
  }, [feeConfigs, feeFilter]);
  const filterOptions = useMemo(() => {
    const opts = { programmes: {}, departments: {}, batches: {}, academicYears: {} };
    const filtered = feeFilter.programme
      ? feeConfigs.filter(f => f.programme === feeFilter.programme)
      : feeConfigs;
    for (const f of filtered) {
      if (f.programme) opts.programmes[f.programme] = true;
      if (f.department) opts.departments[f.department] = true;
      if (f.batch) opts.batches[f.batch] = true;
      if (f.academicYear) opts.academicYears[f.academicYear] = true;
    }
    const byDept = feeFilter.department
      ? filtered.filter(f => f.department === feeFilter.department)
      : filtered;
    const batches2 = {};
    for (const f of byDept) { if (f.batch) batches2[f.batch] = true; }
    const byBatch = feeFilter.batch
      ? byDept.filter(f => f.batch === feeFilter.batch)
      : byDept;
    const years2 = {};
    for (const f of byBatch) { if (f.academicYear) years2[f.academicYear] = true; }
    return {
      programmes: Object.keys(opts.programmes).sort(),
      departments: Object.keys(opts.departments).sort(),
      batches: Object.keys(batches2).sort(),
      academicYears: Object.keys(years2).sort(),
    };
  }, [feeConfigs, feeFilter]);
  const quotaOptions = useMemo(() => {
    const quotas = new Set();
    Object.values(seatConfigs || {}).forEach(cfg => {
      if (cfg.quotas) Object.keys(cfg.quotas).forEach(q => quotas.add(q));
    });
    return Array.from(quotas);
  }, [seatConfigs]);
  const groupedRows = useMemo(() => {
    const sorted = [...filteredFeeConfigs].sort((a, b) => {
      const pg = (a.programme || '').localeCompare(b.programme || '');
      if (pg) return pg;
      const dp = (a.department || '').localeCompare(b.department || '');
      if (dp) return dp;
      const bt = (a.batch || '').localeCompare(b.batch || '');
      if (bt) return bt;
      return (a.academicYear || '').localeCompare(b.academicYear || '');
    });
    const groups = [];
    let currentGroup = null;
    let currentYear = null;
    sorted.forEach((f) => {
      const batchKey = `${f.programme || ''}|${f.department || ''}|${f.batch || ''}`;
      if (!currentGroup || currentGroup.key !== batchKey) {
        currentYear = null;
        currentGroup = { key: batchKey, programme: f.programme, department: f.department, batch: f.batch, yearGroups: [] };
        groups.push(currentGroup);
      }
      const yr = f.academicYear || '';
      if (!currentYear || currentYear.key !== yr) {
        currentYear = { key: yr, academicYear: yr, headGroups: [] };
        currentGroup.yearGroups.push(currentYear);
      }
      const heads = currentYear.headGroups;
      const last = heads[heads.length - 1];
      if (last && last.head === f.head) {
        last.rows.push(f);
      } else {
        heads.push({ head: f.head, rows: [f] });
      }
    });
    return groups;
  }, [filteredFeeConfigs]);
  const headSplitTypes = useMemo(() => {
    const map = {};
    (feeHeads.length ? feeHeads : DEFAULT_FEE_HEADS).forEach(h => {
      map[h.name || h] = h.splitType || "student";
    });
    return map;
  }, [feeHeads]);

  const allAvailableBatches = useMemo(() => {
    const activeConfigs = getActiveSemesterConfigs(semesterConfigs);
    const activeBatchSet = new Set();
    activeConfigs.forEach(c => {
      const bList = Array.isArray(c.batch) ? c.batch : (c.batch ? [c.batch] : []);
      bList.forEach(b => b && activeBatchSet.add(b.trim()));
    });

    const set = new Set();
    // Prioritize active calendar batches
    activeBatchSet.forEach(b => set.add(b));

    // Also include batches from active studying students
    students.forEach(s => {
      const b = (s.batch || s._profile_data?.batch || "").trim();
      if (b && (activeBatchSet.size === 0 || Array.from(activeBatchSet).some(ab => isBatchMatch(ab, b)))) {
        set.add(b);
      }
    });

    // If no active batches found, fallback to feeConfigs and standard batches
    if (set.size === 0) {
      feeConfigs.forEach(f => {
        if (f.batch) set.add(f.batch.trim());
      });
      ["2025-2029", "2024-2028", "2023-2027", "2022-2026"].forEach(b => set.add(b));
    }

    return Array.from(set).sort().reverse();
  }, [students, feeConfigs, semesterConfigs]);

  const activeHeadsList = useMemo(() => {
    const raw = (feeHeads.length ? feeHeads : DEFAULT_FEE_HEADS);
    const seen = new Set();
    const list = [];
    raw.forEach(h => {
      const name = (typeof h === "string" ? h : h.name || "").trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        list.push(name);
      }
    });
    return list;
  }, [feeHeads]);
  const [showHeadModal, setShowHeadModal] = useState(false);
  const [headEditIdx, setHeadEditIdx] = useState(null);
  const [headEditVal, setHeadEditVal] = useState("");
  const [toast, setToast] = useState({ show: false, message: "", type: "success" });

  // Fee Structure state
  const [showFeeModal, setShowFeeModal] = useState(false);
  const [editFeeId, setEditFeeId] = useState(null);
  const [feeForm, setFeeForm] = useState({ programme: "", batch: "", academicYear: "", semester: "", department: "", quota: "", studentCategory: "", head: "", amount: "", sameForAllYears: false });

  // Payment state
  const [studentSearch, setStudentSearch] = useState("");
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [selectedStudentQuota, setSelectedStudentQuota] = useState("");
  const [selectedStudentCategory, setSelectedStudentCategory] = useState("");
  const [selectedStudentStage, setSelectedStudentStage] = useState("");
  const [appPayments, setAppPayments] = useState([]);
  const [selectedHeads, setSelectedHeads] = useState([]);
  const [paymentForm, setPaymentForm] = useState({ amount: "", mode: "cash", feeHead: "", academicYear: "", remarks: "", refNo: "", paymentDate: new Date().toISOString().split("T")[0] });
  const [paymentAccount, setPaymentAccount] = useState("76980");
  const [examPayForm, setExamPayForm] = useState({
    category: "ESE Exam Fee",
    amount: "",
    mode: "upi",
    academicYear: "2026-2027",
    paymentDate: new Date().toISOString().split("T")[0],
    refNo: "",
    remarks: "",
    appId: "",
    examId: "",
  });

  // Receipt state
  const [receiptSearch, setReceiptSearch] = useState("");
  const [receiptDateFrom, setReceiptDateFrom] = useState("");
  const [receiptDateTo, setReceiptDateTo] = useState("");
  const [receiptModal, setReceiptModal] = useState({ open: false, payment: null });
  const [selectedHistoryPayments, setSelectedHistoryPayments] = useState([]);

  const handleToggleSelectHistoryPayment = (paymentId) => {
    setSelectedHistoryPayments((prev) =>
      prev.includes(paymentId) ? prev.filter((id) => id !== paymentId) : [...prev, paymentId]
    );
  };

  const handleSelectAllHistoryPayments = (checked) => {
    const allPayments = (studentFeeDetails?.allStudentPayments || studentFeeDetails?.studentPayments || []);
    if (checked) {
      const successfulIds = allPayments
        .filter(isSuccessfulPayment)
        .map((p) => p.id || p.orderId || p.receiptNo);
      setSelectedHistoryPayments(successfulIds);
    } else {
      setSelectedHistoryPayments([]);
    }
  };

  const handlePrintConsolidatedHistory = () => {
    const allPayments = (studentFeeDetails?.allStudentPayments || studentFeeDetails?.studentPayments || []);
    const selected = allPayments.filter(
      (p) => selectedHistoryPayments.includes(p.id || p.orderId || p.receiptNo) && isSuccessfulPayment(p)
    );
    if (selected.length === 0) return;
    if (selected.length === 1) {
      setReceiptModal({ open: true, payment: selected[0] });
      return;
    }
    const totalAmount = selected.reduce(
      (sum, p) => sum + Number(p.chargedAmount || p.amount || 0),
      0
    );
    const combinedItems = selected.flatMap((p) => {
      if (Array.isArray(p.items) && p.items.length > 0) return p.items;
      if (Array.isArray(p.allocations) && p.allocations.length > 0) return p.allocations;
      return [
        {
          head: p.feeHead || "Fee Item",
          amount: Number(p.chargedAmount || p.amount || 0),
          academicYear: p.academicYear || studentFeeDetails?.activeAy || "2026-2027",
          semester: p.semester || "",
        },
      ];
    });

    const studentObj = selectedStudent || studentFeeDetails?.student || {};
    const consolidatedReceipt = {
      isConsolidated: true,
      receiptNo: `REC-CONS-${studentObj.regNo || "STU"}-${Date.now().toString(36).toUpperCase()}`,
      orderId: `CONS-${selected.map((s) => String(s.orderId || s.receiptNo || "REF").slice(-4)).join("-")}`,
      paymentDate: new Date(),
      items: combinedItems,
      amount: totalAmount,
      mode: "Consolidated (Online / Counter)",
      studentName: studentObj.name || studentObj.displayName || "Candidate",
      regNo: studentObj.regNo || studentObj.rollNo || "",
      department: studentObj.department,
      programme: studentObj.programme,
      batch: studentObj.batch,
      section: studentObj.section,
    };
    setReceiptModal({ open: true, payment: consolidatedReceipt });
  };

  const handlePrintDueDemandBill = () => {
    if (selectedHeads.length === 0) return;
    const totalDue = selectedHeads.reduce((sum, h) => sum + Number(h.amount || h.due || 0), 0);
    const studentObj = selectedStudent || studentFeeDetails?.student || {};
    const dueDemandPayment = {
      isDueDemand: true,
      demandNo: `DEM-${studentObj.regNo || "STU"}-${Date.now().toString(36).toUpperCase()}`,
      demandRef: `DEM-${studentObj.regNo || "STU"}-${selectedHeads.length}H`,
      demandDate: new Date(),
      items: selectedHeads.map((h) => ({
        head: h.head,
        amount: Number(h.amount || h.due || 0),
        academicYear: h.academicYear || studentFeeDetails?.activeAy || "2026-2027",
        semester: h.semester || "",
      })),
      totalDue: totalDue,
      amount: totalDue,
      mode: "Payment Due (Demand Voucher)",
      studentName: studentObj.name || studentObj.displayName || "Candidate",
      regNo: studentObj.regNo || studentObj.rollNo || "",
      department: studentObj.department,
      programme: studentObj.programme,
      batch: studentObj.batch,
      section: studentObj.section,
    };
    setReceiptModal({ open: true, payment: dueDemandPayment });
  };

  // Concession state
  const [showConcessionModal, setShowConcessionModal] = useState(false);
  const [concessionForm, setConcessionForm] = useState(INITIAL_CONCESSION_FORM);
  const [editConcessionId, setEditConcessionId] = useState(null);
  const [concessionSearchQuery, setConcessionSearchQuery] = useState("");
  const [viewProofModal, setViewProofModal] = useState({ open: false, url: "", name: "", type: "" });
  const [saving, setSaving] = useState(false);

  const filteredConcessionStudents = useMemo(() => {
    if (!concessionSearchQuery.trim()) return [];
    const q = concessionSearchQuery.toLowerCase().trim();
    return students.filter(s => {
      const reg = String(s.regNo || s.examNumber || s.rollNo || "").toLowerCase();
      const app = String(s.applicationNo || s.enquiryId || s.admissionNo || "").toLowerCase();
      const name = String(s.displayName || s.studentName || s.name || "").toLowerCase();
      return reg.includes(q) || app.includes(q) || name.includes(q);
    }).slice(0, 8);
  }, [students, concessionSearchQuery]);

  const concessionBatchAcademicYears = useMemo(() => {
    const batch = concessionForm.batch;
    if (!batch) return [];
    const m = String(batch).match(/(\d{4})\s*[-_]\s*(\d{2,4})/);
    if (!m) return [];
    const startYear = parseInt(m[1], 10);
    let endYear = parseInt(m[2], 10);
    if (endYear < 100) endYear = 2000 + endYear;
    const duration = Math.max(1, Math.min(6, endYear - startYear));
    const years = [];
    for (let i = 0; i < duration; i++) {
      years.push(`${startYear + i}-${startYear + i + 1}`);
    }
    return years;
  }, [concessionForm.batch]);

  // Transport state
  const [transportStages, setTransportStages] = useState([]);
  const [showTransportModal, setShowTransportModal] = useState(false);
  const [editTransportId, setEditTransportId] = useState(null);
  const [transportForm, setTransportForm] = useState({ stageNo: "", location: "", fee: "" });

  // Opening Dues / Arrears State (Previous Academic Year Dues)
  const [openingDues, setOpeningDues] = useState([]);

  const concessionStudentFeeHeads = useMemo(() => {
    if (!concessionForm.studentName) return [];
    const prog = concessionForm.programme || "";
    const dept = concessionForm.department || "";
    const batch = concessionForm.batch || "";
    const sDept = getCanonicalDept(dept);
    const sQuota = concessionForm.quota || "";
    const sCategory = concessionForm.category || "";

    const matchedFees = feeConfigs.filter(f => {
      const isProg = isProgMatch(f.programme, prog);
      const isDept = !f.department || f.department.toLowerCase() === "all" || isDeptMatchRegistry(f.department, sDept);
      const batchMatch = !f.batch || f.batch.toLowerCase() === "all" || isBatchMatch(f.batch, batch);
      const isQuota = isQuotaApplicable(f.quota, sQuota);
      const isCategory = isCategoryApplicable(f.studentCategory, sCategory);
      return isProg && isDept && batchMatch && isQuota && isCategory;
    });

    const configMap = new Map();
    matchedFees.forEach(c => {
      const key = `${c.academicYear || ""}_${c.semester || ""}_${normHead(c.head)}`;
      const existing = configMap.get(key);
      if (!existing) {
        configMap.set(key, c);
      } else {
        const existingMatchesExact = isQuotaMatchExact(existing.quota, sQuota);
        const currentMatchesExact = isQuotaMatchExact(c.quota, sQuota);
        if (currentMatchesExact && !existingMatchesExact) {
          configMap.set(key, c);
        } else if (!existingMatchesExact && (!existing.quota || existing.quota.trim().toLowerCase() === "all")) {
          if (c.quota && c.quota.trim().toLowerCase() !== "all") {
            configMap.set(key, c);
          }
        }
      }
    });

    const resolvedFees = Array.from(configMap.values());

    if (concessionForm.transportStage && transportStages.length) {
      const stageMatch = transportStages.find(
        t =>
          String(t.stageNo).trim() === String(concessionForm.transportStage).trim() ||
          String(t.stageName || t.name).toLowerCase().trim() === String(concessionForm.transportStage).toLowerCase().trim()
      );
      if (stageMatch && Number(stageMatch.fee || stageMatch.amount)) {
        resolvedFees.push({
          id: `transport_${stageMatch.id}`,
          head: "Transport Fee",
          academicYear: "—",
          amount: Number(stageMatch.fee || stageMatch.amount),
        });
      }
    }

    const sReg = (concessionForm.regNo || concessionForm.examNumber || "").trim().toLowerCase();
    const sId = (concessionForm.studentId || "").trim();
    openingDues.forEach(od => {
      const odReg = (od.regNo || "").trim().toLowerCase();
      const matches = (sId && (od.studentId === sId || od.uid === sId)) || (sReg && odReg && odReg === sReg);
      if (matches && Number(od.amount) > 0) {
        resolvedFees.push({
          id: od.id || `od_${od.regNo}_${od.head}`,
          head: od.head,
          academicYear: od.academicYear || "Previous AY",
          amount: Number(od.amount) || 0,
        });
      }
    });

    const selectedYears = concessionForm.academicYears || [];
    const yearFiltered = selectedYears.length > 0
      ? resolvedFees.filter(f => !f.academicYear || f.academicYear === "—" || f.academicYear === "Previous AY" || selectedYears.some(y => isAcademicYearMatch(y, f.academicYear)))
      : resolvedFees;

    const headMap = new Map();
    yearFiltered.forEach(f => {
      const hName = String(f.head || "Other Fee").trim();
      const hKey = normHead(hName);
      if (!headMap.has(hKey)) {
        headMap.set(hKey, { head: hName, totalAmount: 0, years: [] });
      }
      const entry = headMap.get(hKey);
      entry.totalAmount += Number(f.amount || 0);
      if (f.academicYear && f.academicYear !== "—" && !entry.years.includes(f.academicYear)) {
        entry.years.push(f.academicYear);
      }
    });

    return Array.from(headMap.values()).sort((a, b) => a.head.localeCompare(b.head));
  }, [
    concessionForm.studentName,
    concessionForm.studentId,
    concessionForm.regNo,
    concessionForm.examNumber,
    concessionForm.programme,
    concessionForm.department,
    concessionForm.batch,
    concessionForm.quota,
    concessionForm.category,
    concessionForm.transportStage,
    concessionForm.academicYears,
    feeConfigs,
    transportStages,
    openingDues,
  ]);
  const [showOpeningDuesModal, setShowOpeningDuesModal] = useState(false);
  const [showScholarshipSettlementModal, setShowScholarshipSettlementModal] = useState(false);
  const [openingDuesTab, setOpeningDuesTab] = useState("template"); // "template" | "upload" | "preview" | "view"
  const [openingDuesProg, setOpeningDuesProg] = useState("UG");
  const [selectedBatchForTemplate, setSelectedBatchForTemplate] = useState("");
  const [selectedYearForTemplate, setSelectedYearForTemplate] = useState("2024-2025");
  const [uploadedDuesData, setUploadedDuesData] = useState([]);
  const [duesUploading, setDuesUploading] = useState(false);
  const [openingDuesSearch, setOpeningDuesSearch] = useState("");
  const [openingDuesBatchFilter, setOpeningDuesBatchFilter] = useState("ALL");

  // Bulk Fee Upload State (Netkampus / Prior ERP Settlement)
  const [showNetkampusModal, setShowNetkampusModal] = useState(false);
  const [netkampusTab, setNetkampusTab] = useState("template"); // "template" | "upload" | "preview" | "view"
  const [netkampusProg, setNetkampusProg] = useState("UG");
  const [netkampusBatch, setNetkampusBatch] = useState("");
  const [netkampusYear, setNetkampusYear] = useState("");
  const [uploadedNetkampusData, setUploadedNetkampusData] = useState([]);
  const [netkampusUploading, setNetkampusUploading] = useState(false);
  const [netkampusSearch, setNetkampusSearch] = useState("");
  const [netkampusBatchFilter, setNetkampusBatchFilter] = useState("ALL");

  // Admin Payment Recovery Tool State
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryOrderId, setRecoveryOrderId] = useState("");
  const [recoveringPayment, setRecoveringPayment] = useState(false);
  const [recoveryResult, setRecoveryResult] = useState(null);

  const handleAdminVerifyAndRecover = async (e) => {
    if (e) e.preventDefault();
    if (!recoveryOrderId.trim()) {
      showToast("Please enter an Order ID", "error");
      return;
    }
    setRecoveringPayment(true);
    setRecoveryResult(null);

    let cleanOrderId = recoveryOrderId.trim();
    const attemptMatch = cleanOrderId.match(/^(?:76980|76983)-(.+)-\d+$/);
    if (attemptMatch) {
      cleanOrderId = attemptMatch[1];
    }
    const isExam = cleanOrderId.startsWith("EXAM") || cleanOrderId.includes("EXAM");

    try {
      let resultData = null;

      // 1. Try deployed Cloud Function based on order category
      if (isExam) {
        try {
          const verifyFn = httpsCallable(functions, "verifyExamCellPayment");
          const res = await verifyFn({ orderId: cleanOrderId });
          if (res.data) {
            resultData = {
              success: true,
              orderId: cleanOrderId,
              merchantId: "76983 (Exam Cell)",
              status: res.data.status || "SUCCESS",
              amount: Number(res.data.amount || 0),
              rrn: res.data.rrn || "N/A",
              txnId: res.data.txnId || "N/A",
              recovered: true,
              receiptNo: res.data.receiptNo || null,
            };
          }
        } catch (fnErr) {
          console.warn("verifyExamCellPayment call notice:", fnErr?.message || fnErr);
        }
      } else {
        try {
          const verifyFn = httpsCallable(functions, "verifyPayment");
          const res = await verifyFn({ orderId: cleanOrderId });
          if (res.data) {
            resultData = {
              success: true,
              orderId: cleanOrderId,
              merchantId: "76980 (College Fees)",
              status: res.data.status || "SUCCESS",
              amount: Number(res.data.amount || 0),
              rrn: res.data.rrn || "N/A",
              txnId: res.data.txnId || "N/A",
              recovered: true,
              receiptNo: res.data.receiptNo || null,
            };
          }
        } catch (fnErr) {
          console.warn("verifyPayment call notice:", fnErr?.message || fnErr);
        }
      }

      // 2. Direct Firestore recovery fallback if cloud function did not return
      if (!resultData) {
        if (isExam) {
          const exDoc = await getDoc(doc(db, "exam_cell_payments", cleanOrderId));
          if (exDoc.exists()) {
            const data = exDoc.data();
            resultData = {
              success: true,
              orderId: cleanOrderId,
              merchantId: "76983 (Exam Cell)",
              status: (data.status || "SUCCESS").toUpperCase(),
              amount: Number(data.amount || data.chargedAmount || 0),
              rrn: data.rrn || data.gatewayResponse?.rrn || "N/A",
              txnId: data.txnId || data.transactionId || "N/A",
              recovered: true,
              receiptNo: data.receiptNo || null,
            };
          } else {
            const q1 = query(collection(db, "ese_fee_registrations"), where("orderId", "==", cleanOrderId));
            const snap1 = await getDocs(q1);
            if (!snap1.empty) {
              const data = snap1.docs[0].data();
              resultData = {
                success: true,
                orderId: cleanOrderId,
                merchantId: "76983 (Exam Cell)",
                status: (data.status || data.paymentStatus || "SUCCESS").toUpperCase(),
                amount: Number(data.amount || data.chargedAmount || data.feeAmount || 0),
                rrn: data.rrn || data.electronicBill?.rrn || "N/A",
                txnId: data.transactionId || data.txnId || "N/A",
                recovered: true,
                receiptNo: data.receiptNo || null,
              };
            }
          }
        } else {
          const feeDoc = await getDoc(doc(db, "fee_payments", cleanOrderId));
          if (feeDoc.exists()) {
            const data = feeDoc.data();
            await ensureReceiptExists(data, cleanOrderId);
            resultData = {
              success: true,
              orderId: cleanOrderId,
              merchantId: "76980 (College Fees)",
              status: (data.status || "SUCCESS").toUpperCase(),
              amount: Number(data.amount || data.chargedAmount || 0),
              rrn: data.rrn || data.gatewayResponse?.rrn || "N/A",
              txnId: data.txnId || data.transactionId || "N/A",
              recovered: true,
              receiptNo: data.receiptNo || null,
            };
          }
        }
      }

      if (resultData) {
        setRecoveryResult(resultData);
        if (resultData.recovered) {
          showToast(`Payment verified & recovered! ${resultData.receiptNo ? `Receipt #${resultData.receiptNo}` : ""}`, "success");
        } else {
          showToast(`Gateway Status: ${resultData.status || "PENDING"}`, "info");
        }
      } else {
        showToast("No record found for this Order ID in gateway or database.", "error");
      }
    } catch (err) {
      console.warn("Payment recovery fallback check:", err?.message || err);
      showToast("Recovery error: " + (err.message || "Failed to query gateway"), "error");
    } finally {
      setRecoveringPayment(false);
    }
  };

  // COE Collections state (Exam Cell Account #76983)
  const [eseRegistrations, setEseRegistrations] = useState([]);
  const [eseFeePayments, setEseFeePayments] = useState([]);
  const [photocopyApps, setPhotocopyApps] = useState([]);
  const [revaluationApps, setRevaluationApps] = useState([]);
  const [reviewApps, setReviewApps] = useState([]);
  const [eseStudentFees, setEseStudentFees] = useState([]);
  const [examCellPayments, setExamCellPayments] = useState([]);
  const [enquiriesList, setEnquiriesList] = useState([]);
  const [userLookup, setUserLookup] = useState(new Map());

  // Helper to test if a name is staff/admin/placeholder
  const isInvalidStudentName = (name) => {
    if (!name || typeof name !== "string") return true;
    const n = name.trim().toLowerCase();
    if (!n || n === "student" || n === "unknown" || n === "undefined" || n === "null") return true;
    if (n.includes("master") || n.includes("admin") || n.includes("cashier") || n.includes("staff") || n.includes("super")) return true;
    if (auth?.currentUser?.displayName && n === auth.currentUser.displayName.toLowerCase()) return true;
    if (auth?.currentUser?.email && n === auth.currentUser.email.toLowerCase()) return true;
    return false;
  };

  // Helper to match a payment or receipt with a specific student
  const matchesStudentRecord = (student, p) => {
    if (!student || !p) return false;
    const studentKeys = new Set(
      [
        student.id,
        student.uid,
        student.regNo,
        student.examNumber,
        student.rollNo,
        student.applicationNo,
        student.enquiryId,
        student._profile_data?.applicationNo,
        student._profile_data?.regNo,
        student._profile_data?.examNumber
      ].filter(Boolean).map(k => String(k).trim().toLowerCase())
    );

    const pKeys = [
      p.regNo,
      p.examNumber,
      p.rollNo,
      p.studentId,
      p.uid,
      p.applicationNo,
      p.studentReg
    ].filter(Boolean).map(k => String(k).trim().toLowerCase());

    if (pKeys.some(k => studentKeys.has(k))) return true;

    // If both payment and student have explicit register/roll/exam numbers and they don't match, NEVER match by name alone!
    const pReg = String(p.regNo || p.examNumber || p.rollNo || "").trim().toLowerCase();
    const sReg = String(student.regNo || student.examNumber || student.rollNo || "").trim().toLowerCase();
    if (pReg && sReg && pReg !== sReg) {
      return false;
    }

    const studentNameKey = (student.displayName || student.studentName || student.name || "").trim().toLowerCase();
    if (studentNameKey && p.studentName && p.studentName.trim().toLowerCase() === studentNameKey) {
      if (!p.department || !student.department || isDeptMatchRegistry(p.department, student.department)) {
        return true;
      }
    }
    return false;
  };

  const isSuccessfulPayment = (p) => {
    if (!p) return false;
    const st = String(p.status || "").toUpperCase().trim();
    if (st === "FAILED" || st === "CANCELLED" || st === "REJECTED" || st === "EXPIRED" || st === "VOID") return false;
    if (st === "SUCCESS" || st === "CHARGED" || st === "ACTIVE" || st === "PAID" || st === "COMPLETED" || !st) return true;
    return false;
  };

  // Helper to extract the genuine student name from student records or fallbacks
  const getCleanStudentName = useCallback((record, fallbackStudent = null) => {
    if (!record && !fallbackStudent) return "Student";

    // 1. Check fallback student / selected student
    const candStudent = fallbackStudent || (selectedStudent && matchesStudentRecord(selectedStudent, record) ? selectedStudent : null);
    if (candStudent) {
      const cName = candStudent.displayName || candStudent.studentName || candStudent.name;
      if (!isInvalidStudentName(cName)) return cName;
    }

    // 2. Search in students list
    const regNo = record?.examNumber || record?.regNo || record?.studentReg;
    const stId = record?.studentId || record?.uid;
    const matched = (students || []).find(s =>
      (regNo && (s.regNo === regNo || s.examNumber === regNo || s.rollNo === regNo)) ||
      (stId && (s.id === stId || s.uid === stId)) ||
      (record?.studentEmail && s.email && s.email.toLowerCase() === record.studentEmail.toLowerCase())
    );
    if (matched) {
      const mName = matched.displayName || matched.studentName || matched.name;
      if (!isInvalidStudentName(mName)) return mName;
    }

    // 3. Check record's own studentName
    if (record?.studentName && !isInvalidStudentName(record.studentName)) {
      return record.studentName;
    }

    // 4. Fallback: try selectedStudent
    if (selectedStudent) {
      const selName = selectedStudent.displayName || selectedStudent.studentName || selectedStudent.name;
      if (!isInvalidStudentName(selName)) return selName;
    }

    return "Student";
  }, [selectedStudent, students]);

  // Standardized unique receipt generator: FEE<academic year>-MMDD-XXXX
  const generateUniqueReceiptNo = async (academicYear, paymentDate = new Date()) => {
    const d = paymentDate instanceof Date ? paymentDate : (paymentDate?.toDate ? paymentDate.toDate() : new Date(paymentDate || Date.now()));
    const validDate = isNaN(d.getTime()) ? new Date() : d;

    let ay = String(academicYear || "").trim();
    if (!ay) {
      const m = validDate.getMonth() + 1;
      const y = validDate.getFullYear();
      ay = m >= 6 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
    }
    const cleanAy = ay.replace(/[^A-Za-z0-9-]/g, "");
    const mm = String(validDate.getMonth() + 1).padStart(2, "0");
    const dd = String(validDate.getDate()).padStart(2, "0");
    const mmdd = `${mm}${dd}`;

    const counterKey = `fee_receipt_${cleanAy}_${mmdd}`;
    const counterRef = doc(db, "system_counters", counterKey);

    let seq = 1;
    try {
      seq = await runTransaction(db, async (transaction) => {
        const cSnap = await transaction.get(counterRef);
        let nextSeq = 1;
        if (cSnap.exists()) {
          nextSeq = (cSnap.data().lastSeq || 0) + 1;
        }
        transaction.set(counterRef, {
          lastSeq: nextSeq,
          ay: cleanAy,
          date: mmdd,
          updatedAt: serverTimestamp()
        }, { merge: true });
        return nextSeq;
      });
    } catch (err) {
      console.warn("Counter transaction error, using local fallback sequence:", err);
      const existingCount = (receipts || []).filter(r => {
        const rNo = String(r.receiptNo || "");
        return rNo.startsWith(`FEE${cleanAy}-${mmdd}-`) || rNo.includes(`-${mmdd}-`);
      }).length;
      seq = existingCount + 1;
    }

    let candidateNo = `FEE${cleanAy}-${mmdd}-${String(seq).padStart(4, "0")}`;

    let attempts = 0;
    let bumped = false;
    while (attempts < 100) {
      const collidesLocal = (receipts || []).some(r => r.receiptNo === candidateNo) ||
        (payments || []).some(p => p.receiptNo === candidateNo);
      if (!collidesLocal) break;
      seq++;
      bumped = true;
      candidateNo = `FEE${cleanAy}-${mmdd}-${String(seq).padStart(4, "0")}`;
      attempts++;
    }

    if (bumped) {
      setDoc(counterRef, { lastSeq: seq, ay: cleanAy, date: mmdd, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
    }

    return candidateNo;
  };

  // Helper to ensure an official receipt exists in fee_receipts for any verified payment
  const ensureReceiptExists = async (paymentData, orderId) => {
    try {
      if (!orderId && !paymentData?.orderId && !paymentData?.id) return;
      const targetOrderId = orderId || paymentData.orderId || paymentData.id;

      // Check if receipt already exists by orderId, refNo, or receiptNo
      let existingSnap = await getDocs(query(collection(db, "fee_receipts"), where("refNo", "==", targetOrderId)));
      if (existingSnap.empty) {
        existingSnap = await getDocs(query(collection(db, "fee_receipts"), where("orderId", "==", targetOrderId)));
      }
      if (existingSnap.empty && paymentData.receiptNo) {
        const candidateSnap = await getDocs(query(collection(db, "fee_receipts"), where("receiptNo", "==", paymentData.receiptNo)));
        if (!candidateSnap.empty) {
          const cData = candidateSnap.docs[0].data();
          const pReg = (paymentData.regNo || paymentData.examNumber || "").trim().toLowerCase();
          const cReg = (cData.regNo || cData.examNumber || "").trim().toLowerCase();
          const pUid = (paymentData.uid || paymentData.studentId || "").trim().toLowerCase();
          const cUid = (cData.uid || cData.studentId || "").trim().toLowerCase();
          const isSameStudent = (pReg && cReg && pReg === cReg) || (pUid && cUid && pUid === cUid) || (!pReg && !cReg);
          if (isSameStudent || cData.orderId === targetOrderId || cData.refNo === targetOrderId) {
            existingSnap = candidateSnap;
          }
        }
      }

      // Resolve clean student name
      const targetStudent = (selectedStudent && matchesStudentRecord(selectedStudent, paymentData))
        ? selectedStudent
        : (students || []).find(s =>
          (paymentData.examNumber && (s.regNo === paymentData.examNumber || s.examNumber === paymentData.examNumber || s.rollNo === paymentData.examNumber)) ||
          (paymentData.regNo && (s.regNo === paymentData.regNo || s.examNumber === paymentData.regNo)) ||
          (paymentData.studentId && (s.id === paymentData.studentId || s.uid === paymentData.studentId)) ||
          (paymentData.uid && (s.id === paymentData.uid || s.uid === paymentData.uid))
        );

      const targetStudentName = (!isInvalidStudentName(targetStudent?.displayName) && targetStudent?.displayName) ||
        (!isInvalidStudentName(targetStudent?.studentName) && targetStudent?.studentName) ||
        (!isInvalidStudentName(paymentData.studentName) && paymentData.studentName) ||
        selectedStudent?.displayName ||
        "Student";

      // If already exists, ensure clean name is synced
      if (!existingSnap.empty) {
        const existDoc = existingSnap.docs[0];
        const existData = existDoc.data();
        if (isInvalidStudentName(existData.studentName) && !isInvalidStudentName(targetStudentName)) {
          await updateDoc(doc(db, "fee_receipts", existDoc.id), { studentName: targetStudentName }).catch(() => { });
        }
        if (targetOrderId && (!paymentData.receiptNo || isInvalidStudentName(paymentData.studentName))) {
          await updateDoc(doc(db, "fee_payments", targetOrderId), {
            receiptNo: existData.receiptNo || paymentData.receiptNo,
            studentName: targetStudentName
          }).catch(() => { });
        }
        return { id: existDoc.id, ...existData, studentName: targetStudentName };
      }

      const pDate = paymentData.createdAt || paymentData.paymentDate || Timestamp.now();
      const receiptNo = paymentData.receiptNo || (await generateUniqueReceiptNo(paymentData.academicYear, pDate));
      const studentUid = paymentData.uid || paymentData.studentId || targetStudent?.id || "";
      const examNo = paymentData.examNumber || paymentData.regNo || targetStudent?.regNo || "";
      const amt = Number(paymentData.chargedAmount || paymentData.amount || 0);

      const receiptRecord = {
        orderId: targetOrderId,
        uid: studentUid,
        studentId: studentUid,
        examNumber: examNo,
        regNo: examNo,
        studentName: targetStudentName,
        programme: paymentData.programme || targetStudent?.programme || "",
        department: paymentData.department || targetStudent?.department || "",
        batch: paymentData.batch || targetStudent?.batch || "",
        amount: amt,
        status: "active",
        mode: paymentData.mode || "gateway",
        feeHead: paymentData.feeHead || "No Due Fee",
        academicYear: paymentData.academicYear || "2026-2027",
        remarks: paymentData.remarks || `HDFC SmartGateway Payment ${targetOrderId}`,
        refNo: targetOrderId,
        receiptNo,
        paymentDate: pDate,
        createdAt: Timestamp.now(),
        cancelledAt: null,
        reason: null,
        reprintCount: 0,
        items: (paymentData.allocations && Array.isArray(paymentData.allocations) && paymentData.allocations.length > 0)
          ? paymentData.allocations.map(a => ({
            head: a.feeHead || a.head,
            amount: a.allocatedAmount || a.amount
          }))
          : [{ head: paymentData.feeHead || "No Due Fee", amount: amt }]
      };

      const newReceiptRef = await addDoc(collection(db, "fee_receipts"), receiptRecord);

      // Stamp receiptNo and clean studentName back on fee_payments doc
      if (targetOrderId) {
        await updateDoc(doc(db, "fee_payments", targetOrderId), {
          receiptNo,
          studentName: targetStudentName,
          receiptDocId: newReceiptRef.id
        }).catch(() => { });
      }

      return { id: newReceiptRef.id, ...receiptRecord };
    } catch (recErr) {
      console.warn("ensureReceiptExists error:", recErr);
    }
  };

  // Verify return from HDFC SmartGateway or stored session
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const returnedOrderId = params.get("order_id") || params.get("orderId") || params.get("orderNo");
    const storedOrderId = sessionStorage.getItem("pending_smartgateway_order_id");
    const storedStudentSearch = sessionStorage.getItem("pending_smartgateway_student_search");
    const targetOrderId = returnedOrderId || storedOrderId;

    if (targetOrderId) {
      if (returnedOrderId) {
        window.history.replaceState({}, document.title, window.location.pathname + "?tab=collect");
      }
      sessionStorage.removeItem("pending_smartgateway_order_id");

      const verifySmartGatewayReturn = async () => {
        try {
          const pDoc = await getDoc(doc(db, "fee_payments", targetOrderId));
          let pData = pDoc.exists() ? pDoc.data() : null;

          if (pData && (String(pData.status || "").toUpperCase() === "SUCCESS" || String(pData.status || "").toUpperCase() === "CHARGED")) {
            await ensureReceiptExists(pData, targetOrderId);
            setToast({ show: true, message: `HDFC SmartGateway Payment of ₹${(pData.chargedAmount || pData.amount)?.toLocaleString()} is successful!`, type: "success" });
            const sKey = storedStudentSearch || pData.examNumber || pData.regNo || pData.studentName;
            if (sKey) setStudentSearch(sKey);
            return;
          }

          // 1. Verify via cloud function
          try {
            const verifyFn = httpsCallable(functions, "verifyPayment");
            const res = await verifyFn({ orderId: targetOrderId });
            if (res.data?.success) {
              const verifiedAmount = Number(res.data.amount) || pData?.amount || 0;
              const updatedSnap = await getDoc(doc(db, "fee_payments", targetOrderId));
              const updatedData = updatedSnap.exists() ? updatedSnap.data() : { ...pData, amount: verifiedAmount, chargedAmount: verifiedAmount, status: "SUCCESS" };
              await ensureReceiptExists(updatedData, targetOrderId);
              setToast({ show: true, message: `HDFC SmartGateway Payment of ₹${verifiedAmount.toLocaleString()} verified successfully!`, type: "success" });
              const sKey = storedStudentSearch || updatedData.examNumber || updatedData.regNo || updatedData.studentName;
              if (sKey) setStudentSearch(sKey);
              return;
            }
          } catch (fnErr) {
            console.warn("verifyPayment function check:", fnErr);
          }

          // 2. Secondary check for Exam Cell orders if applicable
          if (targetOrderId.startsWith("EXAM") || targetOrderId.includes("EXAM")) {
            try {
              const verifyExamFn = httpsCallable(functions, "verifyExamCellPayment");
              const exRes = await verifyExamFn({ orderId: targetOrderId });
              if (exRes.data?.success || exRes.data?.status === "SUCCESS") {
                const verifiedAmount = Number(exRes.data.amount) || pData?.amount || 0;
                setToast({ show: true, message: `Exam Cell Payment of ₹${verifiedAmount.toLocaleString()} verified successfully!`, type: "success" });
                return;
              }
            } catch (exErr) {
              console.warn("verifyExamCellPayment return check:", exErr?.message || exErr);
            }
          }
        } catch (err) {
          console.error("Error verifying payment on return:", err);
        }
      };

      verifySmartGatewayReturn();
    }
  }, []);

  useEffect(() => {
    const u1 = onSnapshot(collection(db, "fee_payments"), snap => setPayments(snap.docs.map(d => ({ id: d.id, ...d.data() }))), () => { });
    const u2 = onSnapshot(collection(db, "fee_receipts"), snap => setReceipts(snap.docs.map(d => ({ id: d.id, ...d.data() }))), () => { });
    const u3 = onSnapshot(collection(db, "fee_concessions"), snap => setConcessions(snap.docs.map(d => ({ id: d.id, ...d.data() }))), () => { });
    // Official Student Namelist Master Bridge (students + approved_admissions + users + enquiries)
    let rawNamelistDocs = [];
    let rawAdmissionsDocs = [];
    let rawUserDocs = [];
    let rawEnquiriesDocs = [];

    const resolveStudentProg = (rawProg, dept, bch) => {
      const explicit = (rawProg || "").trim();
      if (explicit && (explicit.toUpperCase() === "UG" || explicit.toUpperCase() === "PG")) {
        return explicit.toUpperCase();
      }
      if (dept) {
        const dLower = dept.trim().toLowerCase();
        for (const [pName, depts] of Object.entries(PROGRAMME_DEPARTMENTS || {})) {
          if (Array.isArray(depts)) {
            const match = depts.some(item => {
              const iLower = item.trim().toLowerCase();
              return iLower === dLower || dLower.includes(iLower) || iLower.includes(dLower);
            });
            if (match) return pName.toUpperCase();
          }
        }
      }
      if (bch) {
        const [s, e] = bch.split("-").map(Number);
        if (s && e) {
          const diff = e - s;
          if (diff === 2) return "PG";
          if (diff === 4) return "UG";
        }
      }
      return explicit || "UG";
    };

    const rebuildStudentsList = () => {
      const studentMap = new Map();

      // 1. Process students collection FIRST (Primary academic namelist uploaded via Student Namelist)
      rawNamelistDocs.forEach(d => {
        const data = d.data || {};
        const { batch, department, programme, section } = parseStudentDoc(d.id, data);
        const studentDataMap = data._student_data || {};
        const regNosMap = data._regNos || {};

        Object.entries(data).forEach(([k, val]) => {
          if (k.startsWith("_") || k === "id") return;
          const reg = String(k).trim();
          if (!reg) return;
          const regKey = reg.toUpperCase();
          const extra = studentDataMap[reg] || {};
          const mappedRegNo = (regNosMap[reg] ? String(regNosMap[reg]).trim() : "") || extra.regNo || "";
          const displayReg = mappedRegNo || reg;

          let sName = "";
          if (typeof val === "object" && val !== null) {
            sName = val.name || val.studentName || val.displayName || "";
          } else if (typeof val === "string") {
            sName = val.trim();
          }
          if (!sName && extra.name) sName = extra.name;
          if (!sName && extra.studentName) sName = extra.studentName;

          const rawDept = extra.department || department;
          const stuDept = getCanonicalDept(rawDept);
          const stuBatch = extra.batch || batch;
          const existing = studentMap.get(regKey);
          const quota = getQuota(extra) || getQuota(val) || existing?.quota || "";
          const category = getCategory(extra) || getCategory(val) || existing?.category || "Regular";
          const transportStage = extra.transportStage || (typeof val === "object" && val !== null ? val.transportStage : "") || existing?.transportStage || "";

          studentMap.set(regKey, {
            id: reg,
            admissionNo: reg,
            regNo: displayReg,
            examNumber: displayReg,
            rollNo: displayReg,
            displayName: sName || existing?.displayName || reg,
            studentName: sName || existing?.studentName || reg,
            name: sName || existing?.name || reg,
            department: stuDept || existing?.department || "",
            batch: stuBatch || existing?.batch || "",
            programme: resolveStudentProg(programme || existing?.programme, stuDept || existing?.department, stuBatch || existing?.batch),
            section: section || existing?.section || "",
            quota,
            category,
            transportStage,
            _profile_data: { ...(existing?._profile_data || {}), ...extra }
          });
        });
      });

      // 2. Process approved_admissions (confirmed new admissions)
      rawAdmissionsDocs.forEach(d => {
        const data = d.data || {};
        const { batch, department, programme, section } = parseStudentDoc(d.id, data);
        Object.entries(data).forEach(([k, val]) => {
          if (k.startsWith("_") || k === "id") return;
          const reg = String(k).trim();
          if (!reg) return;
          const regKey = reg.toUpperCase();
          const sName = typeof val === "object" && val !== null ? (val.name || "") : String(val || "");
          if (studentMap.has(regKey)) {
            const existing = studentMap.get(regKey);
            if (!existing.quota && val.seatCategory) existing.quota = val.seatCategory;
            if ((!existing.category || existing.category === "Regular") && val.category) existing.category = val.category;
            if (!existing.transportStage && val.transportStage) existing.transportStage = val.transportStage;
          } else {
            const stuDept = getCanonicalDept(department);
            studentMap.set(regKey, {
              id: reg,
              regNo: reg,
              examNumber: reg,
              rollNo: reg,
              displayName: sName || reg,
              studentName: sName || reg,
              name: sName || reg,
              department: stuDept || "",
              batch: batch || "",
              programme: resolveStudentProg(programme, stuDept, batch),
              section: section || "",
              quota: val.seatCategory || "",
              category: val.category || "Regular",
              transportStage: val.transportStage || "",
              _profile_data: typeof val === "object" && val !== null ? { ...val } : {}
            });
          }
        });
      });

      // 3. Attach login / auth info (email, uid) from users collection without duplicating student list
      rawUserDocs.forEach(u => {
        const reg = (u.regNo || u.examNumber || u.rollNo || "").trim();
        const adm = (u.admissionNo || "").trim();
        if (reg || adm) {
          const existing = (reg && studentMap.get(reg.toUpperCase())) || (adm && studentMap.get(adm.toUpperCase()));
          if (existing) {
            existing.uid = u.id || u.uid || existing.uid;
            existing.email = u.email || existing.email;
            existing.emailId = u.emailId || u.email || existing.emailId;
            if (!existing.quota) existing.quota = getQuota(u);
            if (!existing.category || existing.category === "Regular") {
              const uCat = getCategory(u);
              if (uCat) existing.category = uCat;
            }
            if (!existing.transportStage) existing.transportStage = u.transportStage || "";
          }
        }
      });

      // 4. Attach verified Quota, Category & Transport Stage from enquiries (Primary admission records)
      rawEnquiriesDocs.forEach(enq => {
        const q = getQuota(enq);
        const c = getCategory(enq);
        const stage = enq.transportStage || "";
        if (!q && !c && !stage) return;

        const regKeys = [
          enq.regNo,
          enq.studentRegNo,
          enq.rollNo,
          enq.examNumber,
          enq.applicationNo,
          enq.enquiryId,
          enq.id
        ].filter(Boolean).map(r => String(r).trim().toUpperCase());

        const enqName = (enq.studentName || `${enq.firstName || ''} ${enq.lastName || ''}`.trim() || "").trim().toLowerCase();

        let targetStudent = null;
        for (const rk of regKeys) {
          if (studentMap.has(rk)) {
            targetStudent = studentMap.get(rk);
            break;
          }
        }
        if (!targetStudent && enqName) {
          for (const s of studentMap.values()) {
            const sName = (s.displayName || s.studentName || s.name || "").trim().toLowerCase();
            if (sName && sName === enqName) {
              targetStudent = s;
              break;
            }
          }
        }

        if (targetStudent) {
          if (!targetStudent.quota && q) targetStudent.quota = q;
          if ((!targetStudent.category || targetStudent.category === "Regular") && c) targetStudent.category = c;
          if (!targetStudent.transportStage && stage) targetStudent.transportStage = stage;
          targetStudent._profile_data = {
            ...(targetStudent._profile_data || {}),
            quota: targetStudent.quota || q,
            seatCategory: targetStudent.quota || q,
            studentCategory: targetStudent.category || c,
            transportStage: targetStudent.transportStage || stage
          };
        }
      });

      setStudents(Array.from(studentMap.values()));
    };

    const uStudents = onSnapshot(collection(db, "students"), snap => {
      rawNamelistDocs = snap.docs.map(d => ({ id: d.id, data: d.data() }));
      rebuildStudentsList();
    }, err => console.warn("students namelist listener error:", err));

    const uAdmissions = onSnapshot(collection(db, "approved_admissions"), snap => {
      rawAdmissionsDocs = snap.docs.map(d => ({ id: d.id, data: d.data() }));
      rebuildStudentsList();
    }, err => console.warn("approved_admissions listener error:", err));

    const uUsers = onSnapshot(collection(db, "users"), snap => {
      rawUserDocs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const map = new Map();
      snap.forEach(d => {
        const u = d.data();
        const reg = (u.regNo || u.registerNumber || u.examNumber || u.rollNo || "").trim();
        const cleanReg = normAlpha(reg);
        const name = (u.displayName || u.name || u.studentName || "").trim();
        const dept = u.department || "";
        const batch = u.batch || "";
        const programme = u.programme || "UG";
        const section = u.section || "A";
        const email = (u.email || u.studentEmail || "").trim().toLowerCase();

        const profile = {
          id: d.id,
          uid: u.uid || d.id,
          regNo: cleanReg || reg,
          registerNumber: cleanReg || reg,
          name,
          displayName: name,
          studentName: name,
          department: dept,
          batch,
          programme,
          section,
          email
        };

        if (cleanReg) map.set(cleanReg.toLowerCase(), profile);
        if (reg) map.set(reg.toLowerCase(), profile);
        if (d.id) map.set(d.id.toLowerCase(), profile);
        if (u.uid) map.set(String(u.uid).toLowerCase(), profile);
        if (email) map.set(email, profile);
        if (name) {
          map.set(name.toLowerCase(), profile);
          const stripped = name.toLowerCase().replace(/[^a-z0-9]/g, "");
          if (stripped) map.set(stripped, profile);
        }
      });
      setUserLookup(map);
      rebuildStudentsList();
    }, err => console.warn("users listener error:", err));
    const u5 = onSnapshot(collection(db, "fee_configurations"), snap => setFeeConfigs(snap.docs.map(d => ({ id: d.id, ...d.data() }))), () => { });
    const u6 = getSeatConfigurationsRealtime(data => setSeatConfigs(data || {}), () => { });
    const u7 = onSnapshot(collection(db, "transport_stages"), snap => setTransportStages(snap.docs.map(d => ({ id: d.id, ...d.data() }))), () => { });
    const u8 = onSnapshot(collection(db, "semester_config"), snap => setSemesterConfigs(snap.docs.map(d => ({ id: d.id, ...d.data() }))), () => { });
    const uAudit = onSnapshot(collection(db, "fee_semester_config"), snap => setFeeAuditRanges(snap.docs.map(d => ({ id: d.id, ...d.data() }))), () => { });
    const uOD = onSnapshot(collection(db, "fee_opening_dues"), snap => {
      setOpeningDues(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, err => console.warn("fee_opening_dues listener error:", err));

    // Exam Cell fee collections real-time listeners
    const uCOE1 = onSnapshot(collection(db, "ese_fee_registrations"), snap => {
      setEseRegistrations(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, err => console.warn("ese_fee_registrations listener error:", err));

    const uCOE1b = onSnapshot(collection(db, "ese_fee_payments"), snap => {
      setEseFeePayments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, err => console.warn("ese_fee_payments listener error:", err));

    const uCOE2 = onSnapshot(collection(db, "photocopy_applications"), snap => {
      setPhotocopyApps(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, err => console.warn("photocopy_applications listener error:", err));

    const uCOE3 = onSnapshot(collection(db, "revaluation_applications"), snap => {
      setRevaluationApps(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, err => console.warn("revaluation_applications listener error:", err));

    const uCOE4 = onSnapshot(collection(db, "review_applications"), snap => {
      setReviewApps(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, err => console.warn("review_applications listener error:", err));

    const uCOE5 = onSnapshot(collection(db, "exam_cell_payments"), snap => {
      setExamCellPayments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, err => console.warn("exam_cell_payments listener error:", err));

    const uCOE6 = onSnapshot(collection(db, "ese_student_fees"), snap => {
      setEseStudentFees(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, err => console.warn("ese_student_fees listener error:", err));

    const uEnq = onSnapshot(collection(db, "enquiries"), snap => {
      const enqs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      rawEnquiriesDocs = enqs;
      setEnquiriesList(enqs);
      rebuildStudentsList();
    }, err => console.warn("enquiries listener error:", err));

    getDoc(doc(db, "fee_categories", "global")).then(snap => {
      if (snap.exists() && snap.data().categories) {
        const cats = snap.data().categories;
        // Handle both old string[] and new object[] format
        if (cats.length && typeof cats[0] === 'string') {
          setFeeHeads(cats.map(n => ({ name: n, splitType: "student" })));
        } else {
          setFeeHeads(cats);
        }
      }
    }).catch(() => { });
    return () => {
      u1(); u2(); u3(); uStudents(); uAdmissions(); uUsers(); u5(); u6(); u7(); u8(); uAudit(); uOD();
      uCOE1(); uCOE1b(); uCOE2(); uCOE3(); uCOE4(); uCOE5(); uCOE6(); uEnq();
    };
  }, []);

  useEffect(() => {
    setSelectedHeads([]);
    setPaymentForm(prev => ({ ...prev, amount: "", feeHead: "" }));
    if (!selectedStudent) {
      setSelectedStudentQuota("");
      setSelectedStudentCategory("");
      setSelectedStudentStage("");
      return;
    }
    const reg = selectedStudent.regNo || selectedStudent.examNumber || "";
    const appNo = selectedStudent.applicationNo || selectedStudent.enquiryId || selectedStudent._profile_data?.applicationNo || "";

    (async () => {
      let foundQuota = getQuota(selectedStudent) || getQuota(selectedStudent._profile_data);
      let foundCategory = getCategory(selectedStudent) || getCategory(selectedStudent._profile_data);
      let foundStage = selectedStudent._profile_data?.transportStage || "";

      if (reg) {
        try {
          const idxSnap = await getDoc(doc(db, 'student_index', sanitizeKey(reg)));
          if (idxSnap.exists()) {
            const sDocId = idxSnap.data().studentDocId;
            if (sDocId) {
              const sSnap = await getDoc(doc(db, 'students', sDocId));
              if (sSnap.exists()) {
                const extra = sSnap.data()._student_data?.[reg] || {};
                if (!foundQuota) foundQuota = getQuota(extra);
                if (!foundCategory) foundCategory = getCategory(extra);
                if (!foundStage) foundStage = extra.transportStage || "";
              }
            }
          }
        } catch (_) { }
      }

      // If still missing, check enquiries collection
      if (!foundQuota || !foundCategory) {
        const lookupKeys = [appNo, reg, selectedStudent.id, selectedStudent.uid, selectedStudent._docId].filter(Boolean);
        for (const k of lookupKeys) {
          try {
            const q1 = await getDocs(query(collection(db, "enquiries"), where("applicationNo", "==", k)));
            if (!q1.empty) {
              const d = q1.docs[0].data();
              if (!foundQuota) foundQuota = getQuota(d);
              if (!foundCategory) foundCategory = getCategory(d);
              if (foundQuota && foundCategory) break;
            }
            const q2 = await getDocs(query(collection(db, "enquiries"), where("enquiryId", "==", k)));
            if (!q2.empty) {
              const d = q2.docs[0].data();
              if (!foundQuota) foundQuota = getQuota(d);
              if (!foundCategory) foundCategory = getCategory(d);
              if (foundQuota && foundCategory) break;
            }
          } catch (_) { }
        }
      }

      setSelectedStudentQuota(foundQuota || "");
      setSelectedStudentCategory(foundCategory || "Regular");
      setSelectedStudentStage(foundStage || "");
    })();
  }, [selectedStudent]);

  useEffect(() => {
    return subscribeAppPaymentsForStudent(selectedStudent, setAppPayments);
  }, [selectedStudent]);

  // Global startup self-healing: Generic dynamic aggregation of multi-head allocations, collision resolution, and standard receipt normalization
  useEffect(() => {
    if (!payments || payments.length === 0) return;
    const healCollidingReceipts = async () => {
      try {
        const exactStdFmt = /^FEE\d{4}(-\d{4})?-\d{4}-\d{4}$/;

        // 0. Generic Anomaly Repair: Detects and heals corrupted composite fee payments lacking an allocations array
        for (const p of payments) {
          if (!isSuccessfulPayment(p) || p.parentOrderId) continue;
          const hasCompositeHead = String(p.feeHead || "").includes(" + ");
          const hasNoAllocations = !Array.isArray(p.allocations) || p.allocations.length === 0;

          if (hasCompositeHead && hasNoAllocations) {
            const pReg = String(p.regNo || p.examNumber || p.studentId || p.uid || "").trim();
            const otherValidPayment = payments.find(other =>
              other.id !== p.id &&
              isSuccessfulPayment(other) &&
              String(other.regNo || other.examNumber || other.studentId || other.uid || "").trim() === pReg &&
              Array.isArray(other.allocations) && other.allocations.length > 0
            );

            if (otherValidPayment) {
              const coveredHeads = new Set((otherValidPayment.allocations || []).map(a => normHead(a.feeHead || a.head)));
              const studentFees = (feeConfigs || []).filter(f => {
                const isProg = isProgMatch(f.programme, p.programme);
                const isDept = !f.department || f.department.toLowerCase() === "all" || isDeptMatchRegistry(f.department, getCanonicalDept(p.department));
                const batchMatch = !f.batch || f.batch.toLowerCase() === "all" || isBatchMatch(f.batch, p.batch);
                return isProg && isDept && batchMatch;
              });
              const uncoveredFees = studentFees.filter(f => !coveredHeads.has(normHead(f.head)));

              if (uncoveredFees.length === 1) {
                const targetFee = uncoveredFees[0];
                const correctedAmt = Number(targetFee.amount || 0);
                const correctedHead = targetFee.head;
                const targetReceiptNo = normalizeStandardReceiptNo(p.receiptNo, p.academicYear || targetFee.academicYear || "2026-2027", p.verifiedAt || p.paymentDate || p.createdAt, pReg);

                console.log("Generic anomaly repair: Restoring corrupted payment:", p.id, "to", correctedHead, correctedAmt);
                await updateDoc(doc(db, "fee_payments", p.id), {
                  amount: correctedAmt,
                  chargedAmount: correctedAmt,
                  feeHead: correctedHead,
                  semester: targetFee.semester || p.semester || "All",
                  receiptNo: targetReceiptNo
                }).catch(() => { });

                const recId = p.receiptDocId || `REC_${p.id}`;
                await setDoc(doc(db, "fee_receipts", recId), {
                  id: recId,
                  orderId: p.orderId || p.id,
                  uid: p.uid || p.studentId || pReg,
                  studentId: p.studentId || pReg,
                  examNumber: p.examNumber || pReg,
                  regNo: pReg,
                  studentName: p.studentName || "",
                  amount: correctedAmt,
                  status: "active",
                  mode: p.mode || "gateway",
                  feeHead: correctedHead,
                  academicYear: p.academicYear || targetFee.academicYear || "2026-2027",
                  refNo: p.orderId || p.id,
                  receiptNo: targetReceiptNo,
                  paymentDate: p.verifiedAt || p.paymentDate || p.createdAt || Timestamp.now(),
                  items: [{ head: correctedHead, amount: correctedAmt, semester: targetFee.semester || "All", academicYear: p.academicYear || targetFee.academicYear || "2026-2027" }]
                }, { merge: true }).catch(() => { });
              }
            }
          }
        }

        // 1. Generic Dynamic Multi-Head Fee Allocation Aggregation
        // Automatically aggregates total amount and items for any payment with multiple allocations
        for (const p of payments) {
          if (!isSuccessfulPayment(p) || p.parentOrderId) continue;

          if (Array.isArray(p.allocations) && p.allocations.length > 0) {
            const allocTotal = p.allocations.reduce((sum, a) => sum + Number(a.allocatedAmount || a.amount || 0), 0);
            const combinedHead = p.allocations.map(a => a.feeHead || a.head).filter(Boolean).join(" + ") || p.feeHead || "College Fee";
            const items = p.allocations.map(a => ({
              head: a.feeHead || a.head || "Fee",
              amount: Number(a.allocatedAmount || a.amount || 0),
              academicYear: a.academicYear || p.academicYear || "2026-2027",
              semester: a.semester || p.semester || "All"
            }));

            const pReg = String(p.regNo || p.examNumber || p.studentId || p.uid || "").trim();
            const targetReceiptNo = normalizeStandardReceiptNo(p.receiptNo, p.academicYear || "2026-2027", p.verifiedAt || p.paymentDate || p.createdAt, pReg);

            if (allocTotal > 0 && (Number(p.amount) < allocTotal || (p.allocations.length > 1 && p.feeHead !== combinedHead) || (targetReceiptNo && p.receiptNo !== targetReceiptNo))) {
              console.log("Dynamically syncing multi-head allocation for payment:", p.id, allocTotal, combinedHead);
              await updateDoc(doc(db, "fee_payments", p.id), {
                amount: allocTotal,
                chargedAmount: allocTotal,
                feeHead: combinedHead,
                ...(targetReceiptNo ? { receiptNo: targetReceiptNo } : {})
              }).catch(() => { });

              const recId = p.receiptDocId || `REC_${p.id}`;
              await setDoc(doc(db, "fee_receipts", recId), {
                id: recId,
                orderId: p.orderId || p.id,
                uid: p.uid || p.studentId || pReg,
                studentId: p.studentId || pReg,
                examNumber: p.examNumber || pReg,
                regNo: pReg,
                studentName: p.studentName || "",
                amount: allocTotal,
                status: "active",
                mode: p.mode || "gateway",
                feeHead: combinedHead,
                academicYear: p.academicYear || "2026-2027",
                refNo: p.orderId || p.id,
                receiptNo: targetReceiptNo || p.receiptNo,
                paymentDate: p.verifiedAt || p.paymentDate || p.createdAt || Timestamp.now(),
                createdAt: Timestamp.now(),
                items: items
              }, { merge: true }).catch(() => { });
            }
          }
        }

        // 2. Generic Receipt Collision Detection & Disambiguation
        // Groups payments by receipt number. If different students share the same receipt number, dynamically disambiguates subsequent students.
        const paymentsByReceipt = {};
        for (const p of payments) {
          if (!isSuccessfulPayment(p) || !p.receiptNo) continue;
          const rNo = String(p.receiptNo).trim();
          if (!rNo || rNo.startsWith("REC-") || rNo.startsWith("DEM-")) continue;
          if (!paymentsByReceipt[rNo]) paymentsByReceipt[rNo] = [];
          paymentsByReceipt[rNo].push(p);
        }

        for (const [rNo, list] of Object.entries(paymentsByReceipt)) {
          if (list.length <= 1) continue;
          const candidateGroups = {};
          for (const p of list) {
            const candKey = String(p.regNo || p.examNumber || p.studentId || p.uid || p.studentName || "").trim().toLowerCase();
            if (!candidateGroups[candKey]) candidateGroups[candKey] = [];
            candidateGroups[candKey].push(p);
          }
          const candKeys = Object.keys(candidateGroups);
          if (candKeys.length > 1) {
            // Real collision between different students!
            for (let cIdx = 1; cIdx < candKeys.length; cIdx++) {
              const collidingPayments = candidateGroups[candKeys[cIdx]];
              for (const collP of collidingPayments) {
                const collReg = String(collP.regNo || collP.examNumber || collP.uid || collP.studentId || "").trim();
                const baseStd = normalizeStandardReceiptNo(collP.receiptNo, collP.academicYear, collP.paymentDate || collP.createdAt || collP.verifiedAt, collReg);
                const parts = baseStd.split("-");
                const lastNum = parseInt(parts[parts.length - 1], 10) || 1;
                const disambiguatedNo = `${parts.slice(0, -1).join("-")}-${String(lastNum + cIdx).padStart(4, "0")}`;

                console.log("Dynamically disambiguating colliding receipt:", collP.id, "from", rNo, "to", disambiguatedNo);
                await updateDoc(doc(db, "fee_payments", collP.id), {
                  receiptNo: disambiguatedNo,
                  receiptDocId: `REC_${collP.id}`
                }).catch(() => { });

                const recDocRef = doc(db, "fee_receipts", `REC_${collP.id}`);
                const recSnap = await getDoc(recDocRef).catch(() => null);
                if (!recSnap || !recSnap.exists()) {
                  await setDoc(recDocRef, {
                    id: `REC_${collP.id}`,
                    orderId: collP.orderId || collP.id,
                    uid: collP.uid || collP.studentId || collReg,
                    studentId: collP.studentId || collReg,
                    examNumber: collP.examNumber || collReg,
                    regNo: collReg,
                    studentName: collP.studentName || "",
                    amount: Number(collP.chargedAmount || collP.amount || 0),
                    status: "active",
                    mode: collP.mode || "gateway",
                    feeHead: collP.feeHead || "Fee",
                    academicYear: collP.academicYear || "2026-2027",
                    remarks: collP.remarks || `Payment ${collP.id}`,
                    refNo: collP.orderId || collP.id,
                    receiptNo: disambiguatedNo,
                    paymentDate: collP.verifiedAt || collP.paymentDate || collP.createdAt || Timestamp.now(),
                    createdAt: Timestamp.now(),
                    cancelledAt: null,
                    reason: null,
                    reprintCount: 0,
                    items: Array.isArray(collP.allocations) && collP.allocations.length > 0
                      ? collP.allocations.map(a => ({ head: a.feeHead || a.head || "Fee", amount: Number(a.allocatedAmount || a.amount || 0) }))
                      : [{ head: collP.feeHead || "Fee", amount: Number(collP.chargedAmount || collP.amount || 0) }]
                  }, { merge: true }).catch(() => { });
                } else {
                  await updateDoc(recDocRef, { receiptNo: disambiguatedNo }).catch(() => { });
                }
              }
            }
          }
        }

        // 3. Generic Standardization of Any Legacy Receipt Number (e.g. FEE2026-XXXXX -> FEE<AY>-MMDD-XXXX)
        for (const p of payments) {
          if (!isSuccessfulPayment(p) || !p.receiptNo) continue;
          const rNo = String(p.receiptNo).trim();
          if (
            rNo &&
            !rNo.startsWith("REC-ESE-") &&
            !rNo.startsWith("REC-PHOTO-") &&
            !rNo.startsWith("REC-APP-") &&
            !rNo.startsWith("DEM-") &&
            !exactStdFmt.test(rNo)
          ) {
            const pReg = String(p.regNo || p.examNumber || p.uid || p.studentId || "").trim();
            const stdReceiptNo = normalizeStandardReceiptNo(rNo, p.academicYear, p.paymentDate || p.createdAt || p.verifiedAt, pReg);
            if (stdReceiptNo && stdReceiptNo !== rNo) {
              await updateDoc(doc(db, "fee_payments", p.id), { receiptNo: stdReceiptNo }).catch(() => { });
              const recId = p.receiptDocId || `REC_${p.id}`;
              const recDocSnap = await getDoc(doc(db, "fee_receipts", recId)).catch(() => null);
              if (recDocSnap && recDocSnap.exists()) {
                await updateDoc(doc(db, "fee_receipts", recId), { receiptNo: stdReceiptNo }).catch(() => { });
              }
            }
          }
        }
      } catch (err) {
        console.warn("Global healCollidingReceipts error:", err);
      }
    };
    healCollidingReceipts();
  }, [payments, feeConfigs]);

  // Auto-clean orphaned duplicate pending payments, repair corrupted student names, and clean up duplicate receipts
  useEffect(() => {
    if (!selectedStudent) return;
    const reg = selectedStudent.regNo || selectedStudent.examNumber;
    if (!reg) return;

    const cleanupDuplicatesAndRepairNames = async () => {
      try {
        const studentCanonicalName = selectedStudent.displayName || selectedStudent.studentName || selectedStudent.name;
        if (!studentCanonicalName || isInvalidStudentName(studentCanonicalName)) return;

        // 1. Check for orphaned pending payments that duplicate an existing SUCCESS payment
        const activeStudentPayments = payments.filter(p => matchesStudentRecord(selectedStudent, p));
        const successPayments = activeStudentPayments.filter(p => isSuccessfulPayment(p));

        for (const p of activeStudentPayments) {
          const st = String(p.status || "").toUpperCase().trim();
          if (st === "PENDING" || st === "STARTED" || st === "AUTHORIZING") {
            const pAmt = Number(p.amount || p.chargedAmount || 0);
            const pHead = normHead(p.feeHead || p.allocations?.[0]?.feeHead);
            const duplicateSuccess = successPayments.find(sp => {
              const spAmt = Number(sp.amount || sp.chargedAmount || 0);
              const spHead = normHead(sp.feeHead || sp.allocations?.[0]?.feeHead);
              return spAmt === pAmt && spHead === pHead && sp.id !== p.id;
            });

            if (duplicateSuccess) {
              console.log("Auto-cleaning orphaned duplicate pending payment:", p.id);
              await deleteDoc(doc(db, "fee_payments", p.id)).catch(() => {
                updateDoc(doc(db, "fee_payments", p.id), { status: "CANCELLED", remarks: "Orphaned duplicate auto-cleaned" }).catch(() => { });
              });
            }
          }

          // If payment doc has invalid admin/staff studentName, update it to real student's name
          if (p.id && isInvalidStudentName(p.studentName)) {
            console.log("Fixing studentName on fee_payments doc:", p.id, "->", studentCanonicalName);
            await updateDoc(doc(db, "fee_payments", p.id), {
              studentName: studentCanonicalName,
              displayName: studentCanonicalName
            }).catch(() => { });
          }
        }

        // 2. Check receipts for this student
        const activeStudentReceipts = receipts.filter(r => matchesStudentRecord(selectedStudent, r));
        for (const r of activeStudentReceipts) {
          if (r.id && isInvalidStudentName(r.studentName)) {
            console.log("Fixing studentName on fee_receipts doc:", r.id, "->", studentCanonicalName);
            await updateDoc(doc(db, "fee_receipts", r.id), {
              studentName: studentCanonicalName
            }).catch(() => { });
          }
        }

        // 3. If there are duplicate receipts for the same transaction
        if (activeStudentReceipts.length > 1) {
          const seenRef = new Map();
          for (const r of activeStudentReceipts) {
            const key = `${r.refNo || r.orderId || ''}_${r.amount}_${normHead(r.feeHead || r.items?.[0]?.head)}`;
            if (seenRef.has(key)) {
              console.log("Auto-cleaning duplicate receipt doc:", r.id);
              await deleteDoc(doc(db, "fee_receipts", r.id)).catch(() => {
                updateDoc(doc(db, "fee_receipts", r.id), { status: "cancelled", reason: "Duplicate receipt auto-cleaned" }).catch(() => { });
              });
            } else {
              seenRef.set(key, r);
            }
          }
        }

        // 4. Clean up corrupted regNo on the admin user profile if present
        if (auth?.currentUser?.uid) {
          const adminDoc = await getDoc(doc(db, "users", auth.currentUser.uid));
          if (adminDoc.exists()) {
            const aData = adminDoc.data();
            if (aData.regNo === reg || aData.examNumber === reg) {
              console.log("Cleaning up corrupted regNo from admin profile:", auth.currentUser.uid);
              await updateDoc(doc(db, "users", auth.currentUser.uid), {
                regNo: deleteField(),
                examNumber: deleteField(),
                studentId: deleteField()
              }).catch(() => { });
            }
          }
        }

        // 5. Clean up duplicate ese_fee_registrations documents sharing the same orderId or receiptNo
        if (eseRegistrations && eseRegistrations.length > 0) {
          const seenEseOrders = new Map();
          for (const er of eseRegistrations) {
            const ord = (er.orderId || er.transactionId || "").trim();
            const rec = (er.receiptNo || "").trim();
            const key = ord ? `ord_${ord}` : (rec ? `rec_${rec}` : null);
            if (!key) continue;

            if (seenEseOrders.has(key)) {
              const previous = seenEseOrders.get(key);
              const prevHasUnderscore = (previous.department || "").includes("_");
              const currHasUnderscore = (er.department || "").includes("_");
              const toDelete = (prevHasUnderscore && !currHasUnderscore) ? previous : er;
              const toKeep = toDelete === er ? previous : er;

              console.log("Auto-cleaning duplicate ese_fee_registrations doc:", toDelete.id, "keeping:", toKeep.id);
              await deleteDoc(doc(db, "ese_fee_registrations", toDelete.id)).catch(() => {
                updateDoc(doc(db, "ese_fee_registrations", toDelete.id), { status: "cancelled", remarks: "Auto-cleaned duplicate" }).catch(() => { });
              });
              seenEseOrders.set(key, toKeep);
            } else {
              seenEseOrders.set(key, er);
            }
          }
        }
      } catch (cleanErr) {
        console.warn("Auto-cleanup notice:", cleanErr);
      }
    };

    cleanupDuplicatesAndRepairNames();
  }, [selectedStudent?.id, selectedStudent?.regNo, payments.length, receipts.length, eseRegistrations.length]);

  // Auto-search & auto-select student from URL query parameters (e.g. ?tab=collect&search=420725121015)
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const qSearch = params.get("search") || params.get("regNo") || params.get("student");
    if (!qSearch) return;

    const trimmed = qSearch.trim();
    if (!trimmed) return;

    setStudentSearch(trimmed);

    if (students && students.length > 0) {
      const qLower = trimmed.toLowerCase();
      const matched = students.find(s => {
        const reg = (s.regNo || s.examNumber || s.rollNo || s.id || "").toLowerCase();
        return reg === qLower;
      }) || students.find(s => {
        const name = (s.displayName || s.studentName || s.name || "").toLowerCase();
        return name === qLower;
      }) || students.find(s => {
        const reg = (s.regNo || s.examNumber || s.rollNo || s.id || "").toLowerCase();
        const name = (s.displayName || s.studentName || s.name || "").toLowerCase();
        return (reg && reg.includes(qLower)) || (name && name.includes(qLower));
      });

      if (matched) {
        setSelectedStudent(matched);
      }
    }
  }, [location.search, students]);

  const showToast = (msg, type = "success") => {
    setToast({ show: true, message: msg, type });
    setTimeout(() => setToast({ show: false, message: "", type: "success" }), 3000);
  };

  const handleSaveFee = async () => {
    if (!feeForm.programme || !feeForm.batch || !feeForm.amount) return;
    setSaving(true);
    try {
      const splitType = headSplitTypes[feeForm.head] || "student";
      const amount = Number(feeForm.amount);
      const baseData = { programme: feeForm.programme, batch: feeForm.batch, department: feeForm.department, quota: feeForm.quota, head: feeForm.head, amount };

      if (editFeeId) {
        await updateDoc(doc(db, "fee_configurations", editFeeId), { ...feeForm, amount, updatedAt: Timestamp.now() });
        showToast("Fee updated");
      } else if (splitType === "academic-year" && feeForm.sameForAllYears) {
        const [batchStart] = feeForm.batch.split("-").map(Number);
        const progKey = feeForm.programme.replace(/[^a-zA-Z0-9]/g, '_');
        const dur = durations[progKey] || 4;
        const baseDoc = { ...feeForm, amount, sameForAllYears: false };
        delete baseDoc.academicYear;
        const entries = [];
        const depts = feeForm.department ? [feeForm.department] : (PROGRAMME_DEPARTMENTS[feeForm.programme] || []);
        for (const dept of depts) {
          for (let i = 0; i < dur; i++) {
            entries.push({ ...baseDoc, department: dept, academicYear: `${batchStart + i}-${batchStart + i + 1}`, createdAt: Timestamp.now() });
          }
        }
        const col = collection(db, "fee_configurations");
        await Promise.all(entries.map(d => addDoc(col, d)));
        showToast(`Fee added for all ${dur} years × ${depts.length} departments`);
      } else {
        const depts = feeForm.department ? [feeForm.department] : (PROGRAMME_DEPARTMENTS[feeForm.programme] || []);
        const entries = depts.map(dept => ({ ...feeForm, department: dept, amount, createdAt: Timestamp.now() }));
        const col = collection(db, "fee_configurations");
        await Promise.all(entries.map(d => addDoc(col, d)));
        showToast(`Fee added for ${depts.length} department${depts.length > 1 ? 's' : ''}`);
      }
      setShowFeeModal(false);
      setEditFeeId(null);
      setFeeForm({ programme: "", batch: "", academicYear: "", semester: "", department: "", quota: "", studentCategory: "", head: "", amount: "", sameForAllYears: false });
    } catch (err) { showToast("Error saving fee", "error"); }
    finally { setSaving(false); }
  };

  const handleToggleHead = (cfg, due, ay, sem, isChecked) => {
    let updated;
    if (isChecked) {
      updated = [
        ...selectedHeads.filter(h => h.id !== cfg.id),
        {
          id: cfg.id,
          head: cfg.head || "Fee",
          due: Number(due) || 0,
          academicYear: cfg.academicYear || ay || "2026-2027",
          semester: cfg.semester || sem || "",
          totalAmount: Number(cfg.amount) || 0
        }
      ];
    } else {
      updated = selectedHeads.filter(h => h.id !== cfg.id);
    }
    setSelectedHeads(updated);

    if (updated.length > 0) {
      const totalSelectedDue = updated.reduce((sum, h) => sum + h.due, 0);
      setPaymentForm(prev => ({
        ...prev,
        amount: String(totalSelectedDue),
        feeHead: updated.map(h => h.head).join(" + "),
        academicYear: updated[0].academicYear || prev.academicYear || "2026-2027"
      }));
    } else {
      setPaymentForm(prev => ({
        ...prev,
        amount: "",
        feeHead: ""
      }));
    }
  };

  const computedAllocations = useMemo(() => {
    if (!selectedHeads.length) return [];
    const maxAllowed = selectedHeads.reduce((sum, h) => sum + h.due, 0);
    const enteredAmount = Math.min(Number(paymentForm.amount) || 0, maxAllowed);
    let remainingPay = enteredAmount;
    return selectedHeads.map(item => {
      const allocated = Math.min(remainingPay, item.due);
      const balanceDueAfter = Math.max(0, item.due - allocated);
      remainingPay = Math.max(0, remainingPay - allocated);
      return {
        ...item,
        allocatedAmount: allocated,
        balanceDueAfter,
        isFullyCovered: allocated >= item.due
      };
    });
  }, [selectedHeads, paymentForm.amount]);

  const handleRecordPayment = async () => {
    if (!selectedStudent || !paymentForm.amount || !paymentForm.feeHead) return;
    const amt = Number(paymentForm.amount);
    if (maxPayableAmount > 0 && amt > maxPayableAmount) {
      setToast({ show: true, message: `Amount cannot exceed the total due of ₹${maxPayableAmount.toLocaleString()}`, type: "error" });
      return;
    }
    setSaving(true);
    try {
      const receiptNo = await generateUniqueReceiptNo(paymentForm.academicYear, paymentForm.paymentDate);
      const examNo = selectedStudent.regNo || selectedStudent.examNumber || selectedStudent.id;
      const studentUid = selectedStudent.id || selectedStudent.uid || examNo;
      const pDate = Timestamp.fromDate(new Date(paymentForm.paymentDate || new Date()));

      const allocsToSave = computedAllocations.length > 0
        ? computedAllocations.filter(a => a.allocatedAmount > 0)
        : [{ head: paymentForm.feeHead, allocatedAmount: Number(paymentForm.amount), academicYear: paymentForm.academicYear }];

      const cleanStudentName = getCleanStudentName(null, selectedStudent);

      for (const alloc of allocsToSave) {
        const payData = {
          uid: studentUid,
          studentId: studentUid,
          examNumber: examNo,
          studentName: cleanStudentName,
          programme: selectedStudent.programme || "",
          department: selectedStudent.department || "",
          batch: selectedStudent.batch || "",
          amount: Number(alloc.allocatedAmount),
          chargedAmount: Number(alloc.allocatedAmount),
          status: "SUCCESS",
          mode: paymentForm.mode,
          feeHead: alloc.head,
          academicYear: alloc.academicYear || paymentForm.academicYear || "2026-2027",
          semester: alloc.semester || "",
          remarks: paymentForm.remarks || paymentForm.refNo || "",
          refNo: paymentForm.refNo || paymentForm.remarks || "",
          receiptNo,
          paymentDate: pDate,
          createdAt: Timestamp.now()
        };
        await addDoc(collection(db, "fee_payments"), payData);
      }

      const receiptRecord = {
        uid: studentUid,
        studentId: studentUid,
        examNumber: examNo,
        studentName: cleanStudentName,
        programme: selectedStudent.programme || "",
        department: selectedStudent.department || "",
        batch: selectedStudent.batch || "",
        amount: Number(paymentForm.amount),
        status: "active",
        mode: paymentForm.mode,
        feeHead: paymentForm.feeHead,
        academicYear: paymentForm.academicYear || "2026-2027",
        remarks: paymentForm.remarks || paymentForm.refNo || "",
        refNo: paymentForm.refNo || paymentForm.remarks || "",
        receiptNo,
        paymentDate: pDate,
        createdAt: Timestamp.now(),
        cancelledAt: null,
        reason: null,
        reprintCount: 0,
        items: allocsToSave.map(a => ({
          head: a.head,
          amount: a.allocatedAmount
        }))
      };
      await addDoc(collection(db, "fee_receipts"), receiptRecord);

      showToast(`Payment recorded — Receipt #${receiptNo}`);
      setReceiptModal({ open: true, payment: receiptRecord });
      setSelectedHeads([]);
      setPaymentForm({ amount: "", mode: "cash", feeHead: "", academicYear: "", remarks: "", refNo: "", paymentDate: new Date().toISOString().split("T")[0] });
    } catch (err) { showToast("Error recording payment: " + err.message, "error"); }
    finally { setSaving(false); }
  };

  const handleRecordExamCellPayment = async () => {
    if (!selectedStudent || !examPayForm.category || !examPayForm.amount || Number(examPayForm.amount) <= 0) {
      showToast("Please select Exam Fee Category and enter a valid amount.", "error");
      return;
    }
    setSaving(true);
    try {
      const amt = Number(examPayForm.amount);
      const examNo = selectedStudent.regNo || selectedStudent.examNumber || selectedStudent.id;
      const studentUid = selectedStudent.id || selectedStudent.uid || examNo;
      const cleanStudentName = getCleanStudentName(null, selectedStudent);
      const orderId = `EXAMMAN${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const catLower = examPayForm.category.toLowerCase();
      const prefix = catLower.includes("ese")
        ? "REC-ESE"
        : catLower.includes("photo")
          ? "REC-PHOTO"
          : catLower.includes("reval")
            ? "REC-REVAL"
            : catLower.includes("review")
              ? "REC-REVIEW"
              : "REC-EXAM";
      const receiptNo = `${prefix}-${orderId}`;
      const pDateObj = examPayForm.paymentDate ? new Date(`${examPayForm.paymentDate}T12:00:00`) : new Date();
      const pDate = Timestamp.fromDate(isNaN(pDateObj.getTime()) ? new Date() : pDateObj);
      const refText = (examPayForm.refNo || examPayForm.remarks || "").trim();
      const modeLabel = PAYMENT_MODES.find(m => m.value === examPayForm.mode)?.label || examPayForm.mode;

      const examPayDoc = {
        orderId,
        receiptNo,
        uid: studentUid,
        studentId: studentUid,
        studentUid,
        examNumber: examNo,
        regNo: examNo,
        studentName: cleanStudentName,
        studentEmail: selectedStudent.email || "",
        programme: selectedStudent.programme || "",
        department: selectedStudent.department || "",
        batch: selectedStudent.batch || "",
        category: examPayForm.category,
        feeHead: examPayForm.category,
        amount: amt,
        chargedAmount: amt,
        feeAmount: amt,
        currency: "INR",
        status: "SUCCESS",
        paymentStatus: "Paid",
        mode: examPayForm.mode,
        paymentMode: examPayForm.mode,
        refNo: refText,
        remarks: examPayForm.remarks || refText,
        academicYear: examPayForm.academicYear || "2026-2027",
        accountNo: "76983",
        isCoe: true,
        isManualEntry: true,
        paymentDate: pDate,
        paidAt: pDate,
        verifiedAt: Timestamp.now(),
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      };

      await setDoc(doc(db, "exam_cell_payments", orderId), examPayDoc);

      const nowIso = pDateObj.toISOString();
      const electronicBill = {
        receiptNo,
        orderId,
        transactionId: refText || orderId,
        amount: amt,
        paidAt: nowIso,
        paymentGateway: `${modeLabel} (Exam Cell Account #76983)`,
        paymentStatus: "Paid",
        billAttached: true,
      };
      const paidDateStr = pDateObj.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
      const paidTimeStr = pDateObj.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });

      if (catLower.includes("ese")) {
        const esePayload = {
          ...examPayDoc,
          ...(examPayForm.examId ? { examId: examPayForm.examId } : {}),
          paymentStatus: "Paid",
          status: "Paid",
          billAttached: true,
          transactionId: refText || orderId,
          electronicBill,
          paidDate: paidDateStr,
          paidTime: paidTimeStr,
        };

        await setDoc(doc(db, "ese_fee_payments", orderId), esePayload, { merge: true });

        // Update existing ese_fee_registrations doc if present, else create a manual registration doc
        const cleanReg = String(examNo || "").trim().toLowerCase();
        const existingEseReg = eseRegistrations.find(r => {
          const rReg = String(r.regNo || r.examNumber || "").trim().toLowerCase();
          const rUid = String(r.uid || r.studentUid || "").trim().toLowerCase();
          return (cleanReg && rReg === cleanReg) || (studentUid && rUid === String(studentUid).toLowerCase());
        });
        const regDocId = existingEseReg?.id || `MANUAL_${examNo}_${orderId}`;
        await setDoc(doc(db, "ese_fee_registrations", regDocId), esePayload, { merge: true });
      } else if (catLower.includes("photo") || catLower.includes("reval") || catLower.includes("review")) {
        const targetCol = catLower.includes("photo")
          ? "photocopy_applications"
          : catLower.includes("reval")
            ? "revaluation_applications"
            : "review_applications";
        const appList = catLower.includes("photo")
          ? photocopyApps
          : catLower.includes("reval")
            ? revaluationApps
            : reviewApps;

        const cleanReg = String(examNo || "").trim().toLowerCase();
        const targetApp =
          (examPayForm.appId && appList.find(a => a.id === examPayForm.appId)) ||
          appList.find(a => {
            const aPaid = a.paymentStatus === "Paid" || a.billAttached === true || Boolean(a.electronicBill);
            if (aPaid) return false;
            const aReg = String(a.regNo || a.studentRegNo || a.examNumber || "").trim().toLowerCase();
            const aUid = String(a.studentUid || a.uid || "").trim().toLowerCase();
            return (cleanReg && aReg === cleanReg) || (studentUid && aUid === String(studentUid).toLowerCase());
          });

        if (targetApp?.id) {
          const curStatus = targetApp.status || "";
          const appUpdate = {
            orderId,
            paymentStatus: "Paid",
            billAttached: true,
            transactionId: refText || orderId,
            receiptNo,
            paidAt: pDate,
            electronicBill,
            mode: examPayForm.mode,
            refNo: refText,
            updatedAt: Timestamp.now(),
          };
          if (!curStatus || curStatus === "Payment Pending" || curStatus === "Applied") {
            appUpdate.status = "Submitted to HOD";
          }
          await updateDoc(doc(db, targetCol, targetApp.id), appUpdate);
        }
      }

      const receiptRecord = {
        ...examPayDoc,
        items: [{ head: examPayForm.category, amount: amt }],
      };
      showToast(`Exam Cell (#76983) payment recorded — Receipt #${receiptNo}`);
      setReceiptModal({ open: true, payment: receiptRecord });
      setExamPayForm(prev => ({ ...prev, amount: "", refNo: "", remarks: "", appId: "", examId: "" }));
    } catch (err) {
      showToast("Error recording Exam Cell payment: " + err.message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSmartGatewayPay = async () => {
    const amt = Number(paymentForm.amount);
    if (!amt || amt <= 0) {
      setToast({ show: true, message: "Please enter a valid amount", type: "error" });
      return;
    }
    if (maxPayableAmount > 0 && amt > maxPayableAmount) {
      setToast({ show: true, message: `Amount cannot exceed the total due of ₹${maxPayableAmount.toLocaleString()}`, type: "error" });
      return;
    }
    if (!selectedStudent) {
      setToast({ show: true, message: "Please select a student", type: "error" });
      return;
    }

    setSaving(true);
    try {
      const returnUrl = window.location.origin + "/fee/operations?tab=collect";
      const targetAy = paymentForm.academicYear || (selectedStudent.batch ? getPaymentAcademicYear({ batch: selectedStudent.batch }, semesterConfigs) : "2026-2027");
      let orderId = `FEEM${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

      const studentName = getCleanStudentName(null, selectedStudent);
      const studentEmail = selectedStudent.email || selectedStudent.emailId || "student@ckcet.ac.in";
      const studentPhone = selectedStudent.phone || selectedStudent.mobile || "9999999999";
      const studentProg = selectedStudent.programme || "UG";
      const studentBatch = selectedStudent.batch || "2026-2030";
      const studentDept = selectedStudent.department || "";
      const studentReg = selectedStudent.regNo || selectedStudent.examNumber || "";

      const allocationsToPass = computedAllocations.length > 0
        ? computedAllocations.filter(a => a.allocatedAmount > 0).map(a => ({
          feeHead: a.head,
          head: a.head,
          amount: a.allocatedAmount,
          allocatedAmount: a.allocatedAmount,
          academicYear: a.academicYear || targetAy,
          semester: a.semester || ""
        }))
        : [{ feeHead: paymentForm.feeHead || "Tuition Fee", head: paymentForm.feeHead || "Tuition Fee", amount: amt, allocatedAmount: amt, academicYear: targetAy }];

      // 1. Prepare HDFC SmartGateway payload with Merchant ID 76980 (CK COLLEGE OF ENGINEERING AND TECHNOLOGY CUDDALORE)
      const payload = {
        order_id: orderId,
        amount: amt.toFixed(2),
        currency: "INR",
        customer_id: selectedStudent.id || selectedStudent.uid || studentReg || "student",
        customer_email: studentEmail,
        customer_phone: studentPhone,
        payment_page_client_id: "76980",
        action: "paymentPage",
        return_url: `${returnUrl}&order_id=${orderId}`,
        description: `Fee payment: ${allocationsToPass.map(a => a.feeHead).join(" + ")}`,
        first_name: studentName.split(" ")[0] || "Student",
        last_name: studentName.split(" ").slice(1).join(" ") || "",
        source_object: "PAYMENT_LINK"
      };

      let responseData = null;

      // Ensure student profile is complete in users collection for the target student
      const studentUid = selectedStudent.id || selectedStudent.uid;
      const targetProg = studentProg || "UG";
      const targetBatch = studentBatch || "2026-2030";
      const targetDept = studentDept || "";
      const targetReg = studentReg || "";

      try {
        const syncData = {
          programme: targetProg,
          batch: targetBatch,
          department: targetDept,
          regNo: targetReg,
          examNumber: targetReg,
          studentName: studentName,
          displayName: studentName,
          role: "Student",
          studentId: studentUid
        };

        if (studentUid) {
          await setDoc(doc(db, "users", studentUid), syncData, { merge: true });
        }
      } catch (syncErr) {
        console.warn("User profile sync warning before payment:", syncErr);
      }

      const primaryFeeHead = allocationsToPass[0]?.feeHead || paymentForm.feeHead || "Tuition Fee";
      const createSession = httpsCallable(functions, "createPaymentSession");
      const fnResult = await createSession({
        amount: amt,
        feeHead: primaryFeeHead,
        academicYear: targetAy,
        returnUrl: `${returnUrl}`,
        phone: studentPhone,
        studentId: studentUid,
        studentEmail: studentEmail,
        studentName: studentName,
        programme: targetProg,
        batch: targetBatch,
        department: targetDept,
        regNo: targetReg,
        allocations: allocationsToPass
      });

      const returnedOrderId = fnResult.data.orderId;
      responseData = {
        id: returnedOrderId,
        payment_links: { web: fnResult.data.paymentUrl }
      };
      orderId = returnedOrderId;

      if (!responseData?.payment_links?.web) {
        throw new Error("Unable to obtain payment URL from HDFC SmartGateway");
      }

      const activeOrderId = responseData.id || orderId;

      // Record/merge payment intent in fee_payments so it reflects in fee records without duplicating
      const paymentRecord = {
        orderId: activeOrderId,
        uid: selectedStudent.id || selectedStudent.uid || activeOrderId,
        studentId: selectedStudent.id || selectedStudent.uid || activeOrderId,
        studentEmail: studentEmail,
        studentName: studentName,
        examNumber: studentReg,
        regNo: studentReg,
        programme: studentProg,
        department: studentDept,
        batch: studentBatch,
        academicYear: targetAy,
        feeHead: allocationsToPass.map(a => a.feeHead).join(" + "),
        amount: amt,
        chargedAmount: amt,
        currency: "INR",
        status: "PENDING",
        hdfcOrderId: activeOrderId,
        paymentUrl: responseData.payment_links.web,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
        environment: "production",
        returnUrl: `${returnUrl}&order_id=${activeOrderId}`,
        isOnline: true,
        mode: "gateway",
        allocations: allocationsToPass
      };

      await setDoc(doc(db, "fee_payments", activeOrderId), paymentRecord, { merge: true });

      sessionStorage.setItem("pending_smartgateway_order_id", activeOrderId);
      sessionStorage.setItem("pending_smartgateway_student_search", studentReg || selectedStudent.displayName || selectedStudent.studentName || selectedStudent.id);

      // Redirect to HDFC SmartGateway payment page
      window.location.href = responseData.payment_links.web;
    } catch (err) {
      console.error("SmartGateway payment initiation error:", err);
      setToast({ show: true, message: err.message || "Failed to initiate HDFC SmartGateway payment", type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const [verifyingOrderId, setVerifyingOrderId] = useState(null);

  const handleVerifyPendingOrder = async (orderId, silent = false) => {
    if (!orderId) return;
    setVerifyingOrderId(orderId);
    try {
      const pDoc = await getDoc(doc(db, "fee_payments", orderId));
      if (!pDoc.exists()) {
        if (!silent) showToast("Payment order record not found", "error");
        return;
      }
      const pData = pDoc.data();
      const currStatus = String(pData.status || "").toUpperCase();
      if (currStatus === "SUCCESS" || currStatus === "CHARGED") {
        await ensureReceiptExists(pData, orderId);
        if (!silent) showToast(`Payment of ₹${(pData.chargedAmount || pData.amount)?.toLocaleString()} is already verified & active!`);
        return;
      }

      // Check cloud function
      try {
        const verifyFn = httpsCallable(functions, "verifyPayment");
        const res = await verifyFn({ orderId });
        if (res.data?.success) {
          const verifiedAmount = Number(res.data.amount) || pData.amount || 0;
          const updatedSnap = await getDoc(doc(db, "fee_payments", orderId));
          const updatedData = updatedSnap.exists() ? updatedSnap.data() : { ...pData, amount: verifiedAmount, chargedAmount: verifiedAmount, status: "SUCCESS" };
          await ensureReceiptExists(updatedData, orderId);
          showToast(`HDFC SmartGateway Payment of ₹${verifiedAmount.toLocaleString()} verified successfully!`);
          return;
        }
      } catch (fnErr) {
        console.warn("verifyPayment function failed:", fnErr);
      }

      // Secondary verification for Exam Cell orders if applicable
      if (orderId.startsWith("EXAM") || orderId.includes("EXAM")) {
        try {
          const verifyExamFn = httpsCallable(functions, "verifyExamCellPayment");
          const exRes = await verifyExamFn({ orderId });
          if (exRes.data?.success || exRes.data?.status === "SUCCESS") {
            const verifiedAmount = Number(exRes.data.amount) || pData.amount || 0;
            showToast(`Exam Cell Payment of ₹${verifiedAmount.toLocaleString()} verified successfully!`);
            return;
          }
        } catch (exErr) {
          console.warn("verifyExamCellPayment manual check:", exErr?.message || exErr);
        }
      }

      if (!silent) {
        showToast("Gateway shows payment is still pending or not completed by bank yet.", "warning");
      }
    } catch (err) {
      if (!silent) showToast("Error verifying order: " + err.message, "error");
    } finally {
      setVerifyingOrderId(null);
    }
  };

  const handleConfirmPendingPayment = async (p) => {
    const orderId = p.orderId || p.id;
    if (!orderId) return;
    const cleanStudentName = getCleanStudentName(p, selectedStudent);

    // Guard against duplicate payments: Check if this fee head has already been paid for this student
    const pAmt = Number(p.amount || p.chargedAmount || 0);
    const pHead = normHead(p.feeHead || p.allocations?.[0]?.feeHead);
    const existingSuccess = payments.find(sp => {
      if (sp.id === orderId) return false;
      const spMatches = matchesStudentRecord(selectedStudent, sp);
      if (!spMatches || !isSuccessfulPayment(sp)) return false;
      const spAmt = Number(sp.amount || sp.chargedAmount || 0);
      const spHead = normHead(sp.feeHead || sp.allocations?.[0]?.feeHead);
      return spAmt === pAmt && spHead === pHead;
    });

    if (existingSuccess) {
      const proceed = window.confirm(
        `WARNING: A successful payment of ₹${pAmt.toLocaleString()} for ${p.feeHead || "this fee"} is ALREADY recorded (Receipt #${existingSuccess.receiptNo || existingSuccess.orderId || existingSuccess.id}).\n\nConfirming this pending attempt (${orderId}) will create a DUPLICATE payment entry and deduct fees twice.\n\nDo you want to cancel/void this orphaned pending attempt instead? Click OK to void, or Cancel to abort.`
      );
      if (proceed) {
        await updateDoc(doc(db, "fee_payments", orderId), {
          status: "CANCELLED",
          remarks: `Orphaned duplicate of ${existingSuccess.orderId || existingSuccess.id}`,
          updatedAt: Timestamp.now()
        });
        showToast("Orphaned pending attempt marked as CANCELLED to prevent duplicate billing.");
      }
      return;
    }

    const confirmAction = window.confirm(
      `Confirm payment of ₹${Number(p.amount || p.chargedAmount || 0).toLocaleString()} for ${cleanStudentName} (${p.feeHead || "Fee"})?\n\nThis will mark the payment as SUCCESS, generate an official receipt, and immediately clear the due.`
    );
    if (!confirmAction) return;

    setVerifyingOrderId(orderId);
    try {
      const receiptNo = p.receiptNo || (await generateUniqueReceiptNo(p.academicYear, p.paymentDate));
      const updatePayload = {
        status: "SUCCESS",
        receiptNo,
        studentName: cleanStudentName,
        chargedAmount: Number(p.amount || p.chargedAmount || 0),
        verifiedAt: Timestamp.now(),
        updatedAt: Timestamp.now()
      };
      await updateDoc(doc(db, "fee_payments", orderId), updatePayload);
      const fullPayment = { ...p, ...updatePayload, studentName: cleanStudentName };
      await ensureReceiptExists(fullPayment, orderId);

      showToast(`Payment confirmed! Official Receipt #${receiptNo} generated.`);
      setReceiptModal({ open: true, payment: fullPayment });
    } catch (err) {
      showToast("Error confirming payment: " + err.message, "error");
    } finally {
      setVerifyingOrderId(null);
    }
  };

  const handleSelectConcessionStudent = async (s) => {
    if (!s) return;
    const reg = s.regNo || s.examNumber || s.rollNo || "";
    const app = s.applicationNo || s.enquiryId || s.admissionNo || "";
    const name = s.displayName || s.studentName || s.name || "";
    const bYears = getBatchAcademicYears(s.batch);
    const defaultYears = bYears.length > 0 ? bYears : ["2025-2026", "2026-2027", "2027-2028", "2028-2029"];
    let foundQuota = getQuota(s) || getQuota(s._profile_data) || "";
    let foundCategory = getCategory(s) || getCategory(s._profile_data) || "";
    let foundStage = s._profile_data?.transportStage || s.transportStage || "";

    setConcessionForm(prev => ({
      ...prev,
      studentId: s.uid || s.id || s._docId || "",
      studentName: name,
      regNo: reg,
      examNumber: reg || app,
      applicationNo: app,
      batch: s.batch || "",
      department: s.department || "",
      programme: s.programme || "",
      quota: foundQuota,
      category: foundCategory,
      transportStage: foundStage,
      academicYears: defaultYears,
      academicYear: "ALL",
      feeHeads: [],
      feeHead: ""
    }));
    setConcessionSearchQuery("");

    // Resolve missing quota / category / transportStage asynchronously if needed
    if ((!foundQuota || !foundCategory || !foundStage) && (reg || app)) {
      try {
        if (reg) {
          const idxSnap = await getDoc(doc(db, "student_index", sanitizeKey(reg)));
          if (idxSnap.exists() && idxSnap.data().studentDocId) {
            const sSnap = await getDoc(doc(db, "students", idxSnap.data().studentDocId));
            if (sSnap.exists()) {
              const extra = sSnap.data()._student_data?.[reg] || {};
              if (!foundQuota) foundQuota = getQuota(extra);
              if (!foundCategory) foundCategory = getCategory(extra);
              if (!foundStage) foundStage = extra.transportStage || "";
            }
          }
        }
        if ((!foundQuota || !foundCategory) && (app || reg)) {
          for (const k of [app, reg].filter(Boolean)) {
            const q1 = await getDocs(query(collection(db, "enquiries"), where("applicationNo", "==", k)));
            if (!q1.empty) {
              const d = q1.docs[0].data();
              if (!foundQuota) foundQuota = getQuota(d);
              if (!foundCategory) foundCategory = getCategory(d);
              if (!foundStage) foundStage = d.transportStage || "";
              break;
            }
          }
        }
        if (foundQuota || foundCategory || foundStage) {
          setConcessionForm(prev => ({
            ...prev,
            quota: foundQuota || prev.quota,
            category: foundCategory || prev.category,
            transportStage: foundStage || prev.transportStage
          }));
        }
      } catch (_) {}
    }
  };

  const handleClearConcessionStudent = () => {
    setConcessionForm(prev => ({
      ...prev,
      studentId: "",
      studentName: "",
      regNo: "",
      examNumber: "",
      applicationNo: "",
      batch: "",
      department: "",
      programme: "",
      quota: "",
      category: "",
      transportStage: "",
      academicYears: [],
      academicYear: "ALL",
      feeHeads: [],
      feeHead: ""
    }));
    setConcessionSearchQuery("");
  };

  const handleToggleConcessionFeeHead = (headName) => {
    setConcessionForm(prev => {
      const current = Array.isArray(prev.feeHeads) ? [...prev.feeHeads] : [];
      const exists = current.some(h => normHead(h) === normHead(headName));
      const updated = exists
        ? current.filter(h => normHead(h) !== normHead(headName))
        : [...current, headName];

      let nextAmount = prev.amount;
      if (prev.percentage && Number(prev.percentage) > 0 && updated.length > 0) {
        const selectedTotal = concessionStudentFeeHeads
          .filter(fh => updated.some(uh => normHead(uh) === normHead(fh.head)))
          .reduce((s, fh) => s + (fh.totalAmount || 0), 0);
        if (selectedTotal > 0) {
          nextAmount = String(Math.round((selectedTotal * Number(prev.percentage)) / 100));
        }
      }
      return {
        ...prev,
        feeHeads: updated,
        feeHead: updated.join(", "),
        amount: nextAmount
      };
    });
  };

  const handleSelectAllConcessionFeeHeads = () => {
    const allHeads = concessionStudentFeeHeads.map(fh => fh.head);
    setConcessionForm(prev => {
      const current = prev.feeHeads || [];
      const isAllSelected = allHeads.length > 0 && allHeads.every(h => current.some(ch => normHead(ch) === normHead(h)));
      const updated = isAllSelected ? [] : [...allHeads];
      let nextAmount = prev.amount;
      if (prev.percentage && Number(prev.percentage) > 0 && updated.length > 0) {
        const selectedTotal = concessionStudentFeeHeads.reduce((s, fh) => s + (fh.totalAmount || 0), 0);
        if (selectedTotal > 0) {
          nextAmount = String(Math.round((selectedTotal * Number(prev.percentage)) / 100));
        }
      }
      return {
        ...prev,
        feeHeads: updated,
        feeHead: updated.join(", "),
        amount: nextAmount
      };
    });
  };

  const handleToggleConcessionYear = (ay) => {
    const current = concessionForm.academicYears || [];
    let updated;
    if (current.includes(ay)) {
      updated = current.filter(y => y !== ay);
    } else {
      updated = [...current, ay];
    }
    const allAvailable = concessionBatchAcademicYears.length > 0
      ? concessionBatchAcademicYears
      : ["2024-2025", "2025-2026", "2026-2027", "2027-2028"];
    const isAll = updated.length > 0 && allAvailable.length > 0 && updated.length === allAvailable.length;
    setConcessionForm(prev => ({
      ...prev,
      academicYears: updated,
      academicYear: isAll ? "ALL" : updated.join(", ")
    }));
  };

  const handleSelectAllConcessionYears = () => {
    const allAvailable = concessionBatchAcademicYears.length > 0
      ? concessionBatchAcademicYears
      : ["2024-2025", "2025-2026", "2026-2027", "2027-2028"];
    const current = concessionForm.academicYears || [];
    const isAllSelected = current.length === allAvailable.length;
    const updated = isAllSelected ? [] : [...allAvailable];
    setConcessionForm(prev => ({
      ...prev,
      academicYears: updated,
      academicYear: isAllSelected ? "" : "ALL"
    }));
  };

  const handleConcessionDocUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const MAX_SIZE = 30 * 1024; // 30 KB
    if (file.size > MAX_SIZE) {
      showToast(`Document size exceeds 30 KB limit. Selected file is ${(file.size / 1024).toFixed(1)} KB.`, "error");
      e.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64Data = event.target?.result;
      setConcessionForm(prev => ({
        ...prev,
        documentUrl: base64Data,
        documentName: file.name,
        documentSize: file.size,
        documentType: file.type
      }));
      showToast(`Document "${file.name}" (${(file.size / 1024).toFixed(1)} KB) attached successfully`);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveConcession = async () => {
    if (!concessionForm.studentName || (!concessionForm.amount && !concessionForm.percentage)) {
      showToast("Please select a student and enter an amount or percentage", "error");
      return;
    }
    const allAvailable = concessionBatchAcademicYears.length > 0
      ? concessionBatchAcademicYears
      : ["2024-2025", "2025-2026", "2026-2027", "2027-2028"];
    const chosenYears = (concessionForm.academicYears && concessionForm.academicYears.length > 0)
      ? concessionForm.academicYears
      : (concessionBatchAcademicYears.length > 0 ? concessionBatchAcademicYears : ["ALL"]);

    if (!chosenYears.length) {
      showToast("Please select at least one academic year for the concession", "error");
      return;
    }

    const chosenHeads = Array.isArray(concessionForm.feeHeads) ? concessionForm.feeHeads.filter(Boolean) : [];
    if (concessionStudentFeeHeads.length > 0 && chosenHeads.length === 0) {
      showToast("Please select at least one fee head for this concession", "error");
      return;
    }

    setSaving(true);
    try {
      const amt = concessionForm.amount ? Number(concessionForm.amount) : 0;
      const pct = concessionForm.percentage ? Number(concessionForm.percentage) : 0;
      const isAllYears = allAvailable.length > 0 && chosenYears.length === allAvailable.length;
      const ayDisplayStr = isAllYears ? "ALL" : chosenYears.join(", ");
      const headsDisplayStr = chosenHeads.join(", ");
      const configuredFeeTotal = chosenHeads.length > 0
        ? concessionStudentFeeHeads
            .filter(fh => chosenHeads.some(uh => normHead(uh) === normHead(fh.head)))
            .reduce((s, fh) => s + (fh.totalAmount || 0), 0)
        : concessionStudentFeeHeads.reduce((s, fh) => s + (fh.totalAmount || 0), 0);

      const payload = {
        studentId: concessionForm.studentId || "",
        uid: concessionForm.studentId || "",
        studentName: concessionForm.studentName || "",
        name: concessionForm.studentName || "",
        regNo: concessionForm.regNo || concessionForm.examNumber || "",
        studentRegNo: concessionForm.regNo || concessionForm.examNumber || "",
        examNumber: concessionForm.examNumber || concessionForm.regNo || "",
        applicationNo: concessionForm.applicationNo || "",
        batch: concessionForm.batch || "",
        department: concessionForm.department || "",
        programme: concessionForm.programme || "",
        quota: concessionForm.quota || "",
        category: concessionForm.category || "",
        type: concessionForm.type || "Merit",
        amount: amt,
        percentage: pct,
        configuredFeeTotal,
        academicYears: chosenYears,
        academicYear: ayDisplayStr,
        validAcademicYear: ayDisplayStr,
        feeHeads: chosenHeads,
        feeHead: headsDisplayStr,
        remarks: concessionForm.remarks || "",
        documentUrl: concessionForm.documentUrl || "",
        documentName: concessionForm.documentName || "",
        documentSize: concessionForm.documentSize || 0,
        documentType: concessionForm.documentType || "",
        status: editConcessionId ? (concessionForm.status || "pending") : "pending",
        appliedAt: Timestamp.now(),
        createdAt: Timestamp.now(),
        submittedAt: Timestamp.now(),
        submittedBy: auth.currentUser?.email || "Accounts Office"
      };

      if (editConcessionId) {
        await updateDoc(doc(db, "fee_concessions", editConcessionId), { ...payload, updatedAt: Timestamp.now() });
        showToast("Concession updated successfully");
      } else {
        await addDoc(collection(db, "fee_concessions"), payload);
        showToast("Concession submitted to Principal for approval");
      }

      setShowConcessionModal(false);
      setEditConcessionId(null);
      setConcessionForm(INITIAL_CONCESSION_FORM);
      setConcessionSearchQuery("");
    } catch (err) {
      console.error("Error saving concession:", err);
      showToast("Error saving concession: " + err.message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleEditConcession = (c) => {
    setEditConcessionId(c.id);
    let ayList = [];
    if (Array.isArray(c.academicYears) && c.academicYears.length > 0) {
      ayList = c.academicYears;
    } else if (c.academicYear) {
      if (c.academicYear === "ALL" || c.academicYear === "All Academic Years") {
        ayList = getBatchAcademicYears(c.batch);
      } else {
        ayList = c.academicYear.split(",").map(s => s.trim()).filter(Boolean);
      }
    }
    const headsList = Array.isArray(c.feeHeads) && c.feeHeads.length > 0
      ? c.feeHeads
      : (c.feeHead ? String(c.feeHead).split(",").map(s => s.trim()).filter(Boolean) : []);
    setConcessionForm({
      studentId: c.studentId || c.uid || "",
      studentName: c.studentName || c.name || "",
      regNo: c.regNo || c.examNumber || "",
      examNumber: c.examNumber || c.regNo || "",
      applicationNo: c.applicationNo || "",
      batch: c.batch || "",
      department: c.department || "",
      programme: c.programme || "",
      quota: c.quota || "",
      category: c.category || "",
      transportStage: c.transportStage || "",
      type: c.type || "Merit",
      amount: c.amount ? String(c.amount) : "",
      percentage: c.percentage ? String(c.percentage) : "",
      academicYears: ayList,
      academicYear: c.academicYear || c.validAcademicYear || "ALL",
      feeHeads: headsList,
      feeHead: headsList.join(", "),
      remarks: c.remarks || "",
      documentUrl: c.documentUrl || "",
      documentName: c.documentName || "",
      documentSize: c.documentSize || 0,
      documentType: c.documentType || "",
      status: c.status || "approved"
    });
    setShowConcessionModal(true);
  };

  const handleToggleConcessionStatus = async (concessionId, currentStatus) => {
    try {
      const newStatus = currentStatus === "approved" ? "rejected" : "approved";
      await updateDoc(doc(db, "fee_concessions", concessionId), {
        status: newStatus,
        updatedAt: Timestamp.now()
      });
      showToast(`Concession status updated to ${newStatus}`);
    } catch (err) {
      showToast("Error updating status: " + err.message, "error");
    }
  };

  const handleDeleteConcession = async (concessionId) => {
    if (!window.confirm("Are you sure you want to delete this concession?")) return;
    try {
      await deleteDoc(doc(db, "fee_concessions", concessionId));
      showToast("Concession deleted");
    } catch (err) {
      showToast("Error deleting concession: " + err.message, "error");
    }
  };

  const cancelReceipt = async (receiptRow, reason) => {
    try {
      const r = typeof receiptRow === "string" ? { id: receiptRow } : (receiptRow || {});
      const rNo = String(r.receiptNo || "").trim();
      const oId = String(r.orderId || r.refNo || "").trim();
      const rawId = String(r.rawRecord?.id || r.id || "").replace(/^(?:rec_|pay_|coe_ese_|coe_ecp_)/, "").trim();
      const cancelMeta = { status: "cancelled", cancelledAt: Timestamp.now(), cancelReason: reason };

      let updatedCount = 0;

      // 1. Cancel matching fee_receipts
      const recIdsToCancel = new Set();
      if (rawId && receipts.some(x => x.id === rawId)) recIdsToCancel.add(rawId);
      receipts.forEach(x => {
        if ((rNo && x.receiptNo === rNo) || (oId && x.orderId === oId)) recIdsToCancel.add(x.id);
      });
      for (const rid of recIdsToCancel) {
        await updateDoc(doc(db, "fee_receipts", rid), cancelMeta);
        updatedCount++;
      }

      // 2. Cancel matching fee_payments so the College fee head due reopens immediately
      const payIdsToCancel = new Set();
      if (rawId && payments.some(x => x.id === rawId)) payIdsToCancel.add(rawId);
      payments.forEach(x => {
        if ((rNo && x.receiptNo === rNo) || (oId && (x.orderId === oId || x.id === oId))) payIdsToCancel.add(x.id);
      });
      for (const pid of payIdsToCancel) {
        await updateDoc(doc(db, "fee_payments", pid), { status: "CANCELLED", cancelledAt: Timestamp.now(), cancelReason: reason });
        updatedCount++;
      }

      // 3. Cancel matching Exam Cell (#76983) records if applicable
      if (r.isCoe || r.accountNo === "76983" || oId.startsWith("EXAM") || rNo.startsWith("REC-ESE-") || rNo.startsWith("REC-EXAM-")) {
        const examCancelMeta = { status: "CANCELLED", paymentStatus: "Cancelled", billAttached: false, cancelledAt: Timestamp.now(), cancelReason: reason };
        for (const x of (examCellPayments || [])) {
          if ((oId && (x.orderId === oId || x.id === oId)) || (rNo && x.receiptNo === rNo)) {
            await updateDoc(doc(db, "exam_cell_payments", x.id), examCancelMeta).catch(() => {});
            updatedCount++;
          }
        }
        for (const x of (eseFeePayments || [])) {
          if ((oId && (x.orderId === oId || x.id === oId)) || (rNo && x.receiptNo === rNo)) {
            await updateDoc(doc(db, "ese_fee_payments", x.id), examCancelMeta).catch(() => {});
            updatedCount++;
          }
        }
        for (const x of (eseRegistrations || [])) {
          if ((oId && (x.orderId === oId || x.id === oId)) || (rNo && x.receiptNo === rNo)) {
            await updateDoc(doc(db, "ese_fee_registrations", x.id), examCancelMeta).catch(() => {});
            updatedCount++;
          }
        }
      }

      // 4. Cancel matching Admission Enquiry / Application Fee (enquiries collection)
      if (r.isApplicationFee || rNo.startsWith("REC-APP-") || r.enqDocId) {
        const targetEnq =
          (r.enqDocId && enquiriesList.find(e => e.id === r.enqDocId)) ||
          enquiriesList.find(e => {
            const eId = String(e.enquiryId || e.id || "").replace(/[^A-Za-z0-9]/g, "");
            return eId && rNo.includes(eId);
          });
        if (targetEnq?.id) {
          if (Array.isArray(targetEnq.payments) && targetEnq.payments.length > 0) {
            const idx = typeof r.enqPayIdx === "number"
              ? r.enqPayIdx
              : targetEnq.payments.findIndex((p, i) => {
                  const eId = String(targetEnq.enquiryId || targetEnq.id || "").replace(/[^A-Za-z0-9]/g, "");
                  const candRec = p.receiptNo || `REC-APP-${eId}-${i + 1}`;
                  return candRec === rNo;
                });
            if (idx >= 0 && targetEnq.payments[idx]) {
              const nextPayments = targetEnq.payments.map((p, i) =>
                i === idx ? { ...p, status: "cancelled", cancelledAt: Timestamp.now(), cancelReason: reason } : p
              );
              await updateDoc(doc(db, "enquiries", targetEnq.id), { payments: nextPayments });
              updatedCount++;
            }
          } else if (targetEnq.feeAmount) {
            await updateDoc(doc(db, "enquiries", targetEnq.id), {
              feeAmount: 0,
              feeStatus: "cancelled",
              cancelReason: reason,
            });
            updatedCount++;
          }
        }
      }

      showToast(updatedCount > 0 ? "Receipt & payment cancelled — fee head due reopened." : "Receipt cancelled.");
    } catch (err) {
      console.error("Error cancelling receipt:", err);
      showToast("Error cancelling receipt", "error");
    }
  };

  const handleSaveTransportStage = async () => {
    if (!transportForm.stageNo || !transportForm.location || !transportForm.fee) return;
    setSaving(true);
    try {
      const data = {
        stageNo: String(transportForm.stageNo).trim(),
        location: String(transportForm.location).trim(),
        fee: Number(transportForm.fee),
        updatedAt: Timestamp.now()
      };
      if (editTransportId) {
        await updateDoc(doc(db, "transport_stages", editTransportId), data);
        showToast("Transport stage updated");
      } else {
        await addDoc(collection(db, "transport_stages"), { ...data, createdAt: Timestamp.now() });
        showToast("Transport stage added");
      }
      setShowTransportModal(false);
      setEditTransportId(null);
      setTransportForm({ stageNo: "", location: "", fee: "" });
    } catch (err) { showToast("Error saving transport stage", "error"); }
    finally { setSaving(false); }
  };

  const filteredStudents = students.filter(s => {
    if (!studentSearch) return false;
    const q = studentSearch.toLowerCase();
    return (s.displayName || s.studentName || "").toLowerCase().includes(q) ||
      (s.regNo || "").toLowerCase().includes(q) ||
      (s.email || "").toLowerCase().includes(q) ||
      (s.examNumber || "").toLowerCase().includes(q);
  }).slice(0, 10);

  // Download Opening Dues Excel Template for selected Batch & Academic Year
  const handleDownloadOpeningDuesTemplate = () => {
    if (!selectedBatchForTemplate) {
      showToast("Please select a batch first", "error");
      return;
    }

    // Filter students belonging to this batch strictly from official Student Namelist
    // Deduplicate strictly by Register / Exam Number so NO student ever appears multiple times
    const batchMap = new Map();

    students.forEach(s => {
      const reg = String(s.regNo || s.examNumber || s.rollNo || "").trim();
      if (!reg) return;

      const studentBatch = (s.batch || s._profile_data?.batch || "").trim();
      if (!isBatchMatch(studentBatch, selectedBatchForTemplate)) return;

      const regKey = reg.toUpperCase();
      if (!batchMap.has(regKey)) {
        batchMap.set(regKey, {
          regNo: reg,
          studentName: (s.displayName || s.studentName || s.name || "").trim(),
          department: displayDept(s.department || s._profile_data?.department || ""),
          batch: selectedBatchForTemplate,
        });
      }
    });

    const batchStudents = Array.from(batchMap.values()).sort((a, b) => {
      return a.regNo.localeCompare(b.regNo, undefined, { numeric: true, sensitivity: 'base' });
    });

    const rows = [];
    const defaultAY = selectedYearForTemplate || "2024-2025";

    if (batchStudents.length > 0) {
      batchStudents.forEach(s => {
        const row = {
          "Register No": s.regNo,
          "Student Name": s.studentName,
          "Department": s.department,
          "Batch": selectedBatchForTemplate,
          "Academic Year": defaultAY,
        };
        // Initialise all configured fee head columns to 0
        activeHeadsList.forEach(h => {
          row[h] = 0;
        });
        rows.push(row);
      });
    } else {
      // Sample rows for demonstration if no student profiles are in DB yet for that batch
      const sampleRow = {
        "Register No": "2826849",
        "Student Name": "Sample Student",
        "Department": "B.E. Mechanical Engineering",
        "Batch": selectedBatchForTemplate,
        "Academic Year": defaultAY,
      };
      activeHeadsList.forEach(h => {
        sampleRow[h] = h === "Tuition Fee" ? 15000 : 0;
      });
      rows.push(sampleRow);
    }

    const ws = XLSX.utils.json_to_sheet(rows);

    // Apply clean column widths
    ws['!cols'] = [
      { wch: 18 }, // Register No
      { wch: 28 }, // Student Name
      { wch: 28 }, // Department
      { wch: 14 }, // Batch
      { wch: 16 }, // Academic Year
      ...activeHeadsList.map(() => ({ wch: 18 }))
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Opening Dues");
    XLSX.writeFile(wb, `Fee_Opening_Dues_Template_${selectedBatchForTemplate}_${defaultAY}.xlsx`);
    showToast(`Template downloaded with ${rows.length} rows for Batch ${selectedBatchForTemplate}!`);
  };

  // Upload and parse filled Excel for Opening Dues
  const handleUploadOpeningDuesExcel = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target.result);
        const wb = XLSX.read(data, { type: "array" });
        const firstSheetName = wb.SheetNames[0];
        const firstSheet = wb.Sheets[firstSheetName];
        const rawRows = XLSX.utils.sheet_to_json(firstSheet, { defval: "" });

        if (!rawRows || rawRows.length === 0) {
          showToast("Uploaded Excel file is empty", "error");
          return;
        }

        const parsedEntries = [];

        rawRows.forEach((row) => {
          // Identify Register No from variants
          const regKey = Object.keys(row).find(k => {
            const lk = k.trim().toLowerCase();
            return lk.includes("register") || lk.includes("regno") || lk.includes("reg_no") || lk.includes("reg no") || lk.includes("exam number") || lk.includes("roll");
          });
          const rawReg = String(regKey ? row[regKey] : "").trim();
          if (!rawReg || rawReg.toLowerCase().startsWith("sample_")) return;

          const matchedStudent = studentLookup.get(rawReg.toLowerCase());
          const studentName = (matchedStudent?.displayName || matchedStudent?.studentName || row["Student Name"] || row["Name"] || "Student").toString().trim();
          const dept = (matchedStudent?.department || row["Department"] || row["Dept"] || "—").toString().trim();
          const batch = (matchedStudent?.batch || row["Batch"] || selectedBatchForTemplate || "—").toString().trim();
          const prog = matchedStudent?.programme || "UG";

          // Academic Year
          const ayKey = Object.keys(row).find(k => {
            const lk = k.trim().toLowerCase();
            return lk.includes("academic") || lk.includes("year") || lk === "ay";
          });
          const academicYear = String(ayKey && row[ayKey] ? row[ayKey] : (selectedYearForTemplate || "2024-2025")).trim();

          // Check all configured Fee Heads
          activeHeadsList.forEach(headName => {
            const colKey = Object.keys(row).find(k => k.trim().toLowerCase() === headName.trim().toLowerCase());
            if (colKey) {
              const rawVal = row[colKey];
              const numVal = Number(String(rawVal).replace(/[^0-9.-]+/g, ""));
              if (!isNaN(numVal) && numVal > 0) {
                parsedEntries.push({
                  studentId: matchedStudent?.id || matchedStudent?.uid || "",
                  regNo: rawReg,
                  studentName: studentName,
                  department: dept,
                  batch: batch,
                  programme: prog,
                  academicYear: academicYear,
                  head: headName,
                  amount: numVal,
                  semester: "All",
                  isOpeningDue: true,
                  matched: Boolean(matchedStudent)
                });
              }
            }
          });
        });

        if (parsedEntries.length === 0) {
          showToast("No valid positive due amounts found in Excel", "error");
          return;
        }

        setUploadedDuesData(parsedEntries);
        setOpeningDuesTab("preview");
        showToast(`Parsed ${parsedEntries.length} opening dues for ${new Set(parsedEntries.map(e => e.regNo)).size} students!`);
      } catch (err) {
        console.error("Excel parse error:", err);
        showToast("Failed to parse Excel file", "error");
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = "";
  };

  // Confirm Save Opening Dues to Firestore
  const handleConfirmSaveOpeningDues = async () => {
    if (!uploadedDuesData || uploadedDuesData.length === 0) return;
    setDuesUploading(true);
    try {
      const chunkSize = 400;
      for (let i = 0; i < uploadedDuesData.length; i += chunkSize) {
        const chunk = uploadedDuesData.slice(i, i + chunkSize);
        const b = writeBatch(db);
        chunk.forEach(item => {
          const docId = `od_${item.regNo.replace(/[^a-zA-Z0-9]/g, '_')}_${item.academicYear.replace(/[^a-zA-Z0-9]/g, '_')}_${item.head.replace(/[^a-zA-Z0-9]/g, '_')}`;
          const docRef = doc(db, "fee_opening_dues", docId);
          b.set(docRef, {
            ...item,
            updatedAt: Timestamp.now(),
            createdAt: Timestamp.now()
          }, { merge: true });
        });
        await b.commit();
      }
      showToast(`Successfully saved ${uploadedDuesData.length} opening due records!`);
      setUploadedDuesData([]);
      setOpeningDuesTab("view");
    } catch (err) {
      console.error("Save error:", err);
      showToast("Failed to save opening dues to database", "error");
    } finally {
      setDuesUploading(false);
    }
  };

  // Delete an opening due record
  const handleDeleteOpeningDue = async (id) => {
    if (!window.confirm("Are you sure you want to delete this opening due?")) return;
    try {
      await deleteDoc(doc(db, "fee_opening_dues", id));
      showToast("Opening due deleted");
    } catch {
      showToast("Error deleting opening due", "error");
    }
  };

  // Available Programmes for Netkampus Bulk Upload
  const netkampusAvailableProgs = useMemo(() => {
    const set = new Set();
    Object.keys(PROGRAMME_DEPARTMENTS || {}).forEach(p => p && set.add(p.toUpperCase()));
    feeConfigs.forEach(f => f.programme && set.add(f.programme.toUpperCase()));
    students.forEach(s => s.programme && set.add(s.programme.toUpperCase()));
    if (set.size === 0) {
      set.add("UG");
      set.add("PG");
    }
    return Array.from(set).sort();
  }, [PROGRAMME_DEPARTMENTS, feeConfigs, students]);

  // Check if student belongs to programme strictly using user-configured programme, batch duration, and departments (NO REGEX)
  const isStudentInProgramme = useCallback((student, prog) => {
    if (!student || !prog) return false;
    const targetProg = prog.trim().toUpperCase();
    const progKey = formatProgrammeKey(prog);
    const expectedDuration = Number(durations[progKey] || durations[prog] || (targetProg === "PG" ? 2 : 4));

    // 1. Strict batch duration check if batch is available:
    const sBatch = (student.batch || student._profile_data?.batch || "").trim();
    if (sBatch) {
      const [s, e] = sBatch.split("-").map(Number);
      if (s && e && (e - s !== expectedDuration)) {
        return false; // Student batch duration does not match programme duration
      }
    }

    // 2. Department check against user-configured PROGRAMME_DEPARTMENTS
    const depts = (PROGRAMME_DEPARTMENTS[prog] || PROGRAMME_DEPARTMENTS[targetProg] || []).map(d => d.trim().toLowerCase());
    const sDept = (student.department || student._profile_data?.department || "").trim().toLowerCase();
    if (sDept && depts.length > 0) {
      return depts.some(d => d === sDept || sDept.includes(d) || d.includes(sDept));
    }

    // 3. Programme field check
    const sProg = (student.programme || student._profile_data?.programme || "").trim().toUpperCase();
    if (sProg && sProg === targetProg) return true;

    return false;
  }, [PROGRAMME_DEPARTMENTS, durations]);

  // Generic Programme Batches Resolver (strictly filtered by programme duration: UG: 4-yr, PG: 2-yr)
  const getProgrammeBatches = useCallback((prog) => {
    if (!prog) return [];
    const progKey = formatProgrammeKey(prog);
    const targetProg = prog.trim().toUpperCase();
    const expectedDuration = Number(durations[progKey] || durations[prog] || (targetProg === "PG" ? 2 : 4));
    const set = new Set();

    const isMatchingBatch = (b) => {
      if (!b) return false;
      const [s, e] = String(b).split("-").map(Number);
      if (s && e && (e - s !== expectedDuration)) return false;
      return true;
    };

    // 1. User-configured active batches from batch_status for this programme
    try {
      const active = getActiveBatches(progKey);
      if (Array.isArray(active)) {
        active.forEach(b => {
          if (b && isMatchingBatch(b.trim())) {
            set.add(b.trim());
          }
        });
      }
    } catch (_) { }

    // 2. Batches from fee configurations configured by admin for this programme
    feeConfigs.forEach(f => {
      const fProg = (f.programme || "").trim().toUpperCase();
      if (fProg === targetProg && f.batch && isMatchingBatch(f.batch.trim())) {
        set.add(f.batch.trim());
      }
    });

    // 3. Batches from enrolled students matching this programme
    students.forEach(s => {
      if (isStudentInProgramme(s, prog)) {
        const b = (s.batch || s._profile_data?.batch || "").trim();
        if (b && isMatchingBatch(b)) {
          set.add(b);
        }
      }
    });

    // 4. Batches from allAvailableBatches matching the expected duration
    if (Array.isArray(allAvailableBatches)) {
      allAvailableBatches.forEach(b => {
        if (isMatchingBatch(b)) set.add(b);
      });
    }

    // Fallback if none found, using getRecentBatches(expectedDuration)
    if (set.size === 0) {
      getRecentBatches(expectedDuration).forEach(b => set.add(b));
    }

    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [feeConfigs, students, getActiveBatches, durations, isStudentInProgramme, allAvailableBatches]);

  // Reactive Batches for Netkampus and Opening Dues
  const netkampusBatches = useMemo(() => getProgrammeBatches(netkampusProg), [getProgrammeBatches, netkampusProg]);
  const openingDuesBatches = useMemo(() => getProgrammeBatches(openingDuesProg), [getProgrammeBatches, openingDuesProg]);

  // Set default batch when programme changes for Netkampus
  useEffect(() => {
    if (netkampusBatches.length > 0) {
      if (!netkampusBatch || !netkampusBatches.includes(netkampusBatch)) {
        setNetkampusBatch(netkampusBatches[0]);
      }
    } else {
      setNetkampusBatch("");
    }
  }, [netkampusBatches, netkampusBatch]);

  // Set default batch when programme changes for Opening Dues
  useEffect(() => {
    if (openingDuesBatches.length > 0) {
      if (!selectedBatchForTemplate || !openingDuesBatches.includes(selectedBatchForTemplate)) {
        setSelectedBatchForTemplate(openingDuesBatches[0]);
      }
    } else {
      setSelectedBatchForTemplate("");
    }
  }, [openingDuesBatches, selectedBatchForTemplate]);

  // Reactive Academic Years derived from batch start year and configured programme duration for Netkampus
  const netkampusYears = useMemo(() => {
    if (!netkampusBatch) return ["2024-2025", "2025-2026"];
    const [start] = netkampusBatch.split("-").map(Number);
    const progKey = formatProgrammeKey(netkampusProg);
    const targetProg = (netkampusProg || "").trim().toUpperCase();
    const duration = Number(durations[progKey] || durations[netkampusProg] || (targetProg === "PG" ? 2 : 4));
    const years = [];
    if (start && duration) {
      for (let i = 0; i < duration; i++) {
        years.push(`${start + i}-${start + i + 1}`);
      }
    }
    return years.length ? years : ["2024-2025", "2025-2026"];
  }, [netkampusBatch, netkampusProg, durations]);

  // Reset academic year to the starting year whenever batch changes for Netkampus
  useEffect(() => {
    if (netkampusYears.length > 0) {
      if (!netkampusYear || !netkampusYears.includes(netkampusYear)) {
        setNetkampusYear(netkampusYears[0]);
      }
    } else {
      setNetkampusYear("");
    }
  }, [netkampusBatch, netkampusYears, netkampusYear]);

  // Reactive Academic Years derived from batch start year and configured programme duration for Opening Dues
  const openingDuesYears = useMemo(() => {
    if (!selectedBatchForTemplate) return ["2024-2025", "2025-2026"];
    const [start] = selectedBatchForTemplate.split("-").map(Number);
    const progKey = formatProgrammeKey(openingDuesProg);
    const targetProg = (openingDuesProg || "").trim().toUpperCase();
    const duration = Number(durations[progKey] || durations[openingDuesProg] || (targetProg === "PG" ? 2 : 4));
    const years = [];
    if (start && duration) {
      // Include immediate preceding academic year (for opening dues)
      years.push(`${start - 1}-${start}`);
      for (let i = 0; i < duration; i++) {
        years.push(`${start + i}-${start + i + 1}`);
      }
    }
    return years.length ? years : ["2024-2025", "2025-2026"];
  }, [selectedBatchForTemplate, openingDuesProg, durations]);

  // Set default academic year when batch or years change for Opening Dues
  useEffect(() => {
    if (openingDuesYears.length > 0) {
      if (!selectedYearForTemplate || !openingDuesYears.includes(selectedYearForTemplate)) {
        setSelectedYearForTemplate(openingDuesYears[0]);
      }
    } else {
      setSelectedYearForTemplate("");
    }
  }, [selectedBatchForTemplate, openingDuesYears, selectedYearForTemplate]);

  // Configured Fee Heads for the selected Programme, Batch & Academic Year
  const netkampusTemplateHeads = useMemo(() => {
    const configuredHeads = [];
    feeConfigs.forEach(f => {
      const pMatch = !netkampusProg || (f.programme || "").toUpperCase() === netkampusProg.toUpperCase();
      const bMatch = !netkampusBatch || isBatchMatch(f.batch, netkampusBatch);
      const yMatch = !netkampusYear || f.academicYear === netkampusYear;
      if (pMatch && bMatch && yMatch && f.head) {
        const hName = (f.head.name || f.head).toString().trim();
        if (hName && !configuredHeads.includes(hName)) {
          configuredHeads.push(hName);
        }
      }
    });

    if (configuredHeads.length > 0) return configuredHeads;

    return activeHeadsList.length > 0
      ? activeHeadsList
      : ["Tuition Fee", "Development Fee", "Other Fee", "Admission Fee", "Caution Deposit", "Hostel Fee", "Transport Fee"];
  }, [netkampusProg, netkampusBatch, netkampusYear, feeConfigs, activeHeadsList]);

  // Filtered enrolled students for the chosen Programme & Batch
  const netkampusEnrolledStudents = useMemo(() => {
    if (!netkampusBatch) return [];
    const batchMap = new Map();

    students.forEach(s => {
      const reg = String(s.regNo || s.examNumber || s.rollNo || "").trim();
      if (!reg) return;

      const studentBatch = (s.batch || s._profile_data?.batch || "").trim();
      if (!isBatchMatch(studentBatch, netkampusBatch)) return;
      if (!isStudentInProgramme(s, netkampusProg)) return;

      const regKey = reg.toUpperCase();
      if (!batchMap.has(regKey)) {
        batchMap.set(regKey, {
          regNo: reg,
          studentName: (s.displayName || s.studentName || s.name || "").trim(),
          department: displayDept(s.department || s._profile_data?.department || ""),
          batch: netkampusBatch,
          academicYear: netkampusYear || "2024-2025",
        });
      }
    });

    return Array.from(batchMap.values()).sort((a, b) =>
      a.regNo.localeCompare(b.regNo, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [students, netkampusProg, netkampusBatch, netkampusYear, isStudentInProgramme]);

  // Download Bulk Netkampus Fee Upload Template pre-filled with students
  const handleDownloadNetkampusTemplate = () => {
    if (!netkampusBatch) {
      showToast("Please select a batch first", "error");
      return;
    }
    const ay = netkampusYear || (netkampusYears[0] || "2024-2025");
    const rows = [];
    const todayStr = new Date().toISOString().split("T")[0];

    if (netkampusEnrolledStudents.length > 0) {
      netkampusEnrolledStudents.forEach(s => {
        const row = {
          "Register No": s.regNo,
          "Student Name": s.studentName,
          "Department": s.department,
          "Batch": s.batch,
          "Academic Year": ay,
        };
        netkampusTemplateHeads.forEach(h => {
          row[h] = 0;
        });
        row["Date of Transaction"] = todayStr;
        row["Transaction ID"] = "";
        row["Payment Mode"] = "Settled by Netkampus";
        row["Remarks"] = "";
        rows.push(row);
      });
    } else {
      const sampleRow = {
        "Register No": "2026001",
        "Student Name": "Sample Student",
        "Department": (netkampusProg || "").toUpperCase() === "PG" ? "M.B.A." : "B.E. Mechanical Engineering",
        "Batch": netkampusBatch,
        "Academic Year": ay,
      };
      netkampusTemplateHeads.forEach(h => {
        sampleRow[h] = h === "Tuition Fee" ? 25000 : 0;
      });
      sampleRow["Date of Transaction"] = todayStr;
      sampleRow["Transaction ID"] = "UPI4281902482";
      sampleRow["Payment Mode"] = "Settled by Netkampus";
      sampleRow["Remarks"] = "Paid prior via Netkampus";
      rows.push(sampleRow);
    }

    const ws = XLSX.utils.json_to_sheet(rows);

    ws['!cols'] = [
      { wch: 18 },
      { wch: 28 },
      { wch: 28 },
      { wch: 14 },
      { wch: 16 },
      ...netkampusTemplateHeads.map(() => ({ wch: 18 })),
      { wch: 20 },
      { wch: 22 },
      { wch: 24 },
      { wch: 26 },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Netkampus Payments");
    XLSX.writeFile(wb, `Bulk_Fee_Upload_Netkampus_${netkampusProg}_${netkampusBatch}_${ay}.xlsx`);
    showToast(`Template downloaded with ${rows.length} students for ${netkampusProg} Batch ${netkampusBatch} (${ay})!`);
  };

  // Upload and parse filled Netkampus Excel
  const handleUploadNetkampusExcel = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target.result);
        const wb = XLSX.read(data, { type: "array" });
        const firstSheet = wb.Sheets[wb.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json(firstSheet, { defval: "" });

        if (!rawRows || rawRows.length === 0) {
          showToast("Uploaded Excel file is empty", "error");
          return;
        }

        const parsedEntries = [];

        rawRows.forEach((row) => {
          const regKey = Object.keys(row).find(k => {
            const lk = k.trim().toLowerCase();
            return lk.includes("register") || lk.includes("regno") || lk.includes("reg_no") || lk.includes("reg no") || lk.includes("exam number") || lk.includes("roll");
          });
          const rawReg = String(regKey ? row[regKey] : "").trim();
          if (!rawReg || rawReg.toLowerCase().startsWith("sample_")) return;

          const matchedStudent = studentLookup.get(rawReg.toLowerCase());
          const studentName = (matchedStudent?.displayName || matchedStudent?.studentName || row["Student Name"] || row["Name"] || "Student").toString().trim();
          const dept = (matchedStudent?.department || row["Department"] || row["Dept"] || "—").toString().trim();
          const batch = (matchedStudent?.batch || row["Batch"] || netkampusBatch || "—").toString().trim();
          const prog = matchedStudent?.programme || netkampusProg || "UG";

          const ayKey = Object.keys(row).find(k => {
            const lk = k.trim().toLowerCase();
            return lk.includes("academic") || lk.includes("year") || lk === "ay";
          });
          const academicYear = String(ayKey && row[ayKey] ? row[ayKey] : (netkampusYear || "2024-2025")).trim();

          const dateKey = Object.keys(row).find(k => {
            const lk = k.trim().toLowerCase();
            return lk.includes("date") || lk.includes("transaction date") || lk.includes("txn date") || lk.includes("paid date");
          });
          let txnDate = new Date();
          if (dateKey && row[dateKey]) {
            const rawD = row[dateKey];
            if (typeof rawD === "number") {
              txnDate = new Date(Math.round((rawD - 25569) * 86400 * 1000));
            } else {
              const dParsed = new Date(rawD);
              if (!isNaN(dParsed.getTime())) txnDate = dParsed;
            }
          }

          const txnKey = Object.keys(row).find(k => {
            const lk = k.trim().toLowerCase();
            return lk.includes("transaction id") || lk.includes("txn id") || lk.includes("txn") || lk.includes("utr") || lk.includes("ref");
          });
          const rawTxnId = String(txnKey && row[txnKey] ? row[txnKey] : "").trim();

          const remKey = Object.keys(row).find(k => k.trim().toLowerCase().includes("remark"));
          const rowRemarks = String(remKey && row[remKey] ? row[remKey] : "").trim();

          const modeKey = Object.keys(row).find(k => k.trim().toLowerCase().includes("mode"));
          const rowMode = String(modeKey && row[modeKey] ? row[modeKey] : "Settled by Netkampus").trim();

          const nonHeadKeys = new Set(["register no", "reg no", "regno", "student name", "name", "department", "dept", "batch", "academic year", "ay", "date of transaction", "transaction id", "txn id", "payment mode", "mode", "remarks", "remark"]);

          Object.keys(row).forEach(colKey => {
            const colLower = colKey.trim().toLowerCase();
            if (nonHeadKeys.has(colLower)) return;
            if (colLower.includes("register") || colLower.includes("date") || colLower.includes("transaction") || colLower.includes("mode") || colLower.includes("remark") || colLower.includes("department") || colLower.includes("batch")) return;

            const rawVal = row[colKey];
            const numVal = Number(String(rawVal).replace(/[^0-9.-]+/g, ""));
            if (!isNaN(numVal) && numVal > 0) {
              const headName = colKey.trim();
              const uniqueTxnId = rawTxnId || `NETKAMPUS-${rawReg}-${headName.replace(/[^a-zA-Z0-9]/g, '')}`;

              parsedEntries.push({
                studentId: matchedStudent?.id || matchedStudent?.uid || `legacy_${rawReg}`,
                uid: matchedStudent?.uid || matchedStudent?.id || "",
                regNo: rawReg,
                examNumber: rawReg,
                studentName,
                department: dept,
                batch,
                programme: prog,
                academicYear,
                head: headName,
                amount: numVal,
                chargedAmount: numVal,
                dateOfTransaction: txnDate,
                transactionId: uniqueTxnId,
                mode: rowMode || "Settled by Netkampus",
                remarks: rowRemarks || `Settled via Netkampus (${headName})`,
                matched: Boolean(matchedStudent)
              });
            }
          });
        });

        if (parsedEntries.length === 0) {
          showToast("No valid positive payment amounts found in Excel", "error");
          return;
        }

        setUploadedNetkampusData(parsedEntries);
        setNetkampusTab("preview");
        const uniqueStudents = new Set(parsedEntries.map(e => e.regNo)).size;
        const totalAmount = parsedEntries.reduce((s, e) => s + e.amount, 0);
        showToast(`Parsed ${parsedEntries.length} fee settlements for ${uniqueStudents} students totaling ₹${totalAmount.toLocaleString()}!`);
      } catch (err) {
        console.error("Excel parse error:", err);
        showToast("Failed to parse Excel file", "error");
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = "";
  };

  // Confirm Save Netkampus Payments to Firestore
  const handleConfirmSaveNetkampus = async () => {
    if (!uploadedNetkampusData || uploadedNetkampusData.length === 0) return;
    setNetkampusUploading(true);
    try {
      const chunkSize = 400;
      for (let i = 0; i < uploadedNetkampusData.length; i += chunkSize) {
        const chunk = uploadedNetkampusData.slice(i, i + chunkSize);
        const b = writeBatch(db);

        chunk.forEach(item => {
          const cleanReg = item.regNo.replace(/[^a-zA-Z0-9]/g, '_');
          const cleanAY = item.academicYear.replace(/[^a-zA-Z0-9]/g, '_');
          const cleanHead = item.head.replace(/[^a-zA-Z0-9]/g, '_');
          const cleanTxn = String(item.transactionId || "").replace(/[^a-zA-Z0-9]/g, '_').slice(-16);
          const docId = `nk_${cleanReg}_${cleanAY}_${cleanHead}_${cleanTxn}`;

          const docRef = doc(db, "fee_payments", docId);
          b.set(docRef, {
            studentId: item.studentId,
            uid: item.uid || item.studentId,
            regNo: item.regNo,
            examNumber: item.examNumber,
            studentName: item.studentName,
            department: item.department,
            batch: item.batch,
            programme: item.programme,
            amount: Number(item.amount),
            chargedAmount: Number(item.amount),
            status: "SUCCESS",
            mode: item.mode || "Settled by Netkampus",
            rawMode: "netkampus",
            feeHead: item.head,
            academicYear: item.academicYear,
            semester: "All",
            remarks: item.remarks || "Settled by Netkampus (Prior ERP / Direct Payment)",
            refNo: item.transactionId,
            orderId: item.transactionId,
            transactionId: item.transactionId,
            isLegacySettlement: true,
            settlementSource: "Netkampus",
            paymentDate: item.dateOfTransaction,
            createdAt: Timestamp.now(),
            receiptNo: null // NO ERP bill generated for prior legacy settlements!
          }, { merge: true });
        });

        await b.commit();
      }

      const totalAmt = uploadedNetkampusData.reduce((s, e) => s + e.amount, 0);
      showToast(`Successfully saved ${uploadedNetkampusData.length} Netkampus fee payments totaling ₹${totalAmt.toLocaleString()}! Student dues are now reduced.`);
      setUploadedNetkampusData([]);
      setNetkampusTab("view");
    } catch (err) {
      console.error("Save Netkampus error:", err);
      showToast("Failed to save Netkampus payments to database", "error");
    } finally {
      setNetkampusUploading(false);
    }
  };

  // Delete a Netkampus payment record
  const handleDeleteNetkampusSettlement = async (id) => {
    if (!window.confirm("Are you sure you want to delete this Netkampus settlement? The student's due will increase accordingly.")) return;
    try {
      await deleteDoc(doc(db, "fee_payments", id));
      showToast("Netkampus settlement record deleted");
    } catch (err) {
      console.error("Delete error:", err);
      showToast("Error deleting settlement record", "error");
    }
  };

  // Filtered Netkampus settlements for Tab 3 View
  const netkampusSettlements = useMemo(() => {
    return payments.filter(p =>
      p.isLegacySettlement ||
      p.settlementSource === "Netkampus" ||
      (p.mode || "").toLowerCase().includes("netkampus") ||
      (p.remarks || "").toLowerCase().includes("netkampus")
    );
  }, [payments]);

  const studentFeeDetails = useMemo(() => {
    if (!selectedStudent) return null;
    const prog = selectedStudent.programme || '';
    const dept = selectedStudent.department || '';
    const batch = selectedStudent.batch || '';
    const sDept = getCanonicalDept(dept);

    // 1. Filter configs based on programme, department, batch AND quota/seatCategory AND studentCategory
    const matchedFees = feeConfigs.filter(f => {
      const isProg = isProgMatch(f.programme, prog);
      const isDept = !f.department || f.department.toLowerCase() === "all" || isDeptMatchRegistry(f.department, sDept);
      const batchMatch = !f.batch || f.batch.toLowerCase() === "all" || isBatchMatch(f.batch, batch);
      const isQuota = isQuotaApplicable(f.quota, selectedStudentQuota);
      const isCategory = isCategoryApplicable(f.studentCategory, selectedStudentCategory);

      return isProg && isDept && batchMatch && isQuota && isCategory;
    });

    const configMap = new Map();
    matchedFees.forEach((c) => {
      const key = `${c.academicYear || ''}_${c.semester || ''}_${normHead(c.head)}`;
      const existing = configMap.get(key);
      if (!existing) {
        configMap.set(key, c);
      } else {
        const existingMatchesExact = isQuotaMatchExact(existing.quota, selectedStudentQuota);
        const currentMatchesExact = isQuotaMatchExact(c.quota, selectedStudentQuota);

        if (currentMatchesExact && !existingMatchesExact) {
          configMap.set(key, c);
        } else if (!existingMatchesExact && (!existing.quota || existing.quota.trim().toLowerCase() === 'all')) {
          const currentHasQuota = Boolean(c.quota && c.quota.trim().toLowerCase() !== 'all');
          if (currentHasQuota) {
            configMap.set(key, c);
          }
        }
      }
    });

    const fees = Array.from(configMap.values());

    // Transport fee: match the student's transport stage to a configured stage
    if (selectedStudentStage && transportStages.length) {
      const stageMatch = transportStages.find(t => String(t.stageNo).trim() === String(selectedStudentStage).trim() || String(t.stageName || t.name).toLowerCase().trim() === String(selectedStudentStage).toLowerCase().trim());
      if (stageMatch && Number(stageMatch.fee || stageMatch.amount)) {
        fees.push({
          id: `transport_${stageMatch.id}`,
          head: "Transport Fee",
          academicYear: "—",
          semester: "All",
          amount: Number(stageMatch.fee || stageMatch.amount),
          _transport: true
        });
      }
    }

    // Previous Academic Year Opening Dues / Arrears for selected student
    const studentOpeningDues = openingDues.filter(od => {
      const odReg = (od.regNo || "").trim().toLowerCase();
      const sReg = (selectedStudent.regNo || selectedStudent.examNumber || "").trim().toLowerCase();
      const matchesStudent =
        (selectedStudent.id && (od.studentId === selectedStudent.id || od.uid === selectedStudent.id)) ||
        (sReg && odReg && odReg === sReg);
      return matchesStudent && Number(od.amount) > 0;
    });

    studentOpeningDues.forEach(od => {
      fees.push({
        id: od.id || `od_${od.regNo}_${od.head}_${od.academicYear}`,
        head: od.head,
        academicYear: od.academicYear || "Previous AY",
        semester: od.semester || "All",
        amount: Number(od.amount) || 0,
        isOpeningDue: true,
        openingDueId: od.id
      });
    });

    const matchesStudent = (p) => matchesStudentRecord(selectedStudent, p);

    // Unified payment list: combine fee_payments and fee_receipts without double counting
    const unifiedStudentPayments = [];
    const seenTxnIds = new Set();

    const getTxnIdentifiers = (record) => {
      const keys = [];
      if (record.id) keys.push(`id_${String(record.id).trim().toLowerCase()}`);
      if (record.orderId) keys.push(`ord_${String(record.orderId).trim().toLowerCase()}`);
      if (record.hdfcOrderId) keys.push(`hdfc_${String(record.hdfcOrderId).trim().toLowerCase()}`);
      if (record.refNo) keys.push(`ref_${String(record.refNo).trim().toLowerCase()}`);
      // Only fall back to receiptNo when no orderId/hdfcOrderId exists, so distinct orders with colliding receiptNos never hide each other
      if (!record.orderId && !record.hdfcOrderId && record.receiptNo) {
        keys.push(`rec_${String(record.receiptNo).trim().toLowerCase()}`);
      }
      const rrn = record.gatewayResponse?.rrn || record.rrn;
      if (rrn) keys.push(`rrn_${String(rrn).trim().toLowerCase()}`);
      return keys;
    };

    // 1. Process verified payments from fee_payments
    const successfulPayments = payments.filter(p => matchesStudent(p) && isSuccessfulPayment(p));
    const parentOrderIds = new Set(
      successfulPayments.filter(p => p.parentOrderId).map(p => String(p.parentOrderId).trim().toLowerCase())
    );

    successfulPayments.forEach(p => {
      // If this record is a child allocation, skip it if the parent order is present
      if (p.parentOrderId && parentOrderIds.has(String(p.parentOrderId).trim().toLowerCase())) {
        return;
      }

      let payRecord = { ...p };

      // Generic anomaly check: Composite fee head without allocations when another genuine multi-head payment exists
      const hasComposite = String(payRecord.feeHead || "").includes(" + ");
      const hasNoAllocs = !Array.isArray(payRecord.allocations) || payRecord.allocations.length === 0;
      if (hasComposite && hasNoAllocs) {
        const genuineMultiPayment = successfulPayments.find(other =>
          other.id !== payRecord.id &&
          Array.isArray(other.allocations) &&
          other.allocations.length > 1
        );
        if (genuineMultiPayment) {
          const coveredHeads = new Set((genuineMultiPayment.allocations || []).map(a => normHead(a.feeHead || a.head)));
          const uncoveredFees = fees.filter(f => !coveredHeads.has(normHead(f.head)));
          if (uncoveredFees.length === 1) {
            const targetFee = uncoveredFees[0];
            payRecord.feeHead = targetFee.head;
            payRecord.amount = Number(targetFee.amount || 0);
            payRecord.chargedAmount = Number(targetFee.amount || 0);
            payRecord.semester = targetFee.semester || payRecord.semester || "All";
            payRecord.academicYear = targetFee.academicYear || payRecord.academicYear || "2026-2027";
            payRecord.items = [{ head: targetFee.head, amount: Number(targetFee.amount || 0), semester: targetFee.semester || "All", academicYear: targetFee.academicYear || "2026-2027" }];
          }
        }
      }

      const allocs = (Array.isArray(payRecord.allocations) && payRecord.allocations.length > 0)
        ? payRecord.allocations
        : (Array.isArray(payRecord.items) && payRecord.items.length > 1)
          ? payRecord.items
          : null;
      if (allocs && allocs.length > 1) {
        const allocTotal = allocs.reduce((sum, a) => sum + Number(a.allocatedAmount || a.amount || 0), 0);
        if (allocTotal > 0) {
          payRecord.amount = allocTotal;
          payRecord.chargedAmount = allocTotal;
        }
        payRecord.feeHead = allocs.map(a => a.feeHead || a.head).filter(Boolean).join(" + ");
        payRecord.items = allocs.map(a => ({
          head: a.feeHead || a.head,
          amount: Number(a.allocatedAmount || a.amount || 0),
          academicYear: a.academicYear || payRecord.academicYear,
          semester: a.semester || payRecord.semester || "All"
        }));
        payRecord.allocations = allocs;
      }

      const ids = getTxnIdentifiers(payRecord);
      const isDupe = ids.some(id => seenTxnIds.has(id));
      if (!isDupe) {
        ids.forEach(id => seenTxnIds.add(id));
        unifiedStudentPayments.push(payRecord);
      }
    });

    // 2. Process matched active receipts from fee_receipts
    const matchedReceipts = (receipts || []).filter(r => matchesStudent(r) && String(r.status || "").toLowerCase() !== "cancelled");
    matchedReceipts.forEach(r => {
      const rIds = getTxnIdentifiers(r);
      const existingPayment = unifiedStudentPayments.find(p => {
        const pIds = getTxnIdentifiers(p);
        if (pIds.some(id => rIds.includes(id))) return true;
        // Same student, exact same feeHead, and exact same amount
        const pAmt = Number(p.chargedAmount || p.amount || 0);
        const rAmt = Number(r.chargedAmount || r.amount || 0);
        if (pAmt > 0 && pAmt === rAmt && normHead(p.feeHead) === normHead(r.feeHead || r.items?.[0]?.head)) {
          return true;
        }
        return false;
      });

      if (existingPayment) {
        // Enrich existing payment with receipt metadata — DO NOT duplicate payment!
        if (!existingPayment.receiptNo && r.receiptNo) {
          existingPayment.receiptNo = r.receiptNo;
        }
        const rAmt = Number(r.amount || 0);
        if (rAmt > Number(existingPayment.amount || 0)) {
          existingPayment.amount = rAmt;
          existingPayment.chargedAmount = rAmt;
        }
        if (Array.isArray(r.items) && r.items.length > 0 && (!existingPayment.items || existingPayment.items.length < r.items.length)) {
          existingPayment.items = r.items;
          existingPayment.feeHead = r.items.map(it => it.head).filter(Boolean).join(" + ");
        }
        existingPayment.receiptDoc = r;
        existingPayment.receiptId = r.id;
        rIds.forEach(id => seenTxnIds.add(id));
      } else {
        const isDupe = rIds.some(id => seenTxnIds.has(id));
        if (!isDupe) {
          rIds.forEach(id => seenTxnIds.add(id));
          unifiedStudentPayments.push({ ...r });
        }
      }
    });

    const studentPayments = unifiedStudentPayments;

    // Filter pending payments, automatically omitting orphaned pending records where a matching SUCCESS payment exists
    const pendingStudentPayments = payments.filter(p => {
      if (!matchesStudent(p)) return false;
      const st = String(p.status || "").toUpperCase().trim();
      const hst = String(p.hdfcStatus || "").toUpperCase().trim();
      if (st === "NEW" || hst === "NEW" || st === "CANCELLED" || st === "ABANDONED" || st === "EXPIRED") return false;
      if (st !== "PENDING" && st !== "STARTED" && st !== "AUTHORIZING") return false;

      const pAmt = Number(p.amount || p.chargedAmount || 0);
      const pHead = normHead(p.feeHead || p.allocations?.[0]?.feeHead);
      const isAlreadyPaid = studentPayments.some(sp => {
        const spAmt = Number(sp.amount || sp.chargedAmount || 0);
        const spHead = normHead(sp.feeHead || sp.allocations?.[0]?.feeHead);
        return spAmt === pAmt && spHead === pHead;
      });
      if (isAlreadyPaid) return false;

      return true;
    });

    const examCellHistoryItems = [];
    const seenExamOrderIds = new Set();
    const pushExamHistory = (rec, defaultHead) => {
      if (!matchesStudent(rec)) return;
      const st = String(rec.paymentStatus || rec.status || rec.hdfcStatus || "").toLowerCase();
      const isPaid = ["paid", "success", "successful", "charged", "completed"].includes(st) || rec.billAttached === true || Boolean(rec.receiptNo);
      if (!isPaid) return;
      const amt = Number(rec.feeAmount || rec.amount || rec.chargedAmount || 0);
      if (amt <= 0) return;
      const oid = String(rec.orderId || rec.id || "").trim().toLowerCase();
      if (oid && seenExamOrderIds.has(oid)) return;
      if (oid) seenExamOrderIds.add(oid);
      examCellHistoryItems.push({
        ...rec,
        amount: amt,
        feeHead: rec.category || rec.feeHead || defaultHead,
        accountNo: "76983",
        isCoe: true,
        receiptNo: rec.receiptNo || (rec.orderId ? `REC-ESE-${rec.orderId}` : `REC-EXAM-${rec.id}`),
      });
    };
    (examCellPayments || []).forEach(p => pushExamHistory(p, "Exam Cell Fee"));
    (eseFeePayments || []).forEach(p => pushExamHistory(p, "ESE Exam Fee"));
    (eseRegistrations || []).forEach(p => pushExamHistory(p, "ESE Exam Fee"));

    const allStudentPayments = [...studentPayments, ...appPayments].sort((a, b) => {
      const getTS = (p) => {
        const isGw = p.isOnline || (p.mode || "").toLowerCase().includes("gateway") || Boolean(p.hdfcOrderId);
        return (isGw && p.createdAt) ? p.createdAt : (p.paymentDate || p.createdAt || p.verifiedAt || 0);
      };
      const da = getTS(a).toDate ? getTS(a).toDate() : new Date(getTS(a));
      const dbVal = getTS(b).toDate ? getTS(b).toDate() : new Date(getTS(b));
      return dbVal - da;
    });

    examCellHistoryItems.sort((a, b) => {
      const getTS = (p) => p.paidAt || p.paymentDate || p.createdAt || p.verifiedAt || 0;
      const da = getTS(a).toDate ? getTS(a).toDate() : new Date(getTS(a));
      const dbVal = getTS(b).toDate ? getTS(b).toDate() : new Date(getTS(b));
      return dbVal - da;
    });

    // Active Academic Year determination
    const activeAy = semesterConfigs.find(s => s.status === "active")?.academicYear || "2026-2027";
    const activeAYStart = parseYearStart(activeAy);

    // Current Academic Year fee configs (up to active AY, matching FeeDashboard and FeeControl!)
    const currentYearFeesList = fees.filter(f => {
      if (activeAYStart > 0 && f.academicYear && f.academicYear !== "—" && f.academicYear !== "Previous AY") {
        const yStart = parseYearStart(f.academicYear);
        if (yStart > activeAYStart) return false;
      }
      return true;
    });

    const currentFees = currentYearFeesList.reduce((s, f) => s + (f.amount || 0), 0);
    const totalFees = fees.reduce((s, f) => s + (f.amount || 0), 0);
    const totalPaid = allStudentPayments.reduce((s, p) => s + (p.chargedAmount || p.amount || 0), 0);

    // Concessions for selected student
    const studentConcessions = concessions.filter(c => {
      const cReg = (c.regNo || c.studentRegNo || c.examNumber || c.applicationNo || "").trim().toLowerCase();
      const sReg = (selectedStudent.regNo || selectedStudent.examNumber || selectedStudent.rollNo || "").trim().toLowerCase();
      const sApp = (selectedStudent.applicationNo || selectedStudent.enquiryId || "").trim().toLowerCase();
      const sUid = (selectedStudent.uid || selectedStudent.id || "").trim().toLowerCase();
      const cUid = (c.studentId || c.uid || "").trim().toLowerCase();
      const sName = (selectedStudent.displayName || selectedStudent.studentName || selectedStudent.name || "").trim().toLowerCase();
      const cName = (c.studentName || c.name || "").trim().toLowerCase();

      const matchReg = (cReg && sReg && cReg === sReg) || (cReg && sApp && cReg === sApp);
      const matchId = (cUid && sUid && cUid === sUid);
      const matchName = (cName && sName && cName === sName);

      const isStatusOk = c.status === "approved" || !c.status;
      return (matchReg || matchId || matchName) && isStatusOk;
    });

    // Concessions strictly applicable to active term (activeAy)
    const activeTermConcessions = studentConcessions.filter(c => isConcessionApplicableToYear(c, activeAy));
    const activeTermConcessionAmount = activeTermConcessions.reduce((s, c) => s + Number(c.amount || 0), 0);

    // Concessions applicable across configured fees (overall balance)
    const overallApplicableConcessions = studentConcessions.filter(c => {
      return fees.some(f => isConcessionApplicableToYear(c, f.academicYear));
    });
    const totalConcessions = (overallApplicableConcessions.length ? overallApplicableConcessions : studentConcessions).reduce((s, c) => s + Number(c.amount || 0), 0);

    const currentOutstanding = Math.max(0, currentFees - totalPaid - activeTermConcessionAmount);
    const totalOutstanding = Math.max(0, totalFees - totalPaid - totalConcessions);

    // Each portal payment reduces exactly ONE config (year-tagged → that year,
    // untagged legacy → oldest due first). Shared allocator keeps office & portal consistent.
    const paidByConfigId = computePaidByConfig({
      configs: fees,
      portalPayments: studentPayments.filter((p) => isSuccessfulPayment(p)),
      appPayments: appPayments.filter((p) => isSuccessfulPayment(p)),
    });

    const paidForHead = (cfg) => paidByConfigId.get(cfg.id) || 0;

    // Calculate individual paid amount head-wise
    const headBreakdown = fees.map(f => {
      const pfh = paidForHead(f);
      return {
        id: f.id,
        head: f.head,
        academicYear: f.academicYear || '—',
        semester: f.semester || 'All',
        amount: f.amount || 0,
        paid: pfh,
        concession: 0,
        due: Math.max(0, (f.amount || 0) - pfh),
        isOpeningDue: Boolean(f.isOpeningDue)
      };
    });

    // Deduct approved concessions from matching fee head rows (supports both head-scoped and legacy all-head concessions)
    studentConcessions.forEach(c => {
      let rem = Number(c.amount || 0);
      if (rem <= 0) return;
      const cHeads = Array.isArray(c.feeHeads) && c.feeHeads.length > 0
        ? c.feeHeads.map(h => normHead(h))
        : (c.feeHead ? String(c.feeHead).split(",").map(s => normHead(s)).filter(Boolean) : []);

      headBreakdown.forEach(row => {
        if (rem <= 0 || row.due <= 0) return;
        const yearMatches = isConcessionApplicableToYear(c, row.academicYear);
        const headMatches = cHeads.length === 0 || cHeads.includes(normHead(row.head));
        if (yearMatches && headMatches) {
          const applyAmt = Math.min(rem, row.due);
          row.concession += applyAmt;
          row.due = Math.max(0, row.due - applyAmt);
          rem -= applyAmt;
        }
      });
    });

    const sortedBreakdown = [...headBreakdown].sort((a, b) => {
      const yr = (a.academicYear || '').localeCompare(b.academicYear || '');
      if (yr) return yr;
      const semA = a.semester || 'All';
      const semB = b.semester || 'All';
      return semA.localeCompare(semB);
    });

    return {
      fees,
      studentPayments,
      appPayments,
      allStudentPayments,
      examCellHistoryItems,
      activeAy,
      currentFees,
      currentOutstanding,
      totalFees,
      totalPaid,
      totalConcessions,
      studentConcessions,
      outstanding: currentOutstanding,
      totalOutstanding,
      pendingStudentPayments,
      headBreakdown: sortedBreakdown
    };
  }, [selectedStudent, selectedStudentQuota, selectedStudentCategory, selectedStudentStage, transportStages, feeConfigs, payments, receipts, appPayments, openingDues, semesterConfigs, concessions, examCellPayments, eseFeePayments, eseRegistrations]);

  const examCellFeeDetails = useMemo(() => {
    if (!selectedStudent) return null;
    const cleanReg = String(selectedStudent.regNo || selectedStudent.examNumber || "").trim().toLowerCase();
    const sUid = String(selectedStudent.id || selectedStudent.uid || "").trim().toLowerCase();
    const sEmail = String(selectedStudent.email || "").trim().toLowerCase();

    const matchesStu = (rec) => {
      if (!rec) return false;
      const rReg = String(rec.regNo || rec.studentRegNo || rec.registerNumber || rec.examNumber || "").trim().toLowerCase();
      const rUid = String(rec.studentUid || rec.uid || rec.userId || rec.studentId || "").trim().toLowerCase();
      const rEmail = String(rec.email || rec.studentEmail || "").trim().toLowerCase();
      const rId = String(rec.id || "").toLowerCase();
      return (
        (cleanReg && (rReg === cleanReg || rId.endsWith(cleanReg))) ||
        (sUid && (rUid === sUid || rId.includes(sUid))) ||
        (sEmail && rEmail === sEmail)
      );
    };

    const isPaidRec = (rec) => {
      const st = String(rec.paymentStatus || rec.status || rec.hdfcStatus || "").toLowerCase();
      return ["paid", "success", "successful", "charged", "completed"].includes(st) || rec.billAttached === true || Boolean(rec.receiptNo) || Boolean(rec.paidAt);
    };

    const items = [];

    // 1. ESE Exam Fee allocation from ese_student_fees
    let allocatedEseFee = null;
    let eseDoc = null;
    for (const d of (eseStudentFees || [])) {
      const feesMap = d.fees || {};
      for (const [k, v] of Object.entries(feesMap)) {
        if (cleanReg && String(k).trim().toLowerCase() === cleanReg && v !== undefined && v !== null && v !== "") {
          allocatedEseFee = Number(v);
          eseDoc = d;
          break;
        }
      }
      if (allocatedEseFee !== null) break;
      if (Array.isArray(d.students)) {
        const entry = d.students.find(st => cleanReg && String(st.reg || st.regNo || "").trim().toLowerCase() === cleanReg);
        if (entry && entry.fee !== undefined && entry.fee !== null && entry.fee !== "") {
          allocatedEseFee = Number(entry.fee);
          eseDoc = d;
          break;
        }
      }
    }

    // Paid ESE Exam Fee records
    const esePaidMap = new Map();
    [...(eseRegistrations || []), ...(eseFeePayments || []), ...(examCellPayments || []).filter(p => (p.category || p.feeHead || "").toLowerCase().includes("ese"))].forEach(rec => {
      if (!matchesStu(rec) || !isPaidRec(rec)) return;
      const amt = Number(rec.feeAmount || rec.amount || rec.chargedAmount || 0);
      if (amt <= 0) return;
      const key = String(rec.orderId || rec.receiptNo || rec.id).toLowerCase();
      if (!esePaidMap.has(key)) esePaidMap.set(key, amt);
    });
    const esePaidTotal = Array.from(esePaidMap.values()).reduce((s, v) => s + v, 0);

    if (allocatedEseFee !== null || esePaidTotal > 0) {
      const grossAmt = allocatedEseFee !== null ? allocatedEseFee : esePaidTotal;
      items.push({
        id: "ese_exam_fee",
        category: "ESE Exam Fee",
        academicYear: eseDoc?.academicYear || "2026-2027",
        semester: eseDoc?.examName || eseDoc?.semester || "ESE",
        examId: eseDoc?.examId || "",
        amount: grossAmt,
        paid: Math.min(grossAmt, esePaidTotal),
        due: Math.max(0, grossAmt - esePaidTotal),
      });
    }

    // 2. Photocopy, Revaluation & Review Applications
    const pushAppRows = (apps, categoryName, defaultUnitFee) => {
      (apps || []).forEach(app => {
        if (!matchesStu(app)) return;
        const amt = Number(app.feeAmount || app.amount || ((app.subjectCount || app.subjects?.length || 1) * defaultUnitFee));
        if (amt <= 0) return;
        const paid = isPaidRec(app) ? amt : 0;
        items.push({
          id: `${categoryName}_${app.id}`,
          appId: app.id,
          category: categoryName,
          academicYear: app.academicYear || "2026-2027",
          semester: `${app.subjectCount || app.subjects?.length || 1} Subj`,
          amount: amt,
          paid,
          due: Math.max(0, amt - paid),
        });
      });
    };
    pushAppRows(photocopyApps, "Photocopy Fee", 350);
    pushAppRows(revaluationApps, "Revaluation Fee", 450);
    pushAppRows(reviewApps, "Review Fee", 3000);

    // 3. Any other paid Exam Cell payments (Other Exam Fee, etc.)
    (examCellPayments || []).forEach(p => {
      if (!matchesStu(p) || !isPaidRec(p)) return;
      const cat = String(p.category || p.feeHead || "Other Exam Fee");
      const cl = cat.toLowerCase();
      if (cl.includes("ese") || cl.includes("photo") || cl.includes("reval") || cl.includes("review")) return;
      const amt = Number(p.amount || p.chargedAmount || 0);
      if (amt <= 0) return;
      items.push({
        id: `other_exam_${p.id}`,
        category: cat,
        academicYear: p.academicYear || "2026-2027",
        semester: "Exam Cell",
        amount: amt,
        paid: amt,
        due: 0,
      });
    });

    const totalFee = items.reduce((s, it) => s + it.amount, 0);
    const totalPaid = items.reduce((s, it) => s + it.paid, 0);
    const totalDue = items.reduce((s, it) => s + it.due, 0);
    return { items, totalFee, totalPaid, totalDue };
  }, [selectedStudent, eseStudentFees, eseRegistrations, eseFeePayments, examCellPayments, photocopyApps, revaluationApps, reviewApps]);

  const maxPayableAmount = useMemo(() => {
    if (selectedHeads.length > 0) {
      return selectedHeads.reduce((sum, h) => sum + h.due, 0);
    }
    if (paymentForm.feeHead && studentFeeDetails?.headBreakdown) {
      const match = studentFeeDetails.headBreakdown.find(h =>
        h.head === paymentForm.feeHead && (!paymentForm.academicYear || h.academicYear === paymentForm.academicYear)
      );
      if (match) return match.due;
    }
    return studentFeeDetails?.outstanding || 0;
  }, [selectedHeads, paymentForm.feeHead, paymentForm.academicYear, studentFeeDetails]);

  const groupedStudentFees = useMemo(() => {
    if (!studentFeeDetails || !studentFeeDetails.fees) return [];
    const sorted = [...studentFeeDetails.fees].sort((a, b) => {
      const yr = (a.academicYear || '').localeCompare(b.academicYear || '');
      if (yr) return yr;
      const semA = a.semester || 'All';
      const semB = b.semester || 'All';
      return semA.localeCompare(semB);
    });
    const groups = [];
    let currentYear = null;
    let currentSem = null;
    sorted.forEach((cfg) => {
      const year = cfg.academicYear || '—';
      const sem = cfg.semester || 'All';
      if (!currentYear || currentYear.key !== year) {
        currentSem = null;
        currentYear = { key: year, academicYear: year, semGroups: [] };
        groups.push(currentYear);
      }
      if (!currentSem || currentSem.key !== sem) {
        currentSem = { key: sem, semester: sem, rows: [] };
        currentYear.semGroups.push(currentSem);
      }
      currentSem.rows.push(cfg);
    });
    return groups;
  }, [studentFeeDetails]);

  // Fast lookup map for students by id, uid, regNo, registerNumber, examNumber, rollNo, studentName, displayName
  const studentLookup = useMemo(() => {
    const map = new Map();
    students.forEach(s => {
      if (s.id) map.set(String(s.id).toLowerCase(), s);
      if (s.uid) map.set(String(s.uid).toLowerCase(), s);
      if (s.regNo) map.set(String(s.regNo).toLowerCase(), s);
      if (s.registerNumber) map.set(String(s.registerNumber).toLowerCase(), s);
      if (s.examNumber) map.set(String(s.examNumber).toLowerCase(), s);
      if (s.rollNo) map.set(String(s.rollNo).toLowerCase(), s);
      if (s.studentName) {
        map.set(String(s.studentName).toLowerCase(), s);
        const stripped = String(s.studentName).toLowerCase().replace(/[^a-z0-9]/g, "");
        if (stripped) map.set(stripped, s);
      }
      if (s.displayName) {
        map.set(String(s.displayName).toLowerCase(), s);
        const stripped = String(s.displayName).toLowerCase().replace(/[^a-z0-9]/g, "");
        if (stripped) map.set(stripped, s);
      }
      if (s.name) {
        map.set(String(s.name).toLowerCase(), s);
        const stripped = String(s.name).toLowerCase().replace(/[^a-z0-9]/g, "");
        if (stripped) map.set(stripped, s);
      }
      if (s.email) map.set(String(s.email).toLowerCase(), s);
      if (s.emailId) map.set(String(s.emailId).toLowerCase(), s);
      if (s._profile_data?.emailId) map.set(String(s._profile_data.emailId).toLowerCase(), s);
      if (s._profile_data?.email) map.set(String(s._profile_data.email).toLowerCase(), s);
      if (s._profile_data?.regNo) map.set(String(s._profile_data.regNo).toLowerCase(), s);
    });
    return map;
  }, [students]);

  const combinedReceiptList = useMemo(() => {
    // 1. Build lookup maps of fee_receipts by orderId, id, composite candidate key, and composite fee key
    const activeReceiptsByOrder = new Map();
    const activeReceiptsByCandidateReceipt = new Map();
    const activeReceiptsById = new Map();
    const activeReceiptsByComp = new Map();

    receipts.forEach(r => {
      if (String(r.status || "").toLowerCase() === "cancelled") return; // Skip cancelled receipts
      const oId = (r.orderId || r.refNo || "").trim().toLowerCase();
      const rNo = (r.receiptNo || "").trim().toLowerCase();
      const sReg = (r.regNo || r.examNumber || r.rollNo || r.studentId || "").trim().toLowerCase();

      if (oId) activeReceiptsByOrder.set(oId, r);
      if (rNo && sReg) activeReceiptsByCandidateReceipt.set(`${rNo}_${sReg}`, r);
      activeReceiptsById.set(r.id, r);

      const pDate = getPaymentDateObj(r);
      const dateStr = pDate && !isNaN(pDate.getTime()) ? pDate.toISOString().split("T")[0] : "";
      const amt = Number(r.amount) || 0;
      const compKey = `${(r.studentId || r.studentName || "").trim().toLowerCase()}_${(r.feeHead || "").trim().toLowerCase()}_${amt}_${dateStr}`;
      activeReceiptsByComp.set(compKey, r);
    });

    const seenReceiptIds = new Set();
    const matchedReceiptKeys = new Set();

    // Comprehensive Helper to resolve student profile across studentLookup & userLookup
    const resolveStudentMeta = (reg, name, sId, email, docId) => {
      const kReg = (reg || "").trim().toLowerCase();
      const kName = (name || "").trim().toLowerCase();
      const cleanName = kName ? kName.replace(/[^a-z0-9]/g, "") : "";
      const kId = (sId || "").trim().toLowerCase();
      const kEmail = (email || "").trim().toLowerCase();
      const kDoc = (docId || "").trim().toLowerCase();
      const cleanUid = kDoc.startsWith("ese_") ? kDoc.replace("ese_", "") : "";

      let found = (kReg ? studentLookup.get(kReg) : null) ||
        (kEmail ? studentLookup.get(kEmail) : null) ||
        (kId ? studentLookup.get(kId) : null) ||
        (cleanUid ? studentLookup.get(cleanUid) : null) ||
        (kName ? studentLookup.get(kName) : null) ||
        (cleanName ? studentLookup.get(cleanName) : null);

      if (found) return found;

      const userMeta = (kReg ? userLookup.get(kReg) : null) ||
        (kEmail ? userLookup.get(kEmail) : null) ||
        (kId ? userLookup.get(kId) : null) ||
        (cleanUid ? userLookup.get(cleanUid) : null) ||
        (kDoc ? userLookup.get(kDoc) : null) ||
        (kName ? userLookup.get(kName) : null) ||
        (cleanName ? userLookup.get(cleanName) : null);

      if (userMeta) {
        if (userMeta.regNo) {
          const sByReg = studentLookup.get(String(userMeta.regNo).trim().toLowerCase());
          if (sByReg) return sByReg;
        }
        if (userMeta.displayName || userMeta.studentName || userMeta.name) {
          const uName = (userMeta.displayName || userMeta.studentName || userMeta.name).toLowerCase();
          const uClean = uName.replace(/[^a-z0-9]/g, "");
          const sByName = studentLookup.get(uName) || (uClean ? studentLookup.get(uClean) : null);
          if (sByName) return sByName;
        }
        return userMeta;
      }
      return null;
    };

    // 2. Map all SUCCESS / verified payments from fee_payments (The single source of truth for all fee collections)
    const parentOrderIds = new Set(
      payments.filter(p => isSuccessfulPayment(p) && p.parentOrderId).map(p => String(p.parentOrderId).trim().toLowerCase())
    );

    const list = payments.filter(p => isSuccessfulPayment(p) && !(p.parentOrderId && parentOrderIds.has(String(p.parentOrderId).trim().toLowerCase()))).map(p => {
      const rNoKey = (p.receiptNo || "").trim().toLowerCase();
      const oIdKey = (p.orderId || "").trim().toLowerCase();

      const pDate = getPaymentDateObj(p);
      const dateStr = pDate && !isNaN(pDate.getTime()) ? pDate.toISOString().split("T")[0] : "";
      const amt = Number(p.chargedAmount || p.amount || 0);
      const compKey = `${(p.studentId || p.uid || p.studentName || "").trim().toLowerCase()}_${(p.feeHead || "").trim().toLowerCase()}_${amt}_${dateStr}`;

      const candKey = (p.regNo || p.examNumber || p.rollNo || p.studentId || p.uid || "").trim().toLowerCase();
      const matchedReceipt =
        (oIdKey ? activeReceiptsByOrder.get(oIdKey) : null) ||
        activeReceiptsById.get(p.id) ||
        (p.orderId ? activeReceiptsById.get(`REC_${p.orderId}`) : null) ||
        (rNoKey && candKey ? activeReceiptsByCandidateReceipt.get(`${rNoKey}_${candKey}`) : null) ||
        activeReceiptsByComp.get(compKey);

      if (matchedReceipt?.id) {
        seenReceiptIds.add(matchedReceipt.id);
        if (matchedReceipt.receiptNo) matchedReceiptKeys.add(matchedReceipt.receiptNo.trim().toLowerCase());
        if (matchedReceipt.orderId) matchedReceiptKeys.add(matchedReceipt.orderId.trim().toLowerCase());
      }
      if (p.receiptNo) matchedReceiptKeys.add(p.receiptNo.trim().toLowerCase());
      if (p.orderId) matchedReceiptKeys.add(p.orderId.trim().toLowerCase());

      let regNo = (p.regNo || p.examNumber || matchedReceipt?.regNo || matchedReceipt?.examNumber || p.rollNo || "").trim();
      if (!regNo || !/4207\d{8}/.test(regNo)) {
        const scanFields = [p.appId, p.id, p.orderId, p.refNo, p.remarks, p.studentEmail, p.email, p.studentRegNo, p.regNo];
        for (const f of scanFields) {
          if (typeof f === "string" && f) {
            const m = f.match(/(?:^|[^0-9])(4207\d{8})(?:[^0-9]|$)/);
            if (m) {
              regNo = m[1];
              break;
            }
          }
        }
      }

      const sMeta = resolveStudentMeta(
        regNo,
        p.studentName || matchedReceipt?.studentName,
        p.studentId || p.uid || matchedReceipt?.studentId,
        p.studentEmail || p.email,
        p.id
      );

      const resolvedReg = (regNo && regNo !== "—")
        ? regNo
        : (sMeta?.regNo || sMeta?.registerNumber || sMeta?.examNumber || p.rollNo || p.studentId || "—");

      const resolvedMode = getPaymentMode(p);
      const isGateway = resolvedMode === "gateway";
      const displayMode = isGateway
        ? "SmartGateway"
        : resolvedMode === "dd"
          ? "DD"
          : resolvedMode === "upi"
            ? "UPI"
            : resolvedMode === "cash"
              ? "Cash"
              : resolvedMode === "cheque"
                ? "Cheque"
                : "Online";

      // Genuine payment creation timestamp must be prioritized for all online/gateway payments
      const paymentDate = (isGateway && p.createdAt)
        ? p.createdAt
        : (p.createdAt || p.paymentDate || matchedReceipt?.paymentDate);
      const ay = getPaymentAuditAcademicYear({ ...p, paymentDate, academicYear: p.academicYear || matchedReceipt?.academicYear }, feeAuditRanges);

      // Multi-head allocation & amount resolution:
      let effectiveHead = p.feeHead;
      let effectiveAmountBase = amt;
      let effectiveSemester = p.semester;
      let effectiveItemsBase = null;

      const hasComposite = String(p.feeHead || "").includes(" + ");
      const hasNoAllocs = !Array.isArray(p.allocations) || p.allocations.length === 0;
      if (hasComposite && hasNoAllocs) {
        const otherValidPayment = payments.find(other =>
          other.id !== p.id &&
          isSuccessfulPayment(other) &&
          String(other.regNo || other.examNumber || other.studentId || other.uid || "").trim() === resolvedReg &&
          Array.isArray(other.allocations) && other.allocations.length > 0
        );
        if (otherValidPayment) {
          const coveredHeads = new Set((otherValidPayment.allocations || []).map(a => normHead(a.feeHead || a.head)));
          const studentFees = (feeConfigs || []).filter(f => {
            const isProg = isProgMatch(f.programme, p.programme);
            const isDept = !f.department || f.department.toLowerCase() === "all" || isDeptMatchRegistry(f.department, getCanonicalDept(p.department));
            const batchMatch = !f.batch || f.batch.toLowerCase() === "all" || isBatchMatch(f.batch, p.batch);
            return isProg && isDept && batchMatch;
          });
          const uncoveredFees = studentFees.filter(f => !coveredHeads.has(normHead(f.head)));
          if (uncoveredFees.length === 1) {
            const targetFee = uncoveredFees[0];
            effectiveHead = targetFee.head;
            effectiveAmountBase = Number(targetFee.amount || 0);
            effectiveSemester = targetFee.semester || p.semester || "All";
            effectiveItemsBase = [{ head: targetFee.head, amount: effectiveAmountBase, semester: effectiveSemester, academicYear: ay }];
          }
        }
      }

      const allocTotal = !effectiveItemsBase && Array.isArray(p.allocations) && p.allocations.length > 0
        ? p.allocations.reduce((sum, a) => sum + Number(a.allocatedAmount || a.amount || 0), 0)
        : 0;

      const receiptTotal = effectiveItemsBase ? effectiveAmountBase : Number(matchedReceipt?.amount || 0);
      const effectiveAmount = effectiveItemsBase
        ? effectiveAmountBase
        : receiptTotal > 0
          ? receiptTotal
          : (allocTotal > 0 ? allocTotal : effectiveAmountBase);

      const effectiveItems = effectiveItemsBase
        ? effectiveItemsBase
        : (Array.isArray(matchedReceipt?.items) && matchedReceipt.items.length > 0)
          ? matchedReceipt.items
          : (Array.isArray(p.allocations) && p.allocations.length > 0)
            ? p.allocations.map(a => ({
              head: a.feeHead || a.head,
              amount: Number(a.allocatedAmount || a.amount || 0),
              academicYear: a.academicYear || ay,
              semester: a.semester || p.semester || "All"
            }))
            : (Array.isArray(p.items) && p.items.length > 0)
              ? p.items
              : [{ head: effectiveHead || "Fee", amount: effectiveAmount, academicYear: ay, semester: effectiveSemester || "All" }];

      const combinedHead = effectiveItemsBase
        ? effectiveHead
        : effectiveItems.length > 1
          ? effectiveItems.map(it => it.head).filter(Boolean).join(" + ")
          : (effectiveHead || matchedReceipt?.feeHead || "Fee");

      const rawReceiptNo = p.receiptNo || matchedReceipt?.receiptNo || p.orderId || p.id;
      const receiptNo = normalizeStandardReceiptNo(rawReceiptNo, ay, paymentDate, resolvedReg);
      const rawOrderId = p.orderId || matchedReceipt?.orderId || p.id;
      const orderId = isGateway ? String(rawOrderId).replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim() : String(rawOrderId).toUpperCase().trim();
      const studentName = p.studentName || matchedReceipt?.studentName || sMeta?.displayName || sMeta?.studentName || sMeta?.name || "Student";
      const rawDept = (p.department && p.department !== "—" ? p.department : sMeta?.department) || matchedReceipt?.department || "—";
      const department = displayDept(rawDept);
      const batch = deriveBatch(p.batch || matchedReceipt?.batch || sMeta?.batch, resolvedReg, department);
      const semester = p.semester || p.sem || matchedReceipt?.semester || matchedReceipt?.sem || sMeta?.semester || sMeta?.currentSemester || "";

      return {
        id: p.id,
        receiptNo,
        rawReceiptNo,
        orderId,
        studentId: p.uid || p.studentId || matchedReceipt?.studentId,
        studentName,
        examNumber: resolvedReg,
        regNo: resolvedReg,
        department,
        batch,
        semester,
        feeHead: combinedHead,
        mode: displayMode,
        rawMode: resolvedMode,
        amount: effectiveAmount,
        status: matchedReceipt?.status || "active",
        paymentDate,
        academicYear: ay,
        isOnline: isGateway || resolvedMode === "online",
        refNo: p.refNo || matchedReceipt?.refNo || p.remarks || matchedReceipt?.remarks || "",
        remarks: p.remarks || matchedReceipt?.remarks || p.refNo || matchedReceipt?.refNo || "",
        accountNo: "76980",
        accountName: "College Account #76980",
        accountShort: "#76980 College",
        isCoe: false,
        items: effectiveItems,
        allocations: p.allocations || effectiveItems,
        rawRecord: {
          ...(matchedReceipt || {}),
          ...(p || {}),
          receiptNo,
          amount: effectiveAmount,
          chargedAmount: effectiveAmount,
          feeHead: combinedHead,
          items: effectiveItems,
          allocations: p.allocations || effectiveItems,
          regNo: resolvedReg,
          examNumber: resolvedReg,
          createdAt: (isGateway && p.createdAt) ? p.createdAt : (p.createdAt || matchedReceipt?.createdAt),
          paymentDate: (isGateway && p.createdAt) ? p.createdAt : (p.paymentDate || p.createdAt || matchedReceipt?.paymentDate)
        }
      };
    });

    // 2b. Include any unmatched active receipts from fee_receipts
    receipts.forEach(r => {
      if (String(r.status || "").toLowerCase() === "cancelled") return;
      if (seenReceiptIds.has(r.id)) return;
      const rNoKey = (r.receiptNo || "").trim().toLowerCase();
      const oIdKey = (r.orderId || "").trim().toLowerCase();
      if (rNoKey && matchedReceiptKeys.has(rNoKey)) return;
      if (oIdKey && matchedReceiptKeys.has(oIdKey)) return;

      let regNo = (r.regNo || r.examNumber || r.rollNo || "").trim();
      if (!regNo || !/4207\d{8}/.test(regNo)) {
        const scanFields = [r.appId, r.id, r.orderId, r.refNo, r.remarks, r.studentEmail, r.email, r.studentRegNo, r.regNo];
        for (const f of scanFields) {
          if (typeof f === "string" && f) {
            const m = f.match(/(?:^|[^0-9])(4207\d{8})(?:[^0-9]|$)/);
            if (m) {
              regNo = m[1];
              break;
            }
          }
        }
      }

      const sMeta = resolveStudentMeta(
        regNo,
        r.studentName,
        r.studentId || r.uid,
        r.studentEmail || r.email,
        r.id
      );

      const resolvedReg = (regNo && regNo !== "—")
        ? regNo
        : (sMeta?.regNo || sMeta?.registerNumber || sMeta?.examNumber || r.rollNo || r.studentId || "—");

      const resolvedMode = getPaymentMode(r);
      const isGateway = resolvedMode === "gateway";
      const displayMode = isGateway
        ? "SmartGateway"
        : resolvedMode === "dd"
          ? "DD"
          : resolvedMode === "upi"
            ? "UPI"
            : resolvedMode === "cash"
              ? "Cash"
              : resolvedMode === "cheque"
                ? "Cheque"
                : "Online";

      const rawOId = String(r.orderId || r.refNo || "").trim();
      const cleanOId = rawOId.replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toLowerCase();
      const cleanRecNo = String(r.receiptNo || "").trim().toLowerCase();
      const matchedPayment = payments.find(p => {
        const pClean = String(p.orderId || p.id || p.hdfcOrderId || "").replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toLowerCase();
        const pCleanRec = String(p.receiptNo || "").trim().toLowerCase();
        if (cleanOId && pClean && cleanOId === pClean) return true;
        if (cleanRecNo && pCleanRec && cleanRecNo === pCleanRec) return true;
        return false;
      });
      const paymentDate = (isGateway && matchedPayment?.createdAt)
        ? matchedPayment.createdAt
        : (matchedPayment?.createdAt || r.paymentDate || r.createdAt);
      const ay = getPaymentAuditAcademicYear({ ...r, paymentDate }, feeAuditRanges);
      const rawReceiptNo = r.receiptNo || r.orderId || r.id;
      const receiptNo = normalizeStandardReceiptNo(rawReceiptNo, ay, paymentDate, resolvedReg);
      const orderId = isGateway ? String(r.orderId || r.receiptNo || r.id).replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim() : String(r.orderId || r.receiptNo || r.id).toUpperCase().trim();
      const studentName = r.studentName || sMeta?.displayName || sMeta?.studentName || sMeta?.name || "Student";
      const rawDept = (r.department && r.department !== "—" ? r.department : sMeta?.department) || "—";
      const department = displayDept(rawDept);
      const batch = deriveBatch(r.batch || sMeta?.batch, resolvedReg, department);
      const semester = r.semester || r.sem || sMeta?.semester || sMeta?.currentSemester || "";
      const amt = Number(r.amount) || 0;
      const rItems = (Array.isArray(r.items) && r.items.length > 0)
        ? r.items
        : [{ head: r.feeHead || "Fee", amount: amt, academicYear: ay, semester: semester || "All" }];
      const combinedHead = rItems.length > 1
        ? rItems.map(it => it.head).filter(Boolean).join(" + ")
        : (r.feeHead || "Fee");

      list.push({
        id: r.id,
        receiptNo,
        rawReceiptNo,
        orderId,
        studentId: r.studentId || r.uid,
        studentName,
        examNumber: resolvedReg,
        regNo: resolvedReg,
        department,
        batch,
        semester,
        feeHead: combinedHead,
        mode: displayMode,
        rawMode: resolvedMode,
        amount: amt,
        status: "active",
        paymentDate,
        academicYear: ay,
        isOnline: isGateway || resolvedMode === "online",
        refNo: r.refNo || r.remarks || "",
        remarks: r.remarks || r.refNo || "",
        accountNo: "76980",
        accountName: "College Account #76980",
        accountShort: "#76980 College",
        isCoe: false,
        items: rItems,
        allocations: r.allocations || rItems,
        rawRecord: {
          ...(r || {}),
          ...(matchedPayment || {}),
          receiptNo,
          feeHead: combinedHead,
          amount: amt,
          items: rItems,
          regNo: resolvedReg,
          examNumber: resolvedReg,
          createdAt: (isGateway && matchedPayment?.createdAt) ? matchedPayment.createdAt : (matchedPayment?.createdAt || r.createdAt),
          paymentDate
        }
      });
    });

    // 3. Map all paid records from Exam Cell Account (#76983):
    // ESE registration Fee, Photocopy Fee, Revaluation Fee, Review Fee
    const coeItems = [];
    const seenCoeKeys = new Set();

    // A. ese_fee_registrations & ese_fee_payments ("ESE registration Fee")
    const combinedEseList = [...eseRegistrations, ...eseFeePayments];

    combinedEseList.forEach(p => {
      const pStatus = (p.paymentStatus || p.status || p.hdfcStatus || "").toLowerCase();
      const isPaid =
        pStatus === "paid" ||
        pStatus === "success" ||
        pStatus === "successful" ||
        pStatus === "charged" ||
        pStatus === "completed" ||
        p.billAttached === true ||
        Boolean(p.receiptNo) ||
        Boolean(p.paidAt);
      if (!isPaid) return;

      const amt = Number(p.feeAmount || p.amount || p.chargedAmount || 0);
      if (amt <= 0) return;

      let regNo = (p.regNo || p.studentRegNo || p.examNumber || p.rollNo || "").trim();
      if (!regNo || !/4207\d{8}/.test(regNo)) {
        const scanFields = [p.appId, p.registrationId, p.id, p.orderId, p.studentEmail, p.email, p.studentRegNo, p.regNo];
        for (const f of scanFields) {
          if (typeof f === "string" && f) {
            const m = f.match(/(?:^|[^0-9])(4207\d{8})(?:[^0-9]|$)/);
            if (m) {
              regNo = m[1];
              break;
            }
          }
        }
      }

      const rawEmail = p.studentEmail || p.email || (p.studentName && p.studentName.includes("@") ? p.studentName : "") || "";
      const sMeta = resolveStudentMeta(regNo, p.studentName, p.studentUid || p.uid, rawEmail, p.id);

      const rawName = p.studentName || p.candidateName || p.name || "";
      const isRawEmail = rawName && rawName.includes("@");
      const resolvedStudentName = (sMeta?.displayName || sMeta?.studentName || sMeta?.name) || (!isRawEmail && rawName ? rawName : (sMeta?.displayName || "Student"));
      const resolvedReg = regNo || sMeta?.regNo || sMeta?.registerNumber || sMeta?.examNumber || "—";
      const regDept = getDeptFromRegNo(resolvedReg);
      const rawDept = (p.department && p.department !== "—" ? p.department : sMeta?.department) || regDept || "—";
      const resolvedDept = displayDept(rawDept);
      const resolvedBatch = deriveBatch(p.batch || sMeta?.batch, resolvedReg, resolvedDept);
      const resolvedProg = p.programme || sMeta?.programme || "UG";
      const resolvedSem = p.semester || p.sem || sMeta?.semester || sMeta?.currentSemester || "";

      const orderId = (p.orderId || p.transactionId || (p.id && !p.id.startsWith("ESE_") ? p.id : "") || "").trim();
      const receiptNo = (p.receiptNo || (orderId ? `REC-ESE-${orderId}` : `ESE-${p.id}`)).trim();
      const paymentDate = p.paidAt || p.paymentDate || p.appliedAt || p.createdAt || p.timestamp || p.verifiedAt;
      let ay = getPaymentAuditAcademicYear({ ...p, paymentDate, academicYear: p.academicYear || (p.examSession ? p.examSession : null) }, feeAuditRanges) || "2026-2027";
      if (typeof ay === "string" && ay.trim().length === 4 && !ay.includes("-")) {
        ay = `${ay.trim()}-${Number(ay.trim()) + 1}`;
      }

      const normReceipt = (receiptNo || "").toLowerCase();
      const normOrder = (orderId || "").toLowerCase();
      const normReg = (resolvedReg || "").toLowerCase();
      const studentTxnKey = `${normReg}_ese_${amt}_${normOrder || normReceipt}`;

      if (normReceipt && seenCoeKeys.has(`receipt_${normReceipt}`)) return;
      if (normOrder && seenCoeKeys.has(`order_${normOrder}`)) return;
      if (seenCoeKeys.has(studentTxnKey)) return;

      if (normReceipt) seenCoeKeys.add(`receipt_${normReceipt}`);
      if (normOrder) seenCoeKeys.add(`order_${normOrder}`);
      seenCoeKeys.add(studentTxnKey);
      seenCoeKeys.add(`ese_${p.id}_${orderId}_${amt}`);

      coeItems.push({
        id: `coe_ese_${p.id}`,
        receiptNo,
        studentId: p.studentUid || p.uid || sMeta?.id,
        studentName: resolvedStudentName,
        examNumber: resolvedReg,
        department: resolvedDept,
        batch: resolvedBatch,
        programme: resolvedProg,
        semester: resolvedSem,
        feeHead: "ESE registration Fee",
        mode: "SmartGateway",
        rawMode: "gateway",
        amount: amt,
        status: "active",
        paymentDate,
        academicYear: ay,
        isOnline: true,
        isCoe: true,
        accountNo: "76983",
        accountName: "Exam Cell Account #76983",
        accountShort: "#76983 COE",
        orderId,
        refNo: orderId,
        remarks: `Exam Cell ESE Fee - ${p.examName || p.examId || ""}`,
        rawRecord: { ...p, orderId, feeHead: "ESE registration Fee", amount: amt, accountNo: "76983" }
      });
    });

    // B. photocopy_applications ("Photocopy Fee")
    photocopyApps.forEach(p => {
      const pStatus = (p.paymentStatus || "").toLowerCase();
      const isPaid = pStatus === "paid" ||
        p.billAttached === true ||
        Boolean(p.electronicBill) ||
        Boolean(p.transactionId) ||
        Boolean(p.paidAt) ||
        ["Payment Confirmed", "Submitted to HOD", "Recommended by HOD", "Copy Issued", "Closed", "Revoked by HOD", "Revoked by Exam Cell"].includes(p.status);
      if (!isPaid) return;
      if (p.status === "Payment Pending" && p.paymentStatus === "Pending" && !p.transactionId && !p.paidAt) return;

      const amt = Number(p.feeAmount || p.totalFee || p.amount || (p.subjectCount ? p.subjectCount * (p.feePerSubject || 350) : 0));
      if (amt <= 0) return;

      const regNo = p.regNo || p.studentRegNo || "";
      const rawEmail = p.email || (p.studentName && p.studentName.includes("@") ? p.studentName : "") || "";
      const sMeta = resolveStudentMeta(regNo, p.studentName, p.studentUid, rawEmail);

      const rawName = p.studentName || p.candidateName || p.name || "";
      const isRawEmail = rawName && rawName.includes("@");
      const resolvedStudentName = (sMeta?.displayName || sMeta?.studentName || sMeta?.name) || (!isRawEmail && rawName ? rawName : (sMeta?.displayName || rawName || "Student"));
      const resolvedReg = regNo || sMeta?.regNo || sMeta?.registerNumber || "—";
      const rawDept = (p.department && p.department !== "—" ? p.department : sMeta?.department) || "—";
      const resolvedDept = displayDept(rawDept);
      const resolvedBatch = deriveBatch(p.batch || sMeta?.batch, resolvedReg, resolvedDept);
      const resolvedProg = p.programme || sMeta?.programme || "UG";
      const resolvedSem = p.semester || p.sem || sMeta?.semester || "";

      const orderId = (p.orderId || p.electronicBill?.transactionId || p.transactionId || "").trim();
      const receiptNo = (p.receiptNo || (orderId ? `REC-PHOTO-${orderId}` : `PHOTO-${p.id}`)).trim();
      const paymentDate = p.paidAt || p.paymentDate || p.appliedAt || p.createdAt;
      const ay = getPaymentAuditAcademicYear({ ...p, paymentDate }, feeAuditRanges) || "2026-2027";

      const normReceipt = (receiptNo || "").toLowerCase();
      const normOrder = (orderId || "").toLowerCase();
      const normReg = (resolvedReg || "").toLowerCase();
      const studentTxnKey = `${normReg}_photo_${amt}_${normOrder || normReceipt}`;

      if (normReceipt && seenCoeKeys.has(`receipt_${normReceipt}`)) return;
      if (normOrder && seenCoeKeys.has(`order_${normOrder}`)) return;
      if (seenCoeKeys.has(studentTxnKey)) return;

      if (normReceipt) seenCoeKeys.add(`receipt_${normReceipt}`);
      if (normOrder) seenCoeKeys.add(`order_${normOrder}`);
      seenCoeKeys.add(studentTxnKey);
      seenCoeKeys.add(`photo_${p.id}_${orderId}_${amt}`);

      coeItems.push({
        id: `coe_photo_${p.id}`,
        receiptNo,
        studentId: p.studentUid || sMeta?.id,
        studentName: resolvedStudentName,
        examNumber: resolvedReg,
        department: resolvedDept,
        batch: resolvedBatch,
        programme: resolvedProg,
        semester: resolvedSem,
        feeHead: "Photocopy Fee",
        mode: "SmartGateway",
        rawMode: "gateway",
        amount: amt,
        status: "active",
        paymentDate,
        academicYear: ay,
        isOnline: true,
        isCoe: true,
        accountNo: "76983",
        accountName: "Exam Cell Account #76983",
        accountShort: "#76983 COE",
        orderId,
        refNo: orderId,
        remarks: "Exam Cell Photocopy Application Fee",
        rawRecord: { ...p, orderId, feeHead: "Photocopy Fee", amount: amt, accountNo: "76983" }
      });
    });

    // C. revaluation_applications ("Revaluation Fee")
    revaluationApps.forEach(p => {
      const pStatus = (p.paymentStatus || "").toLowerCase();
      const isPaid = pStatus === "paid" ||
        p.billAttached === true ||
        Boolean(p.electronicBill) ||
        Boolean(p.transactionId) ||
        Boolean(p.paidAt) ||
        ["Payment Confirmed", "Submitted to HOD", "Recommended by HOD", "Approved", "Result Published", "Revoked by HOD", "Revoked by Exam Cell"].includes(p.status);
      if (!isPaid) return;
      if (p.status === "Payment Pending" && p.paymentStatus === "Pending" && !p.transactionId && !p.paidAt) return;

      const amt = Number(p.feeAmount || p.totalFee || p.amount || 0);
      if (amt <= 0) return;

      const regNo = p.regNo || p.studentRegNo || "";
      const rawEmail = p.email || (p.studentName && p.studentName.includes("@") ? p.studentName : "") || "";
      const sMeta = resolveStudentMeta(regNo, p.studentName, p.studentUid, rawEmail);

      const rawName = p.studentName || p.candidateName || p.name || "";
      const isRawEmail = rawName && rawName.includes("@");
      const resolvedStudentName = (sMeta?.displayName || sMeta?.studentName || sMeta?.name) || (!isRawEmail && rawName ? rawName : (sMeta?.displayName || rawName || "Student"));
      const resolvedReg = regNo || sMeta?.regNo || sMeta?.registerNumber || "—";
      const rawDept = (p.department && p.department !== "—" ? p.department : sMeta?.department) || "—";
      const resolvedDept = displayDept(rawDept);
      const resolvedBatch = deriveBatch(p.batch || sMeta?.batch, resolvedReg, resolvedDept);
      const resolvedProg = p.programme || sMeta?.programme || "UG";
      const resolvedSem = p.semester || p.sem || sMeta?.semester || "";

      const orderId = (p.orderId || p.electronicBill?.transactionId || p.transactionId || "").trim();
      const receiptNo = (p.receiptNo || (orderId ? `REC-REVAL-${orderId}` : `REVAL-${p.id}`)).trim();
      const paymentDate = p.paidAt || p.paymentDate || p.appliedAt || p.createdAt;
      const ay = getPaymentAuditAcademicYear({ ...p, paymentDate }, feeAuditRanges) || "2026-2027";

      const normReceipt = (receiptNo || "").toLowerCase();
      const normOrder = (orderId || "").toLowerCase();
      const normReg = (resolvedReg || "").toLowerCase();
      const studentTxnKey = `${normReg}_reval_${amt}_${normOrder || normReceipt}`;

      if (normReceipt && seenCoeKeys.has(`receipt_${normReceipt}`)) return;
      if (normOrder && seenCoeKeys.has(`order_${normOrder}`)) return;
      if (seenCoeKeys.has(studentTxnKey)) return;

      if (normReceipt) seenCoeKeys.add(`receipt_${normReceipt}`);
      if (normOrder) seenCoeKeys.add(`order_${normOrder}`);
      seenCoeKeys.add(studentTxnKey);
      seenCoeKeys.add(`reval_${p.id}_${orderId}_${amt}`);

      coeItems.push({
        id: `coe_reval_${p.id}`,
        receiptNo,
        studentId: p.studentUid || sMeta?.id,
        studentName: resolvedStudentName,
        examNumber: resolvedReg,
        department: resolvedDept,
        batch: resolvedBatch,
        programme: resolvedProg,
        semester: resolvedSem,
        feeHead: "Revaluation Fee",
        mode: "SmartGateway",
        rawMode: "gateway",
        amount: amt,
        status: "active",
        paymentDate,
        academicYear: ay,
        isOnline: true,
        isCoe: true,
        accountNo: "76983",
        accountName: "Exam Cell Account #76983",
        accountShort: "#76983 COE",
        orderId,
        refNo: orderId,
        remarks: "Exam Cell Revaluation Application Fee",
        rawRecord: { ...p, orderId, feeHead: "Revaluation Fee", amount: amt, accountNo: "76983" }
      });
    });

    // D. review_applications ("Review Fee")
    reviewApps.forEach(p => {
      const pStatus = (p.paymentStatus || "").toLowerCase();
      const isPaid = pStatus === "paid" ||
        p.billAttached === true ||
        Boolean(p.electronicBill) ||
        Boolean(p.transactionId) ||
        Boolean(p.paidAt) ||
        ["Payment Confirmed", "Submitted to HOD", "Recommended by HOD", "Approved", "Result Published", "Revoked by HOD", "Revoked by Exam Cell"].includes(p.status);
      if (!isPaid) return;
      if (p.status === "Payment Pending" && p.paymentStatus === "Pending" && !p.transactionId && !p.paidAt) return;

      const amt = Number(p.feeAmount || p.totalFee || p.amount || 0);
      if (amt <= 0) return;

      const regNo = p.regNo || p.studentRegNo || "";
      const rawEmail = p.email || (p.studentName && p.studentName.includes("@") ? p.studentName : "") || "";
      const sMeta = resolveStudentMeta(regNo, p.studentName, p.studentUid, rawEmail);

      const rawName = p.studentName || p.candidateName || p.name || "";
      const isRawEmail = rawName && rawName.includes("@");
      const resolvedStudentName = (sMeta?.displayName || sMeta?.studentName || sMeta?.name) || (!isRawEmail && rawName ? rawName : (sMeta?.displayName || rawName || "Student"));
      const resolvedReg = regNo || sMeta?.regNo || sMeta?.registerNumber || "—";
      const rawDept = (p.department && p.department !== "—" ? p.department : sMeta?.department) || "—";
      const resolvedDept = displayDept(rawDept);
      const resolvedBatch = deriveBatch(p.batch || sMeta?.batch, resolvedReg, resolvedDept);
      const resolvedProg = p.programme || sMeta?.programme || "UG";
      const resolvedSem = p.semester || p.sem || sMeta?.semester || "";

      const orderId = (p.orderId || p.electronicBill?.transactionId || p.transactionId || "").trim();
      const receiptNo = (p.receiptNo || (orderId ? `REC-REVIEW-${orderId}` : `REVIEW-${p.id}`)).trim();
      const paymentDate = p.paidAt || p.paymentDate || p.appliedAt || p.createdAt;
      const ay = getPaymentAuditAcademicYear({ ...p, paymentDate }, feeAuditRanges) || "2026-2027";

      const normReceipt = (receiptNo || "").toLowerCase();
      const normOrder = (orderId || "").toLowerCase();
      const normReg = (resolvedReg || "").toLowerCase();
      const studentTxnKey = `${normReg}_review_${amt}_${normOrder || normReceipt}`;

      if (normReceipt && seenCoeKeys.has(`receipt_${normReceipt}`)) return;
      if (normOrder && seenCoeKeys.has(`order_${normOrder}`)) return;
      if (seenCoeKeys.has(studentTxnKey)) return;

      if (normReceipt) seenCoeKeys.add(`receipt_${normReceipt}`);
      if (normOrder) seenCoeKeys.add(`order_${normOrder}`);
      seenCoeKeys.add(studentTxnKey);
      seenCoeKeys.add(`review_${p.id}_${orderId}_${amt}`);

      coeItems.push({
        id: `coe_review_${p.id}`,
        receiptNo,
        studentId: p.studentUid || sMeta?.id,
        studentName: resolvedStudentName,
        examNumber: resolvedReg,
        department: resolvedDept,
        batch: resolvedBatch,
        programme: resolvedProg,
        semester: resolvedSem,
        feeHead: "Review Fee",
        mode: "SmartGateway",
        rawMode: "gateway",
        amount: amt,
        status: "active",
        paymentDate,
        academicYear: ay,
        isOnline: true,
        isCoe: true,
        accountNo: "76983",
        accountName: "Exam Cell Account #76983",
        accountShort: "#76983 COE",
        orderId,
        refNo: orderId,
        remarks: "Exam Cell Review Application Fee",
        rawRecord: { ...p, orderId, feeHead: "Review Fee", amount: amt, accountNo: "76983" }
      });
    });

    // E. Fallback: Any SUCCESS in exam_cell_payments not already mapped
    examCellPayments.forEach(p => {
      const pStatus = (p.status || "").toUpperCase();
      if (pStatus !== "SUCCESS") return;
      const orderId = (p.id || p.orderId || "").trim();
      const normOrder = orderId.toLowerCase();
      if (normOrder && seenCoeKeys.has(`order_${normOrder}`)) return;

      const amt = Number(p.amount || p.chargedAmount || 0);
      if (amt <= 0) return;

      const catLower = (p.category || "").toLowerCase();
      let head = "ESE registration Fee";
      if (catLower.includes("review")) head = "Review Fee";
      else if (catLower.includes("revaluation")) head = "Revaluation Fee";
      else if (catLower.includes("photocopy")) head = "Photocopy Fee";

      const receiptNo = (p.receiptNo || `REC-EXAM-${orderId}`).trim();
      const normReceipt = receiptNo.toLowerCase();
      if (normReceipt && seenCoeKeys.has(`receipt_${normReceipt}`)) return;

      let regNo = (p.regNo || p.examNumber || p.studentRegNo || p.rollNo || "").trim();
      if (!regNo || !/4207\d{8}/.test(regNo)) {
        const scanFields = [p.appId, p.registrationId, p.id, p.orderId, p.studentEmail, p.email, p.studentRegNo, p.regNo];
        for (const f of scanFields) {
          if (typeof f === "string" && f) {
            const m = f.match(/(?:^|[^0-9])(4207\d{8})(?:[^0-9]|$)/);
            if (m) {
              regNo = m[1];
              break;
            }
          }
        }
      }

      const rawEmail = p.email || (p.studentName && p.studentName.includes("@") ? p.studentName : "") || "";
      const sMeta = resolveStudentMeta(regNo, p.studentName, p.uid || p.studentId, rawEmail, p.id || p.orderId);

      const rawName = p.studentName || p.candidateName || p.name || "";
      const isRawEmail = rawName && rawName.includes("@");
      const resolvedStudentName = (sMeta?.displayName || sMeta?.studentName || sMeta?.name) || (!isRawEmail && rawName ? rawName : (sMeta?.displayName || "Student"));
      const resolvedReg = regNo || sMeta?.regNo || sMeta?.registerNumber || "—";
      const regDept = getDeptFromRegNo(resolvedReg);
      const rawDept = (p.department && p.department !== "—" ? p.department : sMeta?.department) || regDept || "—";
      const resolvedDept = displayDept(rawDept);
      const resolvedBatch = deriveBatch(p.batch || sMeta?.batch, resolvedReg, resolvedDept);
      const resolvedProg = p.programme || sMeta?.programme || "UG";
      const resolvedSem = p.semester || p.sem || sMeta?.semester || "";

      const paymentDate = p.verifiedAt || p.createdAt || p.paymentDate;
      const ay = getPaymentAuditAcademicYear({ ...p, paymentDate }, feeAuditRanges) || "2026-2027";

      const studentTxnKey = `${(resolvedReg || "").toLowerCase()}_${head.toLowerCase()}_${amt}_${normOrder || normReceipt}`;
      if (seenCoeKeys.has(studentTxnKey)) return;

      if (normReceipt) seenCoeKeys.add(`receipt_${normReceipt}`);
      if (normOrder) seenCoeKeys.add(`order_${normOrder}`);
      seenCoeKeys.add(studentTxnKey);

      coeItems.push({
        id: `coe_pay_${orderId}`,
        receiptNo,
        studentId: p.uid || p.studentId || sMeta?.id,
        studentName: resolvedStudentName,
        examNumber: resolvedReg,
        department: resolvedDept,
        batch: resolvedBatch,
        programme: resolvedProg,
        semester: resolvedSem,
        feeHead: head,
        mode: "SmartGateway",
        rawMode: "gateway",
        amount: amt,
        status: "active",
        paymentDate,
        academicYear: ay,
        isOnline: true,
        isCoe: true,
        accountNo: "76983",
        accountName: "Exam Cell Account #76983",
        accountShort: "#76983 COE",
        orderId,
        refNo: orderId,
        remarks: `Exam Cell Payment (${head})`,
        rawRecord: { ...p, orderId, feeHead: head, amount: amt, accountNo: "76983" }
      });
    });

    // 4. Map Admission Enquiry & Application payments from enquiriesList
    const enquiryItems = [];
    const seenEnquiryKeys = new Set();
    list.forEach(item => {
      if (item.receiptNo) seenEnquiryKeys.add(item.receiptNo.trim().toLowerCase());
      if (item.id) seenEnquiryKeys.add(item.id.trim().toLowerCase());
    });

    enquiriesList.forEach(enq => {
      const rawPayments = Array.isArray(enq.payments) && enq.payments.length > 0
        ? enq.payments
        : (enq.feeAmount ? [{
          feeCategory: enq.feeCategory || "Application Fee",
          feeAmount: enq.feeAmount,
          paymentMode: enq.paymentMode || "cash",
          paymentDate: enq.paymentDate || enq.enquiryDate,
          upiNumber: enq.upiNumber || ""
        }] : []);

      rawPayments.forEach((p, idx) => {
        const amt = Number(p.feeAmount);
        if (isNaN(amt) || amt <= 0) return;

        const enqId = enq.enquiryId || enq.id;
        const appNo = enq.applicationNo || enqId;
        const receiptNo = p.receiptNo || `REC-APP-${String(enqId).replace(/[^A-Za-z0-9]/g, '')}-${idx + 1}`;
        const payDocId = `enq_pay_${enqId}_${idx}`;

        if (seenEnquiryKeys.has(payDocId.toLowerCase()) || seenEnquiryKeys.has(receiptNo.toLowerCase())) {
          return;
        }
        seenEnquiryKeys.add(payDocId.toLowerCase());
        seenEnquiryKeys.add(receiptNo.toLowerCase());

        const rawMode = String(p.paymentMode || "cash").toLowerCase();
        const resolvedMode = (rawMode === "cash" || rawMode.includes("hand")) ? "cash"
          : (rawMode === "pay_online" || rawMode === "upi" || rawMode === "online" || Boolean(p.upiNumber)) ? "upi"
            : rawMode === "dd" ? "dd"
              : rawMode === "cheque" ? "cheque"
                : "cash";

        const displayMode = resolvedMode === "cash" ? "Cash"
          : resolvedMode === "upi" ? "UPI"
            : resolvedMode === "dd" ? "DD"
              : resolvedMode === "cheque" ? "Cheque"
                : "Cash";

        const resolvedProg = enq.programme || (/pg|mba|mca|me/i.test(enq.department || "") ? "PG" : "UG");
        const resolvedDept = enq.department || enq.departmentName || "—";
        const resolvedBatch = deriveBatch(enq.batch, appNo, resolvedDept);
        const feeHead = p.feeCategory || (enq.status === "Admission" || enq.status === "Approved" ? "Admission Fee" : "Application Fee");
        const paymentDate = p.paymentDate || enq.enquiryDate || enq.admissionDate || enq.createdAt;
        const ay = getPaymentAuditAcademicYear({ paymentDate, createdAt: paymentDate, academicYear: enq.academicYear }, feeAuditRanges) || "2026-2027";
        const studentName = enq.studentName || `${enq.firstName || ""} ${enq.lastName || ""}`.trim() || "Student";

        const isCancelledEnqPay = String(p.status || "").toLowerCase() === "cancelled";

        enquiryItems.push({
          id: payDocId,
          enqDocId: enq.id,
          enqPayIdx: idx,
          receiptNo,
          studentId: enqId,
          studentName,
          examNumber: appNo,
          department: resolvedDept,
          batch: resolvedBatch,
          programme: resolvedProg,
          semester: "All",
          feeHead,
          mode: displayMode,
          rawMode: rawMode,
          amount: amt,
          status: isCancelledEnqPay ? "cancelled" : "active",
          paymentDate,
          academicYear: ay,
          isOnline: rawMode === "gateway",
          isCoe: false,
          isApplicationFee: true,
          accountNo: "76980",
          accountName: "College Account #76980",
          accountShort: "#76980 College",
          refNo: p.upiNumber || appNo,
          remarks: `Admission Application (${feeHead}) - ${appNo}`,
          items: [{ head: feeHead, amount: amt }],
          rawRecord: { ...p, ...enq, receiptNo, amount: amt, feeHead, accountNo: "76980" }
        });
      });
    });

    const fullList = [...list, ...coeItems, ...enquiryItems];

    // Master deduplication pass across fullList
    const uniqueReceipts = [];
    const seenReceiptKeys = new Set();

    fullList.forEach(item => {
      const rNo = (item.receiptNo || "").trim().toLowerCase();
      const oId = (item.orderId || item.refNo || "").trim().toLowerCase();
      const regNo = (item.examNumber || item.regNo || item.studentId || item.studentName || "").trim().toLowerCase();
      const feeHead = (item.feeHead || "").trim().toLowerCase();
      const amt = Number(item.amount) || 0;

      const keysToCheck = [];
      if (oId) keysToCheck.push(`o_${oId}`);
      if (rNo && regNo) keysToCheck.push(`r_${rNo}_${regNo}`);
      // Only use composite (student + head + amount) fallback when a legacy record has neither orderId nor receiptNo,
      // so separate installments of the same amount on different dates/orders are never dropped as duplicates.
      if (!oId && !rNo && regNo && feeHead && amt > 0) {
        keysToCheck.push(`comp_${regNo}_${feeHead}_${amt}`);
      }

      const duplicate = keysToCheck.some(k => seenReceiptKeys.has(k));
      if (duplicate) {
        // Enrich existing item if this one has better department or academic year
        const existing = uniqueReceipts.find(u => {
          const uReg = (u.examNumber || u.regNo || u.studentId || u.studentName || "").trim().toLowerCase();
          const isSameStudent = !regNo || !uReg || uReg === regNo;
          if (!isSameStudent) return false;
          const uOId = (u.orderId || u.refNo || "").trim().toLowerCase();
          const uRNo = (u.receiptNo || "").trim().toLowerCase();
          if (oId && uOId && oId !== uOId) return false;
          if (rNo && uRNo && rNo !== uRNo) return false;
          return (
            (oId && uOId === oId) ||
            (rNo && uRNo === rNo) ||
            (!oId && !rNo && regNo && feeHead && amt > 0 &&
              uReg === regNo &&
              (u.feeHead || "").trim().toLowerCase() === feeHead &&
              Number(u.amount) === amt)
          );
        });
        if (existing) {
          if ((!existing.department || existing.department === "—" || existing.department.includes("_")) && item.department && item.department !== "—") {
            existing.department = displayDept(item.department);
          }
          if ((!existing.academicYear || existing.academicYear === "2026") && item.academicYear && item.academicYear !== "2026") {
            existing.academicYear = item.academicYear;
          }
        }
        return;
      }

      keysToCheck.forEach(k => seenReceiptKeys.add(k));
      item.department = displayDept(item.department);
      uniqueReceipts.push(item);
    });

    // Sort by date descending
    return uniqueReceipts.sort((a, b) => {
      const getTS = (x) => x.paymentDate || 0;
      const da = getTS(a).toDate ? getTS(a).toDate() : new Date(getTS(a));
      const db = getTS(b).toDate ? getTS(b).toDate() : new Date(getTS(b));
      return db - da;
    });
  }, [receipts, payments, feeAuditRanges, studentLookup, eseRegistrations, eseFeePayments, photocopyApps, revaluationApps, reviewApps, examCellPayments, enquiriesList, userLookup]);

  // Smart Search Matcher for Receipts and Reports:
  // Resolves false-positive substring matches (e.g. searching candidate number "2026052" should ONLY show
  // student 2026052's records, NOT another student 2026053 whose enquiry receipt happened to embed "ENQ2026052").
  const filterReceiptsBySearch = useCallback((list, rawQuery) => {
    if (!rawQuery || !list || !list.length) return list || [];
    const q = rawQuery.trim().toLowerCase();
    if (!q) return list;

    // Check if query is an exact match for ANY candidate's roll / reg / exam / application number
    const hasExactCandidate = list.some(r => {
      const ids = [
        r.examNumber,
        r.regNo,
        r.rollNo,
        r.studentId,
        r.rawRecord?.regNo,
        r.rawRecord?.examNumber,
        r.rawRecord?.studentRegNo,
        r.rawRecord?.applicationNo
      ];
      return ids.some(id => id && String(id).trim().toLowerCase() === q);
    });

    if (hasExactCandidate) {
      // The user entered an exact candidate identifier (e.g., "2026052" or "420724106036"):
      // Strictly isolate to that specific candidate's fee records only.
      return list.filter(r => {
        const ids = [
          r.examNumber,
          r.regNo,
          r.rollNo,
          r.studentId,
          r.rawRecord?.regNo,
          r.rawRecord?.examNumber,
          r.rawRecord?.studentRegNo,
          r.rawRecord?.applicationNo
        ];
        return ids.some(id => id && String(id).trim().toLowerCase() === q);
      });
    }

    const isPureNumber = /^[0-9]+$/.test(q);

    return list.filter(r => {
      // 1. Candidate ID match (partial prefix or studentId/enquiryId exact)
      const c1 = (r.examNumber || "").toLowerCase();
      const c2 = (r.regNo || "").toLowerCase();
      const c3 = (r.rollNo || "").toLowerCase();
      const c4 = (r.studentId || "").toLowerCase();
      if (c1.includes(q) || c2.includes(q) || c3.includes(q) || c4 === q) return true;

      // 2. Student Name match
      if ((r.studentName || "").toLowerCase().includes(q)) return true;

      // 3. Receipt No match:
      // If query is pure numbers, do not do loose substring match on receipt strings (e.g. "REC-APP-ENQ2026052-1"
      // must NOT match "2026052" unless the token itself equals "2026052" or receipt equals "2026052").
      const rNo = (r.receiptNo || "").toLowerCase();
      if (rNo) {
        if (!isPureNumber) {
          if (rNo.includes(q)) return true;
        } else {
          if (rNo === q || rNo.endsWith(`-${q}`) || rNo.endsWith(`/${q}`)) {
            return true;
          }
          const tokens = rNo.split(/[-/_\s]+/);
          if (tokens.includes(q)) return true;
        }
      }

      // 4. Order ID / Ref / UTR / Txn No match
      if ((r.orderId || "").toLowerCase().includes(q)) return true;
      if ((r.refNo || "").toLowerCase().includes(q)) return true;

      // 5. Fee Head, Department, Remarks, Account No
      if ((r.feeHead || "").toLowerCase().includes(q)) return true;
      if ((r.department || "").toLowerCase().includes(q)) return true;
      if ((r.remarks || "").toLowerCase().includes(q)) return true;
      if ((r.accountNo || "").includes(q)) return true;
      if (String(r.amount || "") === q) return true;

      return false;
    });
  }, []);

  const filteredReceipts = useMemo(() => {
    let list = combinedReceiptList;
    if (receiptSearch) {
      list = filterReceiptsBySearch(list, receiptSearch);
    }
    return list.filter(r => {
      if (receiptDateFrom || receiptDateTo) {
        const rDate = r.paymentDate?.toDate?.() || new Date(r.paymentDate || 0);
        if (isNaN(rDate.getTime())) return false;
        if (receiptDateFrom) {
          const from = new Date(receiptDateFrom);
          from.setHours(0, 0, 0, 0);
          if (rDate < from) return false;
        }
        if (receiptDateTo) {
          const to = new Date(receiptDateTo);
          to.setHours(23, 59, 59, 999);
          if (rDate > to) return false;
        }
      }
      return true;
    });
  }, [combinedReceiptList, receiptSearch, receiptDateFrom, receiptDateTo, filterReceiptsBySearch]);

  // Reports Tab state in FeeOperations
  const [reportSearch, setReportSearch] = useState("");
  const [reportHeadFilter, setReportHeadFilter] = useState("");
  const [reportModeFilter, setReportModeFilter] = useState("");
  const [reportAyFilter, setReportAyFilter] = useState("");
  const [reportAccountFilter, setReportAccountFilter] = useState("ALL");
  const [reportDateFrom, setReportDateFrom] = useState("");
  const [reportDateTo, setReportDateTo] = useState("");

  const reportAcademicYears = useMemo(() => {
    const set = new Set();
    feeAuditRanges.forEach(c => {
      if (c.academicYear && typeof c.academicYear === "string" && c.academicYear.trim()) {
        set.add(c.academicYear.trim());
      }
    });
    return Array.from(set).sort().reverse();
  }, [feeAuditRanges]);

  const reportHeadOptions = useMemo(() => {
    const set = new Set();
    (feeHeads.length ? feeHeads : DEFAULT_FEE_HEADS).forEach(h => {
      const name = h.name || h;
      if (name) set.add(name);
    });
    COE_FEE_HEADS.forEach(ch => set.add(ch));
    combinedReceiptList.forEach(r => {
      if (r.feeHead && typeof r.feeHead === "string" && r.feeHead.trim()) {
        set.add(r.feeHead.trim());
      }
    });
    return Array.from(set);
  }, [feeHeads, combinedReceiptList]);

  useEffect(() => {
    if (reportAcademicYears.length > 0 && !reportAyFilter) {
      setReportAyFilter(reportAcademicYears[0]);
    }
  }, [reportAcademicYears, reportAyFilter]);

  // Base reports data filtered by AY, Search, Head, Mode, Date (without Account filter)
  const baseReportsData = useMemo(() => {
    let list = combinedReceiptList;
    if (reportSearch) {
      list = filterReceiptsBySearch(list, reportSearch);
    }
    return list.filter(r => {
      if (reportAyFilter && reportAyFilter !== "ALL" && r.academicYear !== reportAyFilter) {
        return false;
      }
      if (reportHeadFilter && (r.feeHead || "").trim().toLowerCase() !== reportHeadFilter.trim().toLowerCase()) {
        return false;
      }
      if (reportModeFilter) {
        const itemMode = (r.rawMode || getPaymentMode(r.rawRecord || r)).toLowerCase();
        const filterVal = reportModeFilter.toLowerCase();
        const matchesMode = itemMode === filterVal ||
          (filterVal === "gateway" && (itemMode === "gateway" || (r.mode || "").toLowerCase().includes("gateway"))) ||
          (filterVal === "online" && (itemMode === "online" || itemMode === "gateway" || r.isOnline)) ||
          (filterVal === "dd" && (itemMode === "dd" || (r.mode || "").toLowerCase().includes("dd") || (r.mode || "").toLowerCase().includes("draft"))) ||
          (r.mode || "").toLowerCase() === filterVal;
        if (!matchesMode) return false;
      }
      if (reportDateFrom || reportDateTo) {
        const pDate = getPaymentDateObj(r.rawRecord || r);
        if (!pDate || isNaN(pDate.getTime())) return false;
        if (reportDateFrom) {
          const from = new Date(reportDateFrom);
          from.setHours(0, 0, 0, 0);
          if (pDate < from) return false;
        }
        if (reportDateTo) {
          const to = new Date(reportDateTo);
          to.setHours(23, 59, 59, 999);
          if (pDate > to) return false;
        }
      }
      return true;
    });
  }, [combinedReceiptList, reportAyFilter, reportSearch, reportHeadFilter, reportModeFilter, reportDateFrom, reportDateTo, filterReceiptsBySearch]);

  // Comprehensive Account-wise Split metrics computed over baseReportsData
  const accountReportStats = useMemo(() => {
    let collegeTotal = 0;
    let collegeCount = 0;
    let collegeGateway = 0;
    let collegeCounter = 0;

    let coeTotal = 0;
    let coeCount = 0;
    let coeGateway = 0;

    baseReportsData.forEach(r => {
      const amt = Number(r.amount) || 0;
      const isGateway = r.rawMode === "gateway" || (r.mode || "").toLowerCase().includes("smartgateway");
      const isCoe = r.isCoe || r.accountNo === "76983";

      if (isCoe) {
        coeTotal += amt;
        coeCount += 1;
        coeGateway += amt;
      } else {
        collegeTotal += amt;
        collegeCount += 1;
        if (isGateway) collegeGateway += amt;
        else collegeCounter += amt;
      }
    });

    const grandTotal = collegeTotal + coeTotal;
    const grandCount = collegeCount + coeCount;
    const grandGateway = collegeGateway + coeGateway;
    const grandCounter = collegeCounter;

    return {
      grandTotal,
      grandCount,
      grandGateway,
      grandCounter,
      collegeTotal,
      collegeCount,
      collegeGateway,
      collegeCounter,
      coeTotal,
      coeCount,
      coeGateway,
    };
  }, [baseReportsData]);

  // Final filtered reports data taking into account the selected Account tab/filter
  const filteredReportsData = useMemo(() => {
    if (!reportAccountFilter || reportAccountFilter === "ALL") {
      return baseReportsData;
    }
    return baseReportsData.filter(r => {
      const isCoe = r.isCoe || r.accountNo === "76983";
      if (reportAccountFilter === "76980") return !isCoe;
      if (reportAccountFilter === "76983") return isCoe;
      return true;
    });
  }, [baseReportsData, reportAccountFilter]);

  const reportTotalAmount = useMemo(() => {
    return filteredReportsData.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  }, [filteredReportsData]);

  const handleExportReportsExcel = async () => {
    if (!filteredReportsData.length) {
      showToast("No report data to export", "error");
      return;
    }

    // Determine date range text
    let dateRangeStr = "All";
    if (reportDateFrom && reportDateTo) {
      dateRangeStr = `${formatExcelDate(reportDateFrom)} to ${formatExcelDate(reportDateTo)}`;
    } else if (reportDateFrom) {
      dateRangeStr = `From ${formatExcelDate(reportDateFrom)}`;
    } else if (reportDateTo) {
      dateRangeStr = `Up to ${formatExcelDate(reportDateTo)}`;
    } else {
      const dates = filteredReportsData
        .map(r => getPaymentDateObj(r.rawRecord || r))
        .filter(d => d && !isNaN(d.getTime()));
      if (dates.length > 0) {
        const minD = new Date(Math.min(...dates.map(d => d.getTime())));
        const maxD = new Date(Math.max(...dates.map(d => d.getTime())));
        dateRangeStr = minD.getTime() === maxD.getTime()
          ? formatExcelDate(minD)
          : `${formatExcelDate(minD)} to ${formatExcelDate(maxD)}`;
      }
    }

    // Determine payment mode text
    let modeDisplayStr = "All";
    if (reportModeFilter) {
      const mLow = reportModeFilter.toLowerCase();
      if (mLow === "gateway") modeDisplayStr = "hdfc smartgateway";
      else if (mLow === "dd") modeDisplayStr = "dd";
      else if (mLow === "upi") modeDisplayStr = "upi";
      else if (mLow === "cash") modeDisplayStr = "cash";
      else if (mLow === "online") modeDisplayStr = "online";
      else modeDisplayStr = reportModeFilter;
    }

    // Determine academic year text
    const ayDisplayStr = reportAyFilter && reportAyFilter !== "ALL"
      ? reportAyFilter.replace(/^AY\s*/i, "")
      : "All";

    // Dynamic fee head columns
    const canonicalOrder = [
      "Tuition Fee",
      "Other Fee",
      "Caution Deposit",
      "Admission Fee",
      "Exam Fee",
      "Placement Fee",
      "Bus Fee",
      "Hostel Fee"
    ];

    // 4 Fixed COE heads under "COE Breakup" (Exam Cell Account #76983)
    const coeHeadDefs = [
      { key: "ESE registration Fee", colName: "ESE REGISTRATION FEE", width: 24 },
      { key: "Photocopy Fee", colName: "PHOTOCOPY FEE", width: 18 },
      { key: "Revaluation Fee", colName: "REVALUATION FEE", width: 18 },
      { key: "Review Fee", colName: "REVIEW FEE", width: 16 }
    ];

    // Institutional fee heads under "Heads Breakup" (excluding COE heads)
    const presentHeadsSet = new Set(
      filteredReportsData
        .map(r => r.feeHead)
        .filter(Boolean)
        .filter(h => !coeHeadDefs.some(ch => ch.key.toLowerCase() === h.toLowerCase()))
    );

    const distinctInstHeads = Array.from(presentHeadsSet).sort((a, b) => {
      const ia = canonicalOrder.findIndex(c => c.toLowerCase() === a.toLowerCase());
      const ib = canonicalOrder.findIndex(c => c.toLowerCase() === b.toLowerCase());
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
    if (!distinctInstHeads.length) {
      distinctInstHeads.push("Tuition Fee", "Other Fee");
    }

    const formatFeeHeadColName = (headName) => {
      const upper = String(headName).trim().toUpperCase();
      if (upper === "TUITION FEE") return "TUITION FEES";
      if (upper === "OTHER FEE") return "OTHER FEES";
      if (upper === "ADMISSION FEE") return "ADMISSION FEES";
      return upper;
    };

    const isSemWiseHead = (headName) => {
      if (!headName) return false;
      const st = headSplitTypes[headName];
      if (st === "semester") return true;
      const cfg = feeConfigs.find(f => (f.head || f.feeHead)?.toLowerCase() === headName.toLowerCase());
      if (cfg?.splitType === "semester" || (cfg?.semester && cfg.semester !== "All")) return true;
      const lower = headName.toLowerCase();
      if (lower.includes("exam") || lower.includes("sem fee") || lower.includes("semester")) return true;
      return false;
    };

    // Column Order:
    // 1: S.No
    // 2: Register No
    // 3: Student (Next to Register No)
    // 4: Payment Mode (Next to Student)
    // 5: Batch
    // 6: Year (Roman numeral next to Batch)
    // 7: instalment (AY/Sem)
    // 8: Department
    // 9: Transaction Date
    // 10: Transaction No
    // 11-14: COE Breakup (ESE REGISTRATION FEE, PHOTOCOPY FEE, REVALUATION FEE, REVIEW FEE)
    // 15+: Heads Breakup (Institutional fee heads)
    // Last: Total Amount
    const baseHeaders = [
      "S.No",
      "Register No",
      "Student",
      "Payment Mode",
      "Batch",
      "Year",
      "instalment (AY/Sem)",
      "Department",
      "Transaction Date",
      "Transaction No"
    ];
    const coeHeadCols = coeHeadDefs.map(c => c.colName);
    const instHeadCols = distinctInstHeads.map(formatFeeHeadColName);
    const headers = [...baseHeaders, ...coeHeadCols, ...instHeadCols, "Total Amount"];
    const totalCols = headers.length;
    const grandTotalAmt = filteredReportsData.reduce((acc, r) => acc + (Number(r.amount) || 0), 0);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "CKCET Autonomous ERP";
    workbook.lastModifiedBy = "CKCET Accounts & Finance";
    workbook.created = new Date();
    workbook.modified = new Date();

    const worksheet = workbook.addWorksheet("Collection Report", {
      views: [
        {
          state: "frozen",
          xSplit: 0,
          ySplit: 9, // Freeze rows 1-9 so table header stays pinned during scroll!
          activeCell: "A10",
          showGridLines: true
        }
      ],
      pageSetup: {
        paperSize: 9, // A4
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0
      }
    });

    // ── Pre-calculate Column Widths & Mathematical Center for Logo ──
    const colWidths = [
      8,   // 1: S.No
      18,  // 2: Register No
      28,  // 3: Student
      22,  // 4: Payment Mode
      14,  // 5: Batch
      10,  // 6: Year
      22,  // 7: instalment (AY/Sem)
      38,  // 8: Department
      16,  // 9: Transaction Date
      34,  // 10: Transaction No
      ...coeHeadDefs.map(c => c.width || 22),
      ...distinctInstHeads.map(() => 18),
      20   // Total Amount
    ];

    const pxPerChar = 7.8;
    const totalSheetWidthPx = colWidths.reduce((sum, w) => sum + (w * pxPerChar), 0);
    const logoImgWidth = 550;
    const logoImgHeight = 58;
    const targetStartPx = Math.max(0, (totalSheetWidthPx - logoImgWidth) / 2);

    let accumPx = 0;
    let startColIndex = 0;
    for (let c = 0; c < colWidths.length; c++) {
      const colPx = colWidths[c] * pxPerChar;
      if (accumPx + colPx >= targetStartPx) {
        const remainder = targetStartPx - accumPx;
        startColIndex = c + (remainder / colPx);
        break;
      }
      accumPx += colPx;
    }

    // ── Row 1–3: Centered Institution Logo Banner (No redundant text) ──
    worksheet.getRow(1).height = 22;
    worksheet.getRow(2).height = 22;
    worksheet.getRow(3).height = 18;
    for (let r = 1; r <= 3; r++) {
      for (let c = 1; c <= totalCols; c++) {
        worksheet.getCell(r, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } };
      }
    }

    let hasLogo = false;
    try {
      const resp = await fetch("/logo.png");
      if (resp.ok) {
        const blob = await resp.blob();
        const base64Data = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
        if (base64Data) {
          const imageId = workbook.addImage({
            base64: base64Data,
            extension: "png"
          });
          worksheet.addImage(imageId, {
            tl: { col: startColIndex, row: 0.1 },
            ext: { width: logoImgWidth, height: logoImgHeight }
          });
          hasLogo = true;
        }
      }
    } catch (err) {
      console.warn("Could not load /logo.png for Excel export:", err);
    }

    // Fallback only if logo image failed to load
    if (!hasLogo) {
      worksheet.mergeCells(1, 1, 1, totalCols);
      const colNameCell = worksheet.getCell(1, 1);
      colNameCell.value = "C.K. COLLEGE OF ENGINEERING & TECHNOLOGY";
      colNameCell.font = { name: "Segoe UI", size: 14, bold: true, color: { argb: "FF120C7A" } };
      colNameCell.alignment = { horizontal: "center", vertical: "middle" };

      worksheet.mergeCells(2, 1, 2, totalCols);
      const colAffCell = worksheet.getCell(2, 1);
      colAffCell.value = "(An Autonomous Institution | Approved by AICTE, New Delhi | Affiliated to Anna University, Chennai)";
      colAffCell.font = { name: "Segoe UI", size: 9, bold: false, color: { argb: "FF475569" } };
      colAffCell.alignment = { horizontal: "center", vertical: "middle" };

      worksheet.mergeCells(3, 1, 3, totalCols);
      const colAddrCell = worksheet.getCell(3, 1);
      colAddrCell.value = "Jayaram Nagar, Chellangkuppam, Cuddalore, Tamil Nadu 607003";
      colAddrCell.font = { name: "Segoe UI", size: 8.5, italic: true, color: { argb: "FF64748B" } };
      colAddrCell.alignment = { horizontal: "center", vertical: "middle" };
    }

    // ── Row 4: Executive Report Title Bar ──
    const row4 = worksheet.getRow(4);
    row4.height = 28;
    worksheet.mergeCells(4, 1, 4, totalCols);
    const titleCell = worksheet.getCell(4, 1);
    titleCell.value = "FEE HEAD-WISE COLLECTION & AUDIT RECONCILIATION REPORT";
    titleCell.font = { name: "Segoe UI", size: 12, bold: true, color: { argb: "FFFFFFFF" } };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF120C7A" } };

    // ── Rows 5 & 6: Executive Metadata Summary Card ──
    worksheet.getRow(5).height = 20;
    worksheet.getRow(6).height = 20;

    const accountDisplayName = reportAccountFilter === "76980"
      ? "College Account #76980 Only"
      : reportAccountFilter === "76983"
        ? "Exam Cell Account #76983 Only"
        : "All Accounts (#76980 College & #76983 COE Consolidated)";

    // Style function for metadata cells
    const setMetaRow = (rNum, cells) => {
      cells.forEach(({ sCol, eCol, label, val, isHighlight, isBold }) => {
        if (eCol > sCol) worksheet.mergeCells(rNum, sCol, rNum, eCol);
        const cell = worksheet.getCell(rNum, sCol);
        cell.value = `${label ? label + " " : ""}${val || "—"}`;
        cell.font = {
          name: "Segoe UI",
          size: isHighlight ? 10 : 9,
          bold: Boolean(label || isBold || isHighlight),
          color: { argb: isHighlight ? "FF065F46" : (label ? "FF334155" : "FF0F172A") }
        };
        cell.alignment = { horizontal: "left", vertical: "middle" };
      });
      // Fill background for row
      for (let c = 1; c <= totalCols; c++) {
        const cell = worksheet.getCell(rNum, c);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
      }
    };

    setMetaRow(5, [
      { sCol: 1, eCol: 4, label: "Report Period :", val: dateRangeStr },
      { sCol: 5, eCol: 6, label: "Academic Year :", val: ayDisplayStr },
      { sCol: 7, eCol: 9, label: "Payment Mode :", val: modeDisplayStr },
      { sCol: 10, eCol: totalCols, label: "Account Scope :", val: accountDisplayName, isBold: true }
    ]);

    const generatedTimestamp = `${formatExcelDate(new Date())} ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
    setMetaRow(6, [
      { sCol: 1, eCol: 4, label: "Generated On :", val: generatedTimestamp },
      { sCol: 5, eCol: 6, label: "Programme :", val: "All Programmes" },
      { sCol: 7, eCol: 9, label: "Total Transactions :", val: `${filteredReportsData.length} entries` },
      { sCol: 10, eCol: totalCols, label: "Total Collection :", val: `₹ ${grandTotalAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, isHighlight: true }
    ]);

    // Border across metadata box
    for (let c = 1; c <= totalCols; c++) {
      worksheet.getCell(5, c).border = {
        top: { style: "thin", color: { argb: "FFCBD5E1" } },
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        left: c === 1 ? { style: "thin", color: { argb: "FFCBD5E1" } } : undefined,
        right: c === totalCols ? { style: "thin", color: { argb: "FFCBD5E1" } } : undefined
      };
      worksheet.getCell(6, c).border = {
        bottom: { style: "medium", color: { argb: "FF94A3B8" } },
        left: c === 1 ? { style: "thin", color: { argb: "FFCBD5E1" } } : undefined,
        right: c === totalCols ? { style: "thin", color: { argb: "FFCBD5E1" } } : undefined
      };
    }

    // Row 7: Blank spacer row
    worksheet.getRow(7).height = 10;

    // ── Row 8: Tier 1 Section Headers ──
    const row8 = worksheet.getRow(8);
    row8.height = 26;

    // A. Cols 1 to 10: Transaction & Candidate Details
    worksheet.mergeCells(8, 1, 8, 10);
    const candGrpCell = worksheet.getCell(8, 1);
    candGrpCell.value = "TRANSACTION & CANDIDATE DETAILS";
    candGrpCell.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FFFFFFFF" } };
    candGrpCell.alignment = { horizontal: "center", vertical: "middle" };
    for (let c = 1; c <= 10; c++) {
      const cell = worksheet.getCell(8, c);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } }; // Slate 800
      cell.border = {
        top: { style: "thin", color: { argb: "FF475569" } },
        left: { style: "thin", color: { argb: "FF475569" } },
        bottom: { style: "thin", color: { argb: "FF475569" } },
        right: { style: "thin", color: { argb: "FF475569" } }
      };
    }

    // B. Cols 11 to 14: COE Breakup (A/C #76983)
    const coeStartCol = 11;
    const coeEndCol = 14;
    worksheet.mergeCells(8, coeStartCol, 8, coeEndCol);
    const coeBreakupCell = worksheet.getCell(8, coeStartCol);
    coeBreakupCell.value = "COE BREAKUP (A/C #76983 - EXAM CELL)";
    coeBreakupCell.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FFFFFFFF" } };
    coeBreakupCell.alignment = { horizontal: "center", vertical: "middle" };
    for (let c = coeStartCol; c <= coeEndCol; c++) {
      const cell = worksheet.getCell(8, c);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF312E81" } }; // Deep Indigo
      cell.border = {
        top: { style: "thin", color: { argb: "FF4338CA" } },
        left: { style: "thin", color: { argb: "FF4338CA" } },
        bottom: { style: "thin", color: { argb: "FF4338CA" } },
        right: { style: "thin", color: { argb: "FF4338CA" } }
      };
    }

    // C. Cols 15 to (14 + distinctInstHeads.length): Institutional Heads Breakup (A/C #76980)
    const instStartCol = 15;
    const instEndCol = 14 + distinctInstHeads.length;
    if (distinctInstHeads.length > 1) {
      worksheet.mergeCells(8, instStartCol, 8, instEndCol);
    }
    const instBreakupCell = worksheet.getCell(8, instStartCol);
    instBreakupCell.value = "INSTITUTIONAL HEADS BREAKUP (A/C #76980 - COLLEGE)";
    instBreakupCell.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FFFFFFFF" } };
    instBreakupCell.alignment = { horizontal: "center", vertical: "middle" };
    for (let c = instStartCol; c <= instEndCol; c++) {
      const cell = worksheet.getCell(8, c);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } }; // Deep Blue
      cell.border = {
        top: { style: "thin", color: { argb: "FF2563EB" } },
        left: { style: "thin", color: { argb: "FF2563EB" } },
        bottom: { style: "thin", color: { argb: "FF2563EB" } },
        right: { style: "thin", color: { argb: "FF2563EB" } }
      };
    }

    // D. Last Column: Total Amount (Vertical merge across Row 8 & 9)
    const totalColIdx = 15 + distinctInstHeads.length;
    worksheet.mergeCells(8, totalColIdx, 9, totalColIdx);
    const totalHdrCell = worksheet.getCell(8, totalColIdx);
    totalHdrCell.value = "TOTAL AMOUNT (₹)";
    totalHdrCell.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    totalHdrCell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    [8, 9].forEach(r => {
      const cell = worksheet.getCell(r, totalColIdx);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF065F46" } }; // Deep Emerald
      cell.border = {
        top: { style: "thin", color: { argb: "FF047857" } },
        left: { style: "thin", color: { argb: "FF047857" } },
        bottom: { style: "medium", color: { argb: "FF0F172A" } },
        right: { style: "thin", color: { argb: "FF047857" } }
      };
    });

    // ── Row 9: Tier 2 Column Sub-headers ──
    const row9 = worksheet.getRow(9);
    row9.height = 28;

    headers.forEach((h, idx) => {
      const colNum = idx + 1;
      if (colNum === totalColIdx) return; // Already merged vertically with Row 8

      const cell = row9.getCell(colNum);
      cell.value = h;
      cell.font = { name: "Segoe UI", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
      const isCenter = h === "S.No" || h === "Year" || h === "Transaction Date" || h === "Batch";
      const isNum = coeHeadCols.includes(h) || instHeadCols.includes(h);
      cell.alignment = {
        vertical: "middle",
        horizontal: isCenter ? "center" : (isNum ? "right" : "left"),
        wrapText: true
      };

      // Color coding per section
      if (colNum <= 10) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF334155" } }; // Slate 700
      } else if (colNum <= 14) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4338CA" } }; // Indigo 700
      } else {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2563EB" } }; // Blue 600
      }

      cell.border = {
        top: { style: "thin", color: { argb: "FF64748B" } },
        left: { style: "thin", color: { argb: "FF64748B" } },
        bottom: { style: "medium", color: { argb: "FF0F172A" } },
        right: { style: "thin", color: { argb: "FF64748B" } }
      };
    });

    // ── Data Rows (Row 10 onwards) with Zebra Striping ──
    filteredReportsData.forEach((r, i) => {
      const rowNum = 10 + i;
      const row = worksheet.getRow(rowNum);
      row.height = 22;

      const isEven = i % 2 === 0;
      const rowBgColor = isEven ? "FFFFFFFF" : "FFF8FAFC"; // Crisp White vs Soft Slate 50
      const rowFill = { type: "pattern", pattern: "solid", fgColor: { argb: rowBgColor } };

      const sIdKey = (r.studentId || "").trim().toLowerCase();
      const exKey = (r.examNumber || "").trim().toLowerCase();
      const nameKey = (r.studentName || "").trim().toLowerCase();
      const matchedStudent =
        (sIdKey ? studentLookup.get(sIdKey) : null) ||
        (exKey ? studentLookup.get(exKey) : null) ||
        (nameKey ? studentLookup.get(nameKey) : null);

      const regNo = (r.examNumber && r.examNumber !== "—")
        ? r.examNumber
        : (matchedStudent?.regNo || matchedStudent?.registerNumber || matchedStudent?.examNumber || "—");

      // Professional formatted payment mode
      let modeFormatted = "Online";
      const rawMode = (r.rawMode || r.mode || getPaymentMode(r.rawRecord || r) || "").toLowerCase();
      if (rawMode.includes("smartgateway") || rawMode.includes("gateway") || r.isOnline || r.isCoe) {
        modeFormatted = "HDFC SmartGateway";
      } else if (rawMode.includes("dd")) {
        modeFormatted = "Demand Draft (DD)";
      } else if (rawMode.includes("upi")) {
        modeFormatted = "UPI Payment";
      } else if (rawMode.includes("cash")) {
        modeFormatted = "Cash (Counter)";
      } else if (rawMode.includes("cheque")) {
        modeFormatted = "Cheque";
      } else {
        modeFormatted = (r.mode || "Online");
      }

      // Student name (avoid raw email addresses)
      let studentName = (r.studentName || matchedStudent?.displayName || matchedStudent?.studentName || "Student").toString().trim();
      if (studentName.includes("@") && matchedStudent) {
        studentName = matchedStudent.displayName || matchedStudent.studentName || studentName;
      }
      studentName = studentName.toUpperCase();

      const dept = displayDept(r.department || matchedStudent?.department || "—");
      const batch = deriveBatch(r.batch || matchedStudent?.batch, regNo, dept);

      // Year column (Roman numeral: I, II, III, IV)
      const recordAy = r.academicYear || reportAyFilter || "2026-2027";
      const studyYear = deriveStudyYear(batch, recordAy);

      // Installment (AY/Sem) logic
      const cleanAy = (r.academicYear || "2026-2027").replace(/^AY\s*/i, "").trim();
      let installmentText = cleanAy;
      if (isSemWiseHead(r.feeHead) || r.isCoe) {
        const semNum = r.semester || r.sem || r.rawRecord?.semester || r.rawRecord?.sem || matchedStudent?.semester || matchedStudent?.currentSemester || "";
        if (semNum) {
          const semLabel = String(semNum).toLowerCase().startsWith("sem") ? semNum : `Sem ${semNum}`;
          installmentText = `${cleanAy} / ${semLabel}`;
        }
      }

      const pDate = getPaymentDateObj(r.rawRecord || r);
      const dateFormatted = formatExcelDate(pDate);
      const isGatewayMode = modeFormatted === "HDFC SmartGateway" || r.isOnline || !!r.rawRecord?.hdfcOrderId || r.isCoe;
      const nonGatewayRef = r.refNo || r.remarks || r.rawRecord?.refNo || r.rawRecord?.remarks;
      const rawTxnNo = isGatewayMode
        ? (r.rawRecord?.orderId || r.orderId || r.rawRecord?.transactionId || r.rawRecord?.receiptNo || r.rawRecord?.gatewayResponse?.epgTxnId || r.id || "—")
        : (nonGatewayRef || "—");
      const txnNo = isGatewayMode
        ? String(rawTxnNo).replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim()
        : String(rawTxnNo).toUpperCase().trim();
      const amt = Number(r.amount) || 0;

      // Col 1: S.No
      const c1 = row.getCell(1);
      c1.value = i + 1;
      c1.alignment = { horizontal: "center", vertical: "middle" };
      c1.font = { name: "Segoe UI", size: 9, color: { argb: "FF64748B" } };

      // Col 2: Register No
      const c2 = row.getCell(2);
      c2.value = regNo;
      c2.alignment = { horizontal: "center", vertical: "middle" };
      c2.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FF0F172A" } };

      // Col 3: Student
      const c3 = row.getCell(3);
      c3.value = studentName;
      c3.alignment = { horizontal: "left", vertical: "middle" };
      c3.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FF1E293B" } };

      // Col 4: Payment Mode
      const c4 = row.getCell(4);
      c4.value = modeFormatted;
      c4.alignment = { horizontal: "left", vertical: "middle" };
      c4.font = { name: "Segoe UI", size: 9, color: { argb: "FF334155" } };

      // Col 5: Batch
      const c5 = row.getCell(5);
      c5.value = batch;
      c5.alignment = { horizontal: "center", vertical: "middle" };
      c5.font = { name: "Segoe UI", size: 9, color: { argb: "FF334155" } };

      // Col 6: Year (Roman numeral)
      const c6 = row.getCell(6);
      c6.value = studyYear;
      c6.alignment = { horizontal: "center", vertical: "middle" };
      c6.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FF0F172A" } };

      // Col 7: Instalment (AY/Sem)
      const c7 = row.getCell(7);
      c7.value = installmentText;
      c7.alignment = { horizontal: "center", vertical: "middle" };
      c7.font = { name: "Segoe UI", size: 9, color: { argb: "FF334155" } };

      // Col 8: Department
      const c8 = row.getCell(8);
      c8.value = dept;
      c8.alignment = { horizontal: "left", vertical: "middle" };
      c8.font = { name: "Segoe UI", size: 9, color: { argb: "FF1E293B" } };

      // Col 9: Transaction Date
      const c9 = row.getCell(9);
      c9.value = dateFormatted;
      c9.alignment = { horizontal: "center", vertical: "middle" };
      c9.font = { name: "Segoe UI", size: 9, color: { argb: "FF334155" } };

      // Col 10: Transaction No
      const c10 = row.getCell(10);
      c10.value = txnNo;
      c10.alignment = { horizontal: "left", vertical: "middle" };
      c10.font = { name: "Consolas", size: 8.5, color: { argb: "FF475569" } };

      // COE Breakup cells (Cols 11-14)
      coeHeadDefs.forEach((cDef, cIdx) => {
        const cell = row.getCell(11 + cIdx);
        if ((r.feeHead || "").trim().toLowerCase() === cDef.key.trim().toLowerCase()) {
          cell.value = amt;
          cell.numFmt = "#,##0.00";
          cell.alignment = { horizontal: "right", vertical: "middle" };
          cell.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FF1E1B4B" } };
        } else {
          cell.value = "—";
          cell.alignment = { horizontal: "center", vertical: "middle" };
          cell.font = { name: "Segoe UI", size: 9, color: { argb: "FF94A3B8" } };
        }
      });

      // Institutional Heads Breakup cells (Cols 15+)
      distinctInstHeads.forEach((h, hIdx) => {
        const cell = row.getCell(15 + hIdx);
        if ((r.feeHead || "").trim().toLowerCase() === h.trim().toLowerCase()) {
          cell.value = amt;
          cell.numFmt = "#,##0.00";
          cell.alignment = { horizontal: "right", vertical: "middle" };
          cell.font = { name: "Segoe UI", size: 9.5, bold: true, color: { argb: "FF0F172A" } };
        } else {
          cell.value = "—";
          cell.alignment = { horizontal: "center", vertical: "middle" };
          cell.font = { name: "Segoe UI", size: 9, color: { argb: "FF94A3B8" } };
        }
      });

      // Total Amount cell
      const totalCell = row.getCell(totalColIdx);
      totalCell.value = amt;
      totalCell.numFmt = "#,##0.00";
      totalCell.alignment = { horizontal: "right", vertical: "middle" };
      totalCell.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FF065F46" } };

      // Apply row fills and crisp borders
      for (let c = 1; c <= totalCols; c++) {
        const cell = row.getCell(c);
        if (c === totalColIdx) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: isEven ? "FFF0FDF4" : "FFDCFCE7" } };
        } else {
          cell.fill = rowFill;
        }
        cell.border = {
          top: { style: "thin", color: { argb: "FFE2E8F0" } },
          bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
          left: { style: "thin", color: { argb: "FFE2E8F0" } },
          right: { style: "thin", color: { argb: "FFE2E8F0" } }
        };
      }
    });

    // ── Grand Total Row ──
    const totalRowIndex = 10 + filteredReportsData.length;
    const totalRow = worksheet.getRow(totalRowIndex);
    totalRow.height = 26;

    // Merge Cols 1 to 10 for label
    worksheet.mergeCells(totalRowIndex, 1, totalRowIndex, 10);
    const gLabelCell = totalRow.getCell(1);
    gLabelCell.value = "GRAND TOTAL COLLECTION (ALL ACCOUNTS)";
    gLabelCell.font = { name: "Segoe UI", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
    gLabelCell.alignment = { horizontal: "right", vertical: "middle" };
    for (let c = 1; c <= 10; c++) {
      totalRow.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
    }

    // COE Head Sums (Cols 11-14)
    coeHeadDefs.forEach((cDef, cIdx) => {
      const sum = filteredReportsData
        .filter(r => (r.feeHead || "").trim().toLowerCase() === cDef.key.trim().toLowerCase())
        .reduce((acc, r) => acc + (Number(r.amount) || 0), 0);
      const cell = totalRow.getCell(11 + cIdx);
      if (sum > 0) {
        cell.value = sum;
        cell.numFmt = "#,##0.00";
        cell.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
        cell.alignment = { horizontal: "right", vertical: "middle" };
      } else {
        cell.value = "—";
        cell.font = { name: "Segoe UI", size: 9, color: { argb: "FF94A3B8" } };
        cell.alignment = { horizontal: "center", vertical: "middle" };
      }
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E1B4B" } };
    });

    // Institutional Head Sums (Cols 15+)
    distinctInstHeads.forEach((h, hIdx) => {
      const sum = filteredReportsData
        .filter(r => (r.feeHead || "").trim().toLowerCase() === h.trim().toLowerCase())
        .reduce((acc, r) => acc + (Number(r.amount) || 0), 0);
      const cell = totalRow.getCell(15 + hIdx);
      if (sum > 0) {
        cell.value = sum;
        cell.numFmt = "#,##0.00";
        cell.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
        cell.alignment = { horizontal: "right", vertical: "middle" };
      } else {
        cell.value = "—";
        cell.font = { name: "Segoe UI", size: 9, color: { argb: "FF94A3B8" } };
        cell.alignment = { horizontal: "center", vertical: "middle" };
      }
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
    });

    // Total Amount sum
    const grandCell = totalRow.getCell(totalColIdx);
    grandCell.value = grandTotalAmt;
    grandCell.numFmt = "#,##0.00";
    grandCell.font = { name: "Segoe UI", size: 11.5, bold: true, color: { argb: "FFFFFFFF" } };
    grandCell.alignment = { horizontal: "right", vertical: "middle" };
    grandCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF047857" } }; // Rich Emerald

    for (let c = 1; c <= totalCols; c++) {
      totalRow.getCell(c).border = {
        top: { style: "medium", color: { argb: "FFCBD5E1" } },
        bottom: { style: "double", color: { argb: "FF000000" } }, // Official GAAP Accounting Double Line
        left: { style: "thin", color: { argb: "FF334155" } },
        right: { style: "thin", color: { argb: "FF334155" } }
      };
    }

    // ── Audit Footer Note ──
    const footerRowIdx = totalRowIndex + 2;
    worksheet.getRow(footerRowIdx).height = 18;
    worksheet.mergeCells(footerRowIdx, 1, footerRowIdx, totalCols);
    const footerCell = worksheet.getCell(footerRowIdx, 1);
    footerCell.value = `* CONFIDENTIAL RECORD • Generated from CKCET Autonomous ERP System on ${formatExcelDate(new Date())} • Official Accounts & Audit Reconciliation Copy`;
    footerCell.font = { name: "Segoe UI", size: 8.5, italic: true, color: { argb: "FF64748B" } };
    footerCell.alignment = { horizontal: "left", vertical: "middle" };

    // ── Enable Excel Native Auto-Filter on Table Headers ──
    worksheet.autoFilter = {
      from: { row: 9, column: 1 },
      to: { row: 9, column: totalCols }
    };

    // ── Professional Column Widths ──
    worksheet.getColumn(1).width = 8;   // S.No
    worksheet.getColumn(2).width = 18;  // Register No
    worksheet.getColumn(3).width = 28;  // Student
    worksheet.getColumn(4).width = 22;  // Payment Mode
    worksheet.getColumn(5).width = 14;  // Batch
    worksheet.getColumn(6).width = 10;  // Year
    worksheet.getColumn(7).width = 22;  // instalment (AY/Sem)
    worksheet.getColumn(8).width = 38;  // Department (wide enough for long titles)
    worksheet.getColumn(9).width = 16;  // Transaction Date
    worksheet.getColumn(10).width = 34; // Transaction No (wide enough for order IDs)
    // COE Heads (Cols 11-14)
    coeHeadDefs.forEach((cDef, idx) => {
      worksheet.getColumn(11 + idx).width = 22;
    });
    // Institutional Heads (Cols 15+)
    distinctInstHeads.forEach((_, idx) => {
      worksheet.getColumn(15 + idx).width = 18;
    });
    // Total Amount
    worksheet.getColumn(totalColIdx).width = 20;

    // Trigger browser file download
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const dateLabel = new Date().toISOString().replace(/[:.]/g, "-");
    a.download = `Fee_Headwise_Collection_Report_${dateLabel}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Fee Headwise Collection Report exported successfully to Excel");
  };

  const handleOpenFeeRangeModal = (existing = null) => {
    if (existing) {
      setEditFeeRangeId(existing.id);
      setFeeRangeForm({
        startDate: existing.startDate || "",
        endDate: existing.endDate || "",
        academicYear: existing.academicYear || "",
      });
    } else {
      setEditFeeRangeId(null);
      setFeeRangeForm({
        startDate: "",
        endDate: "",
        academicYear: "",
      });
    }
    setShowFeeRangeModal(true);
  };

  const handleSaveFeeRange = async () => {
    const ay = (feeRangeForm.academicYear || "").trim();
    if (!feeRangeForm.startDate || !feeRangeForm.endDate || !ay) {
      showToast("Please enter Start Date, End Date, and Academic Year.", "error");
      return;
    }
    if (new Date(feeRangeForm.endDate) < new Date(feeRangeForm.startDate)) {
      showToast("End date cannot be before start date.", "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        startDate: feeRangeForm.startDate,
        endDate: feeRangeForm.endDate,
        academicYear: ay,
        updatedAt: serverTimestamp(),
      };
      if (editFeeRangeId) {
        await updateDoc(doc(db, "fee_semester_config", editFeeRangeId), payload);
        showToast("Fee Audit Range updated successfully.");
      } else {
        await addDoc(collection(db, "fee_semester_config"), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        showToast("Fee Audit Range added successfully.");
      }
      setShowFeeRangeModal(false);
      setEditFeeRangeId(null);
    } catch (err) {
      console.error("Save fee range error:", err);
      showToast("Failed to save Fee Audit Range.", "error");
    } finally {
      setSaving(false);
    }
  };

  const tabs = [
    { id: "structure", label: "Fee Structure", icon: Building2 },
    { id: "collect", label: "Collect Payment", icon: IndianRupee },
    { id: "receipts", label: "Receipts", icon: FileText },
    { id: "concessions", label: "Concessions", icon: Percent },
    { id: "reports", label: "Reports", icon: BarChart3 },
    { id: "transport", label: "Transport Configuration", icon: Bus },
    { id: "calendar", label: "Fee Range", icon: CalendarDays },
  ];

  return (
    <Layout title="Fee Operations">
      {toast.show && (
        <div className={`fixed top-20 left-1/2 -translate-x-1/2 z-50 px-6 py-3 rounded-xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-top-4 ${toast.type === 'success' ? 'bg-green-100 text-green-800 border border-green-200' : 'bg-red-100 text-red-800 border border-red-200'}`}>
          {toast.type === 'success' ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
          <span className="font-bold">{toast.message}</span>
        </div>
      )}

      <div className="no-print p-3 sm:p-4 md:p-6 w-full space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2 bg-zinc-100 p-1 rounded-xl border border-zinc-200 w-fit">
            {tabs.map(t => (
              <button key={t.id} onClick={() => handleTabChange(t.id)}
                className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 ${tab === t.id ? "bg-white text-[#120c7a] shadow-sm" : "text-zinc-500 hover:text-zinc-700"}`}>
                <t.icon size={15} /> {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setRecoveryOrderId("");
              setRecoveryResult(null);
              setShowRecoveryModal(true);
            }}
            className="px-4 py-2 bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-900 hover:from-blue-800 hover:to-indigo-950 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-2 cursor-pointer ml-auto"
            title="Independently query HDFC SmartGateway and recover missing or unconfirmed payment"
          >
            <ShieldCheck size={15} />
            <span>Verify / Recover Payment</span>
          </button>
        </div>

        {/* TAB 1: Fee Structure */}
        {tab === "structure" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <select value={feeFilter.programme} onChange={e => setFeeFilter({ ...feeFilter, programme: e.target.value, department: "", batch: "", academicYear: "" })}
                className="px-3 py-1.5 bg-white border border-zinc-200 rounded-lg text-[11px] font-bold outline-none focus:ring-2 focus:ring-blue-100">
                <option value="">All Programmes</option>
                {filterOptions.programmes.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
              <select value={feeFilter.department} onChange={e => setFeeFilter({ ...feeFilter, department: e.target.value, batch: "", academicYear: "" })}
                className="px-3 py-1.5 bg-white border border-zinc-200 rounded-lg text-[11px] font-bold outline-none focus:ring-2 focus:ring-blue-100">
                <option value="">All Departments</option>
                {filterOptions.departments.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
              <select value={feeFilter.batch} onChange={e => setFeeFilter({ ...feeFilter, batch: e.target.value, academicYear: "" })}
                className="px-3 py-1.5 bg-white border border-zinc-200 rounded-lg text-[11px] font-bold outline-none focus:ring-2 focus:ring-blue-100">
                <option value="">All Batches</option>
                {filterOptions.batches.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
              <select value={feeFilter.academicYear} onChange={e => setFeeFilter({ ...feeFilter, academicYear: e.target.value })}
                className="px-3 py-1.5 bg-white border border-zinc-200 rounded-lg text-[11px] font-bold outline-none focus:ring-2 focus:ring-blue-100">
                <option value="">All Academic Years</option>
                {filterOptions.academicYears.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              {Object.values(feeFilter).some(v => v) && (
                <button onClick={() => setFeeFilter({ programme: "", department: "", batch: "", academicYear: "" })}
                  className="px-3 py-1.5 text-[11px] font-bold text-zinc-400 hover:text-zinc-600">
                  ✕ Clear
                </button>
              )}
              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowNetkampusModal(true);
                    setNetkampusTab("template");
                  }}
                  className="px-4 py-2 bg-purple-50 hover:bg-purple-100 text-purple-900 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all border border-purple-200 shadow-sm cursor-pointer"
                  title="Bulk upload prior student fee payments settled via Netkampus / UPI before ERP rollout"
                >
                  <UploadCloud size={14} className="text-purple-700" />
                  Bulk Fee Upload (Netkampus)
                  {netkampusSettlements.length > 0 && (
                    <span className="ml-1 px-1.5 py-0.2 bg-purple-200 text-purple-900 text-[10px] font-extrabold rounded-full">
                      {netkampusSettlements.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowOpeningDuesModal(true);
                    setOpeningDuesTab("template");
                  }}
                  className="px-4 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all border border-amber-200 shadow-sm cursor-pointer"
                  title="Download batch-wise Excel template and import previous academic year dues"
                >
                  <FileSpreadsheet size={14} className="text-amber-700" />
                  Import Previous Dues (Excel)
                  {openingDues.length > 0 && (
                    <span className="ml-1 px-1.5 py-0.2 bg-amber-200 text-amber-900 text-[10px] font-extrabold rounded-full">
                      {openingDues.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowScholarshipSettlementModal(true)}
                  className="px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all border border-emerald-200 shadow-sm cursor-pointer"
                  title="Direct Government Scholarship Settlement (FG / PMSS / 7.5% Quota)"
                >
                  <Landmark size={14} className="text-emerald-700" />
                  <span>Direct Scholarship Settlement</span>
                </button>
                <button onClick={() => setShowHeadModal(true)}
                  className="px-4 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all border border-zinc-200">
                  <Tags size={14} /> Manage Fee Heads
                </button>
                <button onClick={() => { setEditFeeId(null); setFeeForm({ programme: "", batch: "", academicYear: "", semester: "", department: "", quota: "", studentCategory: "", head: "", amount: "" }); setShowFeeModal(true); }}
                  className="px-4 py-2 bg-[#120c7a] text-white text-xs font-bold rounded-xl hover:bg-blue-900 flex items-center gap-1.5 shadow-lg shadow-[#120c7a]/20">
                  <Plus size={14} /> Add Fee Entry
                </button>
              </div>
            </div>
            <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left" style={{ borderCollapse: 'collapse' }}>
                  <thead>
                    <tr className="bg-zinc-50">
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Programme</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Dept</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Batch</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Academic Year</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Sem</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Fee Head</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Quota</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Category</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-right border border-zinc-200">Amount</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center border border-zinc-200">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {filteredFeeConfigs.length === 0 ? (
                      <tr><td colSpan={10} className="px-4 py-10 text-center text-zinc-400 text-sm border border-zinc-200">{feeConfigs.length === 0 ? "No fee structures configured. Add your first fee entry." : "No entries match the selected filters."}</td></tr>
                    ) : groupedRows.flatMap((group) => {
                      const totalRows = group.yearGroups.reduce((s, yg) => s + yg.headGroups.reduce((h, hg) => h + hg.rows.length, 0), 0);
                      let batchRowIdx = 0;
                      return group.yearGroups.flatMap((yg) => {
                        const yearRows = yg.headGroups.reduce((s, hg) => s + hg.rows.length, 0);
                        let yearRowIdx = 0;
                        return yg.headGroups.flatMap((hg) => hg.rows.map((f, idx) => {
                          const isFirstBatchRow = batchRowIdx === 0;
                          const isFirstYearRow = yearRowIdx === 0;
                          const isFirstHeadRow = idx === 0;
                          const tr = (
                            <tr key={f.id || `${group.key}_${yg.key}_${hg.head}_${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                              {isFirstBatchRow ? (
                                <>
                                  <td className="px-4 py-3 text-sm font-medium text-zinc-700 align-middle border border-zinc-200" rowSpan={totalRows}>{f.programme}</td>
                                  <td className="px-4 py-3 text-sm text-zinc-600 align-middle border border-zinc-200" rowSpan={totalRows}>{f.department || "All"}</td>
                                  <td className="px-4 py-3 text-sm text-zinc-600 align-middle border border-zinc-200" rowSpan={totalRows}>{f.batch}</td>
                                </>
                              ) : null}
                              {isFirstYearRow ? (
                                <td className="px-4 py-3 text-sm text-zinc-600 align-middle border border-zinc-200" rowSpan={yearRows}>{yg.academicYear || "—"}</td>
                              ) : null}
                              <td className="px-4 py-3 text-sm text-zinc-600 border border-zinc-200">{f.semester}</td>
                              {isFirstHeadRow ? (
                                <td className="px-4 py-3 border border-zinc-200 align-middle" rowSpan={hg.rows.length}><span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-lg text-[10px] font-bold">{hg.head}</span></td>
                              ) : null}
                              <td className="px-4 py-3 text-sm text-zinc-600 border border-zinc-200">{f.quota || "All"}</td>
                              <td className="px-4 py-3 text-sm border border-zinc-200">
                                {f.studentCategory && f.studentCategory.trim().toLowerCase() !== "all" ? (
                                  <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold inline-block ${
                                    f.studentCategory.toLowerCase().includes("lateral")
                                      ? "bg-purple-50 text-purple-700 border border-purple-200"
                                      : f.studentCategory.toLowerCase().includes("regular")
                                      ? "bg-blue-50 text-blue-700 border border-blue-200"
                                      : "bg-amber-50 text-amber-700 border border-amber-200"
                                  }`}>
                                    {f.studentCategory}
                                  </span>
                                ) : (
                                  <span className="text-zinc-400 text-xs font-medium">All Categories</span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right text-sm font-black text-zinc-800 border border-zinc-200">₹{(f.amount || 0).toLocaleString()}</td>
                              <td className="px-4 py-3 text-center border border-zinc-200">
                                <div className="flex gap-1 justify-center">
                                  <button onClick={() => { setEditFeeId(f.id); setFeeForm(f); setShowFeeModal(true); }} className="p-1.5 hover:bg-blue-50 rounded-lg text-zinc-400 hover:text-blue-600"><Edit3 size={14} /></button>
                                  <button onClick={async () => { try { await deleteDoc(doc(db, "fee_configurations", f.id)); showToast("Deleted"); } catch (e) { showToast("Error", "error"); } }} className="p-1.5 hover:bg-red-50 rounded-lg text-zinc-400 hover:text-red-600"><Trash2 size={14} /></button>
                                </div>
                              </td>
                            </tr>
                          );
                          batchRowIdx++;
                          yearRowIdx++;
                          return tr;
                        }));
                      });
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Collect Payment */}
        {tab === "collect" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Student Search */}
            <div className="lg:col-span-4 xl:col-span-3 bg-white rounded-2xl shadow-sm border border-zinc-200 p-5">
              <button
                type="button"
                onClick={() => setShowScholarshipSettlementModal(true)}
                className="w-full mb-2.5 px-3.5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl text-xs font-bold flex items-center justify-between shadow-md shadow-emerald-600/20 transition-all cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Landmark size={15} className="text-amber-300" />
                  <span>Govt Scholarship Settlement</span>
                </span>
                <span className="text-[10px] bg-white/20 px-2 py-0.5 rounded-full font-extrabold uppercase tracking-wider">
                  FG / PMSS
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowNetkampusModal(true);
                  setNetkampusTab("template");
                }}
                className="w-full mb-4 px-3.5 py-2 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-xl text-xs font-bold flex items-center justify-between shadow-2xs transition-all cursor-pointer"
                title="Bulk upload prior student fee payments settled via Netkampus / UPI"
              >
                <span className="flex items-center gap-2">
                  <UploadCloud size={14} className="text-purple-700" />
                  <span>Bulk Fee Upload (Netkampus)</span>
                </span>
                <span className="text-[10px] bg-purple-200 text-purple-900 px-2 py-0.5 rounded-full font-black">
                  Prior
                </span>
              </button>

              <h3 className="font-bold text-sm text-zinc-700 mb-4 flex items-center gap-2"><Search size={16} /> Search Student</h3>
              <div className="relative mb-4">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input value={studentSearch} onChange={e => setStudentSearch(e.target.value)} placeholder="Search by reg no, name, or email..."
                  className="w-full pl-9 pr-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium" />
                {studentSearch && (
                  <button onClick={() => { setStudentSearch(""); setSelectedStudent(null); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600">
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="space-y-1 max-h-[500px] overflow-y-auto">
                {filteredStudents.map(s => (
                  <button key={s.id} onClick={() => { setSelectedStudent(s); setStudentSearch(s.displayName || s.studentName || s.regNo || ""); }}
                    className={`w-full text-left p-3 rounded-xl transition-all text-sm flex items-center gap-3 ${selectedStudent?.id === s.id ? 'bg-[#120c7a]/5 border border-[#120c7a]/20' : 'hover:bg-zinc-50 border border-transparent'}`}>
                    <div className="w-9 h-9 bg-[#120c7a]/10 rounded-xl flex items-center justify-center text-[#120c7a] font-bold text-xs shrink-0">
                      {(s.displayName || s.studentName || "S").charAt(0).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-zinc-700 truncate text-sm">{s.displayName || s.studentName || "—"}</p>
                      <p className="text-[10px] text-zinc-400 font-mono">{s.regNo || s.examNumber || "—"}</p>
                      <p className="text-[9px] text-zinc-300 truncate">{s.programme || ""} {s.department ? `• ${displayDept(s.department)}` : ""}</p>
                    </div>
                  </button>
                ))}
                {studentSearch && filteredStudents.length === 0 && <p className="text-xs text-zinc-400 text-center py-6">No students found</p>}
                {!studentSearch && <p className="text-xs text-zinc-400 text-center py-6">Type to search for a student</p>}
              </div>
            </div>

            {/* Right panel */}
            <div className="lg:col-span-8 xl:col-span-9 space-y-5">
              {!selectedStudent ? (
                <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 p-12 text-center">
                  <Users size={48} className="mx-auto mb-4 text-zinc-200" />
                  <p className="text-sm font-bold text-zinc-400">Select a student to view fee details</p>
                  <p className="text-xs text-zinc-300 mt-1">Search by register number, name, or email</p>
                </div>
              ) : (
                <>
                  {/* Student Info Card */}
                  <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 p-5">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 bg-[#120c7a]/10 rounded-2xl flex items-center justify-center text-[#120c7a] font-bold text-lg">
                        {(selectedStudent.displayName || selectedStudent.studentName || "S").charAt(0).toUpperCase()}
                      </div>
                      <div className="flex-1">
                        <h3 className="font-bold text-zinc-800">{selectedStudent.displayName || selectedStudent.studentName || "—"}</h3>
                        <p className="text-xs text-zinc-400">Reg: <span className="font-mono font-bold text-[#120c7a]">{selectedStudent.regNo || selectedStudent.examNumber || "—"}</span></p>
                      </div>
                      <div className="flex gap-4 text-right items-center">
                        <div>
                          <p className="text-[9px] text-zinc-400 uppercase">Programme</p>
                          <p className="text-xs font-bold text-zinc-600">{selectedStudent.programme || "—"}</p>
                        </div>
                        <div>
                          <p className="text-[9px] text-zinc-400 uppercase">Dept</p>
                          <p className="text-xs font-bold text-zinc-600">{displayDept(selectedStudent.department) || "—"}</p>
                        </div>
                        <div>
                          <p className="text-[9px] text-zinc-400 uppercase">Batch</p>
                          <p className="text-xs font-bold text-zinc-600">{selectedStudent.batch || "—"}</p>
                        </div>
                        {selectedStudentQuota && (
                          <div>
                            <p className="text-[9px] text-zinc-400 uppercase">Quota</p>
                            <span className="inline-flex items-center px-2 py-0.5 bg-indigo-50 text-indigo-700 text-[10px] font-bold rounded-lg border border-indigo-150 mt-0.5">
                              {selectedStudentQuota}
                            </span>
                          </div>
                        )}
                        {selectedStudentCategory && (
                          <div>
                            <p className="text-[9px] text-zinc-400 uppercase">Category</p>
                            <span className="inline-flex items-center px-2 py-0.5 bg-purple-50 text-purple-700 text-[10px] font-bold rounded-lg border border-purple-150 mt-0.5">
                              {selectedStudentCategory}
                            </span>
                          </div>
                        )}
                        {selectedStudentStage && (
                          <div>
                            <p className="text-[9px] text-zinc-400 uppercase">Transport Stage</p>
                            <span className="inline-flex items-center px-2 py-0.5 bg-amber-50 text-amber-700 text-[10px] font-bold rounded-lg border border-amber-150 mt-0.5">
                              Stage {selectedStudentStage}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {studentFeeDetails ? (
                    <>
                      {/* Fee Summary Cards */}
                      {paymentAccount === "76983" && examCellFeeDetails ? (
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                          <div className="bg-white rounded-2xl shadow-sm border border-indigo-200 p-3.5 text-center">
                            <p className="text-[10px] text-indigo-500 uppercase font-bold tracking-wider">Total Exam Cell Fee</p>
                            <p className="text-xl font-black text-zinc-800 mt-1">₹{examCellFeeDetails.totalFee.toLocaleString()}</p>
                            <p className="text-[10px] text-zinc-400 font-semibold mt-0.5">Account #76983</p>
                          </div>
                          <div className="bg-white rounded-2xl shadow-sm border border-emerald-200 p-3.5 text-center">
                            <p className="text-[10px] text-emerald-500 uppercase font-bold tracking-wider">Exam Paid So Far</p>
                            <p className="text-xl font-black text-emerald-600 mt-1">₹{examCellFeeDetails.totalPaid.toLocaleString()}</p>
                            <p className="text-[10px] text-emerald-600/70 font-semibold mt-0.5">Verified</p>
                          </div>
                          <div className="bg-white rounded-2xl shadow-sm border-2 border-red-300 bg-red-50/20 p-3.5 text-center">
                            <p className="text-[10px] text-red-600 uppercase font-bold tracking-wider">Exam Cell Due</p>
                            <p className="text-xl font-black text-red-600 mt-1">₹{examCellFeeDetails.totalDue.toLocaleString()}</p>
                            <p className="text-[10px] text-red-500 font-semibold mt-0.5">Pending Exam Fees</p>
                          </div>
                          <div className="bg-white rounded-2xl shadow-sm border border-indigo-200 bg-indigo-50/20 p-3.5 text-center">
                            <p className="text-[10px] text-indigo-600 uppercase font-bold tracking-wider">Exam Items</p>
                            <p className="text-xl font-black text-indigo-700 mt-1">{examCellFeeDetails.items.length}</p>
                            <p className="text-[10px] text-indigo-600/70 font-semibold mt-0.5">ESE / Photocopy / Reval</p>
                          </div>
                        </div>
                      ) : (
                      <div className={`grid grid-cols-2 ${studentFeeDetails.totalConcessions > 0 ? 'md:grid-cols-5' : 'md:grid-cols-4'} gap-3.5`}>
                        <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 p-3.5 text-center">
                          <p className="text-[10px] text-zinc-400 uppercase font-bold tracking-wider">Total Degree Fee</p>
                          <p className="text-xl font-black text-zinc-800 mt-1">₹{studentFeeDetails.totalFees.toLocaleString()}</p>
                          <p className="text-[10px] text-zinc-400 font-semibold mt-0.5">Full Course</p>
                        </div>
                        {studentFeeDetails.totalConcessions > 0 && (
                          <div className="bg-white rounded-2xl shadow-sm border border-purple-200 bg-purple-50/20 p-3.5 text-center">
                            <p className="text-[10px] text-purple-600 uppercase font-bold tracking-wider">Concession / Waiver</p>
                            <p className="text-xl font-black text-purple-700 mt-1">₹{studentFeeDetails.totalConcessions.toLocaleString()}</p>
                            <p className="text-[10px] text-purple-600/70 font-semibold mt-0.5">Approved</p>
                          </div>
                        )}
                        <div className="bg-white rounded-2xl shadow-sm border border-emerald-200 p-3.5 text-center">
                          <p className="text-[10px] text-emerald-500 uppercase font-bold tracking-wider">Paid So Far</p>
                          <p className="text-xl font-black text-emerald-600 mt-1">₹{studentFeeDetails.totalPaid.toLocaleString()}</p>
                          <p className="text-[10px] text-emerald-600/70 font-semibold mt-0.5">Verified</p>
                        </div>
                        <div className="bg-white rounded-2xl shadow-sm border-2 border-red-300 bg-red-50/20 p-3.5 text-center">
                          <p className="text-[10px] text-red-600 uppercase font-bold tracking-wider">Current Due (AY {studentFeeDetails.activeAy})</p>
                          <p className="text-xl font-black text-red-600 mt-1">₹{studentFeeDetails.currentOutstanding.toLocaleString()}</p>
                          <p className="text-[10px] text-red-500 font-semibold mt-0.5">Active Term Due</p>
                        </div>
                        <div className="bg-white rounded-2xl shadow-sm border border-amber-200 p-3.5 text-center">
                          <p className="text-[10px] text-amber-500 uppercase font-bold tracking-wider">Overall Balance</p>
                          <p className="text-xl font-black text-amber-600 mt-1">₹{studentFeeDetails.totalOutstanding.toLocaleString()}</p>
                          <p className="text-[10px] text-amber-600/70 font-semibold mt-0.5">All Years Total</p>
                        </div>
                      </div>
                      )}

                      {/* Concession Details Strip if Present */}
                      {studentFeeDetails.totalConcessions > 0 && (
                        <div className="p-3.5 bg-gradient-to-r from-purple-50 via-indigo-50 to-purple-50 border border-purple-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-sm">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-xl bg-purple-600 text-white flex items-center justify-center shrink-0 font-bold">
                              <Percent size={15} />
                            </div>
                            <div>
                              <p className="text-xs font-black text-purple-950">
                                Institutional Concession / Scholarship Applied: ₹{studentFeeDetails.totalConcessions.toLocaleString()}
                              </p>
                              <p className="text-[11px] text-purple-800 font-medium mt-0.5">
                                Schemes: {studentFeeDetails.studentConcessions.map(c => `${c.type || 'Concession'}${c.feeHead ? ` — ${c.feeHead}` : ''}${c.academicYear && c.academicYear !== 'ALL' ? ` (${c.academicYear})` : ''}`).join(', ')}
                              </p>
                            </div>
                          </div>
                          {studentFeeDetails.studentConcessions.some(c => c.documentUrl) && (
                            <button
                              type="button"
                              onClick={() => {
                                const docC = studentFeeDetails.studentConcessions.find(c => c.documentUrl);
                                setViewProofModal({ open: true, url: docC.documentUrl, name: docC.documentName || "Sanction Order", type: docC.documentType });
                              }}
                              className="px-3 py-1.5 bg-white border border-purple-200 text-purple-700 hover:bg-purple-100 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all w-fit shadow-xs"
                            >
                              <Paperclip size={13} /> View Attached Proof
                            </button>
                          )}
                        </div>
                      )}

                      {/* Pending Online Payment Detected Banner */}
                      {studentFeeDetails.pendingStudentPayments && studentFeeDetails.pendingStudentPayments.length > 0 && (
                        <div className="space-y-3">
                          {studentFeeDetails.pendingStudentPayments.map((p, idx) => (
                            <div key={p.id || p.orderId || idx} className="p-4 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-50 border-2 border-amber-300 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-md">
                              <div className="flex items-start gap-3">
                                <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                                  <Clock size={20} className="animate-spin" />
                                </div>
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className="font-black text-amber-950 text-sm">
                                      Unconfirmed / Pending Gateway Payment: ₹{Number(p.amount || p.chargedAmount || 0).toLocaleString()}
                                    </h4>
                                    <span className="text-[10px] font-mono font-bold bg-amber-200/90 text-amber-900 px-2 py-0.5 rounded-full border border-amber-300">
                                      {p.orderId || p.id}
                                    </span>
                                    <span className="text-[11px] font-bold text-amber-800 bg-white px-2 py-0.5 rounded border border-amber-200">
                                      {p.feeHead || "No Due Fee"}
                                    </span>
                                  </div>
                                  <p className="text-xs text-amber-800 font-medium mt-1 leading-relaxed">
                                    A payment attempt was recorded for this student via HDFC SmartGateway. If money was debited from bank or payment was successful, click verify or confirm below to instantly apply this payment, clear the due, and generate the official receipt.
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                                <button
                                  type="button"
                                  onClick={() => handleVerifyPendingOrder(p.orderId || p.id)}
                                  disabled={verifyingOrderId === (p.orderId || p.id)}
                                  className="px-3.5 py-2 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5"
                                >
                                  <RefreshCw size={13} className={verifyingOrderId === (p.orderId || p.id) ? "animate-spin" : ""} />
                                  <span>Check HDFC Status</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleConfirmPendingPayment(p)}
                                  disabled={verifyingOrderId === (p.orderId || p.id)}
                                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-1.5"
                                >
                                  <CheckCircle2 size={14} />
                                  <span>Confirm Payment & Issue Receipt</span>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Fee Head Breakdown */}
                      {paymentAccount === "76983" ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-indigo-200 overflow-hidden">
                          <div className="px-5 py-3 bg-indigo-50/60 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-2">
                            <h4 className="font-bold text-xs text-indigo-900 uppercase tracking-wider">Exam Cell Fee Head Breakdown (#76983)</h4>
                            <span className="text-[11px] font-bold text-indigo-700">Click checkbox on any unpaid row to auto-fill below</span>
                          </div>
                          <table className="w-full text-sm border-collapse">
                            <thead>
                              <tr className="border-b border-zinc-200 bg-zinc-50/60 text-slate-400">
                                <th className="px-4 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200">Academic Year</th>
                                <th className="px-4 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200">Exam / Details</th>
                                <th className="px-4 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200">Fee Category</th>
                                <th className="px-4 py-3 text-right text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200">Amount</th>
                                <th className="px-3 py-3 text-center text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200 w-16">Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {!examCellFeeDetails || examCellFeeDetails.items.length === 0 ? (
                                <tr>
                                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-zinc-400 border border-zinc-200">
                                    No Exam Cell fee allocations or pending applications found for this student. You can still record a manual Exam Cell payment below.
                                  </td>
                                </tr>
                              ) : (
                                examCellFeeDetails.items.map((item) => {
                                  const isSelectedRow =
                                    item.due > 0 &&
                                    examPayForm.category === item.category &&
                                    Number(examPayForm.amount) === item.due;
                                  return (
                                    <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                                      <td className="px-4 py-3 text-xs font-bold text-zinc-600 border border-zinc-200">{item.academicYear}</td>
                                      <td className="px-4 py-3 text-xs font-bold text-zinc-600 border border-zinc-200">{item.semester}</td>
                                      <td className="px-4 py-3 text-sm font-bold text-zinc-700 border border-zinc-200">{item.category}</td>
                                      <td className="px-4 py-3 text-right text-sm font-black border border-zinc-200 text-zinc-700">
                                        {item.due === 0 ? (
                                          <div className="flex flex-col items-end gap-0.5">
                                            <span className="font-black text-[#120c7a]">₹{item.amount.toLocaleString()}</span>
                                            <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-200">Paid</span>
                                          </div>
                                        ) : item.paid > 0 ? (
                                          <div className="flex flex-col items-end gap-0.5">
                                            <span className="font-black text-amber-600">₹{item.due.toLocaleString()} <span className="text-[9px] font-bold uppercase">Due</span></span>
                                            <span className="text-[10px] font-semibold text-zinc-400">Total: ₹{item.amount.toLocaleString()} (Paid: ₹{item.paid.toLocaleString()})</span>
                                          </div>
                                        ) : (
                                          <span className="font-black text-amber-600">₹{item.due.toLocaleString()} <span className="text-[9px] font-bold uppercase">Due</span></span>
                                        )}
                                      </td>
                                      <td className="px-3 py-3 text-center border border-zinc-200">
                                        {item.due > 0 && (
                                          <input
                                            type="checkbox"
                                            checked={isSelectedRow}
                                            onChange={() => {
                                              if (isSelectedRow) {
                                                setExamPayForm(prev => ({ ...prev, amount: "", appId: "", examId: "" }));
                                              } else {
                                                setExamPayForm(prev => ({
                                                  ...prev,
                                                  category: item.category,
                                                  amount: String(item.due),
                                                  academicYear: item.academicYear || prev.academicYear,
                                                  appId: item.appId || "",
                                                  examId: item.examId || "",
                                                }));
                                              }
                                            }}
                                            className="w-4 h-4 text-indigo-700 rounded border-zinc-300 focus:ring-indigo-700 cursor-pointer"
                                          />
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      ) : groupedStudentFees.length > 0 && (
                        <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 overflow-hidden">
                          <div className="px-5 py-3 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
                            <h4 className="font-bold text-xs text-zinc-600 uppercase tracking-wider">Fee Head Breakdown</h4>
                            {selectedHeads.length > 0 && (
                              <button
                                type="button"
                                onClick={handlePrintDueDemandBill}
                                className="px-3 py-1 bg-white border border-[#120c7a] text-[#120c7a] hover:bg-blue-50 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer"
                                title="Print single sheet official demand bill for selected fee heads"
                              >
                                <Printer size={13} />
                                <span>Print Due Bill ({selectedHeads.length} Selected)</span>
                              </button>
                            )}
                          </div>
                          <table className="w-full text-sm border-collapse">
                            <thead>
                              <tr className="border-b border-zinc-200 bg-zinc-55/60 text-slate-400">
                                <th className="px-4 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200">Academic Year</th>
                                <th className="px-4 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200">Sem</th>
                                <th className="px-4 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200">Fee Head</th>
                                <th className="px-4 py-3 text-right text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200">Amount</th>
                                <th className="px-3 py-3 text-center text-[10px] font-black text-slate-400 uppercase tracking-widest border border-zinc-200 w-16">Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {groupedStudentFees.flatMap((yearGroup) => {
                                const totalYearRows = yearGroup.semGroups.reduce((s, sg) => s + sg.rows.length + (sg.rows.length > 1 ? 1 : 0), 0);
                                let yearRowIdx = 0;
                                return yearGroup.semGroups.flatMap((semGroup) => {
                                  const isFirstYearRow = yearRowIdx === 0;

                                  // Calculate semester totals & payments
                                  let semTotal = 0;
                                  let semPaid = 0;
                                  let semConcession = 0;
                                  semGroup.rows.forEach(r => {
                                    const headAmt = Number(r.amount) || 0;
                                    semTotal += headAmt;
                                    const headItem = studentFeeDetails.headBreakdown.find(h => h.id === r.id);
                                    semPaid += headItem ? Math.min(headAmt, headItem.paid) : 0;
                                    semConcession += headItem ? Math.min(headAmt, headItem.concession || 0) : 0;
                                  });
                                  const semRemaining = Math.max(0, semTotal - semPaid - semConcession);

                                  const rows = semGroup.rows.map((cfg, idx) => {
                                    const headItem = studentFeeDetails.headBreakdown.find(h => h.id === cfg.id);
                                    const paidForThisHead = headItem ? headItem.paid : 0;
                                    const concessionForThisHead = headItem ? (headItem.concession || 0) : 0;
                                    const remainingForThisHead = headItem ? headItem.due : Math.max(0, Number(cfg.amount) - paidForThisHead - concessionForThisHead);
                                    const isFullyPaid = remainingForThisHead === 0;
                                    const isWaivedFull = isFullyPaid && concessionForThisHead > 0;
                                    const isPartiallyPaid = (paidForThisHead > 0 || concessionForThisHead > 0) && remainingForThisHead > 0;

                                    const showYear = isFirstYearRow && idx === 0;
                                    const showSem = idx === 0;

                                    const tr = (
                                      <tr key={cfg.id || idx} className="hover:bg-slate-50 transition-colors">
                                        {showYear ? (
                                          <td className="px-4 py-3 text-xs font-bold text-zinc-600 align-top border border-zinc-200" rowSpan={totalYearRows}>
                                            <div className="flex flex-col gap-1 items-start">
                                              <span>{yearGroup.academicYear}</span>
                                              {semGroup.rows.some(r => r.isOpeningDue) && (
                                                <span className="px-1.5 py-0.5 bg-amber-50 text-amber-800 text-[9px] font-extrabold rounded border border-amber-200">
                                                  Previous Dues
                                                </span>
                                              )}
                                            </div>
                                          </td>
                                        ) : null}
                                        {showSem ? (
                                          <td className="px-4 py-3 text-xs font-bold text-zinc-600 align-top border border-zinc-200" rowSpan={semGroup.rows.length}>{semGroup.semester}</td>
                                        ) : null}
                                        <td className="px-4 py-3 text-sm font-bold border border-zinc-200 text-zinc-700">
                                          <div className="flex items-center gap-2">
                                            <span>{cfg.head || 'Fee'}</span>
                                            {cfg.isOpeningDue && (
                                              <span className="px-1.5 py-0.5 bg-amber-100 text-amber-800 text-[9px] font-extrabold rounded border border-amber-300">
                                                Arrear
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="px-4 py-3 text-right text-sm font-black border border-zinc-200 text-zinc-700">
                                          {isFullyPaid ? (
                                            <div className="flex flex-col items-end gap-0.5">
                                              <span className="font-black text-[#120c7a]">₹{(Number(cfg.amount) || 0).toLocaleString()}</span>
                                              {isWaivedFull ? (
                                                <span className="inline-flex items-center gap-1 bg-purple-50 text-purple-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-purple-200">
                                                  Waived{paidForThisHead > 0 ? ` (Paid ₹${paidForThisHead.toLocaleString()})` : ""}
                                                </span>
                                              ) : (
                                                <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-200">Paid</span>
                                              )}
                                            </div>
                                          ) : isPartiallyPaid ? (
                                            <div className="flex flex-col items-end gap-0.5">
                                              <span className="font-black text-amber-600">₹{remainingForThisHead.toLocaleString()} <span className="text-[9px] font-bold text-amber-600 uppercase">Due</span></span>
                                              <span className="text-[9px] text-zinc-400 font-semibold">
                                                Total: ₹{(Number(cfg.amount) || 0).toLocaleString()}
                                                {paidForThisHead > 0 ? ` (Paid: ₹${paidForThisHead.toLocaleString()})` : ""}
                                                {concessionForThisHead > 0 ? ` (Waived: ₹${concessionForThisHead.toLocaleString()})` : ""}
                                              </span>
                                            </div>
                                          ) : (
                                            <span>₹{(Number(cfg.amount) || 0).toLocaleString()}</span>
                                          )}
                                        </td>
                                        <td className="px-3 py-3 text-center border border-zinc-200">
                                          {isFullyPaid ? null : (
                                            <input
                                              type="checkbox"
                                              checked={selectedHeads.some(s => s.id === cfg.id)}
                                              onChange={(e) => handleToggleHead(cfg, remainingForThisHead, yearGroup.academicYear, semGroup.semester, e.target.checked)}
                                              className="w-4 h-4 text-[#120c7a] rounded border-zinc-300 focus:ring-2 focus:ring-blue-500 cursor-pointer accent-[#120c7a]"
                                              title={`Select ${cfg.head} (Due: ₹${remainingForThisHead.toLocaleString()})`}
                                            />
                                          )}
                                        </td>
                                      </tr>
                                    );
                                    return tr;
                                  });

                                  yearRowIdx += semGroup.rows.length;

                                  if (semGroup.rows.length > 1) {
                                    yearRowIdx += 1;
                                    const isSemFullyPaid = semRemaining === 0;
                                    const isSemWaivedFull = isSemFullyPaid && semConcession > 0;
                                    const isSemPartiallyPaid = (semPaid > 0 || semConcession > 0) && semRemaining > 0;
                                    rows.push(
                                      <tr key={`sem-total-${yearGroup.key}-${semGroup.key}`} className="bg-blue-50/20">
                                        <td className="px-4 py-3 text-[10px] font-bold text-blue-600 text-right border border-zinc-200">Sem Total</td>
                                        <td className="px-4 py-3 border border-zinc-200" />
                                        <td className="px-4 py-3 text-right text-xs font-black text-blue-700 border border-zinc-200">
                                          {isSemFullyPaid ? (
                                            <div className="flex flex-col items-end gap-0.5">
                                              <span className="font-black text-emerald-700">₹{semTotal.toLocaleString()}</span>
                                              {isSemWaivedFull ? (
                                                <span className="text-purple-700 text-[10px] font-bold">Waived</span>
                                              ) : (
                                                <span className="text-emerald-600 text-[10px] font-bold">Paid</span>
                                              )}
                                            </div>
                                          ) : isSemPartiallyPaid ? (
                                            <div className="flex flex-col items-end gap-0.5">
                                              <span className="font-black text-blue-700">₹{semRemaining.toLocaleString()} <span className="text-[9px] font-bold text-blue-600 uppercase">Due</span></span>
                                              <span className="text-[9px] text-blue-400 font-semibold">
                                                Total: ₹{semTotal.toLocaleString()}
                                                {semPaid > 0 ? ` (Paid: ₹${semPaid.toLocaleString()})` : ""}
                                                {semConcession > 0 ? ` (Waived: ₹${semConcession.toLocaleString()})` : ""}
                                              </span>
                                            </div>
                                          ) : (
                                            <span>₹{semTotal.toLocaleString()}</span>
                                          )}
                                        </td>
                                        <td className="px-3 py-3 border border-zinc-200" />
                                      </tr>
                                    );
                                  }

                                  return rows;
                                });
                              })}

                              {/* Outstanding Total Row */}
                              <tr className="bg-zinc-50 font-bold border-t-2 border-zinc-300">
                                <td colSpan={3} className="px-4 py-3 text-left text-sm font-extrabold text-zinc-800 border border-zinc-200">
                                  <div>Outstanding Summary</div>
                                  <div className="text-[10px] text-zinc-400 font-normal">Active Term (AY {studentFeeDetails.activeAy}) & Overall Course Balance</div>
                                </td>
                                <td className="px-4 py-3 text-right text-sm font-black text-[#120c7a] border border-zinc-200">
                                  <div className="flex flex-col items-end gap-0.5">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[11px] text-zinc-500 font-semibold">Active Due:</span>
                                      <span className="text-sm font-black text-red-600">₹{studentFeeDetails.currentOutstanding.toLocaleString()}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                                      <span>Full Course Balance:</span>
                                      <span className="font-bold text-amber-600">₹{studentFeeDetails.totalOutstanding.toLocaleString()}</span>
                                    </div>
                                  </div>
                                </td>
                                <td className="border border-zinc-200" />
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Record Payment */}
                      <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 p-5">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                          <h4 className="font-bold text-sm text-zinc-700 flex items-center gap-2"><IndianRupee size={16} /> Record Payment</h4>
                          <div className="flex items-center gap-1.5 bg-zinc-100 p-1 rounded-xl border border-zinc-200">
                            <button
                              type="button"
                              onClick={() => setPaymentAccount("76980")}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${paymentAccount === "76980" ? "bg-[#120c7a] text-white shadow-sm" : "text-zinc-600 hover:text-zinc-900"}`}
                            >
                              College Account (#76980)
                            </button>
                            <button
                              type="button"
                              onClick={() => setPaymentAccount("76983")}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${paymentAccount === "76983" ? "bg-indigo-700 text-white shadow-sm" : "text-zinc-600 hover:text-zinc-900"}`}
                            >
                              Exam Cell Account (#76983)
                            </button>
                          </div>
                        </div>

                        {paymentAccount === "76983" ? (
                          <div className="space-y-3">
                            <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs text-indigo-900 font-medium">
                              Manual Counter / UPI Entry for <strong>Exam Cell Account (#76983)</strong> — generates an Official Receipt &amp; updates Student ESE / Exam Cell status immediately.
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Exam Fee Category *</label>
                                <select
                                  value={examPayForm.category}
                                  onChange={e => setExamPayForm({ ...examPayForm, category: e.target.value })}
                                  className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-700 text-sm font-medium"
                                >
                                  <option value="ESE Exam Fee">ESE Exam Fee</option>
                                  <option value="Photocopy Fee">Photocopy Fee</option>
                                  <option value="Revaluation Fee">Revaluation Fee</option>
                                  <option value="Review Fee">Review Fee</option>
                                  <option value="Other Exam Fee">Other Exam Fee</option>
                                </select>
                              </div>
                              <div>
                                <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Academic Year</label>
                                <input
                                  type="text"
                                  value={examPayForm.academicYear}
                                  onChange={e => setExamPayForm({ ...examPayForm, academicYear: e.target.value })}
                                  placeholder="2026-2027"
                                  className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-700 text-sm font-medium"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Amount (₹) *</label>
                                <div className="relative">
                                  <IndianRupee size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                                  <input
                                    type="number"
                                    min="1"
                                    value={examPayForm.amount}
                                    onChange={e => setExamPayForm({ ...examPayForm, amount: e.target.value })}
                                    placeholder="e.g. 3400"
                                    className="w-full pl-8 pr-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-700 text-sm font-medium"
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Payment Mode *</label>
                                <select
                                  value={examPayForm.mode}
                                  onChange={e => setExamPayForm({ ...examPayForm, mode: e.target.value })}
                                  className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-700 text-sm font-medium"
                                >
                                  {PAYMENT_MODES.filter(m => m.value !== "gateway").map(m => (
                                    <option key={m.value} value={m.value}>{m.icon} {m.label}</option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Payment Date</label>
                                <input
                                  type="date"
                                  value={examPayForm.paymentDate}
                                  onChange={e => setExamPayForm({ ...examPayForm, paymentDate: e.target.value })}
                                  className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-700 text-sm font-medium"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">UPI Ref / UTR / Remarks</label>
                                <input
                                  type="text"
                                  value={examPayForm.refNo}
                                  onChange={e => setExamPayForm({ ...examPayForm, refNo: e.target.value, remarks: e.target.value })}
                                  placeholder="UPI ref no, DD no, Cash remarks..."
                                  className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-700 text-sm font-medium"
                                />
                              </div>
                            </div>
                            <button
                              onClick={handleRecordExamCellPayment}
                              disabled={saving || !examPayForm.amount || Number(examPayForm.amount) <= 0 || !examPayForm.category}
                              className="w-full mt-2 py-3 bg-indigo-700 text-white text-sm font-bold rounded-xl hover:bg-indigo-800 disabled:opacity-50 transition-all flex items-center justify-center gap-2 shadow-lg shadow-indigo-700/20"
                            >
                              {saving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <CheckCircle2 size={18} />}
                              Record Exam Cell (#76983) Payment &amp; Generate Receipt
                            </button>
                          </div>
                        ) : studentFeeDetails.outstanding <= 0 ? (
                          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold">All College Account (#76980) dues are cleared for this student.</span>
                            <button
                              type="button"
                              onClick={() => setPaymentAccount("76983")}
                              className="px-3 py-1.5 rounded-lg bg-indigo-700 text-white font-bold text-xs hover:bg-indigo-800"
                            >
                              Switch to Exam Cell (#76983) →
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Academic Year</label>
                              <select value={paymentForm.academicYear} onChange={e => setPaymentForm({ ...paymentForm, academicYear: e.target.value, feeHead: "", amount: "" })}
                                className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                                <option value="">Auto (oldest due first)</option>
                                {[...new Set(studentFeeDetails.headBreakdown.filter(h => h.due > 0).map(h => h.academicYear))].sort().map(y => (
                                  <option key={y} value={y}>{y}</option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Fee Head *</label>
                              <select value={paymentForm.feeHead} onChange={e => {
                                const head = e.target.value;
                                const headItem = studentFeeDetails.headBreakdown.find(h => h.head === head && (!paymentForm.academicYear || h.academicYear === paymentForm.academicYear));
                                const autoAmount = headItem ? headItem.due : "";
                                setPaymentForm({ ...paymentForm, feeHead: head, amount: autoAmount ? String(autoAmount) : paymentForm.amount });
                              }}
                                className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                                <option value="">Select Fee Head</option>
                                {studentFeeDetails.headBreakdown.filter(h => h.due > 0 && (!paymentForm.academicYear || h.academicYear === paymentForm.academicYear)).map(h => (
                                  <option key={`${h.academicYear}_${h.semester}_${h.head}`} value={h.head}>{h.head} — {h.academicYear} — ₹{h.due.toLocaleString()} due</option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Amount *</label>
                              <div className="relative"><IndianRupee size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                                <input
                                  value={paymentForm.amount}
                                  onChange={e => {
                                    let val = e.target.value;
                                    if (val !== "") {
                                      const num = Number(val);
                                      if (maxPayableAmount > 0 && num > maxPayableAmount) {
                                        val = String(maxPayableAmount);
                                        setToast({ show: true, message: `Amount cannot exceed total due of ₹${maxPayableAmount.toLocaleString()}`, type: "error" });
                                      }
                                    }
                                    setPaymentForm({ ...paymentForm, amount: val });
                                  }}
                                  type="number"
                                  min="1"
                                  max={maxPayableAmount > 0 ? maxPayableAmount : undefined}
                                  className="w-full pl-8 pr-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium"
                                  placeholder="0"
                                />
                              </div>
                              {maxPayableAmount > 0 && (
                                <p className="text-[10px] text-zinc-500 mt-1 font-semibold">
                                  Total Due: <span className="font-bold text-[#120c7a]">₹{maxPayableAmount.toLocaleString()}</span> (Cannot exceed this amount)
                                </p>
                              )}
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Payment Mode *</label>
                              <select value={paymentForm.mode} onChange={e => setPaymentForm({ ...paymentForm, mode: e.target.value })}
                                className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                                {PAYMENT_MODES.map(m => <option key={m.value} value={m.value}>{m.icon} {m.label}</option>)}
                              </select>
                            </div>
                            {paymentForm.mode !== "gateway" && (
                              <>
                                <div>
                                  <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Payment Date</label>
                                  <input value={paymentForm.paymentDate} onChange={e => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })} type="date"
                                    className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium" />
                                </div>
                                <div>
                                  <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Ref No / Remarks</label>
                                  <input value={paymentForm.remarks} onChange={e => setPaymentForm({ ...paymentForm, remarks: e.target.value, refNo: e.target.value })}
                                    className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium" placeholder="Cheque no, UPI ref, DD no..." />
                                </div>
                              </>
                            )}
                            {computedAllocations.length > 1 && (
                              <div className="col-span-2 bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 text-xs space-y-2">
                                <div className="flex items-center justify-between font-bold text-blue-900 border-b border-blue-200/60 pb-2">
                                  <span className="flex items-center gap-1.5">
                                    <BadgeCheck size={15} className="text-blue-700" />
                                    <span>Payment Allocation Breakdown ({computedAllocations.length} Selected Heads):</span>
                                  </span>
                                  <span className="text-emerald-700 font-extrabold font-mono text-sm">Total: ₹{computedAllocations.reduce((sum, a) => sum + a.allocatedAmount, 0).toLocaleString()}</span>
                                </div>
                                <div className="space-y-1.5 pt-0.5">
                                  {computedAllocations.map((alloc, idx) => (
                                    <div key={alloc.id || idx} className="flex items-center justify-between text-zinc-700 bg-white/60 px-2.5 py-1.5 rounded-lg border border-blue-100">
                                      <span className="font-semibold">{idx + 1}. {alloc.head} (Due: ₹{alloc.due.toLocaleString()}):</span>
                                      <span className="font-mono text-right">
                                        <span className="text-emerald-700 font-bold">₹{alloc.allocatedAmount.toLocaleString()}</span>
                                        {alloc.balanceDueAfter > 0 ? (
                                          <span className="text-amber-600 font-bold ml-2 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 text-[10px]">
                                            ₹{alloc.balanceDueAfter.toLocaleString()} will remain Due
                                          </span>
                                        ) : (
                                          <span className="text-emerald-600 font-bold ml-2 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 text-[10px]">
                                            Fully Settled ✓
                                          </span>
                                        )}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                          {paymentForm.mode === "gateway" ? (
                            <button onClick={handleSmartGatewayPay} disabled={saving || !paymentForm.amount || Number(paymentForm.amount) <= 0 || (maxPayableAmount > 0 && Number(paymentForm.amount) > maxPayableAmount) || !paymentForm.feeHead}
                              className="w-full mt-4 py-3 bg-[#120c7a] text-white text-sm font-bold rounded-xl hover:bg-blue-900 disabled:opacity-50 transition-all flex items-center justify-center gap-2 shadow-lg shadow-[#120c7a]/20">
                              {saving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <ExternalLink size={18} />}
                              Pay {paymentForm.amount ? `₹${Number(paymentForm.amount).toLocaleString()}` : ""} via HDFC SmartGateway
                            </button>
                          ) : (
                            <button onClick={handleRecordPayment} disabled={saving || !paymentForm.amount || Number(paymentForm.amount) <= 0 || (maxPayableAmount > 0 && Number(paymentForm.amount) > maxPayableAmount) || !paymentForm.feeHead}
                              className="w-full mt-4 py-3 bg-[#120c7a] text-white text-sm font-bold rounded-xl hover:bg-blue-900 disabled:opacity-50 transition-all flex items-center justify-center gap-2 shadow-lg shadow-[#120c7a]/20">
                              {saving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <CheckCircle2 size={18} />}
                              Record Payment & Generate Receipt
                            </button>
                          )}
                          </>
                        )}
                      </div>

                      {/* Payment History (strictly isolated by selected Account #76980 vs #76983) */}
                      {(() => {
                        const activeHistoryList = paymentAccount === "76983"
                          ? (studentFeeDetails.examCellHistoryItems || [])
                          : (studentFeeDetails.allStudentPayments || studentFeeDetails.studentPayments || []);
                        if (activeHistoryList.length === 0) return null;
                        return (
                        <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 overflow-hidden">
                          <div className="px-5 py-3 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
                            <h4 className="font-bold text-xs text-zinc-600 uppercase tracking-wider">
                              {paymentAccount === "76983" ? `Exam Cell (#76983) Payment History (${activeHistoryList.length})` : `Payment History (${activeHistoryList.length})`}
                            </h4>
                            {paymentAccount !== "76983" && selectedHistoryPayments.length > 0 && (
                              <button
                                type="button"
                                onClick={handlePrintConsolidatedHistory}
                                className="px-3.5 py-1.5 bg-[#120c7a] text-white hover:bg-blue-900 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
                                title="Print consolidated receipt for selected payments on single sheet"
                              >
                                <Printer size={13} />
                                <span>Print Consolidated Receipt ({selectedHistoryPayments.length} Selected)</span>
                              </button>
                            )}
                          </div>
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b border-zinc-100">
                                <th className="px-3 py-2.5 text-center w-10">
                                  <input
                                    type="checkbox"
                                    checked={
                                      activeHistoryList.filter(isSuccessfulPayment).length > 0 &&
                                      selectedHistoryPayments.length === activeHistoryList.filter(isSuccessfulPayment).length
                                    }
                                    onChange={(e) => handleSelectAllHistoryPayments(e.target.checked)}
                                    className="w-4 h-4 text-[#120c7a] rounded border-zinc-300 focus:ring-2 focus:ring-blue-500 cursor-pointer accent-[#120c7a]"
                                    title="Select All Paid Receipts"
                                  />
                                </th>
                                <th className="px-5 py-2.5 text-left text-[10px] font-bold text-zinc-400 uppercase">Date</th>
                                <th className="px-5 py-2.5 text-left text-[10px] font-bold text-zinc-400 uppercase">Receipt</th>
                                <th className="px-5 py-2.5 text-left text-[10px] font-bold text-zinc-400 uppercase">Fee Head</th>
                                <th className="px-5 py-2.5 text-center text-[10px] font-bold text-zinc-400 uppercase">Mode</th>
                                <th className="px-5 py-2.5 text-right text-[10px] font-bold text-zinc-400 uppercase">Amount</th>
                                <th className="px-5 py-2.5 text-center text-[10px] font-bold text-zinc-400 uppercase">Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {activeHistoryList.map((p, i) => {
                                const pKey = p.id || p.orderId || p.receiptNo;
                                const isPaid = isSuccessfulPayment(p);
                                const isNetkampus = !p.isManualEntry && !p.isCoe && p.accountNo !== "76983" && Boolean(
                                  p.isLegacySettlement ||
                                  p.settlementSource === "Netkampus" ||
                                  (p.mode || "").toLowerCase().includes("netkampus")
                                );
                                return (
                                  <tr key={p.id || i} className="border-b border-zinc-50 hover:bg-zinc-50/50">
                                    <td className="px-3 py-2.5 text-center">
                                      {isPaid && !isNetkampus ? (
                                        <input
                                          type="checkbox"
                                          checked={selectedHistoryPayments.includes(pKey)}
                                          onChange={() => handleToggleSelectHistoryPayment(pKey)}
                                          className="w-4 h-4 text-[#120c7a] rounded border-zinc-300 focus:ring-2 focus:ring-blue-500 cursor-pointer accent-[#120c7a]"
                                          title="Select for Consolidated Print"
                                        />
                                      ) : null}
                                    </td>
                                    <td className="px-5 py-2.5 text-xs text-zinc-500 font-medium">
                                      <span className="block">{
                                        (() => {
                                          const isGateway = p.isOnline || (p.mode || "").toLowerCase().includes("gateway") || Boolean(p.hdfcOrderId);
                                          const ts = (isGateway && p.createdAt) ? p.createdAt : (p.paymentDate || p.createdAt || p.verifiedAt);
                                          if (!ts) return "—";
                                          const d = ts.toDate ? ts.toDate() : new Date(ts);
                                          return isNaN(d.getTime()) ? "—" : d.toLocaleDateString('en-IN');
                                        })()
                                      }</span>
                                      {(() => {
                                        const isGateway = p.isOnline || (p.mode || "").toLowerCase().includes("gateway") || Boolean(p.hdfcOrderId);
                                        const ts = (isGateway && p.createdAt) ? p.createdAt : (p.createdAt || p.paymentDate || p.verifiedAt);
                                        if (!ts) return null;
                                        const d = ts.toDate ? ts.toDate() : new Date(ts);
                                        if (isNaN(d.getTime())) return null;
                                        return (
                                          <span className="text-[10px] text-zinc-400 font-normal">
                                            {d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                                          </span>
                                        );
                                      })()}
                                    </td>
                                    <td className="px-5 py-2.5 text-xs">
                                      {isNetkampus ? (
                                        <div>
                                          <span className="px-2 py-0.5 bg-purple-50 text-purple-700 border border-purple-200 rounded-md text-[10px] font-black inline-block">
                                            Settled by Netkampus
                                          </span>
                                          {(p.refNo || p.transactionId) && (
                                            <span className="text-[10px] text-zinc-500 font-mono block mt-0.5 uppercase">
                                              Txn: {String(p.refNo || p.transactionId).toUpperCase()}
                                            </span>
                                          )}
                                        </div>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => setReceiptModal({ open: true, payment: p })}
                                            className="font-mono font-bold text-[#120c7a] hover:underline text-left block"
                                            title="View / Print Receipt"
                                          >
                                            {normalizeStandardReceiptNo(p.receiptNo || p.orderId, p.academicYear, p.paymentDate || p.createdAt) || "—"}
                                          </button>
                                          {p.gatewayResponse?.rrn && (
                                            <span className="text-[10px] text-zinc-400 font-mono">RRN: {p.gatewayResponse.rrn}</span>
                                          )}
                                          {p.refNo && (p.mode || "").toLowerCase() !== "gateway" && (
                                            <span className="text-[10px] text-zinc-500 font-mono block uppercase">Ref: {String(p.refNo).toUpperCase()}</span>
                                          )}
                                          {p._source === "Application" && (
                                            <span className="text-[9px] font-bold text-blue-500 block">Application</span>
                                          )}
                                        </>
                                      )}
                                    </td>
                                    <td className="px-5 py-2.5"><span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-lg text-[9px] font-bold">{p.feeHead}</span></td>
                                    <td className="px-5 py-2.5 text-center text-xs">
                                      {isNetkampus ? (
                                        <span className="px-2 py-0.5 bg-purple-50 text-purple-700 border border-purple-200 rounded-md text-[10px] font-bold">
                                          Settled by Netkampus
                                        </span>
                                      ) : (
                                        <span className="capitalize text-zinc-500">{p.mode ? p.mode : (p.status ? "Online" : "—")}</span>
                                      )}
                                    </td>
                                    <td className="px-5 py-2.5 text-right font-bold text-xs text-emerald-600">₹{(p.chargedAmount || p.amount || 0).toLocaleString()}</td>
                                    <td className="px-5 py-2.5 text-center">
                                      {isNetkampus ? (
                                        <span className="text-[10px] text-zinc-400 font-medium bg-zinc-100 px-2 py-0.5 rounded border border-zinc-200" title="Prior settlement imported from Netkampus — no ERP bill generated">
                                          Prior Record
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setReceiptModal({ open: true, payment: p })}
                                          className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#120c7a] font-bold rounded-lg text-[10px] transition-all inline-flex items-center gap-1 shadow-2xs border border-blue-200"
                                          title="View & Print Official Receipt"
                                        >
                                          <Download size={11} /> Receipt
                                        </button>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        );
                      })()}

                      {paymentAccount !== "76983" && studentFeeDetails.outstanding === 0 && studentFeeDetails.totalFees > 0 && (
                        <div className="bg-emerald-50 rounded-2xl border border-emerald-200 p-6 text-center">
                          <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-2" />
                          <p className="text-sm font-bold text-emerald-700">All fees paid for this student</p>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 p-6 text-center">
                      <p className="text-sm text-zinc-400">No fee structure configured for this student's programme/batch.</p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Receipts */}
        {tab === "receipts" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input value={receiptSearch} onChange={e => setReceiptSearch(e.target.value)}
                  placeholder="Search by receipt#, student, or amount..."
                  className="w-full pl-9 pr-4 py-2.5 bg-white border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium" />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[10px] font-bold text-zinc-400 uppercase">From</label>
                <input type="date" value={receiptDateFrom} onChange={e => setReceiptDateFrom(e.target.value)}
                  className="px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-blue-100" />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[10px] font-bold text-zinc-400 uppercase">To</label>
                <input type="date" value={receiptDateTo} onChange={e => setReceiptDateTo(e.target.value)}
                  className="px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-blue-100" />
              </div>
              {(receiptDateFrom || receiptDateTo || receiptSearch) && (
                <button onClick={() => { setReceiptSearch(""); setReceiptDateFrom(""); setReceiptDateTo(""); }}
                  className="text-[10px] font-bold text-zinc-400 hover:text-zinc-600 px-2 py-1">
                  ✕ Clear
                </button>
              )}
              <div className="ml-auto flex items-center gap-2">
                <span className="text-[10px] font-bold text-zinc-400">{filteredReceipts.length} receipt{filteredReceipts.length !== 1 ? 's' : ''}</span>
                <button onClick={() => {
                  const rows = filteredReceipts.map(r => ({
                    'Receipt No': r.receiptNo || '',
                    'Student Name': getCleanStudentName(r) || r.studentName || '',
                    'Exam Number': r.examNumber || '',
                    'Fee Head': r.feeHead || '',
                    'Amount': r.amount || 0,
                    'Mode': r.mode || '',
                    'Date': r.paymentDate?.toDate?.()?.toLocaleDateString('en-IN') || '',
                    'Status': r.status || 'active',
                    'Semester': r.semester || '',
                    'Remarks': r.remarks || '',
                  }));
                  const ws = XLSX.utils.json_to_sheet(rows);
                  const wb = XLSX.utils.book_new();
                  XLSX.utils.book_append_sheet(wb, ws, "Receipts");
                  ws['!cols'] = [
                    { wch: 20 }, { wch: 25 }, { wch: 15 }, { wch: 15 },
                    { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 10 },
                    { wch: 10 }, { wch: 25 }
                  ];
                  const dateLabel = receiptDateFrom && receiptDateTo
                    ? `${receiptDateFrom}_to_${receiptDateTo}`
                    : receiptDateFrom
                      ? `from_${receiptDateFrom}`
                      : receiptDateTo
                        ? `to_${receiptDateTo}`
                        : 'all';
                  XLSX.writeFile(wb, `Fee_Receipts_${dateLabel}.xlsx`);
                  showToast(`Exported ${filteredReceipts.length} receipts`);
                }}
                  className="px-4 py-2 bg-emerald-600 text-white text-xs font-bold rounded-xl hover:bg-emerald-700 flex items-center gap-1.5 shadow-sm">
                  <Download size={14} /> Export Excel
                </button>
              </div>
            </div>
            <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="bg-zinc-50 border-b border-zinc-200">
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Receipt #</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Student</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Head</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center">Mode</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-right">Amount</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center">Status</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {filteredReceipts.length === 0 ? (
                      <tr><td colSpan={7} className="px-4 py-10 text-center text-zinc-400 text-sm">No receipts found</td></tr>
                    ) : filteredReceipts.map((r, i) => (
                      <tr key={r.id || i} className="hover:bg-zinc-50/50 transition-colors">
                        <td className="px-4 py-3"><span className="text-xs font-mono font-bold text-[#120c7a]">{r.receiptNo || "—"}</span></td>
                        <td className="px-4 py-3">
                          <p className="text-sm font-bold text-zinc-700">{getCleanStudentName(r) || r.studentName}</p>
                          <p className="text-[9px] text-zinc-400 font-mono">{r.examNumber}</p>
                        </td>
                        <td className="px-4 py-3"><span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-lg text-[9px] font-bold">{r.feeHead}</span></td>
                        <td className="px-4 py-3 text-center text-xs capitalize text-zinc-500">{r.mode}</td>
                        <td className="px-4 py-3 text-right font-black text-sm text-zinc-800">₹{r.amount.toLocaleString()}</td>
                        <td className="px-4 py-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${r.status === 'cancelled' ? 'bg-red-50 text-red-700 border border-red-100' : 'bg-emerald-50 text-emerald-700 border border-emerald-100'}`}>
                            {r.status || 'active'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <div className="flex gap-1 justify-center">
                            <button
                              onClick={() => {
                                const rawOId = String(r.orderId || r.refNo || "").trim();
                                const cleanOId = rawOId.replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim();
                                const cleanRec = String(r.receiptNo || "").trim().toLowerCase();
                                const matchedPayment = payments.find(p => {
                                  const pClean = String(p.orderId || p.id || p.hdfcOrderId || "").replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim();
                                  const pCleanRec = String(p.receiptNo || "").trim().toLowerCase();
                                  if (cleanOId && pClean && cleanOId === pClean) return true;
                                  if (cleanRec && pCleanRec && cleanRec === pCleanRec) return true;
                                  return false;
                                });
                                const resolvedOrderId = cleanOId || (matchedPayment?.orderId ? String(matchedPayment.orderId).replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim() : String(r.orderId || "").toUpperCase().trim());
                                const enrichedPayment = matchedPayment
                                  ? { ...r, ...matchedPayment, orderId: resolvedOrderId, receiptNo: r.receiptNo || matchedPayment.receiptNo, createdAt: matchedPayment.createdAt || r.createdAt, paymentDate: matchedPayment.createdAt || r.paymentDate, rawRecord: matchedPayment }
                                  : { ...r, orderId: resolvedOrderId };
                                setReceiptModal({ open: true, payment: enrichedPayment });
                              }}
                              className="p-1.5 hover:bg-blue-50 rounded-lg text-zinc-400 hover:text-[#120c7a]"
                              title="Print Receipt"
                            >
                              <Printer size={14} />
                            </button>
                            {!r.isOnline && r.status !== 'cancelled' && (
                              <button
                                onClick={() => { const reason = prompt("Reason for cancellation:"); if (reason) cancelReceipt(r, reason); }}
                                className="p-1.5 hover:bg-red-50 rounded-lg text-zinc-400 hover:text-red-600"
                                title="Cancel Receipt"
                              >
                                <X size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Concessions */}
        {tab === "concessions" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-zinc-800 flex items-center gap-2">
                  <Percent size={18} className="text-[#120c7a]" /> Fee Concessions & Scholarships
                </h3>
                <p className="text-xs font-bold text-zinc-500 mt-0.5">
                  {concessions.length} total • ₹{concessions.filter(c => c.status === "approved" || !c.status).reduce((s, c) => s + (Number(c.amount) || 0), 0).toLocaleString()} approved concessions
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowScholarshipSettlementModal(true)}
                  className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-lg shadow-emerald-600/20 transition-all cursor-pointer"
                >
                  <Landmark size={14} className="text-amber-300" />
                  <span>Direct Scholarship Settlement (FG / PMSS)</span>
                </button>
                <button
                  onClick={() => {
                    setEditConcessionId(null);
                    setConcessionForm(INITIAL_CONCESSION_FORM);
                    setConcessionSearchQuery("");
                    setShowConcessionModal(true);
                  }}
                  className="px-4 py-2 bg-[#120c7a] text-white text-xs font-bold rounded-xl hover:bg-blue-900 flex items-center gap-1.5 shadow-lg shadow-[#120c7a]/20 cursor-pointer"
                >
                  <Plus size={14} /> Apply Concession
                </button>
              </div>
            </div>
            <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left" style={{ borderCollapse: 'collapse' }}>
                  <thead>
                    <tr className="bg-zinc-50 border-b border-zinc-200">
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Student</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Dept & Batch</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase border border-zinc-200">Concession Type</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-right border border-zinc-200">Amount</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center border border-zinc-200">Valid Academic Year</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center border border-zinc-200">Proof Doc</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center border border-zinc-200">Status</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center border border-zinc-200">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {concessions.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-10 text-center text-zinc-400 text-sm border border-zinc-200">No concessions applied</td></tr>
                    ) : concessions.map((c, i) => (
                      <tr key={c.id || i} className="hover:bg-zinc-50/50 transition-colors">
                        <td className="px-4 py-3 border border-zinc-200">
                          <p className="text-sm font-bold text-zinc-800">{c.studentName || c.name || "—"}</p>
                          <p className="text-[10px] font-mono font-bold text-[#120c7a]">{c.regNo || c.examNumber || c.applicationNo || "—"}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-zinc-600 border border-zinc-200">
                          <p className="font-semibold text-zinc-700">{displayDept(c.department) || "—"}</p>
                          <p className="text-[10px] text-zinc-400">{c.programme || ""} {c.batch ? `• Batch ${c.batch}` : ""}</p>
                        </td>
                        <td className="px-4 py-3 border border-zinc-200">
                          <span className="px-2.5 py-1 bg-purple-50 text-purple-700 rounded-lg text-[10px] font-bold border border-purple-200 inline-block">
                            {c.type}
                          </span>
                          {c.feeHead && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {String(c.feeHead).split(",").map((fh, idx) => (
                                <span key={idx} className="px-2 py-0.5 bg-indigo-50 text-[#120c7a] rounded-md text-[10px] font-bold border border-indigo-200 inline-block">
                                  {fh.trim()}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-black text-sm text-zinc-800 border border-zinc-200">
                          ₹{(Number(c.amount) || 0).toLocaleString()}
                          {c.percentage ? <span className="text-[10px] font-bold text-purple-600 block">({c.percentage}%)</span> : null}
                        </td>
                        <td className="px-4 py-3 text-center text-xs font-semibold text-zinc-600 border border-zinc-200">
                          {(() => {
                            if (c.academicYear === "ALL" || (!c.academicYear && (!c.academicYears || c.academicYears.length === 0))) {
                              return (
                                <span className="px-2.5 py-1 bg-blue-50 text-blue-700 rounded-lg text-[10px] font-bold border border-blue-200 inline-block shadow-2xs">
                                  All Years (Full Degree)
                                </span>
                              );
                            }
                            const years = Array.isArray(c.academicYears) && c.academicYears.length > 0
                              ? c.academicYears
                              : (c.academicYear ? c.academicYear.split(",").map(s => s.trim()).filter(Boolean) : []);
                            return (
                              <div className="flex flex-wrap items-center justify-center gap-1 max-w-[200px] mx-auto">
                                {years.map((y, idx) => (
                                  <span key={idx} className="px-2 py-0.5 bg-purple-50 text-purple-700 rounded-md text-[10px] font-bold border border-purple-200 whitespace-nowrap">
                                    {y}
                                  </span>
                                ))}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3 text-center border border-zinc-200">
                          {c.documentUrl ? (
                            <button
                              type="button"
                              onClick={() => setViewProofModal({ open: true, url: c.documentUrl, name: c.documentName || "Proof Document", type: c.documentType })}
                              className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-lg border border-blue-200 inline-flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                              title={`View ${c.documentName || 'Proof Document'} (${(c.documentSize ? (c.documentSize / 1024).toFixed(1) : '<30')} KB)`}
                            >
                              <Paperclip size={12} />
                              <span>View Proof</span>
                            </button>
                          ) : (
                            <span className="text-zinc-300 text-xs">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center border border-zinc-200">
                          <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold border uppercase ${c.status === 'approved' || !c.status ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : c.status === 'rejected' ? 'bg-red-50 text-red-700 border-red-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                            {c.status === 'pending' ? 'Pending Principal' : (c.status || 'approved')}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center border border-zinc-200">
                          <div className="flex items-center justify-center gap-1">
                            {!(c.status === "approved" || !c.status) && (
                              <button
                                type="button"
                                onClick={() => handleEditConcession(c)}
                                title="Edit Concession"
                                className="p-1.5 hover:bg-blue-50 text-zinc-400 hover:text-blue-600 rounded-lg border border-transparent hover:border-blue-200 transition-all cursor-pointer"
                              >
                                <Edit3 size={14} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteConcession(c.id)}
                              title="Delete Concession"
                              className="p-1.5 hover:bg-red-50 text-zinc-400 hover:text-red-600 rounded-lg border border-transparent hover:border-red-200 transition-all"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: Reports */}
        {tab === "reports" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-zinc-800 flex items-center gap-2">
                  <BarChart3 size={18} className="text-[#120c7a]" /> Fee Collection Reports
                </h3>
                <p className="text-xs text-zinc-500 mt-1">
                  Comprehensive audit journal and collection summaries • Total: ₹{reportTotalAmount.toLocaleString()} ({filteredReportsData.length} entries)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleExportReportsExcel}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-lg shadow-emerald-600/20 transition-all cursor-pointer"
                >
                  <Download size={14} /> Export Excel
                </button>
              </div>
            </div>

            {/* Account Split Switcher Tabs */}
            <div className="flex flex-wrap items-center gap-2 bg-zinc-100/80 p-1.5 rounded-2xl border border-zinc-200/80 w-fit">
              <button
                type="button"
                onClick={() => setReportAccountFilter("ALL")}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${reportAccountFilter === "ALL"
                  ? "bg-[#120c7a] text-white shadow-md shadow-[#120c7a]/20"
                  : "text-zinc-600 hover:text-zinc-900 hover:bg-white/60"
                  }`}
              >
                <span>🏢 All Accounts (Consolidated)</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${reportAccountFilter === "ALL" ? "bg-white/20 text-white" : "bg-zinc-200 text-zinc-700"}`}>
                  ₹{accountReportStats.grandTotal.toLocaleString()}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setReportAccountFilter("76980")}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${reportAccountFilter === "76980"
                  ? "bg-indigo-700 text-white shadow-md shadow-indigo-700/20"
                  : "text-zinc-600 hover:text-zinc-900 hover:bg-white/60"
                  }`}
              >
                <span>🏛️ College Account (#76980)</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${reportAccountFilter === "76980" ? "bg-white/20 text-white" : "bg-indigo-100 text-indigo-800"}`}>
                  ₹{accountReportStats.collegeTotal.toLocaleString()}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setReportAccountFilter("76983")}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${reportAccountFilter === "76983"
                  ? "bg-amber-600 text-white shadow-md shadow-amber-600/20"
                  : "text-zinc-600 hover:text-zinc-900 hover:bg-white/60"
                  }`}
              >
                <span>🎓 Exam Cell Account (#76983)</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${reportAccountFilter === "76983" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-900"}`}>
                  ₹{accountReportStats.coeTotal.toLocaleString()}
                </span>
              </button>
            </div>

            {/* Quick KPI Cards Ribbon with Account-wise Split */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-white rounded-2xl border border-zinc-200 p-4 shadow-sm flex flex-col justify-between">
                <div>
                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                    {reportAccountFilter === "76980" ? "College Collection (#76980)" : reportAccountFilter === "76983" ? "COE Collection (#76983)" : "Total Collection"}
                  </p>
                  <p className="text-xl font-black text-[#120c7a] mt-1">₹{reportTotalAmount.toLocaleString()}</p>
                </div>
                <div className="mt-3 pt-2.5 border-t border-zinc-100 flex items-center justify-between text-[10px]">
                  <span className="text-indigo-700 font-extrabold">🏛️ #76980: ₹{accountReportStats.collegeTotal.toLocaleString()}</span>
                  <span className="text-zinc-300">•</span>
                  <span className="text-amber-700 font-extrabold">🎓 #76983: ₹{accountReportStats.coeTotal.toLocaleString()}</span>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-zinc-200 p-4 shadow-sm flex flex-col justify-between">
                <div>
                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Transactions</p>
                  <p className="text-xl font-black text-zinc-800 mt-1">{filteredReportsData.length}</p>
                </div>
                <div className="mt-3 pt-2.5 border-t border-zinc-100 flex items-center justify-between text-[10px]">
                  <span className="text-indigo-700 font-bold">🏛️ College: {accountReportStats.collegeCount}</span>
                  <span className="text-zinc-300">•</span>
                  <span className="text-amber-700 font-bold">🎓 COE: {accountReportStats.coeCount}</span>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-zinc-200 p-4 shadow-sm flex flex-col justify-between">
                <div>
                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">HDFC SmartGateway</p>
                  <p className="text-xl font-black text-blue-600 mt-1">
                    ₹{filteredReportsData.filter(r => (r.rawMode === "gateway" || (r.mode || "").toLowerCase().includes("smartgateway"))).reduce((s, r) => s + (Number(r.amount) || 0), 0).toLocaleString()}
                  </p>
                </div>
                <div className="mt-3 pt-2.5 border-t border-zinc-100 flex items-center justify-between text-[10px]">
                  <span className="text-indigo-700 font-bold">#76980: ₹{accountReportStats.collegeGateway.toLocaleString()}</span>
                  <span className="text-zinc-300">•</span>
                  <span className="text-amber-700 font-bold">#76983: ₹{accountReportStats.coeGateway.toLocaleString()}</span>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-zinc-200 p-4 shadow-sm flex flex-col justify-between">
                <div>
                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Counter (DD / Cash / UPI)</p>
                  <p className="text-xl font-black text-emerald-600 mt-1">
                    ₹{filteredReportsData.filter(r => (r.rawMode !== "gateway" && !(r.mode || "").toLowerCase().includes("smartgateway"))).reduce((s, r) => s + (Number(r.amount) || 0), 0).toLocaleString()}
                  </p>
                </div>
                <div className="mt-3 pt-2.5 border-t border-zinc-100 flex items-center justify-between text-[10px]">
                  <span className="text-emerald-700 font-extrabold">🏛️ Institutional Counter Only (#76980)</span>
                </div>
              </div>
            </div>

            {/* Multi-Filters Toolbar */}
            <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 p-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
                <div className="relative md:col-span-2">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    placeholder="Search by student, reg no, receipt no..."
                    value={reportSearch}
                    onChange={(e) => setReportSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-100 focus:border-[#120c7a]"
                  />
                </div>
                <div>
                  <select
                    value={reportAccountFilter}
                    onChange={(e) => setReportAccountFilter(e.target.value)}
                    className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="ALL">All Accounts (#76980 & #76983)</option>
                    <option value="76980">College Fees (#76980)</option>
                    <option value="76983">Exam Cell COE (#76983)</option>
                  </select>
                </div>
                <div>
                  <select
                    value={reportAyFilter}
                    onChange={(e) => setReportAyFilter(e.target.value)}
                    className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="ALL">All Academic Years</option>
                    {reportAcademicYears.map(ay => (
                      <option key={ay} value={ay}>AY {ay}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <select
                    value={reportHeadFilter}
                    onChange={(e) => setReportHeadFilter(e.target.value)}
                    className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="">All Fee Heads</option>
                    {reportHeadOptions.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <select
                    value={reportModeFilter}
                    onChange={(e) => setReportModeFilter(e.target.value)}
                    className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="">All Payment Modes</option>
                    <option value="gateway">HDFC SmartGateway</option>
                    <option value="dd">Demand Draft (DD)</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="online">Online / Netbanking</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={reportDateFrom}
                    onChange={(e) => setReportDateFrom(e.target.value)}
                    className="w-1/2 px-2 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-[11px] font-semibold outline-none"
                    title="From Date"
                  />
                  <span className="text-zinc-300">→</span>
                  <input
                    type="date"
                    value={reportDateTo}
                    onChange={(e) => setReportDateTo(e.target.value)}
                    className="w-1/2 px-2 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-[11px] font-semibold outline-none"
                    title="To Date"
                  />
                </div>
              </div>
            </div>

            {/* Reports Tabular Data */}
            <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="bg-zinc-50 border-b border-zinc-200">
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">S.No</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Receipt No</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center">Account</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Date</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Student Candidate</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Department / Batch</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Fee Head</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center">Mode</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-right">Amount</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {filteredReportsData.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-12 text-center text-zinc-400 text-sm">
                          No collection records matching the filter criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredReportsData.map((r, i) => {
                        const pDate = r.paymentDate?.toDate?.() || new Date(r.paymentDate || 0);
                        const dateFormatted = !isNaN(pDate.getTime())
                          ? pDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
                          : "—";
                        return (
                          <tr key={r.id || i} className="hover:bg-zinc-50/50 transition-colors">
                            <td className="px-4 py-3 text-xs font-bold text-zinc-400">{i + 1}</td>
                            <td className="px-4 py-3">
                              <span className="font-mono text-xs font-bold text-[#120c7a] bg-blue-50 px-2 py-0.5 rounded">
                                {r.receiptNo || "—"}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-center">
                              {r.isCoe || r.accountNo === "76983" ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-900 border border-amber-200" title="Account #76983 - Autonomous Exam Cell">
                                  🎓 #76983 COE
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-50 text-indigo-800 border border-indigo-200" title="Account #76980 - Institutional / College">
                                  🏛️ #76980 College
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-600 font-medium whitespace-nowrap">
                              {dateFormatted}
                            </td>
                            <td className="px-4 py-3">
                              <p className="text-xs font-bold text-zinc-800">{r.studentName || "—"}</p>
                              <p className="text-[10px] text-zinc-400 font-mono">{r.examNumber || "—"}</p>
                            </td>
                            <td className="px-4 py-3 text-xs text-zinc-600">
                              <span>{r.department || "—"}</span>
                              {r.batch && <span className="block text-[10px] text-zinc-400">{r.batch}</span>}
                            </td>
                            <td className="px-4 py-3">
                              <span className="text-xs font-semibold text-zinc-700 bg-zinc-100 px-2 py-0.5 rounded">
                                {r.feeHead || "Semester Fee"}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-center">
                              {(() => {
                                const m = (r.rawMode || getPaymentMode(r.rawRecord || r)).toLowerCase();
                                if (m === "gateway" || (r.mode || "").toLowerCase().includes("smartgateway")) {
                                  return (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                      🌐 SmartGateway
                                    </span>
                                  );
                                }
                                if (m === "dd" || (r.mode || "").toLowerCase().includes("dd") || (r.mode || "").toLowerCase().includes("draft")) {
                                  return (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      🏦 DD
                                    </span>
                                  );
                                }
                                if (m === "upi" || (r.mode || "").toLowerCase() === "upi") {
                                  return (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                      📱 UPI
                                    </span>
                                  );
                                }
                                if (m === "cash" || (r.mode || "").toLowerCase() === "cash") {
                                  return (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      💵 Cash
                                    </span>
                                  );
                                }
                                if (m === "cheque" || (r.mode || "").toLowerCase().includes("cheque")) {
                                  return (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                      📝 Cheque
                                    </span>
                                  );
                                }
                                return (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-cyan-50 text-cyan-700 border border-cyan-200">
                                    💳 Online
                                  </span>
                                );
                              })()}
                            </td>
                            <td className="px-4 py-3 text-right font-black text-xs text-emerald-700">
                              ₹{(Number(r.amount) || 0).toLocaleString()}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <button
                                onClick={() => {
                                  const rawOId = String(r.orderId || r.refNo || r.rawOrderId || "").trim();
                                  const cleanOId = rawOId.replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim();
                                  const cleanRec = String(r.receiptNo || r.rawReceiptNo || "").trim().toLowerCase();
                                  const origPay = payments.find(p => {
                                    const pClean = String(p.orderId || p.id || p.hdfcOrderId || "").replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim();
                                    const pCleanRec = String(p.receiptNo || "").trim().toLowerCase();
                                    if (cleanOId && pClean && cleanOId === pClean) return true;
                                    if (cleanRec && pCleanRec && cleanRec === pCleanRec) return true;
                                    return false;
                                  });
                                  const resolvedOrderId = cleanOId || (origPay?.orderId ? String(origPay.orderId).replace(/^7698[0-9]-/i, "").replace(/[-_]\d+$/i, "").toUpperCase().trim() : String(r.orderId || "").toUpperCase().trim());
                                  const enriched = origPay
                                    ? {
                                        ...(r.rawRecord || r),
                                        ...origPay,
                                        orderId: resolvedOrderId,
                                        receiptNo: r.receiptNo || origPay.receiptNo,
                                        createdAt: origPay.createdAt || r.paymentDate,
                                        paymentDate: origPay.createdAt || r.paymentDate,
                                        rawRecord: origPay
                                      }
                                    : { ...(r.rawRecord || r), orderId: resolvedOrderId };
                                  setReceiptModal({ open: true, payment: enriched });
                                }}
                                className="p-1 text-zinc-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                title="View Receipt"
                              >
                                <Printer size={14} />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {filteredReportsData.length > 0 && (
                    <tfoot>
                      <tr className="bg-zinc-50 border-t border-zinc-200 font-black text-xs text-zinc-800">
                        <td colSpan={7} className="px-4 py-3 text-right uppercase tracking-wider text-zinc-500">
                          Total Collection:
                        </td>
                        <td className="px-4 py-3 text-right text-emerald-700 text-sm">
                          ₹{reportTotalAmount.toLocaleString()}
                        </td>
                        <td></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: Transport Configuration */}
        {tab === "transport" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-zinc-800 flex items-center gap-2"><Bus size={18} className="text-[#120c7a]" /> Transport Configuration</h3>
                <p className="text-xs text-zinc-500 mt-1">{transportStages.length} transport stage{transportStages.length !== 1 ? 's' : ''} configured • Total fee per month: ₹{transportStages.reduce((s, t) => s + (Number(t.fee) || 0), 0).toLocaleString()}</p>
              </div>
              <button onClick={() => { setEditTransportId(null); setTransportForm({ stageNo: "", location: "", fee: "" }); setShowTransportModal(true); }}
                className="px-4 py-2 bg-[#120c7a] text-white text-xs font-bold rounded-xl hover:bg-blue-900 flex items-center gap-1.5 shadow-lg shadow-[#120c7a]/20">
                <Plus size={14} /> Add Transport Stage
              </button>
            </div>
            <div className="bg-white rounded-2xl shadow-sm border border-zinc-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="bg-zinc-50 border-b border-zinc-200">
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Stage No</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase">Stage Location</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-right">Fee (₹)</th>
                      <th className="px-4 py-3 text-[10px] font-bold text-zinc-400 uppercase text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {transportStages.length === 0 ? (
                      <tr><td colSpan={4} className="px-4 py-10 text-center text-zinc-400 text-sm">No transport stages configured. Add your first stage.</td></tr>
                    ) : [...transportStages].sort((a, b) => {
                      const na = Number(String(a.stageNo).replace(/\D/g, ''));
                      const nb = Number(String(b.stageNo).replace(/\D/g, ''));
                      return (isNaN(na) ? 0 : na) - (isNaN(nb) ? 0 : nb);
                    }).map(t => (
                      <tr key={t.id} className="hover:bg-zinc-50/50 transition-colors">
                        <td className="px-4 py-3"><span className="inline-flex items-center justify-center min-w-8 h-8 px-2 bg-indigo-50 text-indigo-700 rounded-lg text-xs font-black">{t.stageNo}</span></td>
                        <td className="px-4 py-3 text-sm font-semibold text-zinc-700">{t.location}</td>
                        <td className="px-4 py-3 text-right font-black text-sm text-zinc-800">₹{(Number(t.fee) || 0).toLocaleString()}</td>
                        <td className="px-4 py-3 text-center">
                          <div className="flex gap-1 justify-center">
                            <button onClick={() => { setEditTransportId(t.id); setTransportForm({ stageNo: String(t.stageNo || ""), location: t.location || "", fee: String(t.fee ?? "") }); setShowTransportModal(true); }} className="p-1.5 hover:bg-blue-50 rounded-lg text-zinc-400 hover:text-blue-600"><Edit3 size={14} /></button>
                            <button onClick={async () => { try { await deleteDoc(doc(db, "transport_stages", t.id)); showToast("Deleted"); } catch (e) { showToast("Error", "error"); } }} className="p-1.5 hover:bg-red-50 rounded-lg text-zinc-400 hover:text-red-600"><Trash2 size={14} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === "calendar" && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-zinc-200/80 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-zinc-800 flex items-center gap-2">
                    <CalendarDays size={18} className="text-[#120c7a]" />
                    Fee Audit Academic Year Range
                  </h3>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Audit-only date ranges for Fee Reports &amp; Collection Analytics. Payments are mapped to these Academic Years strictly by <strong>Date of Payment</strong> (Student Fee Portal &amp; Collect Payment continue to follow the Semester Range).
                  </p>
                </div>
                <button
                  onClick={() => handleOpenFeeRangeModal(null)}
                  className="px-4 py-2 bg-[#120c7a] text-white text-xs font-bold rounded-xl hover:bg-blue-900 transition-all flex items-center gap-1.5"
                >
                  <Plus size={14} /> Add Fee Range
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-zinc-50/80 border-b border-zinc-100 text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-3">Academic Year</th>
                      <th className="px-4 py-3">Start Date</th>
                      <th className="px-4 py-3">End Date</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {feeAuditRanges.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-zinc-400 text-sm">
                          No Fee Audit Ranges configured yet. Click &ldquo;Add Fee Range&rdquo; to set a Start Date, End Date, and Academic Year for auditing reports.
                        </td>
                      </tr>
                    ) : [...feeAuditRanges].sort((a, b) => String(b.startDate || "").localeCompare(String(a.startDate || ""))).map(cfg => {
                      const today = new Date();
                      today.setHours(0, 0, 0, 0);
                      const sDate = cfg.startDate ? new Date(`${cfg.startDate}T00:00:00`) : null;
                      const eDate = cfg.endDate ? new Date(`${cfg.endDate}T23:59:59`) : null;
                      const isActiveNow = sDate && eDate && today >= sDate && today <= eDate;
                      const isUpcoming = sDate && today < sDate;
                      return (
                        <tr key={cfg.id} className="hover:bg-zinc-50/50 transition-colors">
                          <td className="px-4 py-3">
                            <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-[#120c7a] border border-blue-200 text-xs font-black">
                              {cfg.academicYear || "—"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs font-mono text-zinc-700">{cfg.startDate || "—"}</td>
                          <td className="px-4 py-3 text-xs font-mono text-zinc-700">{cfg.endDate || "—"}</td>
                          <td className="px-4 py-3">
                            {isActiveNow ? (
                              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                                Active Today
                              </span>
                            ) : isUpcoming ? (
                              <span className="px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[11px] font-bold">
                                Upcoming
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full bg-zinc-100 text-zinc-500 border border-zinc-200 text-[11px] font-bold">
                                Past / Closed
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <div className="flex gap-1 justify-center">
                              <button
                                onClick={() => handleOpenFeeRangeModal(cfg)}
                                className="p-1.5 hover:bg-blue-50 rounded-lg text-zinc-400 hover:text-blue-600"
                                title="Edit Fee Range"
                              >
                                <Edit3 size={14} />
                              </button>
                              <button
                                onClick={async () => {
                                  try {
                                    await deleteDoc(doc(db, "fee_semester_config", cfg.id));
                                    showToast("Fee Audit Range deleted.");
                                  } catch (e) {
                                    showToast("Error deleting Fee Audit Range", "error");
                                  }
                                }}
                                className="p-1.5 hover:bg-red-50 rounded-lg text-zinc-400 hover:text-red-600"
                                title="Delete Fee Range"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Fee Audit Academic Year Range Modal */}
        {showFeeRangeModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4" onClick={() => setShowFeeRangeModal(false)}>
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden border border-zinc-200" onClick={e => e.stopPropagation()}>
              <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-zinc-800">{editFeeRangeId ? "Edit Fee Audit Range" : "Add Fee Audit Range"}</h3>
                  <p className="text-[11px] text-zinc-500">Maps payments by Date of Payment for Fee Reports &amp; Auditing</p>
                </div>
                <button onClick={() => setShowFeeRangeModal(false)} className="p-2 hover:bg-zinc-100 rounded-xl"><X size={18} /></button>
              </div>
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Start Date *</label>
                    <input
                      type="date"
                      value={feeRangeForm.startDate}
                      onChange={e => setFeeRangeForm({ ...feeRangeForm, startDate: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">End Date *</label>
                    <input
                      type="date"
                      value={feeRangeForm.endDate}
                      onChange={e => setFeeRangeForm({ ...feeRangeForm, endDate: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Academic Year *</label>
                  <input
                    type="text"
                    placeholder="e.g. 2026-2027"
                    value={feeRangeForm.academicYear}
                    onChange={e => setFeeRangeForm({ ...feeRangeForm, academicYear: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-bold"
                  />
                </div>
              </div>
              <div className="px-6 py-4 border-t border-zinc-100 flex justify-end gap-3">
                <button onClick={() => setShowFeeRangeModal(false)} className="px-5 py-2.5 text-sm font-bold text-zinc-500 hover:bg-zinc-100 rounded-xl">Cancel</button>
                <button
                  onClick={handleSaveFeeRange}
                  disabled={saving}
                  className="px-6 py-2.5 bg-[#120c7a] text-white text-sm font-bold rounded-xl hover:bg-blue-900 disabled:opacity-50 flex items-center gap-2"
                >
                  {saving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <CheckCircle2 size={16} />}
                  {editFeeRangeId ? "Update Range" : "Save Range"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Fee Structure Modal */}
        {showFeeModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4" onClick={() => setShowFeeModal(false)}>
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg" onClick={e => e.stopPropagation()}>
              <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between">
                <h3 className="font-bold text-zinc-800">{editFeeId ? "Edit Fee Entry" : "Add Fee Entry"}</h3>
                <button onClick={() => setShowFeeModal(false)} className="p-2 hover:bg-zinc-100 rounded-xl"><X size={18} /></button>
              </div>
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Fee Head</label>
                    <select value={feeForm.head} onChange={e => {
                      const h = e.target.value;
                      const st = headSplitTypes[h] || "student";
                      const upd = { ...feeForm, head: h };
                      if (st === "academic-year") { upd.academicYear = ""; upd.semester = ""; }
                      else if (st === "semester") { upd.semester = ""; }
                      setFeeForm(upd);
                    }}
                      className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                      <option value="">Select head</option>
                      {(feeHeads.length ? feeHeads : DEFAULT_FEE_HEADS).map(h => <option key={h.name || h} value={h.name || h}>{h.name || h}</option>)}
                    </select>
                    {feeForm.head && (
                      <span className="mt-1 text-[9px] font-bold uppercase tracking-wider text-zinc-400">
                        Type: {headSplitTypes[feeForm.head] || "student"}
                        {headSplitTypes[feeForm.head] === "academic-year" && " — Per academic year; check 'Same for all years' to bulk-add"}
                        {headSplitTypes[feeForm.head] === "semester" && " — Per semester, set amount individually"}
                      </span>
                    )}
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Programme</label>
                    <select value={feeForm.programme} onChange={e => setFeeForm({ ...feeForm, programme: e.target.value, department: "" })}
                      className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                      <option value="">Select Programme</option>
                      {Object.keys(PROGRAMME_DEPARTMENTS || {}).map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Batch</label>
                    <select value={feeForm.batch} onChange={e => setFeeForm({ ...feeForm, batch: e.target.value })}
                      className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                      <option value="">Select Batch</option>
                      {(() => {
                        if (!feeForm.programme) return null;
                        const progKey = formatProgrammeKey(feeForm.programme);
                        const batches = getActiveBatches(progKey);
                        return batches.map(b => <option key={b} value={b}>{b}</option>);
                      })()}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Academic Year</label>
                    {headSplitTypes[feeForm.head] === "academic-year" && !editFeeId ? (
                      <>
                        <select value={feeForm.sameForAllYears ? "" : (feeForm.academicYear || "")} onChange={e => setFeeForm({ ...feeForm, academicYear: e.target.value })}
                          disabled={feeForm.sameForAllYears}
                          className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium disabled:opacity-40">
                          <option value="">{feeForm.sameForAllYears ? "All years (same amount)" : "Select Academic Year"}</option>
                          {(() => {
                            if (!feeForm.batch) return null;
                            const [start] = feeForm.batch.split("-").map(Number);
                            const progKey = feeForm.programme.replace(/[^a-zA-Z0-9]/g, '_');
                            const duration = durations[progKey] || 4;
                            const years = [];
                            for (let i = 0; i < duration; i++) {
                              years.push(`${start + i}-${start + i + 1}`);
                            }
                            return years.map(y => <option key={y} value={y}>{y}</option>);
                          })()}
                        </select>
                        <label className="mt-1.5 flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" checked={feeForm.sameForAllYears}
                            onChange={e => setFeeForm({ ...feeForm, sameForAllYears: e.target.checked, academicYear: "" })}
                            className="rounded border-zinc-300 text-[#120c7a] focus:ring-[#120c7a] accent-[#120c7a]" />
                          <span className="text-[11px] font-bold text-zinc-500">Same amount for all academic years</span>
                        </label>
                      </>
                    ) : (
                      <select value={feeForm.academicYear || ""} onChange={e => setFeeForm({ ...feeForm, academicYear: e.target.value })}
                        className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                        <option value="Select Academic Year">Select Academic Year</option>
                        {(() => {
                          if (!feeForm.batch) return null;
                          const [start] = feeForm.batch.split("-").map(Number);
                          const progKey = feeForm.programme.replace(/[^a-zA-Z0-9]/g, '_');
                          const duration = durations[progKey] || 4;
                          const years = [];
                          for (let i = 0; i < duration; i++) {
                            years.push(`${start + i}-${start + i + 1}`);
                          }
                          return years.map(y => <option key={y} value={y}>{y}</option>);
                        })()}
                      </select>
                    )}
                  </div>
                  {(headSplitTypes[feeForm.head] || "student") !== "academic-year" && (
                    <div>
                      <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Semester</label>
                      <select value={feeForm.semester} onChange={e => setFeeForm({ ...feeForm, semester: e.target.value })}
                        className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                        <option value="">Select Semester</option>
                        {(() => {
                          if (!feeForm.batch || !feeForm.academicYear) return null;
                          const [batchStart] = feeForm.batch.split("-").map(Number);
                          const [yearStart] = feeForm.academicYear.split("-").map(Number);
                          const yearIndex = yearStart - batchStart;
                          const sem1 = (yearIndex * 2) + 1;
                          const sem2 = (yearIndex * 2) + 2;
                          return [sem1, sem2].map(s => <option key={s} value={`Sem ${s}`}>Sem {s}</option>);
                        })()}
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Department</label>
                    <select value={feeForm.department} onChange={e => setFeeForm({ ...feeForm, department: e.target.value })}
                      className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                      <option value="">All Departments</option>
                      {(feeForm.programme ? (PROGRAMME_DEPARTMENTS[feeForm.programme] || []) : []).map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Quota</label>
                    <select value={feeForm.quota} onChange={e => setFeeForm({ ...feeForm, quota: e.target.value })}
                      className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                      <option value="">All Quotas</option>
                      {(quotaOptions.length ? quotaOptions : ["All"]).map(q => <option key={q} value={q}>{q}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Student Category</label>
                    <select value={feeForm.studentCategory} onChange={e => setFeeForm({ ...feeForm, studentCategory: e.target.value })}
                      className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium">
                      <option value="">All Categories</option>
                      {STUDENT_CATEGORY_OPTIONS.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Amount (₹)</label>
                    <input value={feeForm.amount} onChange={e => setFeeForm({ ...feeForm, amount: e.target.value })} type="number"
                      className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium" />
                  </div>
                </div>
              </div>
              <div className="px-6 py-4 border-t border-zinc-100 flex justify-end gap-3">
                <button onClick={() => setShowFeeModal(false)} className="px-5 py-2.5 text-sm font-bold text-zinc-500 hover:bg-zinc-100 rounded-xl">Cancel</button>
                <button onClick={handleSaveFee} disabled={saving || !feeForm.programme || !feeForm.amount}
                  className="px-6 py-2.5 bg-[#120c7a] text-white text-sm font-bold rounded-xl hover:bg-blue-900 disabled:opacity-50 flex items-center gap-2">
                  {saving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <CheckCircle2 size={16} />}
                  {editFeeId ? "Update" : "Add Entry"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Concession Modal */}
        {showConcessionModal && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] flex items-center justify-center p-4 overflow-y-auto" onClick={() => setShowConcessionModal(false)}>
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl my-6 overflow-hidden border border-zinc-200" onClick={e => e.stopPropagation()}>
              <div className="px-7 py-4 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/70">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-bold shadow-2xs">
                    <Percent size={18} />
                  </div>
                  <div>
                    <h3 className="font-bold text-zinc-900 text-base">{editConcessionId ? "Edit Fee Concession" : "Apply Fee Concession"}</h3>
                    <p className="text-[11px] text-zinc-500">Institutional Scholarship &amp; Concession Sanction</p>
                  </div>
                </div>
                <button onClick={() => setShowConcessionModal(false)} className="p-2 hover:bg-zinc-200/60 rounded-xl text-zinc-400 hover:text-zinc-700 transition-colors cursor-pointer"><X size={18} /></button>
              </div>

              <div className="p-7 space-y-5 max-h-[80vh] overflow-y-auto">
                {/* Student Selection Section */}
                <div>
                  <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1.5">
                    Student Register / Application Number *
                  </label>
                  {!concessionForm.studentName ? (
                    <div className="relative">
                      <div className="relative">
                        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                        <input
                          value={concessionSearchQuery}
                          onChange={e => setConcessionSearchQuery(e.target.value)}
                          placeholder="Type register number, application no, or student name..."
                          className="w-full pl-10 pr-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-purple-100 focus:border-purple-600 text-sm font-medium"
                        />
                      </div>
                      {concessionSearchQuery && filteredConcessionStudents.length > 0 && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-zinc-200 rounded-2xl shadow-xl z-50 max-h-56 overflow-y-auto p-1.5 space-y-1">
                          {filteredConcessionStudents.map(s => (
                            <button
                              key={s.id || s.uid}
                              type="button"
                              onClick={() => handleSelectConcessionStudent(s)}
                              className="w-full text-left p-2.5 hover:bg-purple-50/70 rounded-xl flex items-center justify-between text-xs transition-colors"
                            >
                              <div className="min-w-0 pr-2">
                                <p className="font-bold text-zinc-800 truncate">{s.displayName || s.studentName}</p>
                                <p className="text-[10px] text-zinc-400 font-mono">{s.regNo || s.examNumber || s.applicationNo || "No Reg No"}</p>
                              </div>
                              <span className="text-[10px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200 shrink-0">
                                {s.programme || "UG"} • Batch {s.batch || "—"}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {concessionSearchQuery && filteredConcessionStudents.length === 0 && (
                        <p className="text-xs text-zinc-400 text-center py-2 mt-1">No matching student found.</p>
                      )}
                    </div>
                  ) : (
                    <div className="p-3.5 bg-purple-50/60 border border-purple-200/80 rounded-2xl flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-purple-700 text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-sm">
                          {(concessionForm.studentName || "S").charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-zinc-900 truncate">{concessionForm.studentName}</p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-xs text-zinc-500">
                            <span className="font-mono font-bold text-purple-800 bg-white px-2 py-0.5 rounded border border-purple-200 text-[11px]">
                              {concessionForm.regNo || concessionForm.examNumber || concessionForm.applicationNo || "—"}
                            </span>
                            <span>•</span>
                            <span className="text-zinc-600 truncate">{concessionForm.department || concessionForm.programme || "—"}</span>
                            <span>•</span>
                            <span className="font-semibold text-zinc-700">Batch {concessionForm.batch || "—"}</span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleClearConcessionStudent}
                        className="p-1.5 text-zinc-400 hover:text-red-600 hover:bg-white rounded-lg transition-all shrink-0 cursor-pointer"
                        title="Change student"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Concession Type, Amount & Percentage Row */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1.5">Concession Type *</label>
                    <select
                      value={concessionForm.type}
                      onChange={e => setConcessionForm({ ...concessionForm, type: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-purple-100 focus:border-purple-600 text-sm font-medium"
                    >
                      {CONCESSION_TYPES.map(t => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1.5">Concession Amount (₹)</label>
                    <div className="relative">
                      <IndianRupee size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                      <input
                        value={concessionForm.amount}
                        onChange={e => setConcessionForm({ ...concessionForm, amount: e.target.value })}
                        type="number"
                        placeholder="e.g. 25000"
                        className="w-full pl-8 pr-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-purple-100 focus:border-purple-600 text-sm font-medium"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1.5">Or Percentage (%)</label>
                    <div className="relative">
                      <Percent size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                      <input
                        value={concessionForm.percentage}
                        onChange={e => {
                          const val = e.target.value;
                          const pct = Number(val);
                          let nextAmount = concessionForm.amount;
                          if (val && pct > 0 && concessionForm.feeHeads?.length > 0) {
                            const selectedTotal = concessionStudentFeeHeads
                              .filter(fh => concessionForm.feeHeads.some(uh => normHead(uh) === normHead(fh.head)))
                              .reduce((s, fh) => s + (fh.totalAmount || 0), 0);
                            if (selectedTotal > 0) {
                              nextAmount = String(Math.round((selectedTotal * pct) / 100));
                            }
                          }
                          setConcessionForm({ ...concessionForm, percentage: val, amount: nextAmount });
                        }}
                        type="number"
                        max="100"
                        min="0"
                        placeholder="e.g. 50"
                        className="w-full pl-8 pr-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-purple-100 focus:border-purple-600 text-sm font-medium"
                      />
                    </div>
                  </div>
                </div>

                {/* Full-Width Multi-Select Applicable Academic Years */}
                <div className="p-4 bg-zinc-50/80 border border-zinc-200/80 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-zinc-600 uppercase tracking-wider block">
                        Applicable Academic Years *
                      </label>
                      <p className="text-[11px] text-zinc-400">Select one or more academic years where this concession applies</p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSelectAllConcessionYears}
                      className="text-xs font-bold text-purple-700 hover:text-purple-900 bg-purple-50 hover:bg-purple-100 px-3 py-1 rounded-lg border border-purple-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {(() => {
                        const yearsList = concessionBatchAcademicYears.length > 0 ? concessionBatchAcademicYears : ["2024-2025", "2025-2026", "2026-2027", "2027-2028"];
                        const isAll = yearsList.every(y => (concessionForm.academicYears || []).some(x => isAcademicYearMatch(x, y)));
                        return isAll ? "Deselect All" : "Select All";
                      })()}
                    </button>
                  </div>

                  {/* Multi-Select Year Checkboxes / Chips */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(() => {
                      const yearsList = concessionBatchAcademicYears.length > 0 ? concessionBatchAcademicYears : ["2024-2025", "2025-2026", "2026-2027", "2027-2028"];
                      return yearsList.map((ay, idx) => {
                        const isSelected = (concessionForm.academicYears || []).some(y => isAcademicYearMatch(y, ay));
                        return (
                          <button
                            key={ay}
                            type="button"
                            onClick={() => handleToggleConcessionYear(ay)}
                            className={`px-3.5 py-2.5 rounded-xl text-xs font-bold border transition-all flex items-center justify-between gap-2 cursor-pointer text-left ${
                              isSelected
                                ? "bg-purple-600 text-white border-purple-600 shadow-sm shadow-purple-600/20"
                                : "bg-white hover:bg-purple-50/40 text-zinc-700 border-zinc-200 hover:border-purple-200"
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="block whitespace-nowrap">{ay}</span>
                              <span className={`text-[10px] font-medium block ${isSelected ? "text-purple-100" : "text-zinc-400"}`}>
                                Year {idx + 1}
                              </span>
                            </div>
                            <div className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 border ${
                              isSelected ? "bg-white text-purple-700 border-white" : "border-zinc-300 bg-zinc-50"
                            }`}>
                              {isSelected && <Check size={12} strokeWidth={3} />}
                            </div>
                          </button>
                        );
                      });
                    })()}
                  </div>

                  {/* Helper summary notice */}
                  <div className="text-[11px] font-medium">
                    {concessionForm.academicYears && concessionForm.academicYears.length > 0 ? (
                      <span className="text-purple-700 font-semibold flex items-center gap-1.5">
                        <CheckCircle2 size={13} className="shrink-0" />
                        <span>Concession strictly applies only to: {concessionForm.academicYears.join(", ")}</span>
                      </span>
                    ) : (
                      <span className="text-red-500 font-semibold flex items-center gap-1.5">
                        <span>⚠ Please select at least one academic year.</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Student Applicable Fee Heads Selection */}
                {concessionForm.studentName && (
                  <div className="p-4 bg-indigo-50/40 border border-indigo-200/80 rounded-2xl space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-indigo-900 uppercase tracking-wider block">
                          Applicable Fee Heads *
                        </label>
                        <p className="text-[11px] text-zinc-500">
                          Choose which fee head(s) of {concessionForm.studentName} this concession applies to
                        </p>
                      </div>
                      {concessionStudentFeeHeads.length > 0 && (
                        <button
                          type="button"
                          onClick={handleSelectAllConcessionFeeHeads}
                          className="text-xs font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 px-3 py-1 rounded-lg border border-indigo-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {concessionStudentFeeHeads.every(fh => (concessionForm.feeHeads || []).some(uh => normHead(uh) === normHead(fh.head)))
                            ? "Deselect All"
                            : "Select All"}
                        </button>
                      )}
                    </div>

                    {concessionStudentFeeHeads.length === 0 ? (
                      <div className="p-3 bg-white border border-zinc-200 rounded-xl text-xs text-zinc-500 text-center">
                        No configured fee heads found for {concessionForm.programme || "this student"} ({concessionForm.batch || "selected years"}).
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {concessionStudentFeeHeads.map(fh => {
                          const isSelected = (concessionForm.feeHeads || []).some(uh => normHead(uh) === normHead(fh.head));
                          return (
                            <button
                              key={fh.head}
                              type="button"
                              onClick={() => handleToggleConcessionFeeHead(fh.head)}
                              className={`px-3.5 py-2.5 rounded-xl text-xs font-bold border transition-all flex items-center justify-between gap-2 cursor-pointer text-left ${
                                isSelected
                                  ? "bg-[#120c7a] text-white border-[#120c7a] shadow-sm shadow-[#120c7a]/20"
                                  : "bg-white hover:bg-indigo-50/50 text-zinc-800 border-zinc-200 hover:border-indigo-300"
                              }`}
                            >
                              <div className="min-w-0">
                                <span className="block truncate">{fh.head}</span>
                                <span className={`text-[10px] font-medium block mt-0.5 ${isSelected ? "text-indigo-200" : "text-zinc-500"}`}>
                                  ₹{fh.totalAmount.toLocaleString()}
                                  {fh.years.length > 0 ? ` • ${fh.years.length} yr${fh.years.length > 1 ? "s" : ""}` : ""}
                                </span>
                              </div>
                              <div className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 border ${
                                isSelected ? "bg-white text-[#120c7a] border-white" : "border-zinc-300 bg-zinc-50"
                              }`}>
                                {isSelected && <Check size={12} strokeWidth={3} />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {concessionStudentFeeHeads.length > 0 && (
                      <div className="text-[11px] font-medium">
                        {concessionForm.feeHeads && concessionForm.feeHeads.length > 0 ? (
                          <span className="text-[#120c7a] font-semibold flex items-center gap-1.5">
                            <CheckCircle2 size={13} className="shrink-0" />
                            <span>
                              Selected Head(s): {concessionForm.feeHeads.join(", ")} (Configured Total: ₹
                              {concessionStudentFeeHeads
                                .filter(fh => concessionForm.feeHeads.some(uh => normHead(uh) === normHead(fh.head)))
                                .reduce((s, fh) => s + (fh.totalAmount || 0), 0)
                                .toLocaleString()})
                            </span>
                          </span>
                        ) : (
                          <span className="text-red-500 font-semibold flex items-center gap-1.5">
                            <span>⚠ Please select at least one fee head for this concession.</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Proof Upload & Remarks Side-by-Side */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Document Upload Section (Strictly < 30 KB) */}
                  <div className="flex flex-col">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
                        Proof Document (Max 30 KB)
                      </label>
                      <span className="text-[10px] font-semibold text-zinc-400">PDF, PNG, JPG</span>
                    </div>

                    {concessionForm.documentUrl ? (
                      <div className="flex-1 flex items-center justify-between p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl">
                        <div className="flex items-center gap-2.5 min-w-0 pr-2">
                          <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                            <FileText size={16} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-emerald-950 truncate">{concessionForm.documentName || "Proof Document"}</p>
                            <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded font-mono font-bold inline-block mt-0.5">
                              {(concessionForm.documentSize ? (concessionForm.documentSize / 1024).toFixed(1) : '<30')} KB
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setViewProofModal({ open: true, url: concessionForm.documentUrl, name: concessionForm.documentName || "Proof Document", type: concessionForm.documentType })}
                            className="px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100 rounded-lg transition-all cursor-pointer"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => setConcessionForm(prev => ({ ...prev, documentUrl: "", documentName: "", documentSize: 0, documentType: "" }))}
                            className="p-1 text-zinc-400 hover:text-red-600 rounded-lg hover:bg-white transition-all cursor-pointer"
                            title="Remove document"
                          >
                            <X size={15} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="flex-1 border-2 border-dashed border-zinc-200 hover:border-purple-300 bg-zinc-50/70 hover:bg-purple-50/20 rounded-2xl p-4 flex flex-col items-center justify-center text-center cursor-pointer transition-all min-h-[96px]">
                        <UploadCloud size={22} className="text-zinc-400 mb-1.5 shrink-0" />
                        <span className="block text-xs font-bold text-zinc-700">Click to upload sanction order / proof</span>
                        <span className="block text-[10px] text-zinc-400 mt-1">Strict file limit: Maximum 30 KB</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,application/pdf"
                          onChange={handleConcessionDocUpload}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>

                  {/* Remarks */}
                  <div className="flex flex-col">
                    <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block mb-1.5">Remarks &amp; Sanction Notes</label>
                    <textarea
                      value={concessionForm.remarks}
                      onChange={e => setConcessionForm({ ...concessionForm, remarks: e.target.value })}
                      rows={3}
                      placeholder="Enter approval reference, sanction order no, or remarks..."
                      className="flex-1 w-full px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-2xl outline-none focus:ring-4 focus:ring-purple-100 focus:border-purple-600 text-sm font-medium resize-none min-h-[96px]"
                    />
                  </div>
                </div>
              </div>

              <div className="px-7 py-4 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-3 bg-zinc-50/60">
                <span className="text-xs text-zinc-500 font-medium whitespace-nowrap">
                  Status: <span className="font-bold text-amber-600">Pending Principal Approval</span>
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowConcessionModal(false)}
                    className="px-4 py-2 text-xs font-bold text-zinc-600 hover:bg-zinc-200/70 rounded-xl transition-all cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveConcession}
                    disabled={saving || !concessionForm.studentName || (!concessionForm.amount && !concessionForm.percentage)}
                    className="px-5 py-2.5 bg-[#120c7a] text-white text-xs font-bold rounded-xl hover:bg-blue-900 disabled:opacity-50 flex items-center gap-2 shadow-md shadow-[#120c7a]/20 cursor-pointer whitespace-nowrap"
                  >
                    {saving ? <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-white" /> : <BadgeCheck size={15} />}
                    <span>{editConcessionId ? "Update Concession" : "Submit for Principal Approval"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* View Proof Document Modal */}
        {viewProofModal.open && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[110] flex items-center justify-center p-4" onClick={() => setViewProofModal({ open: false, url: "", name: "", type: "" })}>
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText size={18} className="text-[#120c7a]" />
                  <h3 className="font-bold text-zinc-800 text-sm truncate max-w-md">{viewProofModal.name || "Proof Document"}</h3>
                </div>
                <div className="flex items-center gap-2">
                  {viewProofModal.url && (
                    <a
                      href={viewProofModal.url}
                      download={viewProofModal.name || "Proof_Document"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-xl text-xs font-bold flex items-center gap-1 transition-all"
                    >
                      <Download size={13} /> Download
                    </a>
                  )}
                  <button onClick={() => setViewProofModal({ open: false, url: "", name: "", type: "" })} className="p-2 hover:bg-zinc-100 rounded-xl text-zinc-400 hover:text-zinc-600">
                    <X size={18} />
                  </button>
                </div>
              </div>
              <div className="p-4 flex-1 overflow-auto bg-zinc-100/50 flex items-center justify-center min-h-[300px]">
                {viewProofModal.url?.startsWith("data:application/pdf") || viewProofModal.type?.includes("pdf") ? (
                  <iframe src={viewProofModal.url} title="Document Preview" className="w-full h-[65vh] rounded-xl border border-zinc-200 bg-white" />
                ) : (
                  <img src={viewProofModal.url} alt="Proof Document" className="max-h-[65vh] max-w-full object-contain rounded-xl shadow-sm border border-zinc-200 bg-white" />
                )}
              </div>
              <div className="px-6 py-3 border-t border-zinc-100 bg-zinc-50/50 flex justify-end">
                <button
                  type="button"
                  onClick={() => setViewProofModal({ open: false, url: "", name: "", type: "" })}
                  className="px-4 py-2 bg-zinc-200 hover:bg-zinc-300 text-zinc-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Transport Stage Modal */}
        {showTransportModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4" onClick={() => setShowTransportModal(false)}>
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md" onClick={e => e.stopPropagation()}>
              <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between">
                <h3 className="font-bold text-zinc-800 flex items-center gap-2"><Bus size={18} className="text-[#120c7a]" /> {editTransportId ? "Edit Transport Stage" : "Add Transport Stage"}</h3>
                <button onClick={() => setShowTransportModal(false)} className="p-2 hover:bg-zinc-100 rounded-xl"><X size={18} /></button>
              </div>
              <div className="p-6 space-y-4">
                <div>
                  <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Stage Number</label>
                  <input value={transportForm.stageNo} onChange={e => setTransportForm({ ...transportForm, stageNo: e.target.value })}
                    className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium" placeholder="e.g. 1, 2, 3..." />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Stage Location</label>
                  <input value={transportForm.location} onChange={e => setTransportForm({ ...transportForm, location: e.target.value })}
                    className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium" placeholder="e.g. Anna Nagar, Tambaram..." />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Fee (₹)</label>
                  <input value={transportForm.fee} onChange={e => setTransportForm({ ...transportForm, fee: e.target.value })} type="number"
                    className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#120c7a] text-sm font-medium" placeholder="0" />
                </div>
              </div>
              <div className="px-6 py-4 border-t border-zinc-100 flex justify-end gap-3">
                <button onClick={() => setShowTransportModal(false)} className="px-5 py-2.5 text-sm font-bold text-zinc-500 hover:bg-zinc-100 rounded-xl">Cancel</button>
                <button onClick={handleSaveTransportStage} disabled={saving || !transportForm.stageNo || !transportForm.location || !transportForm.fee}
                  className="px-6 py-2.5 bg-[#120c7a] text-white text-sm font-bold rounded-xl hover:bg-blue-900 disabled:opacity-50 flex items-center gap-2">
                  {saving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <CheckCircle2 size={16} />}
                  {editTransportId ? "Update" : "Add Stage"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Fee Head Management Modal */}
      {showHeadModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setShowHeadModal(false)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[80vh] overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="bg-[#120c7a] px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Tags className="text-white" size={20} />
                <h3 className="text-lg font-bold text-white">Manage Fee Heads</h3>
              </div>
              <button onClick={() => setShowHeadModal(false)} className="p-1.5 hover:bg-white/20 rounded-lg text-white/70 hover:text-white transition-all">
                <X size={20} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto max-h-[calc(80vh-72px)]">
              {feeHeads.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 border-2 border-dashed border-zinc-200 rounded-2xl">
                  <div className="w-12 h-12 bg-zinc-50 rounded-2xl flex items-center justify-center text-zinc-300 mb-3">
                    <Layers size={24} />
                  </div>
                  <p className="text-zinc-500 text-sm font-bold">No fee heads yet</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {feeHeads.map((head, idx) => (
                    <div key={idx} className="flex items-center gap-2 bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 group hover:border-[#120c7a]/20 transition-all">
                      {headEditIdx === idx ? (
                        <>
                          <input value={headEditVal} onChange={e => setHeadEditVal(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                const next = [...feeHeads];
                                next[idx] = { ...next[idx], name: headEditVal };
                                setFeeHeads(next);
                                setHeadEditIdx(null);
                              }
                            }}
                            className="flex-1 bg-white border border-[#120c7a] rounded-lg px-2 py-1 text-sm font-bold outline-none" autoFocus />
                          <button onClick={() => { const next = [...feeHeads]; next[idx] = { ...next[idx], name: headEditVal }; setFeeHeads(next); setHeadEditIdx(null); }}
                            className="text-green-600 hover:text-green-700 p-1"><CheckCircle2 size={16} /></button>
                        </>
                      ) : (
                        <>
                          <span className="flex-1 text-sm font-bold text-zinc-700">{head.name || head}</span>
                          <select value={head.splitType || "student"} onChange={e => {
                            const next = [...feeHeads];
                            next[idx] = { ...next[idx], splitType: e.target.value };
                            setFeeHeads(next);
                          }}
                            className="text-[9px] px-2 py-1 bg-white border border-zinc-200 rounded-lg font-bold outline-none focus:ring-2 focus:ring-blue-200"
                            onClick={e => e.stopPropagation()}>
                            <option value="semester">Semester-wise</option>
                            <option value="academic-year">Academic Year-wise</option>
                            <option value="student">Student-wise</option>
                          </select>
                          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-all">
                            <button onClick={() => { setHeadEditIdx(idx); setHeadEditVal(head.name || head); }}
                              className="p-1.5 text-zinc-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg"><Pencil size={14} /></button>
                            <button onClick={() => setFeeHeads(feeHeads.filter((_, i) => i !== idx))}
                              className="p-1.5 text-zinc-400 hover:text-red-600 hover:bg-red-50 rounded-lg"><Trash2 size={14} /></button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-4 flex items-center gap-2">
                <button onClick={() => {
                  let newName = "New Fee Head";
                  let c = 1;
                  while (feeHeads.some(h => (h.name || h) === newName)) { newName = `New Fee Head ${c}`; c++; }
                  const newIdx = feeHeads.length;
                  setFeeHeads([...feeHeads, { name: newName, splitType: "student" }]);
                  setHeadEditIdx(newIdx);
                  setHeadEditVal(newName);
                }}
                  className="flex items-center gap-1.5 text-sm font-bold text-[#120c7a] hover:underline px-3 py-2">
                  <Plus size={16} /> Add Fee Head
                </button>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-zinc-100 flex justify-end gap-3 bg-zinc-50">
              <button onClick={() => setShowHeadModal(false)}
                className="px-5 py-2.5 text-sm font-bold text-zinc-500 hover:bg-zinc-200 rounded-xl transition-all">
                Cancel
              </button>
              <button onClick={async () => {
                const cleaned = feeHeads.filter(h => (h.name || h || "").toString().trim() !== "");
                if (cleaned.length === 0) return;
                try {
                  await setDoc(doc(db, "fee_categories", "global"), { categories: cleaned, updatedAt: new Date().toISOString() });
                  setFeeHeads(cleaned);
                  showToast("Fee heads saved");
                  setShowHeadModal(false);
                } catch { showToast("Failed to save", "error"); }
              }}
                className="px-6 py-2.5 bg-[#120c7a] text-white text-sm font-bold rounded-xl hover:bg-blue-900 flex items-center gap-2 shadow-lg">
                <Save size={16} /> Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Opening Dues / Arrears Modal */}
      {showOpeningDuesModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 lg:p-8" onClick={() => setShowOpeningDuesModal(false)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-6xl xl:max-w-7xl max-h-[92vh] overflow-hidden flex flex-col transform animate-in zoom-in-95 duration-200 border border-zinc-100" onClick={e => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-amber-600 via-amber-700 to-amber-800 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-white/10 rounded-2xl flex items-center justify-center backdrop-blur-sm">
                  <FileSpreadsheet size={20} className="text-amber-200" />
                </div>
                <div>
                  <h3 className="font-bold text-base sm:text-lg">Previous Academic Year Dues (Opening Balance)</h3>
                  <p className="text-xs text-amber-100">
                    Batch-wise Excel template download with active fee heads & bulk upload
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOpeningDuesModal(false)}
                className="p-1.5 hover:bg-white/20 rounded-xl text-white/80 hover:text-white transition-all cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Navigation Tabs inside Modal */}
            <div className="px-6 pt-3 border-b border-zinc-200 bg-zinc-50 flex items-center gap-2 overflow-x-auto">
              <button
                type="button"
                onClick={() => setOpeningDuesTab("template")}
                className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-2 cursor-pointer ${openingDuesTab === "template"
                    ? "border-amber-600 text-amber-800 bg-white shadow-sm"
                    : "border-transparent text-zinc-500 hover:text-zinc-800"
                  }`}
              >
                <Download size={14} />
                <span>1. Download Excel Template</span>
              </button>

              <button
                type="button"
                onClick={() => setOpeningDuesTab("upload")}
                className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-2 cursor-pointer ${openingDuesTab === "upload" || openingDuesTab === "preview"
                    ? "border-amber-600 text-amber-800 bg-white shadow-sm"
                    : "border-transparent text-zinc-500 hover:text-zinc-800"
                  }`}
              >
                <Upload size={14} />
                <span>2. Upload Filled Excel</span>
                {uploadedDuesData.length > 0 && (
                  <span className="px-1.5 py-0.2 bg-amber-100 text-amber-800 rounded-full text-[10px] font-extrabold">
                    {uploadedDuesData.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setOpeningDuesTab("view")}
                className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-2 cursor-pointer ${openingDuesTab === "view"
                    ? "border-amber-600 text-amber-800 bg-white shadow-sm"
                    : "border-transparent text-zinc-500 hover:text-zinc-800"
                  }`}
              >
                <FileText size={14} />
                <span>3. View Uploaded Arrears</span>
                <span className="px-1.5 py-0.2 bg-zinc-200 text-zinc-700 rounded-full text-[10px] font-extrabold">
                  {openingDues.length}
                </span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto flex-1 space-y-5">
              {/* TAB 1: DOWNLOAD TEMPLATE */}
              {openingDuesTab === "template" && (
                <div className="space-y-4">
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 space-y-2">
                    <p className="font-bold flex items-center gap-2 text-amber-950">
                      <HelpCircle size={15} /> How Opening Dues Template Works:
                    </p>
                    <ul className="list-disc pl-5 space-y-1 text-amber-800">
                      <li>Choose <b>Programme</b> (UG / PG) ➔ <b>Batch</b> (e.g. 2024-2028) ➔ <b>Academic Year</b> (e.g. 2024-2025).</li>
                      <li>The template automatically includes columns for all <b>{activeHeadsList.length} configured Fee Heads</b>: <i>{activeHeadsList.slice(0, 5).join(", ")}{activeHeadsList.length > 5 ? `, and ${activeHeadsList.length - 5} more` : ""}</i>.</li>
                      <li>All registered students in this batch will be pre-filled so you only need to enter the due amounts for students with arrears.</li>
                      <li>Leave <b>0</b> or blank for students who have already settled past dues.</li>
                    </ul>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-zinc-50 border border-zinc-200 p-5 rounded-2xl">
                    {/* 1. Programme Selection */}
                    <div>
                      <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1.5">
                        1. Select Programme
                      </label>
                      <select
                        value={openingDuesProg}
                        onChange={e => {
                          const p = e.target.value;
                          setOpeningDuesProg(p);
                          setSelectedBatchForTemplate("");
                          setSelectedYearForTemplate("");
                        }}
                        className="w-full px-3 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-amber-200 focus:border-amber-600"
                      >
                        {netkampusAvailableProgs.map(p => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                    </div>

                    {/* 2. Batch Selection (Cascades from Programme) */}
                    <div>
                      <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1.5">
                        2. Select Student Batch
                      </label>
                      <select
                        value={selectedBatchForTemplate}
                        onChange={e => setSelectedBatchForTemplate(e.target.value)}
                        className="w-full px-3 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-amber-200 focus:border-amber-600"
                      >
                        {openingDuesBatches.map(b => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                    </div>

                    {/* 3. Academic Year Selection (Cascades from Batch) */}
                    <div>
                      <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1.5">
                        3. Select Academic Year
                      </label>
                      <select
                        value={selectedYearForTemplate}
                        onChange={e => setSelectedYearForTemplate(e.target.value)}
                        className="w-full px-3 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-amber-200 focus:border-amber-600"
                      >
                        {openingDuesYears.map(y => (
                          <option key={y} value={y}>{y}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Summary & Download Button */}
                  <div className="bg-white border border-zinc-200 rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-zinc-700">
                        Targeting: <span className="text-amber-700 font-black">{openingDuesProg} • Batch {selectedBatchForTemplate || "—"} • {selectedYearForTemplate || "—"}</span>
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {new Set(students.filter(s => isBatchMatch(s.batch || s._profile_data?.batch, selectedBatchForTemplate)).map(s => (s.regNo || s.examNumber || s.rollNo || "").trim().toUpperCase()).filter(Boolean)).size} registered students ready to be pre-filled with {activeHeadsList.length} fee heads.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleDownloadOpeningDuesTemplate}
                      className="w-full sm:w-auto px-5 py-2.5 bg-[#120c7a] hover:bg-blue-900 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-md shadow-[#120c7a]/20 transition-all cursor-pointer"
                    >
                      <Download size={15} />
                      Download Excel Template for Batch {selectedBatchForTemplate}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 2: UPLOAD & PREVIEW */}
              {(openingDuesTab === "upload" || openingDuesTab === "preview") && (
                <div className="space-y-4">
                  {uploadedDuesData.length === 0 ? (
                    <div className="border-2 border-dashed border-zinc-300 hover:border-amber-500 rounded-3xl p-8 text-center transition-all bg-zinc-50/50">
                      <div className="w-14 h-14 bg-amber-100 text-amber-700 rounded-2xl flex items-center justify-center mx-auto mb-3">
                        <FileUp size={28} />
                      </div>
                      <h4 className="font-bold text-zinc-800 text-sm">Upload Filled Arrears Excel File</h4>
                      <p className="text-xs text-zinc-500 mt-1 max-w-md mx-auto">
                        Upload the filled template (.xlsx or .xls). The system will automatically detect the Register Numbers and mapped Fee Heads.
                      </p>
                      <label className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl cursor-pointer shadow-md shadow-amber-600/20 transition-all">
                        <Upload size={15} />
                        <span>Select Excel File</span>
                        <input
                          type="file"
                          accept=".xlsx, .xls"
                          onChange={handleUploadOpeningDuesExcel}
                          className="hidden"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Summary Ribbon */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4">
                          <p className="text-[10px] font-bold text-amber-700 uppercase">Arrear Entries</p>
                          <p className="text-xl font-black text-amber-950 mt-1">{uploadedDuesData.length}</p>
                        </div>
                        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4">
                          <p className="text-[10px] font-bold text-blue-700 uppercase">Students with Dues</p>
                          <p className="text-xl font-black text-blue-950 mt-1">
                            {new Set(uploadedDuesData.map(e => e.regNo)).size}
                          </p>
                        </div>
                        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4">
                          <p className="text-[10px] font-bold text-emerald-700 uppercase">Total Arrears Amount</p>
                          <p className="text-xl font-black text-emerald-950 mt-1">
                            ₹{uploadedDuesData.reduce((s, e) => s + (Number(e.amount) || 0), 0).toLocaleString()}
                          </p>
                        </div>
                      </div>

                      {/* Preview Table */}
                      <div className="border border-zinc-200 rounded-2xl overflow-hidden bg-white">
                        <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between">
                          <h5 className="font-bold text-xs text-zinc-700">Preview Parsed Arrears Records</h5>
                          <span className="text-[10px] text-zinc-400 font-semibold">Showing first 50 records</span>
                        </div>
                        <div className="overflow-x-auto max-h-[45vh]">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-zinc-100 text-zinc-500 uppercase text-[9px] font-bold sticky top-0">
                              <tr>
                                <th className="px-3.5 py-2.5">Reg No</th>
                                <th className="px-3.5 py-2.5">Student Name</th>
                                <th className="px-3.5 py-2.5">Dept</th>
                                <th className="px-3.5 py-2.5">Batch</th>
                                <th className="px-3.5 py-2.5">AY</th>
                                <th className="px-3.5 py-2.5">Fee Head</th>
                                <th className="px-3.5 py-2.5 text-right">Amount</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100">
                              {uploadedDuesData.slice(0, 50).map((row, i) => (
                                <tr key={i} className="hover:bg-zinc-50">
                                  <td className="px-3.5 py-2.5 font-mono font-bold text-[#120c7a] whitespace-nowrap">{row.regNo}</td>
                                  <td className="px-3.5 py-2.5 font-bold text-zinc-800 whitespace-nowrap">{row.studentName}</td>
                                  <td className="px-3.5 py-2.5 text-zinc-600 font-medium whitespace-nowrap">{row.department}</td>
                                  <td className="px-3.5 py-2.5 whitespace-nowrap">{row.batch}</td>
                                  <td className="px-3.5 py-2.5 whitespace-nowrap">{row.academicYear}</td>
                                  <td className="px-3.5 py-2.5 font-bold text-amber-800 whitespace-nowrap">{row.head}</td>
                                  <td className="px-3.5 py-2.5 text-right font-black text-zinc-900 whitespace-nowrap text-sm">₹{Number(row.amount).toLocaleString()}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Action buttons */}
                      <div className="flex items-center justify-between pt-2">
                        <button
                          type="button"
                          onClick={() => setUploadedDuesData([])}
                          className="px-4 py-2 text-xs font-bold text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 rounded-xl transition-all cursor-pointer"
                        >
                          ✕ Clear & Upload Another
                        </button>

                        <button
                          type="button"
                          disabled={duesUploading}
                          onClick={handleConfirmSaveOpeningDues}
                          className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-lg shadow-emerald-600/20 flex items-center gap-2 cursor-pointer disabled:opacity-50 transition-all"
                        >
                          {duesUploading ? (
                            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                          ) : (
                            <Save size={16} />
                          )}
                          <span>Confirm & Save {uploadedDuesData.length} Dues to System</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: VIEW & MANAGE UPLOADED ARREARS */}
              {openingDuesTab === "view" && (
                <div className="space-y-4">
                  {/* Filters */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                      <input
                        type="text"
                        placeholder="Search by student, reg no, or fee head..."
                        value={openingDuesSearch}
                        onChange={e => setOpeningDuesSearch(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-amber-200"
                      />
                    </div>

                    <select
                      value={openingDuesBatchFilter}
                      onChange={e => setOpeningDuesBatchFilter(e.target.value)}
                      className="px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-amber-200"
                    >
                      <option value="ALL">All Batches</option>
                      {allAvailableBatches.map(b => (
                        <option key={b} value={b}>Batch: {b}</option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => setOpeningDuesTab("template")}
                      className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold rounded-xl border border-amber-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus size={14} /> Add / Import More
                    </button>
                  </div>

                  {/* Arrears List Table */}
                  {(() => {
                    const filtered = openingDues.filter(od => {
                      if (openingDuesBatchFilter !== "ALL" && (od.batch || "").trim().toLowerCase() !== openingDuesBatchFilter.trim().toLowerCase()) {
                        return false;
                      }
                      if (openingDuesSearch) {
                        const q = openingDuesSearch.toLowerCase();
                        const matches = (od.studentName || "").toLowerCase().includes(q) ||
                          (od.regNo || "").toLowerCase().includes(q) ||
                          (od.head || "").toLowerCase().includes(q) ||
                          (od.academicYear || "").toLowerCase().includes(q);
                        if (!matches) return false;
                      }
                      return true;
                    });

                    const totalArrearAmt = filtered.reduce((s, od) => s + (Number(od.amount) || 0), 0);

                    return (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between text-xs font-bold text-zinc-500">
                          <span>Showing {filtered.length} opening due record{filtered.length !== 1 ? 's' : ''}</span>
                          <span className="text-amber-800 font-extrabold">Total: ₹{totalArrearAmt.toLocaleString()}</span>
                        </div>

                        <div className="border border-zinc-200 rounded-2xl overflow-hidden bg-white">
                          <div className="overflow-x-auto max-h-[52vh]">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-zinc-50 text-zinc-500 uppercase text-[9px] font-bold sticky top-0 border-b border-zinc-200">
                                <tr>
                                  <th className="px-3.5 py-2.5">S.No</th>
                                  <th className="px-3.5 py-2.5">Reg No</th>
                                  <th className="px-3.5 py-2.5">Student Name</th>
                                  <th className="px-3.5 py-2.5">Dept</th>
                                  <th className="px-3.5 py-2.5">Batch</th>
                                  <th className="px-3.5 py-2.5">Academic Year</th>
                                  <th className="px-3.5 py-2.5">Fee Head</th>
                                  <th className="px-3.5 py-2.5 text-right">Due Amount</th>
                                  <th className="px-3.5 py-2.5 text-center">Action</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-100">
                                {filtered.length === 0 ? (
                                  <tr>
                                    <td colSpan={9} className="px-4 py-8 text-center text-zinc-400 text-xs">
                                      No opening dues found. Use "Download Template" and "Upload Excel" to import.
                                    </td>
                                  </tr>
                                ) : (
                                  filtered.map((od, idx) => (
                                    <tr key={od.id || idx} className="hover:bg-zinc-50">
                                      <td className="px-3.5 py-2.5 text-zinc-400">{idx + 1}</td>
                                      <td className="px-3.5 py-2.5 font-mono font-bold text-[#120c7a] whitespace-nowrap">{od.regNo}</td>
                                      <td className="px-3.5 py-2.5 font-bold text-zinc-800 whitespace-nowrap">{od.studentName}</td>
                                      <td className="px-3.5 py-2.5 text-zinc-600 font-medium whitespace-nowrap">{od.department}</td>
                                      <td className="px-3.5 py-2.5 whitespace-nowrap">{od.batch}</td>
                                      <td className="px-3.5 py-2.5 font-semibold text-zinc-600 whitespace-nowrap">{od.academicYear}</td>
                                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                                        <span className="px-2.5 py-1 bg-amber-50 text-amber-800 rounded-lg font-bold text-[10px] border border-amber-200">
                                          {od.head}
                                        </span>
                                      </td>
                                      <td className="px-3.5 py-2.5 text-right font-black text-zinc-900 whitespace-nowrap text-sm">₹{(Number(od.amount) || 0).toLocaleString()}</td>
                                      <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteOpeningDue(od.id)}
                                          className="p-1.5 hover:bg-red-50 text-zinc-400 hover:text-red-600 rounded-lg transition-all cursor-pointer"
                                          title="Delete Opening Due"
                                        >
                                          <Trash2 size={14} />
                                        </button>
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-200 flex items-center justify-between">
              <span className="text-xs text-zinc-400">
                Opening dues integrate directly with student accounts & online fees portal.
              </span>
              <button
                type="button"
                onClick={() => setShowOpeningDuesModal(false)}
                className="px-5 py-2 text-xs font-bold text-zinc-600 hover:bg-zinc-200 rounded-xl transition-all cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Fee Upload (Netkampus / Prior ERP Settlement) Modal */}
      {showNetkampusModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 lg:p-8" onClick={() => setShowNetkampusModal(false)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-6xl xl:max-w-7xl max-h-[92vh] overflow-hidden flex flex-col transform animate-in zoom-in-95 duration-200 border border-zinc-100" onClick={e => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-purple-800 via-indigo-800 to-[#120c7a] text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-white/10 rounded-2xl flex items-center justify-center backdrop-blur-sm">
                  <UploadCloud size={20} className="text-purple-200" />
                </div>
                <div>
                  <h3 className="font-bold text-base sm:text-lg">Bulk Fee Upload (Settled by Netkampus / Prior Payments)</h3>
                  <p className="text-xs text-purple-200">
                    Import historical payments made before ERP rollout — credits fee heads, updates remaining dues, and marks as "Settled by Netkampus"
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNetkampusModal(false)}
                className="p-1.5 hover:bg-white/20 rounded-xl text-white/80 hover:text-white transition-all cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Navigation Tabs inside Modal */}
            <div className="px-6 pt-3 border-b border-zinc-200 bg-zinc-50 flex items-center gap-2 overflow-x-auto">
              <button
                type="button"
                onClick={() => setNetkampusTab("template")}
                className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-2 cursor-pointer ${netkampusTab === "template"
                    ? "border-purple-700 text-purple-900 bg-white shadow-sm"
                    : "border-transparent text-zinc-500 hover:text-zinc-800"
                  }`}
              >
                <Download size={14} />
                <span>1. Download Excel Template</span>
              </button>

              <button
                type="button"
                onClick={() => setNetkampusTab("upload")}
                className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-2 cursor-pointer ${netkampusTab === "upload" || netkampusTab === "preview"
                    ? "border-purple-700 text-purple-900 bg-white shadow-sm"
                    : "border-transparent text-zinc-500 hover:text-zinc-800"
                  }`}
              >
                <Upload size={14} />
                <span>2. Upload Filled Excel</span>
                {uploadedNetkampusData.length > 0 && (
                  <span className="px-1.5 py-0.2 bg-purple-100 text-purple-800 rounded-full text-[10px] font-extrabold">
                    {uploadedNetkampusData.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setNetkampusTab("view")}
                className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all border-b-2 flex items-center gap-2 cursor-pointer ${netkampusTab === "view"
                    ? "border-purple-700 text-purple-900 bg-white shadow-sm"
                    : "border-transparent text-zinc-500 hover:text-zinc-800"
                  }`}
              >
                <FileText size={14} />
                <span>3. View Netkampus Settlements</span>
                <span className="px-1.5 py-0.2 bg-purple-100 text-purple-800 rounded-full text-[10px] font-extrabold">
                  {netkampusSettlements.length}
                </span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto flex-1 space-y-5">
              {/* TAB 1: DOWNLOAD TEMPLATE */}
              {netkampusTab === "template" && (
                <div className="space-y-4">
                  <div className="bg-purple-50 border border-purple-200 rounded-2xl p-4 text-xs text-purple-900 space-y-2">
                    <p className="font-bold flex items-center gap-2 text-purple-950">
                      <HelpCircle size={15} /> How Bulk Fee Upload (Netkampus) Works:
                    </p>
                    <ul className="list-disc pl-5 space-y-1 text-purple-800">
                      <li>Choose <b>Programme</b> (UG / PG) ➔ <b>Batch</b> (e.g. 2024-2028) ➔ <b>Academic Year</b> (e.g. 2024-2025).</li>
                      <li>The template automatically includes columns for all <b>{netkampusTemplateHeads.length} active Fee Heads</b> ({netkampusTemplateHeads.slice(0, 4).join(", ")}{netkampusTemplateHeads.length > 4 ? ` + ${netkampusTemplateHeads.length - 4} more` : ""}).</li>
                      <li>All enrolled students in this batch are pre-filled so accounts staff only enter the amounts paid, transaction date, and transaction ID.</li>
                      <li>When uploaded, the student's fee structure will automatically deduct this amount, and <b>only the remaining due will be shown</b>.</li>
                      <li>In student portal & collect payment, this is recorded as <b>"Settled by Netkampus"</b>, and official ERP receipts will not be generated.</li>
                    </ul>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-zinc-50 border border-zinc-200 p-5 rounded-2xl">
                    {/* 1. Programme Selection */}
                    <div>
                      <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1.5">
                        1. Select Programme
                      </label>
                      <select
                        value={netkampusProg}
                        onChange={e => {
                          const p = e.target.value;
                          setNetkampusProg(p);
                          setNetkampusBatch("");
                          setNetkampusYear("");
                        }}
                        className="w-full px-3 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-purple-200 focus:border-purple-600"
                      >
                        {netkampusAvailableProgs.map(p => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                    </div>

                    {/* 2. Batch Selection (Cascades from Programme) */}
                    <div>
                      <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1.5">
                        2. Select Student Batch
                      </label>
                      <select
                        value={netkampusBatch}
                        onChange={e => setNetkampusBatch(e.target.value)}
                        className="w-full px-3 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-purple-200 focus:border-purple-600"
                      >
                        {netkampusBatches.map(b => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                    </div>

                    {/* 3. Academic Year Selection (Cascades from Batch) */}
                    <div>
                      <label className="text-[10px] font-bold text-zinc-500 uppercase block mb-1.5">
                        3. Select Academic Year
                      </label>
                      <select
                        value={netkampusYear}
                        onChange={e => setNetkampusYear(e.target.value)}
                        className="w-full px-3 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-purple-200 focus:border-purple-600"
                      >
                        {netkampusYears.map(y => (
                          <option key={y} value={y}>{y}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Summary & Download Button */}
                  <div className="bg-white border border-zinc-200 rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-zinc-700">
                        Targeting: <span className="text-purple-700 font-black">{netkampusProg} • Batch {netkampusBatch || "—"} • {netkampusYear || "—"}</span>
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {netkampusEnrolledStudents.length} registered students ready to be pre-filled with {netkampusTemplateHeads.length} fee heads.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleDownloadNetkampusTemplate}
                      className="w-full sm:w-auto px-5 py-2.5 bg-purple-700 hover:bg-purple-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-md shadow-purple-700/20 transition-all cursor-pointer"
                    >
                      <Download size={15} />
                      Download Pre-filled Excel Template
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 2: UPLOAD & PREVIEW */}
              {(netkampusTab === "upload" || netkampusTab === "preview") && (
                <div className="space-y-4">
                  {/* Upload Box */}
                  <div className="border-2 border-dashed border-purple-200 hover:border-purple-400 bg-purple-50/30 rounded-2xl p-6 text-center transition-all">
                    <input
                      type="file"
                      accept=".xlsx, .xls"
                      onChange={handleUploadNetkampusExcel}
                      id="netkampus-excel-upload"
                      className="hidden"
                    />
                    <label htmlFor="netkampus-excel-upload" className="cursor-pointer block space-y-2">
                      <div className="w-12 h-12 bg-purple-100 text-purple-700 rounded-2xl flex items-center justify-center mx-auto">
                        <FileUp size={24} />
                      </div>
                      <p className="text-sm font-bold text-zinc-800">
                        Click to upload filled Excel file (.xlsx / .xls)
                      </p>
                      <p className="text-xs text-zinc-400">
                        Amounts greater than 0 will be credited against student fee heads and deducted from current dues
                      </p>
                    </label>
                  </div>

                  {/* Preview Section */}
                  {uploadedNetkampusData.length > 0 && (
                    <div className="space-y-4">
                      {/* Summary Banner */}
                      <div className="bg-purple-50 border border-purple-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-3">
                          <CheckCircle2 size={20} className="text-purple-600" />
                          <div>
                            <p className="font-bold text-purple-950">
                              Parsed {uploadedNetkampusData.length} Fee Payments across {new Set(uploadedNetkampusData.map(e => e.regNo)).size} Students
                            </p>
                            <p className="text-purple-700 text-[11px]">
                              Total Amount Settled via Netkampus: <span className="font-black text-sm text-purple-900">₹{uploadedNetkampusData.reduce((s, e) => s + e.amount, 0).toLocaleString()}</span>
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setUploadedNetkampusData([])}
                            className="px-4 py-2 text-zinc-600 hover:bg-zinc-100 rounded-xl text-xs font-bold transition-all cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={netkampusUploading}
                            onClick={handleConfirmSaveNetkampus}
                            className="px-5 py-2.5 bg-purple-700 hover:bg-purple-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-lg shadow-purple-700/25 transition-all cursor-pointer"
                          >
                            {netkampusUploading ? (
                              <>
                                <RefreshCw size={14} className="animate-spin" />
                                Saving Payments...
                              </>
                            ) : (
                              <>
                                <Check size={14} />
                                Confirm & Save Netkampus Settlements
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Preview Table */}
                      <div className="border border-zinc-200 rounded-2xl overflow-hidden bg-white">
                        <div className="overflow-x-auto max-h-[45vh]">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-zinc-50 text-zinc-500 uppercase text-[9px] font-bold sticky top-0 border-b border-zinc-200">
                              <tr>
                                <th className="px-3.5 py-2.5">S.No</th>
                                <th className="px-3.5 py-2.5">Reg No</th>
                                <th className="px-3.5 py-2.5">Student Name</th>
                                <th className="px-3.5 py-2.5">Dept</th>
                                <th className="px-3.5 py-2.5">Batch</th>
                                <th className="px-3.5 py-2.5">Academic Year</th>
                                <th className="px-3.5 py-2.5">Fee Head</th>
                                <th className="px-3.5 py-2.5 text-right">Amount</th>
                                <th className="px-3.5 py-2.5">Date</th>
                                <th className="px-3.5 py-2.5">Txn ID / Ref</th>
                                <th className="px-3.5 py-2.5 text-center">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 font-medium">
                              {uploadedNetkampusData.slice(0, 100).map((row, idx) => (
                                <tr key={idx} className="hover:bg-zinc-50/80">
                                  <td className="px-3.5 py-2 text-zinc-400 text-[11px]">{idx + 1}</td>
                                  <td className="px-3.5 py-2 font-mono font-bold text-zinc-800">{row.regNo}</td>
                                  <td className="px-3.5 py-2 font-bold text-zinc-700">{row.studentName}</td>
                                  <td className="px-3.5 py-2 text-zinc-500 text-[11px]">{row.department}</td>
                                  <td className="px-3.5 py-2 text-zinc-500 text-[11px]">{row.batch}</td>
                                  <td className="px-3.5 py-2 text-zinc-500 text-[11px]">{row.academicYear}</td>
                                  <td className="px-3.5 py-2">
                                    <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-md text-[10px] font-bold">
                                      {row.head}
                                    </span>
                                  </td>
                                  <td className="px-3.5 py-2 text-right font-black text-purple-700">
                                    ₹{row.amount.toLocaleString()}
                                  </td>
                                  <td className="px-3.5 py-2 text-zinc-500 text-[11px]">
                                    {row.dateOfTransaction instanceof Date ? row.dateOfTransaction.toLocaleDateString('en-IN') : String(row.dateOfTransaction)}
                                  </td>
                                  <td className="px-3.5 py-2 font-mono text-[10px] text-zinc-500">
                                    {row.transactionId}
                                  </td>
                                  <td className="px-3.5 py-2 text-center">
                                    <span className="px-2 py-0.5 bg-purple-50 text-purple-700 rounded-full text-[9px] font-bold border border-purple-200">
                                      Settled by Netkampus
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {uploadedNetkampusData.length > 100 && (
                          <div className="p-2.5 bg-zinc-50 border-t border-zinc-200 text-center text-xs text-zinc-400 font-bold">
                            Showing first 100 of {uploadedNetkampusData.length} records in preview
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: VIEW NETKAMPUS SETTLEMENTS */}
              {netkampusTab === "view" && (
                <div className="space-y-4">
                  {/* Filters Bar */}
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-zinc-50 border border-zinc-200 p-3.5 rounded-2xl">
                    <div className="relative w-full sm:w-72">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                      <input
                        type="text"
                        placeholder="Search by student, reg no, or head..."
                        value={netkampusSearch}
                        onChange={e => setNetkampusSearch(e.target.value)}
                        className="w-full pl-8 pr-3 py-1.5 bg-white border border-zinc-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-purple-100"
                      />
                    </div>

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <select
                        value={netkampusBatchFilter}
                        onChange={e => setNetkampusBatchFilter(e.target.value)}
                        className="px-3 py-1.5 bg-white border border-zinc-200 rounded-xl text-xs font-bold outline-none"
                      >
                        <option value="ALL">All Batches</option>
                        {Array.from(new Set(netkampusSettlements.map(p => p.batch).filter(Boolean))).sort().map(b => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => setNetkampusTab("upload")}
                        className="px-3.5 py-1.5 bg-purple-700 hover:bg-purple-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer whitespace-nowrap ml-auto"
                      >
                        <Plus size={14} /> Upload More
                      </button>
                    </div>
                  </div>

                  {/* Netkampus Payments Table */}
                  {(() => {
                    const filtered = netkampusSettlements.filter(p => {
                      if (netkampusBatchFilter !== "ALL" && (p.batch || "").trim().toLowerCase() !== netkampusBatchFilter.trim().toLowerCase()) {
                        return false;
                      }
                      if (netkampusSearch) {
                        const q = netkampusSearch.toLowerCase();
                        const matches = (p.studentName || "").toLowerCase().includes(q) ||
                          (p.examNumber || p.regNo || "").toLowerCase().includes(q) ||
                          (p.feeHead || "").toLowerCase().includes(q) ||
                          (p.academicYear || "").toLowerCase().includes(q) ||
                          (p.refNo || p.transactionId || "").toLowerCase().includes(q);
                        if (!matches) return false;
                      }
                      return true;
                    });

                    const totalSettledAmt = filtered.reduce((s, p) => s + (Number(p.amount) || 0), 0);

                    return (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between text-xs font-bold text-zinc-500">
                          <span>Showing {filtered.length} Netkampus settlement record{filtered.length !== 1 ? 's' : ''}</span>
                          <span className="text-purple-900 font-extrabold text-sm">Total Settled: ₹{totalSettledAmt.toLocaleString()}</span>
                        </div>

                        <div className="border border-zinc-200 rounded-2xl overflow-hidden bg-white">
                          <div className="overflow-x-auto max-h-[52vh]">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-zinc-50 text-zinc-500 uppercase text-[9px] font-bold sticky top-0 border-b border-zinc-200">
                                <tr>
                                  <th className="px-3.5 py-2.5">S.No</th>
                                  <th className="px-3.5 py-2.5">Reg No</th>
                                  <th className="px-3.5 py-2.5">Student Name</th>
                                  <th className="px-3.5 py-2.5">Dept</th>
                                  <th className="px-3.5 py-2.5">Batch</th>
                                  <th className="px-3.5 py-2.5">Academic Year</th>
                                  <th className="px-3.5 py-2.5">Fee Head</th>
                                  <th className="px-3.5 py-2.5 text-right">Amount</th>
                                  <th className="px-3.5 py-2.5">Txn ID / Ref</th>
                                  <th className="px-3.5 py-2.5">Payment Date</th>
                                  <th className="px-3.5 py-2.5 text-center">Status</th>
                                  <th className="px-3.5 py-2.5 text-center">Action</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-100 font-medium">
                                {filtered.length === 0 ? (
                                  <tr>
                                    <td colSpan={12} className="px-4 py-12 text-center text-zinc-400 text-xs">
                                      {netkampusSettlements.length === 0
                                        ? "No Netkampus fee payments imported yet. Use Tab 1 & 2 to download template and upload filled payments."
                                        : "No settlements match the selected filter / search."}
                                    </td>
                                  </tr>
                                ) : (
                                  filtered.map((p, idx) => (
                                    <tr key={p.id || idx} className="hover:bg-zinc-50/80">
                                      <td className="px-3.5 py-2 text-zinc-400 text-[11px]">{idx + 1}</td>
                                      <td className="px-3.5 py-2 font-mono font-bold text-zinc-800">{p.examNumber || p.regNo || "—"}</td>
                                      <td className="px-3.5 py-2 font-bold text-zinc-700">{p.studentName || "—"}</td>
                                      <td className="px-3.5 py-2 text-zinc-500 text-[11px]">{displayDept(p.department || "")}</td>
                                      <td className="px-3.5 py-2 text-zinc-500 text-[11px]">{p.batch || "—"}</td>
                                      <td className="px-3.5 py-2 text-zinc-500 text-[11px]">{p.academicYear || "—"}</td>
                                      <td className="px-3.5 py-2">
                                        <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-md text-[10px] font-bold">
                                          {p.feeHead || "Fee"}
                                        </span>
                                      </td>
                                      <td className="px-3.5 py-2 text-right font-black text-purple-700">
                                        ₹{(Number(p.amount) || 0).toLocaleString()}
                                      </td>
                                      <td className="px-3.5 py-2 font-mono text-[10px] text-zinc-500">
                                        {p.refNo || p.transactionId || p.orderId || "—"}
                                      </td>
                                      <td className="px-3.5 py-2 text-zinc-500 text-[11px]">
                                        {(() => {
                                          const ts = p.paymentDate || p.createdAt;
                                          if (!ts) return "—";
                                          const d = ts.toDate ? ts.toDate() : new Date(ts);
                                          return isNaN(d.getTime()) ? "—" : d.toLocaleDateString('en-IN');
                                        })()}
                                      </td>
                                      <td className="px-3.5 py-2 text-center">
                                        <span className="px-2 py-0.5 bg-purple-50 text-purple-700 border border-purple-200 rounded-md text-[10px] font-black">
                                          Settled by Netkampus
                                        </span>
                                      </td>
                                      <td className="px-3.5 py-2 text-center">
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteNetkampusSettlement(p.id)}
                                          className="p-1.5 text-zinc-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all cursor-pointer"
                                          title="Delete / Revert this Netkampus settlement record"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3.5 bg-zinc-50 border-t border-zinc-200 flex items-center justify-between">
              <span className="text-xs text-zinc-400">
                Netkampus settlements automatically reduce student fee dues in both cashier operations and student portal.
              </span>
              <button
                type="button"
                onClick={() => setShowNetkampusModal(false)}
                className="px-5 py-2 text-xs font-bold text-zinc-600 hover:bg-zinc-200 rounded-xl transition-all cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      <DirectScholarshipSettlementModal
        isOpen={showScholarshipSettlementModal}
        onClose={() => setShowScholarshipSettlementModal(false)}
        students={students}
        allAvailableBatches={allAvailableBatches}
        feeConfigs={feeConfigs}
        semesterConfigs={semesterConfigs}
        openingDues={openingDues}
        payments={payments}
        feeHeads={feeHeads}
        showToast={showToast}
        db={db}
      />

      {/* Official Voucher Receipt Modal */}
      <OfficialFeeReceiptModal
        open={receiptModal.open}
        onClose={() => setReceiptModal({ open: false, payment: null })}
        payment={receiptModal.payment}
        studentData={(() => {
          const p = receiptModal.payment || {};
          return (selectedStudent && matchesStudentRecord(selectedStudent, p))
            ? selectedStudent
            : (students.find(s =>
              (p.examNumber && (s.regNo === p.examNumber || s.examNumber === p.examNumber || s.rollNo === p.examNumber)) ||
              (p.regNo && (s.regNo === p.regNo || s.examNumber === p.regNo)) ||
              (p.studentId && (s.id === p.studentId || s.uid === p.studentId)) ||
              (p.uid && (s.id === p.uid || s.uid === p.uid)) ||
              (p.studentEmail && s.email && s.email.toLowerCase() === p.studentEmail.toLowerCase())
            ) || selectedStudent || studentFeeDetails?.student);
        })()}
      />

      {/* Admin Payment Recovery Modal */}
      {showRecoveryModal && (
        <div className="fixed inset-0 z-[120] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowRecoveryModal(false)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-xl overflow-hidden border border-zinc-200 animate-in fade-in zoom-in-95 duration-150" onClick={e => e.stopPropagation()}>
            <div className="bg-gradient-to-r from-blue-900 via-indigo-900 to-[#120c7a] px-6 py-4 flex items-center justify-between text-white">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center">
                  <ShieldCheck size={20} className="text-blue-300" />
                </div>
                <div>
                  <h3 className="text-base font-black">Verify / Recover Payment</h3>
                  <p className="text-[11px] text-blue-200">Independent HDFC SmartGateway server-side inquiry & fulfillment</p>
                </div>
              </div>
              <button onClick={() => setShowRecoveryModal(false)} className="p-1.5 hover:bg-white/20 rounded-lg text-white/70 hover:text-white transition-all">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleAdminVerifyAndRecover} className="p-6 space-y-4">
              <div>
                <label className="text-xs font-black text-zinc-700 block mb-1.5">
                  Merchant Order ID / Transaction Reference
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={recoveryOrderId}
                    onChange={(e) => setRecoveryOrderId(e.target.value)}
                    placeholder="e.g. EXAMMUL31Z5F7942711D or FEEM..."
                    className="w-full pl-4 pr-10 py-3 bg-zinc-50 border border-zinc-300 rounded-xl text-sm font-mono font-bold focus:bg-white focus:border-[#120c7a] focus:ring-4 focus:ring-blue-100 outline-none transition-all uppercase"
                  />
                  {recoveryOrderId && (
                    <button
                      type="button"
                      onClick={() => setRecoveryOrderId("")}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-zinc-500 mt-1.5">
                  Accepts Order IDs from College Fee Account (<span className="font-mono font-bold text-blue-700">#76980</span>) or COE / Exam Cell Account (<span className="font-mono font-bold text-purple-700">#76983</span>).
                </p>
              </div>

              {recoveryResult && (
                <div className={`p-4 rounded-2xl border ${recoveryResult.status === "CHARGED" || recoveryResult.status === "SUCCESS" || recoveryResult.recovered ? "bg-emerald-50 border-emerald-300" : "bg-amber-50 border-amber-300"} space-y-2.5 text-xs`}>
                  <div className="flex items-center justify-between border-b pb-2 border-zinc-200/60">
                    <span className="font-bold text-zinc-600">Merchant Account:</span>
                    <span className="font-mono font-black text-zinc-900">{recoveryResult.merchantId || "N/A"}</span>
                  </div>
                  <div className="flex items-center justify-between border-b pb-2 border-zinc-200/60">
                    <span className="font-bold text-zinc-600">Gateway Status:</span>
                    <span className={`font-mono font-black px-2 py-0.5 rounded ${recoveryResult.status === "CHARGED" || recoveryResult.status === "SUCCESS" ? "bg-emerald-200 text-emerald-900" : "bg-amber-200 text-amber-900"}`}>
                      {recoveryResult.status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b pb-2 border-zinc-200/60">
                    <span className="font-bold text-zinc-600">Verified Amount:</span>
                    <span className="font-mono font-black text-zinc-900">₹{Number(recoveryResult.amount || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex items-center justify-between border-b pb-2 border-zinc-200/60">
                    <span className="font-bold text-zinc-600">Bank UPI RRN:</span>
                    <span className="font-mono font-bold text-zinc-800">{recoveryResult.rrn || "N/A"}</span>
                  </div>
                  <div className="flex items-center justify-between border-b pb-2 border-zinc-200/60">
                    <span className="font-bold text-zinc-600">Gateway Txn ID:</span>
                    <span className="font-mono text-zinc-800">{recoveryResult.txnId || "N/A"}</span>
                  </div>
                  {recoveryResult.receiptNo && (
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-emerald-800">Generated Receipt:</span>
                      <span className="font-mono font-black text-emerald-900">#{recoveryResult.receiptNo}</span>
                    </div>
                  )}
                  {recoveryResult.recovered && (
                    <div className="p-2 bg-emerald-100 text-emerald-900 rounded-lg text-center font-bold">
                      ✓ Successfully recovered and applied to student records!
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowRecoveryModal(false)}
                  className="px-5 py-2.5 text-xs font-bold text-zinc-600 hover:bg-zinc-100 rounded-xl transition-all"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={recoveringPayment || !recoveryOrderId.trim()}
                  className="px-6 py-2.5 bg-gradient-to-r from-blue-700 to-indigo-800 hover:from-blue-800 hover:to-indigo-900 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-2 cursor-pointer"
                >
                  {recoveringPayment ? (
                    <>
                      <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent" />
                      <span>Verifying with HDFC...</span>
                    </>
                  ) : (
                    <>
                      <Search size={14} />
                      <span>Verify & Recover Now</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Layout>
  );
}
