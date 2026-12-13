// Bookmarklet that runs on ebird.org, so no API key is needed: the public
// hotspot "bird list" page already carries every species with its last-seen
// date, but browsers won't let this app read ebird.org directly (no CORS).
//
// It looks for that data wherever the page keeps it (framework state, JSON
// data scripts, JSON the page downloaded, the rendered list), on the current
// page or by fetching the bird-list page same-origin, and opens the app with
// it in the URL hash:
//   <app>#ebird=<JSON {v, locId, name, species: [[code, sci, name, date]]}>
//
// `run` is serialized with Function.prototype.toString, so it must be
// self-contained and use only block comments.

const Bookmarklet = (() => {
  function run(appUrl) {
    /* eslint-disable no-var */
    var NAME = 'Zine Bicipá: ';
    var m = /(^|\.)ebird\.org$/.test(location.hostname) && location.pathname.match(/\/hotspot\/(L\d+)/);
    if (!m) {
      alert(NAME + 'abra a página de um hotspot no eBird (ebird.org/hotspot/L…) e clique de novo.');
      return;
    }
    var locId = m[1];
    var listPath = '/hotspot/' + locId + '/bird-list';
    var onList = location.pathname.indexOf(listPath) === 0;
    var tried = [];
    /* Open the tab now, while we still have the click's user activation. */
    var win = window.open('about:blank', '_blank');

    /* "2026-12-07 08:15", "7 dez. 2026", "7 de dezembro de 2026", "Dec 7, 2026" → "2026-12-07" */
    function isoDate(v) {
      var s = String(v == null ? '' : v).toLowerCase();
      var d = s.match(/(\d{4})-(\d{2})-(\d{2})/);
      if (d) return d[0];
      var mon = { jan: 1, feb: 2, fev: 2, mar: 3, apr: 4, abr: 4, may: 5, mai: 5, jun: 6, jul: 7, aug: 8, ago: 8,
        sep: 9, set: 9, oct: 10, out: 10, nov: 11, dec: 12, dez: 12 };
      var day, mo, yr;
      d = s.match(/(\d{1,2})(?:\s+de)?\s+([a-zç]{3})[a-zç]*\.?(?:\s+de)?\s+(\d{4})/);
      if (d) { day = d[1]; mo = mon[d[2]]; yr = d[3]; }
      d = !mo && s.match(/([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
      if (d) { day = d[2]; mo = mon[d[1]]; yr = d[3]; }
      return mo ? yr + '-' + ('0' + mo).slice(-2) + '-' + ('0' + day).slice(-2) : '';
    }

    /* Finds the species list anywhere in a data structure: eBird's
       {nativeNaturalized, provisional} bins first, else the longest array
       of objects carrying a speciesCode. */
    function findRows(root) {
      var best = null;
      var seen = new WeakSet();
      var budget = 300000;
      (function visit(v, depth) {
        if (!v || typeof v !== 'object' || depth > 60 || budget-- < 0 || seen.has(v)) return;
        seen.add(v);
        var list = null;
        var score = 0;
        if (Array.isArray(v.nativeNaturalized)) {
          list = v.nativeNaturalized.concat(Array.isArray(v.provisional) ? v.provisional : []);
          score = 1e7 + list.length;
        } else if (Array.isArray(v) && v.length && v[0] && typeof v[0].speciesCode === 'string') {
          list = v;
          score = v.length;
        }
        if (list && list.length && (!best || score > best.score)) best = { list: list, score: score };
        var k;
        if (Array.isArray(v)) for (k = 0; k < v.length; k++) visit(v[k], depth + 1);
        else for (k in v) { try { visit(v[k], depth + 1); } catch (e) { /* getter */ } }
      })(root, 0);
      return best && best.list;
    }

    /* Nuxt 3 serializes its state with "devalue": a flat array of values
       whose objects and arrays refer to other entries by index. */
    function unflatten(arr) {
      var out = [];
      var done = [];
      function h(i) {
        if (typeof i !== 'number' || i < 0) return undefined;
        if (done[i]) return out[i];
        done[i] = true;
        var v = arr[i];
        var j;
        var o;
        if (!v || typeof v !== 'object') return (out[i] = v);
        if (Array.isArray(v)) {
          if (typeof v[0] === 'string') {
            if (v[0] === 'Date' || v[0] === 'RegExp' || v[0] === 'BigInt') return (out[i] = v[1]);
            if (v[0] === 'Map' || v[0] === 'null') {
              o = out[i] = {};
              for (j = 1; j < v.length; j += 2) o[v[0] === 'Map' ? String(h(v[j])) : v[j]] = h(v[j + 1]);
              return o;
            }
            if (v[0] === 'Set') {
              o = out[i] = [];
              for (j = 1; j < v.length; j++) o.push(h(v[j]));
              return o;
            }
            return (out[i] = h(v[1])); /* Reactive, Ref, Object… wrappers */
          }
          o = out[i] = [];
          for (j = 0; j < v.length; j++) o.push(h(v[j]));
          return o;
        }
        o = out[i] = {};
        for (j in v) o[j] = h(v[j]);
        return o;
      }
      return h(0);
    }

    /* JSON data scripts (Nuxt 3 __NUXT_DATA__, Next.js, JSON-LD…). */
    function fromScripts(doc) {
      var scripts = doc.querySelectorAll('script');
      for (var i = 0; i < scripts.length; i++) {
        var s = scripts[i];
        if (!/json/i.test(s.getAttribute('type') || '') || !s.textContent) continue;
        try {
          var data = JSON.parse(s.textContent);
          var rows = findRows(Array.isArray(data) ? unflatten(data) : data);
          if (rows) return rows;
        } catch (e) { tried.push('json!' + (s.id || i)); }
      }
      return null;
    }

    /* Rendered list: links to /species/<code>, with a date nearby. */
    function fromDom(doc) {
      var links = doc.querySelectorAll('a[href*="/species/"]');
      var rows = [];
      var seenCodes = {};
      for (var i = 0; i < links.length; i++) {
        var a = links[i];
        var c = (a.getAttribute('href') || '').match(/\/species\/([a-z0-9]+)(?:[/?#]|$)/);
        if (!c || seenCodes[c[1]]) continue;
        seenCodes[c[1]] = true;
        var row = a.closest('li, tr, [role="row"], [class*="Row"], [class*="row"], [class*="Item"], [class*="item"]') || a.parentNode;
        var t = row.querySelector('time[datetime]');
        var sci = row.querySelector('[class*="sci"], [class*="Sci"], i, em');
        rows.push([c[1], sci ? sci.textContent.trim() : '', a.textContent.trim(),
          isoDate(t ? t.getAttribute('datetime') : row.textContent)]);
      }
      return rows.length >= 3 ? rows : null;
    }

    /* Data held by the running page's framework (Nuxt 2 or 3, Vue, Pinia). */
    function fromApp() {
      var n = window.__NUXT__;
      var rows = n && (!n.routePath || String(n.routePath).indexOf(listPath) === 0) && findRows(n);
      if (rows) return rows;
      var el = document.getElementById('__nuxt') || document.getElementById('app');
      var gp = el && el.__vue_app__ && el.__vue_app__.config.globalProperties;
      var pools = [];
      if (gp) pools.push(gp.$nuxt && gp.$nuxt.payload, gp.$pinia && gp.$pinia.state && gp.$pinia.state.value);
      var vm = window.$nuxt || (el && el.__vue__);
      if (vm) {
        pools.push(vm.$store && vm.$store.state);
        var count = 0;
        (function walk(c) {
          if (!c || count++ > 500) return;
          pools.push(c.$data);
          (c.$children || []).forEach(walk);
        })(vm);
      }
      return findRows(pools);
    }

    /* JSON the page downloaded for this hotspot (fetched again). */
    function fromResources() {
      var urls = [];
      try {
        performance.getEntriesByType('resource').forEach(function (e) {
          if (/fetch|xmlhttprequest/.test(e.initiatorType) && e.name.indexOf(locId) >= 0 && urls.indexOf(e.name) < 0) urls.push(e.name);
        });
      } catch (e) { /* no timing API */ }
      urls = urls.slice(0, 10);
      tried.push('resources:' + urls.length);
      var i = 0;
      function next() {
        if (i >= urls.length) return null;
        var u = urls[i++];
        var same = u.indexOf(location.origin) === 0;
        return fetch(u, { credentials: same ? 'include' : 'same-origin' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) { return (d && findRows(d)) || next(); }, next);
      }
      return Promise.resolve(next());
    }

    var pageTitle = document.title;
    function fromFetchedPage() {
      tried.push('fetch');
      return fetch(listPath, { credentials: 'include' })
        .then(function (r) { return r.text(); })
        .then(function (html) {
          if (/anubis|not a bot/i.test(html) && !/speciesCode/.test(html)) {
            throw new Error('o eBird pediu uma verificação. Abra a lista de espécies do hotspot, espere a página carregar e clique de novo.');
          }
          var doc = new DOMParser().parseFromString(html, 'text/html');
          pageTitle = doc.title || pageTitle;
          var rows = fromScripts(doc);
          var s = !rows && html.match(/<script>window\.__NUXT__=([\s\S]*?)<\/script>/);
          if (s) {
            /* ebird.org's CSP allows inline scripts but not eval(). */
            var el = document.createElement('script');
            el.textContent = 'window.__ZINE_NUXT__=' + s[1];
            document.head.appendChild(el);
            el.remove();
            rows = findRows(window.__ZINE_NUXT__);
            delete window.__ZINE_NUXT__;
          }
          return rows || fromDom(doc);
        });
    }

    function attempt(label, fn) {
      tried.push(label);
      try { return fn(); } catch (e) { tried.push(label + '!' + e.message); return null; }
    }

    /* What the page looked like, for whoever fixes this next. */
    function diagnostics() {
      var n = window.__NUXT__;
      var el = document.getElementById('__nuxt') || document.getElementById('app');
      var link = document.querySelector('a[href*="/species/"]');
      var row = link && (link.closest('li, tr, [role="row"]') || link.parentNode);
      var res = [];
      try {
        performance.getEntriesByType('resource').forEach(function (e) {
          if (/fetch|xmlhttprequest/.test(e.initiatorType)) res.push(e.name.replace(/^https?:\/\/(www\.)?ebird\.org/, '').slice(0, 90));
        });
      } catch (e) { /* no timing API */ }
      return JSON.stringify({
        v: 2,
        path: location.pathname,
        title: document.title.slice(0, 80),
        tried: tried,
        nuxt: n ? Object.keys(n).slice(0, 15) : null,
        vue: { nuxt3: !!(el && el.__vue_app__), nuxt2: !!window.$nuxt, rootId: el && el.id },
        scripts: [].slice.call(document.scripts).map(function (s) {
          return (s.id || '-') + '|' + (s.type || '-') + '|' + (s.src ? s.src.replace(/^https?:\/\/[^/]+/, '').slice(0, 50) : s.textContent.length);
        }).slice(0, 30),
        speciesLinks: document.querySelectorAll('a[href*="/species/"]').length,
        link: link && link.getAttribute('href'),
        row: row && row.outerHTML.replace(/\s+/g, ' ').slice(0, 400),
        res: res.slice(-20),
      });
    }

    Promise.resolve(onList ? attempt('app', fromApp) || attempt('json', function () { return fromScripts(document); }) : null)
      .then(function (r) { return r || (onList ? fromResources() : null); })
      .then(function (r) { return r || fromFetchedPage(); })
      .then(function (r) { return r || (onList ? attempt('dom', function () { return fromDom(document); }) : null); })
      .then(function (list) {
        if (!list || !list.length) {
          if (win) win.close();
          prompt(NAME + 'não encontrei a lista de espécies nesta página do eBird. ' +
            'Copie o texto abaixo (Ctrl+C) e envie para quem mantém o zine:', diagnostics());
          return;
        }
        var raw = Array.isArray(list[0]) ? null : list;
        var species = list.map(function (r) {
          if (!raw) return r;
          return [r.speciesCode || r.code, r.sciName || r.scientificName || '', r.commonName || r.comName || '',
            isoDate(r.isoObsDate || r.obsDt || r.lastObsDt || r.obsDate || r.date || '')];
        }).filter(function (r) { return r[0] && typeof r[0] === 'string'; });
        var name = (raw && raw[0].locName) || (pageTitle.split(' - ')[1] || '').split(',')[0] || locId;
        var payload = { v: 1, locId: locId, name: name, species: species };
        var url = appUrl + '#ebird=' + encodeURIComponent(JSON.stringify(payload));
        if (win) win.location.href = url; else location.href = url;
      })
      .catch(function (e) {
        if (win) win.close();
        alert(NAME + (e && e.message || e));
      });
  }

  function href(appUrl) {
    // Percent-encoded because browsers percent-decode javascript: URLs.
    // Comments and indentation dropped to keep the bookmark short.
    const code = run.toString().replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*/g, '\n');
    return 'javascript:' + encodeURIComponent(`(${code})(${JSON.stringify(appUrl)});void 0`);
  }

  // Returns the payload carried in the URL hash, or null.
  function readPayload(hash = location.hash) {
    const m = hash.match(/^#ebird=(.+)$/);
    if (!m) return null;
    const data = JSON.parse(decodeURIComponent(m[1]));
    if (data?.v !== 1 || !Array.isArray(data.species)) throw new Error('Dados do favorito inválidos.');
    return data;
  }

  return { href, readPayload };
})();
