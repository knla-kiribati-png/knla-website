/**
 * KNLA ARCHIVES – SETUP, SETTINGS, STATUS, SYNC CHECK, BACKUPS
 * ------------------------------------------------------------
 * Run setup() ONCE from the Apps Script editor (select "setup" in
 * the function list → Run) after filling in the Script Properties.
 * It creates the private tabs, the Drive folders and the daily
 * maintenance trigger. It is safe to run again.
 *
 * SCRIPT PROPERTIES (Project Settings → Script properties)
 *   OAUTH_CLIENT_ID   Web OAuth client ID from Google Cloud (not secret)
 *   ALLOWED_DOMAIN    moe.gov.ki
 *   ADMIN_EMAILS      first admin(s), e.g. tnabuange@moe.gov.ki
 *   ROOT_FOLDER_ID    ID of the "KNLA Archives" folder in the Shared Drive
 *   GCP_PROJECT_ID    Google Cloud project ID (for reference/OCR later)
 *   MAX_UPLOAD_MB     optional, default 20
 *   ISLANDS / CATEGORIES   optional, comma-separated lists
 *   DB_SPREADSHEET_ID optional, only if the database tabs live in another Sheet
 *
 * No passwords, client secrets or refresh tokens are stored anywhere:
 * the script runs with the owner's Google authorisation, and staff
 * identity is checked from Google-signed ID tokens.
 */

var EDITABLE_SETTINGS = ["OAUTH_CLIENT_ID", "ALLOWED_DOMAIN", "ROOT_FOLDER_ID", "GCP_PROJECT_ID", "MAX_UPLOAD_MB", "ISLANDS", "CATEGORIES"];

function setup() {
  var ss = Db.spreadsheet();
  Object.keys(TABLES).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var want = TABLES[name];
    var lastCol = Math.max(sh.getLastColumn(), 1);
    var have = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); }).filter(String);
    // Add any missing columns at the end (never removes or reorders existing ones)
    var missing = want.filter(function (h) { return have.indexOf(h) === -1; });
    if (missing.length) sh.getRange(1, have.length + 1, 1, missing.length).setValues([missing]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight("bold");
    if (name !== "Archives" && name !== "Membership") {
      var p = sh.protect().setDescription("KNLA system table – edited by the portal only");
      p.setWarningOnly(true);
    }
  });

  if (setting_("ROOT_FOLDER_ID", "")) {
    var root = Storage.rootFolder();
    Storage.child(root, "Records");
    Storage.child(root, "_Backups");
  } else {
    console.warn("ROOT_FOLDER_ID not set yet – Drive folders not created.");
  }

  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "dailyMaintenance") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("dailyMaintenance").timeBased().everyDays(1).atHour(2).inTimezone("Pacific/Tarawa").create();

  Db.syncLog("setup", "OK", 1, "Tabs, folders and daily trigger ready");
  console.log("Setup complete.");
}

/** Runs every night at about 2 am Tarawa time. */
function dailyMaintenance() {
  try { Admin.runBackup(null); } catch (e) { console.error(e); }
  try { Admin.runSyncCheck(null); } catch (e) { console.error(e); }
}

var Admin = (function () {

  function status(user) {
    var p = props_().getProperties();
    var checks = {};

    checks.database = tryCheck_(function () {
      var ss = Db.spreadsheet();
      return { ok: true, detail: ss.getName() + " (" + Db.listRecords().length + " records)" };
    });
    checks.drive = tryCheck_(function () {
      var root = Storage.rootFolder();
      var access = root.getSharingAccess();
      var publicLink = access === DriveApp.Access.ANYONE || access === DriveApp.Access.ANYONE_WITH_LINK;
      return { ok: !publicLink, detail: root.getName() + (publicLink ? " – WARNING: folder is shared publicly by link" : " – private") };
    });
    checks.signIn = tryCheck_(function () {
      var res = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=x", { muteHttpExceptions: true });
      var configured = !!p.OAUTH_CLIENT_ID;
      return { ok: configured && res.getResponseCode() < 500,
               detail: configured ? "Google sign-in reachable; client ID set" : "OAUTH_CLIENT_ID not set" };
    });

    var docs = Db.listDocuments();
    var byCategory = {}, total = 0, pendingOcr = 0;
    docs.forEach(function (d) {
      var n = Number(d.SizeBytes) || 0; total += n;
      var c = d.Category || "Uncategorised";
      byCategory[c] = byCategory[c] || { files: 0, bytes: 0 };
      byCategory[c].files++; byCategory[c].bytes += n;
      if (d.OcrStatus === "Pending") pendingOcr++;
    });

    var sync = Db.recent("SyncLog", 50);
    var lastCheck = sync.filter(function (r) { return r.Type === "sync-check"; })[0] || null;
    var lastBackup = sync.filter(function (r) { return r.Type === "backup"; })[0] || null;
    var failures = sync.filter(function (r) { return ["FAIL", "MISSING", "ROLLBACK", "ISSUES"].indexOf(r.Status) !== -1; }).slice(0, 10);

    var settings = {};
    EDITABLE_SETTINGS.forEach(function (k) { settings[k] = p[k] || ""; });

    return {
      settings: settings,
      adminEmails: (p.ADMIN_EMAILS || "").split(/[\s,;]+/).filter(String),
      deployment: { scriptId: ScriptApp.getScriptId(), timezone: Session.getScriptTimeZone(), owner: Session.getEffectiveUser().getEmail() },
      checks: checks,
      storage: { files: docs.length, bytes: total, byCategory: byCategory, ownerDriveUsedBytes: safe_(function () { return DriveApp.getStorageUsed(); }) },
      ocr: { pending: pendingOcr, provider: "Not connected (Phase 2: Google Cloud Document AI)" },
      sync: { lastCheck: lastCheck, recentProblems: failures.map(function (r) { delete r._row; return r; }) },
      backup: { last: lastBackup, schedule: "Daily, about 2:00 am Tarawa time" }
    };
  }

  function saveSettings(input, user) {
    var changed = [];
    EDITABLE_SETTINGS.forEach(function (k) {
      if (!input.hasOwnProperty(k)) return;
      var v = String(input[k] == null ? "" : input[k]).trim();
      if (k === "ALLOWED_DOMAIN" && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v)) throw httpError_(400, "Invalid domain.");
      if (k === "MAX_UPLOAD_MB" && v && !(Number(v) > 0 && Number(v) <= 35)) throw httpError_(400, "Max upload must be 1–35 MB.");
      if (k === "ROOT_FOLDER_ID" && v) {
        try { DriveApp.getFolderById(v).getName(); } catch (e) { throw httpError_(400, "The script cannot open that Drive folder ID."); }
      }
      if (k === "OAUTH_CLIENT_ID" && v && !/\.apps\.googleusercontent\.com$/.test(v)) throw httpError_(400, "That does not look like an OAuth client ID.");
      if ((props_().getProperty(k) || "") !== v) { props_().setProperty(k, v); changed.push(k); }
    });
    Db.audit({ Email: user.email, Role: user.role, Action: "settings", Detail: changed.join(", ") || "no change", Result: "OK" });
    return status(user);
  }

  /** Checks every Documents row against Drive, and finds Drive files with no database row. */
  function runSyncCheck(user) {
    var started = Date.now();
    var issues = [];
    var docs = Db.listDocuments();
    var known = {};
    docs.forEach(function (d) {
      known[d.FileId] = true;
      if (Date.now() - started > 4 * 60 * 1000) return; // stay inside the 6-minute limit
      try {
        var f = DriveApp.getFileById(d.FileId);
        if (f.isTrashed()) issues.push("Missing (in trash): " + d.RefNo + " / " + d.FileName);
        var a = f.getSharingAccess();
        if (a === DriveApp.Access.ANYONE || a === DriveApp.Access.ANYONE_WITH_LINK) {
          Storage.assertNotPublic(f);
          issues.push("Public link removed: " + d.RefNo + " / " + d.FileName);
        }
      } catch (e) {
        issues.push("Cannot open: " + d.RefNo + " / " + d.FileName + " (" + e.message + ")");
      }
    });

    var orphans = 0;
    try {
      var stack = [Storage.child(Storage.rootFolder(), "Records")];
      while (stack.length && Date.now() - started < 5 * 60 * 1000) {
        var folder = stack.pop();
        var files = folder.getFiles();
        while (files.hasNext()) {
          var file = files.next();
          if (!known[file.getId()]) { orphans++; if (orphans <= 20) issues.push("Not in database: " + file.getName()); }
        }
        var subs = folder.getFolders();
        while (subs.hasNext()) stack.push(subs.next());
      }
    } catch (e) { issues.push("Folder scan failed: " + e.message); }

    var summary = docs.length + " documents checked, " + orphans + " unlinked files, " + issues.length + " issue(s)";
    Db.syncLog("sync-check", issues.length ? "ISSUES" : "OK", 1, summary + (issues.length ? "\n" + issues.slice(0, 30).join("\n") : ""));
    if (user) Db.audit({ Email: user.email, Role: user.role, Action: "sync-check", Detail: summary, Result: "OK" });
    return { summary: summary, issues: issues.slice(0, 100) };
  }

  /** Copies the database spreadsheet into _Backups and keeps the newest 14. */
  function runBackup(user) {
    var backups = Storage.child(Storage.rootFolder(), "_Backups");
    var ss = Db.spreadsheet();
    var name = "KNLA database backup " + Utilities.formatDate(new Date(), "Pacific/Tarawa", "yyyy-MM-dd HHmm");
    var copy = withRetry_("backup copy", function () { return DriveApp.getFileById(ss.getId()).makeCopy(name, backups); });

    var all = [], it = backups.getFiles();
    while (it.hasNext()) { var f = it.next(); if (f.getName().indexOf("KNLA database backup") === 0) all.push(f); }
    all.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
    all.slice(14).forEach(function (f) { try { f.setTrashed(true); } catch (e) { /* ignore */ } });

    Db.syncLog("backup", "OK", 1, name + " (" + Math.min(all.length, 14) + " kept)");
    if (user) Db.audit({ Email: user.email, Role: user.role, Action: "backup", Detail: name, Result: "OK" });
    return { name: name, fileId: copy.getId() };
  }

  function tryCheck_(fn) { try { return fn(); } catch (e) { return { ok: false, detail: String(e.message || e) }; } }
  function safe_(fn) { try { return fn(); } catch (e) { return null; } }

  return { status: status, saveSettings: saveSettings, runSyncCheck: runSyncCheck, runBackup: runBackup };
})();
