/**
 * Lampa plugin: «Lampa Adult» v0.5.1
 *
 * Изменения:
 * - + Тестовый источник XVideos (проверка парсера вне Lenporno)
 * - + Прокси codetabs (часто работает, когда другие мертвы)
 * - + Починено сохранение "последний успешный режим" в диагностике
 * - + Tizam тестируется по корню (отличить 404 пути от мёртвого зеркала)
 * - + Короткие ответы показываются с превью (Cloudflare, 502, и т.п.)
 *
 * Авто-зеркала: MIRROR_LIST_URL (JSON на GitHub Gist, см. комментарии ниже)
 */
(function () {
    'use strict';

    if (window.plugin_dosug_ready) return;
    window.plugin_dosug_ready = true;

    var VERSION = '0.5.1';
    var DEBUG = true;
    var CACHE_TTL = 3 * 60 * 1000;
    var MIRROR_TTL = 24 * 60 * 60 * 1000;
    var MAX_ITEMS = 72;
    var REQUEST_TIMEOUT = 12000;

    // URL для авто-обновления списка зеркал (JSON). Оставь пустым — используются встроенные.
    // Формат: {"sources": {"lenporno": ["url1", "url2"], "tizam": ["..."], ...}}
    var MIRROR_LIST_URL = '';

    var STORAGE_SOURCE = 'dosug_v051_source';
    var STORAGE_MODE = 'dosug_v051_network_mode';
    var STORAGE_LAST_MODE = 'dosug_v051_last_success_mode';
    var STORAGE_MIRRORS = 'dosug_v051_mirrors';
    var STORAGE_ACTIVE_MIRROR = 'dosug_v051_active_mirror_';

    var PROXIES = {
        cors: function (u) { return 'https://proxy.cors.dev/' + u; },
        allorigins: function (u) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u); },
        corsproxy: function (u) { return 'https://corsproxy.io/?' + encodeURIComponent(u); },
        codetabs: function (u) { return 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u); }
    };

    var cache = {};
    var RequestClass = (window.Lampa && (Lampa.Reguest || Lampa.Network)) || null;

    var SOURCES = [
        {
            id: 'lenporno', name: 'Lenporno', exp: false, preferProxy: false,
            mirrors: ['https://my.lenporno.live', 'https://lenporno.live'],
            groups: [
                { id: 'new', title: 'Новинки', path: '/new-update/' },
                { id: 'popular', title: 'Популярное', path: '/most-popular/' },
                { id: 'best', title: 'Лучшее', path: '/the-best/' },
                { id: 'hd', title: 'Full HD', path: '/full-hd/' }
            ]
        },
        {
            id: 'xvideos', name: 'XVideos', exp: true, preferProxy: false,
            mirrors: ['https://www.xvideos.com'],
            groups: [
                { id: 'best', title: 'Лучшее', path: '/best' }
            ]
        },
        {
            id: 'tizam', name: 'Tizam', exp: true, preferProxy: true,
            mirrors: ['https://big.tizam.ru', 'https://tizam.org', 'https://tizam.top'],
            groups: [
                { id: 'new', title: 'Новинки', path: '/new/' },
                { id: 'popular', title: 'Популярное', path: '/popular/' },
                { id: 'best', title: 'Лучшее', path: '/best/' },
                { id: 'hd', title: 'HD', path: '/hd/' }
            ]
        },
        {
            id: 'hqporner', name: 'HQPorner', exp: true, preferProxy: true,
            mirrors: ['https://hqporner.com'],
            groups: [
                { id: 'new', title: 'Новинки', path: '/' },
                { id: 'popular', title: 'Топ', path: '/top/' },
                { id: 'best', title: 'Лучшее', path: '/best/' },
                { id: 'hd', title: 'HD', path: '/hdporn/' }
            ]
        },
        {
            id: 'eporner', name: 'Eporner', exp: true, preferProxy: true,
            mirrors: ['https://www.eporner.com'],
            groups: [
                { id: 'new', title: 'Новинки', path: '/new/' },
                { id: 'popular', title: 'Популярное', path: '/top/' },
                { id: 'best', title: 'Лучшее', path: '/best/' },
                { id: 'hd', title: 'HD', path: '/hd/' }
            ]
        },
        {
            id: 'pornhub', name: 'Pornhub', exp: true, preferProxy: true,
            mirrors: ['https://www.pornhub.com'],
            groups: [
                { id: 'new', title: 'Новинки', path: '/video?o=mr' },
                { id: 'popular', title: 'Популярное', path: '/video?o=mv' },
                { id: 'best', title: 'Лучшее', path: '/video?o=tr' },
                { id: 'long', title: 'Длинные', path: '/video?o=lg' }
            ]
        }
    ];

    /* ---------------------------- UTILS ---------------------------- */

    function log() {
        if (DEBUG && window.console) console.log.apply(console, ['[Lampa Adult ' + VERSION + ']'].concat([].slice.call(arguments)));
    }
    function sGet(k, def) {
        try { var v = Lampa.Storage.get(k, def); return (v === undefined || v === null) ? def : v; } catch (e) { return def; }
    }
    function sSet(k, v) { try { Lampa.Storage.set(k, v); } catch (e) {} }

    function getSource(id) {
        var key = id || sGet(STORAGE_SOURCE, 'lenporno');
        for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].id === key) return SOURCES[i];
        return SOURCES[0];
    }
    function getGroup(src, id) {
        for (var i = 0; i < src.groups.length; i++) if (src.groups[i].id === id) return src.groups[i];
        return src.groups[0];
    }

    function decode(v) {
        return String(v || '')
            .replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;|&#x27;/gi, "'")
            .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
            .replace(/\\u0026/gi, '&').replace(/\\u003d/gi, '=').replace(/\\u002f/gi, '/').replace(/\\\//g, '/')
            .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); })
            .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
    }
    function attr(tag, name) {
        var m = String(tag || '').match(new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
        return m ? decode(m[1] || m[2] || m[3] || '') : '';
    }
    function abs(url, base) {
        if (!url) return '';
        url = decode(String(url).trim().replace(/^['"]|['"]$/g, ''));
        if (/^(data:|blob:|javascript:)/i.test(url)) return '';
        if (/^https?:\/\//i.test(url)) return url;
        if (url.indexOf('//') === 0) return 'https:' + url;
        var host = String(base || '').match(/^(https?:\/\/[^\/]+)/i);
        if (!host) return url;
        return url.charAt(0) === '/' ? host[1] + url : host[1] + '/' + url.replace(/^\.\//, '');
    }
    function text(v) {
        return decode(String(v || '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
    }
    function isChallenge(html) {
        var s = String(html || '').slice(0, 60000).toLowerCase();
        var head = s.slice(0, 2500);
        return /just a moment|cf-chl-|cloudflare ray id|verify you are human|captcha|access denied|upstream_unreachable|service_unavailable|rate_limited|owner_opted_out/.test(s) ||
            /^(?:\s|<[^>]+>)*(?:403 forbidden|forbidden|502 bad gateway|503 service unavailable|504 gateway timeout)/i.test(head);
    }

    /* ---------------------------- MIRRORS ---------------------------- */

    function loadMirrorsFromStorage() {
        try {
            var raw = localStorage.getItem(STORAGE_MIRRORS);
            if (!raw) return null;
            var data = JSON.parse(raw);
            return (data && data.sources) ? data : null;
        } catch (e) { return null; }
    }
    function saveMirrorsToStorage(data) {
        try { localStorage.setItem(STORAGE_MIRRORS, JSON.stringify(data)); } catch (e) {}
    }
    function mergeMirrors(remote) {
        if (!remote || !remote.sources) return;
        SOURCES.forEach(function (src) {
            var list = remote.sources[src.id];
            if (Array.isArray(list) && list.length) {
                var merged = [];
                list.forEach(function (u) { if (u && merged.indexOf(u) === -1) merged.push(String(u)); });
                src.mirrors.forEach(function (u) { if (merged.indexOf(u) === -1) merged.push(u); });
                src.mirrors = merged;
            }
        });
    }
    function fetchMirrorList(url, cb) {
        var modes = ['direct', 'cors', 'allorigins'];
        var i = 0;
        function step() {
            if (i >= modes.length) return cb(null);
            var mode = modes[i++];
            reqSingle(url, mode, function (body) {
                try {
                    var data = JSON.parse(body);
                    if (data && data.sources) return cb(data);
                } catch (e) {}
                step();
            }, function () { step(); });
        }
        step();
    }
    function refreshMirrorsIfStale(force, callback) {
        callback = callback || function () {};
        var stored = loadMirrorsFromStorage();
        if (stored) mergeMirrors(stored);
        if (!MIRROR_LIST_URL) return callback();

        var now = Date.now();
        var stale = !stored || !stored.ts || (now - stored.ts) > MIRROR_TTL;
        if (!force && !stale) return callback();

        fetchMirrorList(MIRROR_LIST_URL, function (data) {
            if (data) {
                data.ts = now;
                saveMirrorsToStorage(data);
                mergeMirrors(data);
                log('mirrors refreshed:', Object.keys(data.sources).length, 'sources');
            }
            callback();
        });
    }

    function getActiveMirror(src) {
        var key = STORAGE_ACTIVE_MIRROR + src.id;
        var saved = sGet(key, '');
        if (saved && src.mirrors.indexOf(saved) >= 0) return saved;
        if (saved) sSet(key, '');
        return src.mirrors[0];
    }
    function setActiveMirror(src, url) {
        if (src.mirrors.indexOf(url) >= 0) sSet(STORAGE_ACTIVE_MIRROR + src.id, url);
    }

    /* ---------------------------- NETWORK ---------------------------- */

    function getModes(src) {
        var m = sGet(STORAGE_MODE, 'auto');
        if (m !== 'auto') return [m];
        if (src && src.preferProxy) return ['cors', 'codetabs', 'allorigins', 'corsproxy', 'direct'];
        return ['direct', 'cors', 'codetabs', 'allorigins', 'corsproxy'];
    }

    function reqSingle(url, mode, ok, err) {
        if (!RequestClass) return err && err('Нет Reguest/Network');
        var finalUrl = PROXIES[mode] ? PROXIES[mode](url) : url;
        var req = new RequestClass();
        var fn = req.native || req.quiet || req.silent;
        if (!fn) return err && err('Нет сетевого метода');
        fn.call(req, finalUrl, function (data) {
            ok(String(data == null ? '' : data));
        }, function (xhr, ex) {
            var msg = 'Сетевая ошибка';
            try { msg = req.errorDecode ? req.errorDecode(xhr, ex) : msg; }
            catch (e) { if (xhr && xhr.status) msg += ' HTTP ' + xhr.status; }
            if (err) err(msg);
        }, false, { dataType: 'text', timeout: REQUEST_TIMEOUT });
    }

    function requestWithMirrors(src, pathBuilder, onOk, onErr, opts) {
        opts = opts || {};
        var mirrors = src.mirrors.slice();
        var active = getActiveMirror(src);
        var idx = mirrors.indexOf(active);
        if (idx > 0) { mirrors.splice(idx, 1); mirrors.unshift(active); }

        var modes = getModes(src);
        var lastMode = sGet(STORAGE_LAST_MODE, '');
        if (lastMode && modes.indexOf(lastMode) > 0) {
            modes = [lastMode].concat(modes.filter(function (m) { return m !== lastMode; }));
        }

        var mi = 0;
        var lastErr = 'Нет рабочих зеркал';

        function tryMirror() {
            if (mi >= mirrors.length) return onErr && onErr(src.name + ': ' + lastErr);
            var base = mirrors[mi++];
            var url = pathBuilder(base);

            if (!opts.noCache && cache[url] && Date.now() - cache[url].ts <= CACHE_TTL) {
                return onOk(cache[url].data, 'cache', base);
            }

            var moi = 0;
            function tryMode() {
                if (moi >= modes.length) return tryMirror();
                var mode = modes[moi++];
                reqSingle(url, mode, function (html) {
                    if (html.length < 40 || isChallenge(html)) {
                        lastErr = html.length < 40 ? 'Короткий ответ (' + html.length + ')' : 'Cloudflare/CAPTCHA';
                        log('mirror bad:', base, mode, lastErr);
                        return tryMode();
                    }
                    setActiveMirror(src, base);
                    sSet(STORAGE_LAST_MODE, mode);
                    if (!opts.noCache) cache[url] = { ts: Date.now(), data: html };
                    log('mirror ok:', base, mode, html.length);
                    onOk(html, mode, base);
                }, function (err) {
                    lastErr = err || 'Ошибка запроса';
                    log('mirror fail:', base, mode, lastErr);
                    tryMode();
                });
            }
            tryMode();
        }
        tryMirror();
    }

    /* ---------------------------- PARSERS ---------------------------- */

    function extractImg(block) {
        var tags = String(block || '').match(/<img\b[^>]*>/gi) || [];
        for (var i = 0; i < tags.length; i++) {
            var v = attr(tags[i], 'data-src') || attr(tags[i], 'data-original') || attr(tags[i], 'data-lazy-src') ||
                attr(tags[i], 'data-mediumthumb') || attr(tags[i], 'data-srcset') || attr(tags[i], 'srcset') || attr(tags[i], 'src');
            if (v && v.indexOf(' ') >= 0) v = v.split(' ')[0];
            if (v && !/img_load|blank\.(gif|png)|placeholder|spinner|loading|data:image/i.test(v)) return v;
        }
        return '';
    }

    function extractDur(block) {
        var m = String(block || '').match(/(?:mbtime|duration|time|length|video-duration|card__duration)[^>]*>\s*([0-9:\s]{2,12})</i) ||
            String(block || '').match(/\b(\d{1,3}:\d{2}(?::\d{2})?)\b/);
        return m ? text(m[1]) : '';
    }

    function isValidUrl(href, src) {
        var h = String(href || '');
        if (!h || h === '#' || /^(javascript:|mailto:|tel:)/i.test(h)) return false;
        var clean = h.split('?')[0].split('#')[0];

        if (src.id === 'pornhub') return /view_video\.php\?[^"']*viewkey=/i.test(h);
        if (src.id === 'eporner') return /\/video-[a-z0-9]+/i.test(h);
        if (src.id === 'xvideos') return /\/video\.?[0-9]{5,}\/[a-z0-9_-]+/i.test(clean);
        if (src.id === 'hqporner') {
            if (/^\/(?:hdporn\/?$|hdporn\/\d+\/?$|top\/?$|best\/?$|category\/?$|categories\/?$|pornstars\/?$|channels\/?$|search\/?$|page\/\d+\/?$)/i.test(clean)) return false;
            return /\/(?:video|hdporn)\/[^/]+\.html/i.test(clean) ||
                   /\/(?:video|hdporn)\/[a-z0-9][a-z0-9-]{2,}/i.test(clean);
        }

        if (/^\/(?:new-update|most-popular|the-best|full-hd|new|popular|best|hd|top|newest|search|tag|tags|category|categories|page|pornstars|channels|login|register|premium|random)\/?$/i.test(clean)) return false;
        var slug = clean.split('/').filter(Boolean).pop() || '';
        return slug && !/^(new-update|most-popular|the-best|full-hd|new|popular|best|hd|top|newest|search|tag|category|page)$/i.test(slug);
    }

    function parseCards(html, src, base) {
        base = base || getActiveMirror(src);
        var items = [], seen = {};
        var blocks = src.id === 'pornhub'
            ? (String(html || '').match(/<li\b[^>]*>[\s\S]{0,14000}?<\/li>/gi) || []).filter(function (b) {
                return /view_video\.php\?[^"']*viewkey=/i.test(b);
            })
            : [];

        if (!blocks.length) {
            var re = /<a\b[^>]*>[\s\S]{0,8000}?<\/a>/gi, m;
            while ((m = re.exec(html))) blocks.push(m[0]);
        }

        for (var i = 0; i < blocks.length && items.length < MAX_ITEMS; i++) {
            var block = blocks[i];
            var open = block.match(/<a\b[^>]*>/i);
            var href = open ? attr(open[0], 'href') : '';
            if (!isValidUrl(href, src)) continue;

            var poster = extractImg(block);
            if (!poster && src.id === 'pornhub') {
                var im = block.match(/https?:[^"'\s<>]+\.(?:jpg|jpeg|png|webp)(?:\?[^"'\s<>]*)?/i);
                if (im) poster = im[0];
            }
            if (!poster) continue;

            var url = abs(href, base);
            if (seen[url]) continue;
            seen[url] = true;

            var title = open ? (attr(open[0], 'title') || attr(open[0], 'aria-label')) : '';
            if (!title) { var imgTag = (block.match(/<img\b[^>]*>/i) || [''])[0]; title = attr(imgTag, 'alt') || attr(imgTag, 'title'); }
            if (!title) { var tm = block.match(/(?:card__title|preview_title|video-title|videoTitle|mbtitle|title|h5|h4|h3)[^>]*>([\s\S]*?)<\//i); if (tm) title = text(tm[1]); }

            if (/\b(logo|logotip|icon|banner|sprite|pixel|blank|spinner)\b/.test((title + ' ' + poster).toLowerCase())) continue;

            var pUrl = abs(poster, base);
            items.push({
                id: url, page: url, url: url,
                title: text(title || 'Видео'),
                poster: pUrl, img: pUrl,
                duration: extractDur(block),
                hd: /(?:^|\W)(?:hd|1080p?|720p?|4k|uhd)(?:$|\W)/i.test(title + ' ' + block.slice(0, 600)) || src.id === 'hqporner',
                source: src.id, sourceName: src.name
            });
        }
        return items;
    }

    function parseTotalPages(html, group) {
        var max = 1, m;
        var re = /[?&]page=(\d+)|\/page\/(\d+)/gi;
        while ((m = re.exec(html))) { var n = parseInt(m[1] || m[2], 10); if (n > max && n < 10000) max = n; }
        if (group && group.path && group.path !== '/') {
            var numRe = new RegExp(group.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)\\/', 'g');
            while ((m = numRe.exec(html))) { var p = parseInt(m[1], 10); if (p > max && p < 10000) max = p; }
        }
        return max;
    }

    function pageUrl(src, base, group, page, search) {
        page = Math.max(1, parseInt(page, 10) || 1);
        if (search) {
            if (src.id === 'lenporno' || src.id === 'tizam') return base + '/search/?text=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            if (src.id === 'eporner') return base + '/search/?q=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            if (src.id === 'hqporner') return base + '/?q=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            if (src.id === 'xvideos') return base + '/?k=' + encodeURIComponent(search) + (page > 1 ? '&p=' + page : '');
            return base + '/video/search?search=' + encodeURIComponent(search) + '&page=' + page;
        }
        if (src.id === 'hqporner') {
            var bp = group.path || '/';
            if (bp !== '/' && bp.charAt(bp.length - 1) !== '/') bp += '/';
            return base + (page <= 1 ? bp : (bp === '/' ? '/page/' + page + '/' : bp + page + '/'));
        }
        if (src.id === 'xvideos') return base + group.path + (page > 1 ? '/' + page : '');
        if (src.id === 'lenporno' || src.id === 'eporner' || src.id === 'tizam') return base + group.path + (page > 1 ? page + '/' : '');
        return base + group.path + (group.path.indexOf('?') >= 0 ? '&' : '?') + 'page=' + page;
    }

    /* ---------------------------- STREAMS ---------------------------- */

    function findStreams(html, pageUrlVal) {
        var streams = [], quality = {}, seen = {}, s = String(html || '').replace(/\\\//g, '/'), m;
        function add(raw, label) {
            var u = decode(raw).replace(/[\\\"'<>),;]+$/g, '');
            if (u.indexOf('//') === 0) u = 'https:' + u;
            if (!/^https?:\/\//i.test(u) || !/\.(?:m3u8|mp4|m4v|mpd)(?:[?#]|$)/i.test(u)) return;
            if (!seen[u]) { seen[u] = true; streams.push(u); }
            if (label) quality[label] = u;
        }
        var re1 = /(?:file|src|videoUrl|video_url|url|hls|mp4)\s*[:=]\s*["']([^"']+)["']/gi;
        while ((m = re1.exec(s))) add(m[1]);
        var re2 = /label\s*:\s*["'](\d{3,4}p)["'][^}]{0,600}?(?:file|src|videoUrl|url)\s*:\s*["']([^"']+)["']/gi;
        while ((m = re2.exec(s))) add(m[2], m[1]);
        var re3 = /(?:file|src|videoUrl|url)\s*[:=]\s*["']([^"']+)["'][^}]{0,800}?(?:label|quality)\s*[:=]\s*["']?(\d{3,4})(?:p)?["']?/gi;
        while ((m = re3.exec(s))) add(m[1], m[2] + 'p');
        // XVideos: html5player.setVideoUrlHigh('...'), setVideoUrlLow('...')
        var reXv = /setVideoUrl\w*\s*\(\s*['"]([^'"]+)['"]/gi;
        while ((m = reXv.exec(s))) add(m[1]);
        var re4 = /https?:\\?\/?\\?\/?[^\s"'<>\\]+?\.(?:m3u8|mp4|m4v|mpd)(?:\?[^\s"'<>\\]*)?/gi;
        while ((m = re4.exec(s))) add(m[0]);
        var iframeMatch = s.match(/<iframe\b[^>]*src=["']([^"']+)["']/i);
        return { streams: streams, quality: quality, iframe: iframeMatch ? abs(iframeMatch[1], pageUrlVal) : null };
    }

    function pickStream(found) {
        if (!found) return null;
        var keys = Object.keys(found.quality || {});
        if (keys.length) {
            keys.sort(function (a, b) { return parseInt(b, 10) - parseInt(a, 10); });
            return { url: found.quality[keys[0]], quality: found.quality };
        }
        if (found.streams.length) {
            found.streams.sort(function (a, b) {
                return parseInt((b.match(/(\d{3,4})p/i) || [0, 0])[1], 10) - parseInt((a.match(/(\d{3,4})p/i) || [0, 0])[1], 10);
            });
            return { url: found.streams[0] };
        }
        return null;
    }

    /* ---------------------------- API ---------------------------- */

    var Api = {
        category: function (params, onOk, onErr) {
            var src = getSource(params.source);
            var group = params.search
                ? { id: 'search', title: 'Поиск: ' + params.search, path: '' }
                : getGroup(src, params.group || params.url || 'new');

            refreshMirrorsIfStale(false, function () {
                requestWithMirrors(src, function (base) {
                    return pageUrl(src, base, group, params.page || 1, params.search || '');
                }, function (html, mode, base) {
                    var results = parseCards(html, src, base);
                    if (!results.length) {
                        return onErr && onErr('HTML (' + html.length + ' симв.) получен, карточки не найдены [' + base + ']');
                    }
                    results.forEach(function (item) { item.group = group.id; item.search = params.search || ''; });
                    onOk({
                        results: results,
                        total_pages: parseTotalPages(html, group),
                        title: group.title, line_type: 'movie',
                        category: group.id, source: src.id,
                        cardClass: function (elem) { return new VideoCard(elem); }
                    });
                }, onErr);
            });
        },

        video: function (item, cb) {
            if (!item || !item.page) return cb(null);
            var src = getSource(item.source);
            requestWithMirrors(src, function () { return item.page; }, function (html) {
                var found = findStreams(html, item.page), stream = pickStream(found);
                if (stream && stream.url) return cb(stream);
                if (found.iframe) {
                    reqSingle(found.iframe, 'direct', function (h2) {
                        cb(pickStream(findStreams(h2, found.iframe)));
                    }, function () {
                        reqSingle(found.iframe, 'cors', function (h2) {
                            cb(pickStream(findStreams(h2, found.iframe)));
                        }, function () { cb(null); });
                    });
                } else cb(null);
            }, function () { cb(null); }, { noCache: true });
        }
    };

    /* ---------------------------- CARD ---------------------------- */

    function VideoCard(data) {
        this.data = data;
        this.create = function () {
            this.$item = $(Lampa.Template.js('dosug_card'));
            this.item = this.$item[0];
            this.img = this.$item.find('.card__img')[0];
            this.$item.find('.card__title').text(data.title || 'Видео');
            this.$item.find('.dosug-badge--source').text(String(data.source || 'video').toUpperCase());
            if (data.hd) this.$item.find('.dosug-badge--hd').show();
            if (data.duration) this.$item.find('.dosug-card__duration').text(data.duration).show();
            var self = this;
            this.$item.on('hover:focus', function () { if (self.onFocus) self.onFocus(self.item, data); });
            this.$item.on('hover:enter', function () { if (self.onEnter) self.onEnter(self.item, data); });
            this.item.addEventListener('visible', this.visible.bind(this));
            this.img.onload = function () { if (self.item) self.item.classList.add('card--loaded'); };
            this.img.onerror = function () { if (self.img) self.img.src = './img/img_broken.svg'; };
        };
        this.visible = function () {
            if (this.img) this.img.src = data.poster || data.img || './img/img_broken.svg';
            if (this.onVisible) this.onVisible(this.item, data);
        };
        this.destroy = function () {
            if (this.$item) this.$item.off().remove();
            if (this.img) { this.img.onload = this.img.onerror = null; this.img.src = ''; }
            this.item = this.$item = this.img = null;
        };
        this.render = function (js) { return js ? this.item : this.$item; };
    }

    function playVideo(el) {
        if (!el) return;
        Lampa.Loading.start();
        Api.video(el, function (stream) {
            Lampa.Loading.stop();
            Lampa.Controller.toggle('content');
            if (!stream || !stream.url) return Lampa.Noty.show('Не удалось извлечь ссылку на видео.');
            var data = { title: el.title || 'Видео', url: stream.url };
            if (stream.quality && Object.keys(stream.quality).length > 1) data.quality = stream.quality;
            Lampa.Player.play(data);
        });
    }

    function component_category(object) {
        if (typeof Lampa.InteractionCategory !== 'function') {
            return {
                create: function () { return $('<div class="empty">API Category недоступен</div>'); },
                render: function () { return $('<div></div>'); }, destroy: function () {}
            };
        }
        var comp = new Lampa.InteractionCategory(object);
        comp.create = function () {
            var self = this;
            if (this.activity && this.activity.loader) this.activity.loader(true);
            Api.category(object, function (data) {
                if (self.activity && self.activity.loader) self.activity.loader(false);
                self.build(data);
                try { self.render().find('.category-full').addClass('dosug-grid'); } catch (e) {}
            }, function (err) {
                if (self.activity && self.activity.loader) self.activity.loader(false);
                if (self.empty) self.empty();
                Lampa.Noty.show(String(err || 'Ошибка загрузки').slice(0, 180));
            });
        };
        comp.nextPageReuest = function (params, resolve, reject) {
            var next = {}; Object.keys(object).forEach(function (k) { next[k] = object[k]; });
            next.page = params.page || (object.page || 1) + 1;
            Api.category(next, resolve.bind(comp), reject.bind(comp));
        };
        comp.cardRender = function (params, el, card) { card.onMenu = false; card.onEnter = function () { playVideo(el); }; };
        return comp;
    }

    /* ---------------------------- MENUS ---------------------------- */

    function restore() { try { Lampa.Controller.toggle('content'); } catch (e) {} }
    function select(title, items, onSelect) { Lampa.Select.show({ title: title, items: items, onSelect: onSelect, onBack: restore }); }

    function openCategory(srcId, grpId, search, page) {
        var src = getSource(srcId);
        var grp = grpId === 'search' ? { id: 'search', title: 'Поиск: ' + search } : getGroup(src, grpId);
        Lampa.Activity.push({
            url: grp.id, title: 'Lampa Adult · ' + src.name + ' · ' + grp.title,
            component: 'dosug_category', page: page || 1, source: src.id, group: grp.id, search: search || ''
        });
    }

    function showRootMenu() {
        var src = getSource(), mode = sGet(STORAGE_MODE, 'auto');
        var mNames = { auto: 'Авто', direct: 'Напрямую', cors: 'cors.dev', codetabs: 'codetabs', allorigins: 'AllOrigins', corsproxy: 'corsproxy.io' };
        select('Lampa Adult · ' + VERSION, [
            { title: '▶ Открыть каталог (' + src.name + ' · ' + src.groups[0].title + ')', a: 'cat' },
            { title: 'Источник: ' + src.name + (src.exp ? ' (эксп.)' : ''), a: 'src' },
            { title: 'Группы / разделы', a: 'grp' },
            { title: 'Поиск на ' + src.name, a: 'search' },
            { title: 'Режим соединения: ' + (mNames[mode] || 'Авто'), a: 'mode' },
            { title: '↻ Обновить список зеркал', a: 'refresh' },
            { title: 'Диагностика и проверка', a: 'diag' }
        ], function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                if (item.a === 'cat') openCategory(src.id, src.groups[0].id, '', 1);
                else if (item.a === 'src') showSourceSelect();
                else if (item.a === 'grp') showGroupSelect();
                else if (item.a === 'search') startSearch();
                else if (item.a === 'mode') showModeSelect();
                else if (item.a === 'refresh') {
                    Lampa.Noty.show('Обновляю зеркала...');
                    refreshMirrorsIfStale(true, function () {
                        Lampa.Noty.show('Список зеркал обновлён');
                    });
                }
                else if (item.a === 'diag') runDiagnostics();
            }, 100);
        });
    }

    function showSourceSelect() {
        var cur = getSource();
        select('Выбор источника', SOURCES.map(function (s) {
            return {
                title: s.name + (s.exp ? ' · эксп.' : ''),
                subtitle: s.id === 'lenporno' ? 'Основной' : 'Активное зеркало: ' + getActiveMirror(s),
                selected: s.id === cur.id, id: s.id
            };
        }), function (it) {
            sSet(STORAGE_SOURCE, it.id);
            Lampa.Select.close();
            setTimeout(showGroupSelect, 100);
        });
    }

    function showGroupSelect() {
        var src = getSource();
        select(src.name + ' · разделы', src.groups.map(function (g) { return { title: g.title, id: g.id }; }), function (it) {
            Lampa.Select.close();
            setTimeout(function () { openCategory(src.id, it.id, '', 1); }, 100);
        });
    }

    function showModeSelect() {
        select('Режим соединения', [
            { title: 'Авто (рекомендуется)', m: 'auto' },
            { title: 'Только напрямую', m: 'direct' },
            { title: 'Только cors.dev', m: 'cors' },
            { title: 'Только codetabs', m: 'codetabs' },
            { title: 'Только AllOrigins', m: 'allorigins' },
            { title: 'Только corsproxy.io', m: 'corsproxy' }
        ], function (it) {
            sSet(STORAGE_MODE, it.m);
            Lampa.Select.close();
            Lampa.Noty.show('Режим сохранён');
            setTimeout(showRootMenu, 100);
        });
    }

    function startSearch() {
        var src = getSource();
        var cb = function (q) { q = String(q || '').trim(); if (q) openCategory(src.id, 'search', q, 1); };
        if (Lampa.Input && Lampa.Input.edit) Lampa.Input.edit({ title: 'Поиск на ' + src.name, value: '', free: true, nosave: true }, cb);
        else cb(window.prompt('Поиск на ' + src.name, ''));
    }

    /* ---------------------------- DIAGNOSTICS ---------------------------- */

    function runDiagnostics() {
        var tests = SOURCES.map(function (s) {
            var base = getActiveMirror(s);
            // Tizam: тестим корень, чтобы отличить 404 пути от мёртвого зеркала
            var url = (s.id === 'tizam') ? (base + '/') : pageUrl(s, base, s.groups[0], 1, '');
            return {
                label: s.name + ' · ' + base,
                url: url,
                mode: s.preferProxy ? 'cors' : 'direct',
                src: s
            };
        });

        var results = [], done = 0, firstCard = null;
        Lampa.Loading.start();

        tests.forEach(function (t, i) {
            reqSingle(t.url, t.mode, function (body) {
                var html = String(body || '');
                if (isChallenge(html)) {
                    results[i] = t.label + ' [' + t.mode + '] — Cloudflare (' + html.length + ')';
                } else {
                    var cards = parseCards(html, t.src, getActiveMirror(t.src));
                    var preview = (html.length < 1000 && html.length > 0)
                        ? ' · «' + html.slice(0, 80).replace(/\s+/g, ' ') + '»'
                        : '';
                    results[i] = t.label + ' [' + t.mode + '] — HTML: ' + html.length + ' · карточек: ' + cards.length + preview;
                    if (cards.length) sSet(STORAGE_LAST_MODE, t.mode);   // ФИКС: сохраняем при успехе
                    if (!firstCard && t.src.id === 'lenporno' && cards.length) firstCard = cards[0];
                }
                finish();
            }, function (err) {
                results[i] = t.label + ' [' + t.mode + '] — ОШИБКА: ' + String(err || '?').slice(0, 60);
                finish();
            });
        });

        function finish() {
            if (++done < tests.length) return;
            Lampa.Loading.stop();
            var items = results.map(function (r) { return { title: r }; });
            items.push({ title: 'Последний успешный режим: ' + sGet(STORAGE_LAST_MODE, 'пока нет') });
            items.push({ title: 'Источник зеркал: ' + (MIRROR_LIST_URL || 'встроенный') });
            if (firstCard) items.push({ title: '▶ Открыть первую карточку (тест)', a: 'play', card: firstCard });
            items.push({ title: '↻ Повторить', a: 'retry' });
            items.push({ title: '↻ Обновить зеркала', a: 'refresh' });
            select('Диагностика · ' + VERSION, items, function (it) {
                if (it.a === 'play' && it.card) playVideo(it.card);
                else if (it.a === 'retry') runDiagnostics();
                else if (it.a === 'refresh') refreshMirrorsIfStale(true, runDiagnostics);
            });
        }
    }

    /* ---------------------------- STYLES ---------------------------- */

    function injectStyles() {
        if (window.dosug_styles_ready) return;
        window.dosug_styles_ready = true;
        var css = ''
            + '.category-full.dosug-grid{display:grid !important;grid-template-columns:repeat(5,minmax(0,1fr)) !important;gap:0.8em !important;padding:1em !important;align-items:start !important;}'
            + '.category-full.dosug-grid .dosug-card{width:100% !important;max-width:100% !important;margin:0 !important;padding:0 !important;flex:none !important;float:none !important;}'
            + '.dosug-card .card__view{position:relative !important;width:100% !important;padding-bottom:56.25% !important;height:0 !important;overflow:hidden !important;border-radius:0.45em !important;background:#1d1d1d !important;}'
            + '.dosug-card .card__img{position:absolute !important;top:0 !important;left:0 !important;width:100% !important;height:100% !important;object-fit:cover !important;}'
            + '.dosug-card .card__title{margin-top:0.35em !important;font-size:0.8em !important;line-height:1.2 !important;max-height:2.4em !important;overflow:hidden !important;white-space:normal !important;}'
            + '.dosug-card__badges{position:absolute;top:0.35em;left:0.35em;display:flex;gap:0.25em;z-index:2;}'
            + '.dosug-badge{background:rgba(0,0,0,0.72);color:#fff;padding:0.1em 0.4em;border-radius:0.25em;font-size:0.6em;font-weight:700;}'
            + '.dosug-badge--hd{background:#e91e63;}'
            + '.dosug-card__duration{position:absolute;right:0.35em;bottom:0.35em;background:rgba(0,0,0,0.78);color:#fff;padding:0.1em 0.4em;border-radius:0.25em;font-size:0.65em;z-index:2;}'
            + '@media (max-width:1199px){.category-full.dosug-grid{grid-template-columns:repeat(3,minmax(0,1fr)) !important;}}'
            + '@media (max-width:767px){.category-full.dosug-grid{grid-template-columns:repeat(2,minmax(0,1fr)) !important;}}';
        $('head').append('<style id="dosug-grid-fix">' + css + '</style>');
    }

    /* ---------------------------- REGISTER ---------------------------- */

    function startPlugin() {
        if (Lampa.Manifest) Lampa.Manifest.plugins = {
            type: 'video', version: VERSION, name: 'Lampa Adult',
            description: 'Lenporno + XVideos(test) / Tizam / HQPorner / Eporner / Pornhub',
            component: 'dosug'
        };
        injectStyles();
        if (!$('meta[name="referrer"]').length) $('head').append('<meta name="referrer" content="no-referrer">');
        if (Lampa.Component && Lampa.Component.add && (!Lampa.Component.get || !Lampa.Component.get('dosug_category'))) {
            Lampa.Component.add('dosug_category', component_category);
        }

        var stored = loadMirrorsFromStorage();
        if (stored) mergeMirrors(stored);
        refreshMirrorsIfStale(false, function () {});

        Lampa.Template.add('dosug_card',
            '<div class="card selector layer--visible layer--render dosug-card">' +
            '<div class="card__view"><img src="./img/img_load.svg" class="card__img">' +
            '<div class="dosug-card__badges"><span class="dosug-badge dosug-badge--source"></span><span class="dosug-badge dosug-badge--hd" style="display:none;">HD</span></div>' +
            '<div class="dosug-card__duration" style="display:none;"></div></div><div class="card__title"></div></div>'
        );

        function addMenu() {
            var list = $('.menu .menu__list').eq(0);
            if (!list.length || list.find('.dosug-menu-item').length) return;
            var btn = $('<li class="menu__item selector dosug-menu-item">' +
                '<div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></div>' +
                '<div class="menu__text">Lampa Adult</div></li>');
            btn.on('hover:enter', showRootMenu).on('hover:long', runDiagnostics);
            list.append(btn);
        }

        if (window.appready) addMenu();
        else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') addMenu(); });
        log('plugin loaded', VERSION);
    }

    if (window.appready) startPlugin();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') startPlugin(); });
})();
