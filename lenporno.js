/**
 * Lampa Adult v0.6.99b
 * - Фикс гонок пагинации (единый замок на секцию, строгий счётчик страниц).
 * - Синхронизация фокуса и скролла Lampa без рассинхрона рамки.
 * - Бюджет времени для Tizam (14s), лимит зеркал, кэш мёртвых зеркал, без двойного tryMirrorHome.
 * - Потолок качества ТВ (Auto / FHD / 720p) с фолбэком.
 */
(function () {
    'use strict';

    var VERSION = '0.6.99b';
    var TELEGRAM_WORKER_URL = 'https://YOUR-WORKER.workers.dev';
    var TELEGRAM_API_KEY = 'PASTE_YOUR_API_KEY_HERE';
    var TELEGRAM_MANIFEST_URL = '';
    var READY_KEY = 'plugin_lampa_adult_v0699b_ready';
    if (window[READY_KEY]) return;
    window[READY_KEY] = true;

    var CACHE_TTL = 3 * 60 * 1000;
    var CATEGORY_TTL = 30 * 60 * 1000;
    var STREAM_CACHE_TTL = 3 * 60 * 1000;
    var FAILED_VIDEO_TTL = 45000;
    var DEAD_MIRROR_TTL = 2 * 60 * 1000;
    var REQ_TIMEOUT = 5500;
    var VIDEO_TIMEOUT = 4000;
    var TIZAM_DIRECT_TIMEOUT = 5500;
    var TIZAM_BUDGET_MS = 14000;
    var MAX_ITEMS = 72;
    var MAX_GROUPS = 140;
    var MAX_LOGS = 250;

    var K_SOURCE = 'lampa_adult_v0699b_source';
    var K_MODE = 'lampa_adult_v0699b_mode';
    var K_CAP = 'lampa_adult_v0699b_tv_cap';
    var K_MIRROR = 'lampa_adult_v0699b_mirror_';
    var K_LAST_MODE = 'lampa_adult_v0699b_last_mode_';
    var K_WATCHED = 'lampa_adult_v0699b_watched';
    var K_LOGS = 'lampa_adult_v0699b_logs';

    var PROXIES = {
        codetabs: function (u) { return 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u); },
        allorigins: function (u) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u); },
        corsproxy: function (u) { return 'https://corsproxy.io/?' + encodeURIComponent(u); }
    };

    var SOURCES = [
        {
            id: 'lenporno',
            name: 'Lenporno',
            preferProxy: false,
            mirrors: [
                'https://my.lenporno.live',
                'https://lenporno.live',
                'https://hu.lenporno.xyz',
                'https://lenporno.xxx',
                'https://lenporno.mobi'
            ]
        },
        {
            id: 'tizam',
            name: 'Tizam',
            preferProxy: true,
            mirrors: [
                'https://tizam.top',
                'https://tizam.org',
                'https://big.tizam.ru',
                'https://tizam.club',
                'https://tizam.tv',
                'https://tizam.pro',
                'https://m.tizam.ru'
            ]
        },
        { id: 'telegram', name: 'Telegram', preferProxy: false, mirrors: [] }
    ];

    var cache = Object.create(null);
    var catCache = Object.create(null);
    var paging = Object.create(null);
    var streamCache = Object.create(null);
    var failedVideoCache = Object.create(null);
    var deadMirrorCache = Object.create(null);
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

    function getTvCap() {
        var v = sGet(K_CAP, 'auto');
        return (v === '720p' || v === 'fhd' || v === 'auto') ? v : 'auto';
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

    function normalizeCacheKey(url, base) {
        if (!url) return '';
        try {
            var p = base ? new URL(decode(url).trim(), base) : new URL(decode(url).trim());
            if (!/^https?:$/i.test(p.protocol)) return '';
            var params = [];
            p.searchParams.forEach(function (val, key) { params.push([key, val]); });
            params.sort(function (a, b) {
                return a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : (a[0] < b[0] ? -1 : 1);
            });
            var query = '';
            if (params.length) {
                var usp = new URLSearchParams();
                params.forEach(function (pair) { usp.append(pair[0], pair[1]); });
                query = '?' + usp.toString();
            }
            var pathname = p.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
            return p.protocol.toLowerCase() + '//' + p.hostname.toLowerCase().replace(/^www\./, '') + pathname + query;
        } catch (e) {
            return String(url || '').split('#')[0].replace(/\/+$/, '').toLowerCase();
        }
    }

    function resolveUrl(u, base) {
        if (!u) return '';
        try {
            var p = base ? new URL(decode(u).trim(), base) : new URL(decode(u).trim());
            if (!/^https?:$/i.test(p.protocol)) return '';
            p.hash = '';
            return p.toString();
        } catch (e) { return ''; }
    }

    function extractSlug(url, base) {
        var norm = normalizeCacheKey(url, base);
        if (!norm) return '';
        try {
            var parts = new URL(norm).pathname.split('/').filter(Boolean);
            return (parts[parts.length - 1] || '').toLowerCase();
        } catch (e) {
            var clean = norm.split('?')[0].split('/').filter(Boolean);
            return (clean[clean.length - 1] || '').toLowerCase();
        }
    }

    function dedupeKey(item, src) {
        var raw = (item && (item.page || item.url || item.id)) || '';
        if (src && src.id === 'lenporno') {
            var slug = extractSlug(raw, (src.mirrors && src.mirrors[0]) || '');
            if (slug) return 'slug:' + slug;
        }
        return 'url:' + normalizeCacheKey(raw, (src && src.mirrors && src.mirrors[0]) || '').toLowerCase();
    }

    function pagingKey(sourceId, sectionUrl) {
        return (sourceId || 'lenporno') + '::' + (sectionUrl ? normalizeCacheKey(sectionUrl).toLowerCase() : 'home');
    }

    function isMirrorDead(origin) {
        var k = String(origin || '').toLowerCase().replace(/\/+$/, '');
        var ts = deadMirrorCache[k];
        if (!ts) return false;
        if (Date.now() - ts < DEAD_MIRROR_TTL) return true;
        delete deadMirrorCache[k];
        return false;
    }

    function markMirrorDead(origin) {
        var k = String(origin || '').toLowerCase().replace(/\/+$/, '');
        if (k) deadMirrorCache[k] = Date.now();
    }

    function mirrorsOrder(src) {
        var list = (src.mirrors || []).slice();
        var saved = sGet(K_MIRROR + src.id, '');
        var i = list.indexOf(saved);
        if (i > 0) { list.splice(i, 1); list.unshift(saved); }
        var alive = list.filter(function (m) { return !isMirrorDead(m); });
        return alive.length ? alive : list;
    }

    function modesOrder(src, forVideo) {
        var sel = sGet(K_MODE, 'auto');
        if (sel !== 'auto') return [PROXIES[sel] ? sel : 'direct'];
        if (forVideo && src.id === 'lenporno') return ['direct', 'codetabs'];
        var list = src.preferProxy ? ['codetabs', 'allorigins', 'direct'] : ['direct', 'codetabs', 'allorigins'];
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

    function bodyProblem(body, finalUrl) {
        var u = String(finalUrl || '');
        if (/wp-login\.php|redirect_to=|\/login(?:[/?#]|$)/i.test(u)) return 'AUTH_REDIRECT';
        var v = String(body || '');
        if (v.length < 40) return 'короткий ответ';
        if (/error 521|521 web server/i.test(v)) return 'HTTP 521';
        if (/522 connection timed/i.test(v)) return 'HTTP 522';
        if (/just a moment|cf-chl-|cloudflare ray id|captcha|verify your age|ageverifybox/i.test(v)) return 'Cloudflare/CAPTCHA';
        if (/<form[^>]+(?:loginform|wp-login|user_login)/i.test(v)) return 'AUTH_REDIRECT';
        return '';
    }

    function isWatched(item) {
        var map = sGet(K_WATCHED, {});
        var src = getSource(item && item.source);
        var k = dedupeKey(item, src);
        return !!(k && map[k]);
    }

    function markWatched(item) {
        var src = getSource(item && item.source);
        var k = dedupeKey(item, src);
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

    function isFailedVideoCached(url) {
        var key = normalizeCacheKey(url).toLowerCase();
        if (!key) return false;
        var ts = failedVideoCache[key];
        if (!ts) return false;
        if (Date.now() - ts < FAILED_VIDEO_TTL) return true;
        delete failedVideoCache[key];
        return false;
    }

    function markFailedVideo(url) {
        var key = normalizeCacheKey(url).toLowerCase();
        if (key) failedVideoCache[key] = Date.now();
    }

    function getCachedStream(url) {
        var key = normalizeCacheKey(url).toLowerCase();
        var e = key && streamCache[key];
        if (!e) return null;
        if (Date.now() - e.time < STREAM_CACHE_TTL) return e.data;
        delete streamCache[key];
        return null;
    }

    function setCachedStream(url, data) {
        var key = normalizeCacheKey(url).toLowerCase();
        if (key && data) streamCache[key] = { time: Date.now(), data: data };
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

    function buildMirrorUrls(url, src, isVid) {
        var urls = [url];
        try {
            var p = new URL(url);
            var limit = src.id === 'tizam' ? 3 : (isVid ? 2 : 3);
            mirrorsOrder(src).slice(0, limit).forEach(function (m) {
                var mo = m.replace(/\/+$/, '');
                var candidate = mo + p.pathname + p.search;
                if (urls.indexOf(candidate) === -1) urls.push(candidate);
            });
        } catch (e) {}
        return urls;
    }

    function reqPage(url, src, opts, ok, fail) {
        opts = opts || {};
        var isVid = !!opts.forVideo;
        var urls = buildMirrorUrls(url, src, isVid);
        var modes = modesOrder(src, isVid).slice(0, isVid ? 2 : 3);
        var errs = [];
        var ui = 0;
        var startedAt = Date.now();
        var budget = src.id === 'tizam' && !isVid ? TIZAM_BUDGET_MS : 25000;

        function nextUrl() {
            if (Date.now() - startedAt > budget || ui >= urls.length) {
                addLog('page:fail', url + ' ' + errs.slice(-2).join('|'));
                return fail(errs.join(' | ') || 'нет ответа');
            }
            var u = urls[ui++];
            var uOrigin = '';
            try { uOrigin = new URL(u).origin; } catch (e) {}
            var mi = 0;
            var urlFailedHard = 0;

            function nextMode() {
                if (Date.now() - startedAt > budget || mi >= modes.length) {
                    if (urlFailedHard >= modes.length && uOrigin) markMirrorDead(uOrigin);
                    return nextUrl();
                }
                var m = modes[mi++];
                var t = isVid ? VIDEO_TIMEOUT : (src.id === 'tizam' && m === 'direct' ? TIZAM_DIRECT_TIMEOUT : REQ_TIMEOUT);
                reqOne(u, m, t, function (body) {
                    var prob = bodyProblem(body, u);
                    if (prob) {
                        errs.push(uOrigin + ':' + m + ':' + prob);
                        if (prob === 'AUTH_REDIRECT') return nextUrl();
                        if (isVid && /Cloudflare\/CAPTCHA|HTTP 404/i.test(prob)) return nextUrl();
                        return nextMode();
                    }
                    if (opts.requireVideo) {
                        var found = findStreams(body, u);
                        var picked = pickStream(found);
                        if (!picked || !picked.url) {
                            if (found && found.iframe) {
                                return reqPage(found.iframe, src, { forVideo: true }, function (embHtml) {
                                    var emb = pickStream(findStreams(embHtml, found.iframe));
                                    if (emb && emb.url) return ok(embHtml, m, u, emb);
                                    errs.push(uOrigin + ':no_iframe_stream');
                                    nextUrl();
                                }, function () {
                                    errs.push(uOrigin + ':iframe_err');
                                    nextUrl();
                                });
                            }
                            errs.push(uOrigin + ':no_stream');
                            return nextUrl();
                        }
                        return ok(body, m, u, picked);
                    }
                    if (opts.requireItems) {
                        var parsed = parseCardsAndGroups(body, src, u);
                        if (!parsed.items || !parsed.items.length) {
                            errs.push(uOrigin + ':' + m + ':empty');
                            return nextMode();
                        }
                    }
                    ok(body, m, u);
                }, function (e) {
                    var es = String(e || '');
                    errs.push(uOrigin + ':' + m + ':' + es);
                    if (/HTTP (403|404|500|502|503|521|522)/i.test(es)) urlFailedHard++;
                    if (isVid && /HTTP 404/i.test(es)) return nextUrl();
                    nextMode();
                });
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
                    title: cleanTitle(it.title || 'Видео Telegram'), poster: it.poster_url || it.poster || '',
                    duration: sec ? (Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2)) : '',
                    views: it.views ? String(it.views) : '',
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

    var HUB_PATH_RE = /\/(?:category|categories|cat|genre|genres|tag|tags|model|models|pornstars|channel|channels|collections?)(?:\/|$|[?#])/i;
    var DENY_PATH_RE = /^\/(?:login|register|signup|premium|vip|about|contact|contacts|privacy|terms|dmca|faq|help|support|random|search|page|rss|sitemap|wp-login\.php)(?:\/|$)/i;

    function slugToTitle(url) {
        var slug = extractSlug(url);
        if (!slug || /^\d+$/.test(slug)) return '';
        var words = slug.replace(/[-_]+/g, ' ').trim();
        if (!words || words.length < 3) return '';
        return words.charAt(0).toUpperCase() + words.slice(1);
    }

    function cleanTitle(raw, fallbackUrl) {
        var t = textClean(raw);
        if (t) {
            t = t
                .replace(/\b\d{1,3}:\d{2}(?::\d{2})?\b/g, ' ')
                .replace(/\b\d{1,3}(?:[.,]\d+)?\s*%/g, ' ')
                .replace(/\b(?:4K|2160p|1440p|1080p|720p|480p|360p|HD|FHD|UHD|60fps)\b/gi, ' ')
                .replace(/\b\d+(?:[.,]\d+)?\s*(?:k|m|тыс\.?|млн\.?)\s*(?:просмотров|просмотра|просмотр|views?)?/gi, ' ')
                .replace(/\b(?:id|code|v)\s*[:#-]?\s*\d{4,}\b/gi, ' ')
                .replace(/\s*[|•·—–]+\s*/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
                .replace(/^[|•·—–\s]+|[|•·—–\s]+$/g, '')
                .trim();
        }
        if (!t || /^\d{1,12}$/.test(t)) {
            var fromSlug = slugToTitle(fallbackUrl);
            if (fromSlug) return fromSlug;
        }
        return t || '';
    }

    function extractViews(raw) {
        var t = textClean(raw);
        var m = t.match(/\b(\d+(?:[.,]\d+)?\s*(?:k|m|тыс\.?|млн\.?))\b/i);
        if (m) return m[1].replace(/\s+/g, '').replace(/тыс\.?/i, 'K').replace(/млн\.?/i, 'M');
        return '';
    }

    function isGroupUrl(path, src) {
        if (!path || path === '/' || DENY_PATH_RE.test(path)) return false;
        if (src.id === 'tizam') {
            if (/^\/porn(?:\/|$)/i.test(path)) return false;
            var tParts = path.split('/').filter(Boolean);
            return tParts[0] === 'categories' && tParts.length === 2;
        }
        if (/^\/categories\/?$/i.test(path)) return false;
        if (/\/(?:new-update|most-popular|the-best|full-hd|popular|best|top|newest)(?:\/|$)/i.test(path)) return true;
        if (HUB_PATH_RE.test(path)) {
            var parts = path.split('/').filter(Boolean);
            return parts.length <= 2;
        }
        return false;
    }

    function isVideoUrl(href, src) {
        var raw = String(href || '');
        if (!raw || raw === '#' || /^(javascript:|mailto:|tel:)/i.test(raw)) return false;
        if (HUB_PATH_RE.test(raw)) return false;
        var u = resolveUrl(raw, (src.mirrors[0] || 'https://example.com') + '/');
        if (!u) return false;
        var path = new URL(u).pathname;
        if (DENY_PATH_RE.test(path)) return false;
        if (src.id === 'tizam') {
            if (/^\/porn(?:\/|$)/i.test(path)) return false;
            if (/^\/categories\/[^/]+\/[^/]+/i.test(path)) return true;
            return /\.(?:html?|php)$/i.test(path) || /\/(?:video|watch|view)\/[^/]{3,}/i.test(path);
        }
        if (/^\/video\/[^/]+/i.test(path)) return true;
        if (/^\/(?:new-update|most-popular|the-best|full-hd|categories|category|tags|tag|search|page|pornstars|channels)(?:\/|$)/i.test(path)) return false;
        var parts = path.split('/').filter(Boolean);
        var last = parts[parts.length - 1] || '';
        return parts.length >= 1 && last.length > 5 && !/^\d+$/.test(last);
    }

    function mergeCategories(srcId, incoming) {
        var prev = (catCache[srcId] && catCache[srcId].items) || [];
        var map = Object.create(null);
        var merged = [];
        function add(g) {
            if (!g || !g.url || !g.title) return;
            var k = normalizeCacheKey(g.url).toLowerCase();
            if (!k || map[k]) return;
            if (srcId === 'tizam' && /\/porn(?:$|[/?#])/i.test(k)) return;
            map[k] = true;
            merged.push({ id: k, title: g.title, url: k });
        }
        prev.forEach(add);
        (incoming || []).forEach(add);
        catCache[srcId] = { time: Date.now(), items: merged.slice(0, MAX_GROUPS) };
    }

    function parseCategories(html, src, base) {
        if (typeof DOMParser === 'undefined') return [];
        var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
        var links = doc.querySelectorAll('a[href]');
        var out = [], seen = Object.create(null);

        for (var i = 0; i < links.length && out.length < MAX_GROUPS; i++) {
            var a = links[i];
            var title = cleanTitle(a.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || '');
            if (!title || title.length < 2 || title.length > 38 || /^\d+$/.test(title)) continue;
            if (/вход|регистрац|поиск|контакт|главная|home|login|sign/i.test(title)) continue;
            var u = normalizeCacheKey(a.getAttribute('href'), base + '/');
            if (!u || !isSameOrMirror(u, base + '/', src)) continue;
            var path = new URL(u).pathname;
            if (!isGroupUrl(path, src)) continue;
            var k = u.toLowerCase();
            if (seen[k]) continue;
            seen[k] = true;
            out.push({ id: k, title: title, url: u });
        }
        return out;
    }

    function pickPosterInfo(el) {
        if (!el) return { url: '', alt: '' };
        var imgs = el.tagName && el.tagName.toLowerCase() === 'img' ? [el] : [].slice.call(el.querySelectorAll ? el.querySelectorAll('img') : [], 0, 5);
        var alt = '';
        for (var i = 0; i < imgs.length; i++) {
            var candidateAlt = imgs[i].getAttribute('alt') || imgs[i].getAttribute('data-alt') || '';
            if (!alt && candidateAlt && !/^\d+$/.test(candidateAlt.trim())) alt = candidateAlt.trim();
            var v = imgs[i].getAttribute('data-src') || imgs[i].getAttribute('data-original') || imgs[i].getAttribute('data-thumb') || imgs[i].getAttribute('src') || '';
            if (v && !/placeholder|spinner|blank\.|img_load|data:image/i.test(v)) return { url: v, alt: alt };
        }
        var st = (el.getAttribute && el.getAttribute('style')) || '';
        var bg = st.match(/url\((['"]?)(.*?)\1\)/i);
        return { url: bg && bg[2] && !/data:image/i.test(bg[2]) ? bg[2] : '', alt: alt };
    }

    function parseCardsAndGroups(html, src, base) {
        if (typeof DOMParser === 'undefined') return { items: [], groups: [] };
        var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
        var scope = doc.querySelector('main, #dle-content, .content, body') || doc;
        var anchors = scope.querySelectorAll('a[href]');
        var items = [], seen = Object.create(null);
        var groups = parseCategories(html, src, base);

        for (var i = 0; i < anchors.length && items.length < MAX_ITEMS; i++) {
            var a = anchors[i];
            var href = a.getAttribute('href') || '';
            var resolved = resolveUrl(href, base + '/');
            if (!resolved || !isSameOrMirror(resolved, base + '/', src)) continue;
            var path = new URL(resolved).pathname;
            var root = (a.closest && a.closest('.thumb-block,.thumb,.video-item,.video-card,.shortstory,.item,.post,.entry')) || a.parentElement || a;
            var posterInfo = pickPosterInfo(a);
            var rootPosterInfo = pickPosterInfo(root);
            var posterRaw = posterInfo.url || rootPosterInfo.url;
            var altTitle = posterInfo.alt || rootPosterInfo.alt;
            var titleNode = root.querySelector && root.querySelector('.title,.video-title,.thumb-under a,h2,h3,.entry-title');
            var rawTitle = (titleNode && titleNode.textContent) || a.getAttribute('data-title') || a.getAttribute('title') || a.getAttribute('aria-label') || altTitle || a.textContent || '';
            var title = cleanTitle(rawTitle, resolved);

            if (isGroupUrl(path, src)) {
                if (title && title.length >= 2 && title.length <= 38) {
                    groups.push({ id: resolved, title: title, url: normalizeCacheKey(resolved) });
                }
                continue;
            }

            if (!isVideoUrl(href, src)) continue;
            if (!posterRaw && src.id === 'lenporno') {
                if (title && title.length >= 2 && title.length <= 38) {
                    groups.push({ id: resolved, title: title, url: normalizeCacheKey(resolved) });
                }
                continue;
            }
            if (!posterRaw && !title && src.id !== 'tizam') continue;

            var rootTxt = root.textContent || '';
            var item = {
                id: resolved, page: resolved, url: resolved, title: title || 'Видео',
                poster: posterRaw ? resolveUrl(posterRaw, base + '/') : '',
                duration: (rootTxt.match(/\b(\d{1,3}:\d{2}(?::\d{2})?)\b/) || [])[1] || '',
                views: extractViews(rootTxt),
                quality: (((rootTxt) + ' ' + posterRaw).match(/\b(4K|2160p|1080p|720p|480p)\b/i) || [])[1] || '',
                source: src.id, sourceName: src.name
            };
            var dKey = dedupeKey(item, src);
            if (!dKey || seen[dKey]) continue;
            seen[dKey] = true;
            items.push(item);
        }
        return { items: items, groups: groups };
    }

    function nextPageUrl(html, curUrl, src) {
        if (typeof DOMParser === 'undefined') return '';
        var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
        var links = doc.querySelectorAll('a[href]');
        var curKey = normalizeCacheKey(curUrl).toLowerCase();
        for (var i = 0; i < links.length; i++) {
            var a = links[i];
            var txt = textClean(a.textContent || a.getAttribute('aria-label') || '');
            var cls = (a.className || '') + ' ' + ((a.parentElement && a.parentElement.className) || '');
            if (!/(^|\s)next(\s|$)/i.test(a.getAttribute('rel') || '') && !/next|pagination__next/i.test(cls) && !/следующ|далее|next|»/i.test(txt)) continue;
            var cand = resolveUrl(a.getAttribute('href'), curUrl);
            if (!cand || normalizeCacheKey(cand).toLowerCase() === curKey) continue;
            if (isSameOrMirror(cand, curUrl, src)) return cand;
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
                st.totalPages = st.firstTotalPages || (st.firstNextUrl ? 51 : 1);
                st.stopped = !st.nextUrl; st.isPrefetching = false; st.loading = false; st.inFlight = false;
                st.prefetch = null; st.waiting = [];
                st.seen = Object.create(null);
                Object.keys(st.firstSeen).forEach(function (k) { st.seen[k] = true; });
            }
            addLog('sec:cache', key);
            return ok(cEntry.items, cEntry.base, cEntry.mode);
        }

        function finish(body, mode, usedUrl) {
            var base = usedUrl || sectionUrl || mirrorsOrder(src)[0];
            var parsed = parseCardsAndGroups(body, src, base);
            var items = parsed.items;
            if (parsed.groups && parsed.groups.length) mergeCategories(src.id, parsed.groups);

            if (!items.length) {
                addLog('sec:empty', base);
                return fail('В разделе нет карточек');
            }
            var origin = base; try { origin = new URL(base).origin; } catch (e) {}
            sSet(K_MIRROR + src.id, origin);
            sSet(K_LAST_MODE + src.id, mode);

            var seen = Object.create(null), firstSeen = Object.create(null);
            items.forEach(function (it) { var k = dedupeKey(it, src); if (k) seen[k] = firstSeen[k] = true; });
            var firstNext = nextPageUrl(body, base, src);
            var totalPages = firstNext ? 51 : 1;
            paging[key] = {
                src: src, title: sectionTitle || '', base: origin, mode: mode, page: 1,
                totalPages: totalPages, firstTotalPages: totalPages,
                curUrl: base, nextUrl: firstNext, firstUrl: base, firstNextUrl: firstNext,
                seen: seen, firstSeen: firstSeen, stopped: !firstNext,
                loading: false, isPrefetching: false, inFlight: false, prefetch: null, waiting: []
            };
            if (!opts.noCache) cache[key] = { time: Date.now(), items: items, base: origin, mode: mode };
            addLog('sec:ok', src.id + ' ' + items.length + ' grp=' + ((catCache[src.id] && catCache[src.id].items.length) || 0));
            ok(items, origin, mode);
        }

        var reqOpts = { requireItems: true };
        if (sectionUrl) {
            addLog('sec:start', src.id + ' ' + sectionUrl);
            return reqPage(sectionUrl, src, reqOpts, finish, fail);
        }

        addLog('sec:start', src.id + ' home');
        var list = mirrorsOrder(src);
        var idx = 0;
        function tryMirror() {
            if (idx >= list.length) return fail(src.name + ': нет ответа');
            var m = list[idx++];
            reqPage(m.replace(/\/+$/, '') + '/', src, reqOpts, finish, tryMirror);
        }
        tryMirror();
    }

    function prefetchNext(src, key) {
        var st = paging[key];
        if (!st || st.isPrefetching || st.loading || st.inFlight || st.prefetch || st.stopped || !st.nextUrl) return;
        if (st.page + 1 > st.totalPages) return;

        st.isPrefetching = true;
        var target = st.nextUrl;
        var targetPage = st.page + 1;
        addLog('pf:start', src.id + ' p=' + targetPage);

        reqPage(target, src, {}, function (body, mode, usedUrl) {
            var base = usedUrl || target;
            var parsed = parseCardsAndGroups(body, src, base);
            if (parsed.groups && parsed.groups.length) mergeCategories(src.id, parsed.groups);
            var unique = parsed.items.filter(function (it) {
                var k = dedupeKey(it, src);
                if (!k || st.seen[k]) return false;
                st.seen[k] = true;
                return true;
            });
            var nxt = nextPageUrl(body, base, src);
            if (nxt && normalizeCacheKey(nxt).toLowerCase() === normalizeCacheKey(base).toLowerCase()) nxt = '';
            st.prefetch = { url: target, base: base, page: targetPage, items: unique, nextUrl: nxt, mode: mode };
            st.isPrefetching = false;
            addLog('pf:ok', src.id + ' p=' + targetPage + ' u=' + unique.length);
            var w = st.waiting; st.waiting = [];
            w.forEach(function (fn) { try { fn(); } catch (e) {} });
        }, function (e) {
            st.isPrefetching = false;
            addLog('pf:fail', e);
            var w = st.waiting; st.waiting = [];
            w.forEach(function (fn) { try { fn(); } catch (e) {} });
        });
    }

    function nextCatalogPage(src, key, requestedPage, ok, fail) {
        var st = paging[key];
        if (!st || !st.nextUrl || st.stopped) return ok(makeResponse(src, st ? st.title : '', requestedPage, [], false));
        var expectedPage = (st.page || 1) + 1;

        if (st.prefetch && st.prefetch.page === expectedPage) {
            var pf = st.prefetch; st.prefetch = null;
            st.curUrl = pf.base; st.nextUrl = pf.nextUrl; st.page = expectedPage;
            st.totalPages = pf.nextUrl ? Math.max(st.totalPages, expectedPage + 50) : expectedPage;
            st.stopped = !pf.nextUrl;
            addLog('page:pf_hit', src.id + ' p=' + expectedPage);
            return ok(makeResponse(src, st.title, expectedPage, pf.items, !!pf.nextUrl));
        }

        if (st.loading || st.isPrefetching || st.inFlight) {
            return st.waiting.push(function () { nextCatalogPage(src, key, requestedPage, ok, fail); });
        }

        var target = st.nextUrl;
        st.loading = true;
        st.inFlight = true;
        addLog('page:req', src.id + ' p=' + expectedPage);
        reqPage(target, src, {}, function (body, mode, usedUrl) {
            st.loading = false;
            st.inFlight = false;
            var base = usedUrl || target;
            var parsed = parseCardsAndGroups(body, src, base);
            if (parsed.groups && parsed.groups.length) mergeCategories(src.id, parsed.groups);
            var unique = parsed.items.filter(function (it) {
                var k = dedupeKey(it, src);
                if (!k || st.seen[k]) return false;
                st.seen[k] = true;
                return true;
            });
            var nxt = nextPageUrl(body, base, src);
            if (nxt && normalizeCacheKey(nxt).toLowerCase() === normalizeCacheKey(base).toLowerCase()) nxt = '';
            st.curUrl = base; st.nextUrl = nxt; st.page = expectedPage;
            st.totalPages = nxt ? Math.max(st.totalPages, expectedPage + 50) : expectedPage;
            st.stopped = !nxt;
            var w = st.waiting; st.waiting = []; w.forEach(function (fn) { try { fn(); } catch (e) {} });
            ok(makeResponse(src, st.title, expectedPage, unique, !!nxt));
        }, function (e) {
            st.loading = false;
            st.inFlight = false;
            var w = st.waiting; st.waiting = []; w.forEach(function (fn) { try { fn(); } catch (e) {} });
            addLog('page:err', e); fail(e);
        });
    }

    /* ---------------------------- STREAMS ---------------------------- */

    function classifyStream(url, htmlContext) {
        var u = String(url || '');
        var isHls = /\.m3u8(?:[?#]|$)/i.test(u);
        var qMatch = (u + ' ' + String(htmlContext || '')).match(/\b(2160p|4k|1440p|1080p|720p|480p|360p|lq)\b/i);
        var tag = qMatch ? qMatch[1].toLowerCase() : '';
        var rank = 50;
        if (/(2160p|4k|1440p)/i.test(tag || u)) rank = 0;
        else if (/1080p/i.test(tag || u)) rank = 1;
        else if (!isHls && /720p/i.test(tag || u)) rank = 2;
        else if (isHls) rank = 3;
        else if (!isHls && /480p/i.test(tag || u)) rank = 4;
        else if (!isHls && /(360p|lq)/i.test(tag || u)) rank = 5;
        return { url: u, isHls: isHls, rank: rank, tag: tag };
    }

    function findStreams(html, pageUrl) {
        var txt = String(html || '').replace(/\\\//g, '/');
        var matches = txt.match(/https?:\/\/[^\s"'<>]+\.(?:m3u8|mp4|m4v)(?:\?[^\s"'<>]*)?/gi) || [];
        var seen = Object.create(null);
        var candidates = [];
        for (var i = 0; i < matches.length; i++) {
            var u = resolveUrl(decode(matches[i]), pageUrl);
            if (!u || seen[u]) continue;
            seen[u] = true;
            candidates.push(classifyStream(u, txt.slice(Math.max(0, txt.indexOf(matches[i]) - 80), txt.indexOf(matches[i]) + 120)));
        }
        var iframe = (txt.match(/<iframe\b[^>]*src=["']([^"']+)["']/i) || [])[1] || '';
        return { candidates: candidates, iframe: iframe ? resolveUrl(iframe, pageUrl) : '' };
    }

    function pickStream(found) {
        if (!found) return null;
        var list = (found.candidates || []).slice();
        if (!list.length && found.url) list.push(classifyStream(found.url, ''));
        if (!list.length) return null;
        list.sort(function (a, b) { return a.rank - b.rank; });

        var cap = getTvCap();
        var chosen = list[0];
        if (cap === '720p') {
            chosen = list.filter(function (x) { return x.rank >= 2; })[0] || list[0];
        } else if (cap === 'fhd') {
            chosen = list.filter(function (x) { return x.rank >= 1; })[0] || list[0];
        }
        return { url: chosen.url, candidates: list };
    }

    var Api = {
        video: function (item, callback) {
            if (!item || !item.page) return callback(null);
            if (item.source === 'telegram') {
                return callback({ url: item.streamUrl || item.page });
            }
            var cached = getCachedStream(item.page);
            if (cached) {
                var repicked = pickStream({ candidates: cached.candidates || [{ url: cached.url }], url: cached.url });
                addLog('video:cache', repicked.url);
                return callback(repicked);
            }
            if (isFailedVideoCached(item.page)) {
                addLog('video:neg_cache', item.page);
                return callback(null, 'AUTH_OR_FAIL');
            }
            addLog('video:req', (item.source || '') + ' ' + item.page);
            var src = getSource(item.source);
            reqPage(item.page, src, { forVideo: true, noCache: true, requireVideo: true }, function (html, mode, usedUrl, pickedStream) {
                var picked = pickedStream || pickStream(findStreams(html, usedUrl || item.page));
                if (picked && picked.url) {
                    setCachedStream(item.page, picked);
                    try { sSet(K_MIRROR + src.id, new URL(usedUrl || item.page).origin); } catch (e) {}
                    addLog('video:ok', picked.url);
                    return callback(picked);
                }
                markFailedVideo(item.page);
                addLog('video:none', item.page);
                callback(null);
            }, function (err) {
                markFailedVideo(item.page);
                addLog('video:fail', err);
                callback(null, /AUTH_REDIRECT/i.test(String(err)) ? 'AUTH_REDIRECT' : err);
            });
        }
    };

    /* ---------------------------- UI & CARDS ---------------------------- */

    function VideoCard(data) {
        this.data = data; this.item = null; this.$item = null; this.img = null; this.done = false;
        this.create = function () {
            this.$item = $(Lampa.Template.js('lampa_adult_card'));
            this.item = this.$item[0];
            this.img = this.$item.find('.card__img')[0];
            this.$item.find('.card__title').text(cleanTitle(data.title, data.page) || 'Видео');
            this.$item.find('.adult-card__meta').text(data.sourceName || '');
            if (data.views) this.$item.find('.adult-card__views').text(data.views).show();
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
        Lampa.Loading.start();
        Api.video(el, function (stream, reason) {
            Lampa.Loading.stop();
            restoreFocus();
            if (!stream || !stream.url) {
                return Lampa.Noty.show(reason === 'AUTH_REDIRECT' ? 'Требуется авторизация на источнике' : 'Ссылка на видео не найдена');
            }
            markWatched(el);
            Lampa.Player.play({ title: cleanTitle(el.title, el.page) || 'Видео', url: stream.url });
        });
    }

    function keepCardInView(cardEl) {
        if (!cardEl || !cardEl.scrollIntoView) return;
        try {
            cardEl.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
        } catch (e) {}
    }

    function bindSmartPrefetch(comp, host, src, key) {
        var scrollEl = host.find('.scroll')[0];
        var scrollers = [scrollEl, host[0], document.querySelector('.content .scroll')].filter(Boolean);
        var timer = null;

        function triggerNextIfNeeded(focusedEl) {
            if (focusedEl) keepCardInView(focusedEl);
            var st = paging[key];
            if (!st || st.stopped || !st.nextUrl) return;
            var cards = host.find('.lampa-adult-grid .adult-card');
            if (!cards.length) return;
            var refEl = scrollEl || host[0];
            var scrollRect = refEl.getBoundingClientRect ? refEl.getBoundingClientRect() : { bottom: window.innerHeight };
            var refCard = cards.get(Math.max(0, cards.length - 6));
            var lastCard = cards.get(cards.length - 1);
            var refRect = refCard.getBoundingClientRect();
            var rowHeight = Math.max(150, lastCard.getBoundingClientRect().height || 220);

            if (refRect.top <= scrollRect.bottom + rowHeight * 1.4) {
                if (!st.prefetch && !st.isPrefetching && !st.loading && !st.inFlight) {
                    prefetchNext(src, key);
                }
                if (st.prefetch && !st.loading && !st.inFlight && typeof comp.nextPageReuest === 'function' && !comp.__adultPagingBusy) {
                    comp.__adultPagingBusy = true;
                    var nextP = (st.page || 1) + 1;
                    comp.nextPageReuest({ page: nextP, source: src.id }, function (res) {
                        comp.__adultPagingBusy = false;
                        if (res && res.results && res.results.length && typeof comp.append === 'function') {
                            comp.append(res.results);
                            try {
                                if (Lampa.Controller && typeof Lampa.Controller.collectionSet === 'function') {
                                    Lampa.Controller.collectionSet(host);
                                }
                            } catch (e) {}
                        }
                    }, function () { comp.__adultPagingBusy = false; });
                }
            }
        }

        function schedule(ev) {
            var targetCard = ev && ev.currentTarget && ev.currentTarget.classList && ev.currentTarget.classList.contains('adult-card') ? ev.currentTarget : null;
            if (!timer) timer = setTimeout(function () { timer = null; triggerNextIfNeeded(targetCard); }, 160);
        }

        scrollers.forEach(function (el) {
            if (el && !el.__adultSmartBound) {
                el.__adultSmartBound = true;
                el.addEventListener('scroll', schedule, { passive: true });
            }
        });
        host.off('hover:focus.adultpf').on('hover:focus.adultpf', '.adult-card', schedule);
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
                    bindSmartPrefetch(self, host, src, key);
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

    function showCaps() {
        var cur = getTvCap();
        var caps = [['auto', 'Авто-максимум (4K/FHD)'], ['fhd', 'Потолок FHD (1080p)'], ['720p', 'Потолок 720p (быстрый старт)']];
        selectMenu('Потолок качества ТВ', caps.map(function (c) { return { title: (c[0] === cur ? '✓ ' : '') + c[1], val: c[0] }; }), function (it) {
            sSet(K_CAP, it.val); Lampa.Select.close(); setTimeout(showSystem, 80);
        });
    }

    function showSystem() {
        var mode = sGet(K_MODE, 'auto');
        var cap = getTvCap();
        selectMenu('Системные · ' + VERSION, [
            { title: 'Потолок качества ТВ: ' + cap.toUpperCase(), act: 'cap' },
            { title: 'Режим соединения: ' + mode, act: 'mode' },
            { title: 'Проверить все источники', act: 'diag' },
            { title: 'Очистить кэш и маршруты', act: 'clear' },
            { title: 'Логи (' + getLogs().length + ')', act: 'logs' }
        ], function (it) {
            Lampa.Select.close();
            setTimeout(function () {
                if (it.act === 'cap') showCaps();
                else if (it.act === 'mode') showModes();
                else if (it.act === 'diag') runDiag();
                else if (it.act === 'logs') showLogs();
                else if (it.act === 'clear') {
                    cache = Object.create(null); catCache = Object.create(null); paging = Object.create(null);
                    streamCache = Object.create(null); failedVideoCache = Object.create(null); deadMirrorCache = Object.create(null);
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
            { title: 'Системные →', subtitle: 'Качество ТВ, сеть, проверка, кэш, логи', act: 'sys' }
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
        if (document.getElementById('lampa-adult-v0699b-css')) return;
        var st = document.createElement('style');
        st.id = 'lampa-adult-v0699b-css';
        st.textContent = ''
            + '@keyframes adultShimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}'
            + '.category-full.lampa-adult-grid{display:grid!important;grid-template-columns:repeat(auto-fill,minmax(20em,1fr))!important;gap:1.15em!important;padding:1.1em!important;}'
            + '.lampa-adult-grid .adult-card{width:100%!important;margin:0!important;position:relative!important;transition:transform .16s ease!important;}'
            + '.adult-card .card__view{position:relative!important;width:100%!important;padding-bottom:56.25%!important;height:0!important;overflow:hidden!important;border-radius:.6em!important;background:linear-gradient(110deg,#1f2430 8%,#2e3648 18%,#1f2430 33%)!important;background-size:200% 100%!important;animation:adultShimmer 1.4s linear infinite!important;}'
            + '.adult-card.is-loaded .card__view{animation:none!important;background:#1a1e27!important;}'
            + '.adult-card .card__img{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;object-fit:cover!important;filter:blur(14px) saturate(.75);transform:scale(1.08);opacity:0;transition:filter .36s ease,opacity .36s ease,transform .36s ease;}'
            + '.adult-card .card__img.is-loaded{filter:none;transform:none;opacity:1;}'
            + '.adult-card .card__title{margin-top:.5em!important;font-size:1.05em!important;line-height:1.3!important;max-height:2.6em!important;overflow:hidden!important;}'
            + '.adult-card__meta,.adult-card__views,.adult-card__quality,.adult-card__watched,.adult-card__duration{position:absolute;z-index:2;padding:.14em .5em;border-radius:.32em;font-size:.68em;}'
            + '.adult-card__meta{left:.45em;top:.45em;background:rgba(0,0,0,.72);color:#fff;}'
            + '.adult-card__views{display:none;left:.45em;bottom:.45em;background:rgba(0,0,0,.78);color:#d7e0ea;}'
            + '.adult-card__quality{display:none;right:.45em;top:.45em;background:#48b879;color:#08140d;font-weight:700;}'
            + '.adult-card__watched{display:none;left:.45em;bottom:2.2em;background:rgba(0,0,0,.8);color:#48b879;font-weight:700;}'
            + '.adult-card__duration{right:.45em;bottom:.45em;background:rgba(0,0,0,.8);color:#fff;}'
            + '.adult-card.focus{transform:scale(1.04)!important;box-shadow:0 0 0 3px #fff,0 8px 24px rgba(72,184,121,.5)!important;border-radius:.6em!important;}'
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
                    '<div class="adult-card__meta"></div><div class="adult-card__views"></div><div class="adult-card__quality"></div>' +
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
