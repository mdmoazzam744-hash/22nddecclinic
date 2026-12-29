const crypto = require("crypto");

const SESSION_COOKIE_NAME = "lakeside_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getSessionSecret() {
  return (
    String(process.env.SESSION_SECRET || "").trim() ||
    String(process.env.ADMIN_PASSWORD || "").trim() ||
    "lakeside-medical-default-session-secret"
  );
}

function signPayload(payloadB64) {
  return crypto
    .createHmac("sha256", getSessionSecret())
    .update(payloadB64)
    .digest("base64url");
}

function createSessionToken(user) {
  const payload = {
    uid: user.id,
    email: user.email,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64);

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    );
    if (!parsed || !parsed.uid || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return cookies;
  cookieHeader.split(";").forEach((part) => {
    const eqIndex = part.indexOf("=");
    if (eqIndex === -1) return;
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  });
  return cookies;
}

function setSessionCookie(res, user) {
  const token = createSessionToken(user);
  const isSecure = Boolean(process.env.VERCEL || process.env.NODE_ENV === "production");
  const cookieParts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ];
  if (isSecure) {
    cookieParts.push("Secure");
  }
  res.setHeader("Set-Cookie", cookieParts.join("; "));
}

function clearSessionCookie(res) {
  const isSecure = Boolean(process.env.VERCEL || process.env.NODE_ENV === "production");
  const cookieParts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isSecure) {
    cookieParts.push("Secure");
  }
  res.setHeader("Set-Cookie", cookieParts.join("; "));
}

/**
 * Resolve the current authenticated user from the signed HttpOnly cookie
 * and verify their latest record/role directly from the server database.
 */
function getAuthenticatedUser(req, db) {
  const cookies = parseCookies(req.headers?.cookie || "");
  const token = cookies[SESSION_COOKIE_NAME];
  const decoded = verifySessionToken(token);
  if (!decoded) return null;

  const user = db.findUserById(decoded.uid);
  if (!user) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role || "patient",
  };
}

/**
 * Express middleware that allows ONLY authenticated users with role === "admin".
 * Used on every /admin page and every /admin API action.
 */
function createRequireAdmin(db) {
  return function requireAdmin(req, res, next) {
    const user = getAuthenticatedUser(req, db);
    const isApiRequest =
      req.originalUrl.startsWith("/admin/api/") ||
      req.path.startsWith("/api/") ||
      (req.headers.accept || "").includes("application/json");

    if (!user) {
      if (isApiRequest) {
        return res.status(401).json({
          error: "Admin authentication required. Please log in as an administrator.",
        });
      }
      return res.redirect("/admin/login");
    }

    if (user.role !== "admin") {
      if (isApiRequest) {
        return res.status(403).json({
          error: "Forbidden: admin role required.",
        });
      }
      return res
        .status(403)
        .type("text/html; charset=utf-8")
        .send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Access Denied | Lakeside Medical Admin</title>
  <link rel="stylesheet" href="/styles.css?v=11" />
</head>
<body class="page-subpage">
  <main class="portal-main">
    <div class="container auth-container">
      <section class="auth-card booking-confirmation">
        <h1 class="confirm-title">403 &mdash; Admin Access Only</h1>
        <p class="confirm-subtitle">
          Your account (<strong>${String(user.email).replace(/</g, "&lt;")}</strong>) has role <strong>${String(user.role).replace(/</g, "&lt;")}</strong> and cannot access the Admin dashboard.
        </p>
        <div class="confirm-actions result-actions">
          <a href="/" class="btn btn-secondary">Back to Home</a>
          <a href="/admin/login" class="btn btn-primary">Switch to Admin Login</a>
        </div>
      </section>
    </div>
  </main>
</body>
</html>`);
    }

    req.authUser = user;
    return next();
  };
}

module.exports = {
  SESSION_COOKIE_NAME,
  createSessionToken,
  verifySessionToken,
  setSessionCookie,
  clearSessionCookie,
  getAuthenticatedUser,
  createRequireAdmin,
};
