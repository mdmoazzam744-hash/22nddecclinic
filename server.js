require("dotenv").config();

const express = require("express");
const fs = require("fs");
const path = require("path");
const nodeModule = require("module");
const stripTypeScriptTypes =
  typeof nodeModule.stripTypeScriptTypes === "function"
    ? nodeModule.stripTypeScriptTypes
    : null;
const defaultDb = require("./data/db");
const {
  getSandboxStripeClient,
  formatAppointmentDatetime,
  createDepositCheckout,
  verifyAndFinalizePayment,
  processSandboxCardDeposit,
  createCheckoutForExistingAppointment,
} = require("./services/paymentService");

const PORT = Number(process.env.PORT) || 8080;
const ROOT_DIR = __dirname;

// Explicit literal paths so Vercel's Node File Trace (@vercel/nft) bundles
// every frontend asset cleanly into the serverless function.
const STATIC_FILE_MAP = {
  "index.html": {
    filePath: path.join(ROOT_DIR, "index.html"),
    contentType: "text/html; charset=utf-8",
  },
  "login.html": {
    filePath: path.join(ROOT_DIR, "login.html"),
    contentType: "text/html; charset=utf-8",
  },
  "my-appointments.html": {
    filePath: path.join(ROOT_DIR, "my-appointments.html"),
    contentType: "text/html; charset=utf-8",
  },
  "styles.css": {
    filePath: path.join(ROOT_DIR, "styles.css"),
    contentType: "text/css; charset=utf-8",
  },
  "script.js": {
    filePath: path.join(ROOT_DIR, "script.js"),
    contentType: "application/javascript; charset=utf-8",
  },
  "auth.js": {
    filePath: path.join(ROOT_DIR, "auth.js"),
    contentType: "application/javascript; charset=utf-8",
  },
  "appointments.js": {
    filePath: path.join(ROOT_DIR, "appointments.js"),
    contentType: "application/javascript; charset=utf-8",
  },
  "storage.ts": {
    filePath: path.join(ROOT_DIR, "storage.ts"),
    contentType: "application/javascript; charset=utf-8",
  },
};

const ASSET_FILE_MAP = {
  "hero-clinic.jpg": {
    filePath: path.join(ROOT_DIR, "assets", "hero-clinic.jpg"),
    contentType: "image/jpeg",
  },
  "about-clinic.jpg": {
    filePath: path.join(ROOT_DIR, "assets", "about-clinic.jpg"),
    contentType: "image/jpeg",
  },
};

function getBaseUrl(req = null) {
  const configured = String(process.env.BASE_URL || "").trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (req && req.get && req.get("host")) {
    const proto = req.get("x-forwarded-proto") || req.protocol || "https";
    return `${proto}://${req.get("host")}`.replace(/\/+$/, "");
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`.replace(/\/+$/, "");
  }
  return `http://localhost:${PORT}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderBookingResultPage({ paid, heading, message, appointment }) {
  const statusLabel = appointment ? appointment.status : "Pending";
  const badgeClass = paid ? "status-booked" : "status-pending";
  const iconMarkup = paid
    ? `<div class="confirm-icon" aria-hidden="true">
         <svg viewBox="0 0 28 28" fill="none">
           <circle cx="14" cy="14" r="12" stroke="currentColor" stroke-width="2.2" />
           <path d="M9 14.5L12.5 18L19.2 10.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
         </svg>
       </div>`
    : `<div class="confirm-icon confirm-icon-warning" aria-hidden="true">
         <svg viewBox="0 0 28 28" fill="none">
           <circle cx="14" cy="14" r="12" stroke="currentColor" stroke-width="2.2" />
           <path d="M14 9V15M14 19V19.2" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
         </svg>
       </div>`;

  const detailsMarkup = appointment
    ? `<div class="booking-summary">
         <dl class="summary-list">
           <div class="summary-row">
             <dt>Booking ID</dt>
             <dd>${escapeHtml(appointment.id)}</dd>
           </div>
           <div class="summary-row">
             <dt>Status</dt>
             <dd><span class="status-badge ${badgeClass}">${escapeHtml(statusLabel)}</span></dd>
           </div>
           <div class="summary-row">
             <dt>Deposit</dt>
             <dd>${paid ? "AED 100.00 (Paid · Refundable)" : "AED 100.00 (Unpaid)"}</dd>
           </div>
           <div class="summary-row">
             <dt>Specialty</dt>
             <dd>${escapeHtml(appointment.specialty)}</dd>
           </div>
           <div class="summary-row">
             <dt>Doctor</dt>
             <dd>${escapeHtml(appointment.doctor)}</dd>
           </div>
           <div class="summary-row">
             <dt>Date &amp; Time</dt>
             <dd>${escapeHtml(formatAppointmentDatetime(appointment.appointment_datetime))}</dd>
           </div>
           <div class="summary-row">
             <dt>Patient</dt>
             <dd>${escapeHtml(appointment.patient_name)}</dd>
           </div>
           <div class="summary-row">
             <dt>Phone</dt>
             <dd>${escapeHtml(appointment.patient_phone)}</dd>
           </div>
           <div class="summary-row">
             <dt>Email</dt>
             <dd>${escapeHtml(appointment.patient_email)}</dd>
           </div>
           <div class="summary-row">
             <dt>Location</dt>
             <dd>Lakeside Medical Clinic, Cluster X, JLT, Dubai</dd>
           </div>
         </dl>
       </div>`
    : "";

  const syncScript = appointment
    ? `<script type="module">
         import { upsertAppointment } from "/api/storage.js";
         upsertAppointment(${JSON.stringify({
           id: appointment.id,
           specialty: appointment.specialty,
           doctor: appointment.doctor,
           appointment_datetime: appointment.appointment_datetime,
           patient_name: appointment.patient_name,
           patient_phone: appointment.patient_phone,
           patient_email: appointment.patient_email,
           status: appointment.status,
           stripeSessionId: appointment.stripeSessionId || undefined,
           created_at: appointment.created_at,
         })});
       </script>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(heading)} | Lakeside Medical Clinic</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap"
    rel="stylesheet"
  />
  <link rel="stylesheet" href="/styles.css?v=6" />
</head>
<body class="page-subpage">
  <header class="site-header">
    <div class="container header-inner">
      <a href="/#home" class="brand" aria-label="Lakeside Medical Home">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect width="28" height="28" rx="8" fill="currentColor" />
            <path d="M14 7.5V20.5M7.5 14H20.5" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" />
          </svg>
        </span>
        <span class="brand-name">Lakeside Medical</span>
      </a>
      <div class="nav-actions">
        <a href="/my-appointments.html" class="btn btn-secondary btn-sm">My Appointments</a>
        <a href="/booking" class="btn btn-primary btn-sm">Book an appointment</a>
      </div>
    </div>
  </header>

  <main class="portal-main">
    <div class="container result-container">
      <section class="auth-card booking-confirmation">
        ${iconMarkup}
        <h1 class="confirm-title">${escapeHtml(heading)}</h1>
        <p class="confirm-subtitle">${escapeHtml(message)}</p>
        ${detailsMarkup}
        <div class="confirm-actions result-actions">
          ${
            paid
              ? '<a href="/my-appointments.html" class="btn btn-secondary">View My Appointments</a><a href="/" class="btn btn-primary">Back to Home</a>'
              : '<a href="/" class="btn btn-secondary">Back to Home</a><a href="/booking" class="btn btn-primary">Return to Booking</a>'
          }
        </div>
      </section>
    </div>
  </main>

  <footer class="site-footer">
    <div class="container">
      <div class="footer-bottom">
        <p class="footer-meta">Cluster X, JLT, Dubai &middot; Mon&ndash;Sat 9am&ndash;9pm, closed Sunday</p>
        <p class="footer-credit">
          Lakeside Medical Clinic &middot; built at London International &middot;
          <a href="https://lisrc.ae" target="_blank" rel="noopener noreferrer">lisrc.ae</a>
          &middot; by [Your Name]
        </p>
      </div>
    </div>
  </footer>
  ${syncScript}
</body>
</html>`;
}

function createApp({ stripeClient = null, db = defaultDb } = {}) {
  const app = express();

  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  // Stripe Sandbox Checkout API
  app.post("/api/bookings/checkout", async (req, res) => {
    try {
      const result = await createDepositCheckout({
        booking: req.body,
        baseUrl: getBaseUrl(req),
        stripeClient,
        db,
      });

      if (!result.ok) {
        return res.status(result.statusCode || 400).json({ error: result.error });
      }

      return res.json({
        url: result.url,
        sessionId: result.sessionId,
        appointment: result.appointment,
      });
    } catch (err) {
      console.error("Stripe checkout error:", err);
      return res.status(502).json({
        error:
          err && err.message
            ? `Could not start Stripe sandbox checkout: ${err.message}`
            : "Could not start Stripe sandbox checkout. Please check STRIPE_SECRET_KEY in .env.",
      });
    }
  });

  // Inline Sandbox Card Details Deposit API
  app.post("/api/bookings/pay-by-card", async (req, res) => {
    try {
      const { card, ...booking } = req.body || {};
      const result = await processSandboxCardDeposit({
        booking,
        card,
        stripeClient,
        db,
      });

      if (!result.ok) {
        return res.status(result.statusCode || 400).json({
          error: result.error,
          paid: false,
          appointment: result.appointment || null,
        });
      }

      return res.json({
        paid: true,
        cardLast4: result.cardLast4,
        cardBrand: result.cardBrand,
        appointment: result.appointment,
      });
    } catch (err) {
      console.error("Sandbox card deposit error:", err);
      return res.status(502).json({
        error: "Could not process test card deposit right now. Please try again.",
      });
    }
  });

  // Stripe Checkout Return Route (server-side verified)
  app.get("/booking-success", async (req, res) => {
    try {
      const result = await verifyAndFinalizePayment({
        sessionId: req.query.session_id,
        stripeClient,
        db,
      });

      return res.status(result.statusCode || 200).send(
        renderBookingResultPage({
          paid: result.paid,
          heading: result.heading,
          message: result.message,
          appointment: result.appointment,
        })
      );
    } catch (err) {
      console.error("Stripe session verification error:", err);
      return res.status(502).send(
        renderBookingResultPage({
          paid: false,
          heading: "Payment Not Completed",
          message:
            "We could not verify your payment with Stripe right now. Your appointment remains Pending.",
          appointment: null,
        })
      );
    }
  });

  // Cancel URL target: opens the landing page with the booking flow ready
  app.get("/booking", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(path.join(ROOT_DIR, "index.html"));
  });

  // Serve storage.ts as stripped ES module JS at /api/storage.js (safe on Vercel static CDN)
  app.get("/api/storage.js", (_req, res) => {
    const filePath = path.join(ROOT_DIR, "storage.ts");
    res.setHeader("Cache-Control", "no-store");
    try {
      const source = fs.readFileSync(filePath, "utf8");
      const stripped = stripTypeScriptTypes
        ? stripTypeScriptTypes(source, { mode: "strip" })
        : source;
      res.type("application/javascript; charset=utf-8").send(stripped);
    } catch (err) {
      res
        .status(500)
        .type("text/plain")
        .send(`TypeScript strip error: ${err.message}`);
    }
  });

  // Read & cancel appointments stored in SQLite (used to keep My Appointments in sync)
  app.get("/api/appointments", (req, res) => {
    const email = String(req.query.email || "").trim();
    if (!email) return res.json({ appointments: [] });
    return res.json({ appointments: db.getAppointmentsByPatientEmail(email) });
  });

  app.post("/api/appointments/:id/cancel", (req, res) => {
    const updated = db.updateAppointmentStatusById(req.params.id, "cancelled");
    if (!updated) {
      return res.status(404).json({ error: "Appointment not found." });
    }
    return res.json({ appointment: updated });
  });

  // Start Stripe Checkout for an existing Pending appointment
  app.post("/api/appointments/:id/checkout", async (req, res) => {
    try {
      const result = await createCheckoutForExistingAppointment({
        appointmentId: req.params.id,
        baseUrl: getBaseUrl(req),
        stripeClient,
        db,
      });

      if (!result.ok) {
        return res.status(result.statusCode || 400).json({ error: result.error });
      }

      return res.json({
        url: result.url,
        sessionId: result.sessionId,
        appointment: result.appointment,
      });
    } catch (err) {
      console.error("Pending appointment Stripe checkout error:", err);
      return res.status(502).json({
        error:
          err && err.message
            ? `Could not start Stripe checkout: ${err.message}`
            : "Could not start Stripe checkout. Please check STRIPE_SECRET_KEY in .env.",
      });
    }
  });

  // Safe Frontend Static Serving (explicitly traced for Vercel + local)
  app.get("/assets/:assetName", (req, res, next) => {
    const assetEntry = ASSET_FILE_MAP[req.params.assetName];
    if (!assetEntry) {
      return next();
    }
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.type(assetEntry.contentType);
    return res.sendFile(assetEntry.filePath);
  });

  app.use(
    "/assets",
    express.static(path.join(ROOT_DIR, "assets"), {
      setHeaders: (res) => res.setHeader("Cache-Control", "no-store"),
    })
  );

  app.get("/", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("text/html; charset=utf-8");
    res.sendFile(STATIC_FILE_MAP["index.html"].filePath);
  });

  app.get("/:file", (req, res, next) => {
    const fileName = req.params.file;
    const entry = STATIC_FILE_MAP[fileName];
    if (!entry) {
      return next();
    }

    res.setHeader("Cache-Control", "no-store");

    if (fileName.endsWith(".ts")) {
      try {
        const source = fs.readFileSync(entry.filePath, "utf8");
        const stripped = stripTypeScriptTypes
          ? stripTypeScriptTypes(source, { mode: "strip" })
          : source;
        res.type("application/javascript; charset=utf-8").send(stripped);
      } catch (err) {
        res
          .status(500)
          .type("text/plain")
          .send(`TypeScript strip error: ${err.message}`);
      }
      return;
    }

    res.type(entry.contentType);
    res.sendFile(entry.filePath);
  });

  return app;
}

const app = createApp();

if (require.main === module) {
  app.listen(PORT, "127.0.0.1", () => {
    console.log(`Lakeside Medical server running at http://localhost:${PORT}`);
  });
}

// Export the Express app directly as default for Vercel Serverless Functions,
// while also exposing named properties for tests and internal imports.
app.app = app;
app.createApp = createApp;
app.getSandboxStripeClient = getSandboxStripeClient;
app.getBaseUrl = getBaseUrl;

module.exports = app;
