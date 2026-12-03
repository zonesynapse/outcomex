import { useState } from "react";
import { Calendar, Plus, X, Check, Pencil } from "lucide-react";
import {
  addAdmissionAcademicYear,
  getDefaultDateRangeForYear,
  suggestNextAcademicYear,
  updateAdmissionYearRange,
} from "../services/admissionYearService";

const formatShortDate = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

export default function AdmissionAcademicYearBar({
  academicYears = ["2026-2027"],
  yearRanges = {},
  selectedYear,
  onSelectYear,
  allowCreate = true,
  className = "",
}) {
  const [creating, setCreating] = useState(false);
  const [editingRange, setEditingRange] = useState(false);
  const [newYearInput, setNewYearInput] = useState("");
  const [fromDateInput, setFromDateInput] = useState("");
  const [toDateInput, setToDateInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const currentRange = yearRanges?.[selectedYear] || getDefaultDateRangeForYear(selectedYear);

  const openCreator = () => {
    const suggested = suggestNextAcademicYear(academicYears);
    const def = getDefaultDateRangeForYear(suggested);
    setNewYearInput(suggested);
    setFromDateInput(def.fromDate);
    setToDateInput(def.toDate);
    setError("");
    setEditingRange(false);
    setCreating(true);
  };

  const openRangeEditor = () => {
    setFromDateInput(currentRange.fromDate || "");
    setToDateInput(currentRange.toDate || "");
    setError("");
    setCreating(false);
    setEditingRange(true);
  };

  const handleYearInputChange = (val) => {
    setNewYearInput(val);
    if (/^\d{4}-\d{4}$/.test(val.trim())) {
      const def = getDefaultDateRangeForYear(val.trim());
      setFromDateInput(def.fromDate);
      setToDateInput(def.toDate);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const created = await addAdmissionAcademicYear(
        newYearInput,
        {
          fromDate: fromDateInput,
          toDate: toDateInput,
        },
        academicYears
      );
      setCreating(false);
      setNewYearInput("");
      if (onSelectYear) {
        onSelectYear(created);
      }
    } catch (err) {
      setError(err?.message || "Failed to add academic year");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRange = async (e) => {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      await updateAdmissionYearRange(
        selectedYear,
        {
          fromDate: fromDateInput,
          toDate: toDateInput,
        },
        academicYears
      );
      setEditingRange(false);
    } catch (err) {
      setError(err?.message || "Failed to update date range");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3 shadow-sm ${className}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#120c7a]">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#120c7a]/10 text-[#120c7a]">
            <Calendar size={16} />
          </div>
          <span>Academic Year</span>
        </div>

        <select
          value={selectedYear}
          onChange={(e) => {
            setEditingRange(false);
            onSelectYear && onSelectYear(e.target.value);
          }}
          aria-label="Select Academic Year"
          className="rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-sm font-bold text-zinc-900 outline-none transition-all focus:border-[#120c7a] focus:bg-white focus:ring-2 focus:ring-[#120c7a]/15"
        >
          {academicYears.map((yr) => (
            <option key={yr} value={yr}>
              {yr}
            </option>
          ))}
        </select>

        {!editingRange && allowCreate && (
          <button
            type="button"
            onClick={openRangeEditor}
            title="Click to edit date range for this academic year"
            className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 border border-indigo-100 hover:bg-indigo-100 transition-colors"
          >
            <span>
              {formatShortDate(currentRange.fromDate)} – {formatShortDate(currentRange.toDate)}
            </span>
            <Pencil size={11} className="opacity-70" />
          </button>
        )}

        {!editingRange && !allowCreate && (
          <span className="inline-flex items-center rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 border border-indigo-100">
            {formatShortDate(currentRange.fromDate)} – {formatShortDate(currentRange.toDate)}
          </span>
        )}

        {editingRange && (
          <form onSubmit={handleSaveRange} className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-zinc-500">From</span>
            <input
              type="date"
              value={fromDateInput}
              onChange={(e) => setFromDateInput(e.target.value)}
              className="rounded-lg border border-zinc-300 px-2.5 py-1 text-xs font-semibold text-zinc-800 outline-none focus:border-[#120c7a]"
            />
            <span className="text-xs font-semibold text-zinc-500">To</span>
            <input
              type="date"
              value={toDateInput}
              onChange={(e) => setToDateInput(e.target.value)}
              className="rounded-lg border border-zinc-300 px-2.5 py-1 text-xs font-semibold text-zinc-800 outline-none focus:border-[#120c7a]"
            />
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1 rounded-lg bg-[#120c7a] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#0f0a66] disabled:opacity-50"
            >
              <Check size={12} />
              {saving ? "Saving..." : "Save"}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingRange(false);
                setError("");
              }}
              className="rounded-lg border border-zinc-200 p-1 text-zinc-500 hover:bg-zinc-100"
              title="Cancel"
            >
              <X size={12} />
            </button>
            {error && <span className="text-xs font-semibold text-red-600">{error}</span>}
          </form>
        )}
      </div>

      {allowCreate && !creating && (
        <button
          type="button"
          onClick={openCreator}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#120c7a]/25 bg-[#120c7a]/5 px-3.5 py-2 text-xs font-bold text-[#120c7a] transition-colors hover:bg-[#120c7a] hover:text-white"
        >
          <Plus size={14} />
          New Academic Year
        </button>
      )}

      {allowCreate && creating && (
        <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newYearInput}
            onChange={(e) => handleYearInputChange(e.target.value)}
            placeholder="YYYY-YYYY"
            className="w-28 rounded-xl border border-zinc-300 px-3 py-1.5 text-sm font-semibold text-zinc-900 outline-none focus:border-[#120c7a] focus:ring-2 focus:ring-[#120c7a]/15"
            autoFocus
          />
          <span className="text-xs font-semibold text-zinc-500">From</span>
          <input
            type="date"
            value={fromDateInput}
            onChange={(e) => setFromDateInput(e.target.value)}
            className="rounded-xl border border-zinc-300 px-2.5 py-1.5 text-xs font-semibold text-zinc-800 outline-none focus:border-[#120c7a]"
          />
          <span className="text-xs font-semibold text-zinc-500">To</span>
          <input
            type="date"
            value={toDateInput}
            onChange={(e) => setToDateInput(e.target.value)}
            className="rounded-xl border border-zinc-300 px-2.5 py-1.5 text-xs font-semibold text-zinc-800 outline-none focus:border-[#120c7a]"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1 rounded-xl bg-[#120c7a] px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-[#0f0a66] disabled:opacity-50"
          >
            <Check size={14} />
            {saving ? "Saving..." : "Create"}
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setError("");
            }}
            className="inline-flex items-center justify-center rounded-xl border border-zinc-200 p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700"
            title="Cancel"
          >
            <X size={14} />
          </button>
          {error && <span className="text-xs font-semibold text-red-600">{error}</span>}
        </form>
      )}
    </div>
  );
}
