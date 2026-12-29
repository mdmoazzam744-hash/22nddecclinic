import {
  getAppointmentsByEmail,
  getCurrentSession,
  logoutUser,
  updateAppointmentStatus,
  upsertAppointment,
} from "/api/storage.js";

const session = getCurrentSession();
if (!session) {
  window.location.replace("login.html");
}

const menuToggle = document.getElementById("menu-toggle");
const primaryNav = document.getElementById("primary-nav");
const logoutBtn = document.getElementById("logout-btn");
const sessionEmailEl = document.getElementById("session-user-email");
const emptyEmailEl = document.getElementById("empty-user-email");
const appointmentsListEl = document.getElementById("appointments-list");
const emptyStateEl = document.getElementById("appointments-empty");
const appointmentsFeedbackEl = document.getElementById("appointments-feedback");
const navAdminItem = document.getElementById("nav-admin-item");

async function syncAdminNav() {
  if (!navAdminItem) return;
  try {
    const res = await fetch("/api/auth/me");
    if (!res.ok) return;
    const data = await res.json();
    navAdminItem.hidden = !(data.authenticated && data.user?.role === "admin");
  } catch {
    navAdminItem.hidden = true;
  }
}
syncAdminNav();

if (menuToggle && primaryNav) {
  menuToggle.addEventListener("click", () => {
    const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", String(!isOpen));
    primaryNav.classList.toggle("is-open", !isOpen);
  });
}

if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    logoutUser();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore network errors
    }
    window.location.href = "login.html";
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAppointmentDatetime(isoString) {
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    const datePart = date.toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Dubai",
    });
    const timePart = date.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Dubai",
    });
    return `${datePart} · ${timePart}`;
  } catch {
    return isoString;
  }
}

function renderAppointments() {
  if (!session || !appointmentsListEl || !emptyStateEl) return;

  if (sessionEmailEl) {
    sessionEmailEl.textContent = session.name
      ? `${session.name} (${session.email})`
      : session.email;
  }
  if (emptyEmailEl) {
    emptyEmailEl.textContent = session.email;
  }

  const appointments = getAppointmentsByEmail(session.email);
  appointmentsListEl.innerHTML = "";

  if (appointments.length === 0) {
    emptyStateEl.hidden = false;
    return;
  }

  emptyStateEl.hidden = true;

  appointments.forEach((appt) => {
    const statusLower = String(appt.status || "booked").toLowerCase();
    const isCancelled = statusLower === "cancelled";
    const isPending = statusLower === "pending";
    const card = document.createElement("article");
    card.className = `appointment-item${isCancelled ? " is-cancelled" : ""}`;

    card.innerHTML = `
      <div class="appointment-item-top">
        <div>
          <span class="appointment-id">${escapeHtml(appt.id)}</span>
          <h2 class="appointment-specialty">${escapeHtml(appt.specialty)}</h2>
          <p class="appointment-doctor">${escapeHtml(appt.doctor)}</p>
        </div>
        <span class="status-badge status-${escapeHtml(statusLower)}">${escapeHtml(appt.status)}</span>
      </div>

      <dl class="appointment-meta-grid">
        <div>
          <dt>Date &amp; Time</dt>
          <dd>${escapeHtml(formatAppointmentDatetime(appt.appointment_datetime))}</dd>
        </div>
        <div>
          <dt>Patient</dt>
          <dd>${escapeHtml(appt.patient_name)}</dd>
        </div>
        <div>
          <dt>Phone</dt>
          <dd>${escapeHtml(appt.patient_phone)}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>${escapeHtml(appt.patient_email)}</dd>
        </div>
      </dl>

      <div class="appointment-item-footer">
        <span class="appointment-location">Cluster X, JLT, Dubai</span>
        <div class="appointment-item-actions">
          ${
            isPending
              ? `<button type="button" class="btn btn-stripe btn-sm" data-stripe-pay-id="${escapeHtml(
                  appt.id
                )}">Pay AED 100 with Stripe</button>`
              : ""
          }
          ${
            isCancelled
              ? '<span class="cancelled-note">Appointment cancelled</span>'
              : `<button type="button" class="btn btn-danger-outline btn-sm" data-cancel-id="${escapeHtml(
                  appt.id
                )}">Cancel</button>`
          }
        </div>
      </div>
    `;

    const stripePayBtn = card.querySelector("[data-stripe-pay-id]");
    if (stripePayBtn) {
      stripePayBtn.addEventListener("click", async () => {
        if (appointmentsFeedbackEl) {
          appointmentsFeedbackEl.textContent = "";
          appointmentsFeedbackEl.className = "form-feedback appointments-feedback";
        }
        stripePayBtn.disabled = true;
        stripePayBtn.textContent = "Redirecting to Stripe...";
        try {
          const res = await fetch(
            `/api/appointments/${encodeURIComponent(appt.id)}/checkout`,
            { method: "POST" }
          );
          const payload = await res.json().catch(() => ({}));
          if (!res.ok || !payload.url) {
            if (appointmentsFeedbackEl) {
              appointmentsFeedbackEl.textContent =
                payload.error ||
                "Could not start Stripe payment. Please check STRIPE_SECRET_KEY in .env.";
              appointmentsFeedbackEl.className =
                "form-feedback appointments-feedback is-error";
            }
            return;
          }
          if (payload.appointment) {
            upsertAppointment(payload.appointment);
          }
          window.location.href = payload.url;
        } catch {
          if (appointmentsFeedbackEl) {
            appointmentsFeedbackEl.textContent =
              "Unable to reach the payment server. Please make sure the server is running.";
            appointmentsFeedbackEl.className =
              "form-feedback appointments-feedback is-error";
          }
        } finally {
          stripePayBtn.disabled = false;
          stripePayBtn.textContent = "Pay AED 100 with Stripe";
        }
      });
    }

    const cancelBtn = card.querySelector("[data-cancel-id]");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", async () => {
        updateAppointmentStatus(appt.id, "cancelled");
        try {
          await fetch(`/api/appointments/${encodeURIComponent(appt.id)}/cancel`, {
            method: "POST",
          });
        } catch {
          // Local-only appointment or offline fallback
        }
        renderAppointments();
      });
    }

    appointmentsListEl.appendChild(card);
  });
}

async function syncServerAppointments() {
  if (!session) return;
  try {
    const res = await fetch(
      `/api/appointments?email=${encodeURIComponent(session.email)}`
    );
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.appointments)) {
      data.appointments.forEach((item) => upsertAppointment(item));
    }
  } catch {
    // Fallback to localStorage only
  }
}

if (session) {
  renderAppointments();
  syncServerAppointments().then(renderAppointments);
}
