/**
 * 9th NAF 2027 — Google Apps Script Web App Direct Upload Endpoint (Hardened v2)
 *
 * Deploy as Web App:
 *   Execute as: Me
 *   Who has access: Anyone
 *   IMPORTANT after pasting this code:
 *     1) In the Apps Script toolbar, choose function `authorizeBackupPermissions` and click Run -> Review permissions -> Allow (grants Drive + Google Sheets scopes).
 *     2) Click Deploy -> Manage deployments -> Edit (pencil) -> Version: New version -> Deploy.
 *
 * Configure Script Properties (Project Settings -> Script Properties):
 *   GAS_UPLOAD_SECRET    : same value as server env GAS_UPLOAD_SECRET (NEVER sent to browsers!)
 *   CA_FOLDER_ID         : Google Drive Folder ID for CA Applicant Photos
 *   LEN_FOLDER_ID        : Google Drive Folder ID for Lensation Submissions
 *   CA_BACKUP_SHEET_ID   : (Optional) Google Spreadsheet ID for one-way read-only CA backups
 *   CA_BACKUP_SHEET_NAME : (Optional) Sheet tab name (default: "CA Applications Backup")
 *   GAS_SHEETS_SECRET    : (Optional) Overrides GAS_UPLOAD_SECRET for Sheets backup webhook
 *
 * Security:
 *   - Accepts ONLY short-lived HMAC-SHA256-signed `uploadToken` issued by POST /api/uploads/config.
 *   - Sheets backup (`action: 'sync_ca_backup'`) accepts ONLY server-signed `syncToken`.
 *   - Raw `GAS_UPLOAD_SECRET` is never accepted or transmitted over the browser network.
 *   - `type`, `fileName`, `mimeType`, `uploadId`, and `maxBytes` are bound inside the signed token.
 *
 * Large-file Reliability (15-50+ MB):
 *   1) Single-shot upload (<= 4 MB): { uploadToken, base64Data, fileSize }
 *   2) Chunked upload (15-50+ MB):
 *      - Primary fast streaming path: streams each 3 MB chunk straight into a Google Drive v3
 *        resumable upload session (zero __tmp_* files, minimal memory, no execution timeout).
 *      - Safe fallback path: stores __tmp_* chunks if resumable upload is unavailable, assembles
 *        via single base64 join/decode (no byte-by-byte bytes.push() loops), and guarantees
 *        cleanup of __tmp_* files in try/finally on both success and error paths.
 *      - Explicit abort: { action: 'abort', uploadToken } cancels resumable sessions and trashes
 *        any orphaned __tmp_* chunk files for that uploadId.
 *   3) Optional cleanup trigger: attach `cleanupOrphanedTempUploads` to a periodic time-driven
 *      trigger in Apps Script to remove abandoned __tmp_* files older than 2 hours.
 *
 * Returns JSON:
 *   { ok: true, fileId, fileUrl, directViewUrl, fileName, mimeType, fileSize, finalized?: true }
 */

var DRIVE_RESUMABLE_QUANTUM = 262144; // 256 KiB required by Google Drive API v3 for non-final chunks
var CACHE_SESSION_TTL_SEC = 1800;   // 30 minutes
var CACHE_DONE_TTL_SEC = 300;       // 5 minutes for idempotent retries
var MAX_DEFAULT_BYTES = 2000000000; // 2 GB safety ceiling
var ORPHAN_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function constantTimeEqual(a, b) {
  var strA = String(a || '');
  var strB = String(b || '');
  if (strA.length !== strB.length) return false;
  var diff = 0;
  for (var i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function padBase64Url(b64u) {
  var s = String(b64u || '');
  var rem = s.length % 4;
  if (rem === 2) return s + '==';
  if (rem === 3) return s + '=';
  return s;
}

function verifyUploadToken(token) {
  var raw = String(token || '').trim();
  if (!raw) throw new Error('Missing upload authorization token.');
  var dotIdx = raw.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== raw.lastIndexOf('.')) {
    throw new Error('Malformed upload authorization token.');
  }

  var payloadB64 = raw.slice(0, dotIdx);
  var sigB64 = raw.slice(dotIdx + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
    throw new Error('Invalid upload token encoding.');
  }

  var expectedSecret = (PropertiesService.getScriptProperties().getProperty('GAS_UPLOAD_SECRET') || '').trim();
  if (!expectedSecret) {
    throw new Error('Upload service secret is not configured.');
  }

  var sigBytes = Utilities.computeHmacSha256Signature(payloadB64, expectedSecret, Utilities.Charset.UTF_8);
  var expectedSig = Utilities.base64EncodeWebSafe(sigBytes).replace(/=+$/, '');
  if (!constantTimeEqual(sigB64, expectedSig)) {
    throw new Error('Unauthorized upload request.');
  }

  var decodedBytes = Utilities.base64DecodeWebSafe(padBase64Url(payloadB64));
  var jsonStr = Utilities.newBlob(decodedBytes).getDataAsString('UTF-8');
  var claims;
  try {
    claims = JSON.parse(jsonStr);
  } catch (err) {
    throw new Error('Invalid upload token payload.');
  }

  if (!claims || claims.v !== 1) {
    throw new Error('Unsupported upload token version.');
  }
  var exp = Number(claims.exp);
  if (!isFinite(exp) || Date.now() > exp) {
    throw new Error('Upload session expired. Please try uploading again.');
  }

  var uploadType = claims.type === 'ca' ? 'ca' : (claims.type === 'lensation' ? 'lensation' : '');
  if (!uploadType) {
    throw new Error('Invalid upload type in token.');
  }

  var uploadId = String(claims.uploadId || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,48}$/.test(uploadId)) {
    throw new Error('Invalid upload session ID.');
  }

  var maxBytes = Number(claims.maxBytes);
  if (!isFinite(maxBytes) || maxBytes <= 0) {
    maxBytes = MAX_DEFAULT_BYTES;
  } else {
    maxBytes = Math.min(MAX_DEFAULT_BYTES, Math.round(maxBytes));
  }

  return {
    uid: String(claims.uid || ''),
    type: uploadType,
    fileName: sanitizeName(claims.fileName),
    mimeType: sanitizeMime(claims.mimeType),
    uploadId: uploadId,
    maxBytes: maxBytes,
    exp: exp,
  };
}

function getFolderId(type) {
  var props = PropertiesService.getScriptProperties();
  var id = type === 'ca' ? props.getProperty('CA_FOLDER_ID') : props.getProperty('LEN_FOLDER_ID');
  return String(id || '').trim();
}

function getFolder(type) {
  var id = getFolderId(type);
  return id ? DriveApp.getFolderById(id) : DriveApp.getRootFolder();
}

function sanitizeName(name) {
  return String(name || 'upload')
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160) || 'upload';
}

function sanitizeMime(mime) {
  var clean = String(mime || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(clean)) {
    return 'application/octet-stream';
  }
  if (
    clean === 'image/svg+xml' ||
    clean === 'text/html' ||
    clean === 'application/xhtml+xml' ||
    clean === 'application/javascript' ||
    clean === 'text/javascript' ||
    clean === 'application/x-msdownload' ||
    clean === 'application/x-sh' ||
    clean.indexOf('text/') === 0
  ) {
    throw new Error('Unsupported or unsafe upload file type.');
  }
  return clean.slice(0, 120);
}

function getHeaderCaseInsensitive(headers, targetName) {
  if (!headers) return '';
  var lower = String(targetName || '').toLowerCase();
  var keys = Object.keys(headers);
  for (var i = 0; i < keys.length; i++) {
    if (String(keys[i]).toLowerCase() === lower) {
      return String(headers[keys[i]] || '');
    }
  }
  return '';
}

function setPublicViewPermission(fileId) {
  try {
    DriveApp.getFileById(fileId).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return;
  } catch (err) {
    // Fallback to Drive API v3 permissions endpoint
    try {
      UrlFetchApp.fetch(
        'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '/permissions',
        {
          method: 'post',
          contentType: 'application/json',
          headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
          payload: JSON.stringify({ role: 'reader', type: 'anyone' }),
          muteHttpExceptions: true,
        }
      );
    } catch (innerErr) {
      // Non-fatal: file is still created in the target folder
    }
  }
}

function buildFileResult(fileId, fileName, mimeType, fileSize, mode, finalized) {
  return {
    ok: true,
    mode: mode || 'direct',
    finalized: finalized !== false,
    fileId: fileId,
    fileUrl: 'https://drive.google.com/file/d/' + encodeURIComponent(fileId) + '/view',
    directViewUrl: 'https://drive.google.com/uc?export=view&id=' + encodeURIComponent(fileId),
    fileName: fileName,
    mimeType: mimeType,
    fileSize: Number(fileSize) || 0,
  };
}

function finalizeDriveFile(folder, blob, mode) {
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return buildFileResult(
    file.getId(),
    file.getName(),
    file.getMimeType(),
    file.getSize(),
    mode || 'single',
    true
  );
}

function formatPartName(uploadId, index) {
  return '__tmp_' + uploadId + '_' + String(index).padStart(5, '0') + '.b64';
}

function cleanupTempFiles(folder, uploadId, knownTempFiles) {
  var seenIds = {};
  if (Array.isArray(knownTempFiles)) {
    for (var i = 0; i < knownTempFiles.length; i++) {
      var f = knownTempFiles[i];
      if (!f) continue;
      try {
        var fid = f.getId();
        seenIds[fid] = true;
        f.setTrashed(true);
      } catch (err) {
        // Best-effort cleanup
      }
    }
  }
  if (!folder || !uploadId) return;
  try {
    var prefix = '__tmp_' + uploadId + '_';
    var safePrefix = prefix.replace(/'/g, "\\'");
    var iter = folder.searchFiles("title contains '" + safePrefix + "' and trashed = false");
    while (iter.hasNext()) {
      var extra = iter.next();
      try {
        var eid = extra.getId();
        if (!seenIds[eid]) {
          seenIds[eid] = true;
          extra.setTrashed(true);
        }
      } catch (innerErr) {
        // Best-effort cleanup
      }
    }
  } catch (err) {
    // Best-effort cleanup
  }
}

function cancelResumableSession(sessionUrl) {
  if (!sessionUrl) return;
  try {
    UrlFetchApp.fetch(sessionUrl, {
      method: 'delete',
      muteHttpExceptions: true,
    });
  } catch (err) {
    // Best-effort cancellation
  }
}

function startResumableUpload(type, fileName, mimeType, totalSize) {
  var folderId = getFolderId(type);
  var metadata = {
    name: fileName,
    mimeType: mimeType,
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  var res = UrlFetchApp.fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size',
    {
      method: 'post',
      contentType: 'application/json; charset=UTF-8',
      headers: {
        Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(totalSize),
      },
      payload: JSON.stringify(metadata),
      muteHttpExceptions: true,
    }
  );

  var code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    return null;
  }
  var sessionUrl = getHeaderCaseInsensitive(res.getAllHeaders(), 'Location');
  if (!sessionUrl || !/^https:\/\//i.test(sessionUrl)) {
    return null;
  }
  return sessionUrl;
}

function parseRangeEndByte(rangeHeader) {
  // Expected format: "bytes=0-3145727"
  var match = String(rangeHeader || '').match(/bytes=\s*\d+\s*-\s*(\d+)/i);
  return match ? Number(match[1]) : -1;
}

function uploadResumableChunk(state, chunkBytes, startByte, totalSize, mimeType) {
  var endByte = startByte + chunkBytes.length - 1;
  var res = UrlFetchApp.fetch(state.sessionUrl, {
    method: 'put',
    contentType: mimeType,
    headers: {
      'Content-Range': 'bytes ' + startByte + '-' + endByte + '/' + totalSize,
    },
    payload: chunkBytes,
    muteHttpExceptions: true,
  });

  var code = res.getResponseCode();
  if (code === 308) {
    var rangeEnd = parseRangeEndByte(getHeaderCaseInsensitive(res.getAllHeaders(), 'Range'));
    var nextByte = rangeEnd >= startByte ? rangeEnd + 1 : endByte + 1;
    return { status: 'incomplete', nextByte: nextByte };
  }

  if (code === 200 || code === 201) {
    var body = JSON.parse(res.getContentText() || '{}');
    if (!body || !body.id) {
      throw new Error('Google Drive did not return a file ID after final chunk.');
    }
    return { status: 'complete', file: body };
  }

  if (code === 404 || code === 410) {
    throw new Error('Google Drive upload session expired. Please retry the upload.');
  }

  var errText = String(res.getContentText() || '').slice(0, 240);
  throw new Error('Drive resumable chunk failed (HTTP ' + code + '): ' + errText);
}

/**
 * Optional maintenance utility — wire to a periodic time-driven trigger in Apps Script
 * to automatically trash abandoned __tmp_* files older than 2 hours.
 */
function cleanupOrphanedTempUploads() {
  var types = ['ca', 'lensation'];
  var cutoff = Date.now() - ORPHAN_MAX_AGE_MS;
  var cleaned = 0;
  for (var t = 0; t < types.length; t++) {
    var folderId = getFolderId(types[t]);
    if (!folderId && t > 0) continue; // Avoid scanning root folder twice
    var folder = getFolder(types[t]);
    var iter = folder.searchFiles("title contains '__tmp_' and trashed = false");
    while (iter.hasNext()) {
      var file = iter.next();
      try {
        var name = file.getName();
        if (name.indexOf('__tmp_') === 0 && file.getLastUpdated().getTime() < cutoff) {
          file.setTrashed(true);
          cleaned++;
        }
      } catch (err) {
        // Continue scanning remaining temp files
      }
    }
  }
  return cleaned;
}

function verifyBackupSyncToken(token) {
  var raw = String(token || '').trim();
  if (!raw) throw new Error('Missing backup sync token.');
  var dotIdx = raw.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== raw.lastIndexOf('.')) {
    throw new Error('Malformed backup sync token.');
  }
  var payloadB64 = raw.slice(0, dotIdx);
  var sigB64 = raw.slice(dotIdx + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
    throw new Error('Invalid backup sync token encoding.');
  }

  var props = PropertiesService.getScriptProperties();
  var secret = (props.getProperty('GAS_SHEETS_SECRET') || props.getProperty('GAS_UPLOAD_SECRET') || '').trim();
  if (!secret) {
    throw new Error('Backup webhook secret is not configured.');
  }

  var sigBytes = Utilities.computeHmacSha256Signature(payloadB64, secret, Utilities.Charset.UTF_8);
  var expectedSig = Utilities.base64EncodeWebSafe(sigBytes).replace(/=+$/, '');
  if (!constantTimeEqual(sigB64, expectedSig)) {
    throw new Error('Unauthorized backup sync request.');
  }

  var decodedBytes = Utilities.base64DecodeWebSafe(padBase64Url(payloadB64));
  var claims = JSON.parse(Utilities.newBlob(decodedBytes).getDataAsString('UTF-8'));
  if (!claims || claims.v !== 1 || claims.scope !== 'ca_sheets_backup') {
    throw new Error('Invalid backup sync token scope.');
  }
  if (!isFinite(Number(claims.exp)) || Date.now() > Number(claims.exp)) {
    throw new Error('Backup sync token expired.');
  }
}

function sanitizeSheetCell(val) {
  var s = String(val === undefined || val === null ? '' : val);
  // Prevent formula execution in spreadsheet view (even after leading whitespace)
  if (/^[\s\u00A0]*[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function handleCaSheetsBackup(payload) {
  verifyBackupSyncToken(payload.syncToken);
  var props = PropertiesService.getScriptProperties();
  var sheetId = String(props.getProperty('CA_BACKUP_SHEET_ID') || '').trim();
  if (!sheetId) {
    return jsonOut({
      ok: false,
      error: 'CA_BACKUP_SHEET_ID is not set in Apps Script Properties.'
    });
  }

  var tabName = String(props.getProperty('CA_BACKUP_SHEET_NAME') || 'CA Applications Backup').trim() || 'CA Applications Backup';
  var headers = Array.isArray(payload.headers) ? payload.headers : [];
  var rows = Array.isArray(payload.rows) ? payload.rows : [];
  if (!headers.length) {
    return jsonOut({ ok: false, error: 'Missing backup headers.' });
  }

  var ss = SpreadsheetApp.openById(sheetId);
  var sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
  var colCount = headers.length;
  var matrix = [headers.map(function (h) { return String(h || ''); })];
  for (var i = 0; i < rows.length; i++) {
    var row = Array.isArray(rows[i]) ? rows[i] : [];
    var padded = [];
    for (var c = 0; c < colCount; c++) {
      padded.push(sanitizeSheetCell(row[c]));
    }
    matrix.push(padded);
  }

  // Temporarily clear existing protections on this backup tab so the script owner can overwrite cleanly
  var existingProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
  for (var p = 0; p < existingProtections.length; p++) {
    try { existingProtections[p].remove(); } catch (err) {}
  }

  sheet.clearContents();
  sheet.getRange(1, 1, matrix.length, colCount).setValues(matrix);
  sheet.getRange(1, 1, 1, colCount)
    .setFontWeight('bold')
    .setBackground('#8c1339')
    .setFontColor('#ffffff');
  sheet.setFrozenRows(1);

  try {
    sheet.autoResizeColumns(1, colCount);
  } catch (err) {}

  // Enforce read-only protection so shared users only view the backup mirror
  try {
    var protection = sheet.protect().setDescription('9th NAF Read-Only CA Backup (Managed by PostgreSQL Sync)');
    var me = Session.getEffectiveUser();
    protection.addEditor(me);
    protection.removeEditors(protection.getEditors());
    if (protection.canDomainEdit()) protection.setDomainEdit(false);
  } catch (err) {}

  return jsonOut({
    ok: true,
    action: 'sync_ca_backup',
    rowCount: rows.length,
    sheetName: tabName,
    syncedAt: new Date().toISOString()
  });
}

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    // Optional one-way read-only Google Sheets CA backup (PostgreSQL -> Sheets)
    if (payload.action === 'sync_ca_backup') {
      return handleCaSheetsBackup(payload);
    }

    var claims = verifyUploadToken(payload.uploadToken);

    var type = claims.type;
    var fileName = claims.fileName;
    var mimeType = claims.mimeType;
    var uploadId = claims.uploadId;
    var maxBytes = claims.maxBytes;
    var cache = CacheService.getScriptCache();
    var sessionKey = 'up_' + uploadId;
    var doneKey = 'done_' + uploadId;

    // 1) Abort / cancel active upload and clean up any temp files immediately
    if (payload.action === 'abort') {
      var abortRaw = cache.get(sessionKey);
      if (abortRaw) {
        try {
          var abortState = JSON.parse(abortRaw);
          if (abortState && abortState.mode === 'resumable' && abortState.sessionUrl) {
            cancelResumableSession(abortState.sessionUrl);
          }
        } catch (err) {
          // Best-effort abort
        }
        cache.remove(sessionKey);
      }
      cleanupTempFiles(getFolder(type), uploadId, []);
      return jsonOut({ ok: true, aborted: true, uploadId: uploadId });
    }

    // 2) Chunked upload (primary: Drive v3 resumable streaming; fallback: __tmp_* files)
    if (payload.action === 'chunk') {
      var chunkIndex = Number(payload.chunkIndex);
      var totalChunks = Number(payload.totalChunks);
      var totalSize = Number(payload.totalSize) || 0;
      var base64Chunk = String(payload.base64Chunk || '').replace(/\s+/g, '');

      if (
        !Number.isInteger(chunkIndex) ||
        chunkIndex < 0 ||
        !Number.isInteger(totalChunks) ||
        totalChunks <= 0 ||
        chunkIndex >= totalChunks ||
        !base64Chunk
      ) {
        return jsonOut({ ok: false, error: 'Invalid chunk parameters.' });
      }
      if (totalSize > maxBytes) {
        return jsonOut({ ok: false, error: 'File exceeds the maximum allowed upload size.' });
      }

      // Idempotent return if this upload already finalized (e.g., client retried last chunk)
      var alreadyDone = cache.get(doneKey);
      if (alreadyDone) {
        return jsonOut(JSON.parse(alreadyDone));
      }

      var rawState = cache.get(sessionKey);
      var state = null;
      if (rawState) {
        try {
          state = JSON.parse(rawState);
        } catch (err) {
          state = null;
        }
      }

      // Try initiating Drive v3 resumable upload on chunk 0 (streams straight to Drive, zero __tmp_* files)
      if (!state && chunkIndex === 0 && totalSize > 0) {
        var firstChunkBytes = Utilities.base64Decode(base64Chunk);
        var alignedForResumable =
          totalChunks === 1 || firstChunkBytes.length % DRIVE_RESUMABLE_QUANTUM === 0;
        if (alignedForResumable) {
          var sessionUrl = startResumableUpload(type, fileName, mimeType, totalSize);
          if (sessionUrl) {
            state = {
              mode: 'resumable',
              sessionUrl: sessionUrl,
              totalSize: totalSize,
              chunkSize: firstChunkBytes.length,
              nextByte: 0,
            };
            cache.put(sessionKey, JSON.stringify(state), CACHE_SESSION_TTL_SEC);
            try {
              var firstRes = uploadResumableChunk(state, firstChunkBytes, 0, totalSize, mimeType);
              firstChunkBytes = null;
              if (firstRes.status === 'complete') {
                setPublicViewPermission(firstRes.file.id);
                var doneFirst = buildFileResult(
                  firstRes.file.id,
                  firstRes.file.name || fileName,
                  firstRes.file.mimeType || mimeType,
                  firstRes.file.size || totalSize,
                  'resumable',
                  true
                );
                cache.remove(sessionKey);
                cache.put(doneKey, JSON.stringify(doneFirst), CACHE_DONE_TTL_SEC);
                return jsonOut(doneFirst);
              }
              state.nextByte = firstRes.nextByte;
              cache.put(sessionKey, JSON.stringify(state), CACHE_SESSION_TTL_SEC);
              return jsonOut({
                ok: true,
                mode: 'resumable',
                chunkIndex: 0,
                uploadId: uploadId,
                nextByte: state.nextByte,
              });
            } catch (resumableErr) {
              cancelResumableSession(sessionUrl);
              cache.remove(sessionKey);
              throw resumableErr;
            }
          }
        }
        // Resumable unavailable or unaligned -> mark temp fallback mode and store chunk 0
        state = { mode: 'temp', totalChunks: totalChunks };
        cache.put(sessionKey, JSON.stringify(state), CACHE_SESSION_TTL_SEC);
      }

      if (state && state.mode === 'resumable') {
        var expectedChunkSize = Number(state.chunkSize) || 0;
        var startByte = chunkIndex * expectedChunkSize;
        if (startByte < state.nextByte) {
          // Idempotent retry of a chunk already accepted by Drive
          return jsonOut({
            ok: true,
            mode: 'resumable',
            skipped: true,
            chunkIndex: chunkIndex,
            uploadId: uploadId,
            nextByte: state.nextByte,
          });
        }
        if (startByte !== state.nextByte) {
          throw new Error('Chunk arrived out of order. Please retry the upload.');
        }

        var chunkBytes = Utilities.base64Decode(base64Chunk);
        base64Chunk = null;
        try {
          var stepRes = uploadResumableChunk(state, chunkBytes, startByte, state.totalSize, mimeType);
          chunkBytes = null;
          if (stepRes.status === 'complete') {
            setPublicViewPermission(stepRes.file.id);
            var doneResult = buildFileResult(
              stepRes.file.id,
              stepRes.file.name || fileName,
              stepRes.file.mimeType || mimeType,
              stepRes.file.size || state.totalSize,
              'resumable',
              true
            );
            cache.remove(sessionKey);
            cache.put(doneKey, JSON.stringify(doneResult), CACHE_DONE_TTL_SEC);
            return jsonOut(doneResult);
          }
          state.nextByte = stepRes.nextByte;
          cache.put(sessionKey, JSON.stringify(state), CACHE_SESSION_TTL_SEC);
          return jsonOut({
            ok: true,
            mode: 'resumable',
            chunkIndex: chunkIndex,
            uploadId: uploadId,
            nextByte: state.nextByte,
          });
        } catch (stepErr) {
          cancelResumableSession(state.sessionUrl);
          cache.remove(sessionKey);
          throw stepErr;
        }
      }

      // Fallback temp-file chunk storage
      var targetFolder = getFolder(type);
      var tempName = formatPartName(uploadId, chunkIndex);
      targetFolder.createFile(tempName, base64Chunk, MimeType.PLAIN_TEXT);
      return jsonOut({ ok: true, mode: 'temp', chunkIndex: chunkIndex, uploadId: uploadId });
    }

    // 3) Assemble __tmp_* chunks (no byte-by-byte bytes.push() loops) with guaranteed cleanup
    if (payload.action === 'complete') {
      var doneCached = cache.get(doneKey);
      if (doneCached) {
        return jsonOut(JSON.parse(doneCached));
      }

      var expectedChunks = Number(payload.totalChunks);
      if (!Number.isInteger(expectedChunks) || expectedChunks <= 0) {
        return jsonOut({ ok: false, error: 'Invalid complete parameters.' });
      }

      var folder = getFolder(type);
      var tempFiles = [];
      try {
        var base64Parts = [];
        var hasMidStreamPadding = false;

        for (var i = 0; i < expectedChunks; i++) {
          var partName = formatPartName(uploadId, i);
          var iter = folder.getFilesByName(partName);
          if (!iter.hasNext()) {
            throw new Error('Missing upload chunk ' + i + '. Please retry the upload.');
          }
          var tf = iter.next();
          tempFiles.push(tf);
          var partText = tf.getBlob().getDataAsString().replace(/\s+/g, '');
          if (i < expectedChunks - 1 && partText.charAt(partText.length - 1) === '=') {
            hasMidStreamPadding = true;
          }
          base64Parts.push(partText);
        }

        var decodedBytes;
        if (!hasMidStreamPadding) {
          // Fast single-join decode when non-final chunks are multiples of 3 bytes (e.g., 3 MB)
          var combinedBase64 = base64Parts.join('');
          base64Parts = null;
          decodedBytes = Utilities.base64Decode(combinedBase64);
          combinedBase64 = null;
        } else {
          // Safe fallback for unaligned chunks using a single pre-sized Int8Array (no bytes.push loop)
          var decodedParts = [];
          var totalLen = 0;
          for (var p = 0; p < base64Parts.length; p++) {
            var partBytes = Utilities.base64Decode(base64Parts[p]);
            base64Parts[p] = null;
            totalLen += partBytes.length;
            decodedParts.push(partBytes);
          }
          base64Parts = null;
          if (totalLen > maxBytes) {
            throw new Error('File exceeds the maximum allowed upload size.');
          }
          var merged = new Int8Array(totalLen);
          var offset = 0;
          for (var k = 0; k < decodedParts.length; k++) {
            merged.set(decodedParts[k], offset);
            offset += decodedParts[k].length;
            decodedParts[k] = null;
          }
          decodedParts = null;
          decodedBytes = Array.from(merged);
          merged = null;
        }

        if (decodedBytes.length > maxBytes) {
          throw new Error('File exceeds the maximum allowed upload size.');
        }

        var assembledBlob = Utilities.newBlob(decodedBytes, mimeType, fileName);
        decodedBytes = null;
        var result = finalizeDriveFile(folder, assembledBlob, 'temp_assembled');
        cache.remove(sessionKey);
        cache.put(doneKey, JSON.stringify(result), CACHE_DONE_TTL_SEC);
        return jsonOut(result);
      } finally {
        // Always clean up __tmp_* chunk files on both success and error paths
        cleanupTempFiles(folder, uploadId, tempFiles);
        cache.remove(sessionKey);
      }
    }

    // 4) Single-shot upload (small files <= 4 MB)
    var base64Data = String(payload.base64Data || '')
      .replace(/^data:[^;]+;base64,/, '')
      .replace(/\s+/g, '');
    if (!base64Data) {
      return jsonOut({ ok: false, error: 'Missing file data.' });
    }
    var decoded = Utilities.base64Decode(base64Data);
    base64Data = null;
    if (decoded.length > maxBytes) {
      return jsonOut({ ok: false, error: 'File exceeds the maximum allowed upload size.' });
    }
    var singleFolder = getFolder(type);
    var blob = Utilities.newBlob(decoded, mimeType, fileName);
    decoded = null;
    return jsonOut(finalizeDriveFile(singleFolder, blob, 'single'));
  } catch (err) {
    return jsonOut({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

/**
 * Run this function ONCE from the Apps Script Editor toolbar (Select -> Run -> Review permissions)
 * after pasting or updating this script so Google prompts for Drive + Spreadsheets OAuth scopes.
 * Then Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy.
 */
function authorizeBackupPermissions() {
  var props = PropertiesService.getScriptProperties();
  var caId = String(props.getProperty('CA_FOLDER_ID') || '').trim();
  var lenId = String(props.getProperty('LEN_FOLDER_ID') || '').trim();
  var sheetId = String(props.getProperty('CA_BACKUP_SHEET_ID') || '').trim();

  if (caId) DriveApp.getFolderById(caId).getName();
  else DriveApp.getRootFolder().getName();
  if (lenId) DriveApp.getFolderById(lenId).getName();

  if (!sheetId) {
    throw new Error('CA_BACKUP_SHEET_ID is not set in Script Properties.');
  }
  var ss = SpreadsheetApp.openById(sheetId);
  var req = UrlFetchApp.getRequest('https://www.googleapis.com/');
  return {
    ok: true,
    spreadsheetName: ss.getName(),
    oauthReady: Boolean(ScriptApp.getOAuthToken() && req),
    nextStep: 'Now click Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy.'
  };
}

