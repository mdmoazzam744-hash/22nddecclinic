const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const DB_PATH = path.resolve(
  process.env.DB_PATH || path.join(__dirname, "lakeside.db")
);

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);

// Ensure appointments table exists without overwriting existing bookings
db.exec(`
  CREATE TABLE IF NOT EXISTS appointments (
    id TEXT PRIMARY KEY,
    specialty TEXT NOT NULL,
    doctor TEXT NOT NULL,
    appointment_datetime TEXT NOT NULL,
    patient_name TEXT NOT NULL,
    patient_phone TEXT NOT NULL,
    patient_email TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending',
    created_at TEXT NOT NULL
  )
`);

// Add stripeSessionId column only if it is missing so existing bookings are kept
const existingColumns = db.prepare("PRAGMA table_info(appointments)").all();
const hasStripeSessionId = existingColumns.some(
  (column) => column.name === "stripeSessionId"
);

if (!hasStripeSessionId) {
  db.exec("ALTER TABLE appointments ADD COLUMN stripeSessionId TEXT");
}

db.exec(
  "CREATE INDEX IF NOT EXISTS idx_appointments_stripe_session ON appointments(stripeSessionId)"
);

function generateAppointmentId() {
  const randomPart = Math.floor(1000 + Math.random() * 9000);
  const timePart = Date.now().toString(36).slice(-4).toUpperCase();
  return `LMC-${timePart}-${randomPart}`;
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function createPendingAppointment({
  specialty,
  doctor,
  appointment_datetime,
  patient_name,
  patient_phone,
  patient_email,
  stripeSessionId = null,
}) {
  const record = {
    id: generateAppointmentId(),
    specialty: String(specialty).trim(),
    doctor: String(doctor).trim(),
    appointment_datetime: String(appointment_datetime).trim(),
    patient_name: String(patient_name).trim(),
    patient_phone: String(patient_phone).trim(),
    patient_email: normalizeEmail(patient_email),
    status: "Pending",
    stripeSessionId,
    created_at: new Date().toISOString(),
  };

  const stmt = db.prepare(`
    INSERT INTO appointments (
      id,
      specialty,
      doctor,
      appointment_datetime,
      patient_name,
      patient_phone,
      patient_email,
      status,
      stripeSessionId,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    record.id,
    record.specialty,
    record.doctor,
    record.appointment_datetime,
    record.patient_name,
    record.patient_phone,
    record.patient_email,
    record.status,
    record.stripeSessionId,
    record.created_at
  );

  return record;
}

function setStripeSessionId(appointmentId, stripeSessionId) {
  const stmt = db.prepare(
    "UPDATE appointments SET stripeSessionId = ? WHERE id = ?"
  );
  stmt.run(stripeSessionId, appointmentId);
  return findAppointmentById(appointmentId);
}

function findAppointmentById(appointmentId) {
  return (
    db
      .prepare("SELECT * FROM appointments WHERE id = ?")
      .get(appointmentId) || null
  );
}

function findAppointmentByStripeSessionId(stripeSessionId) {
  return (
    db
      .prepare("SELECT * FROM appointments WHERE stripeSessionId = ?")
      .get(stripeSessionId) || null
  );
}

function updateAppointmentStatusById(appointmentId, status) {
  const stmt = db.prepare("UPDATE appointments SET status = ? WHERE id = ?");
  stmt.run(status, appointmentId);
  return findAppointmentById(appointmentId);
}

function getAppointmentsByPatientEmail(email) {
  const clean = normalizeEmail(email);
  if (!clean) return [];
  return db
    .prepare(
      "SELECT * FROM appointments WHERE lower(patient_email) = ? ORDER BY created_at DESC"
    )
    .all(clean);
}

function getAllAppointments() {
  return db
    .prepare("SELECT * FROM appointments ORDER BY created_at DESC")
    .all();
}

function closeDatabase() {
  db.close();
}

module.exports = {
  db,
  DB_PATH,
  createPendingAppointment,
  setStripeSessionId,
  findAppointmentById,
  findAppointmentByStripeSessionId,
  updateAppointmentStatusById,
  getAppointmentsByPatientEmail,
  getAllAppointments,
  closeDatabase,
};
