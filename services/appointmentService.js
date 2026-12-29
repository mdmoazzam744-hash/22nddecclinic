const defaultDb = require("../data/db");

const CLINIC_TIMEZONE = "Asia/Dubai";

const ALLOWED_STATUSES = [
  "Pending",
  "Booked",
  "Arrived",
  "Done",
  "No-show",
  "Cancelled",
];

const STATUS_LOOKUP = new Map(
  ALLOWED_STATUSES.map((status) => [status.toLowerCase(), status])
);

const KNOWN_DOCTORS = [
  "Dr. Sara Ahmed",
  "Dr. Omar Khan",
  "Dr. Lina Haddad",
  "Dr. Raj Mehta",
];

/** Return YYYY-MM-DD in Asia/Dubai timezone. */
function getDubaiDateKey(dateInput) {
  try {
    const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(date.getTime())) return "";
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: CLINIC_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);

    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    return year && month && day ? `${year}-${month}-${day}` : "";
  } catch {
    return "";
  }
}

/** Return formatted HH:MM AM/PM time in Asia/Dubai timezone. */
function formatDubaiTime(dateInput) {
  try {
    const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(date.getTime())) return String(dateInput || "");
    return date.toLocaleTimeString("en-US", {
      timeZone: CLINIC_TIMEZONE,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return String(dateInput || "");
  }
}

/** Normalize status string to canonical casing, or null if unsupported. */
function normalizeStatus(status) {
  const key = String(status || "").trim().toLowerCase();
  return STATUS_LOOKUP.get(key) || null;
}

/**
 * Return today's appointments (in Asia/Dubai timezone) grouped by doctor,
 * sorted chronologically within each doctor group.
 */
function getTodayAppointmentsGroupedByDoctor({ db = defaultDb, now = new Date() } = {}) {
  const todayDate = getDubaiDateKey(now);
  const all = db.getAllAppointments();

  const todaysAppointments = all
    .filter((appt) => getDubaiDateKey(appt.appointment_datetime) === todayDate)
    .sort((a, b) =>
      String(a.appointment_datetime || "").localeCompare(
        String(b.appointment_datetime || "")
      )
    );

  const groupedMap = new Map();
  for (const appt of todaysAppointments) {
    const doctorName = appt.doctor || "Unassigned";
    if (!groupedMap.has(doctorName)) {
      groupedMap.set(doctorName, []);
    }
    groupedMap.get(doctorName).push({
      ...appt,
      dubai_date: todayDate,
      dubai_time: formatDubaiTime(appt.appointment_datetime),
    });
  }

  const groups = Array.from(groupedMap.entries())
    .sort(([docA], [docB]) => docA.localeCompare(docB))
    .map(([doctor, appointments]) => ({
      doctor,
      count: appointments.length,
      appointments,
    }));

  const statusCounts = {
    Pending: 0,
    Booked: 0,
    Arrived: 0,
    Done: 0,
    "No-show": 0,
    Cancelled: 0,
  };

  for (const appt of todaysAppointments) {
    const canonical = normalizeStatus(appt.status);
    if (canonical && canonical in statusCounts) {
      statusCounts[canonical] += 1;
    }
  }

  return {
    timezone: CLINIC_TIMEZONE,
    todayDate,
    todayCount: todaysAppointments.length,
    statusCounts,
    groups,
  };
}

/**
 * Return all appointments, newest first, with optional filters:
 * - date (YYYY-MM-DD in Asia/Dubai)
 * - doctor (exact match)
 * - status (case-insensitive)
 * - search (matches patient_name or patient_phone, case-insensitive)
 */
function listAppointments({
  date = "",
  doctor = "",
  status = "",
  search = "",
  db = defaultDb,
} = {}) {
  const cleanDate = String(date || "").trim();
  const cleanDoctor = String(doctor || "").trim();
  const cleanStatus = String(status || "").trim().toLowerCase();
  const cleanSearch = String(search || "").trim().toLowerCase();

  const all = db.getAllAppointments(); // ordered created_at DESC (newest first)

  const filtered = all.filter((appt) => {
    if (cleanDate && getDubaiDateKey(appt.appointment_datetime) !== cleanDate) {
      return false;
    }
    if (cleanDoctor && appt.doctor !== cleanDoctor) {
      return false;
    }
    if (cleanStatus && String(appt.status || "").toLowerCase() !== cleanStatus) {
      return false;
    }
    if (cleanSearch) {
      const nameMatch = String(appt.patient_name || "")
        .toLowerCase()
        .includes(cleanSearch);
      const phoneMatch = String(appt.patient_phone || "")
        .toLowerCase()
        .includes(cleanSearch);
      if (!nameMatch && !phoneMatch) {
        return false;
      }
    }
    return true;
  });

  return filtered.map((appt) => ({
    ...appt,
    dubai_date: getDubaiDateKey(appt.appointment_datetime),
    dubai_time: formatDubaiTime(appt.appointment_datetime),
  }));
}

function getAppointmentsByEmail(email, { db = defaultDb } = {}) {
  return db.getAppointmentsByPatientEmail(email).map((appt) => ({
    ...appt,
    dubai_date: getDubaiDateKey(appt.appointment_datetime),
    dubai_time: formatDubaiTime(appt.appointment_datetime),
  }));
}

function getAppointmentById(id, { db = defaultDb } = {}) {
  return db.findAppointmentById(id);
}

function updateAppointmentStatus({ id, status, db = defaultDb } = {}) {
  const cleanId = String(id || "").trim();
  const canonicalStatus = normalizeStatus(status);

  if (!cleanId) {
    return { ok: false, statusCode: 400, error: "Appointment ID is required." };
  }
  if (!canonicalStatus) {
    return {
      ok: false,
      statusCode: 400,
      error: `Invalid status. Allowed values: ${ALLOWED_STATUSES.join(", ")}.`,
    };
  }

  const existing = db.findAppointmentById(cleanId);
  if (!existing) {
    return { ok: false, statusCode: 404, error: "Appointment not found." };
  }

  const updated = db.updateAppointmentStatusById(cleanId, canonicalStatus);
  return {
    ok: true,
    statusCode: 200,
    appointment: {
      ...updated,
      dubai_date: getDubaiDateKey(updated.appointment_datetime),
      dubai_time: formatDubaiTime(updated.appointment_datetime),
    },
  };
}

function getAvailableDoctors({ db = defaultDb } = {}) {
  const fromDb = db
    .getAllAppointments()
    .map((appt) => appt.doctor)
    .filter(Boolean);
  return Array.from(new Set([...KNOWN_DOCTORS, ...fromDb])).sort();
}

module.exports = {
  CLINIC_TIMEZONE,
  ALLOWED_STATUSES,
  KNOWN_DOCTORS,
  getDubaiDateKey,
  formatDubaiTime,
  normalizeStatus,
  getTodayAppointmentsGroupedByDoctor,
  listAppointments,
  getAppointmentsByEmail,
  getAppointmentById,
  updateAppointmentStatus,
  getAvailableDoctors,
};
