/**
 * Lampa Adult v0.7.0b
 * - Базовая инфраструктура: media_plugin_ready, миграция ключей, поколения и once().
 * - Раздельные requestUrl и cacheKey, бюджет времени reqPage, лимит зеркал Tizam.
 * - Конечный автомат пагинации, pruneCache, безопасные картинки и cleanup в destroy().
 * - Облегчённый ТВ-режим (.media-lite), санитайзер логов, без патча прототипа Lampa.
 */
(function () {
    'use strict';

    var VERSION = '0.7.0b';
    var READY_KEY = 'media_plugin_ready';
    if (window[READY_KEY]) return;
    window[READY_KEY] = true;

    var TELEGRAM_WORKER_URL = 'https://YOUR-WORKER.workers.dev';
    var TELEGRAM_API_KEY = 'PASTE_YOUR_API_KEY_HERE';
    var TELEGRAM_MANIFEST_URL = '';

    var CACHE_TTL = 3 * 60 * 1000;
    var CATEGORY_TTL = 30 * 60 * 1000;
    var STREAM_CACHE_TTL = 3 * 60 * 1000;
    var FAILED_VIDEO_TTL = 45000;
    var REQ_TIMEOUT = 6000;
    var VIDEO_TIMEOUT = 4200;
    var TIZAM_DIRECT_TIMEOUT = 7500;
    var REQ_BUDGET_MS = 14000;
    var MAX_ITEMS = 72;
    var MAX_GROUPS = 140;
    var MAX_PAGE_CACHE = 20;
    var MAX_CAT_CACHE = 10;
    var MAX_WATCHED = 300;
    var MAX_LOGS = 250;

    var STORAGE_PREFIX = 'media_plugin_';
    var K_SOURCE = STORAGE_PREFIX + 'source';
    var K_MODE = STORAGE_PREFIX + 'mode';
    var K_CAP = STORAGE_PREFIX + 'tv_cap';
    var K_LITE = STORAGE_PREFIX + 'tv_lite';
    var K_MIRROR = STORAGE_PREFIX + 'mirror_';
    var K_LAST_MODE = STORAGE_PREFIX + 'last_mode_';
    var K_WATCHED = STORAGE_PREFIX + 'watched';
    var K_LOGS = STORAGE_PREFIX + 'logs';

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
    var logs = [];
    var flushTimer = null;
    var generation = 0;
    var RequestClass = window.Lampa && (Lampa.Reguest || Lampa.Network);

    /* ---------------------------- CORE INFRA ---------------------------- */

    function once(fn) {
        var done = false;
        return function () {
            if (done) return;
            done = true;
            return fn.apply(this, arguments);
        };
    }

    function invalidateOperations() {
        generation++;
    }

    function guardCallback(gen, fn) {
        return function () {
            if (gen !== generation) return;
            return fn.apply(this, arguments);
        };
    }

    function sGet(k, d) {
        try {
            var v = Lampa.Storage.get(k, d);
            return v === undefined || v === null ? d : v;
        } catch (e) {
            addLog('error', { op: 'storage:get', key: k, msg: String(e && e.message || e) });
            return d;
        }
    }

    function sSet(k, v) {
        try { Lampa.Storage.set(k, v); }
        catch (e) { addLog('error', { op: 'storage:set', key: k, msg: String(e && e.message || e) }); }
    }

    function sDel(k) {
        try { Lampa.Storage.delete(k); }
        catch (e) { addLog('error', { op: 'storage:del', key: k, msg: String(e && e.message || e) }); }
    }

    function migrateSetting(oldKey, newKey) {
        if (sGet(newKey, null) !== null) return;
        var prev = sGet(oldKey, null);
        if (prev !== null) sSet(newKey, prev);
    }

    function runMigrations() {
        var legacyVers = ['v0698b', 'v0697b'];
        legacyVers.forEach(function (ver) {
            migrateSetting('lampa_adult_' + ver + '_source', K_SOURCE);
            migrateSetting('lampa_adult_' + ver + '_mode', K_MODE);
            migrateSetting('lampa_adult_' + ver + '_tv_cap', K_CAP);
            migrateSetting('lampa_adult_' + ver + '_watched', K_WATCHED);
            migrateSetting('lampa_adult_' + ver + '_logs', K_LOGS);
            SOURCES.forEach(function (s) {
                migrateSetting('lampa_adult_' + ver + '_mirror_' + s.id, K_MIRROR + s.id);
                migrateSetting('lampa_adult_' + ver + '_last_mode_' + s.id, K_LAST_MODE + s.id);
            });
        });
    }

    function sanitizeLogText(raw) {
        return String(raw || '')
            .replace(/([?&](?:token|key|api_key|auth|sid|sig|redirect_to)=)[^&\s]+/gi, '$1***')
            .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
            .slice(0, 400);
    }

    function addLog(tag, data) {
        var msg = typeof data === 'string' ? data : (function () {
            try { return JSON.stringify(data); } catch (e) { return String(data); }
        })();
        logs.push({ ts: new Date().toISOString().slice(11, 23), tag: tag || 'info', data: sanitizeLogText(msg) });
        if (logs.length > MAX_LOGS) logs = logs.slice(-MAX_LOGS);
        if (!flushTimer) {
            flushTimer = setTimeout(function () {
                flushTimer = null;
                sSet(K_LOGS, logs.slice(-MAX_LOGS));
            }, 1200);
        }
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
        } catch (e) {
            addLog('error', { op: 'copy', msg: String(e && e.message || e) });
            Lampa.Noty.show('Ошибка копирования');
        }
    }

    function pruneCache(store, ttl, maxItems) {
        var now = Date.now();
        Object.keys(store).forEach(function (k) {
            var entry = store[k];
            if (!entry || now - entry.time >= ttl) delete store[k];
        });
        var keys = Object.keys(store);
        if (keys.length <= maxItems) return;
        keys.sort(function (a, b) { return (store[a].time || 0) - (store[b].time || 0); });
        while (keys.length > maxItems) delete store[keys.shift()];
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

    function isLiteMode() {
        var v = sGet(K_LITE, null);
        if (v !== null) return !!v;
        try { return !!(Lampa.Platform && (Lampa.Platform.is('tizen') || Lampa.Platform.is('webos'))); }
        catch (e) { return false; }
    }

    function applyLiteClass() {
        try {
            var root = document.body || document.documentElement;
            if (!root) return;
            if (isLiteMode()) root.classList.add('media-lite');
            else root.classList.remove('media-lite');
        } catch (e) {}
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

    function resolveRequestUrl(u, base) {
        if (!u) return '';
        try {
            var p = base ? new URL(decode(u).trim(), base) : new URL(decode(u).trim());
            if (!/^https?:$/i.test(p.protocol)) return '';
            p.hash = '';
            return p.toString();
        } catch (e) { return ''; }
    }

    function normalizeCacheKey(url, base) {
        var reqUrl = resolveRequestUrl(url, base);
        if (!reqUrl) return String(url || '').split('#')[0].replace(/\/+$/, '').toLowerCase();
        try {
            var p = new URL(reqUrl);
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
            var host = p.hostname.toLowerCase().replace(/^www\./, '') + (p.port ? ':' + p.port : '');
            return p.protocol.toLowerCase() + '//' + host + pathname + query;
        } catch (e) {
            return reqUrl.toLowerCase();
        }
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
        if (keys.length > MAX_WATCHED) {
            keys.sort(function (a, b) { return map[a] - map[b]; });
            keys.slice(0, keys.length - MAX_WATCHED).forEach(function (x) { delete map[x]; });
        }
        sSet(K_WATCHED, map);
    }

    function isFailedVideoCached(url) {
        pruneCache(failedVideoCache, FAILED_VIDEO_TTL, 100);
        var key = normalizeCacheKey(url).toLowerCase();
        return !!(key && failedVideoCache[key]);
    }

    function markFailedVideo(url) {
        var key = normalizeCacheKey(url).toLowerCase();
        if (key) failedVideoCache[key] = { time: Date.now() };
        pruneCache(failedVideoCache, FAILED_VIDEO_TTL, 100);
    }

    function getCachedStream(url) {
        pruneCache(streamCache, STREAM_CACHE_TTL, 40);
        var key = normalizeCacheKey(url).toLowerCase();
        var e = key && streamCache[key];
        return e ? e.data : null;
    }

    function setCachedStream(url, data) {
        var key = normalizeCacheKey(url).toLowerCase();
        if (key && data) streamCache[key] = { time: Date.now(), data: data };
        pruneCache(streamCache, STREAM_CACHE_TTL, 40);
    }

    /* ---------------------------- NETWORK ---------------------------- */

    function reqOne(url, mode, timeoutMs, ok, fail) {
        var settle = once(function (isOk, payload) {
            if (guard) { clearTimeout(guard); guard = null; }
            if (isOk) ok(payload);
            else fail(payload);
        });
        var guard = setTimeout(function () {
            addLog('timeout', mode + ' ' + resolveRequestUrl(url));
            settle(false, 'timeout');
        }, (timeoutMs || REQ_TIMEOUT) + 600);

        if (!RequestClass) return settle(false, 'RequestClass missing');
        var req = new RequestClass();
        var fn = req.native || req.quiet || req.silent;
        if (typeof fn !== 'function') return settle(false, 'no method');
        var target = PROXIES[mode] ? PROXIES[mode](url) : url;
        try {
            fn.call(req, target, function (d) {
                settle(true, String(d === undefined || d === null ? '' : d));
            }, function (xhr, ex) {
                settle(false, (xhr && xhr.status ? 'HTTP ' + xhr.status : '') || ex || 'net err');
            }, false, { dataType: 'text', timeout: timeoutMs || REQ_TIMEOUT });
        } catch (e) {
            addLog('error', { op: 'reqOne', msg: String(e && e.message || e) });
            settle(false, 'req err');
        }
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
        var gen = generation;
        var startedAt = Date.now();
        var budget = opts.budgetMs || REQ_BUDGET_MS;
        var isVid = !!opts.forVideo;
        var urls = buildMirrorUrls(url, src, isVid);
        var modes = modesOrder(src, isVid).slice(0, src.id === 'tizam' ? 2 : (isVid ? 2 : 3));
        var errs = [];
        var ui = 0;

        var doneOk = once(guardCallback(gen, ok));
        var doneFail = once(guardCallback(gen, fail));

        function nextUrl() {
            if (gen !== generation) return;
            var remaining = budget - (Date.now() - startedAt);
            if (remaining <= 0 || ui >= urls.length) {
                addLog('page:fail', (remaining <= 0 ? 'budget ' : '') + url + ' ' + errs.slice(-3).join('|'));
                return doneFail(errs.join(' | ') || (remaining <= 0 ? 'Превышен бюджет времени' : 'нет ответа'));
            }
            var u = urls[ui++];
            var mi = 0;
            function nextMode() {
                if (gen !== generation) return;
                var rem = budget - (Date.now() - startedAt);
                if (rem <= 0) {
                    addLog('timeout', 'budget ' + u);
                    return doneFail('Превышен бюджет времени');
                }
                if (mi >= modes.length) return nextUrl();
                var m = modes[mi++];
                var baseT = isVid ? VIDEO_TIMEOUT : (src.id === 'tizam' && m === 'direct' ? TIZAM_DIRECT_TIMEOUT : REQ_TIMEOUT);
                var t = Math.min(baseT, rem);
                reqOne(u, m, t, function (body) {
                    if (gen !== generation) return;
                    var prob = bodyProblem(body, u);
                    if (prob) {
                        errs.push(u + ':' + m + ':' + prob);
                        if (prob === 'AUTH_REDIRECT') return nextUrl();
                        if (isVid && /Cloudflare\/CAPTCHA|HTTP 404/i.test(prob)) return nextUrl();
                        return nextMode();
                    }
                    if (opts.requireVideo) {
                        var found = findStreams(body, u);
                        var picked = pickStream(found);
                        if (!picked || !picked.url) {
                            if (found && found.iframe) {
                                return reqPage(found.iframe, src, { forVideo: true, budgetMs: Math.max(1200, budget - (Date.now() - startedAt)) }, function (embHtml) {
                                    var emb = pickStream(findStreams(embHtml, found.iframe));
                                    if (emb && emb.url) return doneOk(embHtml, m, u, emb);
                                    errs.push(u + ':no_iframe_stream');
                                    nextUrl();
                                }, function () {
                                    errs.push(u + ':iframe_err');
                                    nextUrl();
                                });
                            }
                            errs.push(u + ':no_stream');
                            return nextUrl();
                        }
                        return doneOk(body, m, u, picked);
                    }
                    if (opts.requireItems) {
                        var parsed = parseCardsAndGroups(body, src, u);
                        if (!parsed.items || !parsed.items.length) {
                            errs.push(u + ':' + m + ':empty');
                            return nextMode();
                        }
                    }
                    doneOk(body, m, u);
                }, function (e) {
                    if (gen !== generation) return;
                    errs.push(u + ':' + m + ':' + e);
                    if (/HTTP (?:403|404|500)/i.test(String(e)) && src.id === 'tizam') return nextUrl();
                    nextMode();
                });
            }
            nextMode();
        }
        nextUrl();
    }

    function reqTelegram(src, sectionUrl, sectionTitle, ok, fail) {
        var gen = generation;
        var doneOk = once(guardCallback(gen, ok));
        var doneFail = once(guardCallback(gen, fail));
        var manifest = String(TELEGRAM_MANIFEST_URL || '').trim();
        var base = String(TELEGRAM_WORKER_URL || '').replace(/\/+$/, '');
        var useManifest = /^https?:\/\//i.test(manifest);
        if (!useManifest && (!/^https:\/\//i.test(base) || /YOUR-WORKER|PASTE_YOUR_API_KEY/i.test(base + TELEGRAM_API_KEY))) {
            addLog('error', 'tg not configured');
            return doneFail('Не задан TELEGRAM_MANIFEST_URL или Worker.');
        }
        var xhr = new XMLHttpRequest();
        xhr.open('GET', useManifest ? manifest : (base + '/api/videos'), true);
        xhr.timeout = REQ_TIMEOUT;
        if (!useManifest && TELEGRAM_API_KEY) xhr.setRequestHeader('Authorization', 'Bearer ' + TELEGRAM_API_KEY);
        xhr.onload = function () {
            if (xhr.status < 200 || xhr.status >= 300) return doneFail('Telegram HTTP ' + xhr.status);
            var data; try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { return doneFail('Telegram JSON err'); }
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
            pruneCache(catCache, CATEGORY_TTL, MAX_CAT_CACHE);
            doneOk(items, manifest || base, 'tg');
        };
        xhr.onerror = xhr.ontimeout = function () { doneFail('Telegram сеть'); };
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
        var u = resolveRequestUrl(raw, (src.mirrors[0] || 'https://example.com') + '/');
        if (!u) return false;
        var path = new URL(u).pathname;
        if (DENY_PATH_RE.test(path)) return false;
        if (src.id === 'tizam') {
            if (/^\/porn(?:\/|$)/i.test(path)) return false;
            if (/^\/categories\/[^/]+\/[^/]+/i.test(path)) return true;
            if (/\.(?:html?|php)$/i.test(path) || /\/(?:video|watch|view)\/[^/]{3,}/i.test(path)) return true;
            return false;
        }
        if (HUB_PATH_RE.test(raw)) return false;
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
            merged.push({ id: k, title: g.title, url: resolveRequestUrl(g.url) || k });
        }
        prev.forEach(add);
        (incoming || []).forEach(add);
        catCache[srcId] = { time: Date.now(), items: merged.slice(0, MAX_GROUPS) };
        pruneCache(catCache, CATEGORY_TTL, MAX_CAT_CACHE);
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
            var reqUrl = resolveRequestUrl(a.getAttribute('href'), base + '/');
            if (!reqUrl || !isSameOrMirror(reqUrl, base + '/', src)) continue;
            var path = new URL(reqUrl).pathname;
            if (!isGroupUrl(path, src)) continue;
            var k = normalizeCacheKey(reqUrl).toLowerCase();
            if (seen[k]) continue;
            seen[k] = true;
            out.push({ id: k, title: title, url: reqUrl });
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
            var resolved = resolveRequestUrl(href, base + '/');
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
                    groups.push({ id: resolved, title: title, url: resolved });
                }
                continue;
            }

            if (!isVideoUrl(href, src)) continue;
            if (!posterRaw && src.id === 'lenporno') {
                if (title && title.length >= 2 && title.length <= 38) {
                    groups.push({ id: resolved, title: title, url: resolved });
                }
                continue;
            }
            if (!posterRaw && !title && src.id !== 'tizam') continue;

            var rootTxt = root.textContent || '';
            var item = {
                id: resolved, page: resolved, url: resolved, title: title || 'Видео',
                poster: posterRaw ? resolveRequestUrl(posterRaw, base + '/') : '',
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
            var cand = resolveRequestUrl(a.getAttribute('href'), curUrl);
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

    function createPagingState(src, title, origin, mode, firstUrl, firstNext, firstSeen) {
        return {
            status: 'idle',
            gen: generation,
            src: src, title: title || '', base: origin, mode: mode, page: 1,
            totalPages: firstNext ? 51 : 1, firstTotalPages: firstNext ? 51 : 1,
            curUrl: firstUrl, nextUrl: firstNext, firstUrl: firstUrl, firstNextUrl: firstNext,
            seen: firstSeen, firstSeen: Object.assign(Object.create(null), firstSeen),
            stopped: !firstNext, prefetch: null, waiting: []
        };
    }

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
        var gen = generation;
        var doneOk = once(guardCallback(gen, ok));
        var doneFail = once(guardCallback(gen, fail));

        if (src.id === 'telegram') return reqTelegram(src, sectionUrl, sectionTitle, doneOk, doneFail);

        pruneCache(cache, CACHE_TTL, MAX_PAGE_CACHE);
        var key = pagingKey(src.id, sectionUrl);
        var cEntry = !opts.noCache && cache[key];
        if (cEntry) {
            var st = paging[key];
            if (st && st.firstUrl) {
                st.status = 'idle'; st.gen = gen; st.curUrl = st.firstUrl; st.nextUrl = st.firstNextUrl; st.page = 1;
                st.totalPages = st.firstTotalPages || (st.firstNextUrl ? 51 : 1);
                st.stopped = !st.nextUrl; st.prefetch = null; st.waiting = [];
                st.seen = Object.assign(Object.create(null), st.firstSeen);
            }
            addLog('cache', 'hit ' + key);
            return doneOk(cEntry.items, cEntry.base, cEntry.mode);
        }

        function finish(body, mode, usedUrl) {
            if (gen !== generation) return;
            var base = resolveRequestUrl(usedUrl || sectionUrl || mirrorsOrder(src)[0]);
            var parsed = parseCardsAndGroups(body, src, base);
            var items = parsed.items;
            if (parsed.groups && parsed.groups.length) mergeCategories(src.id, parsed.groups);

            if (!items.length) {
                addLog('paging', 'empty ' + base);
                return doneFail('В разделе нет карточек');
            }
            var origin = base; try { origin = new URL(base).origin; } catch (e) {}
            sSet(K_MIRROR + src.id, origin);
            sSet(K_LAST_MODE + src.id, mode);

            var seen = Object.create(null);
            items.forEach(function (it) { var k = dedupeKey(it, src); if (k) seen[k] = true; });
            var firstNext = nextPageUrl(body, base, src);
            paging[key] = createPagingState(src, sectionTitle, origin, mode, base, firstNext, seen);

            if (!opts.noCache) {
                cache[key] = { time: Date.now(), items: items, base: origin, mode: mode };
                pruneCache(cache, CACHE_TTL, MAX_PAGE_CACHE);
            }
            addLog('paging', 'ok ' + src.id + ' ' + items.length);
            doneOk(items, origin, mode);
        }

        var reqOpts = { requireItems: true, budgetMs: REQ_BUDGET_MS };
        var target = sectionUrl ? resolveRequestUrl(sectionUrl, mirrorsOrder(src)[0] + '/') : (mirrorsOrder(src)[0].replace(/\/+$/, '') + '/');
        addLog('paging', 'start ' + src.id + ' ' + target);
        reqPage(target, src, reqOpts, finish, function (err) {
            doneFail(err || (src.name + ': нет ответа'));
        });
    }

    function prefetchNext(src, key) {
        var st = paging[key];
        if (!st || st.status !== 'idle' || st.gen !== generation || st.prefetch || st.stopped || !st.nextUrl) return;
        if (st.page + 1 > st.totalPages) return;

        st.status = 'prefetching';
        var gen = generation;
        var target = st.nextUrl;
        addLog('paging', 'pf ' + src.id + ' p=' + (st.page + 1));

        reqPage(target, src, { budgetMs: 9000 }, function (body, mode, usedUrl) {
            var cur = paging[key];
            if (!cur || cur.gen !== gen) return;
            cur.status = 'idle';
            var base = resolveRequestUrl(usedUrl || target);
            var parsed = parseCardsAndGroups(body, src, base);
            if (parsed.groups && parsed.groups.length) mergeCategories(src.id, parsed.groups);
            var unique = parsed.items.filter(function (it) {
                var k = dedupeKey(it, src);
                if (!k || cur.seen[k]) return false;
                cur.seen[k] = true;
                return true;
            });
            var nxt = nextPageUrl(body, base, src);
            if (nxt && normalizeCacheKey(nxt).toLowerCase() === normalizeCacheKey(base).toLowerCase()) nxt = '';
            cur.prefetch = { url: target, base: base, items: unique, nextUrl: nxt, mode: mode };
            var w = cur.waiting.splice(0);
            w.forEach(function (fn) { try { fn(); } catch (e) {} });
        }, function (e) {
            var cur = paging[key];
            if (cur && cur.gen === gen) {
                cur.status = 'idle';
                var w = cur.waiting.splice(0);
                w.forEach(function (fn) { try { fn(); } catch (e) {} });
            }
            addLog('paging', 'pf_fail ' + e);
        });
    }

    function nextCatalogPage(src, key, page, ok, fail) {
        var gen = generation;
        var doneOk = once(guardCallback(gen, ok));
        var doneFail = once(guardCallback(gen, fail));
        var st = paging[key];
        if (!st || st.gen !== gen || !st.nextUrl || st.stopped) {
            return doneOk(makeResponse(src, st ? st.title : '', page, [], false));
        }

        if (st.prefetch && (normalizeCacheKey(st.prefetch.url) === normalizeCacheKey(st.nextUrl) || normalizeCacheKey(st.prefetch.base) === normalizeCacheKey(st.nextUrl))) {
            var pf = st.prefetch; st.prefetch = null;
            st.curUrl = pf.base; st.nextUrl = pf.nextUrl; st.page = page;
            st.totalPages = pf.nextUrl ? Math.max(st.totalPages, page + 50) : page;
            st.stopped = !pf.nextUrl;
            st.status = st.stopped ? 'done' : 'idle';
            addLog('paging', 'pf_hit ' + src.id + ' p=' + page);
            return doneOk(makeResponse(src, st.title, page, pf.items, !st.stopped));
        }

        if (st.status === 'loading' || st.status === 'prefetching') {
            return st.waiting.push(function () { nextCatalogPage(src, key, page, doneOk, doneFail); });
        }

        var target = st.nextUrl;
        st.status = 'loading';
        addLog('paging', 'req ' + src.id + ' p=' + page);
        reqPage(target, src, { budgetMs: REQ_BUDGET_MS }, function (body, mode, usedUrl) {
            var cur = paging[key];
            if (!cur || cur.gen !== gen) return;
            var base = resolveRequestUrl(usedUrl || target);
            var parsed = parseCardsAndGroups(body, src, base);
            if (parsed.groups && parsed.groups.length) mergeCategories(src.id, parsed.groups);
            var unique = parsed.items.filter(function (it) {
                var k = dedupeKey(it, src);
                if (!k || cur.seen[k]) return false;
                cur.seen[k] = true;
                return true;
            });
            var nxt = nextPageUrl(body, base, src);
            if (nxt && normalizeCacheKey(nxt).toLowerCase() === normalizeCacheKey(base).toLowerCase()) nxt = '';
            cur.curUrl = base; cur.nextUrl = nxt; cur.page = page;
            cur.totalPages = nxt ? Math.max(cur.totalPages, page + 50) : page;
            cur.stopped = !nxt;
            cur.status = cur.stopped ? 'done' : 'idle';
            var w = cur.waiting.splice(0);
            w.forEach(function (fn) { try { fn(); } catch (e) {} });
            doneOk(makeResponse(src, cur.title, page, unique, !cur.stopped));
        }, function (e) {
            var cur = paging[key];
            if (cur && cur.gen === gen) {
                cur.status = 'idle';
                var w = cur.waiting.splice(0);
                w.forEach(function (fn) { try { fn(); } catch (e) {} });
            }
            addLog('error', 'page:' + e);
            doneFail(e);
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
            var u = resolveRequestUrl(decode(matches[i]), pageUrl);
            if (!u || seen[u]) continue;
            seen[u] = true;
            candidates.push(classifyStream(u, txt.slice(Math.max(0, txt.indexOf(matches[i]) - 80), txt.indexOf(matches[i]) + 120)));
        }
        var iframe = (txt.match(/<iframe\b[^>]*src=["']([^"']+)["']/i) || [])[1] || '';
        return { candidates: candidates, iframe: iframe ? resolveRequestUrl(iframe, pageUrl) : '' };
    }

    function pickStream(found) {
        if (!found) return null;
        var list = (found.candidates || []).slice();
        if (!list.length && found.url) list.push(classifyStream(found.url, ''));
        if (!list.length) return null;
        list.sort(function (a, b) { return a.rank - b.rank; });

        var cap = getTvCap();
        var chosen = list[0];
        if (cap === '720p') chosen = list.filter(function (x) { return x.rank >= 2; })[0] || list[0];
        else if (cap === 'fhd') chosen = list.filter(function (x) { return x.rank >= 1; })[0] || list[0];
        return { url: chosen.url, candidates: list };
    }

    var Api = {
        video: function (item, callback) {
            var gen = generation;
            var done = once(guardCallback(gen, callback));
            if (!item || !item.page) return done(null);
            if (item.source === 'telegram') return done({ url: item.streamUrl || item.page });

            var cached = getCachedStream(item.page);
            if (cached) {
                var repicked = pickStream({ candidates: cached.candidates || [{ url: cached.url }], url: cached.url });
                addLog('cache', 'video_hit ' + repicked.url);
                return done(repicked);
            }
            if (isFailedVideoCached(item.page)) return done(null, 'AUTH_OR_FAIL');

            var src = getSource(item.source);
            reqPage(item.page, src, { forVideo: true, noCache: true, requireVideo: true, budgetMs: 11000 }, function (html, mode, usedUrl, pickedStream) {
                var picked = pickedStream || pickStream(findStreams(html, usedUrl || item.page));
                if (picked && picked.url) {
                    setCachedStream(item.page, picked);
                    try { sSet(K_MIRROR + src.id, new URL(usedUrl || item.page).origin); } catch (e) {}
                    return done(picked);
                }
                markFailedVideo(item.page);
                done(null);
            }, function (err) {
                markFailedVideo(item.page);
                addLog('error', 'video:' + err);
                done(null, /AUTH_REDIRECT/i.test(String(err)) ? 'AUTH_REDIRECT' : err);
            });
        }
    };

    /* ---------------------------- UI & CARDS ---------------------------- */

    function bindEvent(el, type, handler, opts) {
        el.addEventListener(type, handler, opts || false);
        return function () { el.removeEventListener(type, handler, opts || false); };
    }

    function destroyImage(img) {
        if (!img) return;
        img.onload = null;
        img.onerror = null;
    }

    function VideoCard(data) {
        this.data = data; this.item = null; this.$item = null; this.img = null;
        this.done = false; this.broken = false; this._cleanup = [];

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
            this._cleanup.push(bindEvent(this.item, 'visible', this.visible.bind(this)));

            this.img.onload = function () {
                self.done = true;
                self.item.classList.add('is-loaded');
                self.img.classList.add('is-loaded');
            };
            this.img.onerror = function () {
                self.done = true;
                self.img.onerror = null;
                self.item.classList.add('is-loaded', 'is-broken');
                if (!self.broken && self.img.getAttribute('src') !== './img/img_broken.svg') {
                    self.broken = true;
                    self.img.src = './img/img_broken.svg';
                }
                self.img.classList.add('is-loaded');
            };
        };

        this.visible = function () {
            if (!this.img || this.done || this.broken) return;
            if (!data.poster) {
                this.broken = true;
                this.img.onerror = null;
                this.item.classList.add('is-loaded', 'is-broken');
                this.img.src = './img/img_broken.svg';
                this.img.classList.add('is-loaded');
                return;
            }
            if (this.img.getAttribute('src') !== data.poster) this.img.src = data.poster;
            if (this.img.complete && this.img.naturalWidth > 0) {
                this.done = true;
                this.item.classList.add('is-loaded');
                this.img.classList.add('is-loaded');
            }
        };

        this.destroy = function () {
            addLog('destroy', 'card');
            this._cleanup.forEach(function (fn) { try { fn(); } catch (e) {} });
            this._cleanup.length = 0;
            destroyImage(this.img);
            if (this.$item) this.$item.off().remove();
            this.img = null; this.item = null; this.$item = null;
        };

        this.render = function (js) { return js ? this.item : this.$item; };
    }

    function restoreFocus() {
        try { Lampa.Controller.toggle('content'); addLog('focus', 'content'); }
        catch (e) { addLog('error', 'focus:' + String(e && e.message || e)); }
    }

    function playVideo(el) {
        if (!el || !el.page) return;
        var stopLoading = once(function () { try { Lampa.Loading.stop(); } catch (e) {} });
        Lampa.Loading.start(function () {
            invalidateOperations();
            stopLoading();
            restoreFocus();
        });
        Api.video(el, function (stream, reason) {
            stopLoading();
            restoreFocus();
            if (!stream || !stream.url) {
                return Lampa.Noty.show(reason === 'AUTH_REDIRECT' ? 'Требуется авторизация на источнике' : 'Ссылка на видео не найдена');
            }
            markWatched(el);
            Lampa.Player.play({ title: cleanTitle(el.title, el.page) || 'Видео', url: stream.url });
        });
    }

    function bindSmartPrefetch(comp, host, src, key) {
        var scrollEl = host.find('.scroll')[0];
        var scrollers = [scrollEl, host[0], document.querySelector('.content .scroll'), document.querySelector('.content')].filter(Boolean);
        var timer = null;
        var cleanups = [];

        function checkPrefetch() {
            var st = paging[key];
            if (!st || st.status !== 'idle' || st.stopped || !st.nextUrl) return;
            var cards = host.find('.lampa-adult-grid .adult-card');
            if (!cards.length) return;
            var refEl = scrollEl || host[0];
            var scrollRect = refEl.getBoundingClientRect ? refEl.getBoundingClientRect() : { bottom: window.innerHeight };
            var refCard = cards.get(Math.max(0, cards.length - 6));
            var lastCard = cards.get(cards.length - 1);
            var rowHeight = Math.max(150, lastCard.getBoundingClientRect().height || 220);
            if (refCard.getBoundingClientRect().top <= scrollRect.bottom + rowHeight * 1.6) {
                prefetchNext(src, key);
            }
        }

        function schedule() {
            if (timer) return;
            timer = setTimeout(function () { timer = null; checkPrefetch(); }, 180);
        }

        scrollers.forEach(function (el) {
            if (el && !el.__adultSmartBound) {
                el.__adultSmartBound = true;
                cleanups.push(bindEvent(el, 'scroll', schedule, { passive: true }));
            }
        });
        host.off('hover:focus.adultpf').on('hover:focus.adultpf', '.adult-card', schedule);

        return function () {
            if (timer) { clearTimeout(timer); timer = null; }
            cleanups.forEach(function (fn) { try { fn(); } catch (e) {} });
            host.off('hover:focus.adultpf');
            addLog('destroy', 'prefetch');
        };
    }

    function componentCategory(object) {
        var comp = new Lampa.InteractionCategory(object);
        var unbindPrefetch = null;
        var origDestroy = comp.destroy;

        comp.create = function () {
            var self = this;
            var stopLoader = once(function () { if (self.activity && self.activity.loader) self.activity.loader(false); });
            if (this.activity && this.activity.loader) this.activity.loader(true);
            var src = getSource(object.source);
            var key = pagingKey(src.id, object.sectionUrl);

            loadSection(src, object.sectionUrl || '', object.sectionTitle || '', {}, function (items) {
                stopLoader();
                var st = paging[key];
                self.build(makeResponse(src, object.sectionTitle || '', 1, items, !!(st && st.nextUrl)));
                var host = self.render();
                var grid = host.find('.category-full');
                grid.addClass('lampa-adult-grid mapping--grid cols--3');
                if (unbindPrefetch) unbindPrefetch();
                unbindPrefetch = bindSmartPrefetch(self, host, src, key);
            }, function (msg) {
                stopLoader();
                var box = $('<div class="lampa-adult-state"><div class="lampa-adult-state__title">Раздел пуст или недоступен</div><div class="lampa-adult-state__msg"></div><div class="lampa-adult-state__actions"><div class="selector lampa-adult-btn" data-a="groups">К группам</div><div class="selector lampa-adult-btn" data-a="source">Источник</div></div></div>');
                box.find('.lampa-adult-state__msg').text(String(msg || '').slice(0, 180));
                box.find('[data-a="groups"]').on('hover:enter', function () { showGroups(src.id); });
                box.find('[data-a="source"]').on('hover:enter', showSources);
                self.render().find('.category-full, .scroll__body').eq(0).empty().append(box);
                restoreFocus();
            });
        };

        comp.nextPageReuest = function (params, resolve, reject) {
            var src = getSource((params && params.source) || object.source);
            var key = pagingKey(src.id, object.sectionUrl);
            addLog('paging', 'ic_next p=' + (params && params.page));
            nextCatalogPage(src, key, (params && params.page) || 2, function (d) { resolve.call(comp, d); }, function (e) { reject.call(comp, e); });
        };

        comp.cardRender = function (params, el, card) {
            card.onMenu = false;
            card.onEnter = function () { playVideo(el); };
        };

        comp.destroy = function () {
            if (unbindPrefetch) { unbindPrefetch(); unbindPrefetch = null; }
            invalidateOperations();
            if (typeof origDestroy === 'function') return origDestroy.apply(this, arguments);
        };

        return comp;
    }

    /* ---------------------------- MENUS ---------------------------- */

    function selectMenu(title, items, cb) { Lampa.Select.show({ title: title, items: items, onSelect: cb, onBack: restoreFocus }); }

    function openFeed(sourceId, sectionUrl, sectionTitle) {
        var src = getSource(sourceId);
        invalidateOperations();
        addLog('ui', 'open ' + src.id + (sectionTitle ? ' [' + sectionTitle + ']' : ''));
        Lampa.Activity.push({
            url: sectionUrl || src.id, title: src.name + (sectionTitle ? ' · ' + sectionTitle : ''),
            component: 'lampa_adult_category', page: 1, source: src.id,
            sectionUrl: sectionUrl || '', sectionTitle: sectionTitle || ''
        });
    }

    function showGroups(sourceId) {
        var src = getSource(sourceId);
        pruneCache(catCache, CATEGORY_TTL, MAX_CAT_CACHE);
        var cached = catCache[src.id];
        function draw(groups) {
            var list = [{ title: '▶ Главная / Все', subtitle: src.name, sectionUrl: '', sectionTitle: '' }];
            (groups || []).forEach(function (g) { list.push({ title: g.title, subtitle: src.name, sectionUrl: g.url, sectionTitle: g.title }); });
            selectMenu('Группы · ' + src.name, list, function (it) {
                Lampa.Select.close();
                setTimeout(function () { openFeed(src.id, it.sectionUrl, it.sectionTitle); }, 80);
            });
        }
        if (cached && cached.items.length) return draw(cached.items);
        if (src.id === 'telegram') return draw(cached ? cached.items : []);
        var stopLoading = once(function () { try { Lampa.Loading.stop(); } catch (e) {} });
        Lampa.Loading.start(stopLoading);
        loadSection(src, '', '', {}, function () { stopLoading(); draw((catCache[src.id] && catCache[src.id].items) || []); }, function () { stopLoading(); draw([]); });
    }

    function showSources() {
        var cur = getSource().id;
        selectMenu('Источник', SOURCES.map(function (s) {
            return { title: s.name, subtitle: s.mirrors[0] || 'JSON / Worker', selected: s.id === cur, source: s.id };
        }), function (it) {
            invalidateOperations();
            sSet(K_SOURCE, it.source); addLog('ui', 'source ' + it.source);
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
        var stopLoading = once(function () { try { Lampa.Loading.stop(); } catch (e) {} });
        Lampa.Loading.start(stopLoading);
        function next() {
            if (i >= SOURCES.length) { stopLoading(); return selectMenu('Диагностика · ' + VERSION, res, function () { Lampa.Select.close(); showSystem(); }); }
            var s = SOURCES[i++];
            loadSection(s, '', '', { noCache: true }, function (items, base, mode) {
                res.push({ title: '✓ ' + s.name + ': ' + items.length + ' (' + mode + ')', subtitle: base }); next();
            }, function (err) { res.push({ title: '✗ ' + s.name, subtitle: sanitizeLogText(err).slice(0, 140) }); next(); });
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
        var lite = isLiteMode();
        selectMenu('Системные · ' + VERSION, [
            { title: 'Потолок качества ТВ: ' + cap.toUpperCase(), act: 'cap' },
            { title: 'Режим ТВ: ' + (lite ? 'Облегчённый (Mi TV Stick)' : 'Стандартный'), act: 'lite' },
            { title: 'Режим соединения: ' + mode, act: 'mode' },
            { title: 'Проверить все источники', act: 'diag' },
            { title: 'Очистить кэш и маршруты', act: 'clear' },
            { title: 'Логи (' + getLogs().length + ')', act: 'logs' }
        ], function (it) {
            Lampa.Select.close();
            setTimeout(function () {
                if (it.act === 'cap') showCaps();
                else if (it.act === 'lite') {
                    sSet(K_LITE, !lite);
                    applyLiteClass();
                    Lampa.Noty.show(!lite ? 'Облегчённый режим ТВ включён' : 'Стандартный режим включён');
                    setTimeout(showSystem, 80);
                } else if (it.act === 'mode') showModes();
                else if (it.act === 'diag') runDiag();
                else if (it.act === 'logs') showLogs();
                else if (it.act === 'clear') {
                    invalidateOperations();
                    cache = Object.create(null); catCache = Object.create(null); paging = Object.create(null); streamCache = Object.create(null); failedVideoCache = Object.create(null);
                    SOURCES.forEach(function (s) { sDel(K_MIRROR + s.id); sDel(K_LAST_MODE + s.id); });
                    addLog('cache', 'clear'); Lampa.Noty.show('Кэш и маршруты очищены'); setTimeout(showSystem, 80);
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
            { title: 'Системные →', subtitle: 'Качество ТВ, режим ТВ, сеть, проверка, кэш, логи', act: 'sys' }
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
        if (document.getElementById('lampa-adult-v070b-css')) return;
        var st = document.createElement('style');
        st.id = 'lampa-adult-v070b-css';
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
            + '.media-lite .adult-card,.media-lite .adult-card .card__img,.media-lite .adult-card .card__view{filter:none!important;animation:none!important;transition:none!important;box-shadow:none!important;transform:none!important;}'
            + '.media-lite .adult-card .card__img.is-loaded{opacity:1!important;}'
            + '.media-lite .adult-card.focus{outline:3px solid #fff!important;transform:none!important;box-shadow:none!important;}'
            + '.lampa-adult-state{grid-column:1/-1;padding:2.5em 1em;text-align:center;color:#fff;}'
            + '.lampa-adult-state__actions{display:inline-flex;gap:.8em;margin-top:1em;}'
            + '.lampa-adult-btn{padding:.6em 1.1em;border-radius:.4em;background:rgba(255,255,255,.15);}';
        document.head.appendChild(st);
    }

    function start() {
        runMigrations();
        applyLiteClass();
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
        addLog('init', VERSION);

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
