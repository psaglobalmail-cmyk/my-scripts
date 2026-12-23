/**
 * Lampa Adult v0.6.93b (compact)
 * - Динамические группы (без поиска), поток: Источник -> Группы -> Лента.
 * - Жёсткий фильтр категорий (без /categories/ и видео-слагов), стоп-кран на sec:empty.
 * - Раздельный кэш и пагинация (source.id + sectionUrl), защита от дублей prefetch.
 * - Лёгкий blur-up + скелетон без loading="lazy", буфер логов с редким сбросом в Storage.
 */
(function () {
    'use strict';

    var VERSION = '0.6.93b';
    var TELEGRAM_WORKER_URL = 'https://YOUR-WORKER.workers.dev';
    var TELEGRAM_API_KEY = 'PASTE_YOUR_API_KEY_HERE';
    var TELEGRAM_MANIFEST_URL = '';
    var READY_KEY = 'plugin_lampa_adult_v0693b_ready';
    if (window[READY_KEY]) return;
    window[READY_KEY] = true;

    var CACHE_TTL = 3 * 60 * 1000;
    var CATEGORY_TTL = 30 * 60 * 1000;
    var REQ_TIMEOUT = 6000;
    var VIDEO_TIMEOUT = 4200;
    var TIZAM_DIRECT_TIMEOUT = 8500;
    var MAX_ITEMS = 72;
    var MAX_LOGS = 250;
    var PREFETCH_PX = 1600;

    var K_SOURCE = 'lampa_adult_v0693b_source';
    var K_MODE = 'lampa_adult_v0693b_mode';
    var K_MIRROR = 'lampa_adult_v0693b_mirror_';
    var K_LAST_MODE = 'lampa_adult_v0693b_last_mode_';
    var K_WATCHED = 'lampa_adult_v0693b_watched';
    var K_LOGS = 'lampa_adult_v0693b_logs';

    var PROXIES = {
        codetabs: function (u) { return 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u); },
        allorigins: function (u) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u); },
        corsproxy: function (u) { return 'https://corsproxy.io/?' + encodeURIComponent(u); }
    };

    var SOURCES = [
        { id: 'lenporno', name: 'Lenporno', preferProxy: false, mirrors: ['https://my.lenporno.live', 'https://lenporno.live', 'https://hu.lenporno.xyz'] },
        { id: 'tizam', name: 'Tizam', preferProxy: true, mirrors: ['https://big.tizam.ru', 'https://tizam.org', 'https://tizam.top'] },
        { id: 'telegram', name: 'Telegram', preferProxy: false, mirrors: [] }
    ];

    var cache = Object.create(null);
    var catCache = Object.create(null);
    var paging = Object.create(null);
    var logs = [];
    var flushTimer = null;
    var RequestClass = window.Lampa && (Lampa.Reguest || Lampa.Network);

    /* ---------------------------- HELPERS ---------------------------- */

    function sGet(k, d) {
        try { var v = Lampa.Storage.get(k, d); return v === undefined || v === null ? d : v; } catch (e) { return d; }
    }
    function sSet(k, v) { try { Lampa.Storage.set(k, v); } catch (e) {} }
    function sDel(k) { try { Lampa.Storage.delete(k); } catch (e) {} }

    function flushLogs() {
        flushTimer = null;
        sSet(K_LOGS, logs.slice(-MAX_LOGS));
    }

    function addLog(tag, data) {
        var msg = typeof data === 'string' ? data : (function () { try { return JSON.stringify(data); } catch (e) { return String(data); } })();
        logs.push({ ts: new Date().toISOString().slice(11, 23), tag: tag || 'info', data: msg.slice(0, 400) });
        if (logs.length > MAX_LOGS) logs = logs.slice(-MAX_LOGS);
        if (!flushTimer) flushTimer = setTimeout(flushLogs, 1200);
    }

    function getLogs() {
        if (logs.length) return logs;
        var stored = sGet(K_LOGS, []);
        if (Array.isArray(stored)) logs = stored.slice(-MAX_LOGS);
        return logs;
    }

    function clearLogs() {
        logs = [];
        if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
        sDel(K_LOGS);
    }

    function copyLogs() {
        var text = getLogs().map(function (x) { return x.ts + ' [' + x.tag + '] ' + x.data; }).join('\n');
        if (!text) return Lampa.Noty.show('Логов пока нет');
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { Lampa.Noty.show('Логи скопированы'); }, function () { fallbackCopy(text); });
        } else fallbackCopy(text);
    }

    function fallbackCopy(text) {
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;left:-9999px;opacity:0;';
            document.body.appendChild(ta);
            ta.select();
            var ok = document.execCommand('copy');
            document.body.removeChild(ta);
            Lampa.Noty.show(ok ? 'Логи скопированы' : 'Не удалось скопировать');
        } catch (e) { Lampa.Noty.show('Ошибка копирования'); }
    }

    function getSource(id) {
        var w = id || sGet(K_SOURCE, 'lenporno');
        for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].id === w) return SOURCES[i];
        return SOURCES[0];
    }

    function decode(s) {
        return String(s || '')
            .replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;|&#x27;/gi, "'")
            .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
            .replace(/\\\//g, '/').replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); });
    }

    function textClean(s) {
        return decode(String(s || '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
    }

    function normUrl(u, base, stripSearch) {
        if (!u) return '';
        try {
            var p = base ? new URL(decode(u).trim(), base) : new URL(decode(u).trim());
            if (!/^https?:$/i.test(p.protocol)) return '';
            p.hash = '';
            p.hostname = p.hostname.toLowerCase().replace(/^www\./, '');
            p.pathname = p.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
            if (stripSearch) p.search = '';
            else if (p.searchParams.sort) p.searchParams.sort();
            return p.toString();
        } catch (e) { return ''; }
    }

    function pagingKey(sourceId, sectionUrl) {
        return (sourceId || 'lenporno') + '::' + (sectionUrl ? normUrl(sectionUrl, '', false).toLowerCase() : 'home');
    }

    function mirrorsOrder(src) {
        var list = (src.mirrors || []).slice();
        var saved = sGet(K_MIRROR + src.id, '');
        var i = list.indexOf(saved);
        if (i > 0) { list.splice(i, 1); list.unshift(saved); }
        return list;
    }

    function modesOrder(src, forVideo) {
        var sel = sGet(K_MODE, 'auto');
        if (sel !== 'auto') return [PROXIES[sel] ? sel : 'direct'];
        if (forVideo && src.id === 'lenporno') return ['direct', 'codetabs'];
        var list = src.preferProxy ? ['codetabs', 'allorigins', 'corsproxy', 'direct'] : ['direct', 'codetabs', 'allorigins', 'corsproxy'];
        var last = sGet(K_LAST_MODE + src.id, '');
        if (last && list.indexOf(last) > 0) list = [last].concat(list.filter(function (m) { return m !== last; }));
        return list;
    }

    function isSameOrMirror(candidate, current, src) {
        try {
            var c = new URL(candidate).hostname.toLowerCase().replace(/^www\./, '');
            var cur = new URL(current).hostname.toLowerCase().replace(/^www\./, '');
            if (c === cur) return true;
            return (src.mirrors || []).some(function (m) {
                var mh = new URL(m).hostname.toLowerCase().replace(/^www\./, '');
                return c === mh || c.slice(-mh.length - 1) === '.' + mh;
            });
        } catch (e) { return false; }
    }

    function bodyProblem(body) {
        var v = String(body || '');
        if (v.length < 40) return 'короткий ответ';
        if (/error 521|521 web server/i.test(v)) return 'HTTP 521';
        if (/522 connection timed/i.test(v)) return 'HTTP 522';
        if (/just a moment|cf-chl-|cloudflare ray id|captcha|verify your age|ageverifybox/i.test(v)) return 'Cloudflare/CAPTCHA';
        return '';
    }

    function isWatched(item) {
        var map = sGet(K_WATCHED, {});
        var k = normUrl(item && (item.page || item.url || item.id), '', true).toLowerCase();
        return !!(k && map[k]);
    }

    function markWatched(item) {
        var k = normUrl(item && (item.page || item.url || item.id), '', true).toLowerCase();
        if (!k) return;
        var map = sGet(K_WATCHED, {});
        map[k] = Date.now();
        var keys = Object.keys(map);
        if (keys.length > 300) {
            keys.sort(function (a, b) { return map[a] - map[b]; });
            keys.slice(0, keys.length - 300).forEach(function (x) { delete map[x]; });
        }
        sSet(K_WATCHED, map);
    }

    /* ---------------------------- NETWORK ---------------------------- */

    function reqOne(url, mode, timeout, ok, fail) {
        if (!RequestClass) return fail('RequestClass missing');
        var req = new RequestClass();
        var fn = req.native || req.quiet || req.silent;
        if (typeof fn !== 'function') return fail('no method');
        var done = false;
        var target = PROXIES[mode] ? PROXIES[mode](url) : url;
        fn.call(req, target, function (d) {
            if (done) return; done = true;
            ok(String(d === undefined || d === null ? '' : d));
        }, function (xhr, ex) {
            if (done) return; done = true;
            fail((xhr && xhr.status ? 'HTTP ' + xhr.status : '') || ex || 'net err');
        }, false, { dataType: 'text', timeout: timeout || REQ_TIMEOUT });
    }

    function reqPage(url, src, opts, ok, fail) {
        opts = opts || {};
        var isVid = !!opts.forVideo;
        var urls = [url];
        try {
            var p = new URL(url);
            mirrorsOrder(src).slice(0, isVid ? 2 : 3).forEach(function (m) {
                var mo = m.replace(/\/+$/, '');
                if (mo !== p.origin) urls.push(mo + p.pathname + p.search);
            });
        } catch (e) {}

        var modes = modesOrder(src, isVid).slice(0, isVid ? 2 : 4);
        var errs = [];
        var ui = 0;

        function nextUrl() {
            if (ui >= urls.length) { addLog('page:fail', url + ' ' + errs.slice(-3).join('|')); return fail(errs.join(' | ') || 'нет ответа'); }
            var u = urls[ui++];
            var mi = 0;
            function nextMode() {
                if (mi >= modes.length) return nextUrl();
                var m = modes[mi++];
                var t = isVid ? VIDEO_TIMEOUT : (src.id === 'tizam' && m === 'direct' ? TIZAM_DIRECT_TIMEOUT : REQ_TIMEOUT);
                reqOne(u, m, t, function (body) {
                    var prob = bodyProblem(body);
                    if (prob) {
                        errs.push(m + ':' + prob);
                        if (isVid && prob === 'Cloudflare/CAPTCHA') return nextUrl();
                        return nextMode();
                    }
                    ok(body, m, u);
                }, function (e) { errs.push(m + ':' + e); nextMode(); });
            }
            nextMode();
        }
        nextUrl();
    }

    function reqTelegram(src, sectionUrl, sectionTitle, ok, fail) {
        var manifest = String(TELEGRAM_MANIFEST_URL || '').trim();
        var base = String(TELEGRAM_WORKER_URL || '').replace(/\/+$/, '');
        var useManifest = /^https?:\/\//i.test(manifest);
        if (!useManifest && (!/^https:\/\//i.test(base) || /YOUR-WORKER|PASTE_YOUR_API_KEY/i.test(base + TELEGRAM_API_KEY))) {
            addLog('tg:err', 'not configured');
            return fail('Не задан TELEGRAM_MANIFEST_URL или Worker.');
        }
        var xhr = new XMLHttpRequest();
        xhr.open('GET', useManifest ? manifest : (base + '/api/videos'), true);
        xhr.timeout = REQ_TIMEOUT;
        if (!useManifest && TELEGRAM_API_KEY) xhr.setRequestHeader('Authorization', 'Bearer ' + TELEGRAM_API_KEY);
        xhr.onload = function () {
            if (xhr.status < 200 || xhr.status >= 300) return fail('Telegram HTTP ' + xhr.status);
            var data; try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { return fail('Telegram JSON err'); }
            var raw = Array.isArray(data) ? data : (data.items || []);
            var filterGroup = (sectionUrl && sectionUrl.indexOf('tg-group:') === 0) ? sectionTitle : '';
            var groups = Object.create(null);
            var items = [];
            raw.forEach(function (it, idx) {
                var stream = it.stream_url || it.url || '';
                if (!stream) return;
                var g = String(it.category || it.group || '').trim();
                if (g && !groups[g]) groups[g] = { id: 'tg:' + g, title: g, url: 'tg-group:' + g };
                if (filterGroup && g !== filterGroup) return;
                var sec = parseInt(it.duration || 0, 10);
                items.push({
                    id: 'tg:' + (it.id || idx), page: stream, url: stream, streamUrl: stream,
                    title: it.title || 'Видео Telegram', poster: it.poster_url || it.poster || '',
                    duration: sec ? (Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2)) : '',
                    quality: it.quality || '', source: 'telegram', sourceName: 'Telegram'
                });
            });
            catCache.telegram = { time: Date.now(), items: Object.keys(groups).map(function (k) { return groups[k]; }) };
            ok(items, manifest || base, 'tg');
        };
        xhr.onerror = xhr.ontimeout = function () { fail('Telegram сеть'); };
        xhr.send();
    }

    /* ---------------------------- PARSERS ---------------------------- */

    function isVideoUrl(href, src) {
        var u = normUrl(href, (src.mirrors[0] || 'https://example.com') + '/', true);
        if (!u) return false;
        var path = new URL(u).pathname;
        if (src.id === 'tizam') {
            if (/^\/categories\/[^/]+\/[^/]+/i.test(path)) return true;
            if (/^\/porn\/[^/]+/i.test(path)) return false;
            return /\.(?:html?|php)$/i.test(path) || /\/(?:video|watch|view)\/[^/]{3,}/i.test(path);
        }
        if (/^\/(?:new-update|most-popular|the-best|full-hd|categories|category|tags|tag|search|page|login|about|contact)(?:\/|$)/i.test(path)) return false;
        var parts = path.split('/').filter(Boolean);
        return parts.length >= 1 && parts[parts.length - 1].length > 5;
    }

    function parseCategories(html, src, base) {
        if (typeof DOMParser === 'undefined') return [];
        var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
        var links = doc.querySelectorAll('nav a[href], header a[href], .menu a[href], .categories a[href], .sidebar a[href]');
        if (!links.length) links = doc.querySelectorAll('a[href]');
        var out = [], seen = Object.create(null);
        var deny = /^\/(?:login|register|premium|about|contact|privacy|terms|search|page|random)(?:\/|$)/i;
        var allow = /\/(?:category|categories|cat|genre|tag|channel|porn|new-update|most-popular|the-best|full-hd|popular|best|top)(?:\/|$)/i;

        for (var i = 0; i < links.length && out.length < 36; i++) {
            var a = links[i];
            var title = textClean(a.textContent || a.getAttribute('title') || '');
            if (!title || title.length < 2 || title.length > 34 || /^\d+$/.test(title)) continue;
            var u = normUrl(a.getAttribute('href'), base + '/', true);
            if (!u || !isSameOrMirror(u, base + '/', src)) continue;
            var path = new URL(u).pathname;
            var parts = path.split('/').filter(Boolean);
            // Отсекаем сам /categories/, /porn/<video-slug>/ и глубокие пути вида /categories/<a>/<b>/
            if (path === '/' || /^\/categories\/?$/i.test(path) || deny.test(path) || !allow.test(path)) continue;
            if (src.id === 'tizam' && (/^\/porn\/[^/]+/i.test(path) || (parts[0] === 'categories' && parts.length > 2))) continue;
            if (seen[u]) continue;
            seen[u] = true;
            out.push({ id: u, title: title, url: u });
        }
        return out;
    }

    function pickPoster(el) {
        if (!el) return '';
        var imgs = el.tagName && el.tagName.toLowerCase() === 'img' ? [el] : [].slice.call(el.querySelectorAll ? el.querySelectorAll('img') : [], 0, 5);
        for (var i = 0; i < imgs.length; i++) {
            var v = imgs[i].getAttribute('data-src') || imgs[i].getAttribute('data-original') || imgs[i].getAttribute('data-thumb') || imgs[i].getAttribute('src') || '';
            if (v && !/placeholder|spinner|blank\.|img_load|data:image/i.test(v)) return v;
        }
        var st = (el.getAttribute && el.getAttribute('style')) || '';
        var bg = st.match(/url\((['"]?)(.*?)\1\)/i);
        return bg && bg[2] && !/data:image/i.test(bg[2]) ? bg[2] : '';
    }

    function parseCards(html, src, base) {
        if (typeof DOMParser === 'undefined') return [];
        var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
        var scope = doc.querySelector('main, #dle-content, .content, body') || doc;
        var anchors = scope.querySelectorAll('a[href]');
        var items = [], seen = Object.create(null);

        for (var i = 0; i < anchors.length && items.length < MAX_ITEMS; i++) {
            var a = anchors[i];
            var href = a.getAttribute('href') || '';
            if (!isVideoUrl(href, src)) continue;
            var root = (a.closest && a.closest('.thumb-block,.thumb,.video-item,.video-card,.shortstory,.item')) || a.parentElement || a;
            var posterRaw = pickPoster(a) || pickPoster(root);
            var title = textClean(a.getAttribute('title') || (root.querySelector && (root.querySelector('.title,.video-title,.thumb-under a') || {}).textContent) || a.textContent || '');
            if (!posterRaw && !title) continue;
            var page = normUrl(href, base + '/', src.id === 'lenporno' || src.id === 'tizam');
            if (!page || seen[page]) continue;
            seen[page] = true;
            var poster = posterRaw ? normUrl(posterRaw, base + '/', false) : '';
            var txt = root.textContent || '';
            var dur = (txt.match(/\b(\d{1,3}:\d{2}(?::\d{2})?)\b/) || [])[1] || '';
            var qm = (txt + ' ' + posterRaw).match(/\b(4K|2160p|1080p|720p|480p)\b/i);
            items.push({
                id: page, page: page, url: page, title: title || 'Видео', poster: poster,
                duration: dur, quality: qm ? qm[1].replace(/2160p/i, '4K') : '',
                source: src.id, sourceName: src.name
            });
        }
        return items;
    }

    function nextPageUrl(html, curUrl, src) {
        if (typeof DOMParser === 'undefined') return '';
        var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
        var links = doc.querySelectorAll('a[href]');
        for (var i = 0; i < links.length; i++) {
            var a = links[i];
            var txt = textClean(a.textContent || a.getAttribute('aria-label') || '');
            var cls = (a.className || '') + ' ' + ((a.parentElement && a.parentElement.className) || '');
            if (!/(^|\s)next(\s|$)/i.test(a.getAttribute('rel') || '') && !/next|pagination__next/i.test(cls) && !/следующ|далее|next|»/i.test(txt)) continue;
            var cand = normUrl(a.getAttribute('href'), curUrl, false);
            if (cand && cand !== curUrl && isSameOrMirror(cand, curUrl, src)) return cand;
        }
        try {
            var u = new URL(curUrl);
            if (src.id === 'tizam' && /\/categories\/[^/]+\/?$/i.test(u.pathname) && !u.searchParams.has('p')) {
                u.searchParams.set('p', '1'); return u.toString();
            }
            if (u.searchParams.has('p')) {
                u.searchParams.set('p', String((parseInt(u.searchParams.get('p'), 10) || 1) + 1));
                return u.toString();
            }
        } catch (e) {}
        return '';
    }

    /* ---------------------------- CATALOG & PAGING ---------------------------- */

    function makeResponse(src, title, page, items, hasNext) {
        return {
            results: items, page: page, total_pages: hasNext ? page + 50 : page,
            title: src.name + (title ? ' · ' + title : ''),
            line_type: 'movie', category: src.id, source: src.id,
            cardClass: function (el) { return new VideoCard(el); }
        };
    }

    function loadSection(src, sectionUrl, sectionTitle, opts, ok, fail) {
        opts = opts || {};
        if (src.id === 'telegram') return reqTelegram(src, sectionUrl, sectionTitle, ok, fail);

        var key = pagingKey(src.id, sectionUrl);
        var cEntry = !opts.noCache && cache[key];
        if (cEntry && Date.now() - cEntry.time < CACHE_TTL) {
            var st = paging[key];
            if (st && st.firstUrl) {
                st.curUrl = st.firstUrl; st.nextUrl = st.firstNextUrl; st.page = 1;
                st.stopped = !st.nextUrl; st.loading = false; st.prefetch = null; st.waiting = [];
                st.seen = Object.create(null);
                Object.keys(st.firstSeen).forEach(function (k) { st.seen[k] = true; });
            }
            return ok(cEntry.items, cEntry.base, cEntry.mode);
        }

        function finish(body, mode, usedUrl) {
            var base = usedUrl || sectionUrl || mirrorsOrder(src)[0];
            var items = parseCards(body, src, base);
            if (!items.length) {
                addLog('sec:empty', base);
                return fail('В разделе нет карточек');
            }
            var origin = base; try { origin = new URL(base).origin; } catch (e) {}
            sSet(K_MIRROR + src.id, origin);
            sSet(K_LAST_MODE + src.id, mode);

            if (!sectionUrl) {
                var cats = parseCategories(body, src, origin);
                if (cats.length) catCache[src.id] = { time: Date.now(), items: cats };
            }

            var seen = Object.create(null), firstSeen = Object.create(null);
            items.forEach(function (it) { seen[it.page] = firstSeen[it.page] = true; });
            var firstNext = nextPageUrl(body, base, src);
            paging[key] = {
                src: src, title: sectionTitle || '', base: origin, mode: mode, page: 1,
                curUrl: base, nextUrl: firstNext, firstUrl: base, firstNextUrl: firstNext,
                seen: seen, firstSeen: firstSeen, stopped: !firstNext,
                loading: false, prefetch: null, waiting: []
            };
            if (!opts.noCache) cache[key] = { time: Date.now(), items: items, base: origin, mode: mode };
            addLog('sec:ok', src.id + ' ' + items.length + ' next=' + (firstNext || 'none'));
            ok(items, origin, mode);
        }

        if (sectionUrl) {
            addLog('sec:start', src.id + ' ' + sectionUrl);
            return reqPage(sectionUrl, src, opts, finish, fail);
        }

        addLog('sec:start', src.id + ' home');
        var list = mirrorsOrder(src);
        var idx = 0;
        function tryMirror() {
            if (idx >= list.length) return fail(src.name + ': нет ответа');
            var m = list[idx++];
            reqPage(m.replace(/\/+$/, '') + '/', src, opts, finish, tryMirror);
        }
        tryMirror();
    }

    function prefetch(src, key) {
        var st = paging[key];
        if (!st || !st.nextUrl || st.stopped || st.loading || st.prefetch) return;
        var target = st.nextUrl;
        st.loading = true;
        addLog('pf:start', src.id + ' ' + target);
        reqPage(target, src, {}, function (body, mode, usedUrl) {
            st.loading = false;
            var base = usedUrl || target;
            var unique = parseCards(body, src, base).filter(function (it) {
                if (st.seen[it.page]) return false;
                st.seen[it.page] = true; return true;
            });
            var nxt = nextPageUrl(body, base, src);
            if (nxt === base) nxt = '';
            st.prefetch = { url: target, base: base, items: unique, nextUrl: nxt, mode: mode };
            addLog('pf:ok', src.id + ' u=' + unique.length);
            var w = st.waiting; st.waiting = []; w.forEach(function (fn) { fn(); });
        }, function (e) {
            st.loading = false; addLog('pf:fail', e);
            var w = st.waiting; st.waiting = []; w.forEach(function (fn) { fn(); });
        });
    }

    function nextCatalogPage(src, key, page, ok, fail) {
        var st = paging[key];
        if (!st || !st.nextUrl || st.stopped) return ok(makeResponse(src, st ? st.title : '', page, [], false));

        if (st.prefetch && (st.prefetch.url === st.nextUrl || st.prefetch.base === st.nextUrl)) {
            var pf = st.prefetch; st.prefetch = null;
            st.curUrl = pf.base; st.nextUrl = pf.nextUrl; st.page = page; st.stopped = !pf.nextUrl;
            addLog('page:pf_hit', src.id + ' p=' + page);
            return ok(makeResponse(src, st.title, page, pf.items, !!pf.nextUrl));
        }

        if (st.loading) {
            return st.waiting.push(function () { nextCatalogPage(src, key, page, ok, fail); });
        }

        var target = st.nextUrl;
        st.loading = true;
        addLog('page:req', src.id + ' p=' + page);
        reqPage(target, src, {}, function (body, mode, usedUrl) {
            st.loading = false;
            var base = usedUrl || target;
            var unique = parseCards(body, src, base).filter(function (it) {
                if (st.seen[it.page]) return false;
                st.seen[it.page] = true; return true;
            });
            var nxt = nextPageUrl(body, base, src);
            if (nxt === base) nxt = '';
            st.curUrl = base; st.nextUrl = nxt; st.page = page; st.stopped = !nxt;
            var w = st.waiting; st.waiting = []; w.forEach(function (fn) { fn(); });
            ok(makeResponse(src, st.title, page, unique, !!nxt));
        }, function (e) {
            st.loading = false;
            var w = st.waiting; st.waiting = []; w.forEach(function (fn) { fn(); });
            addLog('page:err', e); fail(e);
        });
    }

    function findStream(html, pageUrl) {
        var txt = String(html || '').replace(/\\\//g, '/');
        var matches = txt.match(/https?:\/\/[^\s"'<>]+\.(?:m3u8|mp4|m4v)(?:\?[^\s"'<>]*)?/gi) || [];
        var pick = '';
        for (var i = 0; i < matches.length; i++) {
            if (/file_lq|_lq\.|480|720/i.test(matches[i])) { pick = matches[i]; break; }
        }
        var iframe = (txt.match(/<iframe\b[^>]*src=["']([^"']+)["']/i) || [])[1] || '';
        return { url: pick || matches[0] || '', iframe: iframe ? normUrl(iframe, pageUrl, false) : '' };
    }

    /* ---------------------------- UI & CARDS ---------------------------- */

    function VideoCard(data) {
        this.data = data; this.item = null; this.$item = null; this.img = null; this.done = false;
        this.create = function () {
            this.$item = $(Lampa.Template.js('lampa_adult_card'));
            this.item = this.$item[0];
            this.img = this.$item.find('.card__img')[0];
            this.$item.find('.card__title').text(data.title || 'Видео');
            this.$item.find('.adult-card__meta').text(data.sourceName || '');
            if (data.quality) this.$item.find('.adult-card__quality').text(data.quality).show();
            if (data.duration) this.$item.find('.adult-card__duration').text(data.duration).show();
            if (isWatched(data)) this.$item.find('.adult-card__watched').show();
            var self = this;
            this.$item.on('hover:enter', function () { if (self.onEnter) self.onEnter(self.item, data); });
            this.item.addEventListener('visible', this.visible.bind(this));
            this.img.onload = function () { self.done = true; self.item.classList.add('is-loaded'); self.img.classList.add('is-loaded'); };
            this.img.onerror = function () { self.done = true; self.item.classList.add('is-loaded', 'is-broken'); self.img.src = './img/img_broken.svg'; self.img.classList.add('is-loaded'); };
        };
        this.visible = function () {
            if (!this.img) return;
            if (!data.poster) { this.item.classList.add('is-loaded', 'is-broken'); this.img.src = './img/img_broken.svg'; this.img.classList.add('is-loaded'); return; }
            if (this.img.getAttribute('src') !== data.poster) this.img.src = data.poster;
            if (this.img.complete && this.img.naturalWidth > 0) { this.done = true; this.item.classList.add('is-loaded'); this.img.classList.add('is-loaded'); }
        };
        this.destroy = function () { if (this.$item) this.$item.off().remove(); };
        this.render = function (js) { return js ? this.item : this.$item; };
    }

    function restoreFocus() { try { Lampa.Controller.toggle('content'); } catch (e) {} }

    function playVideo(el) {
        if (!el || !el.page) return;
        addLog('video:req', el.source + ' ' + el.page);
        if (el.source === 'telegram') { markWatched(el); return Lampa.Player.play({ title: el.title, url: el.streamUrl || el.page }); }
        Lampa.Loading.start();
        var src = getSource(el.source);
        reqPage(el.page, src, { forVideo: true, noCache: true }, function (html) {
            var f = findStream(html, el.page);
            if (f.url) { Lampa.Loading.stop(); restoreFocus(); markWatched(el); addLog('video:ok', f.url); return Lampa.Player.play({ title: el.title, url: f.url }); }
            if (!f.iframe) { Lampa.Loading.stop(); restoreFocus(); addLog('video:none', el.page); return Lampa.Noty.show('Ссылка на видео не найдена'); }
            reqPage(f.iframe, src, { forVideo: true }, function (embHtml) {
                Lampa.Loading.stop(); restoreFocus();
                var emb = findStream(embHtml, f.iframe);
                if (!emb.url) return Lampa.Noty.show('Ссылка на видео не найдена');
                markWatched(el); Lampa.Player.play({ title: el.title, url: emb.url });
            }, function () { Lampa.Loading.stop(); restoreFocus(); Lampa.Noty.show('Ошибка загрузки плеера'); });
        }, function (err) { Lampa.Loading.stop(); restoreFocus(); addLog('video:fail', err); Lampa.Noty.show('Источник заблокировал видео'); });
    }

    function componentCategory(object) {
        var comp = new Lampa.InteractionCategory(object);
        comp.create = function () {
            var self = this;
            if (this.activity && this.activity.loader) this.activity.loader(true);
            var src = getSource(object.source);
            var key = pagingKey(src.id, object.sectionUrl);
            function load() {
                loadSection(src, object.sectionUrl || '', object.sectionTitle || '', {}, function (items) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    var st = paging[key];
                    self.build(makeResponse(src, object.sectionTitle || '', 1, items, !!(st && st.nextUrl)));
                    var host = self.render();
                    host.find('.category-full').addClass('lampa-adult-grid');
                    var scrollEl = host.find('.scroll')[0];
                    if (scrollEl && !scrollEl.__adultBound) {
                        scrollEl.__adultBound = true;
                        var t = null;
                        scrollEl.addEventListener('scroll', function () {
                            if (t) return;
                            t = setTimeout(function () { t = null; if (scrollEl.scrollHeight - (scrollEl.scrollTop + scrollEl.clientHeight) <= PREFETCH_PX) prefetch(src, key); }, 150);
                        }, { passive: true });
                    }
                }, function (msg) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    var box = $('<div class="lampa-adult-state"><div class="lampa-adult-state__title">Раздел пуст или недоступен</div><div class="lampa-adult-state__msg"></div><div class="lampa-adult-state__actions"><div class="selector lampa-adult-btn" data-a="groups">К группам</div><div class="selector lampa-adult-btn" data-a="source">Источник</div></div></div>');
                    box.find('.lampa-adult-state__msg').text(String(msg || '').slice(0, 180));
                    box.find('[data-a="groups"]').on('hover:enter', function () { showGroups(src.id); });
                    box.find('[data-a="source"]').on('hover:enter', showSources);
                    self.render().find('.category-full, .scroll__body').eq(0).empty().append(box);
                    restoreFocus();
                });
            }
            load();
        };
        comp.nextPageReuest = function (params, resolve, reject) {
            var src = getSource((params && params.source) || object.source);
            var key = pagingKey(src.id, object.sectionUrl);
            nextCatalogPage(src, key, (params && params.page) || 2, function (d) { resolve.call(comp, d); }, function (e) { reject.call(comp, e); });
        };
        comp.cardRender = function (params, el, card) { card.onMenu = false; card.onEnter = function () { playVideo(el); }; };
        return comp;
    }

    /* ---------------------------- MENUS ---------------------------- */

    function selectMenu(title, items, cb) { Lampa.Select.show({ title: title, items: items, onSelect: cb, onBack: restoreFocus }); }

    function openFeed(sourceId, sectionUrl, sectionTitle) {
        var src = getSource(sourceId);
        addLog('nav:open', src.id + (sectionTitle ? ' [' + sectionTitle + ']' : ''));
        Lampa.Activity.push({
            url: sectionUrl || src.id, title: src.name + (sectionTitle ? ' · ' + sectionTitle : ''),
            component: 'lampa_adult_category', page: 1, source: src.id,
            sectionUrl: sectionUrl || '', sectionTitle: sectionTitle || ''
        });
    }

    function showGroups(sourceId) {
        var src = getSource(sourceId);
        var cached = catCache[src.id];
        function draw(groups) {
            var list = [{ title: '▶ Главная / Все', subtitle: src.name, sectionUrl: '', sectionTitle: '' }];
            (groups || []).forEach(function (g) { list.push({ title: g.title, subtitle: src.name, sectionUrl: g.url, sectionTitle: g.title }); });
            selectMenu('Группы · ' + src.name, list, function (it) {
                Lampa.Select.close();
                setTimeout(function () { openFeed(src.id, it.sectionUrl, it.sectionTitle); }, 80);
            });
        }
        if (cached && Date.now() - cached.time < CATEGORY_TTL && cached.items.length) return draw(cached.items);
        if (src.id === 'telegram') return draw(cached ? cached.items : []);
        Lampa.Loading.start();
        loadSection(src, '', '', {}, function () { Lampa.Loading.stop(); draw((catCache[src.id] && catCache[src.id].items) || []); }, function () { Lampa.Loading.stop(); draw([]); });
    }

    function showSources() {
        var cur = getSource().id;
        selectMenu('Источник', SOURCES.map(function (s) {
            return { title: s.name, subtitle: s.mirrors[0] || 'JSON / Worker', selected: s.id === cur, source: s.id };
        }), function (it) {
            sSet(K_SOURCE, it.source); addLog('cfg:source', it.source);
            Lampa.Select.close();
            setTimeout(function () { showGroups(it.source); }, 80);
        });
    }

    function showLogs() {
        var list = getLogs();
        var items = [
            { title: '📋 Скопировать логи (' + list.length + ')', act: 'copy' },
            { title: '🗑 Очистить логи', act: 'clear' }
        ];
        list.slice(-20).reverse().forEach(function (x) { items.push({ title: x.ts + ' · ' + x.tag, subtitle: x.data, act: 'copy' }); });
        selectMenu('Логи · ' + VERSION, items, function (it) {
            Lampa.Select.close();
            if (it.act === 'clear') { clearLogs(); Lampa.Noty.show('Очищено'); setTimeout(showLogs, 80); }
            else copyLogs();
        });
    }

    function runDiag() {
        var res = [], i = 0;
        Lampa.Loading.start();
        function next() {
            if (i >= SOURCES.length) { Lampa.Loading.stop(); return selectMenu('Диагностика · ' + VERSION, res, function () { Lampa.Select.close(); showSystem(); }); }
            var s = SOURCES[i++];
            loadSection(s, '', '', { noCache: true }, function (items, base, mode) {
                res.push({ title: '✓ ' + s.name + ': ' + items.length + ' (' + mode + ')', subtitle: base }); next();
            }, function (err) { res.push({ title: '✗ ' + s.name, subtitle: String(err).slice(0, 140) }); next(); });
        }
        next();
    }

    function showModes() {
        var cur = sGet(K_MODE, 'auto');
        var modes = [['auto', 'Авто'], ['direct', 'Напрямую'], ['codetabs', 'CodeTabs'], ['allorigins', 'AllOrigins'], ['corsproxy', 'CorsProxy']];
        selectMenu('Режим соединения', modes.map(function (m) { return { title: (m[0] === cur ? '✓ ' : '') + m[1], val: m[0] }; }), function (it) {
            sSet(K_MODE, it.val); Lampa.Select.close(); setTimeout(showSystem, 80);
        });
    }

    function showSystem() {
        var mode = sGet(K_MODE, 'auto');
        selectMenu('Системные · ' + VERSION, [
            { title: 'Режим соединения: ' + mode, act: 'mode' },
            { title: 'Проверить все источники', act: 'diag' },
            { title: 'Очистить кэш и маршруты', act: 'clear' },
            { title: 'Логи (' + getLogs().length + ')', act: 'logs' }
        ], function (it) {
            Lampa.Select.close();
            setTimeout(function () {
                if (it.act === 'mode') showModes();
                else if (it.act === 'diag') runDiag();
                else if (it.act === 'logs') showLogs();
                else if (it.act === 'clear') {
                    cache = Object.create(null); catCache = Object.create(null); paging = Object.create(null);
                    SOURCES.forEach(function (s) { sDel(K_MIRROR + s.id); sDel(K_LAST_MODE + s.id); });
                    addLog('cfg:clear', 'done'); Lampa.Noty.show('Кэш и маршруты очищены'); setTimeout(showSystem, 80);
                }
            }, 80);
        });
    }

    function showRoot() {
        var src = getSource();
        var gCount = (catCache[src.id] && catCache[src.id].items.length) || 0;
        selectMenu('Lampa Adult · ' + VERSION, [
            { title: 'Источник: ' + src.name, subtitle: 'Выбор источника -> группы', act: 'src' },
            { title: 'Группы' + (gCount ? ' (' + gCount + ')' : ''), subtitle: src.name, act: 'grp' },
            { title: 'Системные →', subtitle: 'Сеть, проверка, кэш, логи', act: 'sys' }
        ], function (it) {
            Lampa.Select.close();
            setTimeout(function () {
                if (it.act === 'src') showSources();
                else if (it.act === 'grp') showGroups(src.id);
                else if (it.act === 'sys') showSystem();
            }, 80);
        });
    }

    /* ---------------------------- INIT ---------------------------- */

    function injectCss() {
        if (document.getElementById('lampa-adult-v0693b-css')) return;
        var st = document.createElement('style');
        st.id = 'lampa-adult-v0693b-css';
        st.textContent = ''
            + '@keyframes adultShimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}'
            + '.category-full.lampa-adult-grid{display:grid!important;grid-template-columns:repeat(auto-fill,minmax(14em,1fr))!important;gap:.9em!important;padding:1em!important;}'
            + '.lampa-adult-grid .adult-card{width:100%!important;margin:0!important;position:relative!important;transition:transform .16s ease!important;}'
            + '.adult-card .card__view{position:relative!important;width:100%!important;padding-bottom:56.25%!important;height:0!important;overflow:hidden!important;border-radius:.55em!important;background:linear-gradient(110deg,#1f2430 8%,#2e3648 18%,#1f2430 33%)!important;background-size:200% 100%!important;animation:adultShimmer 1.4s linear infinite!important;}'
            + '.adult-card.is-loaded .card__view{animation:none!important;background:#1a1e27!important;}'
            + '.adult-card .card__img{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;object-fit:cover!important;filter:blur(14px) saturate(.75);transform:scale(1.08);opacity:0;transition:filter .36s ease,opacity .36s ease,transform .36s ease;}'
            + '.adult-card .card__img.is-loaded{filter:none;transform:none;opacity:1;}'
            + '.adult-card .card__title{margin-top:.4em!important;font-size:.82em!important;line-height:1.25!important;max-height:2.5em!important;overflow:hidden!important;}'
            + '.adult-card__meta,.adult-card__quality,.adult-card__watched,.adult-card__duration{position:absolute;z-index:2;padding:.12em .45em;border-radius:.3em;font-size:.62em;}'
            + '.adult-card__meta{left:.4em;top:.4em;background:rgba(0,0,0,.72);color:#fff;}'
            + '.adult-card__quality{display:none;right:.4em;top:.4em;background:#48b879;color:#08140d;font-weight:700;}'
            + '.adult-card__watched{display:none;left:.4em;bottom:.4em;background:rgba(0,0,0,.8);color:#48b879;font-weight:700;}'
            + '.adult-card__duration{right:.4em;bottom:.4em;background:rgba(0,0,0,.8);color:#fff;}'
            + '.adult-card.focus{transform:scale(1.04)!important;box-shadow:0 0 0 3px #fff,0 8px 24px rgba(72,184,121,.5)!important;border-radius:.55em!important;}'
            + '.lampa-adult-state{grid-column:1/-1;padding:2.5em 1em;text-align:center;color:#fff;}'
            + '.lampa-adult-state__actions{display:inline-flex;gap:.8em;margin-top:1em;}'
            + '.lampa-adult-btn{padding:.6em 1.1em;border-radius:.4em;background:rgba(255,255,255,.15);}';
        document.head.appendChild(st);
    }

    function start() {
        if (Lampa.Component && Lampa.Component.add && !(Lampa.Component.get && Lampa.Component.get('lampa_adult_category'))) {
            Lampa.Component.add('lampa_adult_category', componentCategory);
        }
        Lampa.Template.add('lampa_adult_card',
            '<div class="card selector layer--visible layer--render adult-card">' +
                '<div class="card__view">' +
                    '<img class="card__img" decoding="async">' +
                    '<div class="adult-card__meta"></div><div class="adult-card__quality"></div>' +
                    '<div class="adult-card__watched">✓</div><div class="adult-card__duration"></div>' +
                '</div><div class="card__title"></div>' +
            '</div>'
        );
        injectCss();

        var proto = Lampa.InteractionCategory && Lampa.InteractionCategory.prototype;
        if (proto && typeof proto.nextPageReuest === 'function' && !proto.__adultHook) {
            var orig = proto.nextPageReuest;
            proto.nextPageReuest = function (p) { addLog('ic:next', { page: p && p.page, source: p && p.source }); return orig.apply(this, arguments); };
            proto.__adultHook = true;
        }
        addLog('plugin:ready', VERSION);

        function addMenu() {
            var list = $('.menu .menu__list').eq(0);
            if (!list.length || list.find('.lampa-adult-menu-item').length) return;
            var btn = $('<li class="menu__item selector lampa-adult-menu-item"><div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></div><div class="menu__text">Lampa Adult</div></li>');
            btn.on('hover:enter', showRoot);
            btn.on('hover:long', runDiag);
            list.append(btn);
        }

        if (window.appready) addMenu();
        else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') addMenu(); });
    }

    if (window.Lampa) (window.appready ? start() : Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') start(); }));
})();
