/**
 * KNLA ARCHIVES – STAFF API (sign-in, roles, actions)
 * ------------------------------------------------------------
 * The staff portal (archives/staff/ on the website) sends every
 * request here as a POST with the staff member's Google ID token.
 * Nothing is trusted from the browser: the token is checked with
 * Google on the server, the e-mail must belong to the allowed
 * Workspace domain, and the person must be an Active row in the
 * Staff tab (or listed in the ADMIN_EMAILS script property).
 *
 * ROLES
 *   Viewer    – search records, preview non-confidential documents
 *   Archivist – everything a Viewer can, plus: preview confidential
 *               documents, upload, edit records, download, print
 *   Admin     – everything, plus: staff access, audit log, settings,
 *               sync check, backups
 */

var ROLES = ["Viewer", "Archivist", "Admin"];

var PERMISSIONS = {
  "whoami":         "Viewer",
  "options":        "Viewer",
  "records.search": "Viewer",
  "records.get":    "Viewer",
  "file.preview":   "Viewer",     // confidential files need Archivist (checked inside)
  "file.download":  "Archivist",
  "file.print":     "Archivist",
  "records.save":   "Archivist",
  "file.upload":    "Archivist",
  "file.remove":    "Admin",
  "staff.list":     "Admin",
  "staff.save":     "Admin",
  "audit.list":     "Admin",
  "admin.status":   "Admin",
  "admin.settings": "Admin",
  "admin.sync":     "Admin",
  "admin.backup":   "Admin"
};

function roleAtLeast_(role, needed) {
  return ROLES.indexOf(role) >= ROLES.indexOf(needed) && ROLES.indexOf(role) !== -1;
}

function props_() { return PropertiesService.getScriptProperties(); }

function setting_(key, fallback) {
  var v = props_().getProperty(key);
  return v === null || v === "" ? fallback : v;
}

// ------------------------------------------------------------------
// Entry point
// ------------------------------------------------------------------

function doPost(e) {
  var req = {}, user = null, action = "";
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    action = String(req.action || "");
    // Public form (no sign-in): library membership application
    if (action === "membership.apply") return reply_(handleMembershipApply_(req));
    if (!PERMISSIONS[action]) return reply_({ ok: false, error: "Unknown action" });

    user = authenticate_(req.idToken);
    if (!roleAtLeast_(user.role, PERMISSIONS[action])) {
      Db.audit({ Email: user.email, Role: user.role, Action: action, Detail: "Not permitted", Result: "DENIED" });
      return reply_({ ok: false, error: "Your role (" + user.role + ") cannot do this.", code: 403 });
    }

    var data = ACTIONS[action](req, user);
    return reply_({ ok: true, data: data });
  } catch (err) {
    var code = err && err.code || 500;
    if (code === 500) console.error(action, err);
    if (user && code !== 401) {
      Db.audit({ Email: user.email, Role: user.role, Action: action, RefNo: req.refNo || "", DocID: req.docId || "",
                 Detail: String(err.message || err).slice(0, 500), Result: "ERROR" });
    }
    return reply_({ ok: false, error: String(err.message || err), code: code });
  }
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function httpError_(code, msg) { var e = new Error(msg); e.code = code; return e; }

// ------------------------------------------------------------------
// Authentication (Google Workspace sign-in)
// ------------------------------------------------------------------

function authenticate_(idToken) {
  if (!idToken) throw httpError_(401, "Please sign in.");
  var clientId = setting_("OAUTH_CLIENT_ID", "");
  var domain = setting_("ALLOWED_DOMAIN", "moe.gov.ki").toLowerCase();
  if (!clientId) throw httpError_(500, "OAUTH_CLIENT_ID is not set in Script Properties.");

  // Cache verified tokens (keyed by hash, never the token itself)
  var cache = CacheService.getScriptCache();
  var key = "tok:" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken));
  var info = null, cached = cache.get(key);
  if (cached) {
    info = JSON.parse(cached);
  } else {
    var res = withRetry_("verify token", function () {
      return UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken), { muteHttpExceptions: true });
    }, 3);
    if (res.getResponseCode() !== 200) throw httpError_(401, "Your sign-in has expired. Please sign in again.");
    info = JSON.parse(res.getContentText());
    var now = Math.floor(Date.now() / 1000);
    if (info.aud !== clientId) throw httpError_(401, "Sign-in was not issued for this website.");
    if (["accounts.google.com", "https://accounts.google.com"].indexOf(info.iss) === -1) throw httpError_(401, "Invalid sign-in issuer.");
    if (Number(info.exp) <= now) throw httpError_(401, "Your sign-in has expired. Please sign in again.");
    if (String(info.email_verified) !== "true") throw httpError_(401, "Google account e-mail is not verified.");
    var ttl = Math.min(3000, Number(info.exp) - now - 30);
    if (ttl > 30) cache.put(key, JSON.stringify({ email: info.email, hd: info.hd, name: info.name, exp: info.exp }), ttl);
  }

  var email = String(info.email || "").toLowerCase();
  if (String(info.hd || "").toLowerCase() !== domain || email.slice(-(domain.length + 1)) !== "@" + domain) {
    throw httpError_(403, "Only @" + domain + " staff accounts can use the Archives staff portal.");
  }

  var admins = setting_("ADMIN_EMAILS", "").toLowerCase().split(/[\s,;]+/).filter(String);
  var staff = Db.getStaff(email);
  var role = null, name = info.name || email;
  if (admins.indexOf(email) !== -1) role = "Admin";
  else if (staff && String(staff.Active).toLowerCase() === "yes" && ROLES.indexOf(staff.Role) !== -1) role = staff.Role;
  if (staff && staff.Name) name = staff.Name;

  if (!role) {
    Db.audit({ Email: email, Role: "", Action: "sign-in", Detail: "Not on the approved staff list", Result: "DENIED" });
    throw httpError_(403, "Your account (" + email + ") is not approved for the Archives staff portal. Ask the KNLA administrator to add you.");
  }
  return { email: email, name: name, role: role };
}

// ------------------------------------------------------------------
// Actions
// ------------------------------------------------------------------

var ACTIONS = {

  "whoami": function (req, user) {
    var s = Db.getStaff(user.email);
    if (s) Db.saveStaff({ Email: s.Email, LastLogin: new Date() });
    Db.audit({ Email: user.email, Role: user.role, Action: "sign-in", Result: "OK" });
    return user;
  },

  "options": function () {
    return {
      islands: splitList_(setting_("ISLANDS", DEFAULT_ISLANDS)),
      categories: splitList_(setting_("CATEGORIES", DEFAULT_CATEGORIES)),
      maxUploadMb: Number(setting_("MAX_UPLOAD_MB", "20"))
    };
  },

  "records.search": function (req, user) {
    var q = String(req.q || "").toLowerCase().split(/\s+/).filter(String);
    var f = req.filters || {};
    var docs = Db.listDocuments();
    var docsByRef = {};
    docs.forEach(function (d) {
      var k = String(d.RefNo).toLowerCase();
      (docsByRef[k] = docsByRef[k] || []).push(d);
    });

    var hits = Db.listRecords().filter(function (r) {
      if (f.island && String(r.Island) !== f.island) return false;
      if (f.year && String(r.Year) !== String(f.year)) return false;
      if (f.category && String(r.Category) !== f.category) return false;
      if (f.access && String(r.Access) !== f.access) return false;
      if (!q.length) return true;
      var rd = docsByRef[String(r.RefNo).toLowerCase()] || [];
      // Database fields first, then any OCR text from the record's documents
      var hay = [r.RefNo, r.Title, r.Creator, r.DateRange, r.Series, r.Description, r.Year, r.Island, r.Category]
        .concat(rd.map(function (d) { return d.OriginalName + " " + (d.OcrText || ""); })).join(" ").toLowerCase();
      return q.every(function (t) { return hay.indexOf(t) !== -1; });
    });

    Db.audit({ Email: user.email, Role: user.role, Action: "search", Detail: JSON.stringify({ q: req.q || "", filters: f }).slice(0, 300), Result: "OK" });
    return hits.slice(0, 500).map(function (r) {
      return publicRecord_(r, (docsByRef[String(r.RefNo).toLowerCase()] || []).length);
    });
  },

  "records.get": function (req, user) {
    var r = Db.getRecord(req.refNo);
    if (!r) throw httpError_(404, "Record not found: " + req.refNo);
    var canConf = roleAtLeast_(user.role, "Archivist");
    var docs = Db.listDocuments(r.RefNo).map(function (d) {
      return {
        docId: d.DocID, name: d.OriginalName || d.FileName, mimeType: d.MimeType, sizeBytes: Number(d.SizeBytes) || 0,
        confidential: isYes_(d.Confidential), uploadedBy: d.UploadedBy, uploadedAt: d.UploadedAt,
        ocrStatus: d.OcrStatus || "", locked: isYes_(d.Confidential) && !canConf
      };
    });
    Db.audit({ Email: user.email, Role: user.role, Action: "view-record", RefNo: r.RefNo, Result: "OK" });
    var out = publicRecord_(r, docs.length);
    out.documents = docs;
    out.updatedBy = r._UpdatedBy || "";
    out.updatedAt = r._UpdatedAt || "";
    return out;
  },

  "records.save": function (req, user) {
    var r = req.record || {};
    var refNo = String(r.RefNo || "").trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9\/\-_. ]{1,60}$/.test(refNo)) throw httpError_(400, "Reference number is missing or has invalid characters.");
    if (!String(r.Title || "").trim()) throw httpError_(400, "Title is required.");
    if (["Open", "Restricted"].indexOf(r.Access) === -1) throw httpError_(400, "Access must be Open or Restricted.");
    var existed = !!Db.getRecord(refNo);
    if (req.isNew && existed) throw httpError_(409, "A record with reference " + refNo + " already exists.");
    var clean = {};
    ["RefNo", "Title", "Creator", "DateRange", "Series", "Format", "Extent", "Access", "Description", "Year", "Island", "Category"]
      .forEach(function (k) { clean[k] = String(r[k] == null ? "" : r[k]).trim().slice(0, 5000); });
    clean.RefNo = refNo;
    var lock = LockService.getScriptLock(); lock.waitLock(30000);
    try { Db.saveRecord(clean, user.email); } finally { lock.releaseLock(); }
    Db.audit({ Email: user.email, Role: user.role, Action: existed ? "edit-record" : "create-record", RefNo: refNo, Result: "OK" });
    return ACTIONS["records.get"]({ refNo: refNo }, user);
  },

  "file.upload": function (req, user) { return Storage.upload(req, user); },

  "file.preview": function (req, user) { return Storage.fetchFile(req.docId, user, "preview"); },
  "file.download": function (req, user) { return Storage.fetchFile(req.docId, user, "download"); },
  "file.print": function (req, user) { return Storage.fetchFile(req.docId, user, "print"); },
  "file.remove": function (req, user) { return Storage.remove(req.docId, user, req.reason); },

  "staff.list": function () {
    return Db.listStaff().map(function (s) {
      return { email: s.Email, name: s.Name, role: s.Role, active: String(s.Active).toLowerCase() === "yes",
               addedBy: s.AddedBy, addedAt: s.AddedAt, lastLogin: s.LastLogin };
    });
  },

  "staff.save": function (req, user) {
    var s = req.staff || {};
    var email = String(s.email || "").trim().toLowerCase();
    var domain = setting_("ALLOWED_DOMAIN", "moe.gov.ki").toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email) || email.slice(-(domain.length + 1)) !== "@" + domain) {
      throw httpError_(400, "Use a valid @" + domain + " e-mail address.");
    }
    if (ROLES.indexOf(s.role) === -1) throw httpError_(400, "Role must be Viewer, Archivist or Admin.");
    if (email === user.email && (!s.active || s.role !== "Admin")) throw httpError_(400, "You cannot remove your own admin access.");
    var existing = Db.getStaff(email);
    Db.saveStaff({
      Email: email, Name: String(s.name || "").trim(), Role: s.role, Active: s.active ? "Yes" : "No",
      AddedBy: existing ? existing.AddedBy : user.email, AddedAt: existing ? existing.AddedAt : new Date()
    });
    Db.audit({ Email: user.email, Role: user.role, Action: existing ? "staff-update" : "staff-add",
               Detail: email + " → " + s.role + (s.active ? "" : " (inactive)"), Result: "OK" });
    return ACTIONS["staff.list"]();
  },

  "audit.list": function (req) {
    var rows = Db.recent("Audit", Math.min(Number(req.limit) || 300, 1000));
    var q = String(req.q || "").toLowerCase();
    if (q) rows = rows.filter(function (r) { return [r.Email, r.Action, r.RefNo, r.Detail, r.Result].join(" ").toLowerCase().indexOf(q) !== -1; });
    return rows.map(function (r) { delete r._row; return r; });
  },

  "admin.status": function (req, user) { return Admin.status(user); },
  "admin.settings": function (req, user) { return Admin.saveSettings(req.settings || {}, user); },
  "admin.sync": function (req, user) { return Admin.runSyncCheck(user); },
  "admin.backup": function (req, user) { return Admin.runBackup(user); }
};

function publicRecord_(r, docCount) {
  return {
    refNo: r.RefNo, title: r.Title, creator: r.Creator, dateRange: r.DateRange, series: r.Series, format: r.Format,
    extent: r.Extent, access: r.Access, description: r.Description, year: r.Year, island: r.Island,
    category: r.Category, docCount: docCount
  };
}

function isYes_(v) { return ["yes", "true", "y", "1"].indexOf(String(v).toLowerCase()) !== -1; }
function splitList_(s) { return String(s).split(/\s*[,\n]\s*/).filter(String); }

var DEFAULT_ISLANDS = "Makin, Butaritari, Marakei, Abaiang, North Tarawa, South Tarawa, Maiana, Abemama, Kuria, Aranuka, " +
  "Nonouti, North Tabiteuea, South Tabiteuea, Beru, Nikunau, Onotoa, Tamana, Arorae, Banaba, Kiritimati, Tabuaeran, " +
  "Teraina, Kanton, National / Multiple";
var DEFAULT_CATEGORIES = "Land Minutes, Lands Court Records, Native Lands Commission, Government Records, Island Council Records, " +
  "Correspondence, Maps and Plans, Photographs, Reports, Other";
