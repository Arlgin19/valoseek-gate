(function () {
  'use strict';
  if (window.__vgLoaded) return;
  window.__vgLoaded = true;

  var me = document.currentScript;
  if (!me) {
    var s = document.getElementsByTagName('script');
    me = s[s.length - 1];
  }
  var ORIGIN = new URL(me.src).origin;
  var KEY = 'vl_gate';
  var TTL = 12 * 60 * 60 * 1000;

  function tokenOk(t) {
    if (!t) return false;
    var issued = parseInt(String(t).split('.')[0], 10);
    return !!issued && Date.now() - issued < TTL;
  }
  function read() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }

  var token = read();
  if (tokenOk(token)) {
    fetch(ORIGIN + '/check?token=' + encodeURIComponent(token), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { if (!d || !d.ok) show(); })
      .catch(show);
  } else {
    show();
  }

  function show() {
    document.documentElement.style.overflow = 'hidden';

    var wrap = document.createElement('div');
    wrap.id = '__vg_wrap';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#101010;';
    var fr = document.createElement('iframe');
    fr.setAttribute('allow', 'clipboard-read; clipboard-write');
    fr.src = ORIGIN + '/puzzle.html?h=' + encodeURIComponent(location.hostname);
    fr.style.cssText = 'width:100%;height:100%;border:0;display:block;';
    wrap.appendChild(fr);
    document.body.appendChild(wrap);

    window.addEventListener('message', function (e) {
      if (e.origin !== ORIGIN || !e.data) return;
      if (e.data.type === 'vg-ok' && tokenOk(e.data.token)) {
        try { localStorage.setItem(KEY, e.data.token); } catch (err) {}
        setTimeout(function () {
          wrap.style.transition = 'opacity .25s';
          wrap.style.opacity = '0';
          setTimeout(function () {
            wrap.remove();
            document.documentElement.style.overflow = '';
          }, 260);
        }, 350);
      }
      if (e.data.type === 'vg-fail') {
        try { localStorage.removeItem(KEY); } catch (err) {}
      }
    });
  }
})();
