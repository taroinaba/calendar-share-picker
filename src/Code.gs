/**
 * 共有する予定の選択（予定シェア）
 * 自分のGoogleカレンダーの予定から、選んだものだけを共有用カレンダーへ写します。
 * 写すのは予定名と日時だけです。元の予定は変更しません。
 */
const CONFIG = {
  sharedName: '共有の予定',   // 最初に作る共有用カレンダーの名前（あとでGoogle側で変えてもよい）
  aheadDays: 365,             // 何日先までの予定を扱うか
  behindDays: 30,             // 過ぎた予定の変更を何日前まで追いかけるか
  syncMinutes: 15,            // 自動で合わせる間隔（1, 5, 10, 15, 30 のどれか）
  notice: { on: true, lead: 7, again: 2, at: '20:00' } // お知らせの最初の設定
};
const APP_TAG = 'kyoyu-erabi';
const NO_TITLE = '（タイトルなし）';

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('予定シェア') // ホーム画面に追加したときの名前になる
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------- 画面から呼ばれるもの ---------- */

/**
 * 画面からの入り口。値は JSON の文字列で受け渡す。
 * オブジェクトのまま渡すと、null（まだ決めていない）が途中で消えることがあるため
 */
function api(name, argsJson) {
  const allowed = { getState: getState, start: start, saveRules: saveRules, saveChoices: saveChoices,
    saveNotice: saveNotice, syncNow: syncNow, testNotice: testNotice };
  if (!Object.prototype.hasOwnProperty.call(allowed, name)) throw new Error('使えない操作です。');
  const result = allowed[name].apply(null, JSON.parse(argsJson || '[]'));
  return JSON.stringify(result === undefined ? null : result);
}

/** 画面に出すものをまとめて返す */
function getState() {
  const s = load_();
  const src = readSource_(s);
  const today = day_(new Date());
  const count = {};
  const events = [];
  const all = [];
  src.events.forEach(function (e) {
    if (e.lastDay < today) return;
    count[e.cal] = (count[e.cal] || 0) + 1;
    all.push(e);
    if (ruleOf_(s, e.cal) === 'off') return;
    events.push({
      k: e.k, sk: e.sk, cal: e.cal, date: e.day, last: e.lastDay, t: e.time, title: e.title,
      pick: pick_(s, 'e:' + e.k), series: e.sk ? pick_(s, 's:' + e.sk) : null
    });
  });
  const latest = all.filter(function (e) { return e.updated; })
    .sort(function (a, b) { return a.updated < b.updated ? 1 : -1; });
  const seen = {};
  const arrived = latest.filter(function (e) {
    const id = e.sk || e.k;
    return seen[id] ? false : (seen[id] = true);
  }).slice(0, 5).map(function (e) {
    return { title: e.title, cal: e.cal, date: e.day, at: Utilities.formatDate(new Date(e.updated), tz_(), 'M/d HH:mm') };
  });
  return {
    first: !s.sharedId || !sharedExists_(s.sharedId),
    cals: src.cals.map(function (c) {
      return { k: c.k, name: c.name, color: c.color, rule: ruleOf_(s, c.k), isNew: !s.rules[c.k], n: count[c.k] || 0, failed: !!src.failed[c.k] };
    }),
    events: events, notice: s.notice, arrived: arrived, today: today,
    now: Utilities.formatDate(new Date(), tz_(), 'HH:mm'), lastError: s.lastError
  };
}

/** 最初の設定。共有用カレンダーと自動更新を用意する */
function start(rules) {
  return locked_(function () {
    const s = load_();
    if (!s.sharedId || !sharedExists_(s.sharedId)) {
      const cal = Calendar.Calendars.insert({ summary: CONFIG.sharedName, timeZone: tz_(), description: '「予定シェア」で選んだ予定が自動で入ります。' });
      props_().setProperty('sharedId', cal.id);
    }
    saveRules_(rules);
    installTrigger_();
    return true;
  });
}

/** カレンダーごとの決まりを保存する。rules は {カレンダー: 'ask' | 'on' | 'off'} */
function saveRules(rules) {
  return locked_(function () { saveRules_(rules); return true; });
}

/** 予定ごとの選択を保存する。list は [{k:'e:…' または 's:…', v:true|false|null, date}] */
function saveChoices(list) {
  return locked_(function () {
    const put = {};
    (list || []).forEach(function (c) {
      if (!/^[es]:[0-9a-f]{20}$/.test(c.k)) throw new Error('予定を見つけられませんでした。');
      if (c.v !== true && c.v !== false) props_().deleteProperty(c.k);
      else put[c.k] = (c.v ? '1' : '0') + '|' + (/^\d{4}-\d\d-\d\d$/.test(c.date) ? c.date : day_(new Date()));
    });
    if (Object.keys(put).length) props_().setProperties(put, false);
    return true;
  });
}

function saveNotice(n) {
  const v = { on: !!n.on, lead: Number(n.lead) || 7, again: Number(n.again) || 0, at: /^\d\d:\d\d$/.test(n.at) ? n.at : '20:00' };
  if (v.again >= v.lead) v.again = 0;
  props_().setProperty('notice', JSON.stringify(v));
  return v;
}

/** 選んだ内容を共有用カレンダーへ反映する */
function syncNow() {
  return locked_(function () {
    const r = sync_();
    r.at = Utilities.formatDate(new Date(), tz_(), 'HH:mm');
    return r;
  });
}

/** お知らせのメールが届くかを試す */
function testNotice() {
  sendMail_('お知らせのテストです', ['このメールがスマホの通知に出れば、お知らせは届きます。']);
  return true;
}

/* ---------- 自動で動くもの ---------- */

function tick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    sync_();
    props_().deleteProperty('lastError');
  } catch (e) {
    props_().setProperty('lastError', String(e.message || e).slice(0, 300));
    throw e;
  } finally {
    lock.releaseLock();
  }
  notify_();
}

function installTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(CONFIG.syncMinutes).create();
}

/** 決めていない予定が近づいたら、1日に1回だけ知らせる */
function notify_() {
  const s = load_();
  if (!s.notice.on || !s.sharedId) return;
  const today = day_(new Date());
  if (Utilities.formatDate(new Date(), tz_(), 'HH:mm') < s.notice.at) return;
  if (props_().getProperty('noticed') === today) return;
  const days = [addDays_(s.notice.lead)];
  if (s.notice.again) days.push(addDays_(s.notice.again));
  const list = readSource_(s).events.filter(function (e) {
    return days.indexOf(e.day) >= 0 && decide_(s, e) === null;
  });
  if (list.length) {
    sendMail_('共有するか決めていない予定が' + list.length + '件あります', list.map(function (e) {
      return '・' + Number(e.day.slice(5, 7)) + '月' + Number(e.day.slice(8)) + '日 ' + (e.time || '終日') + ' ' + e.title;
    }));
  }
  props_().setProperty('noticed', today);
}

function sendMail_(subject, lines) {
  const url = ScriptApp.getService().getUrl();
  MailApp.sendEmail(Calendar.Calendars.get('primary').id, '【予定シェア】' + subject,
    lines.join('\n') + (url ? '\n\n予定シェアを開く\n' + url : ''), { name: '予定シェア' });
}

/* ---------- 共有用カレンダーへ写す ---------- */

function sync_() {
  const s = load_();
  if (!s.sharedId) return { added: 0, changed: 0, removed: 0, left: 0 };
  if (!sharedExists_(s.sharedId)) throw new Error('共有用カレンダーが見つかりません。画面を開き直してください。');
  const src = readSource_(s);
  const range = range_();
  const today = day_(new Date());
  const want = {};
  src.events.forEach(function (e) { if (decide_(s, e) === true) want[e.k] = e; });

  const have = {}, extra = [];
  list_(s.sharedId, { privateExtendedProperty: 'app=' + APP_TAG }, range).forEach(function (c) {
    const k = c.extendedProperties && c.extendedProperties.private && c.extendedProperties.private.src;
    if (!k || have[k]) extra.push(c); else have[k] = c;
  });

  const jobs = [];
  // 消すものを先に。共有をやめた予定がいちばん急ぐため
  extra.forEach(function (c) { jobs.push(['removed', c]); });
  Object.keys(have).forEach(function (k) {
    if (want[k]) return;
    const cal = have[k].extendedProperties.private.cal;
    if (src.failed[cal]) return; // 読めなかったカレンダーの分は、消えたとはみなさない
    jobs.push(['removed', have[k]]);
  });
  Object.keys(want).forEach(function (k) {
    const e = want[k];
    if (have[k]) { if (!same_(have[k], e)) jobs.push(['changed', have[k], e]); }
    else if (e.lastDay >= today) jobs.push(['added', null, e]);
  });

  const out = { added: 0, changed: 0, removed: 0, left: 0 };
  const limit = Date.now() + 4 * 60 * 1000;
  jobs.forEach(function (j) {
    if (Date.now() > limit) { out.left++; return; }
    retry_(function () {
      if (j[0] === 'removed') {
        try { Calendar.Events.remove(s.sharedId, j[1].id); }
        catch (e) { if (!/not found|deleted|404|410/i.test(String(e.message))) throw e; }
      } else if (j[0] === 'changed') Calendar.Events.update(copy_(j[2]), s.sharedId, j[1].id);
      else Calendar.Events.insert(copy_(j[2]), s.sharedId);
    });
    out[j[0]]++;
  });
  tidy_(s, src);
  return out;
}

function copy_(e) {
  return {
    summary: e.title, start: e.start, end: e.end,
    reminders: { useDefault: false, overrides: [] },
    extendedProperties: { private: { app: APP_TAG, src: e.k, cal: e.cal } }
  };
}

function same_(c, e) {
  return c.summary === e.title && at_(c.start) === at_(e.start) && at_(c.end) === at_(e.end);
}
function at_(p) { return p.date ? p.date : String(new Date(p.dateTime).getTime()); }

/** 古い選択を片づける。1日1回 */
function tidy_(s, src) {
  const today = day_(new Date());
  if (s.raw.tidied === today || Object.keys(src.failed).length) return;
  const alive = {};
  src.events.forEach(function (e) { alive['e:' + e.k] = true; });
  const old = addDays_(-CONFIG.behindDays - 30);
  Object.keys(s.raw).forEach(function (k) {
    if (k.indexOf('e:') === 0 && !alive[k] && s.raw[k].split('|')[1] < old) props_().deleteProperty(k);
  });
  props_().setProperty('tidied', today);
}

/* ---------- 予定を読む ---------- */

function readSource_(s) {
  const cals = [];
  let token;
  do {
    const page = Calendar.CalendarList.list({ minAccessRole: 'owner', maxResults: 250, pageToken: token });
    (page.items || []).forEach(function (c) {
      if (c.id === s.sharedId || c.deleted) return;
      cals.push({ id: c.id, k: hash_(c.id), name: c.summaryOverride || c.summary, color: c.backgroundColor || '#68707a' });
    });
    token = page.nextPageToken;
  } while (token);
  const range = range_(), events = [], failed = {};
  cals.forEach(function (c) {
    let items;
    try { items = list_(c.id, {}, range); }
    catch (e) { failed[c.k] = true; return; }
    items.forEach(function (v) {
      if (v.status === 'cancelled' || !v.start || !v.end) return;
      const allDay = !!v.start.date;
      const a = allDay ? null : new Date(v.start.dateTime);
      // 終日の終了日は「翌日」で入っているので1日戻す
      const z = allDay ? null : new Date(Math.max(a.getTime(), new Date(v.end.dateTime).getTime() - 1));
      events.push({
        k: hash_(c.id + '|' + v.id), sk: v.recurringEventId ? hash_(c.id + '|' + v.recurringEventId) : '',
        cal: c.k, title: v.summary || NO_TITLE, updated: v.updated,
        day: allDay ? v.start.date : day_(a), lastDay: allDay ? shift_(v.end.date, -1) : day_(z),
        time: allDay ? '' : Utilities.formatDate(a, tz_(), 'HH:mm'),
        start: point_(v.start), end: point_(v.end)
      });
    });
  });
  return { cals: cals, events: events, failed: failed };
}

function point_(p) {
  return p.date ? { date: p.date } : { dateTime: p.dateTime, timeZone: p.timeZone || tz_() };
}

function list_(id, extra, range) {
  const out = [];
  let token;
  do {
    const opt = { singleEvents: true, maxResults: 2500, timeMin: range.min, timeMax: range.max, pageToken: token,
      fields: 'nextPageToken,items(id,status,summary,start,end,updated,recurringEventId,extendedProperties/private)' };
    Object.keys(extra).forEach(function (k) { opt[k] = extra[k]; });
    const page = retry_(function () { return Calendar.Events.list(id, opt); });
    (page.items || []).forEach(function (v) { out.push(v); });
    token = page.nextPageToken;
  } while (token);
  return out;
}

/* ---------- 共有するかどうか ---------- */

/** true=共有する / false=しない / null=まだ決めていない */
function decide_(s, e) {
  const rule = ruleOf_(s, e.cal);
  if (rule === 'off') return false;
  const one = pick_(s, 'e:' + e.k);
  if (one !== null) return one;
  const all = e.sk ? pick_(s, 's:' + e.sk) : null;
  if (all !== null) return all;
  return rule === 'on' ? true : null;
}
/** 選んでいない（新しく見つかった）カレンダーは、使わない扱い */
function ruleOf_(s, cal) { return s.rules[cal] || 'off'; }
function pick_(s, k) { return s.raw[k] ? s.raw[k].charAt(0) === '1' : null; }

/* ---------- 保存と小道具 ---------- */

function props_() { return PropertiesService.getScriptProperties(); }
function load_() {
  const raw = props_().getProperties();
  return { raw: raw, sharedId: raw.sharedId || '', rules: JSON.parse(raw.rules || '{}'),
    notice: raw.notice ? JSON.parse(raw.notice) : CONFIG.notice, lastError: raw.lastError || '' };
}
function saveRules_(rules) {
  const now = load_().rules;
  Object.keys(rules || {}).forEach(function (k) {
    if (/^[0-9a-f]{20}$/.test(k) && ['ask', 'on', 'off'].indexOf(rules[k]) >= 0) now[k] = rules[k];
  });
  props_().setProperty('rules', JSON.stringify(now));
}
function sharedExists_(id) {
  try { retry_(function () { return Calendar.Calendars.get(id); }); return true; }
  catch (e) { if (/not found|404/i.test(String(e.message))) return false; throw e; }
}
function locked_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) throw new Error('ほかの更新が終わっていません。少し待ってからもう一度お試しください。');
  try { return fn(); } finally { lock.releaseLock(); }
}
function retry_(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); }
    catch (e) {
      if (i >= 3 || !/rate limit|quota|too many|backend|internal|timed? ?out|unavailable|empty response/i.test(String(e.message))) throw e;
      Utilities.sleep(1000 * Math.pow(2, i));
    }
  }
}
function hash_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('').slice(0, 20);
}
function tz_() { return Session.getScriptTimeZone(); }
function day_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
function shift_(day, n) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function addDays_(n) { return shift_(day_(new Date()), n); }
function range_() {
  const at = function (n) { return Utilities.formatDate(new Date(Date.now() + n * 86400000), tz_(), "yyyy-MM-dd'T'00:00:00XXX"); };
  return { min: at(-CONFIG.behindDays), max: at(CONFIG.aheadDays) };
}
