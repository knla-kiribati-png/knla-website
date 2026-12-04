/**
 * KNLA ARCHIVES – DATA LAYER (Db)
 * ------------------------------------------------------------
 * Every read/write of archival metadata goes through this file.
 * Today the tables live in private tabs of the "KNLA Catalogue"
 * Google Sheet. To move to PostgreSQL / Cloud SQL later, re-write
 * only the functions in this file (same names, same inputs and
 * outputs) – nothing else in the system needs to change.
 *
 * TABLES (tab name → columns)
 *   Archives   – archival records (also shown publicly, minus "_" columns)
 *   Documents  – one row per stored file (PRIVATE – never public)
 *   Staff      – who may sign in and their role (PRIVATE)
 *   Audit      – who did what, when (PRIVATE, append-only)
 *   SyncLog    – Drive sync checks, retries, backups (PRIVATE, append-only)
 *   Membership – online library membership applications (PRIVATE – personal data)
 */

var TABLES = {
  Archives: ["RefNo", "Title", "Creator", "DateRange", "Series", "Format", "Extent", "Access",
             "Description", "Year", "Island", "Category", "_UpdatedBy", "_UpdatedAt"],
  Documents: ["DocID", "RefNo", "FileId", "FileName", "OriginalName", "MimeType", "SizeBytes", "MD5",
              "Year", "Island", "Category", "Confidential", "FolderPath", "UploadedBy", "UploadedAt",
              "Status", "OcrStatus", "OcrText"],
  Staff: ["Email", "Name", "Role", "Active", "AddedBy", "AddedAt", "LastLogin"],
  Audit: ["Timestamp", "Email", "Role", "Action", "RefNo", "DocID", "Detail", "Result"],
  SyncLog: ["Timestamp", "Type", "Status", "Attempts", "Detail"],
  Membership: ["AppID", "SubmittedAt", "Status", "FirstName", "Surname", "Category", "Fee", "Gender", "GuardianName",
               "HomeAddress", "WorkAddress", "SchoolAddress", "Email", "Mobile", "OfficialPhone", "SchoolPhone",
               "FirstTime", "PreviousYear", "UnreturnedBooks", "AgreedRules", "BringsBirthCertificate", "PrintedName",
               "IdentificationNo", "AmountPaid", "ReceiptNo_RR", "PaidDate", "StaffName", "Notes"]
};

var Db = (function () {

  function ss_() {
    var id = PropertiesService.getScriptProperties().getProperty("DB_SPREADSHEET_ID");
    return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  }

  function sheet_(name) {
    var sh = ss_().getSheetByName(name);
    if (!sh) throw new Error("Missing tab '" + name + "'. Run setup() from the Apps Script editor.");
    return sh;
  }

  /** Read a whole tab as objects. Each object gets a hidden _row (sheet row number). */
  function readAll_(name) {
    var sh = sheet_(name);
    var values = sh.getDataRange().getValues();
    if (values.length < 2) return [];
    var headers = values[0].map(function (h) { return String(h).trim(); });
    var out = [];
    for (var i = 1; i < values.length; i++) {
      var r = values[i];
      if (!r.some(function (c) { return String(c).trim() !== ""; })) continue;
      var o = { _row: i + 1 };
      headers.forEach(function (h, j) {
        var v = r[j];
        o[h] = v instanceof Date ? v.toISOString() : v;
      });
      out.push(o);
    }
    return out;
  }

  function headers_(name) {
    var sh = sheet_(name);
    return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  }

  function toRow_(name, obj) {
    return headers_(name).map(function (h) { return obj[h] === undefined ? "" : obj[h]; });
  }

  function append_(name, obj) {
    return withRetry_("append " + name, function () {
      sheet_(name).appendRow(toRow_(name, obj));
    });
  }

  function update_(name, rowNum, obj) {
    var hs = headers_(name);
    return withRetry_("update " + name, function () {
      var sh = sheet_(name);
      var current = sh.getRange(rowNum, 1, 1, hs.length).getValues()[0];
      var next = hs.map(function (h, i) { return obj.hasOwnProperty(h) ? obj[h] : current[i]; });
      sh.getRange(rowNum, 1, 1, hs.length).setValues([next]);
    });
  }

  function norm_(s) { return String(s == null ? "" : s).trim(); }
  function lc_(s) { return norm_(s).toLowerCase(); }

  // ---------------- Records ----------------

  function listRecords() { return readAll_("Archives"); }

  function getRecord(refNo) {
    var key = lc_(refNo);
    return listRecords().filter(function (r) { return lc_(r.RefNo) === key; })[0] || null;
  }

  function saveRecord(rec, actorEmail) {
    var existing = getRecord(rec.RefNo);
    rec._UpdatedBy = actorEmail;
    rec._UpdatedAt = new Date();
    if (existing) update_("Archives", existing._row, rec); else append_("Archives", rec);
    try { CacheService.getScriptCache().remove("table:Archives"); } catch (e) { /* ignore */ }
    return getRecord(rec.RefNo);
  }

  // ---------------- Documents ----------------

  function listDocuments(refNo) {
    var all = readAll_("Documents").filter(function (d) { return d.Status !== "Deleted"; });
    if (refNo === undefined) return all;
    var key = lc_(refNo);
    return all.filter(function (d) { return lc_(d.RefNo) === key; });
  }

  function getDocument(docId) {
    return readAll_("Documents").filter(function (d) { return norm_(d.DocID) === norm_(docId); })[0] || null;
  }

  function findDocumentByHash(md5) {
    return listDocuments().filter(function (d) { return norm_(d.MD5) === norm_(md5); })[0] || null;
  }

  function insertDocument(doc) { append_("Documents", doc); return doc; }

  function updateDocument(docId, changes) {
    var d = getDocument(docId);
    if (!d) throw new Error("Document not found: " + docId);
    update_("Documents", d._row, changes);
  }

  // ---------------- Staff ----------------

  function listStaff() { return readAll_("Staff"); }

  function getStaff(email) {
    var key = lc_(email);
    return listStaff().filter(function (s) { return lc_(s.Email) === key; })[0] || null;
  }

  function saveStaff(s) {
    var existing = getStaff(s.Email);
    if (existing) update_("Staff", existing._row, s); else append_("Staff", s);
  }

  // ---------------- Membership ----------------

  function insertMembership(m) { append_("Membership", m); return m; }

  // ---------------- Logs ----------------

  function audit(entry) {
    entry.Timestamp = new Date();
    try { append_("Audit", entry); } catch (e) { console.error("Audit write failed", e); }
  }

  function syncLog(type, status, attempts, detail) {
    try {
      append_("SyncLog", { Timestamp: new Date(), Type: type, Status: status, Attempts: attempts || 1, Detail: String(detail || "").slice(0, 2000) });
    } catch (e) { console.error("SyncLog write failed", e); }
  }

  function recent(name, limit) {
    var rows = readAll_(name);
    return rows.slice(Math.max(0, rows.length - (limit || 200))).reverse();
  }

  return {
    listRecords: listRecords, getRecord: getRecord, saveRecord: saveRecord,
    listDocuments: listDocuments, getDocument: getDocument, findDocumentByHash: findDocumentByHash,
    insertDocument: insertDocument, updateDocument: updateDocument,
    listStaff: listStaff, getStaff: getStaff, saveStaff: saveStaff,
    insertMembership: insertMembership,
    audit: audit, syncLog: syncLog, recent: recent,
    spreadsheet: ss_
  };
})();

/**
 * Run fn, retrying with exponential back-off on temporary Google errors.
 * Failures after the last attempt are written to SyncLog and re-thrown.
 */
function withRetry_(label, fn, maxAttempts) {
  maxAttempts = maxAttempts || 4;
  var lastErr;
  for (var attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return fn();
    } catch (err) {
      lastErr = err;
      var msg = String(err && err.message || err);
      var temporary = /timed out|Service invoked too many times|Rate Limit|Internal error|backend error|try again|Service unavailable|Exceeded maximum execution/i.test(msg);
      if (!temporary || attempt === maxAttempts) break;
      Utilities.sleep(Math.min(8000, 500 * Math.pow(2, attempt)) + Math.floor(Math.random() * 300));
    }
  }
  if (label.indexOf("SyncLog") === -1) {
    try { Db.syncLog("error", "FAIL", maxAttempts, label + ": " + (lastErr && lastErr.message)); } catch (e) { /* ignore */ }
  }
  throw lastErr;
}
