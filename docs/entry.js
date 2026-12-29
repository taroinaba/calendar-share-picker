// 予定シェアの入口。ホーム画面のアイコンと、通知の受け取りを受け持つ。
// 予定は扱わない。覚えるのは、開く先のURLだけ（このスマホの中に保存し、どこにも送らない）
'use strict';
const $ = id => document.getElementById(id);
const APP = /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros|a\/[\w.-]+\/macros)\/s\/[\w-]+\/(exec|dev)$/;
const read = () => { try { return localStorage.getItem('app') || ''; } catch (e) { return ''; } };
const say = text => { $('msg').textContent = text; $('msg').hidden = false; };

// 予定シェアから渡された値。# のうしろは通信に乗らない
const q = new URLSearchParams(location.hash.slice(1));
const given = q.get('u') || '';
const setup = APP.test(given) && q.get('k') && q.get('t');
if (setup) { try { localStorage.setItem('app', given); } catch (e) { /* 保存できない設定のスマホ */ } }
const app = setup ? given : read();
const home = location.hash === '#home' && APP.test(app); // アイコンだけを置き直すとき

let prompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  prompt = e;
  $('add').hidden = false;
  $('how').textContent = '下のボタンを押して「インストール」か「追加」を選びます。';
});
window.addEventListener('appinstalled', () => {
  $('add').hidden = true;
  $('how').textContent = 'ホーム画面に置きました。前のアイコンが残っていれば、消してください。';
});
$('add').onclick = async () => { if (prompt) { prompt.prompt(); await prompt.userChoice; prompt = null; $('add').hidden = true; } };

const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

$('allow').onclick = async () => {
  $('allow').disabled = true;
  $('msg').hidden = true;
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      return say('このブラウザは通知に対応していません。Chromeで開いてください。');
    }
    if (await Notification.requestPermission() !== 'granted') {
      return say('通知が許可されていません。スマホの「設定」で、Chromeと予定シェアの通知を許可してから、もう一度押してください。');
    }
    const reg = await navigator.serviceWorker.ready;
    const old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(q.get('k')) });
    location.replace(app + '?push=' + encodeURIComponent(sub.endpoint) + '&t=' + encodeURIComponent(q.get('t')));
  } catch (e) {
    console.error(e);
    say('通知をオンにできませんでした。通信を確かめて、もう一度押してください。（' + e.name + '）');
  } finally {
    $('allow').disabled = false;
  }
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.error(e));
if (setup) {
  $('lead').textContent = '次の2つを順番に行います。';
  $('setup').hidden = false;
} else if (home) {
  $('lead').textContent = 'ホーム画面のアイコンを置き直します。';
  $('t1').textContent = 'ホーム画面に置く';
  $('bell').hidden = true;
  $('setup').hidden = false;
  $('open').href = app;
  $('open').hidden = false;
} else if (APP.test(app)) {
  $('open').href = app;
  $('open').hidden = false;
  location.replace(app);
} else {
  $('lead').textContent = 'まず、予定シェアの「カレンダー」にある、黄色い「選び忘れのお知らせ」で「スマホの通知をオンにする」を押してください。';
}
