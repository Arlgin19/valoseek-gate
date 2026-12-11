(function () {
  'use strict';
  if (window.__vgLoaded) return;
  window.__vgLoaded = true;

  var me = document.currentScript;
  if (!me) { var s = document.getElementsByTagName('script'); me = s[s.length - 1]; }
  var ORIGIN = new URL(me.src).origin;
  var LANDING = (me && me.getAttribute('data-landing')) || ORIGIN + '/landing.html';
  var NEXT = me && me.getAttribute('data-next');
  var KEY = 'vl_gate';
  var TTL = 12 * 60 * 60 * 1000;

  function tokenOk(t) {
    if (!t) return false;
    var issued = parseInt(String(t).split('.')[0], 10);
    return !!issued && Date.now() - issued < TTL;
  }
  function read() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }

  function runScripts(root) {
    var old = root.querySelectorAll('script');
    for (var i = 0; i < old.length; i++) {
      var o = old[i];
      var n = document.createElement('script');
      for (var a = 0; a < o.attributes.length; a++) n.setAttribute(o.attributes[a].name, o.attributes[a].value);
      n.text = o.text;
      o.parentNode.replaceChild(n, o);
    }
  }

  var landingCache = null;
  function fetchLanding(tok) {
    var url = LANDING + (LANDING.indexOf('?') < 0 ? '?' : '&') + 't=' + encodeURIComponent(tok || '');
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.text(); });
  }

  function loadLanding(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var bodyHtml = doc.body ? doc.body.innerHTML : html;
    document.body.innerHTML = bodyHtml;
    var title = doc.querySelector('title');
    if (title) document.title = title.textContent;
    var head = doc.head ? doc.head.innerHTML : '';
    if (head) {
      var holder = document.createElement('div');
      holder.id = '__vg_head';
      holder.innerHTML = head;
      runScripts(holder);
      var styles = holder.querySelectorAll('style,link');
      for (var i = 0; i < styles.length; i++) document.head.appendChild(styles[i]);
    }
    runScripts(document.body);
    document.documentElement.style.overflow = '';
  }

  var token = read();
  if (tokenOk(token)) {
    fetch(ORIGIN + '/check?token=' + encodeURIComponent(token), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.ok) {
          if (NEXT) { location.replace(NEXT); return; }
          fetchLanding(token).then(loadLanding).catch(function () {});
        } else show();
      })
      .catch(show);
  } else {
    show();
  }

  function cover() {
    var c = document.getElementById('vg-cover');
    if (c) return c;
    c = document.createElement('div');
    c.id = 'vg-cover';
    c.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#101010;overflow:hidden';
    document.body.appendChild(c);
    return c;
  }

  function show() {
    var c = cover();
    c.innerHTML = '';
    c.style.position = 'fixed';
    c.style.inset = '0';
    document.documentElement.style.overflow = 'hidden';

    var fr = document.createElement('iframe');
    fr.src = ORIGIN + '/puzzle.html?h=' + encodeURIComponent(location.hostname);
    fr.style.cssText = 'width:100%;height:100%;border:0;display:block;';
    c.appendChild(fr);

    window.addEventListener('message', function (e) {
      if (e.origin !== ORIGIN || !e.data) return;
      if (e.data.type === 'vg-ok' && tokenOk(e.data.token)) {
        try { localStorage.setItem(KEY, e.data.token); } catch (err) {}
        if (NEXT) { location.replace(NEXT); return; }
        c.style.transition = 'opacity .2s';
        c.style.opacity = '0';
        fetchLanding(e.data.token)
          .then(function (html) { c.remove(); loadLanding(html); })
          .catch(function () { c.remove(); });
      }
      if (e.data.type === 'vg-fail') {
        try { localStorage.removeItem(KEY); } catch (err) {}
      }
    });
  }
})();
