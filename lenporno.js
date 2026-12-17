/**
 * Lampa Adult v0.6.3
 *
 * Изменения в 0.6.3:
 *   - Убрана зависимость от Cloudflare Worker для Telegram.
 *   - Telegram-канал загружается через публичное веб-превью (t.me/s/канал)
 *     с использованием стандартных CORS-прокси.
 *   - Добавлен парсер parseTelegramWeb для разбора ленты сообщений.
 *   - Имя канала хранится в Lampa.Storage и меняется через меню.
 *   - Диагностика корректно распознаёт статус RESTRICTED.
 */
(function () {
    'use strict';

    var VERSION = '0.6.3';
    var TELEGRAM_DEFAULT_CHANNEL = 'butdaaady'; // канал по умолчанию (без @)
    var READY_KEY = 'plugin_lampa_adult_v063_ready';
    if (window[READY_KEY]) return;
    window[READY_KEY] = true;

    var DEBUG = true;
    var CACHE_TTL = 3 * 60 * 1000;
    var REQUEST_TIMEOUT = 20000;
    var MAX_ITEMS = 72;
    var MAX_DIAG_ATTEMPTS = 20;

    var STORAGE_SOURCE = 'lampa_adult_v060_source';
    var STORAGE_MODE = 'lampa_adult_v060_network_mode';
    var STORAGE_ACTIVE_MIRROR = 'lampa_adult_v060_active_mirror_';
    var STORAGE_LAST_MODE = 'lampa_adult_v060_last_mode_';
    var STORAGE_TG_CHANNEL = 'lampa_adult_v063_tg_channel';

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
            mirrors: ['https://my.lenporno.live', 'https://lenporno.live']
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
            name: 'Telegram · канал',
            experimental: false,
            preferProxy: true,
            mirrors: [] // зеркала формируются динамически из имени канала
        }
    ];

    var cache = {};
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

    function getTelegramChannel() {
        var ch = storageGet(STORAGE_TG_CHANNEL, TELEGRAM_DEFAULT_CHANNEL);
        ch = String(ch || '')
            .replace(/^@+/, '')
            .replace(/^https?:\/\/(www\.)?t\.me\/s\//i, '')
            .replace(/^https?:\/\/(www\.)?t\.me\//i, '')
            .replace(/[?#].*$/, '')
            .replace(/\/+$/, '')
            .trim();
        return ch || TELEGRAM_DEFAULT_CHANNEL;
    }

    function setTelegramChannel(raw) {
        var cleaned = String(raw || '')
            .replace(/^@+/, '')
            .replace(/^https?:\/\/(www\.)?t\.me\/s\//i, '')
            .replace(/^https?:\/\/(www\.)?t\.me\//i, '')
            .replace(/[?#].*$/, '')
            .replace(/\/+$/, '')
            .trim();
        if (!cleaned) return '';
        storageSet(STORAGE_TG_CHANNEL, cleaned);
        delete cache['home:telegram'];
        return cleaned;
    }

    function getSource(id) {
        var wanted = id || storageGet(STORAGE_SOURCE, 'lenporno');
        for (var i = 0; i < SOURCES.length; i++) {
            if (SOURCES[i].id === wanted) {
                if (SOURCES[i].id === 'telegram') {
                    var ch = getTelegramChannel();
                    return {
                        id: 'telegram',
                        name: 'Telegram · @' + ch,
                        channel: ch,
                        experimental: false,
                        preferProxy: true,
                        mirrors: ['https://t.me/s/' + ch]
                    };
                }
                return SOURCES[i];
            }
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
        try { if (typeof URL !== 'undefined') return new URL(value, baseUrl).href; } catch (e) {}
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

    function isTelegramRestricted(body) {
        var value = String(body || '').toLowerCase();
        return /if you have telegram|open channel in telegram|this channel is not available|this channel is unavailable|контент недоступен|канал недоступен/.test(value);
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

    function normalizeMode(mode) { return PROXIES[mode] ? mode : 'direct'; }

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

    function buildRequestUrl(url, mode) { return PROXIES[mode] ? PROXIES[mode](url) : url; }

    function getMirrorsInOrder(source) {
        var list = (source.mirrors || []).slice();
        var saved = storageGet(STORAGE_ACTIVE_MIRROR + source.id, '');
        var index = list.indexOf(saved);
        if (index > 0) { list.splice(index, 1); list.unshift(saved); }
        return list;
    }

    function setWorkingRoute(source, base, mode) {
        storageSet(STORAGE_ACTIVE_MIRROR + source.id, base);
        storageSet(STORAGE_LAST_MODE + source.id, mode);
    }

    function getCache(key) {
        var item = cache[key];
        if (!item) return null;
        if (Date.now() - item.time > CACHE_TTL) { delete cache[key]; return null; }
        return item.data;
    }

    function setCache(key, data) { cache[key] = { time: Date.now(), data: data }; }

    function rememberInitialPage(source, url, html, cards, mode, base) {
        var seen = Object.create(null);
        (cards || []).forEach(function (c) {
            if (c && c.page) seen[c.page] = true;
        });
        catalogPaging[source.id] = {
            firstUrl: url,
            currentUrl: url,
            firstNextUrl: '',
            nextUrl: '',
            page: 1,
            stopped: true,
            mode: mode,
            base: base,
            seen: seen,
            firstSeen: Object.assign({}, seen)
        };
    }

    /* ------------------------------ NETWORK ------------------------------ */

    function formatNetworkError(req, xhr, exception) {
        var status = xhr && xhr.status ? 'HTTP ' + xhr.status : '';
        var detail = '';
        try { detail = req && req.errorDecode ? req.errorDecode(xhr, exception) : ''; } catch (e) {}
        return [status, detail, exception].filter(Boolean).join(' / ') || 'сетевая ошибка';
    }

    function requestSingle(url, mode, onSuccess, onError, timeout) {
        if (!RequestClass) { onError('Lampa.Reguest / Lampa.Network не найден'); return; }
        var req = new RequestClass();
        var method = req.native || req.quiet || req.silent;
        if (typeof method !== 'function') { onError('В Reguest не найден метод native/quiet/silent'); return; }
        var finished = false;
        function success(data) {
            if (finished) return; finished = true;
            onSuccess(String(data === undefined || data === null ? '' : data));
        }
        function failure(xhr, exception) {
            if (finished) return; finished = true;
            onError(formatNetworkError(req, xhr, exception));
        }
        try {
            method.call(req, buildRequestUrl(url, mode), success, failure, false, {
                dataType: 'text', timeout: timeout || REQUEST_TIMEOUT
            });
        } catch (error) {
            if (!finished) { finished = true; onError(error && error.message ? error.message : String(error)); }
        }
    }

    function formatSeconds(seconds) {
        seconds = Math.max(0, parseInt(seconds || 0, 10));
        if (!seconds) return '';
        var minutes = Math.floor(seconds / 60);
        var rest = seconds % 60;
        return minutes + ':' + (rest < 10 ? '0' : '') + rest;
    }

    /* ---------------------------- HOMEPAGE ---------------------------- */

    function requestHomepage(source, onSuccess, onError, options) {
        options = options || {};
        var cacheKey = 'home:' + source.id;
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
        if (!mirrors.length) {
            onError(source.name + ': не указаны зеркала (для Telegram задайте имя канала в настройках)');
            return;
        }

        var modes = getModes(source);
        var plan = [];
        mirrors.forEach(function (base) {
            modes.forEach(function (mode) {
                plan.push({ base: base, mode: mode, url: base.replace(/\/$/, '') + '/' });
            });
        });

        var attempts = [];
        var index = 0;
        var attemptTotal = Math.min(plan.length, MAX_DIAG_ATTEMPTS);

        function next() {
            if (index >= plan.length || index >= MAX_DIAG_ATTEMPTS) {
                onError(formatAttempts(source, attempts));
                return;
            }
            var current = plan[index++];
            if (typeof options.onProgress === 'function') {
                options.onProgress({
                    source: source, base: current.base, mode: current.mode,
                    attempt: index, attemptTotal: attemptTotal
                });
            }
            requestSingle(current.url, current.mode, function (body) {
                if (source.id === 'telegram' && isTelegramRestricted(body)) {
                    attempts.push(current.base + ' [' + current.mode + ']: канал ограничен Telegram (RESTRICTED). Откройте его в приложении Telegram.');
                    while (index < plan.length && plan[index].base === current.base) index++;
                    next();
                    return;
                }
                var problem = classifyBody(body);
                if (problem) {
                    attempts.push(current.base + ' [' + current.mode + ']: ' + problem + preview(body, 95));
                    next();
                    return;
                }
                var cards = parseCards(body, source, current.base);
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
                rememberInitialPage(source, current.url, body, cards, current.mode, current.base);
                if (!options.noCache) setCache(cacheKey, { items: cards, base: current.base, mode: current.mode });
                attempts.push(current.base + ' [' + current.mode + ']: найдено карточек ' + cards.length);
                log('homepage ok:', source.id, current.base, current.mode, cards.length);
                onSuccess(cards, current.base, current.mode, attempts);
            }, function (error) {
                attempts.push(current.base + ' [' + current.mode + ']: ' + error);
                next();
            }, options.timeout || REQUEST_TIMEOUT);
        }
        next();
    }

    function formatAttempts(source, attempts) {
        var lines = attempts.slice(-8);
        return source.name + ': видео не найдены. ' + (lines.length ? lines.join(' | ') : 'нет ответа');
    }

    function requestPageText(url, source, onSuccess, onError, options) {
        options = options || {};
        var modes = getModes(source);
        var attempts = [];
        var index = 0;
        function next() {
            if (index >= modes.length) { onError(attempts.join(' | ') || 'нет ответа'); return; }
            var mode = modes[index++];
            requestSingle(url, mode, function (body) {
                var problem = classifyBody(body);
                if (problem) { attempts.push(mode + ': ' + problem + ' ' + preview(body, 70)); next(); return; }
                onSuccess(body, mode);
            }, function (error) { attempts.push(mode + ': ' + error); next(); }, options.timeout || REQUEST_TIMEOUT);
        }
        next();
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

        var node = anchor;
        for (var i = 0; i < 4 && node && node.parentElement; i++) {
            node = node.parentElement;
            if (!excludedContext(node) && node.querySelector && node.querySelector('img')) return node;
        }
        return anchor;
    }

    function isValidVideoUrl(href, source) {
        if (!href || href === '#' || /^(javascript:|mailto:|tel:)/i.test(href)) return false;
        var resolved = resolveUrl(href, (source.mirrors && source.mirrors[0] || 'https://example.com') + '/');
        var path = resolved.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];

        if (source.id === 'pornhub') return /view_video\.php/i.test(resolved) && /[?&]viewkey=/i.test(resolved);
        if (source.id === 'eporner') return /\/video-[a-z0-9]+(?:\/|$)/i.test(path);
        if (source.id === 'hqporner') return /\/hdporn\/[^/?#]+\.html$/i.test(path) || /\/video\/[^/?#]+\.html$/i.test(path);
        if (source.id === 'xvideos') return /(?:^|\/)video(?:\.|)(?:[a-z0-9]{5,})(?:\/|$)/i.test(path);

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

    function normalizeCardUrl(url) {
        var value = String(url || '').split('#')[0];
        var q = value.indexOf('?');
        if (q < 0) return value.replace(/\/$/, '');
        var path = value.slice(0, q).replace(/\/$/, '');
        var params = value.slice(q + 1).split('&').filter(function (part) {
            if (!part) return false;
            var name = (part.split('=')[0] || '').replace(/\+/g, ' ');
            try { name = decodeURIComponent(name); } catch (e) {}
            name = name.toLowerCase();
            return !(/^utm_/.test(name) || /^(fbclid|gclid|dclid|yclid|mc_cid|mc_eid|_ga|_gl|ref|ref_src|source|igshid)$/.test(name));
        });
        return path + (params.length ? '?' + params.join('&') : '');
    }

    function parseTelegramWeb(html, source, base) {
        var items = [];
        var seen = {};
        var doc = null;

        if (typeof DOMParser !== 'undefined') {
            try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) {}
        }

        if (doc && doc.querySelectorAll) {
            var widgets = doc.querySelectorAll('.tgme_widget_message');
            for (var i = 0; i < widgets.length && items.length < MAX_ITEMS; i++) {
                var msg = widgets[i];
                var videos = msg.querySelectorAll('video');
                var videoEl = videos.length ? videos[0] : null;
                var streamUrl = '';

                if (videoEl) {
                    streamUrl = videoEl.getAttribute('src') || '';
                    if (!streamUrl) {
                        var srcEl = videoEl.querySelector('source[src]');
                        if (srcEl) streamUrl = srcEl.getAttribute('src') || '';
                    }
                }
                if (!streamUrl) {
                    var videoWrap = msg.querySelector('.tgme_widget_message_video_wrap, .tgme_widget_message_video');
                    if (videoWrap) {
                        var st = videoWrap.getAttribute('style') || '';
                        var m = st.match(/url\((['"]?)(.*?)\1\)/i);
                        if (m && /\.(?:mp4|webm|m3u8)/i.test(m[2])) streamUrl = m[2];
                    }
                }
                if (!streamUrl) continue;

                streamUrl = resolveUrl(streamUrl, base + '/');
                if (!streamUrl) continue;

                var postAttr = msg.getAttribute('data-post') || '';
                var linkEl = msg.querySelector('.tgme_widget_message_date[href], a.tgme_widget_message_date');
                var postUrl = linkEl ? resolveUrl(linkEl.getAttribute('href'), base + '/') : (postAttr ? 'https://t.me/' + postAttr : streamUrl);
                var dedupKey = postAttr || streamUrl;
                if (seen[dedupKey]) continue;

                var poster = '';
                if (videoEl) poster = videoEl.getAttribute('poster') || '';
                if (!poster) {
                    var thumbEl = msg.querySelector('.tgme_widget_message_video_thumb, .tgme_widget_message_photo_wrap');
                    if (thumbEl) {
                        var tStyle = thumbEl.getAttribute('style') || '';
                        var tm = tStyle.match(/url\((['"]?)(.*?)\1\)/i);
                        if (tm) poster = tm[2];
                    }
                }
                if (!poster) poster = imageFromElement(msg);
                poster = poster ? resolveUrl(poster, base + '/') : '';

                var textEl = msg.querySelector('.tgme_widget_message_text');
                var caption = textEl ? htmlText(textEl.innerHTML || textEl.textContent) : '';
                var title = caption ? caption.slice(0, 120) : ('Видео ' + (postAttr || ('#' + (items.length + 1))));

                var durEl = msg.querySelector('.tgme_widget_message_video_duration, .message_media_not_supported_label');
                var duration = durationFromText(durEl ? durEl.textContent : msg.textContent);

                seen[dedupKey] = true;
                items.push({
                    id: dedupKey,
                    page: postUrl,
                    url: streamUrl,
                    streamUrl: streamUrl,
                    title: title,
                    poster: poster,
                    img: poster,
                    duration: duration,
                    source: 'telegram',
                    sourceName: source.name
                });
            }
        }

        if (!items.length) {
            var reVideo = /<video\b[^>]*>[\s\S]*?<\/video>/gi;
            var vm;
            var idx = 0;
            while ((vm = reVideo.exec(String(html || ''))) && items.length < MAX_ITEMS) {
                idx++;
                var vblock = vm[0];
                var vsrc = attr(vblock, 'src');
                if (!vsrc) {
                    var sMatch = vblock.match(/<source\b[^>]*src=["']([^"']+)["']/i);
                    if (sMatch) vsrc = sMatch[1];
                }
                vsrc = resolveUrl(vsrc, base + '/');
                if (!vsrc || seen[vsrc]) continue;
                seen[vsrc] = true;
                var vposter = resolveUrl(attr(vblock, 'poster'), base + '/');
                items.push({
                    id: 'tg_v_' + idx + '_' + vsrc,
                    page: base,
                    url: vsrc,
                    streamUrl: vsrc,
                    title: 'Видео #' + idx,
                    poster: vposter,
                    img: vposter,
                    duration: '',
                    source: 'telegram',
                    sourceName: source.name
                });
            }
        }

        return items;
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

        var anchors = documentParsed.querySelectorAll('a[href]');
        var items = [];
        var seen = {};

        for (var i = 0; i < anchors.length && items.length < MAX_ITEMS; i++) {
            var anchor = anchors[i];
            var href = anchor.getAttribute('href') || '';
            if (!isValidVideoUrl(href, source)) continue;

            var page = resolveUrl(href, base + '/');
            var dedupKey = normalizeCardUrl(page);
            if (!dedupKey || seen[dedupKey]) continue;

            var root = cardRoot(anchor);
            var posterRaw = imageFromElement(anchor) || imageFromElement(root);
            var poster = posterRaw ? resolveUrl(posterRaw, base + '/') : '';
            var title = titleFromElement(anchor, root, posterRaw);
            var duration = durationFromText(root && root.textContent);

            seen[dedupKey] = true;
            items.push({
                id: page,
                page: page,
                url: page,
                title: title,
                poster: poster,
                img: poster,
                duration: duration,
                source: source.id,
                sourceName: source.name
            });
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
        if (source && source.id === 'telegram') {
            var tgItems = parseTelegramWeb(html, source, base);
            log('parsed telegram:', tgItems.length);
            return tgItems;
        }
        var items = parseCardsDom(html, source, base);
        if (items === null || !items.length) {
            var fallback = parseCardsRegex(html, source, base);
            if (fallback.length > (items || []).length) items = fallback;
        }
        log('parsed:', source.id, items.length);
        return items || [];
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
            if (!/\.(?:m3u8|mp4|m4v|webm|mpd)(?:[?#]|$)/i.test(url)) return;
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

        var rawRe = /https?:\\?\/?\\?\/?[^\s"'<>\\]+?\.(?:m3u8|mp4|m4v|webm|mpd)(?:\?[^\s"'<>\\]*)?/gi;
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
            var source = getSource(params.source);
            requestHomepage(source, function (items) {
                onComplete({
                    results: items,
                    total_pages: 1,
                    title: source.name + ' · главная',
                    line_type: 'movie',
                    category: source.id,
                    source: source.id,
                    cardClass: function (element) { return new VideoCard(element); }
                });
            }, onError);
        },

        video: function (item, callback) {
            if (!item) return callback(null);
            if (item.source === 'telegram' && (item.streamUrl || item.url)) {
                return callback({ url: item.streamUrl || item.url });
            }
            if (!item.page) return callback(null);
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
                Lampa.Noty.show(String(error || 'Не удалось загрузить главную страницу').slice(0, 210));
            });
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

    function openCatalog(sourceId) {
        var source = getSource(sourceId);
        Lampa.Activity.push({
            url: source.id,
            title: 'Lampa Adult · ' + source.name,
            component: 'lampa_adult_category',
            page: 1,
            source: source.id
        });
    }

    function showTelegramChannelInput() {
        var currentCh = getTelegramChannel();
        if (Lampa.Input && typeof Lampa.Input.edit === 'function') {
            Lampa.Input.edit({
                title: 'Telegram-канал (без @ или ссылка t.me/s/...)',
                value: currentCh,
                free: true,
                nosave: true
            }, function (value) {
                Lampa.Controller.toggle('content');
                if (value !== undefined && value !== null && String(value).trim() !== '') {
                    var saved = setTelegramChannel(value);
                    if (saved) Lampa.Noty.show('Канал Telegram: @' + saved);
                }
                setTimeout(showRootMenu, 100);
            });
        } else {
            var promptVal = window.prompt ? window.prompt('Имя канала Telegram (без @):', currentCh) : '';
            if (promptVal) {
                var savedCh = setTelegramChannel(promptVal);
                if (savedCh && Lampa.Noty) Lampa.Noty.show('Канал Telegram: @' + savedCh);
            }
            setTimeout(showRootMenu, 100);
        }
    }

    function showSourceSelect() {
        var current = getSource();
        showSelect('Lampa Adult · источник', SOURCES.map(function (source) {
            var resolved = getSource(source.id);
            return {
                title: resolved.name + (resolved.experimental ? ' · экспериментальный' : ''),
                subtitle: resolved.id === 'telegram'
                    ? 'Веб-превью: ' + ((resolved.mirrors && resolved.mirrors[0]) || '—')
                    : 'Зеркало: ' + (getMirrorsInOrder(resolved)[0] || '—'),
                selected: resolved.id === current.id,
                source: resolved.id
            };
        }), function (item) {
            storageSet(STORAGE_SOURCE, item.source);
            Lampa.Select.close();
            setTimeout(function () { openCatalog(item.source); }, 100);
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
        var tgCh = getTelegramChannel();
        showSelect('Lampa Adult · ' + VERSION, [
            { title: 'Открыть главную · ' + source.name, action: 'open' },
            { title: 'Источник: ' + source.name, action: 'source' },
            { title: 'Канал Telegram: @' + tgCh, action: 'tg_channel' },
            { title: 'Режим соединения: ' + mode, action: 'mode' },
            { title: 'Проверить все источники', action: 'diagnostics' }
        ], function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                if (item.action === 'open') openCatalog(source.id);
                else if (item.action === 'source') showSourceSelect();
                else if (item.action === 'tg_channel') showTelegramChannelInput();
                else if (item.action === 'mode') showModeSelect();
                else if (item.action === 'diagnostics') runDiagnostics();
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
        var hint = node('div', 'font-size:13px;opacity:.48;margin-top:18px', 'Проверяются главные страницы и наличие карточек. Медленные сайты могут занять до 20 секунд на попытку.');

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

            var source = getSource(SOURCES[currentIndex++].id);
            progress.update({
                completed: completedSources,
                total: totalSources,
                source: source.name,
                status: 'Подготовка сетевых проверок…'
            });

            requestHomepage(source, function (items, base, mode, attempts) {
                if (!firstCard && items.length) firstCard = items[0];
                results.push({
                    title: source.name + ': ' + items.length + ' карточек · режим ' + mode,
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
                    detail: 'Зеркало: ' + (getMirrorsInOrder(source)[0] || '—') + ' · ' + error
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
        if (document.getElementById('lampa-adult-v063-css')) return;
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
        style.id = 'lampa-adult-v063-css';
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

    if (!window.Lampa) return;
    if (window.appready) startPlugin();
    else Lampa.Listener.follow('app', function (event) {
        if (event.type === 'ready') startPlugin();
    });
})();
