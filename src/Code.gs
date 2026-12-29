/**
 * 共有する予定の選択（予定シェア）
 * 自分のGoogleカレンダーの予定から、選んだものだけを共有用カレンダーへ写します。
 * 写すのは予定名と日時だけです。元の予定は変更しません。
 */
const CONFIG = {
  sharedName: '共有の予定',   // 名前を決めずに始めたときの、共有用カレンダーの名前
  aheadDays: 365,             // 何日先までの予定を扱うか
  behindDays: 30,             // 過ぎた予定の変更を何日前まで追いかけるか
  syncMinutes: 15,            // 自動で合わせる間隔（1, 5, 10, 15, 30 のどれか）
  notice: { on: true, lead: 7, again: 2, at: '20:00' }, // お知らせの最初の設定
  // 通知の受け取りとアイコンのための入口ページ（docs/ を公開したもの）。空にすると通知とアイコンを使わない
  entryUrl: 'https://taroinaba.github.io/calendar-share-picker/'
};
const APP_TAG = 'kyoyu-erabi';
const NO_TITLE = '（タイトルなし）';

function doGet(e) {
  registerPush_(e && e.parameter);
  const page = HtmlService.createHtmlOutputFromFile('index')
    .setTitle('予定シェア') // ホーム画面に追加したときの名前になる
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  if (CONFIG.entryUrl) {
    // 入口ページの中に表示できるようにする（開けるのは今までどおり本人だけ）
    page.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
    try { page.setFaviconUrl(CONFIG.entryUrl + 'icon.png'); } catch (e) { console.error(e); } // 絵が付かなくても画面は開く
  }
  return page;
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
    now: Utilities.formatDate(new Date(), tz_(), 'HH:mm'), lastError: s.lastError,
    push: pushState_(s)
  };
}

/** 最初の設定。共有用カレンダーと自動更新を用意する */
function start(rules, name) {
  return locked_(function () {
    const s = load_();
    if (!s.sharedId || !sharedExists_(s.sharedId)) {
      const cal = Calendar.Calendars.insert({ summary: String(name || '').trim().slice(0, 50) || CONFIG.sharedName, timeZone: tz_(), description: '「予定シェア」で選んだ予定が自動で入ります。' });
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
    delete r.src;
    r.at = Utilities.formatDate(new Date(), tz_(), 'HH:mm');
    return r;
  });
}

/** お知らせがスマホに出るかを試す。通知を送れたら true */
function testNotice() {
  return sendPush_();
}

/* ---------- 自動で動くもの ---------- */

function tick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  let src;
  try {
    src = sync_().src;
    props_().deleteProperty('lastError');
  } catch (e) {
    props_().setProperty('lastError', String(e.message || e).slice(0, 300));
    throw e;
  } finally {
    lock.releaseLock();
  }
  notify_(src);
}

function installTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(CONFIG.syncMinutes).create();
}

/** 決めていない予定が近づいたら、1日1回だけスマホに通知する */
function notify_(src) {
  const s = load_();
  const now = new Date();
  const today = day_(now);
  if (!s.notice.on || !s.sharedId || !s.raw.push || s.raw.noticed === today) return;
  if (Utilities.formatDate(now, tz_(), 'HH:mm') < s.notice.at) return;
  const days = [shift_(today, s.notice.lead)];
  if (s.notice.again) days.push(shift_(today, s.notice.again));
  const near = src.events.some(function (e) { return days.indexOf(e.day) >= 0 && decide_(s, e) === null; });
  // 送れなかったときは印を付けず、次の回にやり直す
  if (near && sendPush_()) props_().setProperty('noticed', today);
}

/* ---------- スマホの通知（Web Push） ----------
 * この画面からは通知を受け取れないので、受け取りだけを入口ページ（docs/）が受け持つ。
 * 送るのは「通知を出す」という合図だけで、予定の中身も件数も送らない。
 */

/** 画面に出す通知の状態。link は入口ページを開くURL */
function pushState_(s) {
  if (!CONFIG.entryUrl) return { status: 'none' };
  const link = '&u=' + encodeURIComponent(ScriptApp.getService().getUrl());
  return { status: s.raw.push ? 'on' : s.raw.pushLost ? 'lost' : 'off', link: CONFIG.entryUrl + '#k=' + pushKey_().pub + '&t=' + pushToken_() + '&f=1' + link };
}

/** 入口ページから戻ってきたとき、通知の送り先を覚える。合言葉が違うものは受け付けない */
function registerPush_(q) {
  if (!q || !q.push || !q.t || q.t !== props_().getProperty('pushToken')) return;
  if (q.push.length > 2000 || !PUSH_HOSTS.test(q.push)) return;
  props_().setProperty('push', q.push);
  props_().deleteProperty('pushLost');
  props_().deleteProperty('pushToken');
}
// ブラウザ各社の通知サーバーだけを送り先として認める
const PUSH_HOSTS = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\/[\w\-.~:\/?=&%]+$/;

function pushToken_() {
  let t = props_().getProperty('pushToken');
  if (!t) props_().setProperty('pushToken', t = Utilities.getUuid());
  return t;
}

/** 通知の合図を送る。送り先がもう使えないときは、画面で入れ直しを案内する */
function sendPush_() {
  const url = props_().getProperty('push');
  if (!url) return false;
  const code = UrlFetchApp.fetch(url, {
    method: 'post', payload: '', muteHttpExceptions: true,
    headers: { TTL: '43200', Urgency: 'high', Authorization: vapid_(url) }
  }).getResponseCode();
  if (code >= 200 && code < 300) return true;
  if ([401, 403, 404, 410].indexOf(code) >= 0) {
    props_().deleteProperty('push');
    props_().setProperty('pushLost', '1');
  }
  console.error('通知を送れませんでした: ' + code);
  return false;
}

/** 送り主の証明（VAPID, RFC 8292）。12時間だけ有効 */
function vapid_(url) {
  const key = pushKey_();
  const part = function (o) { return b64_(JSON.stringify(o)); };
  const body = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({
    aud: url.match(/^https:\/\/[^\/]+/)[0], exp: Math.floor(Date.now() / 1000) + 43200, sub: CONFIG.entryUrl
  });
  return 'vapid t=' + body + '.' + b64_(ecSign_(body, BigInt('0x' + key.priv))) + ', k=' + key.pub;
}

/** 通知用の鍵。最初に1回だけ作り、このスクリプトの中にだけ保存する */
function pushKey_() {
  const raw = props_().getProperty('pushKey');
  if (raw) return JSON.parse(raw);
  const d = random_('key');
  const q = ecMul_(d, EC.g);
  const key = { priv: hex_(d), pub: b64_([4].concat(bytes_(q[0]), bytes_(q[1]))) };
  props_().setProperty('pushKey', JSON.stringify(key));
  return key;
}

function b64_(v) { return Utilities.base64EncodeWebSafe(v).replace(/=+$/, ''); }
function sha_(text) {
  return BigInt('0x' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''));
}
function random_(seed) {
  let text = seed;
  for (let i = 0; i < 4; i++) text += Utilities.getUuid(); // 1つで122ビットの乱数
  return sha_(text) % (EC.n - N1) + N1;
}
function hex_(n) { return n.toString(16).padStart(64, '0'); }
/** Apps Script のバイト列は -128〜127 */
function bytes_(n) {
  return hex_(n).match(/../g).map(function (h) { const b = parseInt(h, 16); return b > 127 ? b - 256 : b; });
}

/* 楕円曲線 P-256。Apps Script に ES256 の署名がないため、必要な分だけ持つ */
// Apps Script のエディタは 1n という書き方を保存できないので、BigInt() で作る
const N0 = BigInt(0), N1 = BigInt(1), N2 = BigInt(2), N3 = BigInt(3);
const EC = {
  p: BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
  n: BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
  g: [BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')]
};
function mod_(a, m) { const r = a % m; return r < N0 ? r + m : r; }
function inv_(a, m) {
  let r = mod_(a, m), s = m, x = N1, y = N0;
  while (r > N1) { const q = s / r; const t = s - q * r; s = r; r = t; const u = y - q * x; y = x; x = u; }
  return mod_(x, m);
}
function ecAdd_(a, b) {
  if (!a) return b;
  if (!b) return a;
  const p = EC.p;
  if (a[0] === b[0] && a[1] !== b[1]) return null;
  const k = a[0] === b[0]
    ? mod_((N3 * a[0] * a[0] - N3) * inv_(N2 * a[1], p), p)
    : mod_((b[1] - a[1]) * inv_(b[0] - a[0], p), p);
  const x = mod_(k * k - a[0] - b[0], p);
  return [x, mod_(k * (a[0] - x) - a[1], p)];
}
function ecMul_(k, pt) {
  let out = null;
  for (let q = pt; k > N0; k >>= N1, q = ecAdd_(q, q)) if (k & N1) out = ecAdd_(out, q);
  return out;
}
/** SHA-256 で ECDSA 署名し、r と s を並べた64バイトを返す */
function ecSign_(text, d) {
  for (;;) {
    const k = random_(hex_(d) + text);
    const r = ecMul_(k, EC.g)[0] % EC.n;
    const s = mod_(inv_(k, EC.n) * (sha_(text) + r * d), EC.n);
    if (r && s) return bytes_(r).concat(bytes_(s));
  }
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
  out.src = src;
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
