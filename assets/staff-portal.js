// KNLA Archives Staff Portal
// Signs staff in with Google (moe.gov.ki), then talks to the Apps Script
// staff API. The browser never holds Drive links, API secrets or refresh
// tokens: only the short-lived Google ID token (about 1 hour), kept in this
// tab's sessionStorage and sent with each request for checking on the server.

(function () {
  "use strict";

  var CFG = window.KNLA_CONFIG || {};
  var API = CFG.STAFF_API_URL || CFG.API_URL || "";
  var CLIENT_ID = CFG.GOOGLE_CLIENT_ID || "";
  var DOMAIN = CFG.WORKSPACE_DOMAIN || "moe.gov.ki";
  var ROLES = ["Viewer", "Archivist", "Admin"];
  var TOKEN_KEY = "knla_staff_token";

  var state = { token: null, user: null, options: { islands: [], categories: [], maxUploadMb: 20 }, records: [] };

  var $ = function (id) { return document.getElementById(id); };

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function fmtDate(v) {
    if (!v) return "";
    var d = new Date(v);
    return isNaN(d) ? esc(v) : d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + " GB";
    if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
    return Math.max(1, Math.round(n / 1024)) + " KB";
  }
  function can(role) { return state.user && ROLES.indexOf(state.user.role) >= ROLES.indexOf(role); }

  // ------------------------------------------------------------------
  // API
  // ------------------------------------------------------------------
  async function api(action, payload) {
    var body = Object.assign({ action: action, idToken: state.token }, payload || {});
    var res;
    try {
      // text/plain avoids a CORS pre-flight, which Apps Script does not answer
      res = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
    } catch (e) {
      throw new Error("Cannot reach the Archives server. Check the internet connection and try again.");
    }
    var out;
    try { out = await res.json(); } catch (e) { throw new Error("Unexpected reply from the server (" + res.status + ")."); }
    if (!out.ok) {
      if (out.code === 401) { signOut(out.error); }
      var err = new Error(out.error || "Request failed"); err.code = out.code; throw err;
    }
    return out.data;
  }

  // ------------------------------------------------------------------
  // Sign-in
  // ------------------------------------------------------------------
  function decodeJwt(t) {
    try {
      var p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(decodeURIComponent(atob(p).split("").map(function (c) {
        return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2);
      }).join("")));
    } catch (e) { return null; }
  }

  function showSignIn(msg) {
    $("app-view").hidden = true;
    $("who").hidden = true;
    $("signin-view").hidden = false;
    var m = $("signin-msg");
    m.hidden = !msg; m.textContent = msg || "";
  }

  function initGoogle() {
    if (!API || !CLIENT_ID) {
      showSignIn("The staff portal is not configured yet. An administrator must add STAFF_API_URL and GOOGLE_CLIENT_ID in assets/config.js.");
      return;
    }
    if (!window.google || !google.accounts || !google.accounts.id) { setTimeout(initGoogle, 200); return; }
    google.accounts.id.initialize({ client_id: CLIENT_ID, callback: onCredential, hd: DOMAIN, auto_select: true, ux_mode: "popup" });
    google.accounts.id.renderButton($("gsi-button"), { theme: "filled_blue", size: "large", text: "signin_with", shape: "pill" });
  }

  async function onCredential(resp) {
    var claims = decodeJwt(resp.credential);
    if (!claims || String(claims.hd || "").toLowerCase() !== DOMAIN) {
      showSignIn("Please use your @" + DOMAIN + " account.");
      return;
    }
    state.token = resp.credential;
    try { sessionStorage.setItem(TOKEN_KEY, resp.credential); } catch (e) { /* storage blocked */ }
    await startSession();
  }

  async function startSession() {
    try {
      state.user = await api("whoami");
      state.options = await api("options");
    } catch (e) {
      if (e.code !== 401) showSignIn(e.message);
      return;
    }
    $("who-name").textContent = state.user.name + " (" + state.user.email + ")";
    $("who-role").textContent = state.user.role;
    $("who").hidden = false;
    $("signin-view").hidden = true;
    $("app-view").hidden = false;
    buildTabs();
    fillOptions();
    searchRecords();
  }

  function signOut(msg) {
    state.token = null; state.user = null;
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    showSignIn(msg || "You have signed out.");
  }

  // ------------------------------------------------------------------
  // Tabs
  // ------------------------------------------------------------------
  var TABS = [
    { id: "records", label: "Records", role: "Viewer" },
    { id: "upload", label: "Upload", role: "Archivist" },
    { id: "audit", label: "Audit log", role: "Admin" },
    { id: "staff", label: "Staff access", role: "Admin" },
    { id: "settings", label: "Settings", role: "Admin" }
  ];

  function buildTabs() {
    $("tabs").innerHTML = TABS.filter(function (t) { return can(t.role); }).map(function (t, i) {
      return '<button type="button" role="tab" data-tab="' + t.id + '" aria-selected="' + (i === 0) + '">' + esc(t.label) + "</button>";
    }).join("");
    document.querySelectorAll("[data-min-role]").forEach(function (el) { el.hidden = !can(el.getAttribute("data-min-role")); });
    showTab("records");
  }

  function showTab(id) {
    document.querySelectorAll("#tabs [data-tab]").forEach(function (b) { b.setAttribute("aria-selected", String(b.getAttribute("data-tab") === id)); });
    document.querySelectorAll(".tab-panel").forEach(function (p) { p.hidden = p.getAttribute("data-panel") !== id; });
    if (id === "upload") loadRefList();
    if (id === "audit") loadAudit();
    if (id === "staff") loadStaff();
    if (id === "settings") loadSettings();
  }

  function fillOptions() {
    var isl = state.options.islands.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + "</option>"; }).join("");
    var cat = state.options.categories.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + "</option>"; }).join("");
    $("r-island").innerHTML = '<option value="">All islands</option>' + isl;
    $("r-category").innerHTML = '<option value="">All categories</option>' + cat;
    $("u-island").innerHTML = '<option value="">— choose —</option>' + isl;
    $("u-category").innerHTML = '<option value="">— choose —</option>' + cat;
    $("u-max").textContent = "Up to " + state.options.maxUploadMb + " MB per file.";
  }

  // ------------------------------------------------------------------
  // Records
  // ------------------------------------------------------------------
  async function searchRecords() {
    var list = $("r-results");
    list.innerHTML = '<div class="empty">Searching…</div>';
    try {
      state.records = await api("records.search", {
        q: $("r-q").value,
        filters: { island: $("r-island").value, category: $("r-category").value, year: $("r-year").value.trim(), access: $("r-access").value }
      });
    } catch (e) { list.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; return; }
    $("r-count").textContent = state.records.length + " record" + (state.records.length === 1 ? "" : "s") + (state.records.length === 500 ? " (first 500 shown – narrow your search)" : "");
    if (!state.records.length) { list.innerHTML = '<div class="empty">No records match.</div>'; return; }
    list.innerHTML = state.records.map(function (r) {
      var open = String(r.access).toLowerCase() === "open";
      return '<article class="result clickable" data-ref="' + esc(r.refNo) + '" tabindex="0">' +
        "<h3>" + esc(r.title) + "</h3>" +
        '<span class="badge ' + (open ? "ok" : "warn") + '">' + esc(r.access) + "</span>" +
        '<div class="meta">Ref. ' + esc(r.refNo) + [r.year, r.island, r.category].filter(Boolean).map(function (x) { return " · " + esc(x); }).join("") + "</div>" +
        '<div class="actions"><span class="meta">' + (r.docCount ? "📄 " + r.docCount + " document" + (r.docCount > 1 ? "s" : "") : "No documents yet") + "</span></div>" +
        "</article>";
    }).join("");
  }

  async function openRecord(refNo) {
    openDialog('<div class="empty">Loading…</div>');
    var r;
    try { r = await api("records.get", { refNo: refNo }); } catch (e) { openDialog(dlgError(e.message)); return; }
    var docs = r.documents.length ? r.documents.map(function (d) {
      var btns = d.locked
        ? '<span class="badge warn">Confidential – Archivist access needed</span>'
        : '<button class="btn-link" data-file="preview" data-doc="' + esc(d.docId) + '">Preview</button>' +
          (can("Archivist") ? ' <button class="btn-link" data-file="download" data-doc="' + esc(d.docId) + '">Download</button>' +
                              ' <button class="btn-link" data-file="print" data-doc="' + esc(d.docId) + '">Print</button>' : "") +
          (can("Admin") ? ' <button class="btn-link danger" data-remove="' + esc(d.docId) + '">Remove</button>' : "");
      return '<li class="doc"><div><strong>' + esc(d.name) + "</strong>" + (d.confidential ? ' <span class="badge warn">Confidential</span>' : "") +
        '<div class="meta">' + fmtSize(d.sizeBytes) + " · uploaded " + fmtDate(d.uploadedAt) + " by " + esc(d.uploadedBy) + "</div></div>" +
        '<div class="doc-actions">' + btns + "</div></li>";
    }).join("") : '<li class="empty">No documents linked to this record yet.</li>';

    var rows = [["Reference no.", r.refNo], ["Creator", r.creator], ["Date range", r.dateRange], ["Year", r.year], ["Island", r.island],
      ["Category", r.category], ["Series", r.series], ["Format", r.format], ["Extent", r.extent], ["Access", r.access]]
      .map(function (x) { return "<tr><th>" + x[0] + "</th><td>" + esc(x[1]) + "</td></tr>"; }).join("");

    openDialog(
      '<div class="dlg-head"><h2>' + esc(r.title) + '</h2><button class="dlg-x" data-close aria-label="Close">×</button></div>' +
      '<table class="kv">' + rows + "</table>" +
      (r.description ? '<p class="desc">' + esc(r.description) + "</p>" : "") +
      (r.updatedBy ? '<p class="hint">Last updated ' + fmtDate(r.updatedAt) + " by " + esc(r.updatedBy) + "</p>" : "") +
      "<h3>Documents</h3><ul class=\"docs\">" + docs + "</ul>" +
      '<div class="dlg-foot">' +
        (can("Archivist") ? '<button class="btn secondary" data-edit="' + esc(r.refNo) + '">Edit record</button> ' +
                            '<button class="btn secondary" data-upload-to="' + esc(r.refNo) + '">Upload to this record</button>' : "") +
        '<button class="btn" data-close>Close</button></div>');
    $("dlg").dataset.ref = r.refNo;
    $("dlg").dataset.record = JSON.stringify(r);
  }

  function editRecord(r) {
    var isNew = !r;
    r = r || { access: "Restricted" };
    var opt = function (list, val) {
      return '<option value=""></option>' + list.map(function (v) { return "<option" + (v === val ? " selected" : "") + ' value="' + esc(v) + '">' + esc(v) + "</option>"; }).join("");
    };
    openDialog(
      '<div class="dlg-head"><h2>' + (isNew ? "New archival record" : "Edit " + esc(r.refNo)) + '</h2><button class="dlg-x" data-close aria-label="Close">×</button></div>' +
      '<form id="rec-form" class="form-grid">' +
        '<label>Reference no. *<input name="RefNo" required value="' + esc(r.refNo) + '"' + (isNew ? "" : " readonly") + "></label>" +
        '<label>Access *<select name="Access"><option' + (r.access === "Open" ? " selected" : "") + ">Open</option><option" + (r.access !== "Open" ? " selected" : "") + ">Restricted</option></select></label>" +
        '<label class="wide">Title *<input name="Title" required value="' + esc(r.title) + '"></label>' +
        '<label>Creator<input name="Creator" value="' + esc(r.creator) + '"></label>' +
        '<label>Date range<input name="DateRange" value="' + esc(r.dateRange) + '" placeholder="e.g. 1950–1959"></label>' +
        '<label>Year<input name="Year" value="' + esc(r.year) + '" inputmode="numeric"></label>' +
        "<label>Island<select name=\"Island\">" + opt(state.options.islands, r.island) + "</select></label>" +
        "<label>Category<select name=\"Category\">" + opt(state.options.categories, r.category) + "</select></label>" +
        '<label>Series<input name="Series" value="' + esc(r.series) + '"></label>' +
        '<label>Format<input name="Format" value="' + esc(r.format) + '" placeholder="e.g. Paper files"></label>' +
        '<label>Extent<input name="Extent" value="' + esc(r.extent) + '" placeholder="e.g. 3 boxes"></label>' +
        '<label class="wide">Description<textarea name="Description" rows="4">' + esc(r.description) + "</textarea></label>" +
        '<p class="hint wide">Record details (not the documents) are shown on the public Archives search. Use Access = Restricted for records the public should request first.</p>' +
        '<p class="notice wide" id="rec-err" hidden></p>' +
        '<div class="dlg-foot wide"><button type="button" class="btn secondary" data-close>Cancel</button><button class="btn" type="submit">Save record</button></div>' +
      "</form>");
    $("rec-form").addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var fd = new FormData(ev.target), rec = {};
      fd.forEach(function (v, k) { rec[k] = v; });
      var btn = ev.target.querySelector("[type=submit]"); btn.disabled = true; btn.textContent = "Saving…";
      try {
        await api("records.save", { record: rec, isNew: isNew });
        await openRecord(rec.RefNo);
        searchRecords();
      } catch (e) {
        $("rec-err").hidden = false; $("rec-err").textContent = e.message;
        btn.disabled = false; btn.textContent = "Save record";
      }
    });
  }

  // ------------------------------------------------------------------
  // Files: preview / download / print
  // ------------------------------------------------------------------
  function b64ToBlob(b64, type) {
    var bin = atob(b64), len = bin.length, arr = new Uint8Array(len);
    for (var i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: type });
  }

  var lastUrl = null;
  function blobUrl(blob) { if (lastUrl) URL.revokeObjectURL(lastUrl); lastUrl = URL.createObjectURL(blob); return lastUrl; }

  async function fileAction(mode, docId, btn) {
    var label = btn.textContent; btn.disabled = true; btn.textContent = "Opening…";
    try {
      var f = await api("file." + mode, { docId: docId });
      var url = blobUrl(b64ToBlob(f.base64, f.mimeType));
      if (mode === "download") {
        var a = document.createElement("a"); a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
      } else if (mode === "print") {
        var fr = document.createElement("iframe"); fr.className = "print-frame"; fr.src = url;
        fr.onload = function () { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { window.open(url); } setTimeout(function () { fr.remove(); }, 60000); };
        document.body.appendChild(fr);
      } else {
        showPreview(f, url);
      }
    } catch (e) {
      alertBox(e.message);
    } finally { btn.disabled = false; btn.textContent = label; }
  }

  function showPreview(f, url) {
    var back = $("dlg").dataset.ref || "";
    // Viewers get the PDF viewer without its download/print toolbar
    var viewer = f.mimeType === "application/pdf"
      ? '<iframe class="pdf" src="' + url + (can("Archivist") ? "" : "#toolbar=0&navpanes=0") + '" title="' + esc(f.name) + '"></iframe>'
      : '<div class="img-wrap"><img src="' + url + '" alt="' + esc(f.name) + '"></div>';
    openDialog('<div class="dlg-head"><h2>' + esc(f.name) + '</h2><button class="dlg-x" data-close aria-label="Close">×</button></div>' + viewer +
      '<div class="dlg-foot">' + (back ? '<button class="btn secondary" data-back="' + esc(back) + '">← Back to record</button>' : "") +
      '<button class="btn" data-close>Close</button></div>', true);
  }

  async function removeDoc(docId) {
    var reason = window.prompt("Remove this document? It goes to the Drive trash (recoverable for 30 days).\n\nReason for removal:");
    if (reason === null) return;
    try { await api("file.remove", { docId: docId, reason: reason }); openRecord($("dlg").dataset.ref); searchRecords(); }
    catch (e) { alertBox(e.message); }
  }

  // ------------------------------------------------------------------
  // Upload
  // ------------------------------------------------------------------
  async function loadRefList() {
    if (!state.records.length) { try { state.records = await api("records.search", { q: "" }); } catch (e) { return; } }
    $("u-ref-list").innerHTML = state.records.map(function (r) { return '<option value="' + esc(r.refNo) + '">' + esc(r.title) + "</option>"; }).join("");
  }

  function onRefChange() {
    var ref = $("u-ref").value.trim().toLowerCase();
    var r = state.records.filter(function (x) { return String(x.refNo).toLowerCase() === ref; })[0];
    $("u-ref-info").textContent = r ? r.title : (ref ? "Not found – create the record first (Records → + New record)." : "");
    if (r) {
      if (r.year) $("u-year").value = r.year;
      if (r.island) $("u-island").value = r.island;
      if (r.category) $("u-category").value = r.category;
    }
  }

  function readBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(",")[1]); };
      fr.onerror = function () { reject(new Error("Could not read the file.")); };
      fr.readAsDataURL(file);
    });
  }

  async function uploadFiles(ev) {
    ev.preventDefault();
    var files = Array.from($("u-files").files);
    if (!files.length) return;
    var meta = { refNo: $("u-ref").value.trim(), year: $("u-year").value.trim(), island: $("u-island").value,
                 category: $("u-category").value, confidential: $("u-conf").checked };
    var btn = $("u-submit"); btn.disabled = true;
    var queue = $("u-queue");
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var row = document.createElement("div"); row.className = "q-item";
      row.innerHTML = "<strong>" + esc(f.name) + "</strong> <span class=\"meta\">" + fmtSize(f.size) + '</span> <span class="q-status">Uploading…</span>';
      queue.prepend(row);
      var st = row.querySelector(".q-status");
      if (f.size > state.options.maxUploadMb * 1048576) { st.textContent = "Too large (max " + state.options.maxUploadMb + " MB)"; st.className = "q-status bad"; continue; }
      var type = f.type || (/\.tiff?$/i.test(f.name) ? "image/tiff" : "");
      try {
        var b64 = await readBase64(f);
        var payload = Object.assign({ fileName: f.name, mimeType: type, base64: b64 }, meta);
        var res = await api("file.upload", payload);
        if (res.duplicate) {
          var ok = window.confirm("“" + f.name + "” is identical to a file already stored:\n\n" + res.existing.refNo + " – " + res.existing.name +
            "\n\nUpload it again anyway?");
          if (!ok) { st.textContent = "Skipped – duplicate of " + res.existing.refNo; st.className = "q-status warn"; continue; }
          payload.allowDuplicate = true;
          res = await api("file.upload", payload);
        }
        st.innerHTML = "Saved ✓ <span class=\"meta\">" + esc(res.folderPath) + "</span>"; st.className = "q-status good";
      } catch (e) {
        st.textContent = "Failed: " + e.message; st.className = "q-status bad";
      }
    }
    btn.disabled = false;
    $("u-files").value = "";
    state.records = [];
  }

  // ------------------------------------------------------------------
  // Audit log
  // ------------------------------------------------------------------
  async function loadAudit() {
    var body = $("a-rows");
    body.innerHTML = '<tr><td colspan="7">Loading…</td></tr>';
    try {
      var rows = await api("audit.list", { q: $("a-q").value, limit: 500 });
      body.innerHTML = rows.length ? rows.map(function (r) {
        var cls = r.Result === "OK" ? "ok" : (r.Result === "DENIED" || r.Result === "ERROR" ? "bad" : "warn");
        return "<tr><td>" + fmtDate(r.Timestamp) + "</td><td>" + esc(r.Email) + "</td><td>" + esc(r.Role) + "</td><td>" + esc(r.Action) +
          "</td><td>" + esc(r.RefNo) + "</td><td>" + esc(r.Detail) + '</td><td><span class="badge ' + cls + '">' + esc(r.Result) + "</span></td></tr>";
      }).join("") : '<tr><td colspan="7">No entries.</td></tr>';
    } catch (e) { body.innerHTML = '<tr><td colspan="7">' + esc(e.message) + "</td></tr>"; }
  }

  // ------------------------------------------------------------------
  // Staff access
  // ------------------------------------------------------------------
  function renderStaff(list) {
    $("s-rows").innerHTML = list.length ? list.map(function (s) {
      return "<tr><td>" + esc(s.email) + "</td><td>" + esc(s.name) + "</td><td>" + esc(s.role) + "</td><td>" + (s.active ? "Yes" : '<span class="badge warn">No</span>') +
        "</td><td>" + fmtDate(s.lastLogin) + '</td><td><button class="btn-link" data-staff-edit="' + esc(JSON.stringify(s)) + '">Edit</button></td></tr>';
    }).join("") : '<tr><td colspan="6">No staff added yet. Admins listed in ADMIN_EMAILS can always sign in.</td></tr>';
  }
  async function loadStaff() {
    $("s-rows").innerHTML = '<tr><td colspan="6">Loading…</td></tr>';
    try { renderStaff(await api("staff.list")); } catch (e) { $("s-rows").innerHTML = '<tr><td colspan="6">' + esc(e.message) + "</td></tr>"; }
  }
  async function saveStaff(ev) {
    ev.preventDefault();
    try {
      renderStaff(await api("staff.save", { staff: { email: $("s-email").value, name: $("s-name").value, role: $("s-role").value, active: $("s-active").checked } }));
      ev.target.reset(); $("s-active").checked = true;
    } catch (e) { alertBox(e.message); }
  }

  // ------------------------------------------------------------------
  // Settings / status
  // ------------------------------------------------------------------
  function check(name, c) {
    return '<div class="status-row"><span class="dot ' + (c && c.ok ? "ok" : "bad") + '"></span><strong>' + name + "</strong><span>" + esc(c ? c.detail : "") + "</span></div>";
  }

  async function loadSettings() {
    var box = $("st-body");
    box.innerHTML = '<div class="empty">Checking connections…</div>';
    var s;
    try { s = await api("admin.status"); } catch (e) { box.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; return; }
    var cats = Object.keys(s.storage.byCategory).sort().map(function (k) {
      var c = s.storage.byCategory[k]; return "<tr><td>" + esc(k) + "</td><td>" + c.files + "</td><td>" + fmtSize(c.bytes) + "</td></tr>";
    }).join("") || '<tr><td colspan="3">No documents yet.</td></tr>';
    var problems = s.sync.recentProblems.length ? s.sync.recentProblems.map(function (p) {
      return "<li>" + fmtDate(p.Timestamp) + " – <strong>" + esc(p.Type) + " " + esc(p.Status) + "</strong>: " + esc(String(p.Detail).split("\n")[0]) + "</li>";
    }).join("") : "<li>None</li>";
    var field = function (k, label, hint) {
      return "<label>" + label + '<input name="' + k + '" value="' + esc(s.settings[k]) + '">' + (hint ? '<small class="hint">' + hint + "</small>" : "") + "</label>";
    };

    box.innerHTML =
      '<div class="grid two">' +
        '<div class="card"><h3>API connection status</h3>' +
          check("Database (Google Sheets)", s.checks.database) + check("Google Drive archive folder", s.checks.drive) + check("Google sign-in", s.checks.signIn) +
          '<p class="hint">Script owner: ' + esc(s.deployment.owner) + " · Time zone: " + esc(s.deployment.timezone) + "</p></div>" +
        '<div class="card"><h3>Storage</h3><p><strong>' + s.storage.files + "</strong> documents · <strong>" + fmtSize(s.storage.bytes) + "</strong> stored</p>" +
          '<div class="table-scroll"><table class="compact"><thead><tr><th>Category</th><th>Files</th><th>Size</th></tr></thead><tbody>' + cats + "</tbody></table></div>" +
          '<p class="hint">OCR: ' + s.ocr.pending + " file(s) waiting · " + esc(s.ocr.provider) + "</p></div>" +
        '<div class="card"><h3>Synchronisation</h3><p>Last check: ' + (s.sync.lastCheck ? fmtDate(s.sync.lastCheck.Timestamp) + " – " + esc(String(s.sync.lastCheck.Detail).split("\n")[0]) : "never") + "</p>" +
          "<p><strong>Recent problems</strong></p><ul class=\"tight\">" + problems + "</ul>" +
          '<button class="btn secondary" id="st-sync" type="button">Run sync check now</button><div id="st-sync-out" class="hint"></div></div>' +
        '<div class="card"><h3>Backups</h3><p>Last backup: ' + (s.backup.last ? fmtDate(s.backup.last.Timestamp) + " – " + esc(s.backup.last.Detail) : "never") + "</p>" +
          '<p class="hint">' + esc(s.backup.schedule) + ". The 14 newest copies of the database are kept in the _Backups folder.</p>" +
          '<button class="btn secondary" id="st-backup" type="button">Back up now</button><div id="st-backup-out" class="hint"></div></div>' +
      "</div>" +
      '<div class="card" style="margin-top:16px"><h3>Google Workspace settings</h3>' +
        '<form id="st-form" class="form-grid">' +
          field("GCP_PROJECT_ID", "Google Cloud project ID", "For reference and Phase 2 OCR (Document AI).") +
          field("OAUTH_CLIENT_ID", "OAuth client ID", "Web client ID ending in .apps.googleusercontent.com. Must match GOOGLE_CLIENT_ID in assets/config.js.") +
          field("ROOT_FOLDER_ID", "Google Drive archive folder ID", "The ID at the end of the folder's Drive address.") +
          field("ALLOWED_DOMAIN", "Authorised Workspace domain", "Only accounts on this domain can sign in.") +
          field("MAX_UPLOAD_MB", "Maximum upload size (MB)", "1–35. Default 20.") +
          '<label class="wide">Islands (comma-separated)<textarea name="ISLANDS" rows="2">' + esc(s.settings.ISLANDS) + '</textarea><small class="hint">Leave empty to use the built-in list of Kiribati islands.</small></label>' +
          '<label class="wide">Document categories (comma-separated)<textarea name="CATEGORIES" rows="2">' + esc(s.settings.CATEGORIES) + '</textarea><small class="hint">Leave empty for the default list.</small></label>' +
          '<p class="hint wide">Permanent administrators (ADMIN_EMAILS, edit in Apps Script → Project Settings): ' + esc(s.adminEmails.join(", ") || "none set") + "</p>" +
          '<p class="hint wide">No client secrets or refresh tokens are used or stored. The server checks each sign-in with Google.</p>' +
          '<div class="wide"><button class="btn" type="submit">Save settings</button> <span id="st-msg" class="hint"></span></div>' +
        "</form></div>";

    $("st-form").addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var fd = new FormData(ev.target), settings = {};
      fd.forEach(function (v, k) { settings[k] = v; });
      $("st-msg").textContent = "Saving…";
      try { await api("admin.settings", { settings: settings }); $("st-msg").textContent = "Saved ✓"; setTimeout(loadSettings, 800); }
      catch (e) { $("st-msg").textContent = e.message; }
    });
    $("st-sync").addEventListener("click", async function (ev) {
      ev.target.disabled = true; $("st-sync-out").textContent = "Checking every document – this can take a few minutes…";
      try {
        var r = await api("admin.sync");
        $("st-sync-out").innerHTML = esc(r.summary) + (r.issues.length ? "<ul class=\"tight\">" + r.issues.map(function (i) { return "<li>" + esc(i) + "</li>"; }).join("") + "</ul>" : "");
      } catch (e) { $("st-sync-out").textContent = e.message; }
      ev.target.disabled = false;
    });
    $("st-backup").addEventListener("click", async function (ev) {
      ev.target.disabled = true; $("st-backup-out").textContent = "Backing up…";
      try { var r = await api("admin.backup"); $("st-backup-out").textContent = "Saved: " + r.name; } catch (e) { $("st-backup-out").textContent = e.message; }
      ev.target.disabled = false;
    });
  }

  // ------------------------------------------------------------------
  // Dialog helpers
  // ------------------------------------------------------------------
  function openDialog(html, wide) {
    var d = $("dlg");
    d.classList.toggle("wide", !!wide);
    $("dlg-body").innerHTML = html;
    if (!d.open) d.showModal();
  }
  function dlgError(msg) { return '<p class="notice">' + esc(msg) + '</p><div class="dlg-foot"><button class="btn" data-close>Close</button></div>'; }
  function alertBox(msg) { window.alert(msg); }

  // ------------------------------------------------------------------
  // Events
  // ------------------------------------------------------------------
  document.addEventListener("click", function (e) {
    var t = e.target.closest("button, [data-ref]");
    if (!t) return;
    if (t.matches("#tabs [data-tab]")) return showTab(t.getAttribute("data-tab"));
    if (t.id === "sign-out") return signOut();
    if (t.id === "r-search") return searchRecords();
    if (t.id === "r-new") return editRecord(null);
    if (t.id === "a-load") return loadAudit();
    if (t.hasAttribute("data-close")) { $("dlg").close(); return; }
    if (t.hasAttribute("data-file")) return fileAction(t.getAttribute("data-file"), t.getAttribute("data-doc"), t);
    if (t.hasAttribute("data-remove")) return removeDoc(t.getAttribute("data-remove"));
    if (t.hasAttribute("data-back")) return openRecord(t.getAttribute("data-back"));
    if (t.hasAttribute("data-edit")) return editRecord(JSON.parse($("dlg").dataset.record));
    if (t.hasAttribute("data-upload-to")) {
      $("dlg").close(); showTab("upload"); $("u-ref").value = t.getAttribute("data-upload-to"); onRefChange(); return;
    }
    if (t.hasAttribute("data-staff-edit")) {
      var s = JSON.parse(t.getAttribute("data-staff-edit"));
      $("s-email").value = s.email; $("s-name").value = s.name || ""; $("s-role").value = s.role; $("s-active").checked = s.active;
      $("s-email").focus(); return;
    }
    if (t.matches(".result[data-ref]")) return openRecord(t.getAttribute("data-ref"));
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.matches(".result[data-ref]")) openRecord(e.target.getAttribute("data-ref"));
    if (e.key === "Enter" && ["r-q", "r-year"].indexOf(e.target.id) !== -1) searchRecords();
    if (e.key === "Enter" && e.target.id === "a-q") loadAudit();
  });
  ["r-island", "r-category", "r-access"].forEach(function (id) { $(id).addEventListener("change", searchRecords); });
  $("u-ref").addEventListener("change", onRefChange);
  $("u-ref").addEventListener("input", onRefChange);
  $("u-form").addEventListener("submit", uploadFiles);
  $("s-form").addEventListener("submit", saveStaff);

  // Resume a session in this tab if the Google token is still valid
  try {
    var saved = sessionStorage.getItem(TOKEN_KEY);
    var c = saved && decodeJwt(saved);
    if (c && c.exp * 1000 > Date.now() + 60000) { state.token = saved; startSession(); }
  } catch (e) { /* ignore */ }
  initGoogle();
})();
