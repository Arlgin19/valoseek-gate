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

  function fetchLanding(tok) {
    var url = LANDING + (LANDING.indexOf('?') < 0 ? '?' : '&') + 't=' + encodeURIComponent(tok || '');
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok || !/text\/html/i.test(r.headers.get('content-type') || '')) {
        var error = new Error('Landing request failed: ' + r.status);
        error.status = r.status;
        throw error;
      }
      return r.text();
    });
  }

  function openLanding(tok, verifiedHtml) {
    var content = typeof verifiedHtml === 'string' && verifiedHtml.length > 0
      ? Promise.resolve(verifiedHtml) : fetchLanding(tok);
    return content.then(function (html) {
      unhide();
      loadLanding(html);
    }).catch(function (error) {
      if (error.status === 403) {
        try { localStorage.removeItem(KEY); } catch (ignored) {}
        show();
        return;
      }
      var c = cover();
      c.innerHTML = '';
      c.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#101010;color:#eee;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;font:16px sans-serif';
      var message = document.createElement('p');
      message.textContent = 'The page could not be loaded. Please try again.';
      var retry = document.createElement('button');
      retry.textContent = 'Try again';
      retry.onclick = function () { retry.disabled = true; openLanding(tok, verifiedHtml); };
      c.appendChild(message);
      c.appendChild(retry);
    });
  }

  function loadLanding(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var bodyHtml = doc.body ? doc.body.innerHTML : html;
    var bodyAttrs = doc.body ? doc.body.attributes : [];
    for (var bi = 0; bi < bodyAttrs.length; bi++) {
      var an = bodyAttrs[bi].name;
      if (an !== 'id' && an !== 'class') document.body.setAttribute(an, bodyAttrs[bi].value);
    }
    document.title = (doc.querySelector('title') && doc.querySelector('title').textContent) || document.title;
    var oldHead = document.getElementById('__vg_head');
    if (oldHead) oldHead.remove();
    document.documentElement.style.overflow = '';
    document.body.innerHTML = bodyHtml;
    var head = doc.head ? doc.head.innerHTML : '';
    if (head) {
      var holder = document.createElement('div');
      holder.id = '__vg_head';
      holder.innerHTML = head;
      runScripts(holder);
      var styles = holder.querySelectorAll('style,link,meta');
      for (var i = 0; i < styles.length; i++) document.head.appendChild(styles[i]);
    }
    runScripts(document.body);
    // the panel renders the landing inside an iframe of the shell document:
    // sync the outer (visible tab) title, og:title and theme with the landing
    try {
      var outer = window.parent;
      if (outer && outer !== window) {
        try { outer.document.title = document.title; } catch (e1) {}
        var og = document.querySelector('meta[property="og:title"]');
        var outerOg = outer.document.querySelector('meta[property="og:title"]');
        if (og && outerOg) outerOg.setAttribute('content', og.getAttribute('content') || '');
      }
    } catch (e2) {}
  }

  var token = read();
  if (tokenOk(token)) {
    fetch(ORIGIN + '/check?token=' + encodeURIComponent(token), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.ok) {
          if (NEXT) { location.replace(NEXT); return; }
          openLanding(token);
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

  function unhide() {
    document.documentElement.style.overflow = '';
    document.documentElement.style.height = '';
    document.body.style.overflow = '';
    document.body.style.height = '';
    document.documentElement.style.background = '';
    var st = document.createElement('style');
    st.id = '__vg_unhide';
    st.textContent = 'html,body{overflow:auto!important;height:auto!important}';
    document.head.appendChild(st);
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
      if (!fr.isConnected || e.origin !== ORIGIN || e.source !== fr.contentWindow || !e.data) return;
      if (e.data.type === 'vg-ok' && tokenOk(e.data.token)) {
        try { localStorage.setItem(KEY, e.data.token); } catch (err) {}
        if (NEXT) { location.replace(NEXT); return; }
        openLanding(e.data.token, LANDING === ORIGIN + '/landing.html' ? e.data.landing : null);
      }
      if (e.data.type === 'vg-fail') {
        try { localStorage.removeItem(KEY); } catch (err) {}
      }
    });
  }
})();
