const fs = require("fs");
const os = require("os");
const path = require("path");
const bcrypt = require("bcryptjs");

const DEFAULT_DB_PATH = process.env.VERCEL
  ? path.join(os.tmpdir(), "lakeside.db")
  : path.join(__dirname, "lakeside.db");

const DB_PATH = path.resolve(process.env.DB_PATH || DEFAULT_DB_PATH);

function generateId(prefix) {
  const randomPart = Math.floor(1000 + Math.random() * 9000);
  const timePart = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}-${timePart}-${randomPart}`;
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

let db = null;
const memoryAppointments = new Map();
const memoryUsers = new Map();

function initSqlite() {
  const { DatabaseSync } = require("node:sqlite");
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const instance = new DatabaseSync(DB_PATH);

  // 1. Appointments table (preserve existing rows)
  instance.exec(`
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

  const apptColumns = instance.prepare("PRAGMA table_info(appointments)").all();
  const hasStripeSessionId = apptColumns.some(
    (column) => column.name === "stripeSessionId"
  );
  if (!hasStripeSessionId) {
    instance.exec("ALTER TABLE appointments ADD COLUMN stripeSessionId TEXT");
  }

  instance.exec(
    "CREATE INDEX IF NOT EXISTS idx_appointments_stripe_session ON appointments(stripeSessionId)"
  );

  // 2. Users table (preserve existing rows)
  instance.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);

  // Add role column (default "patient") ONLY if it is missing
  const userColumns = instance.prepare("PRAGMA table_info(users)").all();
  const hasRoleColumn = userColumns.some((column) => column.name === "role");
  if (!hasRoleColumn) {
    instance.exec(
      "ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'patient'"
    );
  }

  return instance;
}

try {
  db = initSqlite();
} catch (err) {
  console.warn(
    `SQLite unavailable (${err.message}); falling back to in-memory store.`
  );
  db = null;
}

// ============================================================================
// Appointments Persistence
// ============================================================================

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
    id: generateId("LMC"),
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

  if (!db) {
    memoryAppointments.set(record.id, { ...record });
    return record;
  }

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
  if (!db) {
    const existing = memoryAppointments.get(appointmentId);
    if (!existing) return null;
    existing.stripeSessionId = stripeSessionId;
    return { ...existing };
  }

  const stmt = db.prepare(
    "UPDATE appointments SET stripeSessionId = ? WHERE id = ?"
  );
  stmt.run(stripeSessionId, appointmentId);
  return findAppointmentById(appointmentId);
}

function findAppointmentById(appointmentId) {
  if (!db) {
    const existing = memoryAppointments.get(appointmentId);
    return existing ? { ...existing } : null;
  }

  return (
    db
      .prepare("SELECT * FROM appointments WHERE id = ?")
      .get(appointmentId) || null
  );
}

function findAppointmentByStripeSessionId(stripeSessionId) {
  if (!db) {
    for (const item of memoryAppointments.values()) {
      if (item.stripeSessionId === stripeSessionId) {
        return { ...item };
      }
    }
    return null;
  }

  return (
    db
      .prepare("SELECT * FROM appointments WHERE stripeSessionId = ?")
      .get(stripeSessionId) || null
  );
}

function updateAppointmentStatusById(appointmentId, status) {
  if (!db) {
    const existing = memoryAppointments.get(appointmentId);
    if (!existing) return null;
    existing.status = status;
    return { ...existing };
  }

  const stmt = db.prepare("UPDATE appointments SET status = ? WHERE id = ?");
  stmt.run(status, appointmentId);
  return findAppointmentById(appointmentId);
}

function getAppointmentsByPatientEmail(email) {
  const clean = normalizeEmail(email);
  if (!clean) return [];

  if (!db) {
    return Array.from(memoryAppointments.values())
      .filter((item) => normalizeEmail(item.patient_email) === clean)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((item) => ({ ...item }));
  }

  return db
    .prepare(
      "SELECT * FROM appointments WHERE lower(patient_email) = ? ORDER BY created_at DESC"
    )
    .all(clean);
}

function getAllAppointments() {
  if (!db) {
    return Array.from(memoryAppointments.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((item) => ({ ...item }));
  }

  return db
    .prepare("SELECT * FROM appointments ORDER BY created_at DESC")
    .all();
}

// ============================================================================
// Users Persistence (with role column: default "patient")
// ============================================================================

function findUserByEmail(email) {
  const clean = normalizeEmail(email);
  if (!clean) return null;

  if (!db) {
    for (const user of memoryUsers.values()) {
      if (normalizeEmail(user.email) === clean) {
        return { ...user };
      }
    }
    return null;
  }

  return (
    db.prepare("SELECT * FROM users WHERE lower(email) = ?").get(clean) || null
  );
}

function findUserById(userId) {
  if (!userId) return null;

  if (!db) {
    const user = memoryUsers.get(userId);
    return user ? { ...user } : null;
  }

  return db.prepare("SELECT * FROM users WHERE id = ?").get(userId) || null;
}

function createUser({ name = "", email, passwordHash, role = "patient" }) {
  const record = {
    id: generateId("USR"),
    name: String(name || "").trim(),
    email: normalizeEmail(email),
    password_hash: String(passwordHash),
    role: role === "admin" ? "admin" : "patient",
    created_at: new Date().toISOString(),
  };

  if (!db) {
    memoryUsers.set(record.id, { ...record });
    return record;
  }

  const stmt = db.prepare(`
    INSERT INTO users (id, name, email, password_hash, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    record.id,
    record.name,
    record.email,
    record.password_hash,
    record.role,
    record.created_at
  );

  return record;
}

/**
 * On startup, seed one admin user if it does not exist, reading the password
 * from process.env.ADMIN_PASSWORD and hashing it with bcryptjs.
 */
function seedAdminUser({
  email = process.env.ADMIN_EMAIL || "admin@lakeside.local",
  password = process.env.ADMIN_PASSWORD || "",
} = {}) {
  const cleanEmail = normalizeEmail(email);
  const cleanPassword = String(password || "").trim();

  if (!cleanEmail || !cleanPassword) {
    return { seeded: false, reason: "ADMIN_PASSWORD not set in .env" };
  }

  const existing = findUserByEmail(cleanEmail);
  if (existing) {
    return { seeded: false, reason: "Admin user already exists", user: existing };
  }

  const passwordHash = bcrypt.hashSync(cleanPassword, 10);
  const created = createUser({
    name: "Clinic Admin",
    email: cleanEmail,
    passwordHash,
    role: "admin",
  });

  return { seeded: true, user: created };
}

function closeDatabase() {
  if (db) {
    db.close();
  }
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
  findUserByEmail,
  findUserById,
  createUser,
  seedAdminUser,
  closeDatabase,
};
