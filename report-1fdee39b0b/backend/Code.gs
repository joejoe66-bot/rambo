/**
 * 聊天報告簿 後台（Google Apps Script）
 * 文字存在 Google Sheet，截圖存在 Google Drive。
 * 第一次使用：執行 setup，再部署成網頁應用程式，然後執行 showPassword 抄下密碼。
 * 這個檔案沒有任何密碼；密碼只存在你自己的指令碼屬性。
 */
const HEAD = ['id', '題目', '日期', '更新時間', '版本', '已刪除', '截圖數', '內容（請勿修改）'];
const CHUNK = 45000;

function setup() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('SHEET')) {
    const ss = SpreadsheetApp.create('聊天報告簿 資料庫');
    const s = ss.getSheets()[0];
    s.setName('報告');
    s.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
    s.setFrozenRows(1);
    p.setProperty('SHEET', ss.getId());
  }
  if (!p.getProperty('FOLDER')) p.setProperty('FOLDER', DriveApp.createFolder('聊天報告簿 截圖').getId());
  if (!p.getProperty('KEY')) p.setProperty('KEY', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40));
  Logger.log('設定完成。請自己執行 showPassword 看密碼。');
}

/** 部署後填上部署作業 ID（只填在你自己的 Apps Script，不要放上 GitHub） */
const DEPLOY_ID = '';

/** 看秘密連結時執行這個。連結等於密碼，不要截圖或轉傳給別人 */
function showLink() {
  if (!DEPLOY_ID) throw new Error('請先填上 DEPLOY_ID');
  Logger.log('https://joejoe66-bot.github.io/rambo/report-1fdee39b0b/#s=' + DEPLOY_ID + '.' + PropertiesService.getScriptProperties().getProperty('KEY'));
}

/** 看密碼時執行這個（畫面會顯示密碼，不要截圖給別人） */
function showPassword() {
  const p = PropertiesService.getScriptProperties();
  Logger.log('密碼：' + p.getProperty('KEY'));
  Logger.log('資料庫：https://docs.google.com/spreadsheets/d/' + p.getProperty('SHEET'));
}

/** 密碼外洩時執行這個，所有裝置都要重新輸入；再執行 showPassword 看新密碼 */
function changePassword() {
  PropertiesService.getScriptProperties().deleteProperty('KEY');
  setup();
}

function doGet() { return ContentService.createTextOutput('聊天報告簿後台運作中'); }

function doPost(e) {
  let out;
  try {
    const q = JSON.parse(e.postData.contents);
    const key = PropertiesService.getScriptProperties().getProperty('KEY');
    if (!key || typeof q.key !== 'string' || q.key !== key) out = { error: 'auth' };
    else {
      const api = { list_, getReport_, saveReport_, removeReport_, putImage_, getImage_, getDoc_ };
      const f = Object.prototype.hasOwnProperty.call(api, q.fn + '_') ? api[q.fn + '_'] : null;
      out = f ? { ok: f.apply(null, q.args || []) } : { error: 'fn' };
    }
  } catch (err) { out = { error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_() { return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET')).getSheetByName('報告'); }
function folder_() { return DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER')); }
function id_(x) { if (!/^[a-z0-9]{6,40}$/.test(String(x))) throw new Error('id'); return String(x); }
/* 前面加 ~，避免 Sheet 把文字當成公式或日期 */
function safe_(t) { return '~' + String(t == null ? '' : t); }

function rows_(s) {
  const n = s.getLastRow() - 1;
  return n < 1 ? [] : s.getRange(2, 1, n, 7).getValues();
}
function find_(s, id) { const i = rows_(s).findIndex(r => String(r[0]) === '~' + id); return i < 0 ? 0 : i + 2; }

function list_() {
  return rows_(sheet_()).filter(r => r[0]).map(r => ({ id: String(r[0]).slice(1), rev: Number(r[4]), deleted: !!Number(r[5]) }));
}
function read_(s, row) {
  const w = s.getLastColumn() - 7;
  return JSON.parse(s.getRange(row, 8, 1, w).getValues()[0].filter(x => x !== '').map(x => String(x).slice(1)).join(''));
}
function getReport_(id) {
  const s = sheet_(), row = find_(s, id_(id));
  if (!row) throw new Error('missing');
  return { rev: Number(s.getRange(row, 5).getValue()), report: read_(s, row) };
}
/** base 是裝置上次看到的版本；不同就表示另一部裝置改過 */
function saveReport_(r, base) {
  id_(r.id);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const s = sheet_(), row = find_(s, r.id) || s.getLastRow() + 1;
    const old = row <= s.getLastRow() ? Number(s.getRange(row, 5).getValue()) : 0;
    if (old !== Number(base || 0)) return { conflict: true, rev: old };
    const j = JSON.stringify(r), parts = [];
    for (let i = 0; i < j.length; i += CHUNK) parts.push('~' + j.slice(i, i + CHUNK));
    const n = (r.secs || []).reduce((a, x) => a + x.imgs.length, 0);
    const w = Math.max(HEAD.length, s.getLastColumn(), 7 + parts.length);
    const v = ['~' + r.id, safe_(r.title), safe_(r.date), new Date(), old + 1, 0, n].concat(parts);
    while (v.length < w) v.push('');
    if (s.getMaxColumns() < w) s.insertColumnsAfter(s.getMaxColumns(), w - s.getMaxColumns());
    s.getRange(row, 1, 1, w).setValues([v]);
    SpreadsheetApp.flush();
    return { rev: old + 1 };
  } finally { lock.releaseLock(); }
}
/** 截圖移到 Google Drive 垃圾桶，30 日內可以救回 */
function removeReport_(id, base) {
  id_(id);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const s = sheet_(), row = find_(s, id);
    if (!row) return { rev: 0 };
    const rev = Number(s.getRange(row, 5).getValue());
    if (rev !== Number(base || 0)) return { conflict: true, rev };
    const f = folder_(), used = {};
    /* 其他報告也在用的截圖要留下 */
    rows_(s).forEach((r, i) => { if (r[0] && i + 2 !== row && !Number(r[5])) read_(s, i + 2).secs.forEach(x => x.imgs.forEach(m => { used[m.id] = 1; })); });
    read_(s, row).secs.forEach(x => x.imgs.forEach(i => { if (used[i.id]) return; const q = f.getFilesByName(id_(i.id) + '.jpg'); while (q.hasNext()) q.next().setTrashed(true); }));
    s.getRange(row, 5, 1, 2).setValues([[rev + 1, 1]]);
    SpreadsheetApp.flush();
    return { rev: rev + 1 };
  } finally { lock.releaseLock(); }
}
function putImage_(id, b64) {
  const name = id_(id) + '.jpg', f = folder_();
  if (!f.getFilesByName(name).hasNext()) f.createFile(Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', name));
  return true;
}
function getImage_(id) {
  const q = folder_().getFilesByName(id_(id) + '.jpg');
  return q.hasNext() ? Utilities.base64Encode(q.next().getBlob().getBytes()) : null;
}

/** 讀取一份 Google 文件或 Word 檔，原件不會改動 */
function getDoc_(id) {
  if (!/^[\w-]{20,}$/.test(String(id))) throw new Error('doc-open');
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  let f;
  try { f = DriveApp.getFileById(id); } catch (e) { throw new Error('doc-open'); }
  const type = f.getMimeType();
  let bytes;
  if (type === DOCX) bytes = f.getBlob().getBytes();
  else if (type === 'application/vnd.google-apps.document') {
    const r = UrlFetchApp.fetch('https://docs.google.com/document/d/' + id + '/export?format=docx', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error(r.getResponseCode() === 413 ? 'doc-size' : 'doc-open');
    bytes = r.getBlob().getBytes();
  } else throw new Error('doc-type');
  if (bytes.length > 34e6) throw new Error('doc-size');
  return { name: f.getName().replace(/\.docx$/i, ''), data: Utilities.base64Encode(bytes) };
}

/** 更新後執行一次，讓 Google 詢問讀取文件的授權 */
function authorize() {
  UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true });
  DriveApp.getRootFolder();
  Logger.log('授權完成');
}
