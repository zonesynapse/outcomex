import { useState, useEffect, useMemo } from "react";
import { db, auth } from "../firebase"; // Import db for Firestore
import { doc, collection, setDoc, getDoc, onSnapshot, addDoc, deleteDoc, updateDoc, getDocs } from "firebase/firestore"; // Firestore imports
import { onAuthStateChanged } from "firebase/auth";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  FileText,
  Download,
  Clock,
  MapPin,
  X,
  ChevronDown,
  CheckCircle2,
  Bell,
  Edit
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import Layout from "../components/Layout";
import { formatProgDisplay, formatProgrammeKey, formatBatchDisplay, getRecentBatches, sanitizeKey } from "../lib/utils";
import { useDepartments } from "../hooks/useDepartments";
import { useRegulations } from "../hooks/useRegulations";

const formatDateKey = (date) => {
  if (!date) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const parseLocalDate = (dateStr) => {
  if (!dateStr) return null;
  const clean = String(dateStr).split("T")[0];
  const parts = clean.split("-");
  if (parts.length !== 3) return null;
  const [y, m, d] = parts.map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
};

export default function AcademicCalendar() {
  // Removed Programme, Batch, and Academic Year filter states
  // The calendar now works globally for the institution

  // Calendar Logic States
  const [currentDate, setCurrentDate] = useState(new Date());
  const [events, setEvents] = useState({});
  const [rawEvents, setRawEvents] = useState({});
  const [officialDoc, setOfficialDoc] = useState(null);
  const [ciaConfigs, setCiaConfigs] = useState([]);
  const [showEventModal, setShowEventModal] = useState(false);
  const [selectedDate, setSelectedDate] = useState(null);
  const [editingEventId, setEditingEventId] = useState(null);

  // Semester Config State
  const [semesterConfigs, setSemesterConfigs] = useState([]);
  const [showSemesterForm, setShowSemesterForm] = useState(false);
  const [editingSemesterId, setEditingSemesterId] = useState(null);
  const [semesterForm, setSemesterForm] = useState({ programme: '', batches: [], semesterType: 'Odd', startDate: '', endDate: '', attendanceStartDate: '', attendanceEndDate: '' });
  const [existingBatches, setExistingBatches] = useState([]);
  const { departments: PROGRAMME_DEPARTMENTS, durations } = useDepartments();
  const { batchRegulations } = useRegulations();

  // Form State
  const [newEvent, setNewEvent] = useState({ title: "", type: "Holiday", description: "", time: "", fromDate: "", toDate: "", ciaId: "" });
  const [userRole, setUserRole] = useState(null);
  const [userEmail, setUserEmail] = useState(null);

  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (user) {
        setUserEmail(user.email);
        getDoc(doc(db, 'users', user.uid)).then(snap => { // Firestore doc reference
          if (snap.exists()) setUserRole(snap.data().role); // Use .data() for Firestore documents
        });
      } else {
        setUserRole(null);
        setUserEmail(null);
      }
    });
    return () => unsubscribeAuth();
  }, []);
  // Fetch Data
  useEffect(() => {
    // Fetch Global Institutional Academic Calendar PDF
    const docRef = doc(db, 'institutional_academic_calendar', 'current'); // Firestore doc reference
    const unsubDoc = onSnapshot(docRef, (snap) => { // Use onSnapshot for real-time updates
      if (snap.exists()) {
        setOfficialDoc(snap.data()); // Use .data() for Firestore documents
      } else setOfficialDoc(null);
    });

    // Fetch Global Digital Events
    const eventsRef = collection(db, 'academic_calendar_events'); // Firestore collection reference
    const unsubEvents = onSnapshot(eventsRef, (snap) => { // Use onSnapshot for real-time updates
      const allEvents = {}; // Convert QuerySnapshot to object
      const dateMap = {};

      snap.forEach(doc => {
        const ev = { id: doc.id, ...doc.data() };
        allEvents[doc.id] = ev;

        const start = parseLocalDate(ev.fromDate);
        const end = parseLocalDate(ev.toDate);
        if (!ev.fromDate || !ev.toDate || !start || !end || isNaN(start.getTime()) || isNaN(end.getTime())) {
          // Fallback for old events that might have 'eventDate'
          if (ev.eventDate) {
            const pDate = parseLocalDate(ev.eventDate);
            const dKey = pDate ? formatDateKey(pDate) : ev.eventDate;
            if (!dateMap[dKey]) dateMap[dKey] = {};
            dateMap[dKey][ev.id] = ev;
          }
          return;
        }
        let cursor = new Date(start);
        while (cursor <= end) {
          const dStr = formatDateKey(cursor);
          if (!dateMap[dStr]) dateMap[dStr] = {};
          dateMap[dStr][ev.id] = ev;
          cursor.setDate(cursor.getDate() + 1);
        }
      });
      setRawEvents(allEvents);
      setEvents(dateMap);
    });

    // Fetch CIA Configs for linking
    const ciaRef = collection(db, 'cia_configs'); // Firestore collection reference
    const unsubCia = onSnapshot(ciaRef, (snap) => { // Use onSnapshot for real-time updates
      if (!snap.empty) {
        const data = {}; // Convert QuerySnapshot to object
        snap.forEach(doc => { data[doc.id] = doc.data(); });
        setCiaConfigs(Object.entries(data).map(([id, val]) => ({ id, ...val })));
      }
    });

    // Fetch Semester Configs
    const semRef = collection(db, 'semester_config');
    const unsubSem = onSnapshot(semRef, (snap) => {
      const configs = [];
      snap.forEach(doc => {
        configs.push({ id: doc.id, ...doc.data() });
      });
      configs.sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
      setSemesterConfigs(configs);
    });

    // Fetch unique batches in approved_admissions and students
    let approvedBatches = new Set();
    let studentBatches = new Set();

    const combine = () => {
      const merged = [...new Set([...approvedBatches, ...studentBatches])].sort((a, b) => b.localeCompare(a));
      setExistingBatches(merged);
    };

    const unsubApproved = onSnapshot(collection(db, 'approved_admissions'), (snap) => {
      approvedBatches = new Set();
      snap.forEach(docSnap => {
        const docId = docSnap.id;
        const batchMatch = docId.match(/(\d{4}-\d{4})/);
        if (batchMatch) {
          approvedBatches.add(batchMatch[1]);
        }
      });
      combine();
    });

    const unsubStudents = onSnapshot(collection(db, 'students'), (snap) => {
      studentBatches = new Set();
      snap.forEach(docSnap => {
        const docId = docSnap.id;
        const batchMatch = docId.match(/(\d{4}-\d{4})/);
        if (batchMatch) {
          studentBatches.add(batchMatch[1]);
        }
      });
      combine();
    });

    return () => { unsubDoc(); unsubEvents(); unsubCia(); unsubSem(); unsubApproved(); unsubStudents(); };
  }, []);

  useEffect(() => {
    if (showEventModal && selectedDate) {
      setNewEvent(prev => ({ ...prev, fromDate: selectedDate, toDate: selectedDate }));
    }
  }, [showEventModal, selectedDate]);

  // Calendar Helper Functions
  const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();
  const firstDayOfMonth = (year, month) => new Date(year, month, 1).getDay();

  const calendarDays = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const days = [];
    const totalDays = daysInMonth(year, month);
    const startDay = firstDayOfMonth(year, month);

    // Padding for previous month
    for (let i = 0; i < startDay; i++) days.push(null);

    // Actual days
    for (let i = 1; i <= totalDays; i++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      days.push({ day: i, date: dateStr });
    }
    return days;
  }, [currentDate]);

  const monthName = currentDate.toLocaleString('default', { month: 'long' });
  const year = currentDate.getFullYear();

  const availableBatches = useMemo(() => {
    if (!semesterForm.programme) return [];
    const progKey = formatProgrammeKey(semesterForm.programme);

    // Get all candidate batches for the programme
    let candidateBatches = [];
    const mappedBatches = batchRegulations[progKey];
    if (mappedBatches && Object.keys(mappedBatches).length > 0) {
      candidateBatches = Object.keys(mappedBatches);
    } else {
      const duration = durations[progKey] || 4;
      candidateBatches = getRecentBatches(duration);
    }

    // Intersect with existingBatches in the system
    return candidateBatches
      .filter(b => existingBatches.includes(b))
      .sort((a, b) => b.localeCompare(a));
  }, [semesterForm.programme, batchRegulations, durations, existingBatches]);

  const isMaster = userEmail === (import.meta.env.VITE_MASTER_ADMIN_EMAIL || 'cselab2022@gmail.com');
  const isAdmin = userRole === 'Admin' || isMaster;
  const canManage = userRole === 'Admin' || userRole === 'HOD' || isMaster;

  const handleAddEvent = async () => {
    if (!newEvent.title || !newEvent.fromDate || !newEvent.toDate) return;

    const start = new Date(newEvent.fromDate);
    const end = new Date(newEvent.toDate);

    if (end < start) {
      alert("End date cannot be before start date.");
      return;
    }

    const eventsCollectionRef = collection(db, 'academic_calendar_events'); // Firestore collection path

    try {
      if (editingEventId) {
        // Update existing event
        await updateDoc(doc(db, 'academic_calendar_events', editingEventId), {
          ...newEvent,
          updatedAt: new Date().toISOString()
        });
      } else {
        // Create new event
        await addDoc(eventsCollectionRef, {
          ...newEvent,
          createdAt: new Date().toISOString()
        });
      }

      // If linked to a CIA, update the CIA configuration dates in Curriculum
      if (newEvent.type === 'Exam' && newEvent.ciaId) {
        const ciaDocRef = doc(db, 'cia_configs', newEvent.ciaId); // Firestore doc reference
        await updateDoc(ciaDocRef, { // Use updateDoc for Firestore
          startDate: newEvent.fromDate,
          endDate: newEvent.toDate,
          ...(newEvent.time && { examTime: newEvent.time }),
          examDate: newEvent.fromDate // Also set the main examDate used by generators
        });
      }

    } catch (err) {
      console.error("Save error:", err);
    }

    setShowEventModal(false);
    setNewEvent({ title: "", type: "Holiday", description: "", time: "", fromDate: "", toDate: "", ciaId: "" });
    setEditingEventId(null);
  };

  const handleDeleteEvent = async (eventId) => {
    await deleteDoc(doc(db, 'academic_calendar_events', eventId)); // Firestore doc path
  };

  const computeAcademicYear = (semesterType, startDate) => {
    if (!startDate) return '';
    const year = new Date(startDate).getFullYear();
    if (semesterType === 'Odd') return `${year}-${year + 1}`;
    return `${year - 1}-${year}`;
  };

  const computeSemesterNumber = (batch, semesterType, startDate) => {
    if (!batch || !startDate) return '';
    const batchStart = parseInt(batch.split('-')[0]);
    const startYear = new Date(startDate).getFullYear();
    const academicYearStart = semesterType === 'Odd' ? startYear : startYear - 1;
    const yearNumber = academicYearStart - batchStart + 1;
    const base = (yearNumber - 1) * 2;
    return String(semesterType === 'Odd' ? base + 1 : base + 2);
  };

  const handleSaveSemesterConfig = async () => {
    if (!semesterForm.programme || semesterForm.batches.length === 0 || !semesterForm.startDate || !semesterForm.endDate) return;
    if (new Date(semesterForm.endDate) < new Date(semesterForm.startDate)) {
      alert("Semester end date cannot be before semester start date.");
      return;
    }
    const attStart = semesterForm.attendanceStartDate || semesterForm.startDate;
    const attEnd = semesterForm.attendanceEndDate || semesterForm.endDate;
    if (new Date(attEnd) < new Date(attStart)) {
      alert("Attendance end date cannot be before attendance start date.");
      return;
    }
    if (attStart < semesterForm.startDate || attEnd > semesterForm.endDate) {
      alert("Attendance range must be within the configured Semester Start & End dates.");
      return;
    }
    const academicYear = computeAcademicYear(semesterForm.semesterType, semesterForm.startDate);
    const semesterNumber = computeSemesterNumber(semesterForm.batches[0], semesterForm.semesterType, semesterForm.startDate);
    const batchSemesters = {};
    semesterForm.batches.forEach(b => {
      batchSemesters[b] = computeSemesterNumber(b, semesterForm.semesterType, semesterForm.startDate);
    });
    const data = {
      programme: formatProgrammeKey(semesterForm.programme),
      programmeDisplay: semesterForm.programme,
      batch: semesterForm.batches,
      semesterType: semesterForm.semesterType,
      startDate: semesterForm.startDate,
      endDate: semesterForm.endDate,
      attendanceStartDate: attStart,
      attendanceEndDate: attEnd,
      academicYear,
      semesterNumber,
      batchSemesters,
    };
    try {
      if (editingSemesterId) {
        await updateDoc(doc(db, 'semester_config', editingSemesterId), data);
      } else {
        await addDoc(collection(db, 'semester_config'), data);
      }
    } catch (err) {
      console.error("Save semester config error:", err);
    }
    setShowSemesterForm(false);
    setEditingSemesterId(null);
    setSemesterForm({ programme: '', batches: [], semesterType: 'Odd', startDate: '', endDate: '', attendanceStartDate: '', attendanceEndDate: '' });
  };

  const handleDeleteSemesterConfig = async (id) => {
    await deleteDoc(doc(db, 'semester_config', id));
  };

  const EVENT_TYPES = {
    Holiday: "bg-rose-100 text-rose-700 border-rose-200",
    Exam: "bg-amber-100 text-amber-700 border-amber-200",
    Event: "bg-indigo-100 text-indigo-700 border-indigo-200",
    Academic: "bg-emerald-100 text-emerald-700 border-emerald-200"
  };

  return (
    <Layout title="Academic Calendar">
      <div className="max-w-[1600px] mx-auto p-4 md:p-4 space-y-4">

        {/* Simplified Header with only Official Doc link if exists */}
        {officialDoc?.file_url && (
          <div className="flex justify-end pr-4">
            <motion.a
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              href={officialDoc.file_url}
              target="_blank"
              className="flex items-center gap-3 bg-[#120c7a] text-white px-6 py-2.5 rounded-2xl font-bold shadow-xl shadow-blue-900/10"
            >
              <FileText size={18} />
              Institutional PDF
              <Download size={14} className="ml-2 opacity-50" />
            </motion.a>
          </div>
        )}

        {/* Semester Configuration */}
        <div className="bg-white rounded-[2.5rem] p-6 shadow-xl border border-zinc-100">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h3 className="text-lg font-black text-zinc-800 flex items-center gap-3">
                <CalendarIcon className="text-blue-600" size={24} />
                Semester Configuration
              </h3>
              <p className="text-xs text-zinc-400 font-medium mt-1">Define active semesters with date ranges</p>
            </div>
            <button
              onClick={() => { setShowSemesterForm(true); setEditingSemesterId(null); setSemesterForm({ programme: '', batches: [], semesterType: 'Odd', startDate: '', endDate: '', attendanceStartDate: '', attendanceEndDate: '' }); }}
              className="inline-flex items-center gap-2 bg-[#120c7a] text-white px-5 py-2.5 rounded-2xl font-bold text-sm hover:bg-blue-800 transition-all shadow-lg"
            >
              <Plus size={16} /> Add Semester
            </button>
          </div>

          {/* Semester List */}
          <div className="space-y-3">
            {semesterConfigs.length === 0 && (
              <p className="text-zinc-400 text-sm italic text-center py-6">No semester configurations yet.</p>
            )}
            {semesterConfigs.map(cfg => (
              <div key={cfg.id} className="flex items-center justify-between p-4 bg-zinc-50 rounded-2xl border border-zinc-100 group">
                <div className="flex items-center gap-4 flex-wrap">
                  <div className="w-2 h-2 rounded-full bg-green-500" />
                  <div>
                    <p className="font-bold text-zinc-800 text-sm">
                      {cfg.programmeDisplay || formatProgDisplay(cfg.programme)}
                    </p>
                    <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest flex items-center gap-2 flex-wrap">
                      {(Array.isArray(cfg.batch) ? cfg.batch : [cfg.batch]).filter(Boolean).map(b => (
                        <span key={b} className="inline-flex items-center gap-1 bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded">
                          {formatBatchDisplay(b)}
                          <span className="text-blue-300">→</span>
                          <span>Sem {computeSemesterNumber(b, cfg.semesterType, cfg.startDate)}</span>
                        </span>
                      ))}
                      <span className="text-zinc-300">•</span>
                      <span>{cfg.academicYear}</span>
                      <span className="text-zinc-300">•</span>
                      <span className={cfg.semesterType === 'Odd' ? 'text-blue-500' : 'text-orange-500'}>{cfg.semesterType}</span>
                      <span className="text-zinc-300">•</span>
                      <span>Sem: {cfg.startDate} → {cfg.endDate}</span>
                      <span className="text-zinc-300">•</span>
                      <span className="text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100">Att: {cfg.attendanceStartDate || cfg.startDate} → {cfg.attendanceEndDate || cfg.endDate}</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      setEditingSemesterId(cfg.id);
                      setSemesterForm({
                        programme: cfg.programmeDisplay || cfg.programme,
                        batches: Array.isArray(cfg.batch) ? cfg.batch : (cfg.batch ? [cfg.batch] : []),
                        semesterType: cfg.semesterType || 'Odd',
                        startDate: cfg.startDate || '',
                        endDate: cfg.endDate || '',
                        attendanceStartDate: cfg.attendanceStartDate || cfg.startDate || '',
                        attendanceEndDate: cfg.attendanceEndDate || cfg.endDate || '',
                      });
                      setShowSemesterForm(true);
                    }}
                    className="p-2 text-zinc-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all"
                  >
                    <Edit size={16} />
                  </button>
                  <button
                    onClick={() => handleDeleteSemesterConfig(cfg.id)}
                    className="p-2 text-zinc-400 hover:text-rose-500 hover:bg-rose-50 rounded-xl transition-all"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Semester Config Form */}
          <AnimatePresence>
            {showSemesterForm && (
              <div className="mt-6 pt-6 border-t border-zinc-100 space-y-4 animate-in fade-in slide-in-from-top-2">
                {editingSemesterId && (
                  <div className="flex justify-end">
                    <button onClick={() => { setShowSemesterForm(false); setEditingSemesterId(null); }} className="text-[10px] uppercase font-bold text-zinc-400 hover:text-zinc-600">Cancel</button>
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">Programme</label>
                    <select
                      value={semesterForm.programme}
                      onChange={e => setSemesterForm({ ...semesterForm, programme: e.target.value })}
                      className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                    >
                      <option value="">Select Programme</option>
                      {Object.keys(PROGRAMME_DEPARTMENTS).map(p => (
                        <option key={p} value={p}>{formatProgDisplay(p)}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">Batch</label>
                    <div className="relative">
                      <select
                        className="w-full appearance-none bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                        value=""
                        onChange={e => {
                          const val = e.target.value;
                          if (val && !semesterForm.batches.includes(val)) {
                            setSemesterForm(prev => ({ ...prev, batches: [...prev.batches, val] }));
                            e.target.value = "";
                          }
                        }}
                      >
                        <option value="">-- Add Batch --</option>
                        {availableBatches.map(b => (
                          <option key={b} value={b}>{formatBatchDisplay(b)}</option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
                    </div>
                    <div className="flex flex-wrap gap-2 mt-2">
                      {semesterForm.batches.map(b => (
                        <span key={b} className="px-2 py-1 bg-blue-50 text-blue-700 text-[10px] font-black rounded flex items-center gap-1 border border-blue-100 uppercase tracking-tighter">
                          {formatBatchDisplay(b)}
                          <button type="button" onClick={() => setSemesterForm(prev => ({ ...prev, batches: prev.batches.filter(x => x !== b) }))} className="hover:text-red-500 transition-colors">
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">Semester Type</label>
                    <select
                      value={semesterForm.semesterType}
                      onChange={e => setSemesterForm({ ...semesterForm, semesterType: e.target.value })}
                      className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                    >
                      <option value="Odd">Odd</option>
                      <option value="Even">Even</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">Semester Start Date</label>
                    <input
                      type="date"
                      value={semesterForm.startDate}
                      onChange={e => setSemesterForm(prev => ({
                        ...prev,
                        startDate: e.target.value,
                        attendanceStartDate: prev.attendanceStartDate || e.target.value
                      }))}
                      className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">Semester End Date</label>
                    <input
                      type="date"
                      value={semesterForm.endDate}
                      onChange={e => setSemesterForm(prev => ({
                        ...prev,
                        endDate: e.target.value,
                        attendanceEndDate: prev.attendanceEndDate || e.target.value
                      }))}
                      className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-emerald-50/50 p-3.5 rounded-2xl border border-emerald-100">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-emerald-700 uppercase tracking-widest ml-1">Attendance Start Date (Within Semester)</label>
                    <input
                      type="date"
                      min={semesterForm.startDate || undefined}
                      max={semesterForm.endDate || undefined}
                      value={semesterForm.attendanceStartDate}
                      onChange={e => setSemesterForm({ ...semesterForm, attendanceStartDate: e.target.value })}
                      className="w-full bg-white border border-emerald-200 rounded-2xl px-4 py-3 font-bold text-emerald-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-emerald-700 uppercase tracking-widest ml-1">Attendance End Date (Classes Close Before Exams)</label>
                    <input
                      type="date"
                      min={semesterForm.attendanceStartDate || semesterForm.startDate || undefined}
                      max={semesterForm.endDate || undefined}
                      value={semesterForm.attendanceEndDate}
                      onChange={e => setSemesterForm({ ...semesterForm, attendanceEndDate: e.target.value })}
                      className="w-full bg-white border border-emerald-200 rounded-2xl px-4 py-3 font-bold text-emerald-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  </div>
                </div>
                {semesterForm.startDate && semesterForm.batches.length > 0 && semesterForm.programme && (
                  <div className="bg-blue-50 rounded-2xl px-4 py-3 text-xs font-bold text-blue-700 flex items-center gap-3 flex-wrap">
                    <span>📅 {computeAcademicYear(semesterForm.semesterType, semesterForm.startDate)}</span>
                    <span className="text-blue-300">•</span>
                    <span className="text-blue-500">{semesterForm.semesterType}</span>
                    <span className="text-blue-300">•</span>
                    {semesterForm.batches.map(b => (
                      <span key={b} className="inline-flex items-center gap-1 bg-white/60 rounded-lg px-2 py-0.5">
                        {formatBatchDisplay(b)}
                        <span className="text-blue-400">→</span>
                        <span className="text-blue-800">Sem {computeSemesterNumber(b, semesterForm.semesterType, semesterForm.startDate)}</span>
                      </span>
                    ))}
                  </div>
                )}
                <button
                  onClick={handleSaveSemesterConfig}
                  className="w-full bg-[#120c7a] text-white py-4 rounded-2xl font-black uppercase tracking-widest shadow-xl shadow-blue-900/20 hover:scale-[1.02] transition-all"
                >
                  {editingSemesterId ? "Update Semester" : "Add Semester"}
                </button>
              </div>
            )}
          </AnimatePresence>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-4 gap-8">

          {/* Left: Events & Info Sidebar */}
          <div className="space-y-8">
            <div className="bg-white rounded-[2.5rem] p-6 shadow-xl border border-zinc-100">
              <h3 className="text-lg font-black text-zinc-800 mb-4 flex items-center gap-3">
                <Bell className="text-blue-600" size={24} />
                Upcoming
              </h3>
              <div className="space-y-6">
                {Object.entries(events)
                  .filter(([date]) => new Date(date) >= new Date().setHours(0, 0, 0, 0))
                  .sort(([a], [b]) => a.localeCompare(b))
                  .slice(0, 5)
                  .map(([date, dateEvents]) => (
                    Object.values(dateEvents).map(ev => (
                      <div key={ev.id} className="relative pl-6 border-l-2 border-zinc-100 space-y-1 group">
                        <div className="absolute -left-[5px] top-0 w-2 h-2 rounded-full bg-blue-500 shadow-lg shadow-blue-500/50 group-hover:scale-150 transition-transform" />
                        <p className="text-[10px] font-black text-zinc-400 uppercase">{new Date(date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</p>
                        <p className="font-bold text-zinc-800 text-sm leading-tight">{ev.title}</p>
                        <span className={`inline-block px-2 py-0.5 rounded-md text-[9px] font-black uppercase ${EVENT_TYPES[ev.type]}`}>{ev.type}</span>
                      </div>
                    ))
                  ))}
                {Object.keys(events).length === 0 && (
                  <div className="text-center py-10">
                    <div className="w-12 h-12 bg-zinc-50 rounded-full flex items-center justify-center mx-auto mb-3 text-zinc-300">
                      <CalendarIcon size={24} />
                    </div>
                    <p className="text-xs text-zinc-400 font-medium">No upcoming events listed</p>
                  </div>
                )}
              </div>
            </div>

            {/* Quick Stats Card */}
            <div className="bg-gradient-to-br from-[#120c7a] to-blue-800 rounded-[2.5rem] p-8 text-white shadow-2xl shadow-blue-900/40 relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full blur-3xl -mr-16 -mt-16" />
              <h4 className="text-sm font-bold mb-3">Academic Status</h4>
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-white/10 backdrop-blur-md rounded-2xl p-4 border border-white/10">
                  <p className="text-[10px] font-bold text-blue-200 uppercase opacity-70">Total Holidays</p>
                  <p className="text-lg font-black">{Object.values(rawEvents).filter(e => e.type === 'Holiday').length}</p>
                </div>
                <div className="bg-white/10 backdrop-blur-md rounded-2xl p-4 border border-white/10">
                  <p className="text-[10px] font-bold text-blue-200 uppercase opacity-70">Working Days</p>
                  <p className="text-lg font-black">22</p>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Main Digital Calendar */}
          <div className="xl:col-span-3 bg-white rounded-[3rem] shadow-2xl border border-zinc-100 overflow-hidden flex flex-col">

            {/* Calendar Controls */}
            <div className="p-4 flex items-center justify-between border-b border-zinc-50 bg-zinc-50/30">
              <div className="flex items-center gap-4">
                <div className="p-2 bg-white rounded-xl shadow-sm border border-zinc-100">
                  <CalendarIcon className="text-blue-600" size={18} />
                </div>
                <div>
                  <h2 className="text-xl font-black text-zinc-800 tracking-tight">{monthName}</h2>
                  <p className="text-zinc-400 font-bold tracking-widest uppercase text-xs">{year}</p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => setCurrentDate(new Date(currentDate.setMonth(currentDate.getMonth() - 1)))}
                  className="p-3 hover:bg-zinc-100 rounded-2xl transition-colors text-zinc-400 hover:text-zinc-800"
                >
                  <ChevronLeft size={24} />
                </button>
                <button
                  onClick={() => setCurrentDate(new Date())}
                  className="px-6 py-2.5 bg-white border border-zinc-200 rounded-2xl text-sm font-bold text-zinc-600 hover:border-blue-500 hover:text-blue-600 transition-all"
                >
                  Today
                </button>
                <button
                  onClick={() => setCurrentDate(new Date(currentDate.setMonth(currentDate.getMonth() + 1)))}
                  className="p-3 hover:bg-zinc-100 rounded-2xl transition-colors text-zinc-400 hover:text-zinc-800"
                >
                  <ChevronRight size={24} />
                </button>
              </div>
            </div>

            {/* Calendar Grid */}
            <div className="flex-1 p-4 md:p-4">
              <div className="grid grid-cols-7 gap-1 mb-4">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                  <div key={day} className="text-center text-[10px] font-black text-zinc-400 uppercase tracking-widest py-2">
                    {day}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {calendarDays.map((dayObj, idx) => {
                  if (!dayObj) return <div key={`empty-${idx}`} className="min-h-[60px] md:min-h-[80px] bg-zinc-50/50 rounded-2xl" />;

                  const isToday = dayObj.date === formatDateKey(new Date());
                  const dateDate = parseLocalDate(dayObj.date);
                  const isSunday = dateDate ? dateDate.getDay() === 0 : false;
                  const dayEvents = Object.values(events[dayObj.date] || {});

                  // Determine primary event type for background color
                  const hasHoliday = dayEvents.some(e => e.type === 'Holiday');
                  const hasExam = dayEvents.some(e => e.type === 'Exam');
                  const hasEvent = dayEvents.some(e => e.type === 'Event');
                  const hasAcademic = dayEvents.some(e => e.type === 'Academic');

                  let bgClass = "bg-white border-zinc-100 hover:shadow-zinc-200/50 text-zinc-800";
                  let textClass = "text-zinc-400";

                  if (isToday) {
                    bgClass = "bg-blue-600 border-blue-600 shadow-xl shadow-blue-600/30 text-white";
                    textClass = "text-white";
                  } else if (hasHoliday) {
                    bgClass = "bg-rose-50 border-rose-100 text-rose-900";
                    textClass = "text-rose-600";
                  } else if (hasExam) {
                    bgClass = "bg-amber-50 border-amber-100 text-amber-900";
                    textClass = "text-amber-600";
                  } else if (hasEvent) {
                    bgClass = "bg-indigo-50 border-indigo-100 text-indigo-900";
                    textClass = "text-indigo-600";
                  } else if (hasAcademic) {
                    bgClass = "bg-emerald-50 border-emerald-100 text-emerald-900";
                    textClass = "text-emerald-600";
                  } else if (isSunday) {
                    bgClass = "bg-red-50/40 border-red-100/50 text-red-700";
                    textClass = "text-red-500";
                  }

                  return (
                    <motion.div
                      key={dayObj.date}
                      whileHover={{ y: -5, scale: 1.02 }} // Removed isAdmin check from here
                      onClick={() => {
                        setSelectedDate(dayObj.date);
                        setShowEventModal(true);
                      }}
                      className={`min-h-[60px] md:min-h-[80px] relative p-2 rounded-2xl border transition-all cursor-pointer flex flex-col group ${bgClass}`}
                    >
                      <span className={`text-xs md:text-base font-black ${textClass} group-hover:scale-110 transition-transform`}>
                        {dayObj.day}
                      </span>

                      <div className="flex-grow flex flex-col gap-1 mt-2 overflow-hidden">
                        {dayEvents.slice(0, 2).map(ev => (
                          <div key={ev.id} className={`h-1.5 rounded-full ${isToday ? 'bg-white/40' : 'bg-blue-100'}`} title={ev.title} />
                        ))}
                        {dayEvents.length > 2 && (
                          <div className={`text-[8px] font-black text-center ${isToday ? 'text-white' : 'text-zinc-400'}`}>
                            +{dayEvents.length - 2}
                          </div>
                        )}
                      </div>

                      {/* Hover Overlay with detail */}
                      {dayEvents.length > 0 && !isToday && (
                        <div className="absolute inset-0 bg-white/95 rounded-[2rem] p-4 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-center items-center text-center z-10">
                          <p className="text-[10px] font-black text-blue-600 truncate w-full">{dayEvents[0].title}</p>
                          <span className="text-[8px] font-bold text-zinc-400 mt-1 uppercase">{dayEvents[0].type}</span>
                        </div>
                      )}
                    </motion.div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Modern Event Modal */}
        <AnimatePresence>
          {showEventModal && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-zinc-900/60 backdrop-blur-md">
              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                className="bg-white rounded-[3rem] w-full max-w-xl shadow-2xl overflow-hidden"
              >
                <div className="bg-[#120c7a] p-8 text-white flex justify-between items-center">
                  <div>
                    <h3 className="text-2xl font-black">Manage Events</h3>
                    <p className="text-blue-100 text-sm opacity-80">
                      {newEvent.fromDate === newEvent.toDate
                        ? newEvent.fromDate
                        : `${newEvent.fromDate} to ${newEvent.toDate}`
                      }
                    </p>
                  </div>
                  <button onClick={() => { setShowEventModal(false); setEditingEventId(null); setNewEvent({ title: "", type: "Holiday", description: "", time: "", fromDate: selectedDate, toDate: selectedDate, ciaId: "" }); }} className="p-2 hover:bg-white/10 rounded-full transition-colors">
                    <X size={28} />
                  </button>
                </div>

                <div className="p-8 space-y-8">
                  {/* Current Events List */}
                  <div className="space-y-3 max-h-48 overflow-y-auto pr-2 custom-scrollbar">
                    {Object.values(events[selectedDate] || {}).map(ev => (
                      <div key={ev.id} className="flex items-center justify-between p-4 bg-zinc-50 rounded-2xl border border-zinc-100 group">
                        <div className="flex items-center gap-4">
                          <div className={`w-2 h-2 rounded-full ${ev.type === 'Holiday' ? 'bg-rose-500' : 'bg-blue-500'}`} />
                          <div>
                            <p className="font-bold text-zinc-800 text-sm">{ev.title}</p>
                            <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">{ev.type}</p>
                          </div>
                        </div>
                        {isAdmin && (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => {
                                setEditingEventId(ev.id);
                                setNewEvent({
                                  title: ev.title || "",
                                  type: ev.type || "Holiday",
                                  description: ev.description || "",
                                  time: ev.time || "",
                                  fromDate: ev.fromDate || selectedDate,
                                  toDate: ev.toDate || selectedDate,
                                  ciaId: ev.ciaId || ""
                                });
                              }}
                              className="p-2 text-zinc-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all"
                            >
                              <Edit size={16} />
                            </button>
                            <button
                              onClick={() => handleDeleteEvent(ev.id)}
                              className="p-2 text-zinc-400 hover:text-rose-500 hover:bg-rose-50 rounded-xl transition-all"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                    {(!events[selectedDate] || Object.values(events[selectedDate]).length === 0) && (
                      <p className="text-zinc-400 text-sm italic text-center py-4">No events for this date.</p>
                    )}
                  </div>

                  {/* New/Edit Event Form */}
                  {canManage && (
                    <div className="space-y-4 pt-6 border-t border-zinc-100 relative">
                      {editingEventId && (
                        <div className="absolute top-2 right-0">
                          <button onClick={() => { setEditingEventId(null); setNewEvent({ title: "", type: "Holiday", description: "", time: "", fromDate: selectedDate, toDate: selectedDate, ciaId: "" }); }} className="text-[10px] uppercase font-bold text-zinc-400 hover:text-zinc-600">Cancel Edit</button>
                        </div>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">From Date</label>
                          <input
                            type="date"
                            value={newEvent.fromDate}
                            onChange={e => setNewEvent({ ...newEvent, fromDate: e.target.value })}
                            className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">To Date</label>
                          <input
                            type="date"
                            value={newEvent.toDate}
                            onChange={e => setNewEvent({ ...newEvent, toDate: e.target.value })}
                            className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">Event Title</label>
                          <input
                            type="text"
                            value={newEvent.title}
                            onChange={e => {
                              const val = e.target.value;
                              setNewEvent(prev => {
                                const update = { ...prev, title: val };
                                // If CIA is selected, we keep the linked title but allow manual override
                                return update;
                              });
                            }}
                            className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                            placeholder="Independence Day"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">Time (Optional)</label>
                          <input
                            type="time"
                            value={newEvent.time}
                            onChange={e => setNewEvent({ ...newEvent, time: e.target.value })}
                            className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">Type</label>
                          <select
                            value={newEvent.type}
                            onChange={e => setNewEvent({ ...newEvent, type: e.target.value })}
                            className="w-full bg-zinc-50 border-none rounded-2xl px-4 py-3 font-bold text-zinc-700 focus:ring-2 focus:ring-blue-500 outline-none"
                          >
                            {Object.keys(EVENT_TYPES).map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </div>

                        {newEvent.type === 'Exam' && (
                          <div className="space-y-1 animate-in fade-in zoom-in-95">
                            <label className="text-[10px] font-black text-blue-600 uppercase tracking-widest ml-1">Link to CIA (Curriculum)</label>
                            <select
                              value={newEvent.ciaId}
                              onChange={e => {
                                const id = e.target.value;
                                const config = ciaConfigs.find(c => c.id === id);
                                setNewEvent(prev => ({
                                  ...prev,
                                  ciaId: id,
                                  title: config
                                    ? (config.program ? `${config.examName} (${config.program})` : `${config.examName} (${config.regulation})`)
                                    : prev.title
                                }));
                              }}
                              className="w-full bg-blue-50 border-none rounded-2xl px-4 py-3 font-bold text-blue-700 focus:ring-2 focus:ring-blue-500 outline-none"
                            >
                              <option value="">-- Select CIA --</option>
                              {ciaConfigs.map(c => (
                                <option key={c.id} value={c.id}>{c.examName} {c.program ? `- ${c.program}` : ""} ({c.regulation})</option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      <button
                        onClick={handleAddEvent}
                        className="w-full bg-[#120c7a] text-white py-4 rounded-2xl font-black uppercase tracking-widest shadow-xl shadow-blue-900/20 hover:scale-[1.02] transition-all"
                      >
                        {editingEventId ? "Update Event" : "Add to Calendar"}
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

      </div>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #e5e7eb; border-radius: 10px; }
      `}</style>
    </Layout>
  );
}
