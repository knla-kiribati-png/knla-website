/**
 * KNLA ARCHIVES – DOCUMENT STORAGE (Google Drive)
 * ------------------------------------------------------------
 * Files are stored in a PRIVATE Shared Drive folder, organised as:
 *
 *   <ROOT_FOLDER_ID>/
 *     Records/<Year>/<Island>/<Category>/<RefNo>/<RefNo>_<nn>_<original name>
 *     _Backups/      (daily copies of the database spreadsheet)
 *
 * Files are NEVER shared by link. The browser never receives a Drive
 * URL: after the role check, this script reads the file and sends its
 * bytes back to the portal, and every view/download/print is logged.
 */

var Storage = (function () {

  var ALLOWED_TYPES = {
    "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/tiff": "tif"
  };

  function rootFolder_() {
    var id = setting_("ROOT_FOLDER_ID", "");
    if (!id) throw httpError_(500, "ROOT_FOLDER_ID is not set. An admin must add it under Settings.");
    return withRetry_("open root folder", function () { return DriveApp.getFolderById(id); });
  }

  function child_(parent, name) {
    var it = parent.getFoldersByName(name);
    return it.hasNext() ? it.next() : withRetry_("create folder " + name, function () { return parent.createFolder(name); });
  }

  function safeName_(s, fallback) {
    s = String(s || "").replace(/[\\\/:*?"<>|#%\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim();
    return (s || fallback).slice(0, 120);
  }

  function folderFor_(meta) {
    var parts = ["Records", safeName_(meta.year, "Undated"), safeName_(meta.island, "Unknown island"),
                 safeName_(meta.category, "Uncategorised"), safeName_(meta.refNo, "No reference")];
    var f = rootFolder_();
    parts.forEach(function (p) { f = child_(f, p); });
    return { folder: f, path: parts.join(" / ") };
  }

  function md5Hex_(bytes) {
    return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes).map(function (b) {
      var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? "0" + v : v;
    }).join("");
  }

  function upload(req, user) {
    var refNo = String(req.refNo || "").trim();
    var record = Db.getRecord(refNo);
    if (!record) throw httpError_(404, "No archival record with reference " + refNo + ". Create the record first.");

    var mime = String(req.mimeType || "");
    if (!ALLOWED_TYPES[mime]) throw httpError_(400, "Only PDF, JPG, PNG or TIFF files can be uploaded.");
    if (!req.base64) throw httpError_(400, "No file received.");

    var bytes = Utilities.base64Decode(req.base64);
    var maxMb = Number(setting_("MAX_UPLOAD_MB", "20"));
    if (bytes.length > maxMb * 1024 * 1024) throw httpError_(413, "File is larger than " + maxMb + " MB.");
    if (mime === "application/pdf" && String.fromCharCode.apply(null, bytes.slice(0, 4)) !== "%PDF") {
      throw httpError_(400, "This file is not a valid PDF.");
    }

    var meta = {
      refNo: record.RefNo,
      year: String(req.year || record.Year || "").trim(),
      island: String(req.island || record.Island || "").trim(),
      category: String(req.category || record.Category || "").trim()
    };
    var md5 = md5Hex_(bytes);
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    var file = null;
    try {
      // Duplicate detection (same file contents already stored)
      var dup = Db.findDocumentByHash(md5);
      if (dup && !req.allowDuplicate) {
        Db.audit({ Email: user.email, Role: user.role, Action: "upload", RefNo: meta.refNo, DocID: dup.DocID,
                   Detail: "Duplicate of " + dup.RefNo + " / " + (dup.OriginalName || dup.FileName), Result: "DUPLICATE" });
        return { duplicate: true, existing: { docId: dup.DocID, refNo: dup.RefNo, name: dup.OriginalName || dup.FileName, uploadedAt: dup.UploadedAt } };
      }

      var target = folderFor_(meta);
      var seq = Db.listDocuments(meta.refNo).length + 1;
      var original = safeName_(req.fileName, "document." + ALLOWED_TYPES[mime]);
      var storedName = safeName_(meta.refNo, "REF").replace(/\s+/g, "_") + "_" + ("0" + seq).slice(-2) + "_" + original;
      var blob = Utilities.newBlob(bytes, mime, storedName);

      file = withRetry_("upload to Drive", function () { return target.folder.createFile(blob); });
      file.setDescription("KNLA Archives " + meta.refNo + " – uploaded by " + user.email);
      assertNotPublic_(file);

      var doc = {
        DocID: Utilities.getUuid(), RefNo: meta.refNo, FileId: file.getId(), FileName: storedName, OriginalName: original,
        MimeType: mime, SizeBytes: bytes.length, MD5: md5, Year: meta.year, Island: meta.island, Category: meta.category,
        Confidential: req.confidential ? "Yes" : "No", FolderPath: target.path, UploadedBy: user.email,
        UploadedAt: new Date(), Status: "Active", OcrStatus: mime === "application/pdf" || mime.indexOf("image/") === 0 ? "Pending" : "N/A",
        OcrText: ""
      };
      try {
        Db.insertDocument(doc);
      } catch (dbErr) {
        // Roll back: never leave a file in Drive without a database record
        try { file.setTrashed(true); } catch (e) { /* ignore */ }
        Db.syncLog("upload", "ROLLBACK", 1, meta.refNo + " " + storedName + ": " + dbErr.message);
        throw dbErr;
      }
      Db.syncLog("upload", "OK", 1, meta.refNo + " → " + target.path + "/" + storedName);
      Db.audit({ Email: user.email, Role: user.role, Action: "upload", RefNo: meta.refNo, DocID: doc.DocID,
                 Detail: storedName + " (" + Math.round(bytes.length / 1024) + " KB" + (req.confidential ? ", confidential" : "") + ")", Result: "OK" });
      return { duplicate: false, docId: doc.DocID, storedName: storedName, folderPath: target.path };
    } finally {
      lock.releaseLock();
    }
  }

  function assertNotPublic_(file) {
    var access = file.getSharingAccess();
    if (access === DriveApp.Access.ANYONE || access === DriveApp.Access.ANYONE_WITH_LINK) {
      try { file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) {
        throw httpError_(500, "The archive folder allows public link sharing. Turn this off for the Shared Drive.");
      }
    }
  }

  function fetchFile(docId, user, mode) {
    var d = Db.getDocument(docId);
    if (!d || d.Status === "Deleted") throw httpError_(404, "Document not found.");
    if (isYes_(d.Confidential) && !roleAtLeast_(user.role, "Archivist")) {
      Db.audit({ Email: user.email, Role: user.role, Action: mode, RefNo: d.RefNo, DocID: d.DocID, Detail: "Confidential document", Result: "DENIED" });
      throw httpError_(403, "This document is confidential. Only Archivists and Admins can open it.");
    }
    var size = Number(d.SizeBytes) || 0;
    if (size > 30 * 1024 * 1024) throw httpError_(413, "This file is too large to open in the portal.");

    var file = withRetry_("read file " + d.FileId, function () { return DriveApp.getFileById(d.FileId); });
    if (file.isTrashed()) {
      Db.syncLog("read", "MISSING", 1, d.RefNo + " " + d.FileName + " is in the Drive trash");
      throw httpError_(410, "The stored file is missing from Google Drive. An admin has been notified in the sync log.");
    }
    var bytes = file.getBlob().getBytes();
    Db.audit({ Email: user.email, Role: user.role, Action: mode, RefNo: d.RefNo, DocID: d.DocID, Detail: d.FileName, Result: "OK" });
    return {
      name: d.OriginalName || d.FileName, mimeType: d.MimeType, base64: Utilities.base64Encode(bytes)
    };
  }

  function remove(docId, user, reason) {
    var d = Db.getDocument(docId);
    if (!d || d.Status === "Deleted") throw httpError_(404, "Document not found.");
    if (!String(reason || "").trim()) throw httpError_(400, "Give a reason for removing this document.");
    withRetry_("trash file", function () { DriveApp.getFileById(d.FileId).setTrashed(true); });
    Db.updateDocument(docId, { Status: "Deleted" });
    Db.audit({ Email: user.email, Role: user.role, Action: "remove-document", RefNo: d.RefNo, DocID: d.DocID,
               Detail: d.FileName + " – " + String(reason).slice(0, 300), Result: "OK" });
    return { removed: true };
  }

  return { upload: upload, fetchFile: fetchFile, remove: remove, rootFolder: rootFolder_, child: child_, assertNotPublic: assertNotPublic_ };
})();
