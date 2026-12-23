/**
 * 苦手克服クイズ 学習ログ追記用 Google Apps Script（第2弾用雛形）
 *
 * セットアップ手順:
 * 1. 新しい Google スプレッドシートを作成し、「拡張機能 → Apps Script」を開く
 * 2. このファイルの内容を貼り付けて保存する
 * 3. 任意の合言葉を使う場合: プロジェクト設定 → スクリプト プロパティに
 *    QUIZ_SYNC_TOKEN = （任意の文字列）を追加する
 * 4. 「デプロイ → 新しいデプロイ → 種類: ウェブアプリ」
 *    - 実行するユーザー: 自分
 *    - アクセスできるユーザー: 全員
 * 5. 発行された URL をアプリの「設定・データ管理・同期」欄へ入力する
 */

const SHEET_NAME = 'quiz_logs';
const HEADERS = [
  'event_id',
  'question_id',
  'subject',
  'unit',
  'status',
  'ok_count',
  'ng_count',
  'reviewed_at',
  'device_label',
  'received_at'
];

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);

    const expectedToken = PropertiesService.getScriptProperties().getProperty('QUIZ_SYNC_TOKEN');
    if (expectedToken && payload.token !== expectedToken) {
      return jsonOut({ ok: false, error: 'unauthorized' });
    }

    const events = Array.isArray(payload.events)
      ? payload.events
      : payload.event_id
        ? [payload]
        : [];

    if (events.length === 0) {
      return jsonOut({ ok: true, added: 0 });
    }

    const sheet = getOrCreateSheet_();
    const existingIds = getExistingEventIds_(sheet);
    const receivedAt = new Date().toISOString();
    const rowsToAppend = [];

    events.forEach(function (ev) {
      const id = String(ev.event_id || '').trim();
      if (!id || existingIds.has(id)) return;
      existingIds.add(id);
      rowsToAppend.push([
        id,
        String(ev.question_id || ''),
        String(ev.subject || ''),
        String(ev.unit || ''),
        String(ev.status || ''),
        Number(ev.ok_count || 0),
        Number(ev.ng_count || 0),
        String(ev.reviewed_at || ''),
        String(ev.device_label || ''),
        receivedAt
      ]);
    });

    if (rowsToAppend.length > 0) {
      sheet
        .getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, HEADERS.length)
        .setValues(rowsToAppend);
    }

    return jsonOut({ ok: true, added: rowsToAppend.length });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return jsonOut({ ok: true, service: 'quiz-log-sync' });
}

function getOrCreateSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getExistingEventIds_(sheet) {
  const lastRow = sheet.getLastRow();
  const ids = new Set();
  if (lastRow <= 1) return ids;
  const values = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  values.forEach(function (row) {
    const val = String(row[0] || '').trim();
    if (val) ids.add(val);
  });
  return ids;
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
