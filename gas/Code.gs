/**
 * 弱点攻略がんばりドリル（v3）クラウド双方向同期用 Google Apps Script
 *
 * セットアップ手順:
 * 1. 新しい Google スプレッドシートを作成し、「拡張機能 → Apps Script」を開く
 * 2. このファイルの内容を貼り付けて保存する
 * 3. 合言葉を設定する（推奨）: プロジェクト設定 → スクリプト プロパティに
 *    QUIZ_SYNC_TOKEN = （任意の文字列）を追加する
 * 4. 「デプロイ → 新しいデプロイ → 種類: ウェブアプリ」
 *    （既存更新時は「デプロイ → デプロイを管理 → 編集 → バージョン: 新バージョン → デプロイ」）
 *    - 実行するユーザー: 自分
 *    - アクセスできるユーザー: 全員
 * 5. 発行された URL と合言葉をアプリの「設定 → クラウド同期」欄へ入力して保存する
 *    （既存履歴がある場合は「ローカル履歴を送信（初回移行）」を1回実行）
 *
 * シート構成（初回同期時に自動作成・不足列はヘッダー自動拡張）:
 * - quiz_logs  : 学習・チェック・フラグ変更・相談メモイベントの追記ログ（event_id で重複排除）
 * - quiz_state : 1問1行の最新状態マスター（生徒スコア・保護者チェック・フラグ・相談メモを独立管理）
 *                ※ question_id = "__APP__" 行にアプリ全体への保護者メモを保存
 */

const LOGS_SHEET_NAME = 'quiz_logs';
const LOGS_HEADERS = [
  'event_id',
  'question_id',
  'subject',
  'unit',
  'mode',
  'status',
  'elapsed_ms',
  'wrong_picks',
  'reasons',
  'memo',
  'flag_value',
  'reviewed_at',
  'device_label',
  'received_at'
];

const STATE_SHEET_NAME = 'quiz_state';
const STATE_HEADERS = [
  'question_id',
  'subject',
  'unit',
  'student_status',
  'ok_count',
  'mid_count',
  'ng_count',
  'streak_ok',
  'first_try_ok_count',
  'last_ms',
  'avg_ms',
  'wrong_picks',
  'student_reviewed_at',
  'parent_status',
  'parent_ok_count',
  'parent_ng_count',
  'parent_streak_ok',
  'parent_reasons',
  'parent_memo',
  'parent_reviewed_at',
  'flag_override',
  'flag_updated_at',
  'updated_at',
  'review_comment',
  'review_comment_at'
];

function doGet() {
  return jsonOut({ ok: true, service: 'quiz-sync-v3', version: 3 });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);

    const expectedToken = PropertiesService.getScriptProperties().getProperty('QUIZ_SYNC_TOKEN');
    if (expectedToken && payload.token !== expectedToken) {
      return jsonOut({ ok: false, error: 'unauthorized' });
    }

    const action = String(payload.action || 'sync');
    const nowIso = new Date().toISOString();

    const logsSheet = getOrCreateSheet_(LOGS_SHEET_NAME, LOGS_HEADERS);
    const stateSheet = getOrCreateSheet_(STATE_SHEET_NAME, STATE_HEADERS);

    const stateMap = loadStateMap_(stateSheet);
    let stateDirty = false;
    let seeded = 0;
    let added = 0;

    if (action === 'seed' && payload.seed && typeof payload.seed === 'object') {
      seeded = applySeedToState_(stateMap, payload.seed, nowIso);
      if (seeded > 0) stateDirty = true;
    }

    const rawEvents = Array.isArray(payload.events)
      ? payload.events
      : payload.event_id
        ? [payload]
        : [];

    if (rawEvents.length > 0) {
      const existingIds = getExistingEventIds_(logsSheet);
      const uniqueEvents = [];
      rawEvents.forEach(function (ev) {
        if (!ev || typeof ev !== 'object') return;
        const id = String(ev.event_id || '').trim();
        if (!id || existingIds.has(id)) return;
        existingIds.add(id);
        uniqueEvents.push(ev);
      });

      uniqueEvents.sort(function (a, b) {
        return toEpochMs_(a.reviewed_at) - toEpochMs_(b.reviewed_at);
      });

      const rowsToAppend = [];
      uniqueEvents.forEach(function (ev) {
        const mode = String(ev.mode || 'student').trim();
        const wrongPicksStr = joinList_(ev.wrong_picks);
        const reasonsStr = joinList_(ev.reasons);
        const flagStr = mode === 'flag' ? asFlagStr_(ev.flag_value) : '';
        const reviewedAt = asIsoString_(ev.reviewed_at) || nowIso;

        rowsToAppend.push([
          String(ev.event_id || '').trim(),
          String(ev.question_id || '').trim(),
          String(ev.subject || ''),
          String(ev.unit || ''),
          mode,
          String(ev.status || ''),
          Number(ev.elapsed_ms || 0) || 0,
          wrongPicksStr,
          reasonsStr,
          String(ev.memo || ''),
          flagStr,
          reviewedAt,
          String(ev.device_label || ''),
          nowIso
        ]);

        if (applyEventToState_(stateMap, ev, nowIso)) {
          stateDirty = true;
        }
      });

      if (rowsToAppend.length > 0) {
        logsSheet
          .getRange(logsSheet.getLastRow() + 1, 1, rowsToAppend.length, LOGS_HEADERS.length)
          .setValues(rowsToAppend);
        added = rowsToAppend.length;
      }
    }

    if (stateDirty) {
      saveStateMap_(stateSheet, stateMap);
    }

    return jsonOut({
      ok: true,
      added: added,
      seeded: seeded,
      server_time: nowIso,
      state: buildClientState_(stateMap)
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

function asIsoString_(v) {
  if (v instanceof Date) {
    return isNaN(v.getTime()) ? '' : v.toISOString();
  }
  return String(v === null || v === undefined ? '' : v).trim();
}

function asFlagStr_(v) {
  if (v === true || String(v).toLowerCase() === 'true') return 'true';
  if (v === false || String(v).toLowerCase() === 'false') return 'false';
  return '';
}

function toEpochMs_(v) {
  const s = asIsoString_(v);
  if (!s) return 0;
  const ms = Date.parse(s);
  return isNaN(ms) ? 0 : ms;
}

function toNonNegInt_(v) {
  const n = Number(v);
  return isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function splitList_(v) {
  if (Array.isArray(v)) {
    return v.map(function (x) { return String(x || '').trim(); }).filter(Boolean);
  }
  const s = String(v === null || v === undefined ? '' : v).trim();
  if (!s) return [];
  return s.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
}

function joinList_(v) {
  return splitList_(v).join(',');
}

function mergeUniqueList_(baseList, addList, limit) {
  const seen = new Set();
  const out = [];
  baseList.concat(addList).forEach(function (item) {
    const s = String(item || '').trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  });
  return limit > 0 && out.length > limit ? out.slice(-limit) : out;
}

function createEmptyStateRow_(qid) {
  return {
    question_id: qid,
    subject: '',
    unit: '',
    student_status: 'unseen',
    ok_count: 0,
    mid_count: 0,
    ng_count: 0,
    streak_ok: 0,
    first_try_ok_count: 0,
    last_ms: 0,
    avg_ms: 0,
    wrong_picks: '',
    student_reviewed_at: '',
    parent_status: '',
    parent_ok_count: 0,
    parent_ng_count: 0,
    parent_streak_ok: 0,
    parent_reasons: '',
    parent_memo: '',
    parent_reviewed_at: '',
    flag_override: '',
    flag_updated_at: '',
    updated_at: '',
    review_comment: '',
    review_comment_at: ''
  };
}

function getOrCreateStateRow_(stateMap, qid, subject, unit) {
  if (!stateMap[qid]) {
    stateMap[qid] = createEmptyStateRow_(qid);
  }
  const row = stateMap[qid];
  if (subject) row.subject = String(subject);
  if (unit) row.unit = String(unit);
  return row;
}

function applyEventToState_(stateMap, ev, nowIso) {
  const qid = String(ev.question_id || '').trim();
  if (!qid) return false;
  const row = getOrCreateStateRow_(stateMap, qid, ev.subject, ev.unit);
  const mode = String(ev.mode || 'student').trim();
  const status = String(ev.status || '').trim();
  const reviewedAt = asIsoString_(ev.reviewed_at) || nowIso;
  const evMs = toEpochMs_(reviewedAt);

  if (mode === 'student') {
    const prevAttempts = row.ok_count + row.mid_count + row.ng_count;
    const newAttempts = prevAttempts + 1;
    if (status === 'ok') row.ok_count += 1;
    else if (status === 'mid') row.mid_count += 1;
    else if (status === 'ng') row.ng_count += 1;

    const elapsedMs = toNonNegInt_(ev.elapsed_ms);
    if (elapsedMs > 0) {
      row.avg_ms = Math.round(((row.avg_ms * prevAttempts) + elapsedMs) / newAttempts);
      row.last_ms = elapsedMs;
    }

    if (ev.first_try_ok === true || (status === 'ok' && ev.first_try_ok !== false)) {
      row.first_try_ok_count += 1;
    }

    const mergedWrong = mergeUniqueList_(splitList_(row.wrong_picks), splitList_(ev.wrong_picks), 10);
    row.wrong_picks = mergedWrong.join(',');

    if (evMs >= toEpochMs_(row.student_reviewed_at)) {
      row.student_status = status || row.student_status || 'unseen';
      row.streak_ok = status === 'ok' ? row.streak_ok + 1 : 0;
      row.student_reviewed_at = reviewedAt;
    }
    row.updated_at = nowIso;
    return true;
  }

  if (mode === 'parent') {
    const isOk = status === 'ok';
    if (isOk) row.parent_ok_count += 1;
    else row.parent_ng_count += 1;

    if (evMs >= toEpochMs_(row.parent_reviewed_at)) {
      row.parent_status = isOk ? 'ok' : 'ng';
      row.parent_streak_ok = isOk ? row.parent_streak_ok + 1 : 0;
      row.parent_reasons = isOk ? '' : joinList_(ev.reasons);
      row.parent_memo = isOk ? '' : String(ev.memo || '').trim();
      row.parent_reviewed_at = reviewedAt;
    }

    if (!isOk && evMs >= toEpochMs_(row.flag_updated_at)) {
      row.flag_override = 'true';
      row.flag_updated_at = reviewedAt;
    }
    row.updated_at = nowIso;
    return true;
  }

  if (mode === 'flag') {
    const flagStr = asFlagStr_(ev.flag_value);
    if (!flagStr) return false;
    if (evMs >= toEpochMs_(row.flag_updated_at)) {
      row.flag_override = flagStr;
      row.flag_updated_at = reviewedAt;
      row.updated_at = nowIso;
      return true;
    }
    return false;
  }

  if (mode === 'comment') {
    if (evMs >= toEpochMs_(row.review_comment_at)) {
      row.review_comment = String(ev.memo || '').trim();
      row.review_comment_at = reviewedAt;
      row.updated_at = nowIso;
      return true;
    }
    return false;
  }

  return false;
}

function applySeedToState_(stateMap, seed, nowIso) {
  const records = seed && seed.records && typeof seed.records === 'object' ? seed.records : {};
  const flags = seed && seed.flags && typeof seed.flags === 'object' ? seed.flags : {};
  const flagTimes = seed && seed.flag_updated_at && typeof seed.flag_updated_at === 'object' ? seed.flag_updated_at : {};
  const comments = seed && seed.comments && typeof seed.comments === 'object' ? seed.comments : {};
  const meta = seed && seed.meta && typeof seed.meta === 'object' ? seed.meta : {};

  let changedCount = 0;

  Object.keys(records).forEach(function (qid) {
    const rec = records[qid];
    if (!qid || !rec || typeof rec !== 'object') return;
    const m = meta[qid] || {};
    const row = getOrCreateStateRow_(stateMap, qid, m.subject, m.unit);
    let touched = false;

    const sAt = asIsoString_(rec.last_reviewed_at);
    const sAttempts = toNonNegInt_(rec.ok_count) + toNonNegInt_(rec.mid_count) + toNonNegInt_(rec.ng_count);
    const rowAttempts = row.ok_count + row.mid_count + row.ng_count;
    const sMs = toEpochMs_(sAt);
    const rMs = toEpochMs_(row.student_reviewed_at);
    if ((sAttempts > 0 || sAt) && (rMs === 0 && rowAttempts === 0 || sMs > rMs)) {
      row.student_status = String(rec.last_status || 'unseen');
      row.ok_count = toNonNegInt_(rec.ok_count);
      row.mid_count = toNonNegInt_(rec.mid_count);
      row.ng_count = toNonNegInt_(rec.ng_count);
      row.streak_ok = toNonNegInt_(rec.streak_ok);
      row.first_try_ok_count = toNonNegInt_(rec.first_try_ok_count);
      row.last_ms = toNonNegInt_(rec.last_ms);
      row.avg_ms = toNonNegInt_(rec.avg_ms);
      row.wrong_picks = mergeUniqueList_(splitList_(row.wrong_picks), splitList_(rec.wrong_picks), 10).join(',');
      row.student_reviewed_at = sAt || row.student_reviewed_at || nowIso;
      touched = true;
    }

    const p = rec.parent && typeof rec.parent === 'object' ? rec.parent : null;
    if (p) {
      const pAt = asIsoString_(p.last_reviewed_at);
      const pAttempts = toNonNegInt_(p.ok_count) + toNonNegInt_(p.ng_count);
      const rowPAttempts = row.parent_ok_count + row.parent_ng_count;
      const pMs = toEpochMs_(pAt);
      const rowPMs = toEpochMs_(row.parent_reviewed_at);
      if ((pAttempts > 0 || pAt) && (rowPMs === 0 && rowPAttempts === 0 || pMs > rowPMs)) {
        row.parent_status = p.last_status === 'ok' || p.last_status === 'ng' ? p.last_status : '';
        row.parent_ok_count = toNonNegInt_(p.ok_count);
        row.parent_ng_count = toNonNegInt_(p.ng_count);
        row.parent_streak_ok = toNonNegInt_(p.streak_ok);
        row.parent_reasons = joinList_(p.last_reasons);
        row.parent_memo = String(p.memo || '').trim();
        row.parent_reviewed_at = pAt || row.parent_reviewed_at || nowIso;
        touched = true;
      }
    }

    if (touched) {
      row.updated_at = nowIso;
      changedCount += 1;
    }
  });

  Object.keys(flags).forEach(function (qid) {
    const flagStr = asFlagStr_(flags[qid]);
    if (!qid || !flagStr) return;
    const m = meta[qid] || {};
    const row = getOrCreateStateRow_(stateMap, qid, m.subject, m.unit);
    const fAt = asIsoString_(flagTimes[qid]) || nowIso;
    const fMs = toEpochMs_(fAt);
    const rowFMs = toEpochMs_(row.flag_updated_at);
    if (!row.flag_override || fMs > rowFMs) {
      row.flag_override = flagStr;
      row.flag_updated_at = fAt;
      row.updated_at = nowIso;
      changedCount += 1;
    }
  });

  Object.keys(comments).forEach(function (qid) {
    const cObj = comments[qid];
    if (!qid || !cObj || typeof cObj !== 'object') return;
    const m = meta[qid] || {};
    const row = getOrCreateStateRow_(stateMap, qid, m.subject, m.unit);
    const cAt = asIsoString_(cObj.updated_at) || nowIso;
    const cMs = toEpochMs_(cAt);
    const rowCMs = toEpochMs_(row.review_comment_at);
    if (!row.review_comment_at || cMs > rowCMs) {
      row.review_comment = String(cObj.text || '').trim();
      row.review_comment_at = cAt;
      row.updated_at = nowIso;
      changedCount += 1;
    }
  });

  return changedCount;
}

function buildClientState_(stateMap) {
  const records = {};
  const flags = {};
  const flagUpdatedAt = {};
  const comments = {};

  Object.keys(stateMap).forEach(function (qid) {
    const row = stateMap[qid];
    const hasStudent =
      row.student_status && row.student_status !== 'unseen' ||
      row.ok_count > 0 ||
      row.mid_count > 0 ||
      row.ng_count > 0 ||
      Boolean(row.student_reviewed_at);
    const hasParent =
      row.parent_status === 'ok' ||
      row.parent_status === 'ng' ||
      row.parent_ok_count > 0 ||
      row.parent_ng_count > 0 ||
      Boolean(row.parent_reviewed_at);

    if (hasStudent || hasParent) {
      const rec = {
        last_status: row.student_status || 'unseen',
        ok_count: row.ok_count,
        mid_count: row.mid_count,
        ng_count: row.ng_count,
        streak_ok: row.streak_ok,
        first_try_ok_count: row.first_try_ok_count,
        last_ms: row.last_ms,
        avg_ms: row.avg_ms,
        wrong_picks: splitList_(row.wrong_picks),
        last_reviewed_at: row.student_reviewed_at
      };
      if (hasParent) {
        rec.parent = {
          last_status: row.parent_status || 'unseen',
          ok_count: row.parent_ok_count,
          ng_count: row.parent_ng_count,
          streak_ok: row.parent_streak_ok,
          last_reasons: splitList_(row.parent_reasons),
          memo: row.parent_memo || '',
          last_reviewed_at: row.parent_reviewed_at
        };
      }
      records[qid] = rec;
    }

    const flagStr = asFlagStr_(row.flag_override);
    if (flagStr === 'true' || flagStr === 'false') {
      flags[qid] = flagStr === 'true';
      if (row.flag_updated_at) flagUpdatedAt[qid] = row.flag_updated_at;
    }

    if (row.review_comment || row.review_comment_at) {
      comments[qid] = {
        text: row.review_comment || '',
        updated_at: row.review_comment_at || ''
      };
    }
  });

  return { records: records, flags: flags, flag_updated_at: flagUpdatedAt, comments: comments };
}

function getOrCreateSheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  const existingColCount = sheet.getLastColumn();
  if (existingColCount < headers.length) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function loadStateMap_(sheet) {
  const stateMap = {};
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return stateMap;

  const colCount = Math.max(sheet.getLastColumn(), STATE_HEADERS.length);
  const values = sheet.getRange(2, 1, lastRow - 1, colCount).getValues();
  values.forEach(function (r) {
    const qid = String(r[0] || '').trim();
    if (!qid) return;
    stateMap[qid] = {
      question_id: qid,
      subject: String(r[1] || ''),
      unit: String(r[2] || ''),
      student_status: String(r[3] || 'unseen'),
      ok_count: toNonNegInt_(r[4]),
      mid_count: toNonNegInt_(r[5]),
      ng_count: toNonNegInt_(r[6]),
      streak_ok: toNonNegInt_(r[7]),
      first_try_ok_count: toNonNegInt_(r[8]),
      last_ms: toNonNegInt_(r[9]),
      avg_ms: toNonNegInt_(r[10]),
      wrong_picks: joinList_(r[11]),
      student_reviewed_at: asIsoString_(r[12]),
      parent_status: String(r[13] || '').trim(),
      parent_ok_count: toNonNegInt_(r[14]),
      parent_ng_count: toNonNegInt_(r[15]),
      parent_streak_ok: toNonNegInt_(r[16]),
      parent_reasons: joinList_(r[17]),
      parent_memo: String(r[18] || ''),
      parent_reviewed_at: asIsoString_(r[19]),
      flag_override: asFlagStr_(r[20]),
      flag_updated_at: asIsoString_(r[21]),
      updated_at: asIsoString_(r[22]),
      review_comment: String(r[23] || ''),
      review_comment_at: asIsoString_(r[24])
    };
  });
  return stateMap;
}

function saveStateMap_(sheet, stateMap) {
  const qids = Object.keys(stateMap);
  if (qids.length === 0) return;

  const rows = qids.map(function (qid) {
    const r = stateMap[qid];
    return [
      r.question_id,
      r.subject,
      r.unit,
      r.student_status || 'unseen',
      r.ok_count,
      r.mid_count,
      r.ng_count,
      r.streak_ok,
      r.first_try_ok_count,
      r.last_ms,
      r.avg_ms,
      r.wrong_picks,
      r.student_reviewed_at,
      r.parent_status,
      r.parent_ok_count,
      r.parent_ng_count,
      r.parent_streak_ok,
      r.parent_reasons,
      r.parent_memo,
      r.parent_reviewed_at,
      r.flag_override,
      r.flag_updated_at,
      r.updated_at,
      r.review_comment || '',
      r.review_comment_at || ''
    ];
  });

  sheet.getRange(2, 1, rows.length, STATE_HEADERS.length).setValues(rows);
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
