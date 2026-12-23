/**
 * Lampa Adult v0.6.92b
 *
 * v0.6.92b (test):
 * - Редизайн меню: убрана «Открыть главную», служебное вынесено в «Системные →».
 * - Поток «Источник → Группы → Лента» с динамическим парсингом категорий с сайта (без поиска).
 * - Кэш и пагинация привязаны к (source.id, sectionUrl), защита от дублей page:req.
 * - Прокачанный визуал: shimmer-скелетон, заметный blur-up переход, защита от чёрных дыр (без loading="lazy").
 * - Приоритет более лёгкого качества при старте видео и более быстрый фолбэк зеркал для плеера.
 */
(function () {
    'use strict';

    var VERSION = '0.6.92b';
    var TELEGRAM_WORKER_URL = 'https://YOUR-WORKER.workers.dev';
    var TELEGRAM_API_KEY = 'PASTE_YOUR_API_KEY_HERE';
    var TELEGRAM_MANIFEST_URL = '';
    var READY_KEY = 'plugin_lampa_adult_v0692b_ready';
    if (window[READY_KEY]) return;
    window[READY_KEY] = true;

    var DEBUG = false;
    var CACHE_TTL = 3 * 60 * 1000;
    var CATEGORY_CACHE_TTL = 30 * 60 * 1000;
    var REQUEST_TIMEOUT = 6000;
    var VIDEO_REQUEST_TIMEOUT = 4500;
    var TIZAM_DIRECT_TIMEOUT = 9000;
    var SOURCE_BUDGET_MS = 12000;
    var MAX_ITEMS = 72;
    var MAX_AUTO_SKIP_PAGES = 3;
    var MAX_DIAG_ATTEMPTS = 12;
    var MAX_DIAG_LOGS = 300;
    var EARLY_PREFETCH_PX = 1600;

    var STORAGE_SOURCE = 'lampa_adult_v0692b_source';
    var STORAGE_MODE = 'lampa_adult_v0692b_network_mode';
    var STORAGE_ACTIVE_MIRROR = 'lampa_adult_v0692b_active_mirror_';
    var STORAGE_LAST_MODE = 'lampa_adult_v0692b_last_mode_';
    var STORAGE_WATCHED = 'lampa_adult_v0692b_watched';
    var STORAGE_LOGS = 'lampa_adult_v0692b_diag_logs';

    var PROXIES = {
        cors: function (url) { return 'https://proxy.cors.dev/' + url; },
        codetabs: function (url) { return 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(url); },
        allorigins: function (url) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(url); },
        corsproxy: function (url) { return 'https://corsproxy.io/?' + encodeURIComponent(url); }
    };

    var SOURCES = [
        {
            id: 'lenporno',
            name: 'Lenporno',
            experimental: false,
            preferProxy: false,
            mirrors: ['https://my.lenporno.live', 'https://lenporno.live', 'https://hu.lenporno.xyz']
        },
        {
            id: 'tizam',
            name: 'Tizam',
            experimental: false,
            preferProxy: true,
            mirrors: ['https://big.tizam.ru', 'https://tizam.org', 'https://tizam.top']
        },
        {
            id: 'telegram',
            name: 'Telegram · выбранная группа',
            experimental: false,
            preferProxy: false,
            mirrors: []
        }
    ];

    var cache = {};
    var categoryCache = {};
    var memoryLogs = [];
    var catalogPaging = Object.create(null);
    var RequestClass = window.Lampa && (Lampa.Reguest || Lampa.Network);

    /* ----------------------------- UTILITIES ----------------------------- */

    function log() {
        if (!DEBUG || !window.console) return;
        console.log.apply(console, ['[Lampa Adult ' + VERSION + ']'].concat([].slice.call(arguments)));
    }

    function storageGet(key, fallback) {
        try {
            var value = Lampa.Storage.get(key, fallback);
            return value === undefined || value === null ? fallback : value;
        } catch (e) { return fallback; }
    }

    function storageSet(key, value) {
        try { Lampa.Storage.set(key, value); } catch (e) {}
    }

    function pushDiagLog(tag, payload) {
        var text = '';
        if (payload === undefined || payload === null) text = '';
        else if (typeof payload === 'string') text = payload;
        else {
            try { text = JSON.stringify(payload); } catch (e) { text = String(payload); }
        }
        var entry = {
            ts: new Date().toISOString().slice(11, 23),
            tag: String(tag || 'info'),
            data: text.slice(0, 450)
        };
        memoryLogs.push(entry);
        if (memoryLogs.length > MAX_DIAG_LOGS) memoryLogs = memoryLogs.slice(memoryLogs.length - MAX_DIAG_LOGS);

        try {
            var stored = Lampa.Storage.get(STORAGE_LOGS, []);
            if (!Array.isArray(stored)) stored = [];
            stored.push(entry);
            if (stored.length > MAX_DIAG_LOGS) stored = stored.slice(stored.length - MAX_DIAG_LOGS);
            Lampa.Storage.set(STORAGE_LOGS, stored);
        } catch (e) {}
    }

    function getDiagLogs() {
        try {
            var stored = Lampa.Storage.get(STORAGE_LOGS, null);
            if (Array.isArray(stored) && stored.length) return stored;
        } catch (e) {}
        return memoryLogs.slice();
    }

    function clearDiagLogs() {
        memoryLogs = [];
        try { Lampa.Storage.set(STORAGE_LOGS, []); } catch (e) {}
        try { Lampa.Storage.delete(STORAGE_LOGS); } catch (e) {}
    }

    function formatDiagLogsText() {
        var list = getDiagLogs();
        if (!list.length) return '';
        return list.map(function (x) {
            return x.ts + ' [' + x.tag + '] ' + x.data;
        }).join('\n');
    }

    function copyLogsToClipboard(onDone) {
        var text = formatDiagLogsText();
        if (!text) {
            if (window.Lampa && Lampa.Noty) Lampa.Noty.show('Логов пока нет');
            if (onDone) onDone(false);
            return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
                if (window.Lampa && Lampa.Noty) Lampa.Noty.show('Логи скопированы в буфер');
                if (onDone) onDone(true);
            }, function () {
                fallbackCopy(text, onDone);
            });
        } else {
            fallbackCopy(text, onDone);
        }
    }

    function fallbackCopy(text, onDone) {
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            var ok = document.execCommand('copy');
            document.body.removeChild(ta);
            if (window.Lampa && Lampa.Noty) {
                Lampa.Noty.show(ok ? 'Логи скопированы в буфер' : 'Не удалось скопировать автоматически');
            }
            if (onDone) onDone(!!ok);
        } catch (e) {
            if (window.Lampa && Lampa.Noty) Lampa.Noty.show('Ошибка копирования логов');
            if (onDone) onDone(false);
        }
    }

    function getSource(id) {
        var wanted = id || storageGet(STORAGE_SOURCE, 'lenporno');
        for (var i = 0; i < SOURCES.length; i++) {
            if (SOURCES[i].id === wanted) return SOURCES[i];
        }
        return SOURCES[0];
    }

    function makePagingKey(sourceId, sectionUrl) {
        return String(sourceId || 'lenporno') + '::' + (sectionUrl ? normalizeRequestUrl(sectionUrl) : 'home');
    }

    function decode(value) {
        return String(value || '')
            .replace(/&quot;/gi, '"')
            .replace(/&#0?39;|&apos;|&#x27;/gi, "'")
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&amp;/gi, '&')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003d/gi, '=')
            .replace(/\\u002f/gi, '/')
            .replace(/\\\//g, '/')
            .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
            .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
    }

    function attr(tag, name) {
        var re = new RegExp("\\b" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", 'i');
        var match = String(tag || '').match(re);
        return match ? decode(match[1] || match[2] || match[3] || '') : '';
    }

    function resolveUrl(value, baseUrl) {
        if (!value) return '';
        value = decode(String(value).trim().replace(/^['"]|['"]$/g, ''));
        if (/^(data:|blob:|javascript:)/i.test(value)) return '';
        try {
            if (typeof URL !== 'undefined') return new URL(value, baseUrl).href;
        } catch (e) {}
        if (/^https?:\/\//i.test(value)) return value;
        if (value.indexOf('//') === 0) return 'https:' + value;
        var base = String(baseUrl || '').split('#')[0].split('?')[0];
        if (value.charAt(0) === '/') {
            var host = base.match(/^(https?:\/\/[^/]+)/i);
            return host ? host[1] + value : value;
        }
        return base.substring(0, base.lastIndexOf('/') + 1) + value;
    }

    function htmlText(value) {
        return decode(String(value || '')
            .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')).trim();
    }

    function preview(value, limit) {
        return htmlText(String(value || '').slice(0, 1800)).slice(0, limit || 100);
    }

    function isChallenge(body) {
        var value = String(body || '').slice(0, 60000).toLowerCase();
        return /521 web server is down|error 521|522 connection timed out|just a moment|cf-chl-|cloudflare ray id|verify you are human|captcha|access denied|age verification|ageverifybox|verify your age|upstream_unreachable|service_unavailable|rate_limited|owner_opted_out/.test(value);
    }

    function classifyBody(body) {
        var value = String(body || '');
        if (!value || value.length < 40) return 'короткий ответ (' + value.length + ' симв.)';
        if (/521 web server is down|error 521/i.test(value)) return 'HTTP 521';
        if (/522 connection timed out/i.test(value)) return 'HTTP 522';
        if (isChallenge(value)) return /age.?verif|verify your age/i.test(value) ? 'возрастная проверка' : 'Cloudflare/CAPTCHA';
        if (/upstream_unreachable|service_unavailable|rate_limited|owner_opted_out/i.test(value)) return 'ошибка прокси';
        return '';
    }

    function normalizeMode(mode) { return PROXIES[mode] ? mode : 'direct'; }

    function getModes(source) {
        var selected = storageGet(STORAGE_MODE, 'auto');
        if (selected !== 'auto') return [normalizeMode(selected)];
        var modes = source && source.preferProxy
            ? ['codetabs', 'allorigins', 'corsproxy', 'cors', 'direct']
            : ['direct', 'codetabs', 'allorigins', 'corsproxy', 'cors'];
        var last = storageGet(STORAGE_LAST_MODE + source.id, '');
        if (last && modes.indexOf(last) > 0) {
            modes = [last].concat(modes.filter(function (m) { return m !== last; }));
        }
        return modes;
    }

    function buildRequestUrl(url, mode) { return PROXIES[mode] ? PROXIES[mode](url) : url; }

    function getMirrorsInOrder(source) {
        var list = (source.mirrors || []).slice();
        var saved = storageGet(STORAGE_ACTIVE_MIRROR + source.id, '');
        var idx = list.indexOf(saved);
        if (idx > 0) { list.splice(idx, 1); list.unshift(saved); }
        return list;
    }

    function isAllowedSourceHost(candidateUrl, currentUrl, source) {
        try {
            var cHost = new URL(candidateUrl).hostname.toLowerCase().replace(/^www\./, '');
            var curHost = new URL(currentUrl).hostname.toLowerCase().replace(/^www\./, '');
            if (cHost === curHost) return true;
            var mirrors = (source && source.mirrors) || [];
            for (var i = 0; i < mirrors.length; i++) {
                var mHost = new URL(mirrors[i]).hostname.toLowerCase().replace(/^www\./, '');
                if (cHost === mHost || cHost.indexOf('.' + mHost.split('.').slice(-2).join('.')) !== -1) return true;
            }
            return false;
        } catch (e) { return false; }
    }

    function setWorkingRoute(source, base, mode) {
        storageSet(STORAGE_ACTIVE_MIRROR + source.id, base);
        storageSet(STORAGE_LAST_MODE + source.id, mode);
    }

    function getCache(key, ttl) {
        var item = cache[key];
        if (!item) return null;
        if (Date.now() - item.time > (ttl || CACHE_TTL)) { delete cache[key]; return null; }
        return item.data;
    }

    function setCache(key, data) { cache[key] = { time: Date.now(), data: data }; }

    function getWatchedMap() {
        var map = storageGet(STORAGE_WATCHED, {});
        return map && typeof map === 'object' ? map : {};
    }

    function isWatched(item) {
        if (!item) return false;
        var key = normalizeCardUrl(item.page || item.url || item.id, getSource(item.source));
        return !!(key && getWatchedMap()[key]);
    }

    function markWatched(item) {
        if (!item) return;
        var key = normalizeCardUrl(item.page || item.url || item.id, getSource(item.source));
        if (!key) return;
        var map = getWatchedMap();
        map[key] = Date.now();
        var keys = Object.keys(map);
        if (keys.length > 300) {
            keys.sort(function (a, b) { return map[a] - map[b]; });
            keys.slice(0, keys.length - 300).forEach(function (k) { delete map[k]; });
        }
        storageSet(STORAGE_WATCHED, map);
    }

    /* ------------------------------ NETWORK ------------------------------ */

    function formatNetworkError(req, xhr, exception) {
        var status = xhr && xhr.status ? 'HTTP ' + xhr.status : '';
        var detail = '';
        try { detail = req && req.errorDecode ? req.errorDecode(xhr, exception) : ''; } catch (e) {}
        return [status, detail, exception].filter(Boolean).join(' / ') || 'сетевая ошибка';
    }

    function requestSingle(url, mode, onSuccess, onError, timeout) {
        if (!RequestClass) return onError('Lampa.Reguest / Lampa.Network не найден');
        var req = new RequestClass();
        var method = req.native || req.quiet || req.silent;
        if (typeof method !== 'function') return onError('Метод запроса не найден');

        var finished = false;
        function success(data) {
            if (finished) return;
            finished = true;
            onSuccess(String(data === undefined || data === null ? '' : data));
        }
        function failure(xhr, exception) {
            if (finished) return;
            finished = true;
            onError(formatNetworkError(req, xhr, exception));
        }

        try {
            method.call(req, buildRequestUrl(url, mode), success, failure, false, {
                dataType: 'text',
                timeout: timeout || REQUEST_TIMEOUT
            });
        } catch (err) {
            if (!finished) { finished = true; onError(err && err.message ? err.message : String(err)); }
        }
    }

    function formatSeconds(seconds) {
        seconds = Math.max(0, parseInt(seconds || 0, 10));
        if (!seconds) return '';
        var minutes = Math.floor(seconds / 60);
        var rest = seconds % 60;
        return minutes + ':' + (rest < 10 ? '0' : '') + rest;
    }

    function requestTelegramCatalog(source, onSuccess, onError, options) {
        options = options || {};
        var manifest = String(TELEGRAM_MANIFEST_URL || '').trim();
        var useManifest = /^https?:\/\//i.test(manifest);
        var base = String(TELEGRAM_WORKER_URL || '').replace(/\/+$/, '');
        if (!useManifest && (!/^https:\/\//i.test(base) || /YOUR-WORKER|PASTE_YOUR_API_KEY/i.test(base + TELEGRAM_API_KEY))) {
            pushDiagLog('tg:err', 'manifest/worker not configured');
            return onError('Не задан TELEGRAM_MANIFEST_URL или Cloudflare Worker.');
        }
        var endpoint = useManifest ? manifest : (base + '/api/videos');
        pushDiagLog('tg:req', endpoint);
        var xhr = new XMLHttpRequest();
        var finished = false;
        function fail(msg) {
            if (!finished) {
                finished = true;
                pushDiagLog('tg:fail', msg);
                onError('Telegram: ' + msg);
            }
        }
        xhr.open('GET', endpoint, true);
        xhr.timeout = options.timeout || REQUEST_TIMEOUT;
        if (!useManifest && TELEGRAM_API_KEY) xhr.setRequestHeader('Authorization', 'Bearer ' + TELEGRAM_API_KEY);
        xhr.onload = function () {
            if (finished) return;
            var data;
            try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { return fail('некорректный JSON'); }
            if (xhr.status < 200 || xhr.status >= 300) return fail('HTTP ' + xhr.status);
            var rawList = Array.isArray(data) ? data : (data.items || []);
            var groupFilter = options.sectionTitle && options.sectionUrl && options.sectionUrl.indexOf('tg-group:') === 0
                ? options.sectionTitle
                : '';
            var items = rawList.map(function (item, idx) {
                var stream = item.stream_url || item.url || '';
                return {
                    id: 'telegram:' + (item.id || idx), page: stream, url: stream, streamUrl: stream,
                    title: item.title || 'Видео из Telegram', poster: item.poster_url || item.poster || '',
                    img: item.poster_url || item.poster || '', duration: formatSeconds(item.duration),
                    quality: item.quality || '', group: item.category || item.group || '',
                    source: 'telegram', sourceName: 'Telegram'
                };
            }).filter(function (i) {
                if (!i.page) return false;
                return !groupFilter || i.group === groupFilter;
            });

            var groupsMap = Object.create(null);
            rawList.forEach(function (item) {
                var g = String(item.category || item.group || '').trim();
                if (g && !groupsMap[g]) groupsMap[g] = { id: 'tg-group:' + g, title: g, url: 'tg-group:' + g };
            });
            categoryCache['telegram'] = {
                time: Date.now(),
                items: Object.keys(groupsMap).map(function (k) { return groupsMap[k]; })
            };

            finished = true;
            pushDiagLog('tg:ok', items.length + ' items');
            onSuccess(items, endpoint, useManifest ? 'JSON Manifest' : 'Cloudflare Worker', ['Telegram: ' + items.length]);
        };
        xhr.onerror = function () { fail('ошибка соединения'); };
        xhr.ontimeout = function () { fail('тайм-аут'); };
        xhr.send();
    }

    function requestSectionPage(source, sectionUrl, sectionTitle, onSuccess, onError, options) {
        options = options || {};
        if (source.id === 'telegram') {
            return requestTelegramCatalog(source, onSuccess, onError, {
                timeout: options.timeout,
                sectionUrl: sectionUrl,
                sectionTitle: sectionTitle
            });
        }

        var pagingKey = makePagingKey(source.id, sectionUrl);
        var cacheKey = 'sec:' + pagingKey;
        var cached = options.noCache ? null : getCache(cacheKey);
        if (cached) {
            var s = catalogPaging[pagingKey];
            if (s && s.firstUrl) {
                s.currentUrl = s.firstUrl; s.nextUrl = s.firstNextUrl || ''; s.page = 1;
                s.stopped = !s.nextUrl; s._skipDepth = 0; s.prefetch = null; s.loading = false;
                s.waiting = [];
                s.seen = Object.create(null);
                Object.keys(s.firstSeen || {}).forEach(function (k) { s.seen[k] = true; });
            }
            pushDiagLog('sec:cache', pagingKey + ' ' + cached.items.length + ' cards');
            return onSuccess(cached.items, cached.base, cached.mode, ['кэш']);
        }

        var attempts = [];
        var settled = false;
        pushDiagLog('sec:start', source.id + (sectionUrl ? (' ' + sectionUrl) : ' home'));

        function finishOk(route, body, cards) {
            if (settled) return;
            settled = true;
            setWorkingRoute(source, route.base, route.mode);
            cards.forEach(function (item) { item.source = source.id; item.sourceName = source.name; });
            if (!sectionUrl) {
                var parsedCats = parseCategories(body, source, route.base);
                if (parsedCats.length) categoryCache[source.id] = { time: Date.now(), items: parsedCats };
            }
            rememberInitialPage(source, pagingKey, sectionTitle, route.url, body, cards, route.mode, route.base);
            if (!options.noCache) setCache(cacheKey, { items: cards, base: route.base, mode: route.mode });
            attempts.push(route.base + ' [' + route.mode + ']: ' + cards.length + ' карточек');
            pushDiagLog('sec:ok', source.id + ' ' + route.base + ' [' + route.mode + '] cards=' + cards.length + ' next=' + (catalogPaging[pagingKey] && catalogPaging[pagingKey].nextUrl || 'none'));
            onSuccess(cards, route.base, route.mode, attempts);
        }

        if (sectionUrl) {
            requestPageText(sectionUrl, source, function (body, mode, usedUrl) {
                var cards = parseCards(body, source, usedUrl || sectionUrl);
                if (!cards.length) {
                    pushDiagLog('sec:empty', sectionUrl);
                    return onError('В этой группе видео не найдены.');
                }
                var baseOrigin = sectionUrl;
                try { baseOrigin = new URL(usedUrl || sectionUrl).origin; } catch (e) {}
                finishOk({ base: baseOrigin, mode: mode, url: usedUrl || sectionUrl }, body, cards);
            }, function (err) {
                pushDiagLog('sec:fail', sectionUrl + ' ' + err);
                onError(err);
            }, options);
            return;
        }

        function runGeneralPlan() {
            var mirrors = getMirrorsInOrder(source);
            var modes = getModes(source);
            var plan = [];
            mirrors.forEach(function (base) {
                modes.forEach(function (mode) {
                    plan.push({ base: base, mode: mode, url: base.replace(/\/$/, '') + '/' });
                });
            });

            var index = 0;
            var attemptTotal = Math.min(plan.length, MAX_DIAG_ATTEMPTS);
            var startedAt = Date.now();

            function step() {
                if (settled) return;
                if (index >= plan.length || index >= MAX_DIAG_ATTEMPTS || Date.now() - startedAt > SOURCE_BUDGET_MS) {
                    settled = true;
                    var msg = source.name + ': видео не найдены. ' + (attempts.slice(-6).join(' | ') || 'нет ответа');
                    pushDiagLog('home:fail', msg);
                    return onError(msg);
                }
                var batch = [];
                while (batch.length < 2 && index < plan.length && index < MAX_DIAG_ATTEMPTS) {
                    batch.push({ route: plan[index++], num: index });
                }
                var done = 0;
                batch.forEach(function (entry) {
                    var route = entry.route;
                    if (typeof options.onProgress === 'function') {
                        options.onProgress({ source: source, base: route.base, mode: route.mode, attempt: entry.num, attemptTotal: attemptTotal });
                    }
                    requestSingle(route.url, route.mode, function (body) {
                        if (settled) return;
                        var problem = classifyBody(body);
                        if (problem) {
                            attempts.push(route.base + ' [' + route.mode + ']: ' + problem);
                            pushDiagLog('net:body', route.base + ' [' + route.mode + '] ' + problem + ' len=' + body.length);
                        } else {
                            var cards = parseCards(body, source, route.base);
                            if (cards.length) return finishOk(route, body, cards);
                            attempts.push(route.base + ' [' + route.mode + ']: 0 карточек');
                            pushDiagLog('parse:0', route.base + ' [' + route.mode + '] len=' + body.length + ' prev=' + preview(body, 70));
                        }
                        if (++done === batch.length) step();
                    }, function (err) {
                        if (settled) return;
                        attempts.push(route.base + ' [' + route.mode + ']: ' + err);
                        pushDiagLog('net:err', route.base + ' [' + route.mode + '] ' + err);
                        if (++done === batch.length) step();
                    }, options.timeout || REQUEST_TIMEOUT);
                });
            }
            step();
        }

        if (source.id === 'tizam' && storageGet(STORAGE_MODE, 'auto') === 'auto') {
            var topMirror = getMirrorsInOrder(source)[0];
            if (topMirror) {
                var directRoute = { base: topMirror, mode: 'direct', url: topMirror.replace(/\/$/, '') + '/' };
                requestSingle(directRoute.url, 'direct', function (body) {
                    if (settled) return;
                    var problem = classifyBody(body);
                    if (problem) {
                        attempts.push(directRoute.base + ' [direct]: ' + problem);
                        return runGeneralPlan();
                    }
                    var cards = parseCards(body, source, topMirror);
                    if (!cards.length) return runGeneralPlan();
                    finishOk(directRoute, body, cards);
                }, function () {
                    if (!settled) runGeneralPlan();
                }, TIZAM_DIRECT_TIMEOUT);
                return;
            }
        }

        runGeneralPlan();
    }

    function buildMirrorFallbackUrls(url, source, maxMirrors) {
        var urls = [url];
        if (!source || !source.mirrors || !source.mirrors.length) return urls;
        try {
            var parsed = new URL(url);
            var currentOrigin = parsed.origin;
            var mirrors = getMirrorsInOrder(source);
            for (var i = 0; i < mirrors.length; i++) {
                if (maxMirrors && urls.length >= maxMirrors) break;
                var mOrigin = mirrors[i].replace(/\/+$/, '');
                if (mOrigin && mOrigin !== currentOrigin) {
                    urls.push(mOrigin + parsed.pathname + parsed.search);
                }
            }
        } catch (e) {}
        return urls;
    }

    function requestPageText(url, source, onSuccess, onError, options) {
        options = options || {};
        var isVideo = !!options.forVideo;
        var candidateUrls = buildMirrorFallbackUrls(url, source, isVideo ? 2 : 0);
        var modes = isVideo ? getModes(source).slice(0, 3) : getModes(source);
        var errors = [];
        var uIdx = 0;

        function tryNextUrl() {
            if (uIdx >= candidateUrls.length) {
                pushDiagLog('page:fail', url + ' -> ' + errors.join(' | '));
                return onError(errors.join(' | ') || 'нет ответа');
            }
            var targetUrl = candidateUrls[uIdx++];
            var mIdx = 0;
            if (targetUrl !== url) pushDiagLog('page:mirror', url + ' -> ' + targetUrl);

            function nextMode() {
                if (mIdx >= modes.length) return tryNextUrl();
                var mode = modes[mIdx++];
                var timeout = isVideo
                    ? VIDEO_REQUEST_TIMEOUT
                    : ((source && source.id === 'tizam' && mode === 'direct') ? TIZAM_DIRECT_TIMEOUT : (options.timeout || REQUEST_TIMEOUT));
                requestSingle(targetUrl, mode, function (body) {
                    var problem = classifyBody(body);
                    if (problem) {
                        var h = targetUrl;
                        try { h = new URL(targetUrl).hostname; } catch (e) {}
                        errors.push(h + ':' + mode + '=' + problem);
                        if (isVideo && /Cloudflare|CAPTCHA/i.test(problem) && mIdx >= 2) return tryNextUrl();
                        return nextMode();
                    }
                    onSuccess(body, mode, targetUrl);
                }, function (err) {
                    var host = targetUrl;
                    try { host = new URL(targetUrl).hostname; } catch (e) {}
                    errors.push(host + ':' + mode + '=' + err);
                    nextMode();
                }, timeout);
            }
            nextMode();
        }

        tryNextUrl();
    }

    /* ------------------------------- PARSERS ------------------------------- */

    function parseCategories(html, source, base) {
        if (typeof DOMParser === 'undefined') return [];
        var doc;
        try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) { return []; }
        if (!doc || !doc.querySelectorAll) return [];

        var scope = doc.querySelectorAll('nav a[href], header a[href], .menu a[href], .categories a[href], .category-list a[href], .tags a[href], .sidebar a[href]');
        if (!scope.length) scope = doc.querySelectorAll('a[href]');

        var items = [];
        var seen = Object.create(null);
        var denyRe = /^\/(?:login|register|signup|premium|vip|about|contact|contacts|privacy|terms|dmca|faq|help|support|random|search|page|rss|sitemap)(?:\/|$)/i;
        var allowRe = /\/(?:category|categories|cat|genre|genres|tag|tags|channel|channels|collection|collections|porn|new-update|most-popular|the-best|full-hd|popular|best|top|newest)(?:\/|$)/i;

        for (var i = 0; i < scope.length && items.length < 40; i++) {
            var a = scope[i];
            var href = a.getAttribute('href') || '';
            if (!href || href === '#' || /^(javascript:|mailto:|tel:)/i.test(href)) continue;
            var title = htmlText(a.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || '');
            if (!title || title.length < 2 || title.length > 36) continue;
            if (/^\d+$/.test(title) || /вход|регистрац|поиск|контакт|главная|home|login|sign/i.test(title)) continue;

            var url = resolveUrl(href, base + '/');
            if (!url || !isAllowedSourceHost(url, base + '/', source)) continue;
            var path = '';
            try { path = new URL(url).pathname; } catch (e) { continue; }
            if (path === '/' || denyRe.test(path) || !allowRe.test(path)) continue;

            var norm = normalizeRequestUrl(url);
            if (seen[norm]) continue;
            seen[norm] = true;
            items.push({ id: norm, title: title, url: url });
        }
        return items;
    }

    function extractContentScopeHtml(html) {
        var text = String(html || '');
        var markers = [
            /<main\b[^>]*>([\s\S]*?)<\/main>/i,
            /id=["']dle-content["'][^>]*>([\s\S]*?)(?:<\/div>\s*<(?:footer|aside|section)|$)/i,
            /class=["'][^"']*(?:main-content|content-grid|videos-list)[^"']*["'][^>]*>([\s\S]{0,600000})/i
        ];
        for (var i = 0; i < markers.length; i++) {
            var m = text.match(markers[i]);
            if (m && m[1] && m[1].length > 500) return m[1];
        }
        return text.slice(0, 600000);
    }

    function qualityFromText(value) {
        var m = String(value || '').match(/\b(4K|2160p|1440p|1080p|720p|480p|60fps)\b/i);
        if (!m) return '';
        var q = m[1].toUpperCase();
        return q === '2160P' ? '4K' : q.replace(/P$/, 'p');
    }

    function imageFromElement(element) {
        if (!element) return '';
        var style = element.getAttribute && element.getAttribute('style') || '';
        var bg = style.match(/background(?:-image)?\s*:[^;]*url\((['"]?)(.*?)\1\)/i);
        if (bg && bg[2] && !/placeholder|spinner|blank\.(gif|png)|img_load|data:image/i.test(bg[2])) return bg[2];

        var dataBg = element.getAttribute && (
            element.getAttribute('data-bg') || element.getAttribute('data-background') ||
            element.getAttribute('data-image') || element.getAttribute('data-thumb') || element.getAttribute('data-poster')
        );
        if (dataBg && !/placeholder|spinner|loading|blank\.(gif|png)|img_load|data:image/i.test(dataBg)) return dataBg;

        var images = [];
        if (element.tagName && element.tagName.toLowerCase() === 'img') images.push(element);
        if (element.querySelectorAll) {
            var found = element.querySelectorAll('img');
            for (var i = 0; i < found.length && i < 8; i++) images.push(found[i]);
        }
        for (var j = 0; j < images.length; j++) {
            var img = images[j];
            var value = img.getAttribute('data-src') || img.getAttribute('data-original') ||
                img.getAttribute('data-lazy-src') || img.getAttribute('data-thumb') ||
                img.getAttribute('data-mediumthumb') || img.getAttribute('src');
            if (!value) {
                value = img.getAttribute('data-srcset') || img.getAttribute('srcset') || '';
                value = value ? value.split(',')[0].trim().split(/\s+/)[0] : '';
            }
            if (value && !/placeholder|spinner|loading|blank\.(gif|png)|img_load|data:image/i.test(value)) return value;
        }
        return '';
    }

    function excludedContext(element) {
        var node = element;
        for (var i = 0; i < 8 && node; i++, node = node.parentElement) {
            var tag = String(node.tagName || '').toLowerCase();
            var cls = String(node.className && node.className.baseVal !== undefined ? node.className.baseVal : (node.className || ''));
            var id = String(node.id || '');
            if (tag === 'header' || tag === 'nav' || tag === 'footer') return true;
            if (/(^|[\s_-])(header|footer|nav|menu|sidebar|logo|breadcrumb|breadcrumbs|comments?|pagination|pager|social)([\s_-]|$)/i.test(cls + ' ' + id)) return true;
            if (tag === 'main' || tag === 'body') break;
        }
        return false;
    }

    function cardRoot(anchor) {
        var selectors = '.thumb-block,.thumb,.video-item,.video-card,.videoPreview,.video-preview,.mbli,.shortstory,.movie-item,.item';
        if (anchor.closest) {
            var closest = anchor.closest(selectors);
            if (closest && !excludedContext(closest)) {
                var closestLinks = closest.querySelectorAll ? closest.querySelectorAll('a[href]') : [];
                if (closestLinks.length <= 3 && imageFromElement(closest)) return closest;
            }
        }
        if (imageFromElement(anchor)) return anchor;
        var node = anchor.parentElement;
        for (var i = 0; i < 4 && node; i++, node = node.parentElement) {
            if (excludedContext(node)) return null;
            var tag = String(node.tagName || '').toLowerCase();
            if (tag === 'main' || tag === 'body') break;
            if (imageFromElement(node)) {
                var links = node.querySelectorAll ? node.querySelectorAll('a[href]') : [];
                if (links.length <= 3) return node;
                break;
            }
        }
        return null;
    }

    function isValidVideoUrl(href, source) {
        if (!href || href === '#' || /^(javascript:|mailto:|tel:)/i.test(href)) return false;
        var resolved = resolveUrl(href, source.mirrors[0] + '/');
        var path = resolved.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
        var tizamCategoryVideo = source.id === 'tizam' && /^\/categories\/[^/]+\/[^/]+/i.test(path);
        if (!tizamCategoryVideo && /^\/(?:new-update|most-popular|the-best|full-hd|new|popular|best|hd|top|newest|search|tag|tags|category|categories|page|pornstars|channels|login|register|premium|random|about|contact|privacy|terms)(?:\/|$)/i.test(path)) return false;
        var parts = path.split('/').filter(Boolean);
        if (source.id === 'lenporno') return parts.length >= 1 && parts[parts.length - 1].length > 5;
        if (source.id === 'tizam') {
            return /\.(?:html?|php)$/i.test(path) ||
                /\/(?:video|videos|watch|view|post|clip|movie|v)\/[^/]{3,}/i.test(path) ||
                (parts.length >= 2 && parts[parts.length - 1].length > 5);
        }
        return parts.length >= 2 && parts[parts.length - 1].length > 5;
    }

    function titleFromElement(anchor, root, poster) {
        var title = anchor.getAttribute('title') || anchor.getAttribute('aria-label') || anchor.getAttribute('data-title') || '';
        if (!title && root && root.querySelector) {
            var node = root.querySelector('.title,.video-title,.thumb-under a,.thumb-under span,.mbtitle,[class*="title"]');
            if (node) title = node.textContent || node.getAttribute('title') || '';
        }
        if (!title && root && root.querySelector) {
            var image = root.querySelector('img[alt],img[title]');
            if (image) title = image.getAttribute('alt') || image.getAttribute('title') || '';
        }
        if (!title) title = anchor.textContent || '';
        if (!title && poster) title = poster.split('/').pop().split('?')[0].replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
        return htmlText(title || '');
    }

    function durationFromText(value) {
        var match = String(value || '').match(/\b(\d{1,3}:\d{2}(?::\d{2})?)\b/);
        return match ? match[1] : '';
    }

    function normalizeCardUrl(url, source) {
        if (!url) return '';
        try {
            var parsed = new URL(url);
            parsed.hash = '';
            parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
            parsed.pathname = parsed.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
            if (source && (source.id === 'lenporno' || source.id === 'tizam')) parsed.search = '';
            return parsed.protocol.toLowerCase() + '//' + parsed.host.toLowerCase() + parsed.pathname + (parsed.search || '');
        } catch (e) {
            var fallback = String(url).split('#')[0].replace(/\/+$/, '');
            if (source && (source.id === 'lenporno' || source.id === 'tizam')) fallback = fallback.split('?')[0];
            return fallback.toLowerCase();
        }
    }

    function addCardSeen(seen, item, source) {
        var key = 'url:' + normalizeCardUrl(item.page || item.url, source);
        if (!key || seen[key]) return false;
        seen[key] = true;
        return true;
    }

    function parseCardsDom(html, source, base) {
        if (typeof DOMParser === 'undefined') return null;
        var doc;
        try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) { return null; }
        if (!doc || !doc.querySelectorAll) return null;

        var scope = doc.querySelector('main') || doc.querySelector('#dle-content') || doc.querySelector('.main-content, #content, .content') || doc.body || doc;
        var anchors = scope.querySelectorAll('a[href]');
        var items = [];
        var seen = Object.create(null);

        for (var i = 0; i < anchors.length && items.length < MAX_ITEMS; i++) {
            var anchor = anchors[i];
            if (excludedContext(anchor)) continue;
            var href = anchor.getAttribute('href') || '';
            if (!isValidVideoUrl(href, source)) continue;
            var root = cardRoot(anchor);
            if (!root || excludedContext(root)) continue;
            var posterRaw = imageFromElement(anchor) || imageFromElement(root);
            var title = titleFromElement(anchor, root, posterRaw);
            if (!posterRaw && !title) continue;
            var page = resolveUrl(href, base + '/');
            var poster = posterRaw ? resolveUrl(posterRaw, base + '/') : '';
            var text = root.textContent || '';
            var item = {
                id: page, page: page, url: page, title: title || 'Видео', poster: poster, img: poster,
                duration: durationFromText(text), quality: qualityFromText(text + ' ' + posterRaw),
                source: source.id, sourceName: source.name
            };
            if (addCardSeen(seen, item, source)) items.push(item);
        }
        return items;
    }

    function parseCardsRegex(html, source, base) {
        var scoped = extractContentScopeHtml(html);
        var items = [];
        var seen = Object.create(null);
        var re = /<a\b[^>]*>(?:(?!<\/a>)[\s\S]){0,4000}?<\/a>/gi;
        var match;
        while ((match = re.exec(scoped)) && items.length < MAX_ITEMS) {
            var block = match[0];
            var open = block.match(/^<a\b[^>]*>/i);
            if (!open) continue;
            var href = attr(open[0], 'href');
            if (!isValidVideoUrl(href, source)) continue;
            var page = resolveUrl(href, base + '/');
            var imgMatch = block.match(/<img\b[^>]*>/i);
            var bgMatch = block.match(/background(?:-image)?\s*:[^;]*url\((['"]?)(.*?)\1\)/i);
            var posterRaw = (imgMatch && (attr(imgMatch[0], 'data-src') || attr(imgMatch[0], 'data-original') || attr(imgMatch[0], 'src'))) || (bgMatch && bgMatch[2]) || '';
            if (/placeholder|spinner|loading|blank\./i.test(posterRaw)) posterRaw = '';
            var title = htmlText(attr(open[0], 'title') || attr(open[0], 'aria-label') || (imgMatch && attr(imgMatch[0], 'alt')) || '');
            if (!posterRaw && !title) continue;
            var poster = posterRaw ? resolveUrl(posterRaw, base + '/') : '';
            var plain = htmlText(block);
            var item = {
                id: page, page: page, url: page, title: title || 'Видео', poster: poster, img: poster,
                duration: durationFromText(plain), quality: qualityFromText(plain + ' ' + posterRaw),
                source: source.id, sourceName: source.name
            };
            if (addCardSeen(seen, item, source)) items.push(item);
        }
        return items;
    }

    function parseCards(html, source, base) {
        var items = parseCardsDom(html, source, base);
        if (items === null) items = parseCardsRegex(html, source, base);
        log('parsed:', source.id, items.length);
        return items || [];
    }

    /* ----------------------------- PAGINATION ----------------------------- */

    function normalizeRequestUrl(url) {
        try {
            var parsed = new URL(url);
            parsed.hash = '';
            parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
            parsed.pathname = parsed.pathname.replace(/\/{2,}/g, '/');
            if (parsed.searchParams.sort) parsed.searchParams.sort();
            return parsed.protocol.toLowerCase() + '//' + parsed.host.toLowerCase() + parsed.pathname + parsed.search;
        } catch (e) { return String(url || '').split('#')[0].replace(/\/+$/, '').toLowerCase(); }
    }

    function pageUrlFromHtml(html, currentUrl, source) {
        if (typeof DOMParser === 'undefined') return '';
        var doc;
        try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) { return ''; }
        if (!doc || !doc.querySelectorAll) return '';

        var anchors = doc.querySelectorAll('a[href]');
        for (var i = 0; i < anchors.length; i++) {
            var a = anchors[i];
            var href = a.getAttribute('href') || '';
            if (!href || href === '#') continue;
            var text = htmlText(a.textContent || a.getAttribute('aria-label') || a.getAttribute('title') || '');
            var cls = String(a.className || '') + ' ' + String((a.parentElement && a.parentElement.className) || '');
            var rel = String(a.getAttribute('rel') || '');
            var isNext = /(^|\s)next(\s|$)/i.test(rel) || /next|pagination__next|page-next|next-page/i.test(cls) ||
                /следующ|далее|вперед|вперёд|next|>|»|›/i.test(text);
            if (!isNext) continue;
            var candidate = resolveUrl(href, currentUrl);
            if (!candidate || normalizeRequestUrl(candidate) === normalizeRequestUrl(currentUrl)) continue;
            if (!isAllowedSourceHost(candidate, currentUrl, source)) continue;
            return candidate;
        }

        var pager = doc.querySelector('.pagination, .navigation, .pages, .page-nav, .paginator, .nav-links');
        if (pager) {
            var pageLinks = pager.querySelectorAll('a[href]');
            var currentNumber = 1;
            var m = String(currentUrl).match(/[?&]p=(\d+)/i) || String(currentUrl).match(/\/page\/(\d+)/i);
            if (m) currentNumber = parseInt(m[1], 10);
            for (var j = 0; j < pageLinks.length; j++) {
                if (parseInt(htmlText(pageLinks[j].textContent || ''), 10) === currentNumber + 1) {
                    var candidatePager = resolveUrl(pageLinks[j].getAttribute('href'), currentUrl);
                    if (isAllowedSourceHost(candidatePager, currentUrl, source)) return candidatePager;
                }
            }
        }

        if (source && source.id === 'tizam') {
            try {
                var current = new URL(currentUrl);
                if (current.pathname === '/' || current.pathname === '') return resolveUrl('/porn/', currentUrl);
            } catch (e) {}
        }
        return '';
    }

    function rememberInitialPage(source, pagingKey, sectionTitle, url, body, items, mode, base) {
        var seen = Object.create(null);
        (items || []).forEach(function (item) { addCardSeen(seen, item, source); });
        var firstNextUrl = pageUrlFromHtml(body, url, source);

        if (!firstNextUrl) {
            try {
                var u = new URL(url);
                if (source.id === 'tizam') {
                    if (/\/porn\/?$/i.test(u.pathname)) firstNextUrl = u.origin + u.pathname.replace(/\/?$/, '/') + 'page/2/';
                    else if (u.searchParams.has('p')) { u.searchParams.set('p', '2'); firstNextUrl = u.toString(); }
                } else if (u.searchParams.has('p')) {
                    u.searchParams.set('p', '2'); firstNextUrl = u.toString();
                } else if (/\/page\/1\/?$/i.test(u.pathname)) {
                    firstNextUrl = u.origin + u.pathname.replace(/\/page\/1\/?$/i, '/page/2/');
                } else if (u.pathname === '/' || u.pathname === '') {
                    firstNextUrl = u.origin + '/page/2/';
                }
            } catch (e) {}
        }
        if (firstNextUrl && normalizeRequestUrl(firstNextUrl) === normalizeRequestUrl(url)) firstNextUrl = '';

        var firstSeen = Object.create(null);
        Object.keys(seen).forEach(function (k) { firstSeen[k] = true; });
        catalogPaging[pagingKey] = {
            source: source, pagingKey: pagingKey, sectionTitle: sectionTitle || '',
            base: base, mode: mode, page: 1,
            currentUrl: url, nextUrl: firstNextUrl, firstUrl: url, firstNextUrl: firstNextUrl,
            seen: seen, firstSeen: firstSeen, stopped: !firstNextUrl, _skipDepth: 0,
            loading: false, loadingUrl: '', prefetch: null, waiting: []
        };
    }

    function categoryResponse(source, sectionTitle, page, items, hasNext) {
        return {
            results: items || [],
            page: page,
            total_pages: hasNext ? page + 50 : page,
            title: source.name + (sectionTitle ? ' · ' + sectionTitle : (page > 1 ? ' · продолжение' : ' · главная')),
            line_type: 'movie',
            category: source.id,
            source: source.id,
            cardClass: function (element) { return new VideoCard(element); }
        };
    }

    function flushWaiters(state) {
        var list = state.waiting || [];
        state.waiting = [];
        list.forEach(function (fn) { try { fn(); } catch (e) {} });
    }

    function prefetchNextPage(source, pagingKey) {
        var state = catalogPaging[pagingKey];
        if (!state || !state.nextUrl || state.stopped || state.loading || state.prefetch) return;
        var targetUrl = state.nextUrl;
        state.loading = true;
        state.loadingUrl = targetUrl;
        pushDiagLog('prefetch:start', source.id + ' ' + targetUrl);
        requestPageText(targetUrl, source, function (body, mode, usedUrl) {
            state.loading = false;
            state.loadingUrl = '';
            if (state.nextUrl !== targetUrl) { flushWaiters(state); return; }
            var baseUrl = usedUrl || targetUrl;
            var items = parseCards(body, source, baseUrl);
            var unique = items.filter(function (item) { return addCardSeen(state.seen, item, source); });
            var nextUrl = pageUrlFromHtml(body, baseUrl, source);
            if (nextUrl && normalizeRequestUrl(nextUrl) === normalizeRequestUrl(baseUrl)) nextUrl = '';
            state.prefetch = { url: targetUrl, baseUrl: baseUrl, items: unique, nextUrl: nextUrl, mode: mode };
            pushDiagLog('prefetch:ok', source.id + ' unique=' + unique.length + ' next=' + (nextUrl || 'none'));
            flushWaiters(state);
        }, function (err) {
            state.loading = false;
            state.loadingUrl = '';
            pushDiagLog('prefetch:fail', source.id + ' ' + err);
            flushWaiters(state);
        });
    }

    function requestNextCatalogPage(source, pagingKey, pageNumber, onSuccess, onError) {
        var state = catalogPaging[pagingKey];
        if (!state || !state.nextUrl || state.stopped) {
            return onSuccess(categoryResponse(source, state ? state.sectionTitle : '', pageNumber, [], false));
        }

        if (state.prefetch && (state.prefetch.url === state.nextUrl || state.prefetch.baseUrl === state.nextUrl)) {
            var pf = state.prefetch;
            state.prefetch = null;
            state.currentUrl = pf.baseUrl || pf.url;
            state.nextUrl = pf.nextUrl;
            state.page = pageNumber;
            state.mode = pf.mode;
            if (!pf.nextUrl) state.stopped = true;
            pushDiagLog('page:prefetch_hit', source.id + ' p=' + pageNumber + ' items=' + pf.items.length);
            return onSuccess(categoryResponse(source, state.sectionTitle, pageNumber, pf.items, !!pf.nextUrl));
        }

        if (state.loading) {
            state.waiting.push(function () {
                requestNextCatalogPage(source, pagingKey, pageNumber, onSuccess, onError);
            });
            return;
        }

        var url = state.nextUrl;
        state.loading = true;
        state.loadingUrl = url;
        pushDiagLog('page:req', source.id + ' p=' + pageNumber + ' ' + url);
        requestPageText(url, source, function (body, mode, usedUrl) {
            state.loading = false;
            state.loadingUrl = '';
            var baseUrl = usedUrl || url;
            var items = parseCards(body, source, baseUrl);
            var unique = items.filter(function (item) { return addCardSeen(state.seen, item, source); });
            var nextUrl = pageUrlFromHtml(body, baseUrl, source);
            if (nextUrl && normalizeRequestUrl(nextUrl) === normalizeRequestUrl(baseUrl)) nextUrl = '';
            state.currentUrl = baseUrl;
            state.nextUrl = nextUrl;
            state.page = pageNumber;
            state.mode = mode;
            if (!nextUrl) state.stopped = true;
            state._skipDepth = state._skipDepth || 0;
            flushWaiters(state);
            if (!unique.length && nextUrl && state._skipDepth < MAX_AUTO_SKIP_PAGES) {
                state._skipDepth++;
                return requestNextCatalogPage(source, pagingKey, pageNumber, onSuccess, onError);
            }
            state._skipDepth = 0;
            pushDiagLog('page:ok', source.id + ' p=' + pageNumber + ' unique=' + unique.length + ' next=' + (nextUrl || 'none'));
            onSuccess(categoryResponse(source, state.sectionTitle, pageNumber, unique, !!nextUrl));
        }, function (err) {
            state.loading = false;
            state.loadingUrl = '';
            flushWaiters(state);
            pushDiagLog('page:err', source.id + ' p=' + pageNumber + ' ' + err);
            onError(err);
        });
    }

    /* ------------------------------- VIDEO ------------------------------- */

    function findStreams(html, pageUrl) {
        var streams = [], quality = {}, seen = {};
        var textValue = String(html || '').replace(/\\\//g, '/');
        function add(raw, label) {
            var url = resolveUrl(decode(String(raw || '').replace(/[\\"'<>),;]+$/g, '').trim()), pageUrl);
            if (!url || !/^https?:\/\//i.test(url) || !/\.(?:m3u8|mp4|m4v|mpd)(?:[?#]|$)/i.test(url)) return;
            if (!seen[url]) { seen[url] = true; streams.push(url); }
            if (label) quality[String(label).replace(/p$/i, '') + 'p'] = url;
        }
        var re = /https?:\/\/[^\s"'<>]+\.(?:m3u8|mp4|m4v|mpd)(?:\?[^\s"'<>]*)?/gi, m;
        while ((m = re.exec(textValue))) add(m[0]);
        var iframeMatch = textValue.match(/<iframe\b[^>]*src=["']([^"']+)["']/i);
        return { streams: streams, quality: quality, iframe: iframeMatch ? resolveUrl(iframeMatch[1], pageUrl) : '' };
    }

    function pickStream(found) {
        if (!found) return null;
        var keys = Object.keys(found.quality || {});
        if (keys.length) {
            // Приоритет лёгкого старта: 480p -> 720p -> остальные по возрастанию
            keys.sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10); });
            return { url: found.quality[keys[0]], quality: found.quality };
        }
        if (found.streams && found.streams.length) {
            var lq = '';
            for (var i = 0; i < found.streams.length; i++) {
                if (/file_lq|_lq\.|360|480/i.test(found.streams[i])) { lq = found.streams[i]; break; }
            }
            return { url: lq || found.streams[0] };
        }
        return null;
    }

    var Api = {
        category: function (params, onComplete, onError) {
            params = params || {};
            var source = getSource(params.source);
            var sectionUrl = params.sectionUrl || '';
            var sectionTitle = params.sectionTitle || '';
            var pagingKey = makePagingKey(source.id, sectionUrl);
            var page = Math.max(1, parseInt(params.page || 1, 10));
            if (page > 1) return requestNextCatalogPage(source, pagingKey, page, onComplete, onError);
            requestSectionPage(source, sectionUrl, sectionTitle, function (items) {
                var state = catalogPaging[pagingKey];
                onComplete(categoryResponse(source, sectionTitle, 1, items, !!(state && state.nextUrl)));
            }, onError);
        },
        video: function (item, callback) {
            if (!item || !item.page) return callback(null);
            pushDiagLog('video:req', (item.source || '') + ' ' + item.page);
            if (item.source === 'telegram') return callback({ url: item.streamUrl || item.page });
            var source = getSource(item.source);
            requestPageText(item.page, source, function (html) {
                var found = findStreams(html, item.page);
                var stream = pickStream(found);
                if (stream) {
                    pushDiagLog('video:ok', stream.url);
                    return callback(stream);
                }
                if (!found.iframe) {
                    pushDiagLog('video:none', 'no stream & no iframe');
                    return callback(null);
                }
                requestPageText(found.iframe, source, function (embedHtml) {
                    var emb = pickStream(findStreams(embedHtml, found.iframe));
                    pushDiagLog('video:iframe', emb ? emb.url : 'none');
                    callback(emb);
                }, function () { callback(null); }, { forVideo: true });
            }, function () { callback(null); }, { noCache: true, forVideo: true });
        }
    };

    /* -------------------------------- CARDS & UI -------------------------------- */

    function VideoCard(data) {
        this.data = data; this.item = null; this.$item = null; this.img = null; this.loaded = false;
        this.create = function () {
            this.$item = $(Lampa.Template.js('lampa_adult_card'));
            this.item = this.$item && this.$item[0];
            if (!this.item) return;
            this.img = this.$item.find('.card__img')[0];
            this.$item.find('.card__title').text(data.title || 'Видео');
            this.$item.find('.adult-card__meta').text(data.sourceName || data.source || 'VIDEO');
            if (data.quality) this.$item.find('.adult-card__quality').text(data.quality).show();
            if (data.duration) this.$item.find('.adult-card__duration').text(data.duration).show();
            if (isWatched(data)) this.$item.find('.adult-card__watched').show();
            var self = this;
            this.$item.on('hover:focus', function () { if (self.onFocus) self.onFocus(self.item, data); });
            this.$item.on('hover:enter', function () { if (self.onEnter) self.onEnter(self.item, data); });
            this.item.addEventListener('visible', this.visible.bind(this));
            this.img.addEventListener('load', function () {
                self.loaded = true;
                if (self.item) self.item.classList.add('is-loaded');
                if (self.img) self.img.classList.add('is-loaded');
            });
            this.img.onerror = function () {
                self.loaded = true;
                if (self.item) {
                    self.item.classList.add('is-loaded');
                    self.item.classList.add('is-broken');
                }
                if (self.img) {
                    self.img.classList.add('is-loaded');
                    self.img.src = './img/img_broken.svg';
                }
            };
        };
        this.visible = function () {
            if (!this.img || this.loaded) return;
            if (!data.poster) {
                this.item.classList.add('is-loaded');
                this.item.classList.add('is-broken');
                this.img.src = './img/img_broken.svg';
                this.loaded = true;
                return;
            }
            if (this.img.getAttribute('src') !== data.poster) {
                this.item.classList.remove('is-loaded');
                this.img.classList.remove('is-loaded');
                this.img.src = data.poster;
            }
            if (this.img.complete && this.img.naturalWidth > 0) {
                this.loaded = true;
                this.item.classList.add('is-loaded');
                this.img.classList.add('is-loaded');
            }
        };
        this.destroy = function () { if (this.$item) this.$item.off().remove(); this.item = this.$item = this.img = null; };
        this.render = function (js) { return js ? this.item : this.$item; };
    }

    function restoreController() { try { Lampa.Controller.toggle('content'); } catch (e) {} }

    function playVideo(element) {
        if (!element) return;
        Lampa.Loading.start();
        Api.video(element, function (stream) {
            Lampa.Loading.stop();
            restoreController();
            if (!stream || !stream.url) return Lampa.Noty.show('Прямая ссылка на видео не найдена.');
            markWatched(element);
            var playerData = { title: element.title || 'Видео', url: stream.url };
            if (stream.quality && Object.keys(stream.quality).length > 1) playerData.quality = stream.quality;
            Lampa.Player.play(playerData);
            Lampa.Listener.follow('player', function onPlayerClose(e) {
                if (e.type === 'destroy') {
                    try { Lampa.Listener.remove('player', onPlayerClose); } catch (err) {}
                    try { Lampa.Loading.stop(); } catch (err2) {}
                    restoreController();
                }
            });
        });
    }

    function renderFallbackState(container, source, message, onRetry) {
        pushDiagLog('ui:fallback', (source ? source.id : '') + ' ' + String(message || ''));
        var box = $('<div class="lampa-adult-state">' +
            '<div class="lampa-adult-state__title">Каталог не загрузился</div>' +
            '<div class="lampa-adult-state__msg"></div>' +
            '<div class="lampa-adult-state__actions">' +
                '<div class="selector lampa-adult-btn" data-act="retry">Повторить</div>' +
                '<div class="selector lampa-adult-btn" data-act="source">Сменить источник</div>' +
            '</div>' +
        '</div>');
        box.find('.lampa-adult-state__msg').text(String(message || 'Нет ответа от источника').slice(0, 240));
        box.find('[data-act="retry"]').on('hover:enter', function () { if (onRetry) onRetry(); });
        box.find('[data-act="source"]').on('hover:enter', showSourceSelect);
        container.empty().append(box);
        restoreController();
    }

    function bindEarlyScrollPrefetch(component, object) {
        try {
            var host = component.render ? component.render() : $();
            var scrollEl = host.find('.scroll').get(0) || host.get(0);
            if (!scrollEl || scrollEl.__adultScrollBound) return;
            scrollEl.__adultScrollBound = true;
            var source = getSource(object && object.source);
            var pagingKey = makePagingKey(source.id, object && object.sectionUrl);
            var timer = null;
            scrollEl.addEventListener('scroll', function () {
                if (timer) return;
                timer = setTimeout(function () {
                    timer = null;
                    var remaining = scrollEl.scrollHeight - (scrollEl.scrollTop + scrollEl.clientHeight);
                    if (remaining <= EARLY_PREFETCH_PX) prefetchNextPage(source, pagingKey);
                }, 140);
            }, { passive: true });
        } catch (e) {}
    }

    function component_category(object) {
        if (typeof Lampa.InteractionCategory !== 'function') {
            return { create: function () { return $('<div class="empty">Каталог недоступен</div>'); }, render: function () { return $('<div></div>'); }, destroy: function () {} };
        }
        var component = new Lampa.InteractionCategory(object);
        component.create = function () {
            var self = this;
            if (this.activity && this.activity.loader) this.activity.loader(true);
            function load() {
                Api.category(object, function (data) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    self.build(data);
                    try {
                        self.render().find('.category-full').addClass('lampa-adult-grid');
                        bindEarlyScrollPrefetch(self, object);
                    } catch (e) {}
                }, function (error) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    var host = self.render ? self.render() : $();
                    var target = host.find('.category-full, .scroll__body').eq(0);
                    if (target.length) renderFallbackState(target, getSource(object && object.source), error, load);
                    else if (self.empty) self.empty();
                });
            }
            load();
        };
        component.nextPageReuest = function (params, resolve, reject) {
            params = params || object || {};
            if (!params.source && object && object.source) params.source = object.source;
            if (params.sectionUrl === undefined && object && object.sectionUrl) params.sectionUrl = object.sectionUrl;
            if (params.sectionTitle === undefined && object && object.sectionTitle) params.sectionTitle = object.sectionTitle;
            pushDiagLog('ic:nextPageReuest', { page: params.page, source: params.source });
            Api.category(params, function (data) { resolve.call(component, data); }, function (err) { reject.call(component, err); });
        };
        component.cardRender = function (params, element, card) {
            card.onMenu = false;
            card.onEnter = function () { playVideo(element); };
        };
        return component;
    }

    /* ----------------------------- DIAGNOSTICS ----------------------------- */

    function createDiagnosticsProgress() {
        var root = document.createElement('div');
        root.id = 'lampa-adult-progress';
        root.style.cssText = 'position:fixed;z-index:2147483000;left:50%;top:50%;transform:translate(-50%,-50%);width:640px;max-width:88vw;padding:22px 26px;border-radius:14px;background:rgba(22,24,29,.97);border:1px solid rgba(255,255,255,.16);color:#fff;font-family:Arial,sans-serif;pointer-events:none';
        var title = document.createElement('div'); title.style.cssText = 'font-size:20px;font-weight:700;margin-bottom:12px'; title.textContent = 'Проверка источников…';
        var track = document.createElement('div'); track.style.cssText = 'height:10px;border-radius:10px;overflow:hidden;background:rgba(255,255,255,.15);margin-bottom:12px';
        var fill = document.createElement('div'); fill.style.cssText = 'height:100%;width:0%;background:#48b879;transition:width .2s ease'; track.appendChild(fill);
        var info = document.createElement('div'); info.style.cssText = 'font-size:15px;opacity:.85'; info.textContent = 'Подготовка…';
        root.appendChild(title); root.appendChild(track); root.appendChild(info);
        document.body.appendChild(root);
        return {
            update: function (pct, text) { fill.style.width = Math.max(0, Math.min(100, pct)) + '%'; info.textContent = text; },
            remove: function () { if (root && root.parentNode) root.parentNode.removeChild(root); }
        };
    }

    function runDiagnostics() {
        var results = [], firstCard = null, idx = 0, total = SOURCES.length;
        var progress = createDiagnosticsProgress();
        pushDiagLog('diag:start', 'sources=' + total);
        function next() {
            if (idx >= total) {
                progress.remove();
                var items = results.map(function (r) { return { title: r.title, subtitle: r.detail }; });
                if (firstCard) items.push({ title: '▶ Проверить первое найденное видео', action: 'play', card: firstCard });
                items.push({ title: '↻ Повторить диагностику', action: 'retry' });
                return showSelect('Lampa Adult · диагностика ' + VERSION, items, function (item) {
                    if (item.action === 'play' && item.card) playVideo(item.card);
                    else if (item.action === 'retry') runDiagnostics();
                });
            }
            var source = SOURCES[idx];
            progress.update(Math.round((idx / total) * 100), 'Проверяется: ' + source.name);
            requestSectionPage(source, '', '', function (cards, base, mode) {
                if (!firstCard && cards.length) firstCard = cards[0];
                results.push({ title: '✓ ' + source.name + ': ' + cards.length + ' карточек (' + mode + ')', detail: 'Зеркало: ' + base });
                idx++; next();
            }, function (err) {
                results.push({ title: '✗ ' + source.name + ': ошибка', detail: String(err || '').slice(0, 180) });
                idx++; next();
            }, { noCache: true });
        }
        next();
    }

    /* -------------------------------- LOGS UI -------------------------------- */

    function showLogsMenu() {
        var entries = getDiagLogs();
        var items = [
            { title: '📋 Скопировать все логи (' + entries.length + ')', action: 'copy' },
            { title: '🗑 Очистить логи', action: 'clear' }
        ];
        entries.slice(-25).reverse().forEach(function (entry) {
            items.push({
                title: entry.ts + ' · ' + entry.tag,
                subtitle: entry.data,
                action: 'copy'
            });
        });
        showSelect('Логи · ' + VERSION, items, function (item) {
            Lampa.Select.close();
            if (item.action === 'clear') {
                clearDiagLogs();
                Lampa.Noty.show('Логи очищены');
                setTimeout(showLogsMenu, 100);
            } else {
                copyLogsToClipboard();
            }
        });
    }

    function hookInteractionCategoryLogs() {
        if (!window.Lampa || !Lampa.InteractionCategory || !Lampa.InteractionCategory.prototype) return;
        var proto = Lampa.InteractionCategory.prototype;
        ['nextPageReuest', 'nextPageRequest', 'next', 'append', 'build'].forEach(function (name) {
            if (typeof proto[name] !== 'function' || proto['__adult_log_' + name]) return;
            var orig = proto[name];
            proto[name] = function () {
                var args = Array.prototype.slice.call(arguments);
                var first = args[0];
                pushDiagLog('IC:' + name, first && typeof first === 'object' ? { page: first.page, source: first.source } : String(first || ''));
                return orig.apply(this, args);
            };
            proto['__adult_log_' + name] = true;
        });
    }

    /* -------------------------------- MENU -------------------------------- */

    function showSelect(title, items, callback) {
        Lampa.Select.show({ title: title, items: items, onSelect: callback, onBack: restoreController });
    }

    function openCatalog(sourceId, sectionUrl, sectionTitle) {
        var source = getSource(sourceId);
        pushDiagLog('nav:open', source.id + (sectionTitle ? (' [' + sectionTitle + ']') : ''));
        Lampa.Activity.push({
            url: sectionUrl || source.id,
            title: source.name + (sectionTitle ? ' · ' + sectionTitle : ''),
            component: 'lampa_adult_category',
            page: 1,
            source: source.id,
            sectionUrl: sectionUrl || '',
            sectionTitle: sectionTitle || ''
        });
    }

    function showGroupsSelect(sourceId) {
        var source = getSource(sourceId);
        var cachedCats = categoryCache[source.id];
        var fresh = cachedCats && (Date.now() - cachedCats.time < CATEGORY_CACHE_TTL);

        function render(groups) {
            var items = [{
                title: '▶ Главная / Все',
                subtitle: 'Общая лента · ' + source.name,
                sectionUrl: '',
                sectionTitle: ''
            }];
            (groups || []).forEach(function (g) {
                items.push({
                    title: g.title,
                    subtitle: source.name,
                    sectionUrl: g.url,
                    sectionTitle: g.title
                });
            });
            showSelect('Группы · ' + source.name, items, function (item) {
                Lampa.Select.close();
                setTimeout(function () {
                    openCatalog(source.id, item.sectionUrl, item.sectionTitle);
                }, 90);
            });
        }

        if (fresh && cachedCats.items.length) return render(cachedCats.items);
        if (source.id === 'telegram') {
            return render(cachedCats ? cachedCats.items : []);
        }

        if (window.Lampa && Lampa.Loading) Lampa.Loading.start();
        requestSectionPage(source, '', '', function () {
            if (window.Lampa && Lampa.Loading) Lampa.Loading.stop();
            var list = (categoryCache[source.id] && categoryCache[source.id].items) || [];
            render(list);
        }, function () {
            if (window.Lampa && Lampa.Loading) Lampa.Loading.stop();
            render([]);
        });
    }

    function showSourceSelect() {
        var current = getSource();
        showSelect('Источник', SOURCES.map(function (source) {
            return {
                title: source.name,
                subtitle: source.id === 'telegram' ? (TELEGRAM_MANIFEST_URL ? 'JSON Manifest' : 'Cloudflare Worker') : ('Зеркало: ' + (getMirrorsInOrder(source)[0] || '—')),
                selected: source.id === current.id,
                source: source.id
            };
        }), function (item) {
            storageSet(STORAGE_SOURCE, item.source);
            pushDiagLog('cfg:source', item.source);
            Lampa.Select.close();
            setTimeout(function () { showGroupsSelect(item.source); }, 90);
        });
    }

    function showModeSelect() {
        var current = storageGet(STORAGE_MODE, 'auto');
        var modes = [
            { title: 'Авто', value: 'auto' }, { title: 'Напрямую', value: 'direct' },
            { title: 'CodeTabs', value: 'codetabs' }, { title: 'AllOrigins', value: 'allorigins' },
            { title: 'CorsProxy', value: 'corsproxy' }, { title: 'cors.dev', value: 'cors' }
        ];
        showSelect('Режим соединения', modes.map(function (m) {
            return { title: (m.value === current ? '✓ ' : '') + m.title, value: m.value };
        }), function (item) {
            storageSet(STORAGE_MODE, item.value);
            pushDiagLog('cfg:mode', item.value);
            Lampa.Select.close();
            setTimeout(showSystemMenu, 90);
        });
    }

    function showSystemMenu() {
        var mode = storageGet(STORAGE_MODE, 'auto');
        var logsCount = getDiagLogs().length;
        showSelect('Системные · ' + VERSION, [
            { title: 'Режим соединения: ' + mode, subtitle: 'Выбор способа обхода и прокси', action: 'mode' },
            { title: 'Проверить все источники', subtitle: 'Быстрая диагностика зеркал', action: 'diagnostics' },
            { title: 'Очистить кэш и маршруты', subtitle: 'Сбросить кэш страниц и групп', action: 'clear' },
            { title: 'Логи (' + logsCount + ')', subtitle: 'Просмотр и копирование', action: 'logs' }
        ], function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                if (item.action === 'mode') showModeSelect();
                else if (item.action === 'diagnostics') runDiagnostics();
                else if (item.action === 'logs') showLogsMenu();
                else if (item.action === 'clear') {
                    cache = {};
                    categoryCache = {};
                    catalogPaging = Object.create(null);
                    SOURCES.forEach(function (s) {
                        try { Lampa.Storage.delete(STORAGE_ACTIVE_MIRROR + s.id); } catch (e1) {}
                        try { Lampa.Storage.delete(STORAGE_LAST_MODE + s.id); } catch (e2) {}
                    });
                    pushDiagLog('cfg:clear', 'cache, categories & routes cleared');
                    Lampa.Noty.show('Кэш и маршруты очищены');
                    setTimeout(showSystemMenu, 90);
                }
            }, 90);
        });
    }

    function showRootMenu() {
        var source = getSource();
        var groupsCount = (categoryCache[source.id] && categoryCache[source.id].items.length) || 0;
        showSelect('Lampa Adult · ' + VERSION, [
            { title: 'Источник: ' + source.name, subtitle: 'Выбрать источник и перейти к группам', action: 'source' },
            { title: 'Группы' + (groupsCount ? ' (' + groupsCount + ')' : ''), subtitle: 'Актуальные разделы · ' + source.name, action: 'groups' },
            { title: 'Системные →', subtitle: 'Сеть, проверка, кэш, логи', action: 'system' }
        ], function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                if (item.action === 'source') showSourceSelect();
                else if (item.action === 'groups') showGroupsSelect(source.id);
                else if (item.action === 'system') showSystemMenu();
            }, 90);
        });
    }

    /* -------------------------------- STYLES -------------------------------- */

    function injectStyles() {
        if (document.getElementById('lampa-adult-v0692b-css')) return;
        var css = ''
            + '@keyframes adultShimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}'
            + '.category-full.lampa-adult-grid{display:grid !important;grid-template-columns:repeat(auto-fill,minmax(14em,1fr)) !important;gap:.95em !important;padding:1em env(safe-area-inset-right,1em) 1.5em env(safe-area-inset-left,1em) !important;align-items:start !important;}'
            + '.lampa-adult-grid .adult-card{width:100% !important;max-width:100% !important;margin:0 !important;flex:none !important;position:relative !important;transition:transform .18s cubic-bezier(.2,.8,.2,1),box-shadow .18s ease !important;}'
            + '.adult-card .card__view{position:relative !important;width:100% !important;padding-bottom:56.25% !important;height:0 !important;overflow:hidden !important;border-radius:.6em !important;background:linear-gradient(110deg,#1f2430 8%,#2c3344 18%,#1f2430 33%) !important;background-size:200% 100% !important;animation:adultShimmer 1.4s linear infinite !important;box-shadow:0 6px 18px rgba(0,0,0,.35) !important;}'
            + '.adult-card.is-loaded .card__view{animation:none !important;background:#1a1e27 !important;}'
            + '.adult-card.is-broken .card__view{background:linear-gradient(135deg,#252a36 0%,#181b22 100%) !important;}'
            + '.adult-card .card__img{position:absolute !important;top:0 !important;left:0 !important;width:100% !important;height:100% !important;object-fit:cover !important;filter:blur(14px) saturate(.75) brightness(.8);transform:scale(1.08);opacity:0;transition:filter .38s ease,opacity .38s ease,transform .38s ease;}'
            + '.adult-card .card__img.is-loaded{filter:none;transform:scale(1);opacity:1;}'
            + '.adult-card .card__title{margin-top:.45em !important;font-size:.82em !important;line-height:1.25 !important;max-height:2.5em !important;overflow:hidden !important;white-space:normal !important;color:rgba(255,255,255,.88) !important;padding:0 .1em !important;}'
            + '.adult-card .card__view::after{content:\'\' !important;position:absolute !important;left:0 !important;right:0 !important;bottom:0 !important;height:44% !important;background:linear-gradient(to top,rgba(0,0,0,.78),transparent) !important;pointer-events:none !important;z-index:1 !important;}'
            + '.adult-card__meta{position:absolute;left:.42em;top:.42em;padding:.14em .48em;border-radius:.32em;background:rgba(12,15,22,.78);backdrop-filter:blur(4px);color:rgba(255,255,255,.92);font-size:.6em;letter-spacing:.03em;z-index:2;}'
            + '.adult-card__quality{display:none;position:absolute;right:.42em;top:.42em;padding:.14em .48em;border-radius:.32em;background:linear-gradient(135deg,#52d189,#34a866);color:#09160e;font-weight:700;font-size:.6em;z-index:2;}'
            + '.adult-card__watched{display:none;position:absolute;left:.42em;bottom:.42em;padding:.14em .48em;border-radius:.32em;background:rgba(12,15,22,.82);color:#52d189;font-size:.6em;font-weight:700;z-index:2;}'
            + '.adult-card__duration{position:absolute;right:.42em;bottom:.42em;padding:.14em .48em;border-radius:.32em;background:rgba(12,15,22,.84);color:#fff;font-size:.64em;font-weight:600;z-index:2;}'
            + '.adult-card.focus{transform:scale(1.045) translateY(-2px) !important;box-shadow:0 0 0 3px #fff,0 10px 28px rgba(72,184,121,.55) !important;z-index:5 !important;border-radius:.6em !important;outline:none !important;}'
            + '.adult-card.focus .card__view{transform:none !important;}'
            + '.adult-card.focus .card__title{color:#fff !important;font-weight:700 !important;}'
            + '.lampa-adult-state{grid-column:1 / -1;padding:2.8em 1.5em;text-align:center;color:#fff;}'
            + '.lampa-adult-state__title{font-size:1.25em;font-weight:700;margin-bottom:.5em;}'
            + '.lampa-adult-state__msg{opacity:.8;margin-bottom:1.2em;}'
            + '.lampa-adult-state__actions{display:inline-flex;gap:.8em;flex-wrap:wrap;justify-content:center;}'
            + '.lampa-adult-btn{padding:.65em 1.25em;border-radius:.45em;background:rgba(255,255,255,.14);cursor:pointer;}'
            + '.lampa-adult-btn.focus{background:#52d189;color:#09160e;font-weight:700;outline:none;}';
        var style = document.createElement('style');
        style.id = 'lampa-adult-v0692b-css';
        style.textContent = css;
        document.head.appendChild(style);
    }

    function startPlugin() {
        if (Lampa.Component && Lampa.Component.add && (!Lampa.Component.get || !Lampa.Component.get('lampa_adult_category'))) {
            Lampa.Component.add('lampa_adult_category', component_category);
        }
        Lampa.Template.add('lampa_adult_card',
            '<div class="card selector layer--visible layer--render adult-card">' +
                '<div class="card__view">' +
                    '<img class="card__img" decoding="async">' +
                    '<div class="adult-card__meta"></div>' +
                    '<div class="adult-card__quality"></div>' +
                    '<div class="adult-card__watched">✓ Просмотрено</div>' +
                    '<div class="adult-card__duration" style="display:none"></div>' +
                '</div>' +
                '<div class="card__title"></div>' +
            '</div>'
        );
        injectStyles();
        hookInteractionCategoryLogs();
        pushDiagLog('plugin:ready', VERSION);

        function addMenu() {
            var list = $('.menu .menu__list').eq(0);
            if (!list.length || list.find('.lampa-adult-menu-item').length) return;
            var button = $('<li class="menu__item selector lampa-adult-menu-item">' +
                '<div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></div>' +
                '<div class="menu__text">Lampa Adult</div>' +
                '</li>');
            button.on('hover:enter', showRootMenu);
            button.on('hover:long', runDiagnostics);
            list.append(button);
        }

        if (window.appready) addMenu();
        else Lampa.Listener.follow('app', function (event) { if (event.type === 'ready') addMenu(); });
        log('loaded', VERSION);
    }

    if (!window.Lampa) return;
    if (window.appready) startPlugin();
    else Lampa.Listener.follow('app', function (event) { if (event.type === 'ready') startPlugin(); });
})();
