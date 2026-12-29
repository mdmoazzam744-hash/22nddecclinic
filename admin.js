const STATUS_ACTIONS = ["Arrived", "Done", "No-show", "Cancelled"];

const menuToggle = document.getElementById("menu-toggle");
const primaryNav = document.getElementById("primary-nav");
const logoutBtn = document.getElementById("admin-logout-btn");
const refreshBtn = document.getElementById("admin-refresh-btn");
const feedbackEl = document.getElementById("admin-feedback");
const adminEmailEl = document.getElementById("admin-user-email");
const dubaiDateEl = document.getElementById("dubai-today-date");
const todayCountEl = document.getElementById("today-count");
const todayPillsEl = document.getElementById("today-status-pills");
const todayGroupsEl = document.getElementById("today-groups");
const todayEmptyEl = document.getElementById("today-empty");

const allCountChipEl = document.getElementById("all-count-chip");
const allTableWrapEl = document.getElementById("all-table-wrap");
const allBodyEl = document.getElementById("all-appointments-body");
const allEmptyEl = document.getElementById("all-empty");

const filterSearchEl = document.getElementById("filter-search");
const filterDateEl = document.getElementById("filter-date");
const filterDoctorEl = document.getElementById("filter-doctor");
const filterStatusEl = document.getElementById("filter-status");
const clearFiltersBtn = document.getElementById("clear-filters-btn");

if (menuToggle && primaryNav) {
  menuToggle.addEventListener("click", () => {
    const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", String(!isOpen));
    primaryNav.classList.toggle("is-open", !isOpen);
  });
}

if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.href = "/admin/login";
    }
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

function statusClassName(status) {
  return `status-${String(status || "pending")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}`;
}

function setFeedback(message, isError = false) {
  if (!feedbackEl) return;
  feedbackEl.textContent = message;
  feedbackEl.className = `form-feedback admin-feedback ${
    message ? (isError ? "is-error" : "is-success") : ""
  }`;
}

function buildStatusButtonsMarkup(appt) {
  const current = String(appt.status || "").toLowerCase();
  return STATUS_ACTIONS.map((nextStatus) => {
    const isCurrent = current === nextStatus.toLowerCase();
    const variant =
      nextStatus === "Cancelled" || nextStatus === "No-show"
        ? "admin-action-danger"
        : "admin-action-btn";
    return `<button
      type="button"
      class="btn-status-action ${variant}${isCurrent ? " is-current" : ""}"
      data-appt-id="${escapeHtml(appt.id)}"
      data-next-status="${escapeHtml(nextStatus)}"
      ${isCurrent ? "disabled" : ""}
    >${escapeHtml(nextStatus)}</button>`;
  }).join("");
}

function renderTodaySection(todayData) {
  if (dubaiDateEl) dubaiDateEl.textContent = todayData.todayDate || "—";
  if (todayCountEl) todayCountEl.textContent = String(todayData.todayCount ?? 0);

  if (todayPillsEl && todayData.statusCounts) {
    todayPillsEl.innerHTML = Object.entries(todayData.statusCounts)
      .map(
        ([label, count]) =>
          `<span class="mini-stat-pill ${statusClassName(label)}">${escapeHtml(
            label
          )}: <strong>${count}</strong></span>`
      )
      .join("");
  }

  if (!todayGroupsEl || !todayEmptyEl) return;
  todayGroupsEl.innerHTML = "";

  const groups = Array.isArray(todayData.groups) ? todayData.groups : [];
  if (groups.length === 0) {
    todayEmptyEl.hidden = false;
    return;
  }

  todayEmptyEl.hidden = true;

  groups.forEach((group) => {
    const panel = document.createElement("article");
    panel.className = "doctor-group-card";

    const rowsHtml = group.appointments
      .map(
        (appt) => `
        <div class="today-row">
          <div class="today-row-main">
            <div class="today-patient">
              <strong>${escapeHtml(appt.patient_name)}</strong>
              <span class="today-phone">${escapeHtml(appt.patient_phone)}</span>
            </div>
            <div class="today-meta">
              <span class="today-time">${escapeHtml(appt.dubai_time)}</span>
              <span class="today-specialty">${escapeHtml(appt.specialty)}</span>
              <span class="status-badge ${statusClassName(appt.status)}">${escapeHtml(
          appt.status
        )}</span>
            </div>
          </div>
          <div class="status-actions-row">
            ${buildStatusButtonsMarkup(appt)}
          </div>
        </div>
      `
      )
      .join("");

    panel.innerHTML = `
      <div class="doctor-group-header">
        <h3 class="doctor-group-name">${escapeHtml(group.doctor)}</h3>
        <span class="count-chip">${group.count}</span>
      </div>
      <div class="today-rows">${rowsHtml}</div>
    `;

    todayGroupsEl.appendChild(panel);
  });
}

function populateDoctorFilter(doctors) {
  if (!filterDoctorEl) return;
  const previous = filterDoctorEl.value;
  filterDoctorEl.innerHTML = '<option value="">All Doctors</option>';
  (doctors || []).forEach((doc) => {
    const option = document.createElement("option");
    option.value = doc;
    option.textContent = doc;
    filterDoctorEl.appendChild(option);
  });
  filterDoctorEl.value = previous;
}

function renderAllAppointments(appointments) {
  if (allCountChipEl) allCountChipEl.textContent = String(appointments.length);
  if (!allBodyEl || !allEmptyEl || !allTableWrapEl) return;

  allBodyEl.innerHTML = "";
  if (appointments.length === 0) {
    allTableWrapEl.hidden = true;
    allEmptyEl.hidden = false;
    return;
  }

  allTableWrapEl.hidden = false;
  allEmptyEl.hidden = true;

  appointments.forEach((appt) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td data-label="Date & Time">
        <div class="cell-primary">${escapeHtml(appt.dubai_date || "—")}</div>
        <div class="cell-sub">${escapeHtml(appt.dubai_time || "")}</div>
      </td>
      <td data-label="Patient">
        <div class="cell-primary">${escapeHtml(appt.patient_name)}</div>
        <div class="cell-sub">${escapeHtml(appt.id)}</div>
      </td>
      <td data-label="Phone">${escapeHtml(appt.patient_phone)}</td>
      <td data-label="Doctor">${escapeHtml(appt.doctor)}</td>
      <td data-label="Specialty">${escapeHtml(appt.specialty)}</td>
      <td data-label="Status">
        <span class="status-badge ${statusClassName(appt.status)}">${escapeHtml(
      appt.status
    )}</span>
      </td>
      <td data-label="Actions">
        <div class="status-actions-row">
          ${buildStatusButtonsMarkup(appt)}
        </div>
      </td>
    `;
    allBodyEl.appendChild(tr);
  });
}

async function fetchTodayData() {
  const res = await fetch("/admin/api/today", {
    headers: { Accept: "application/json" },
  });
  if (res.status === 401) {
    window.location.href = "/admin/login";
    return;
  }
  if (!res.ok) {
    throw new Error("Could not load today's appointments.");
  }
  const data = await res.json();
  renderTodaySection(data);
}

async function fetchAllAppointments() {
  const params = new URLSearchParams();
  if (filterDateEl?.value) params.set("date", filterDateEl.value);
  if (filterDoctorEl?.value) params.set("doctor", filterDoctorEl.value);
  if (filterStatusEl?.value) params.set("status", filterStatusEl.value);
  if (filterSearchEl?.value.trim()) params.set("search", filterSearchEl.value.trim());

  const query = params.toString();
  const res = await fetch(`/admin/api/appointments${query ? `?${query}` : ""}`, {
    headers: { Accept: "application/json" },
  });
  if (res.status === 401) {
    window.location.href = "/admin/login";
    return;
  }
  if (!res.ok) {
    throw new Error("Could not load appointments list.");
  }
  const data = await res.json();
  if (Array.isArray(data.doctors)) {
    populateDoctorFilter(data.doctors);
  }
  renderAllAppointments(Array.isArray(data.appointments) ? data.appointments : []);
}

async function loadDashboard() {
  try {
    const meRes = await fetch("/api/auth/me");
    const meData = await meRes.json().catch(() => ({}));
    if (adminEmailEl && meData.user?.email) {
      adminEmailEl.textContent = meData.user.email;
    }

    await Promise.all([fetchTodayData(), fetchAllAppointments()]);
  } catch (err) {
    setFeedback(err.message || "Failed to load admin dashboard.", true);
  }
}

async function handleStatusButtonClick(event) {
  const btn = event.target.closest("[data-appt-id][data-next-status]");
  if (!btn) return;

  const id = btn.dataset.apptId;
  const nextStatus = btn.dataset.nextStatus;
  if (!id || !nextStatus) return;

  setFeedback("");
  btn.disabled = true;

  try {
    const res = await fetch(`/admin/api/appointments/${encodeURIComponent(id)}/status`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ status: nextStatus }),
    });

    if (res.status === 401) {
      window.location.href = "/admin/login";
      return;
    }

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback(payload.error || "Failed to update appointment status.", true);
      btn.disabled = false;
      return;
    }

    setFeedback(`Appointment ${id} marked as ${nextStatus}.`);
    await Promise.all([fetchTodayData(), fetchAllAppointments()]);
  } catch {
    setFeedback("Network error while updating appointment status.", true);
    btn.disabled = false;
  }
}

if (todayGroupsEl) todayGroupsEl.addEventListener("click", handleStatusButtonClick);
if (allBodyEl) allBodyEl.addEventListener("click", handleStatusButtonClick);

let searchTimer = null;
if (filterSearchEl) {
  filterSearchEl.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      fetchAllAppointments().catch((err) => setFeedback(err.message, true));
    }, 180);
  });
}

[filterDateEl, filterDoctorEl, filterStatusEl].forEach((control) => {
  if (!control) return;
  control.addEventListener("change", () => {
    fetchAllAppointments().catch((err) => setFeedback(err.message, true));
  });
});

if (clearFiltersBtn) {
  clearFiltersBtn.addEventListener("click", () => {
    if (filterSearchEl) filterSearchEl.value = "";
    if (filterDateEl) filterDateEl.value = "";
    if (filterDoctorEl) filterDoctorEl.value = "";
    if (filterStatusEl) filterStatusEl.value = "";
    fetchAllAppointments().catch((err) => setFeedback(err.message, true));
  });
}

if (refreshBtn) {
  refreshBtn.addEventListener("click", () => {
    setFeedback("");
    loadDashboard();
  });
}

loadDashboard();
