/**
 * Lampa Adult v0.6.23
 *
 * Изменения в 0.6.23:
 *   - Версия повышена на +0.0.1 относительно 0.6.22.
 *   - Добавлен манифест источников (sources.json) с кэшем в Lampa.Storage (TTL 7 дней)
 *     и кнопкой «Обновить каталог источников» в меню.
 *   - Сохранена быстрая загрузка, приоритет рабочего зеркала/режима и авто-группы сайтов.
 */
(function () {
    'use strict';

    var VERSION = '0.6.23';
    var READY_KEY = 'plugin_lampa_adult_v0623_ready';
    if (window[READY_KEY]) return;
    window[READY_KEY] = true;

    var DEBUG = true;
    var CACHE_TTL = 5 * 60 * 1000;
    var GROUPS_TTL = 30 * 60 * 1000;
    var REQUEST_TIMEOUT = 8000;
    var MAX_ITEMS = 72;
    var MAX_GROUPS = 40;
    var MAX_FAST_ATTEMPTS = 6;
    var MAX_DIAG_ATTEMPTS = 16;
    var MAX_AUTO_SKIP_PAGES = 2;

    var MANIFEST_URL = 'https://YOUR-STATIC-HOST.example.com/sources.json';
    var MANIFEST_CACHE_KEY = 'lampa_adult_manifest_v1';
    var MANIFEST_TTL = 7 * 24 * 60 * 60 * 1000; // 7 дней

    var STORAGE_SOURCE = 'lampa_adult_v060_source';
    var STORAGE_MODE = 'lampa_adult_v060_network_mode';
    var STORAGE_ACTIVE_MIRROR = 'lampa_adult_v060_active_mirror_';
    var STORAGE_LAST_MODE = 'lampa_adult_v060_last_mode_';

    var PROXIES = {
        cors: function (url) {
            return 'https://proxy.cors.dev/' + url;
        },
        codetabs: function (url) {
            return 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(url);
        },
        allorigins: function (url) {
            return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(url);
        },
        corsproxy: function (url) {
            return 'https://corsproxy.io/?' + encodeURIComponent(url);
        }
    };

    var SOURCES = [
        {
            id: 'lenporno',
            name: 'Lenporno',
            experimental: false,
            preferProxy: false,
            mirrors: ['https://my.lenporno.live', 'https://lenporno.live']
        },
        {
            id: 'tizam',
            name: 'Tizam',
            experimental: false,
            preferProxy: true,
            mirrors: ['https://big.tizam.ru', 'https://tizam.org', 'https://tizam.top']
        }
    ];

    var cache = {};
    var groupsCache = Object.create(null);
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
        } catch (e) {
            return fallback;
        }
    }

    function storageSet(key, value) {
        try { Lampa.Storage.set(key, value); } catch (e) {}
    }

    function sanitizeManifestList(rawList) {
        if (!Array.isArray(rawList)) return null;
        var clean = [];
        for (var i = 0; i < rawList.length; i++) {
            var entry = rawList[i];
            if (!entry || !entry.id || !entry.name) continue;
            var mirrors = Array.isArray(entry.mirrors)
                ? entry.mirrors.filter(function (u) { return typeof u === 'string' && /^https?:\/\//i.test(u.trim()); })
                : [];
            if (!mirrors.length) continue;
            clean.push({
                id: String(entry.id).trim(),
                name: String(entry.name).trim(),
                experimental: !!entry.experimental,
                preferProxy: !!entry.preferProxy,
                mirrors: mirrors
            });
        }
        return clean.length ? clean : null;
    }

    function loadManifest(onReady) {
        var cached = storageGet(MANIFEST_CACHE_KEY, null);
        var now = Date.now();

        if (cached && cached.list && (now - Number(cached.time || 0)) < MANIFEST_TTL) {
            var validCached = sanitizeManifestList(cached.list);
            if (validCached) {
                SOURCES = validCached;
                log('manifest: из кэша, источников', SOURCES.length);
                onReady();
                return;
            }
        }

        if (!MANIFEST_URL || /YOUR-STATIC-HOST\.example\.com/i.test(MANIFEST_URL)) {
            log('manifest: URL не настроен, используем встроенный список');
            onReady();
            return;
        }

        var xhr = new XMLHttpRequest();
        var doneCalled = false;
        function finish() {
            if (doneCalled) return;
            doneCalled = true;
            onReady();
        }

        xhr.open('GET', MANIFEST_URL, true);
        xhr.timeout = 5000;
        xhr.onload = function () {
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    var parsed = JSON.parse(xhr.responseText);
                    var valid = sanitizeManifestList(parsed);
                    if (valid) {
                        SOURCES = valid;
                        storageSet(MANIFEST_CACHE_KEY, { time: now, list: valid });
                        log('manifest: загружен, источников', SOURCES.length);
                    }
                } catch (e) {
                    log('manifest: ошибка парсинга JSON', e);
                }
            }
            finish();
        };
        xhr.onerror = xhr.ontimeout = function () {
            log('manifest: недоступен, используем встроенный список');
            finish();
        };
        try {
            xhr.send();
        } catch (e) {
            finish();
        }
    }

    function getSource(id) {
        var wanted = id || storageGet(STORAGE_SOURCE, 'lenporno');
        for (var i = 0; i < SOURCES.length; i++) {
            if (SOURCES[i].id === wanted) return SOURCES[i];
        }
        return SOURCES[0];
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
        if (/521 web server is down|error 521/i.test(value)) return 'HTTP 521: сервер источника недоступен (' + value.length + ' симв.)';
        if (/522 connection timed out/i.test(value)) return 'HTTP 522: тайм-аут соединения (' + value.length + ' симв.)';
        if (isChallenge(value)) {
            if (/age.?verif|verify your age/i.test(value)) return 'возрастная проверка (' + value.length + ' симв.)';
            return 'Cloudflare/CAPTCHA (' + value.length + ' симв.)';
        }
        if (/upstream_unreachable|service_unavailable|rate_limited|owner_opted_out/i.test(value)) return 'ошибка прокси';
        return '';
    }

    function normalizeMode(mode) {
        return PROXIES[mode] ? mode : 'direct';
    }

    function getModes(source) {
        var selected = storageGet(STORAGE_MODE, 'auto');
        if (selected !== 'auto') return [normalizeMode(selected)];

        var modes = source && source.preferProxy
            ? ['codetabs', 'allorigins', 'corsproxy', 'cors', 'direct']
            : ['direct', 'codetabs', 'allorigins', 'corsproxy', 'cors'];

        var last = storageGet(STORAGE_LAST_MODE + source.id, '');
        if (last && modes.indexOf(last) > 0) {
            modes = [last].concat(modes.filter(function (mode) { return mode !== last; }));
        }
        return modes;
    }

    function buildRequestUrl(url, mode) {
        return PROXIES[mode] ? PROXIES[mode](url) : url;
    }

    function getMirrorsInOrder(source) {
        var list = (source.mirrors || []).slice();
        var saved = storageGet(STORAGE_ACTIVE_MIRROR + source.id, '');
        var index = list.indexOf(saved);
        if (index > 0) {
            list.splice(index, 1);
            list.unshift(saved);
        }
        return list;
    }

    function setWorkingRoute(source, base, mode) {
        storageSet(STORAGE_ACTIVE_MIRROR + source.id, base);
        storageSet(STORAGE_LAST_MODE + source.id, mode);
    }

    function getCache(key) {
        var item = cache[key];
        if (!item) return null;
        if (Date.now() - item.time > CACHE_TTL) {
            delete cache[key];
            return null;
        }
        return item.data;
    }

    function setCache(key, data) {
        cache[key] = { time: Date.now(), data: data };
    }

    /* ------------------------------ NETWORK ------------------------------ */

    function formatNetworkError(req, xhr, exception) {
        var status = xhr && xhr.status ? 'HTTP ' + xhr.status : '';
        var detail = '';
        try {
            detail = req && req.errorDecode ? req.errorDecode(xhr, exception) : '';
        } catch (e) {}
        return [status, detail, exception].filter(Boolean).join(' / ') || 'сетевая ошибка';
    }

    function requestSingle(url, mode, onSuccess, onError, timeout) {
        if (!RequestClass) {
            onError('Lampa.Reguest / Lampa.Network не найден');
            return;
        }

        var req = new RequestClass();
        var method = req.native || req.quiet || req.silent;
        if (typeof method !== 'function') {
            onError('В Reguest не найден метод native/quiet/silent');
            return;
        }

        var finished = false;
        var limit = timeout || REQUEST_TIMEOUT;
        var timer = setTimeout(function () {
            if (finished) return;
            finished = true;
            try { if (req.abort) req.abort(); } catch (e) {}
            onError('тайм-аут ' + Math.round(limit / 1000) + ' сек');
        }, limit + 500);

        function done() {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
        }

        function success(data) {
            if (finished) return;
            finished = true;
            done();
            onSuccess(String(data === undefined || data === null ? '' : data));
        }

        function failure(xhr, exception) {
            if (finished) return;
            finished = true;
            done();
            onError(formatNetworkError(req, xhr, exception));
        }

        try {
            method.call(req, buildRequestUrl(url, mode), success, failure, false, {
                dataType: 'text',
                timeout: limit
            });
        } catch (error) {
            if (!finished) {
                finished = true;
                done();
                onError(error && error.message ? error.message : String(error));
            }
        }
    }

    function requestPageText(url, source, onSuccess, onError, options) {
        options = options || {};
        var modes = getModes(source).slice(0, 3);
        var attempts = [];
        var index = 0;

        function next() {
            if (index >= modes.length) {
                onError(attempts.join(' | ') || 'нет ответа');
                return;
            }
            var mode = modes[index++];
            requestSingle(url, mode, function (body) {
                var problem = classifyBody(body);
                if (problem) {
                    attempts.push(mode + ': ' + problem + ' ' + preview(body, 70));
                    next();
                    return;
                }
                onSuccess(body, mode);
            }, function (error) {
                attempts.push(mode + ': ' + error);
                next();
            }, options.timeout || REQUEST_TIMEOUT);
        }
        next();
    }

    /* ---------------------- AUTO GROUPS EXTRACTION ---------------------- */

    function sameSiteHost(urlA, urlB) {
        try {
            var a = new URL(urlA).hostname.toLowerCase().replace(/^www\./, '');
            var b = new URL(urlB).hostname.toLowerCase().replace(/^www\./, '');
            return a && b && a === b;
        } catch (e) {
            return false;
        }
    }

    function isExcludedGroupUrl(url, base) {
        if (!url) return true;
        if (!sameSiteHost(url, base)) return true;
        try {
            var p = new URL(url).pathname.toLowerCase();
            if (!p || p === '/') return true;
            if (/\/(?:login|register|signup|logout|search|tag|tags|page|pornstars|models|channels|dmca|privacy|terms|about|contact|abuse|2257|random|top|bookmark|history|feed|rss)(?:\/|$|\.)/i.test(p)) {
                return true;
            }
            if (/\.(?:jpg|jpeg|png|gif|webp|mp4|m3u8|webm|css|js|xml|json|rss|html?|php)(?:$|\?)/i.test(p)) {
                return true;
            }
            return false;
        } catch (e) {
            return true;
        }
    }

    function cleanGroupTitle(raw) {
        var t = htmlText(raw).replace(/\s*\(\d+\)\s*$/, '').replace(/\s*\[\d+\]\s*$/, '').trim();
        if (!t || t.length < 2 || t.length > 50) return '';
        if (/^(главная|home|вход|регистрация|поиск|теги|категории|меню|навигация|далее|назад|next|prev|all|все|ещё|еще|more)$/i.test(t)) {
            return '';
        }
        return t;
    }

    function extractSiteGroups(html, source, base) {
        var result = [];
        var seenUrls = Object.create(null);
        var seenTitles = Object.create(null);
        var rootUrl = String(base || (source && source.mirrors && source.mirrors[0]) || '').replace(/\/+$/, '') + '/';

        function addGroup(href, titleRaw) {
            if (result.length >= MAX_GROUPS) return;
            var resolved = resolveUrl(href, rootUrl);
            if (!resolved || isExcludedGroupUrl(resolved, rootUrl)) return;
            if (source && isValidVideoUrl(resolved, source)) return;

            var normUrl = normalizeRequestUrl(resolved);
            if (seenUrls[normUrl]) return;

            var title = cleanGroupTitle(titleRaw);
            if (!title) {
                try {
                    var seg = decodeURIComponent(new URL(resolved).pathname.split('/').filter(Boolean).pop() || '');
                    title = cleanGroupTitle(seg.replace(/[-_+]+/g, ' '));
                } catch (e) {}
            }
            if (!title) return;

            var titleKey = title.toLowerCase();
            if (seenTitles[titleKey]) return;

            seenUrls[normUrl] = true;
            seenTitles[titleKey] = true;
            result.push({
                title: title,
                url: resolved
            });
        }

        if (typeof DOMParser !== 'undefined') {
            try {
                var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
                var containers = doc.querySelectorAll('nav, header, .menu, .nav, .categories, .category-list, .cat-list, .genres, .tags-list, .sidebar, aside, ul');

                for (var c = 0; c < containers.length && result.length < MAX_GROUPS; c++) {
                    var box = containers[c];
                    var clsId = String((box.className || '') + ' ' + (box.id || ''));
                    if (/footer|pagination|pager|comments|social|share|banner|ads/i.test(clsId)) continue;
                    var links = box.querySelectorAll('a[href]');
                    if (!links.length || links.length > 160) continue;
                    for (var i = 0; i < links.length && result.length < MAX_GROUPS; i++) {
                        addGroup(links[i].getAttribute('href'), links[i].textContent || links[i].getAttribute('title') || '');
                    }
                }

                if (result.length < 6) {
                    var allLinks = doc.querySelectorAll('a[href]');
                    for (var j = 0; j < allLinks.length && result.length < MAX_GROUPS; j++) {
                        var a = allLinks[j];
                        if (excludedContext(a)) continue;
                        var href = a.getAttribute('href') || '';
                        if (/\/(?:category|categories|cat|genre|genres|section|sections|porn|group|groups|rubric)\b/i.test(href)) {
                            addGroup(href, a.textContent || a.getAttribute('title') || '');
                        }
                    }
                }
            } catch (e) {
                log('extractSiteGroups dom error:', e);
            }
        }

        if (!result.length && html) {
            var re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
            var m;
            while ((m = re.exec(String(html))) && result.length < MAX_GROUPS) {
                if (/\/(?:category|categories|cat|genre|genres|section|sections|porn|group|groups|rubric)\b/i.test(m[1])) {
                    addGroup(m[1], m[2]);
                }
            }
        }

        return result;
    }

    function getCachedGroups(sourceId) {
        var entry = groupsCache[sourceId];
        if (!entry) return null;
        if (Date.now() - entry.time > GROUPS_TTL) {
            delete groupsCache[sourceId];
            return null;
        }
        return entry.groups;
    }

    function saveGroups(sourceId, base, groups) {
        if (!groups || !groups.length) return;
        groupsCache[sourceId] = {
            time: Date.now(),
            base: base,
            groups: groups
        };
    }

    function loadSourceGroups(source, onComplete, forceRefresh) {
        var cached = forceRefresh ? null : getCachedGroups(source.id);
        if (cached && cached.length) {
            onComplete(cached, groupsCache[source.id].base);
            return;
        }

        var mirrors = getMirrorsInOrder(source);
        var modes = getModes(source).slice(0, 3);
        var plan = [];
        mirrors.forEach(function (base) {
            modes.forEach(function (mode) {
                plan.push({ base: base, mode: mode, url: base.replace(/\/+$/, '') + '/' });
            });
        });

        var maxTries = forceRefresh ? Math.min(plan.length, 8) : Math.min(plan.length, 5);
        var idx = 0;

        function next() {
            if (idx >= maxTries) {
                onComplete([], mirrors[0] || '');
                return;
            }
            var step = plan[idx++];
            requestSingle(step.url, step.mode, function (body) {
                if (classifyBody(body)) {
                    next();
                    return;
                }
                var groups = extractSiteGroups(body, source, step.base);
                if (groups.length) {
                    setWorkingRoute(source, step.base, step.mode);
                    saveGroups(source.id, step.base, groups);
                    onComplete(groups, step.base);
                } else {
                    next();
                }
            }, function () {
                next();
            }, REQUEST_TIMEOUT);
        }
        next();
    }

    /* ---------------------------- HOMEPAGE & CATALOG ---------------------------- */

    function requestHomepage(source, onSuccess, onError, options) {
        options = options || {};
        var targetUrl = options.url || '';
        var cacheKey = 'home:' + source.id + ':' + (targetUrl || 'index');
        var cached = options.noCache ? null : getCache(cacheKey);
        if (cached) {
            var cachedState = catalogPaging[source.id];
            if (cachedState && cachedState.firstUrl) {
                cachedState.currentUrl = cachedState.firstUrl;
                cachedState.nextUrl = cachedState.firstNextUrl || '';
                cachedState.page = 1;
                cachedState.stopped = !cachedState.nextUrl;
                cachedState._skipDepth = 0;
                cachedState.seen = Object.create(null);
                Object.keys(cachedState.firstSeen || {}).forEach(function (key) { cachedState.seen[key] = true; });
            }
            onSuccess(cached.items, cached.base, cached.mode, ['кэш']);
            return;
        }

        var mirrors = getMirrorsInOrder(source);
        var modes = getModes(source);
        var plan = [];

        mirrors.forEach(function (base) {
            var cleanBase = base.replace(/\/+$/, '');
            var pageUrl = cleanBase + '/';
            if (targetUrl) {
                try {
                    var parsedTarget = new URL(targetUrl);
                    pageUrl = cleanBase + parsedTarget.pathname + parsedTarget.search;
                } catch (e) {
                    pageUrl = targetUrl;
                }
            }
            modes.forEach(function (mode) {
                plan.push({ base: base, mode: mode, url: pageUrl });
            });
        });

        var attempts = [];
        var index = 0;
        var cap = options.maxAttempts || (options.isDiagnostics ? MAX_DIAG_ATTEMPTS : MAX_FAST_ATTEMPTS);
        var attemptTotal = Math.min(plan.length, cap);

        function next() {
            if (index >= plan.length || index >= cap) {
                onError(formatAttempts(source, attempts));
                return;
            }

            var current = plan[index++];
            if (typeof options.onProgress === 'function') {
                options.onProgress({
                    source: source,
                    base: current.base,
                    mode: current.mode,
                    attempt: index,
                    attemptTotal: attemptTotal
                });
            }
            requestSingle(current.url, current.mode, function (body) {
                var problem = classifyBody(body);
                if (problem) {
                    attempts.push(current.base + ' [' + current.mode + ']: ' + problem + preview(body, 95));
                    next();
                    return;
                }

                if (!targetUrl || normalizeRequestUrl(current.url) === normalizeRequestUrl(current.base.replace(/\/+$/, '') + '/')) {
                    var foundGroups = extractSiteGroups(body, source, current.base);
                    if (foundGroups.length) saveGroups(source.id, current.base, foundGroups);
                }

                var cards = parseCards(body, source, current.url);
                if (!cards.length) {
                    attempts.push(current.base + ' [' + current.mode + ']: HTML ' + body.length + ', карточек 0; «' + preview(body, 85) + '»');
                    next();
                    return;
                }

                setWorkingRoute(source, current.base, current.mode);
                cards.forEach(function (item) {
                    item.source = source.id;
                    item.sourceName = source.name;
                });
                rememberInitialPage(source, current.url, body, cards, current.mode, current.base, options.groupTitle || '');
                if (!options.noCache) setCache(cacheKey, { items: cards, base: current.base, mode: current.mode });

                attempts.push(current.base + ' [' + current.mode + ']: найдено карточек ' + cards.length);
                log('homepage ok:', source.id, current.url, current.mode, cards.length);
                onSuccess(cards, current.base, current.mode, attempts);
            }, function (error) {
                attempts.push(current.base + ' [' + current.mode + ']: ' + error);
                next();
            }, options.timeout || REQUEST_TIMEOUT);
        }

        next();
    }

    function formatAttempts(source, attempts) {
        var lines = attempts.slice(-6);
        return source.name + ': видео не найдены. ' + (lines.length ? lines.join(' | ') : 'нет ответа');
    }

    /* ------------------------------- PARSERS ------------------------------- */

    function imageFromElement(element) {
        if (!element) return '';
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

        var attrs = ['data-thumb', 'data-preview', 'data-poster', 'data-src', 'poster'];
        for (var k = 0; k < attrs.length; k++) {
            var candidate = element.getAttribute && element.getAttribute(attrs[k]);
            if (candidate) return candidate;
        }

        var style = element.getAttribute && element.getAttribute('style') || '';
        var bg = style.match(/background(?:-image)?\s*:[^;]*url\((['"]?)(.*?)\1\)/i);
        return bg ? bg[2] : '';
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
            if (node.querySelector && node.querySelector('img')) {
                var links = node.querySelectorAll ? node.querySelectorAll('a[href]') : [];
                if (links.length <= 2) return node;
                break;
            }
        }
        return null;
    }

    function isValidVideoUrl(href, source) {
        if (!href || href === '#' || /^(javascript:|mailto:|tel:)/i.test(href)) return false;

        var resolved = resolveUrl(href, (source.mirrors && source.mirrors[0] || 'https://example.com') + '/');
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
        var title = anchor.getAttribute('title') || anchor.getAttribute('aria-label') ||
            anchor.getAttribute('data-title') || '';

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
        return htmlText(title || 'Видео');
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

            if (source && (source.id === 'lenporno' || source.id === 'tizam')) {
                parsed.search = '';
            } else {
                var remove = [];
                parsed.searchParams.forEach(function (value, key) {
                    if (/^(utm_.+|fbclid|gclid|yclid|_ga|_gl|ref|referrer|source|from|affiliate|mc_cid|mc_eid)$/i.test(key)) remove.push(key);
                });
                remove.forEach(function (key) { parsed.searchParams.delete(key); });
                if (parsed.searchParams.sort) parsed.searchParams.sort();
            }
            return parsed.protocol.toLowerCase() + '//' + parsed.host.toLowerCase() + parsed.pathname + (parsed.search || '');
        } catch (e) {
            var fallback = String(url).split('#')[0].replace(/\/+$/, '');
            if (source && (source.id === 'lenporno' || source.id === 'tizam')) fallback = fallback.split('?')[0];
            else fallback = fallback.replace(/[?&](?:utm_[^=]+|fbclid|gclid|yclid|ref|source)=[^&]*/gi, '').replace(/[?&]$/, '');
            return fallback.toLowerCase();
        }
    }

    function normalizeCardText(value) {
        return htmlText(value).toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').replace(/\s+/g, ' ').trim();
    }

    function normalizePosterUrl(url) {
        if (!url) return '';
        try {
            var parsed = new URL(url);
            parsed.hash = '';
            parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
            parsed.search = '';
            return parsed.protocol.toLowerCase() + '//' + parsed.host.toLowerCase() + parsed.pathname.toLowerCase();
        } catch (e) {
            return String(url).split(/[?#]/)[0].toLowerCase();
        }
    }

    function addCardSeen(seen, item, source) {
        var urlKey = 'url:' + normalizeCardUrl(item.page || item.url, source);
        var titleKey = normalizeCardText(item.title);
        var posterKey = normalizePosterUrl(item.poster || item.img);
        var visualKey = titleKey && posterKey ? 'visual:' + titleKey + '|' + posterKey : '';
        if (seen[urlKey] || (visualKey && seen[visualKey])) return false;
        seen[urlKey] = true;
        if (visualKey) seen[visualKey] = true;
        return true;
    }

    function parseCardsDom(html, source, base) {
        if (typeof DOMParser === 'undefined') return null;
        var documentParsed;
        try {
            documentParsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
        } catch (e) {
            return null;
        }
        if (!documentParsed || !documentParsed.querySelectorAll) return null;

        var scope = documentParsed.querySelector('main') ||
            documentParsed.querySelector('#dle-content') ||
            documentParsed.querySelector('.main-content, #content, .content') ||
            documentParsed.body || documentParsed;
        var anchors = scope.querySelectorAll('a[href]');
        var items = [];
        var seen = Object.create(null);

        for (var i = 0; i < anchors.length && items.length < MAX_ITEMS; i++) {
            var anchor = anchors[i];
            if (excludedContext(anchor)) continue;
            var href = anchor.getAttribute('href') || '';
            if (!isValidVideoUrl(href, source)) continue;

            var page = resolveUrl(href, base + '/');
            var root = cardRoot(anchor);
            if (!root || excludedContext(root)) continue;
            var posterRaw = imageFromElement(anchor) || imageFromElement(root);
            if (!posterRaw) continue;
            var poster = resolveUrl(posterRaw, base + '/');
            var title = titleFromElement(anchor, root, posterRaw);
            var duration = durationFromText(root && root.textContent);
            var item = {
                id: page,
                page: page,
                url: page,
                title: title,
                poster: poster,
                img: poster,
                duration: duration,
                source: source.id,
                sourceName: source.name
            };
            if (!addCardSeen(seen, item, source)) continue;
            items.push(item);
        }
        return items;
    }

    function extractImageFromHtml(block) {
        var tags = String(block || '').match(/<img\b[^>]*>/gi) || [];
        for (var i = 0; i < tags.length; i++) {
            var value = attr(tags[i], 'data-src') || attr(tags[i], 'data-original') ||
                attr(tags[i], 'data-lazy-src') || attr(tags[i], 'data-thumb') ||
                attr(tags[i], 'data-mediumthumb') || attr(tags[i], 'src');
            if (!value) {
                value = attr(tags[i], 'data-srcset') || attr(tags[i], 'srcset');
                if (value) value = value.split(',')[0].trim().split(/\s+/)[0];
            }
            if (value && !/placeholder|spinner|loading|blank\.(gif|png)|img_load|data:image/i.test(value)) return value;
        }
        return '';
    }

    function parseCardsRegex(html, source, base) {
        var items = [];
        var seen = {};
        var re = /<a\b[^>]*>[\s\S]{0,10000}?<\/a>/gi;
        var match;

        while ((match = re.exec(String(html || ''))) && items.length < MAX_ITEMS) {
            var block = match[0];
            var open = block.match(/^<a\b[^>]*>/i);
            if (!open) continue;

            var href = attr(open[0], 'href');
            if (!isValidVideoUrl(href, source)) continue;
            var page = resolveUrl(href, base + '/');
            var dedupKey = normalizeCardUrl(page);
            if (!dedupKey || seen[dedupKey]) continue;

            var posterRaw = extractImageFromHtml(block);
            var title = attr(open[0], 'title') || attr(open[0], 'aria-label') || attr(open[0], 'data-title');
            if (!title) {
                var img = (block.match(/<img\b[^>]*>/i) || [''])[0];
                title = attr(img, 'alt') || attr(img, 'title');
            }
            if (!title) {
                var titleMatch = block.match(/(?:title|video-title|thumb-under|mbtitle)[^>]*>([\s\S]*?)<\//i);
                if (titleMatch) title = htmlText(titleMatch[1]);
            }
            if (!title) title = page.split('/').filter(Boolean).pop().replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');

            var poster = posterRaw ? resolveUrl(posterRaw, base + '/') : '';
            seen[dedupKey] = true;
            items.push({
                id: page,
                page: page,
                url: page,
                title: htmlText(title || 'Видео'),
                poster: poster,
                img: poster,
                duration: durationFromText(htmlText(block)),
                source: source.id,
                sourceName: source.name
            });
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
        } catch (e) {
            return String(url || '').split('#')[0].replace(/\/+$/, '').toLowerCase();
        }
    }

    function pageUrlFromHtml(html, currentUrl, source) {
        if (typeof DOMParser === 'undefined') return '';
        var doc;
        try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); }
        catch (e) { return ''; }
        if (!doc || !doc.querySelectorAll) return '';

        var anchors = doc.querySelectorAll('a[href]');
        var candidates = [];
        for (var i = 0; i < anchors.length; i++) {
            var a = anchors[i];
            if (excludedContext(a) && !/(pagination|pager|pages|navigation)/i.test(String(a.className || '') + ' ' + String((a.parentElement && a.parentElement.className) || ''))) continue;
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
            try {
                var c = new URL(candidate), cur = new URL(currentUrl);
                if (c.hostname.toLowerCase().replace(/^www\./, '') !== cur.hostname.toLowerCase().replace(/^www\./, '')) continue;
            } catch (e) {}
            candidates.push(candidate);
        }

        if (candidates.length) return candidates[0];

        var pager = doc.querySelector('.pagination, .navigation, .pages, .page-nav, .paginator, .nav-links');
        if (pager) {
            var pageLinks = pager.querySelectorAll('a[href]');
            var currentNumber = 1;
            var currentMatch = String(currentUrl).match(/[?&]p=(\d+)/i) || String(currentUrl).match(/\/page\/(\d+)/i);
            if (currentMatch) currentNumber = parseInt(currentMatch[1], 10) + (/[?&]p=/i.test(currentUrl) ? 1 : 0);
            for (var j = 0; j < pageLinks.length; j++) {
                var label = htmlText(pageLinks[j].textContent || '');
                if (parseInt(label, 10) === currentNumber + 1) {
                    return resolveUrl(pageLinks[j].getAttribute('href'), currentUrl);
                }
            }
        }

        if (source && source.id === 'tizam') {
            try {
                var current = new URL(currentUrl);
                if ((current.pathname === '/' || current.pathname === '') && !current.search) {
                    for (var k = 0; k < anchors.length; k++) {
                        var text2 = htmlText(anchors[k].textContent || '');
                        var href2 = anchors[k].getAttribute('href') || '';
                        if (/все ролики|порно ролики/i.test(text2) || /^\/porn\/?$/i.test(href2)) {
                            return resolveUrl(href2, currentUrl);
                        }
                    }
                    return resolveUrl('/porn/', currentUrl);
                }
            } catch (e) {}
        }
        return '';
    }

    function rememberInitialPage(source, url, body, items, mode, base, groupTitle) {
        var seen = Object.create(null);
        (items || []).forEach(function (item) { addCardSeen(seen, item, source); });
        var firstNextUrl = pageUrlFromHtml(body, url, source);
        var firstSeen = Object.create(null);
        Object.keys(seen).forEach(function (key) { firstSeen[key] = true; });
        catalogPaging[source.id] = {
            source: source,
            base: base,
            mode: mode,
            groupTitle: groupTitle || '',
            page: 1,
            currentUrl: url,
            nextUrl: firstNextUrl,
            firstUrl: url,
            firstNextUrl: firstNextUrl,
            seen: seen,
            firstSeen: firstSeen,
            stopped: false,
            _skipDepth: 0
        };
    }

    function categoryResponse(source, page, items, hasNext, groupTitle) {
        var label = groupTitle || (page > 1 ? 'продолжение' : 'главная');
        return {
            results: items || [],
            page: page,
            total_pages: hasNext ? 999 : page,
            title: source.name + ' · ' + label,
            line_type: 'movie',
            category: source.id,
            source: source.id,
            cardClass: function (element) { return new VideoCard(element); }
        };
    }

    function requestNextCatalogPage(source, pageNumber, onSuccess, onError) {
        var state = catalogPaging[source.id];
        if (!state || !state.nextUrl || state.stopped) {
            onSuccess(categoryResponse(source, pageNumber, [], false, state && state.groupTitle));
            return;
        }

        var url = state.nextUrl;
        var modes = getModes(source).slice(0, 3);
        if (state.mode && modes.indexOf(state.mode) > 0) {
            modes = [state.mode].concat(modes.filter(function (mode) { return mode !== state.mode; }));
        }
        var modeIndex = 0;
        var errors = [];

        function tryMode() {
            if (modeIndex >= modes.length) {
                onError(errors.join(' | ') || 'Не удалось загрузить следующую страницу');
                return;
            }
            var mode = modes[modeIndex++];
            requestSingle(url, mode, function (body) {
                var problem = classifyBody(body);
                if (problem) {
                    errors.push(mode + ': ' + problem);
                    tryMode();
                    return;
                }

                var items = parseCards(body, source, url);
                var unique = [];
                for (var i = 0; i < items.length; i++) {
                    if (addCardSeen(state.seen, items[i], source)) unique.push(items[i]);
                }
                var nextUrl = pageUrlFromHtml(body, url, source);
                state.currentUrl = url;
                state.nextUrl = nextUrl;
                state.page = pageNumber;
                state.mode = mode;
                if (!nextUrl) state.stopped = true;

                state._skipDepth = state._skipDepth || 0;
                if (!unique.length && nextUrl && state._skipDepth < MAX_AUTO_SKIP_PAGES) {
                    state._skipDepth++;
                    requestNextCatalogPage(source, pageNumber, onSuccess, onError);
                    return;
                }
                state._skipDepth = 0;
                onSuccess(categoryResponse(source, pageNumber, unique, !!nextUrl, state.groupTitle));
            }, function (error) {
                errors.push(mode + ': ' + error);
                tryMode();
            }, REQUEST_TIMEOUT);
        }
        tryMode();
    }

    /* ------------------------------- VIDEO ------------------------------- */

    function findStreams(html, pageUrl) {
        var streams = [];
        var quality = {};
        var seen = {};
        var textValue = String(html || '').replace(/\\\//g, '/');

        function add(raw, label) {
            var value = decode(String(raw || '').replace(/[\\"'<>),;]+$/g, '').trim());
            var url = resolveUrl(value, pageUrl);
            if (!url || !/^https?:\/\//i.test(url)) return;
            if (!/\.(?:m3u8|mp4|m4v|mpd)(?:[?#]|$)/i.test(url)) return;
            if (!seen[url]) {
                seen[url] = true;
                streams.push(url);
            }
            if (label) quality[String(label).replace(/p$/i, '') + 'p'] = url;
        }

        var patterns = [
            /(?:file|src|videoUrl|video_url|url|hls|mp4)\s*[:=]\s*["']([^"']+)["']/gi,
            /setVideoUrl\w*\s*\(\s*["']([^"']+)["']/gi,
            /(?:video_url|videoUrl|mediaUrl|contentUrl)\s*[:=]\s*["']([^"']+)["']/gi
        ];
        patterns.forEach(function (re) {
            var match;
            while ((match = re.exec(textValue))) add(match[1]);
        });

        var labelFirst = /label\s*:\s*["'](\d{3,4}p)["'][^}]{0,800}?(?:file|src|videoUrl|url)\s*:\s*["']([^"']+)["']/gi;
        var m;
        while ((m = labelFirst.exec(textValue))) add(m[2], m[1]);

        var fileFirst = /(?:file|src|videoUrl|url)\s*[:=]\s*["']([^"']+)["'][^}]{0,900}?(?:label|quality|height)\s*[:=]\s*["']?(\d{3,4})(?:p)?["']?/gi;
        while ((m = fileFirst.exec(textValue))) add(m[1], m[2]);

        var rawRe = /https?:\\?\/?\\?\/?[^\s"'<>\\]+?\.(?:m3u8|mp4|m4v|mpd)(?:\?[^\s"'<>\\]*)?/gi;
        while ((m = rawRe.exec(textValue))) add(m[0]);

        var iframeMatch = textValue.match(/<iframe\b[^>]*src=["']([^"']+)["']/i);
        var iframe = iframeMatch ? resolveUrl(iframeMatch[1], pageUrl) : '';

        return { streams: streams, quality: quality, iframe: iframe };
    }

    function pickStream(found) {
        if (!found) return null;
        var keys = Object.keys(found.quality || {});
        if (keys.length) {
            keys.sort(function (a, b) { return parseInt(b, 10) - parseInt(a, 10); });
            return { url: found.quality[keys[0]], quality: found.quality };
        }
        if (found.streams && found.streams.length) {
            found.streams.sort(function (a, b) {
                var qa = parseInt((a.match(/(\d{3,4})p/i) || [0, 0])[1] || 0, 10);
                var qb = parseInt((b.match(/(\d{3,4})p/i) || [0, 0])[1] || 0, 10);
                return qb - qa;
            });
            return { url: found.streams[0] };
        }
        return null;
    }

    var Api = {
        category: function (params, onComplete, onError) {
            params = params || {};
            var source = getSource(params.source);
            var page = Math.max(1, parseInt(params.page || 1, 10));
            if (page > 1) {
                requestNextCatalogPage(source, page, onComplete, onError);
                return;
            }
            requestHomepage(source, function (items) {
                var state = catalogPaging[source.id];
                onComplete(categoryResponse(source, 1, items, !!(state && state.nextUrl), params.groupTitle || ''));
            }, onError, {
                url: params.groupUrl || '',
                groupTitle: params.groupTitle || ''
            });
        },

        video: function (item, callback) {
            if (!item || !item.page) return callback(null);
            var source = getSource(item.source);
            requestPageText(item.page, source, function (html) {
                var found = findStreams(html, item.page);
                var stream = pickStream(found);
                if (stream) return callback(stream);

                if (!found.iframe) return callback(null);
                requestPageText(found.iframe, source, function (embedHtml) {
                    callback(pickStream(findStreams(embedHtml, found.iframe)));
                }, function () { callback(null); }, { timeout: REQUEST_TIMEOUT });
            }, function (error) {
                log('video page failed:', item.page, error);
                callback(null);
            }, { noCache: true });
        }
    };

    /* -------------------------------- CARDS -------------------------------- */

    function VideoCard(data) {
        this.data = data;
        this.item = null;
        this.$item = null;
        this.img = null;

        this.create = function () {
            this.$item = $(Lampa.Template.js('lampa_adult_card'));
            this.item = this.$item && this.$item[0];
            if (!this.item) return;

            this.img = this.$item.find('.card__img')[0];
            this.$item.find('.card__title').text(data.title || 'Видео');
            this.$item.find('.adult-card__meta').text(data.sourceName || data.source || 'VIDEO');
            if (data.duration) this.$item.find('.adult-card__duration').text(data.duration).show();

            var self = this;
            this.$item.on('hover:focus', function () {
                if (self.onFocus) self.onFocus(self.item, data);
            });
            this.$item.on('hover:enter', function () {
                if (self.onEnter) self.onEnter(self.item, data);
            });
            this.item.addEventListener('visible', this.visible.bind(this));
            this.img.onerror = function () {
                if (self.img) self.img.src = './img/img_broken.svg';
            };
        };

        this.visible = function () {
            if (this.img) this.img.src = data.poster || './img/img_broken.svg';
            if (this.onVisible) this.onVisible(this.item, data);
        };

        this.destroy = function () {
            if (this.$item) this.$item.off().remove();
            if (this.img) {
                this.img.onload = null;
                this.img.onerror = null;
                this.img.src = '';
            }
            this.item = this.$item = this.img = null;
        };

        this.render = function (js) { return js ? this.item : this.$item; };
    }

    function playVideo(element) {
        if (!element) return;
        Lampa.Loading.start();
        Api.video(element, function (stream) {
            Lampa.Loading.stop();
            Lampa.Controller.toggle('content');

            if (!stream || !stream.url) {
                Lampa.Noty.show('Каталог открылся, но прямая ссылка на видео не найдена. Возможно, плеер сайта изменился.');
                return;
            }

            var playerData = { title: element.title || 'Видео', url: stream.url };
            if (stream.quality && Object.keys(stream.quality).length > 1) playerData.quality = stream.quality;
            log('play:', playerData.url);
            Lampa.Player.play(playerData);
        });
    }

    /* ---------------------------- LAMPA SCREEN ---------------------------- */

    function component_category(object) {
        if (typeof Lampa.InteractionCategory !== 'function') {
            return {
                create: function () {
                    Lampa.Noty.show('В этой сборке Lampa нет InteractionCategory.');
                    return $('<div class="empty">Каталог недоступен</div>');
                },
                render: function () { return $('<div></div>'); },
                destroy: function () {}
            };
        }

        var component = new Lampa.InteractionCategory(object);
        component.create = function () {
            var self = this;
            if (this.activity && this.activity.loader) this.activity.loader(true);
            Api.category(object, function (data) {
                if (self.activity && self.activity.loader) self.activity.loader(false);
                self.build(data);
                try { self.render().find('.category-full').addClass('lampa-adult-grid'); } catch (e) {}
            }, function (error) {
                if (self.activity && self.activity.loader) self.activity.loader(false);
                if (self.empty) self.empty();
                log('catalog error:', error);
                Lampa.Noty.show(String(error || 'Не удалось загрузить страницу').slice(0, 210));
            });
        };

        component.nextPageReuest = function (params, resolve, reject) {
            params = params || object || {};
            if (!params.source && object && object.source) params.source = object.source;
            if (!params.groupUrl && object && object.groupUrl) params.groupUrl = object.groupUrl;
            if (!params.groupTitle && object && object.groupTitle) params.groupTitle = object.groupTitle;
            Api.category(params, function (data) { resolve.call(component, data); }, function (error) { reject.call(component, error); });
        };

        component.cardRender = function (params, element, card) {
            card.onMenu = false;
            card.onEnter = function () { playVideo(element); };
        };
        return component;
    }

    /* -------------------------------- MENU -------------------------------- */

    function restoreController() {
        try { Lampa.Controller.toggle('content'); } catch (e) {}
    }

    function showSelect(title, items, callback) {
        Lampa.Select.show({
            title: title,
            items: items,
            onSelect: callback,
            onBack: restoreController
        });
    }

    function openCatalog(sourceId, group) {
        var source = getSource(sourceId);
        var grp = group || null;
        Lampa.Activity.push({
            url: (grp && grp.url) || source.id,
            title: 'Lampa Adult · ' + source.name + (grp && grp.title ? ' · ' + grp.title : ''),
            component: 'lampa_adult_category',
            page: 1,
            source: source.id,
            groupUrl: grp ? grp.url : '',
            groupTitle: grp ? grp.title : ''
        });
    }

    function showGroupsSelect(sourceId, forceRefresh) {
        var source = getSource(sourceId);
        if (Lampa.Loading && Lampa.Loading.start) Lampa.Loading.start();

        loadSourceGroups(source, function (groups) {
            if (Lampa.Loading && Lampa.Loading.stop) Lampa.Loading.stop();
            var items = [
                {
                    title: 'Главная страница (все видео)',
                    subtitle: 'Стартовая лента ' + source.name,
                    group: null
                }
            ];

            groups.forEach(function (g) {
                items.push({
                    title: g.title,
                    subtitle: g.url,
                    group: g
                });
            });

            items.push({
                title: 'Обновить список групп с сайта',
                subtitle: 'Быстрый пересчёт разделов ' + source.name,
                action: 'refresh'
            });

            showSelect(source.name + ' · группы (' + groups.length + ')', items, function (item) {
                Lampa.Select.close();
                if (item.action === 'refresh') {
                    setTimeout(function () { showGroupsSelect(source.id, true); }, 100);
                    return;
                }
                setTimeout(function () { openCatalog(source.id, item.group); }, 100);
            });
        }, !!forceRefresh);
    }

    function showSourceSelect() {
        var current = getSource();
        showSelect('Lampa Adult · источник', SOURCES.map(function (source) {
            var cachedGroups = getCachedGroups(source.id);
            return {
                title: source.name,
                subtitle: 'Зеркало: ' + (getMirrorsInOrder(source)[0] || '—') +
                    (cachedGroups && cachedGroups.length ? ' · групп: ' + cachedGroups.length : ' · авто-группы'),
                selected: source.id === current.id,
                source: source.id
            };
        }), function (item) {
            storageSet(STORAGE_SOURCE, item.source);
            Lampa.Select.close();
            setTimeout(function () { openCatalog(item.source, null); }, 100);
        });
    }

    function showModeSelect() {
        var current = storageGet(STORAGE_MODE, 'auto');
        var modes = [
            { title: 'Авто: перебор доступных способов', value: 'auto' },
            { title: 'Напрямую', value: 'direct' },
            { title: 'CodeTabs', value: 'codetabs' },
            { title: 'AllOrigins', value: 'allorigins' },
            { title: 'CorsProxy', value: 'corsproxy' },
            { title: 'cors.dev', value: 'cors' }
        ];
        showSelect('Lampa Adult · соединение', modes.map(function (item) {
            return { title: (item.value === current ? '• ' : '') + item.title, value: item.value };
        }), function (item) {
            storageSet(STORAGE_MODE, item.value);
            Lampa.Select.close();
            Lampa.Noty.show('Режим соединения: ' + item.value);
            setTimeout(showRootMenu, 100);
        });
    }

    function showRootMenu() {
        var source = getSource();
        var mode = storageGet(STORAGE_MODE, 'auto');
        showSelect('Lampa Adult · ' + VERSION, [
            { title: 'Открыть главную · ' + source.name, action: 'open' },
            { title: 'Группы сайта · ' + source.name, action: 'groups' },
            { title: 'Источник: ' + source.name, action: 'source' },
            { title: 'Режим соединения: ' + mode, action: 'mode' },
            { title: 'Обновить каталог источников', action: 'refresh_manifest' },
            { title: 'Проверить все источники', action: 'diagnostics' }
        ], function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                if (item.action === 'open') openCatalog(source.id, null);
                else if (item.action === 'groups') showGroupsSelect(source.id, false);
                else if (item.action === 'source') showSourceSelect();
                else if (item.action === 'mode') showModeSelect();
                else if (item.action === 'refresh_manifest') {
                    storageSet(MANIFEST_CACHE_KEY, null);
                    Lampa.Noty.show('Кэш манифеста сброшен — обновится при перезапуске');
                    setTimeout(showRootMenu, 100);
                } else if (item.action === 'diagnostics') runDiagnostics();
            }, 100);
        });
    }

    /* ----------------------------- DIAGNOSTICS ----------------------------- */

    function createDiagnosticsProgress() {
        var root = document.createElement('div');
        root.id = 'lampa-adult-progress';
        root.style.cssText = [
            'position:fixed',
            'z-index:2147483000',
            'left:50%',
            'top:50%',
            'transform:translate(-50%,-50%)',
            'width:760px',
            'max-width:88vw',
            'box-sizing:border-box',
            'padding:24px 28px',
            'border-radius:14px',
            'background:rgba(22,24,29,.97)',
            'border:1px solid rgba(255,255,255,.16)',
            'box-shadow:0 12px 50px rgba(0,0,0,.65)',
            'color:#fff',
            'font-family:Arial,sans-serif',
            'pointer-events:none'
        ].join(';');

        function node(tag, css, value) {
            var element = document.createElement(tag);
            if (css) element.style.cssText = css;
            if (value !== undefined) element.textContent = value;
            return element;
        }

        var heading = node('div', 'display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:16px');
        var headingTitle = node('div', 'font-size:23px;font-weight:700;letter-spacing:.3px', 'ПРОВЕРКА ИСТОЧНИКОВ');
        var counter = node('div', 'font-size:23px;font-weight:700;white-space:nowrap', '0 / ' + SOURCES.length);
        heading.appendChild(headingTitle);
        heading.appendChild(counter);

        var track = node('div', 'height:13px;border-radius:20px;overflow:hidden;background:rgba(255,255,255,.15);margin-bottom:13px');
        var fill = node('div', 'height:100%;width:0%;border-radius:20px;background:#48b879;transition:width .2s ease');
        track.appendChild(fill);

        var remaining = node('div', 'font-size:17px;opacity:.82;margin-bottom:19px', 'Выполнено: 0 · Осталось: ' + SOURCES.length);
        var active = node('div', 'font-size:21px;font-weight:700;margin-bottom:8px', 'Подготовка проверки…');
        var attempt = node('div', 'font-size:16px;opacity:.9;margin-bottom:8px', 'Ожидание первого запроса');
        var route = node('div', 'font-size:14px;opacity:.68;overflow-wrap:anywhere;line-height:1.35', '');
        var hint = node('div', 'font-size:13px;opacity:.48;margin-top:18px', 'Проверяются главные страницы и наличие карточек. Лимит на попытку: 8 сек.');

        root.appendChild(heading);
        root.appendChild(track);
        root.appendChild(remaining);
        root.appendChild(active);
        root.appendChild(attempt);
        root.appendChild(route);
        root.appendChild(hint);
        document.body.appendChild(root);

        return {
            update: function (data) {
                var total = data.total || SOURCES.length;
                var completed = Math.min(data.completed || 0, total);
                var fraction = completed / total;
                if (data.attempt && data.attemptTotal) {
                    fraction = (completed + data.attempt / data.attemptTotal) / total;
                }
                fraction = Math.max(0, Math.min(1, fraction));
                counter.textContent = completed + ' / ' + total;
                fill.style.width = Math.round(fraction * 100) + '%';
                remaining.textContent = 'Выполнено: ' + completed + ' · Осталось: ' + Math.max(0, total - completed);
                if (data.source) active.textContent = 'Сейчас проверяется: ' + data.source;
                if (data.attempt && data.attemptTotal) {
                    attempt.textContent = 'Попытка ' + data.attempt + ' из ' + data.attemptTotal + ' · способ: ' + (data.mode || '—');
                } else if (data.status) {
                    attempt.textContent = data.status;
                }
                route.textContent = data.base ? 'Зеркало: ' + data.base : '';
            },
            finish: function () {
                counter.textContent = SOURCES.length + ' / ' + SOURCES.length;
                fill.style.width = '100%';
                remaining.textContent = 'Выполнено: ' + SOURCES.length + ' · Осталось: 0';
                active.textContent = 'Проверка завершена';
                attempt.textContent = 'Подготовка итогов…';
                route.textContent = '';
            },
            remove: function () {
                if (root && root.parentNode) root.parentNode.removeChild(root);
            }
        };
    }

    function runDiagnostics() {
        var results = [];
        var firstCard = null;
        var currentIndex = 0;
        var completedSources = 0;
        var totalSources = SOURCES.length;
        var progress = createDiagnosticsProgress();

        function nextSource() {
            if (currentIndex >= totalSources) {
                progress.finish();
                setTimeout(function () {
                    progress.remove();
                    showDiagnosticResults(results, firstCard);
                }, 650);
                return;
            }

            var source = SOURCES[currentIndex++];
            progress.update({
                completed: completedSources,
                total: totalSources,
                source: source.name,
                status: 'Подготовка сетевых проверок…'
            });

            requestHomepage(source, function (items, base, mode, attempts) {
                if (!firstCard && items.length) firstCard = items[0];
                var grpCount = (getCachedGroups(source.id) || []).length;
                results.push({
                    title: source.name + ': ' + items.length + ' карточек · групп ' + grpCount + ' · режим ' + mode,
                    detail: 'Зеркало: ' + base + ' · последний успешный режим: ' + storageGet(STORAGE_LAST_MODE + source.id, '—') + ' · ' + attempts.join(' | ')
                });
                completedSources++;
                progress.update({
                    completed: completedSources,
                    total: totalSources,
                    source: source.name,
                    status: 'Источник проверен: найдено ' + items.length + ' карточек'
                });
                nextSource();
            }, function (error) {
                results.push({
                    title: source.name + ': карточки не найдены · последний режим: ' + storageGet(STORAGE_LAST_MODE + source.id, 'нет'),
                    detail: 'Зеркало: ' + getMirrorsInOrder(source)[0] + ' · ' + error
                });
                completedSources++;
                progress.update({
                    completed: completedSources,
                    total: totalSources,
                    source: source.name,
                    status: 'Источник проверен: карточки не найдены'
                });
                nextSource();
            }, {
                noCache: true,
                isDiagnostics: true,
                timeout: REQUEST_TIMEOUT,
                onProgress: function (info) {
                    progress.update({
                        completed: completedSources,
                        total: totalSources,
                        source: info.source.name,
                        base: info.base,
                        mode: info.mode,
                        attempt: info.attempt,
                        attemptTotal: info.attemptTotal
                    });
                }
            });
        }

        nextSource();
    }

    function showDiagnosticResults(results, firstCard) {
        var items = results.map(function (result) {
            return { title: result.title, subtitle: result.detail };
        });

        items.push({ title: 'Последний успешный режим хранится отдельно для каждого сайта' });
        if (firstCard) {
            items.push({ title: 'Проверить первое найденное видео', action: 'play', card: firstCard });
        }
        items.push({ title: 'Повторить диагностику', action: 'retry' });

        showSelect('Lampa Adult · диагностика ' + VERSION, items, function (item) {
            if (item.action === 'play' && item.card) playVideo(item.card);
            else if (item.action === 'retry') runDiagnostics();
        });
    }

    /* -------------------------------- STYLES -------------------------------- */

    function injectStyles() {
        if (document.getElementById('lampa-adult-v0623-css')) return;
        var css = ''
            + '.category-full.lampa-adult-grid{display:grid !important;grid-template-columns:repeat(5,minmax(0,1fr)) !important;gap:.8em !important;padding:1em !important;align-items:start !important;}'
            + '.lampa-adult-grid .adult-card{width:100% !important;max-width:100% !important;margin:0 !important;flex:none !important;}'
            + '.adult-card .card__view{position:relative !important;width:100% !important;padding-bottom:56.25% !important;height:0 !important;overflow:hidden !important;border-radius:.45em !important;background:#1d1d1d !important;}'
            + '.adult-card .card__img{position:absolute !important;top:0 !important;left:0 !important;width:100% !important;height:100% !important;object-fit:cover !important;}'
            + '.adult-card .card__title{margin-top:.35em !important;font-size:.8em !important;line-height:1.2 !important;max-height:2.4em !important;overflow:hidden !important;white-space:normal !important;}'
            + '.adult-card__meta{position:absolute;left:.35em;top:.35em;padding:.1em .4em;border-radius:.25em;background:rgba(0,0,0,.72);color:#fff;font-size:.62em;z-index:2;}'
            + '.adult-card__duration{position:absolute;right:.35em;bottom:.35em;padding:.1em .4em;border-radius:.25em;background:rgba(0,0,0,.78);color:#fff;font-size:.65em;z-index:2;}'
            + '@media(max-width:1199px){.category-full.lampa-adult-grid{grid-template-columns:repeat(3,minmax(0,1fr)) !important;}}'
            + '@media(max-width:767px){.category-full.lampa-adult-grid{grid-template-columns:repeat(2,minmax(0,1fr)) !important;}}';
        var style = document.createElement('style');
        style.id = 'lampa-adult-v0623-css';
        style.textContent = css;
        document.head.appendChild(style);
    }

    /* ------------------------------- REGISTER ------------------------------- */

    function startPlugin() {
        if (Lampa.Component && Lampa.Component.add &&
            (!Lampa.Component.get || !Lampa.Component.get('lampa_adult_category'))) {
            Lampa.Component.add('lampa_adult_category', component_category);
        }

        Lampa.Template.add('lampa_adult_card',
            '<div class="card selector layer--visible layer--render adult-card">' +
                '<div class="card__view">' +
                    '<img src="./img/img_load.svg" class="card__img">' +
                    '<div class="adult-card__meta"></div>' +
                    '<div class="adult-card__duration" style="display:none"></div>' +
                '</div>' +
                '<div class="card__title"></div>' +
            '</div>'
        );

        injectStyles();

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
        else Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') addMenu();
        });

        log('loaded', VERSION, 'sources:', SOURCES.length);
    }

    function bootstrap() {
        loadManifest(function () {
            if (window.appready) startPlugin();
            else Lampa.Listener.follow('app', function (event) {
                if (event.type === 'ready') startPlugin();
            });
        });
    }

    if (!window.Lampa) return;
    bootstrap();
})();
