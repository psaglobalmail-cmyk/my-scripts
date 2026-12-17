/**
 * Lampa plugin: «Lampa Adult» v0.4.2
 * Основной источник: Lenporno
 * Дополнительно: Eporner, HQPorner, Tizam, Pornhub (экспериментально)
 */
(function () {
    'use strict';

    if (window.plugin_dosug_ready) return;
    window.plugin_dosug_ready = true;

    var VERSION = '0.4.2';
    var DEBUG = true;
    var CACHE_TTL = 3 * 60 * 1000;
    var MAX_ITEMS = 72;
    var REQUEST_TIMEOUT = 14000;

    var STORAGE_SOURCE = 'dosug_v042_source';
    var STORAGE_MODE = 'dosug_v042_network_mode';
    var STORAGE_LAST_MODE = 'dosug_v042_last_success_mode';

    var PROXY_CORS = 'https://proxy.cors.dev/';
    var PROXY_ALLORIGINS = 'https://api.allorigins.win/raw?url=';
    var PROXY_CORSPROXY = 'https://corsproxy.io/?';

    var cache = {};
    var RequestClass = (window.Lampa && (Lampa.Reguest || Lampa.Network)) || null;

    var SOURCES = [
        {
            id: 'lenporno', name: 'Lenporno', base: 'https://my.lenporno.live', experimental: false, hdGroup: 'hd',
            groups: [
                { id: 'new', title: 'Новинки', path: '/new-update/' },
                { id: 'popular', title: 'Популярное', path: '/most-popular/' },
                { id: 'best', title: 'Лучшее', path: '/the-best/' },
                { id: 'hd', title: 'Full HD', path: '/full-hd/' }
            ]
        },
        {
            id: 'eporner', name: 'Eporner', base: 'https://www.eporner.com', experimental: true, hdGroup: 'hd',
            groups: [
                { id: 'new', title: 'Новинки', path: '/new/' },
                { id: 'popular', title: 'Популярное', path: '/top/' },
                { id: 'best', title: 'Лучшее', path: '/best/' },
                { id: 'hd', title: 'HD', path: '/hd/' }
            ]
        },
        {
            id: 'hqporner', name: 'HQPorner', base: 'https://hqporner.com', experimental: true, hdGroup: 'hd',
            groups: [
                { id: 'new', title: 'Новинки', path: '/newest' },
                { id: 'popular', title: 'Топ', path: '/top' },
                { id: 'best', title: 'Лучшее', path: '/best' },
                { id: 'hd', title: 'HD', path: '/hd' }
            ]
        },
        {
            id: 'tizam', name: 'Tizam',
            base: 'https://tizam.org', // при смене зеркала можно обновить домен здесь
            experimental: true, hdGroup: 'hd',
            groups: [
                { id: 'new', title: 'Новинки', path: '/new/' },
                { id: 'popular', title: 'Популярное', path: '/popular/' },
                { id: 'best', title: 'Лучшее', path: '/best/' },
                { id: 'hd', title: 'HD', path: '/hd/' }
            ]
        },
        {
            id: 'pornhub', name: 'Pornhub', base: 'https://www.pornhub.com', experimental: true, hdGroup: 'long',
            groups: [
                { id: 'new', title: 'Новинки', path: '/video?o=mr' },
                { id: 'popular', title: 'Популярное', path: '/video?o=mv' },
                { id: 'best', title: 'Лучшее', path: '/video?o=tr' },
                { id: 'long', title: 'Длинные', path: '/video?o=lg' }
            ]
        }
    ];

    function log() {
        if (!DEBUG || !window.console) return;
        var args = ['[Lampa Adult ' + VERSION + ']'].concat(Array.prototype.slice.call(arguments));
        console.log.apply(console, args);
    }

    function storageGet(key, fallback) {
        try {
            var value = Lampa.Storage.get(key, fallback);
            return (value === undefined || value === null) ? fallback : value;
        } catch (e) { return fallback; }
    }

    function storageSet(key, value) {
        try { Lampa.Storage.set(key, value); } catch (e) {}
    }

    function getSource(id) {
        var key = id || storageGet(STORAGE_SOURCE, 'lenporno');
        for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].id === key) return SOURCES[i];
        return SOURCES[0];
    }

    function getGroup(source, id) {
        for (var i = 0; i < source.groups.length; i++) if (source.groups[i].id === id) return source.groups[i];
        return source.groups[0];
    }

    function decode(value) {
        return String(value || '')
            .replace(/&quot;/gi, '"')
            .replace(/&#0?39;|&apos;/gi, "'")
            .replace(/&#x27;/gi, "'")
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&amp;/gi, '&')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003d/gi, '=')
            .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
            .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
    }

    function unescapeUrl(value) {
        return decode(String(value || '')
            .replace(/\\\//g, '/')
            .replace(/\\u002f/gi, '/')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003d/gi, '='));
    }

    function attr(tag, name) {
        var re = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
        var m = String(tag || '').match(re);
        return m ? decode(m[1] || m[2] || m[3] || '') : '';
    }

    function abs(url, base) {
        if (!url) return '';
        url = decode(String(url).replace(/^\s+|\s+$/g, '').replace(/^['"]|['"]$/g, ''));
        if (/^(data:|blob:|javascript:)/i.test(url)) return '';
        if (/^https?:\/\//i.test(url)) return url;
        if (url.indexOf('//') === 0) return 'https:' + url;
        var host = String(base || '').match(/^(https?:\/\/[^\/]+)/i);
        if (!host) return url;
        if (url.charAt(0) === '/') return host[1] + url;
        return host[1] + '/' + url.replace(/^\.\//, '');
    }

    function textFromHtml(value) {
        return decode(String(value || '')
            .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')).trim();
    }

    function isChallenge(html) {
        var s = String(html || '').slice(0, 60000).toLowerCase();
        var head = s.slice(0, 2500);
        return s.indexOf('just a moment') >= 0 ||
            s.indexOf('cf-chl-') >= 0 ||
            s.indexOf('cloudflare ray id') >= 0 ||
            s.indexOf('verify you are human') >= 0 ||
            s.indexOf('captcha') >= 0 ||
            s.indexOf('access denied') >= 0 ||
            /^(?:\s|<[^>]+>)*(?:403 forbidden|forbidden|502 bad gateway|503 service unavailable|504 gateway timeout)/i.test(head) ||
            s.indexOf('upstream_unreachable') >= 0 ||
            s.indexOf('service_unavailable') >= 0 ||
            s.indexOf('rate_limited') >= 0 ||
            s.indexOf('owner_opted_out') >= 0;
    }

    function networkModes() {
        var mode = storageGet(STORAGE_MODE, 'auto');
        if (mode === 'direct') return ['direct'];
        if (mode === 'cors') return ['cors'];
        if (mode === 'allorigins') return ['allorigins'];
        if (mode === 'corsproxy') return ['corsproxy'];
        return ['direct', 'cors', 'allorigins', 'corsproxy'];
    }

    function buildRequestUrl(url, mode) {
        if (mode === 'cors') return PROXY_CORS + url;
        if (mode === 'allorigins') return PROXY_ALLORIGINS + encodeURIComponent(url);
        if (mode === 'corsproxy') return PROXY_CORSPROXY + encodeURIComponent(url);
        return url;
    }

    function cacheGet(key) {
        var item = cache[key];
        if (!item) return null;
        if (Date.now() - item.ts > CACHE_TTL) { delete cache[key]; return null; }
        return item.data;
    }

    function cacheSet(key, data) { cache[key] = { ts: Date.now(), data: data }; }

    function requestSingle(url, mode, onSuccess, onError) {
        var finalUrl = buildRequestUrl(url, mode);
        if (!RequestClass) { if (onError) onError('В этой версии Lampa нет Reguest/Network'); return; }

        var req = new RequestClass();
        var method = req.native || req.quiet || req.silent;
        if (!method) { if (onError) onError('В Lampa не найден сетевой метод'); return; }

        method.call(req, finalUrl, function (data) {
            onSuccess(String(data === undefined || data === null ? '' : data));
        }, function (xhr, exception) {
            var message = 'Сетевая ошибка';
            try { message = req.errorDecode ? req.errorDecode(xhr, exception) : message; }
            catch (e) { if (xhr && xhr.status) message += ' HTTP ' + xhr.status; }
            if (onError) onError(message);
        }, false, { dataType: 'text', timeout: REQUEST_TIMEOUT });
    }

    function requestText(url, onSuccess, onError, options) {
        options = options || {};
        var cached = options.noCache ? null : cacheGet(url);
        if (cached !== null) { onSuccess(cached, 'cache'); return; }

        var modes = networkModes();
        var last = storageGet(STORAGE_LAST_MODE, '');
        if (last && modes.indexOf(last) > 0) {
            modes = [last].concat(modes.filter(function (m) { return m !== last; }));
        }

        var lastError = 'Нет ответа';

        function attempt(index) {
            if (index >= modes.length) { if (onError) onError(lastError); return; }

            var mode = modes[index];
            requestSingle(url, mode, function (html) {
                if (html.length < 40 || isChallenge(html)) {
                    lastError = html.length < 40 ? 'Слишком короткий ответ (' + html.length + ')' : 'Страница проверки / блокировки';
                    log('bad response:', mode, lastError);
                    attempt(index + 1);
                    return;
                }
                storageSet(STORAGE_LAST_MODE, mode);
                if (!options.noCache) cacheSet(url, html);
                log('ok:', mode, url, html.length);
                onSuccess(html, mode);
            }, function (error) {
                lastError = error || 'Ошибка запроса';
                log('fail:', mode, lastError);
                attempt(index + 1);
            });
        }

        attempt(0);
    }

    /* ----------------------------- PARSERS ----------------------------- */

    function extractImage(block) {
        var tags = String(block || '').match(/<img\b[^>]*>/gi) || [];
        for (var i = 0; i < tags.length; i++) {
            var value = attr(tags[i], 'data-src') ||
                attr(tags[i], 'data-original') ||
                attr(tags[i], 'data-lazy-src') ||
                attr(tags[i], 'data-mediumthumb') ||
                attr(tags[i], 'data-srcset') ||
                attr(tags[i], 'srcset') ||
                attr(tags[i], 'src');
            if (value && value.indexOf(' ') >= 0) value = value.split(' ')[0];
            if (value && !/img_load|blank\.(gif|png)|placeholder|spinner|loading|data:image/i.test(value)) {
                return value;
            }
        }
        return '';
    }

    function extractDuration(block) {
        var s = String(block || '');
        var m = s.match(/(?:mbtime|duration|time|length|video-duration|card__duration)[^>]*>\s*([0-9:\s]{2,12})</i) ||
            s.match(/\b(\d{1,3}:\d{2}(?::\d{2})?)\b/);
        return m ? textFromHtml(m[1]) : '';
    }

    function isJunkCard(title, poster) {
        var probe = (String(title || '') + ' ' + String(poster || '')).toLowerCase();
        return /\b(logo|logotip|icon|banner|sprite|pixel|blank|spinner)\b/.test(probe);
    }

    function isValidVideoUrl(href, source) {
        var h = String(href || '');
        if (!h || h === '#' || /^(javascript:|mailto:|tel:)/i.test(h)) return false;

        if (source.id === 'pornhub') return /view_video\.php\?[^"']*viewkey=/i.test(h);
        if (source.id === 'eporner') return /\/video-[a-z0-9]+/i.test(h);
        if (source.id === 'hqporner') return /\/video\/[a-z0-9]/i.test(h);

        var path = h.split('?')[0].split('#')[0];
        if (/^\/(?:new-update|most-popular|the-best|full-hd|new|popular|best|hd|top|newest|search|tag|tags|category|categories|page|pornstars|channels|login|register|premium|random)\/?$/i.test(path)) return false;
        var slug = path.split('/').filter(Boolean).pop() || '';
        if (!slug || /^(new-update|most-popular|the-best|full-hd|new|popular|best|hd|top|newest|search|tag|category|page)$/i.test(slug)) return false;
        return true;
    }

    function parseTube(html, source) {
        var items = [];
        var seen = {};
        var re = /<a\b[^>]*>[\s\S]{0,8000}?<\/a>/gi;
        var m;

        while ((m = re.exec(html))) {
            var block = m[0];
            var open = block.match(/^<a\b[^>]*>/i);
            if (!open) continue;

            var href = attr(open[0], 'href');
            if (!isValidVideoUrl(href, source)) continue;

            var poster = extractImage(block);
            if (!poster) continue;

            var url = abs(href, source.base);
            if (seen[url]) continue;
            seen[url] = true;

            var title = attr(open[0], 'title') || attr(open[0], 'aria-label');
            if (!title) {
                var img = (block.match(/<img\b[^>]*>/i) || [''])[0];
                title = attr(img, 'alt') || attr(img, 'title');
            }
            if (!title) {
                var titleMatch = block.match(/(?:card__title|preview_title|video-title|mbtitle|title|h5|h4|h3)[^>]*>([\s\S]*?)<\//i);
                if (titleMatch) title = textFromHtml(titleMatch[1]);
            }

            if (isJunkCard(title, poster)) continue;

            var duration = extractDuration(block);
            var probe = (title + ' ' + block.slice(0, 600)).toLowerCase();
            var isHd = /(?:^|\W)(?:hd|1080p?|720p?|4k|uhd)(?:$|\W)/i.test(probe) || source.id === 'hqporner';

            items.push({
                id: url,
                title: textFromHtml(title || 'Видео'),
                poster: abs(poster, source.base),
                img: abs(poster, source.base),
                duration: duration,
                hd: isHd,
                source: source.id,
                sourceName: source.name,
                page: url
            });

            if (items.length >= MAX_ITEMS) break;
        }

        log(source.name + ' cards:', items.length);
        return items;
    }

    function parsePornhub(html, source) {
        var items = [];
        var seen = {};
        var blocks = String(html || '').match(/<li\b[^>]*>[\s\S]{0,14000}?<\/li>/gi) || [];
        var anchors = [];
        var i;

        for (i = 0; i < blocks.length; i++) {
            if (/view_video\.php\?[^"']*viewkey=/i.test(blocks[i])) anchors.push(blocks[i]);
        }

        if (!anchors.length) {
            var re = /<a\b[^>]*>[\s\S]{0,8000}?<\/a>/gi;
            var a;
            while ((a = re.exec(html))) {
                if (/view_video\.php\?[^"']*viewkey=/i.test(a[0])) anchors.push(a[0]);
            }
        }

        for (i = 0; i < anchors.length; i++) {
            var block = anchors[i];
            var hrefMatch = block.match(/<a\b[^>]*>/i);
            var href = hrefMatch ? attr(hrefMatch[0], 'href') : '';

            if (!href) {
                var anyHref = block.match(/href=["'][^"']*view_video\.php[^"']*["']/i);
                if (anyHref) href = anyHref[0].replace(/^href=["']|["']$/g, '');
            }
            if (!href || !/view_video\.php/i.test(href)) continue;

            var url = abs(href, source.base);
            if (seen[url]) continue;
            seen[url] = true;

            var poster = extractImage(block);
            var title = hrefMatch ? (attr(hrefMatch[0], 'title') || attr(hrefMatch[0], 'aria-label')) : '';

            if (!title) {
                var img = (block.match(/<img\b[^>]*>/i) || [''])[0];
                title = attr(img, 'alt') || attr(img, 'title');
            }
            if (!title) {
                var titleMatch = block.match(/(?:title|videoTitle|video-title)[^>]*>([\s\S]*?)<\//i);
                if (titleMatch) title = textFromHtml(titleMatch[1]);
            }
            if (!poster) {
                var imageMatch = block.match(/https?:[^"'\s<>]+\.(?:jpg|jpeg|png|webp)(?:\?[^"'\s<>]*)?/i);
                if (imageMatch) poster = imageMatch[0];
            }

            if (isJunkCard(title, poster)) continue;

            var duration = extractDuration(block);
            var probe = (title + ' ' + block.slice(0, 600)).toLowerCase();
            var isHd = /(?:^|\W)(?:hd|1080p?|720p?|4k|uhd)(?:$|\W)/i.test(probe);

            items.push({
                id: url,
                title: textFromHtml(title || 'Видео'),
                poster: abs(poster, source.base),
                img: abs(poster, source.base),
                duration: duration,
                hd: isHd,
                source: source.id,
                sourceName: source.name,
                page: url
            });

            if (items.length >= MAX_ITEMS) break;
        }

        log('Pornhub cards:', items.length);
        return items;
    }

    function parseLenporno(html, source) { return parseTube(html, source); }
    function parseEporner(html, source) { return parseTube(html, source); }
    function parseHqporner(html, source) { return parseTube(html, source); }
    function parseTizam(html, source) { return parseTube(html, source); }

    function parseTotalPages(html, source, group) {
        var max = 1;
        var re = /[?&]page=(\d+)/gi;
        var m;

        while ((m = re.exec(html))) {
            var n = parseInt(m[1], 10);
            if (n > max && n < 10000) max = n;
        }

        var pathRe = /\/page\/(\d+)/gi;
        while ((m = pathRe.exec(html))) {
            var pn = parseInt(m[1], 10);
            if (pn > max && pn < 10000) max = pn;
        }

        if (group && group.path) {
            var safePath = group.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            var numRe = new RegExp(safePath + '(\\d+)\\/', 'g');
            while ((m = numRe.exec(html))) {
                var p = parseInt(m[1], 10);
                if (p > max && p < 10000) max = p;
            }
        }
        return max;
    }

    function pageUrl(source, group, page, search) {
        page = Math.max(1, parseInt(page, 10) || 1);

        if (search) {
            if (source.id === 'lenporno' || source.id === 'tizam') {
                return source.base + '/search/?text=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            }
            if (source.id === 'eporner') {
                return source.base + '/search/?q=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            }
            if (source.id === 'hqporner') {
                return source.base + '/?q=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            }
            return source.base + '/video/search?search=' + encodeURIComponent(search) + '&page=' + page;
        }

        if (source.id === 'lenporno' || source.id === 'eporner' || source.id === 'tizam') {
            return source.base + group.path + (page > 1 ? page + '/' : '');
        }

        return source.base + group.path + (group.path.indexOf('?') >= 0 ? '&' : '?') + 'page=' + page;
    }

    /* ------------------------------ STREAMS ------------------------------ */

    function findStreams(html, pageUrlValue) {
        var streams = [];
        var quality = {};
        var seen = {};
        var s = String(html || '').replace(/\\\//g, '/');
        var m;

        function add(raw, label) {
            var url = unescapeUrl(raw).replace(/[\\\"'<>),;]+$/g, '');
            if (url.indexOf('//') === 0) url = 'https:' + url;
            if (!/^https?:\/\//i.test(url)) return;
            if (!/\.(?:m3u8|mp4|m4v|mpd)(?:[?#]|$)/i.test(url)) return;
            if (!seen[url]) { seen[url] = true; streams.push(url); }
            if (label) quality[label] = url;
        }

        var fileRe = /(?:file|src|videoUrl|video_url|url|hls|mp4)\s*[:=]\s*["']([^"']+)["']/gi;
        while ((m = fileRe.exec(s))) add(m[1]);

        var labelFirst = /label\s*:\s*["'](\d{3,4}p)["'][^}]{0,600}?(?:file|src|videoUrl|url)\s*:\s*["']([^"']+)["']/gi;
        while ((m = labelFirst.exec(s))) add(m[2], m[1]);

        var fileFirst = /(?:file|src|videoUrl|url)\s*[:=]\s*["']([^"']+)["'][^}]{0,800}?(?:label|quality)\s*[:=]\s*["']?(\d{3,4})(?:p)?["']?/gi;
        while ((m = fileFirst.exec(s))) add(m[1], String(m[2]).replace(/p$/i, '') + 'p');

        var objectRe = /\{[^{}]{0,3000}\}/g;
        while ((m = objectRe.exec(s))) {
            var objectText = m[0];
            var objectUrl = objectText.match(/(?:file|src|videoUrl|url)\s*[:=]\s*["']([^"']+)["']/i);
            var objectQuality = objectText.match(/(?:label|quality|height)\s*[:=]\s*["']?(\d{3,4})(?:p)?["']?/i);
            if (objectUrl) add(objectUrl[1], objectQuality ? objectQuality[1] + 'p' : '');
        }

        var rawRe = /https?:\\?\/?\\?\/?[^\s"'<>\\]+?\.(?:m3u8|mp4|m4v|mpd)(?:\?[^\s"'<>\\]*)?/gi;
        while ((m = rawRe.exec(s))) add(m[0]);

        var iframe = null;
        var iframeMatch = s.match(/<iframe\b[^>]*src=["']([^"']+)["']/i);
        if (iframeMatch) iframe = abs(iframeMatch[1], pageUrlValue);

        log('streams:', streams.length, 'qualities:', Object.keys(quality).length, 'iframe:', iframe || 'нет');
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
                var qa = (a.match(/(\d{3,4})p/i) || [0, 0])[1];
                var qb = (b.match(/(\d{3,4})p/i) || [0, 0])[1];
                return parseInt(qb, 10) - parseInt(qa, 10);
            });
            return { url: found.streams[0] };
        }
        return null;
    }

    /* ------------------------------- API ------------------------------- */

    var Api = {
        category: function (params, onComplete, onError) {
            var source = getSource(params.source);
            var group = params.search
                ? { id: 'search', title: 'Поиск: ' + params.search, path: '' }
                : getGroup(source, params.group || params.url || 'new');

            var url = pageUrl(source, group, params.page || 1, params.search || '');

            requestText(url, function (html, mode) {
                var results;
                if (source.id === 'pornhub') results = parsePornhub(html, source);
                else if (source.id === 'eporner') results = parseEporner(html, source);
                else if (source.id === 'hqporner') results = parseHqporner(html, source);
                else if (source.id === 'tizam') results = parseTizam(html, source);
                else results = parseLenporno(html, source);

                if (!results.length) {
                    var message = 'HTML получен (' + html.length + ' символов), но карточки не найдены.';
                    log(source.name + ': ' + message, 'mode:', mode);
                    if (onError) onError(message);
                    return;
                }

                results.forEach(function (item) {
                    item.source = source.id;
                    item.group = group.id;
                    item.search = params.search || '';
                    item.img = item.poster || item.img;
                    item.url = item.page;
                });

                onComplete({
                    results: results,
                    total_pages: parseTotalPages(html, source, group),
                    title: group.title,
                    line_type: 'movie',
                    category: group.id,
                    source: source.id,
                    cardClass: function (elem) { return new VideoCard(elem); }
                });
            }, function (error) {
                log('category failed:', url, error);
                if (onError) onError(error);
            });
        },

        video: function (item, callback) {
            if (!item || !item.page) return callback(null);

            requestText(item.page, function (html) {
                var found = findStreams(html, item.page);
                var stream = pickStream(found);
                if (stream && stream.url) return callback(stream);

                if (found && found.iframe) {
                    requestText(found.iframe, function (html2) {
                        callback(pickStream(findStreams(html2, found.iframe)));
                    }, function () { callback(null); }, { noCache: true });
                } else callback(null);
            }, function () { callback(null); }, { noCache: true });
        }
    };

    /* ------------------------------- CARD ------------------------------- */

    function VideoCard(data) {
        this.data = data;
        this.item = null;
        this.$item = null;
        this.img = null;

        this.create = function () {
            var raw = Lampa.Template.js('dosug_card');
            this.$item = $(raw);
            this.item = this.$item[0];
            this.img = this.$item.find('.card__img')[0];

            this.$item.find('.card__title').text(data.title || 'Видео');

            var sourceBadge = this.$item.find('.dosug-badge--source');
            if (sourceBadge.length) sourceBadge.text(String(data.source || 'video').toUpperCase());

            var hdBadge = this.$item.find('.dosug-badge--hd');
            if (hdBadge.length) {
                if (data.hd) hdBadge.show();
                else hdBadge.hide();
            }

            var durationBadge = this.$item.find('.dosug-card__duration');
            if (durationBadge.length) {
                if (data.duration) durationBadge.text(data.duration).show();
                else durationBadge.hide();
            }

            var self = this;
            this.$item.on('hover:focus', function () { if (self.onFocus) self.onFocus(self.item, data); });
            this.$item.on('hover:enter', function () { if (self.onEnter) self.onEnter(self.item, data); });
            if (this.item) this.item.addEventListener('visible', this.visible.bind(this));
            this.image();
        };

        this.image = function () {
            var self = this;
            if (!this.img) return;
            this.img.onload = function () { if (self.item) self.item.classList.add('card--loaded'); };
            this.img.onerror = function () { if (self.img) self.img.src = './img/img_broken.svg'; };
        };

        this.visible = function () {
            if (this.img) this.img.src = data.poster || data.img || './img/img_broken.svg';
            if (this.onVisible) this.onVisible(this.item, data);
        };

        this.destroy = function () {
            if (this.$item) this.$item.off();
            if (this.img) {
                this.img.onload = null;
                this.img.onerror = null;
                this.img.src = '';
            }
            if (this.$item) this.$item.remove();
            this.item = null;
            this.$item = null;
            this.img = null;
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
                Lampa.Noty.show('Не удалось извлечь прямую ссылку на видео. Возможно, сайт изменил плеер.');
                return;
            }

            var data = {
                title: element.title || 'Видео',
                url: stream.url
            };

            if (stream.quality && Object.keys(stream.quality).length > 1) data.quality = stream.quality;

            log('play:', data.url);
            Lampa.Player.play(data);
        });
    }

    /* -------------------------- CATEGORY SCREEN -------------------------- */

    function component_category(object) {
        if (typeof Lampa.InteractionCategory === 'function') {
            var comp = new Lampa.InteractionCategory(object);

            comp.create = function () {
                var self = this;
                if (this.activity && this.activity.loader) this.activity.loader(true);

                Api.category(object, function (data) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    self.build(data);
                    try { self.render().find('.category-full').addClass('mapping--grid'); } catch (e) {}
                }, function (error) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    log('category error:', error);
                    if (self.empty) self.empty();
                    Lampa.Noty.show(String(error || 'Не удалось загрузить каталог').slice(0, 180));
                });
            };

            comp.nextPageReuest = function (params, resolve, reject) {
                var next = {};
                Object.keys(object).forEach(function (key) { next[key] = object[key]; });
                next.page = params.page || (object.page || 1) + 1;
                Api.category(next, resolve.bind(comp), reject.bind(comp));
            };

            comp.cardRender = function (params, element, card) {
                card.onMenu = false;
                card.onEnter = function () { playVideo(element); };
            };

            return comp;
        }

        return {
            create: function () {
                Lampa.Noty.show('Не удалось создать экран каталога: API Category недоступен.');
                return $('<div class="empty">Каталог недоступен в этой версии Lampa</div>');
            },
            render: function () { return $('<div></div>'); },
            destroy: function () {}
        };
    }

    /* ------------------------------- MENUS ------------------------------- */

    function restoreContent() {
        try { Lampa.Controller.toggle('content'); } catch (e) {}
    }

    function openSelect(title, items, onSelect) {
        Lampa.Select.show({ title: title, items: items, onSelect: onSelect, onBack: restoreContent });
    }

    function openCategory(sourceId, groupId, search, page) {
        var source = getSource(sourceId);
        var group = groupId === 'search'
            ? { id: 'search', title: 'Поиск: ' + search, path: '' }
            : getGroup(source, groupId);

        Lampa.Activity.push({
            url: group.id,
            title: 'Lampa Adult · ' + source.name + ' · ' + group.title,
            component: 'dosug_category',
            page: page || 1,
            source: source.id,
            group: group.id,
            search: search || ''
        });
    }

    function openDefaultCatalog() {
        var source = getSource();
        openCategory(source.id, source.groups[0].id, '', 1);
    }

    function showRootMenu() {
        var source = getSource();
        var mode = storageGet(STORAGE_MODE, 'auto');
        var modeTitle = {
            auto: 'Авто', direct: 'Только напрямую', cors: 'Только cors.dev',
            allorigins: 'Только AllOrigins', corsproxy: 'Только corsproxy.io'
        }[mode] || 'Авто';

        var items = [
            { title: 'Открыть каталог (' + source.name + ' · ' + source.groups[0].title + ')', action: 'catalog' },
            { title: 'Источник: ' + source.name + (source.experimental ? ' (эксп.)' : ''), action: 'source' },
            { title: 'Группы / разделы', action: 'groups' },
            { title: 'Поиск на ' + source.name, action: 'search' },
            { title: 'Режим соединения: ' + modeTitle, action: 'mode' },
            { title: 'Диагностика и проверка', action: 'diagnostics' }
        ];

        openSelect('Lampa Adult · ' + VERSION, items, function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                if (item.action === 'catalog') openDefaultCatalog();
                else if (item.action === 'source') showSourceSelect();
                else if (item.action === 'groups') showGroupSelect();
                else if (item.action === 'search') startSearch();
                else if (item.action === 'mode') showModeSelect();
                else if (item.action === 'diagnostics') runDiagnostics();
            }, 100);
        });
    }

    function showSourceSelect() {
        var items = SOURCES.map(function (source) {
            return {
                title: source.name + (source.experimental ? ' · экспериментальный' : ''),
                subtitle: source.id === 'lenporno' ? 'Основной источник' : 'Зависит от сети/зеркала',
                selected: source.id === getSource().id,
                source: source.id
            };
        });

        openSelect('Выбор источника', items, function (item) {
            storageSet(STORAGE_SOURCE, item.source);
            Lampa.Select.close();
            Lampa.Noty.show('Источник: ' + getSource(item.source).name);
            setTimeout(showGroupSelect, 120);
        });
    }

    function showGroupSelect() {
        var source = getSource();
        var items = source.groups.map(function (group) { return { title: group.title, group: group.id }; });

        openSelect(source.name + ' · разделы', items, function (item) {
            Lampa.Select.close();
            setTimeout(function () { openCategory(source.id, item.group, '', 1); }, 100);
        });
    }

    function showModeSelect() {
        var options = [
            { title: 'Авто (рекомендуется)', mode: 'auto' },
            { title: 'Только напрямую', mode: 'direct' },
            { title: 'Только cors.dev', mode: 'cors' },
            { title: 'Только AllOrigins', mode: 'allorigins' },
            { title: 'Только corsproxy.io', mode: 'corsproxy' }
        ];

        openSelect('Режим соединения', options, function (item) {
            storageSet(STORAGE_MODE, item.mode);
            Lampa.Select.close();
            Lampa.Noty.show('Режим сохранён');
            setTimeout(showRootMenu, 120);
        });
    }

    function inputDialog(title, callback) {
        if (Lampa.Input && typeof Lampa.Input.edit === 'function') {
            Lampa.Input.edit({ title: title, value: '', free: true, nosave: true }, function (value) {
                callback(String(value || '').trim());
            });
        } else if (Lampa.Input && typeof Lampa.Input.show === 'function') {
            Lampa.Input.show({
                title: title, value: '',
                onSelect: function (value) { callback(String(value || '').trim()); },
                onBack: restoreContent
            });
        } else {
            var value = window.prompt(title, '');
            callback(value === null ? '' : String(value).trim());
        }
    }

    function startSearch() {
        var source = getSource();
        inputDialog('Поиск на ' + source.name, function (query) {
            if (!query) return;
            openCategory(source.id, 'search', query, 1);
        });
    }

    /* ----------------------------- DIAGNOSTICS ----------------------------- */

    function responseSummary(body, kind, source) {
        var html = String(body || '');
        if (isChallenge(html)) return 'Ответ есть, но CAPTCHA/Cloudflare (' + html.length + ' симв.)';

        var count = 0;
        if (kind === 'lenporno') count = parseLenporno(html, source).length;
        else if (kind === 'pornhub') count = parsePornhub(html, source).length;
        else if (kind === 'eporner') count = parseEporner(html, source).length;
        else if (kind === 'hqporner') count = parseHqporner(html, source).length;
        else if (kind === 'tizam') count = parseTizam(html, source).length;
        return 'HTML: ' + html.length + ' · карточек: ' + count;
    }

    function runDiagnostics() {
        var lp = getSource('lenporno');
        var ph = getSource('pornhub');
        var ep = getSource('eporner');
        var hq = getSource('hqporner');
        var tz = getSource('tizam');

        var tests = [
            { label: 'Lenporno · direct', url: lp.base + '/new-update/', mode: 'direct', kind: 'lenporno', source: lp },
            { label: 'Lenporno · cors.dev', url: lp.base + '/new-update/', mode: 'cors', kind: 'lenporno', source: lp },
            { label: 'Lenporno · AllOrigins', url: lp.base + '/new-update/', mode: 'allorigins', kind: 'lenporno', source: lp },
            { label: 'Pornhub · direct', url: ph.base + '/video?o=mr', mode: 'direct', kind: 'pornhub', source: ph },
            { label: 'Eporner · direct', url: ep.base + '/new/', mode: 'direct', kind: 'eporner', source: ep },
            { label: 'HQPorner · direct', url: hq.base + '/new', mode: 'direct', kind: 'hqporner', source: hq },
            { label: 'Tizam · direct', url: tz.base + '/new/', mode: 'direct', kind: 'tizam', source: tz }
        ];

        var results = [];
        var finished = 0;
        var firstCard = null;

        Lampa.Loading.start();

        tests.forEach(function (test, index) {
            requestSingle(test.url, test.mode, function (body) {
                results[index] = test.label + ' — ' + responseSummary(body, test.kind, test.source);
                if (!firstCard && test.kind === 'lenporno') {
                    var cards = parseLenporno(body, test.source);
                    if (cards.length) firstCard = cards[0];
                }
                done();
            }, function (error) {
                results[index] = test.label + ' — ОШИБКА: ' + String(error || 'нет ответа').slice(0, 90);
                done();
            });
        });

        function done() {
            finished++;
            if (finished < tests.length) return;
            Lampa.Loading.stop();

            var items = results.map(function (line) { return { title: line }; });
            items.push({ title: 'Последний успешный режим: ' + storageGet(STORAGE_LAST_MODE, 'пока нет') });
            items.push({ title: 'HTTPS используется для ссылок и прокси-запросов' });

            if (firstCard) {
                items.push({ title: 'Постер: ' + String(firstCard.poster || '').slice(0, 85) });
                items.push({
                    title: 'Открыть первую найденную карточку (тест)',
                    action: 'play_first',
                    card: firstCard
                });
            }

            items.push({ title: 'Повторить диагностику', action: 'retry' });

            Lampa.Select.show({
                title: 'Диагностика · Lampa Adult ' + VERSION,
                items: items,
                onSelect: function (item) {
                    if (item.action === 'play_first' && item.card) playVideo(item.card);
                    else if (item.action === 'retry') runDiagnostics();
                },
                onBack: restoreContent
            });
        }
    }

    /* ------------------------------- STYLES ------------------------------ */

    function injectStyles() {
        if (window.dosug_styles_ready) return;
        window.dosug_styles_ready = true;

        var css = ''
            + '.category-full .dosug-card{width:20% !important;max-width:20% !important;flex:0 0 20% !important;padding:0.35em !important;box-sizing:border-box !important;}'
            + '.dosug-card .card__view{position:relative !important;width:100% !important;padding-top:56.25% !important;overflow:hidden !important;border-radius:0.45em !important;background:#1d1d1d !important;}'
            + '.dosug-card .card__img{position:absolute !important;top:0 !important;left:0 !important;width:100% !important;height:100% !important;object-fit:cover !important;}'
            + '.dosug-card .card__title{margin-top:0.25em !important;font-size:0.72em !important;line-height:1.15 !important;max-height:2.3em !important;overflow:hidden !important;}'
            + '.dosug-card__badges{position:absolute;top:0.3em;left:0.3em;display:flex;gap:0.2em;z-index:2;}'
            + '.dosug-badge{background:rgba(0,0,0,0.68);color:#fff;padding:0.08em 0.35em;border-radius:0.25em;font-size:0.52em;font-weight:700;}'
            + '.dosug-badge--hd{background:#e91e63;}'
            + '.dosug-card__duration{position:absolute;right:0.3em;bottom:0.3em;background:rgba(0,0,0,0.78);color:#fff;padding:0.08em 0.35em;border-radius:0.25em;font-size:0.56em;z-index:2;}'
            + '@media screen and (max-width:1199px){.category-full .dosug-card{width:33.333% !important;max-width:33.333% !important;flex:0 0 33.333% !important;}}'
            + '@media screen and (max-width:767px){.category-full .dosug-card{width:50% !important;max-width:50% !important;flex:0 0 50% !important;}}';

        $('head').append('<style id="dosug-grid-fix">' + css + '</style>');
    }

    /* ------------------------------ REGISTER ------------------------------ */

    function startPlugin() {
        var manifest = {
            type: 'video',
            version: VERSION,
            name: 'Lampa Adult',
            description: 'Каталоги Lenporno + Eporner / HQPorner / Tizam / Pornhub (эксп.)',
            component: 'dosug'
        };

        if (Lampa.Manifest) Lampa.Manifest.plugins = manifest;

        injectStyles();

        try {
            if (!$('meta[name="referrer"]').length) {
                $('head').append('<meta name="referrer" content="no-referrer">');
            }
        } catch (e) {}

        if (Lampa.Component && Lampa.Component.add) {
            if (!Lampa.Component.get || !Lampa.Component.get('dosug_category')) {
                Lampa.Component.add('dosug_category', component_category);
            }
        }

        Lampa.Template.add('dosug_card',
            '<div class="card selector layer--visible layer--render dosug-card">' +
            '<div class="card__view">' +
            '<img src="./img/img_load.svg" class="card__img">' +
            '<div class="dosug-card__badges">' +
            '<span class="dosug-badge dosug-badge--source"></span>' +
            '<span class="dosug-badge dosug-badge--hd" style="display:none;">HD</span>' +
            '</div>' +
            '<div class="dosug-card__duration" style="display:none;"></div>' +
            '</div>' +
            '<div class="card__title"></div>' +
            '</div>'
        );

        function addMenu() {
            var list = $('.menu .menu__list').eq(0);
            if (!list.length || list.find('.dosug-menu-item').length) return;

            var icon = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';

            var button = $('<li class="menu__item selector dosug-menu-item">' +
                '<div class="menu__ico">' + icon + '</div>' +
                '<div class="menu__text">Lampa Adult</div>' +
                '</li>');

            button.on('hover:enter', showRootMenu);
            button.on('hover:long', runDiagnostics);
            list.append(button);
        }

        if (window.appready) addMenu();
        else {
            Lampa.Listener.follow('app', function (event) {
                if (event.type === 'ready') addMenu();
            });
        }

        log('plugin loaded', VERSION);
    }

    if (window.appready) startPlugin();
    else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') startPlugin();
        });
    }
})();/**
 * Lampa plugin: «Lampa Adult» v0.4.2
 * Основной источник: Lenporno
 * Дополнительно: Eporner, HQPorner, Tizam, Pornhub (экспериментально)
 */
(function () {
    'use strict';

    if (window.plugin_dosug_ready) return;
    window.plugin_dosug_ready = true;

    var VERSION = '0.4.2';
    var DEBUG = true;
    var CACHE_TTL = 3 * 60 * 1000;
    var MAX_ITEMS = 72;
    var REQUEST_TIMEOUT = 14000;

    var STORAGE_SOURCE = 'dosug_v042_source';
    var STORAGE_MODE = 'dosug_v042_network_mode';
    var STORAGE_LAST_MODE = 'dosug_v042_last_success_mode';

    var PROXY_CORS = 'https://proxy.cors.dev/';
    var PROXY_ALLORIGINS = 'https://api.allorigins.win/raw?url=';
    var PROXY_CORSPROXY = 'https://corsproxy.io/?';

    var cache = {};
    var RequestClass = (window.Lampa && (Lampa.Reguest || Lampa.Network)) || null;

    var SOURCES = [
        {
            id: 'lenporno', name: 'Lenporno', base: 'https://my.lenporno.live', experimental: false, hdGroup: 'hd',
            groups: [
                { id: 'new', title: 'Новинки', path: '/new-update/' },
                { id: 'popular', title: 'Популярное', path: '/most-popular/' },
                { id: 'best', title: 'Лучшее', path: '/the-best/' },
                { id: 'hd', title: 'Full HD', path: '/full-hd/' }
            ]
        },
        {
            id: 'eporner', name: 'Eporner', base: 'https://www.eporner.com', experimental: true, hdGroup: 'hd',
            groups: [
                { id: 'new', title: 'Новинки', path: '/new/' },
                { id: 'popular', title: 'Популярное', path: '/top/' },
                { id: 'best', title: 'Лучшее', path: '/best/' },
                { id: 'hd', title: 'HD', path: '/hd/' }
            ]
        },
        {
            id: 'hqporner', name: 'HQPorner', base: 'https://hqporner.com', experimental: true, hdGroup: 'hd',
            groups: [
                { id: 'new', title: 'Новинки', path: '/newest' },
                { id: 'popular', title: 'Топ', path: '/top' },
                { id: 'best', title: 'Лучшее', path: '/best' },
                { id: 'hd', title: 'HD', path: '/hd' }
            ]
        },
        {
            id: 'tizam', name: 'Tizam',
            base: 'https://tizam.org', // при смене зеркала можно обновить домен здесь
            experimental: true, hdGroup: 'hd',
            groups: [
                { id: 'new', title: 'Новинки', path: '/new/' },
                { id: 'popular', title: 'Популярное', path: '/popular/' },
                { id: 'best', title: 'Лучшее', path: '/best/' },
                { id: 'hd', title: 'HD', path: '/hd/' }
            ]
        },
        {
            id: 'pornhub', name: 'Pornhub', base: 'https://www.pornhub.com', experimental: true, hdGroup: 'long',
            groups: [
                { id: 'new', title: 'Новинки', path: '/video?o=mr' },
                { id: 'popular', title: 'Популярное', path: '/video?o=mv' },
                { id: 'best', title: 'Лучшее', path: '/video?o=tr' },
                { id: 'long', title: 'Длинные', path: '/video?o=lg' }
            ]
        }
    ];

    function log() {
        if (!DEBUG || !window.console) return;
        var args = ['[Lampa Adult ' + VERSION + ']'].concat(Array.prototype.slice.call(arguments));
        console.log.apply(console, args);
    }

    function storageGet(key, fallback) {
        try {
            var value = Lampa.Storage.get(key, fallback);
            return (value === undefined || value === null) ? fallback : value;
        } catch (e) { return fallback; }
    }

    function storageSet(key, value) {
        try { Lampa.Storage.set(key, value); } catch (e) {}
    }

    function getSource(id) {
        var key = id || storageGet(STORAGE_SOURCE, 'lenporno');
        for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].id === key) return SOURCES[i];
        return SOURCES[0];
    }

    function getGroup(source, id) {
        for (var i = 0; i < source.groups.length; i++) if (source.groups[i].id === id) return source.groups[i];
        return source.groups[0];
    }

    function decode(value) {
        return String(value || '')
            .replace(/&quot;/gi, '"')
            .replace(/&#0?39;|&apos;/gi, "'")
            .replace(/&#x27;/gi, "'")
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&amp;/gi, '&')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003d/gi, '=')
            .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
            .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
    }

    function unescapeUrl(value) {
        return decode(String(value || '')
            .replace(/\\\//g, '/')
            .replace(/\\u002f/gi, '/')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003d/gi, '='));
    }

    function attr(tag, name) {
        var re = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
        var m = String(tag || '').match(re);
        return m ? decode(m[1] || m[2] || m[3] || '') : '';
    }

    function abs(url, base) {
        if (!url) return '';
        url = decode(String(url).replace(/^\s+|\s+$/g, '').replace(/^['"]|['"]$/g, ''));
        if (/^(data:|blob:|javascript:)/i.test(url)) return '';
        if (/^https?:\/\//i.test(url)) return url;
        if (url.indexOf('//') === 0) return 'https:' + url;
        var host = String(base || '').match(/^(https?:\/\/[^\/]+)/i);
        if (!host) return url;
        if (url.charAt(0) === '/') return host[1] + url;
        return host[1] + '/' + url.replace(/^\.\//, '');
    }

    function textFromHtml(value) {
        return decode(String(value || '')
            .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')).trim();
    }

    function isChallenge(html) {
        var s = String(html || '').slice(0, 60000).toLowerCase();
        var head = s.slice(0, 2500);
        return s.indexOf('just a moment') >= 0 ||
            s.indexOf('cf-chl-') >= 0 ||
            s.indexOf('cloudflare ray id') >= 0 ||
            s.indexOf('verify you are human') >= 0 ||
            s.indexOf('captcha') >= 0 ||
            s.indexOf('access denied') >= 0 ||
            /^(?:\s|<[^>]+>)*(?:403 forbidden|forbidden|502 bad gateway|503 service unavailable|504 gateway timeout)/i.test(head) ||
            s.indexOf('upstream_unreachable') >= 0 ||
            s.indexOf('service_unavailable') >= 0 ||
            s.indexOf('rate_limited') >= 0 ||
            s.indexOf('owner_opted_out') >= 0;
    }

    function networkModes() {
        var mode = storageGet(STORAGE_MODE, 'auto');
        if (mode === 'direct') return ['direct'];
        if (mode === 'cors') return ['cors'];
        if (mode === 'allorigins') return ['allorigins'];
        if (mode === 'corsproxy') return ['corsproxy'];
        return ['direct', 'cors', 'allorigins', 'corsproxy'];
    }

    function buildRequestUrl(url, mode) {
        if (mode === 'cors') return PROXY_CORS + url;
        if (mode === 'allorigins') return PROXY_ALLORIGINS + encodeURIComponent(url);
        if (mode === 'corsproxy') return PROXY_CORSPROXY + encodeURIComponent(url);
        return url;
    }

    function cacheGet(key) {
        var item = cache[key];
        if (!item) return null;
        if (Date.now() - item.ts > CACHE_TTL) { delete cache[key]; return null; }
        return item.data;
    }

    function cacheSet(key, data) { cache[key] = { ts: Date.now(), data: data }; }

    function requestSingle(url, mode, onSuccess, onError) {
        var finalUrl = buildRequestUrl(url, mode);
        if (!RequestClass) { if (onError) onError('В этой версии Lampa нет Reguest/Network'); return; }

        var req = new RequestClass();
        var method = req.native || req.quiet || req.silent;
        if (!method) { if (onError) onError('В Lampa не найден сетевой метод'); return; }

        method.call(req, finalUrl, function (data) {
            onSuccess(String(data === undefined || data === null ? '' : data));
        }, function (xhr, exception) {
            var message = 'Сетевая ошибка';
            try { message = req.errorDecode ? req.errorDecode(xhr, exception) : message; }
            catch (e) { if (xhr && xhr.status) message += ' HTTP ' + xhr.status; }
            if (onError) onError(message);
        }, false, { dataType: 'text', timeout: REQUEST_TIMEOUT });
    }

    function requestText(url, onSuccess, onError, options) {
        options = options || {};
        var cached = options.noCache ? null : cacheGet(url);
        if (cached !== null) { onSuccess(cached, 'cache'); return; }

        var modes = networkModes();
        var last = storageGet(STORAGE_LAST_MODE, '');
        if (last && modes.indexOf(last) > 0) {
            modes = [last].concat(modes.filter(function (m) { return m !== last; }));
        }

        var lastError = 'Нет ответа';

        function attempt(index) {
            if (index >= modes.length) { if (onError) onError(lastError); return; }

            var mode = modes[index];
            requestSingle(url, mode, function (html) {
                if (html.length < 40 || isChallenge(html)) {
                    lastError = html.length < 40 ? 'Слишком короткий ответ (' + html.length + ')' : 'Страница проверки / блокировки';
                    log('bad response:', mode, lastError);
                    attempt(index + 1);
                    return;
                }
                storageSet(STORAGE_LAST_MODE, mode);
                if (!options.noCache) cacheSet(url, html);
                log('ok:', mode, url, html.length);
                onSuccess(html, mode);
            }, function (error) {
                lastError = error || 'Ошибка запроса';
                log('fail:', mode, lastError);
                attempt(index + 1);
            });
        }

        attempt(0);
    }

    /* ----------------------------- PARSERS ----------------------------- */

    function extractImage(block) {
        var tags = String(block || '').match(/<img\b[^>]*>/gi) || [];
        for (var i = 0; i < tags.length; i++) {
            var value = attr(tags[i], 'data-src') ||
                attr(tags[i], 'data-original') ||
                attr(tags[i], 'data-lazy-src') ||
                attr(tags[i], 'data-mediumthumb') ||
                attr(tags[i], 'data-srcset') ||
                attr(tags[i], 'srcset') ||
                attr(tags[i], 'src');
            if (value && value.indexOf(' ') >= 0) value = value.split(' ')[0];
            if (value && !/img_load|blank\.(gif|png)|placeholder|spinner|loading|data:image/i.test(value)) {
                return value;
            }
        }
        return '';
    }

    function extractDuration(block) {
        var s = String(block || '');
        var m = s.match(/(?:mbtime|duration|time|length|video-duration|card__duration)[^>]*>\s*([0-9:\s]{2,12})</i) ||
            s.match(/\b(\d{1,3}:\d{2}(?::\d{2})?)\b/);
        return m ? textFromHtml(m[1]) : '';
    }

    function isJunkCard(title, poster) {
        var probe = (String(title || '') + ' ' + String(poster || '')).toLowerCase();
        return /\b(logo|logotip|icon|banner|sprite|pixel|blank|spinner)\b/.test(probe);
    }

    function isValidVideoUrl(href, source) {
        var h = String(href || '');
        if (!h || h === '#' || /^(javascript:|mailto:|tel:)/i.test(h)) return false;

        if (source.id === 'pornhub') return /view_video\.php\?[^"']*viewkey=/i.test(h);
        if (source.id === 'eporner') return /\/video-[a-z0-9]+/i.test(h);
        if (source.id === 'hqporner') return /\/video\/[a-z0-9]/i.test(h);

        var path = h.split('?')[0].split('#')[0];
        if (/^\/(?:new-update|most-popular|the-best|full-hd|new|popular|best|hd|top|newest|search|tag|tags|category|categories|page|pornstars|channels|login|register|premium|random)\/?$/i.test(path)) return false;
        var slug = path.split('/').filter(Boolean).pop() || '';
        if (!slug || /^(new-update|most-popular|the-best|full-hd|new|popular|best|hd|top|newest|search|tag|category|page)$/i.test(slug)) return false;
        return true;
    }

    function parseTube(html, source) {
        var items = [];
        var seen = {};
        var re = /<a\b[^>]*>[\s\S]{0,8000}?<\/a>/gi;
        var m;

        while ((m = re.exec(html))) {
            var block = m[0];
            var open = block.match(/^<a\b[^>]*>/i);
            if (!open) continue;

            var href = attr(open[0], 'href');
            if (!isValidVideoUrl(href, source)) continue;

            var poster = extractImage(block);
            if (!poster) continue;

            var url = abs(href, source.base);
            if (seen[url]) continue;
            seen[url] = true;

            var title = attr(open[0], 'title') || attr(open[0], 'aria-label');
            if (!title) {
                var img = (block.match(/<img\b[^>]*>/i) || [''])[0];
                title = attr(img, 'alt') || attr(img, 'title');
            }
            if (!title) {
                var titleMatch = block.match(/(?:card__title|preview_title|video-title|mbtitle|title|h5|h4|h3)[^>]*>([\s\S]*?)<\//i);
                if (titleMatch) title = textFromHtml(titleMatch[1]);
            }

            if (isJunkCard(title, poster)) continue;

            var duration = extractDuration(block);
            var probe = (title + ' ' + block.slice(0, 600)).toLowerCase();
            var isHd = /(?:^|\W)(?:hd|1080p?|720p?|4k|uhd)(?:$|\W)/i.test(probe) || source.id === 'hqporner';

            items.push({
                id: url,
                title: textFromHtml(title || 'Видео'),
                poster: abs(poster, source.base),
                img: abs(poster, source.base),
                duration: duration,
                hd: isHd,
                source: source.id,
                sourceName: source.name,
                page: url
            });

            if (items.length >= MAX_ITEMS) break;
        }

        log(source.name + ' cards:', items.length);
        return items;
    }

    function parsePornhub(html, source) {
        var items = [];
        var seen = {};
        var blocks = String(html || '').match(/<li\b[^>]*>[\s\S]{0,14000}?<\/li>/gi) || [];
        var anchors = [];
        var i;

        for (i = 0; i < blocks.length; i++) {
            if (/view_video\.php\?[^"']*viewkey=/i.test(blocks[i])) anchors.push(blocks[i]);
        }

        if (!anchors.length) {
            var re = /<a\b[^>]*>[\s\S]{0,8000}?<\/a>/gi;
            var a;
            while ((a = re.exec(html))) {
                if (/view_video\.php\?[^"']*viewkey=/i.test(a[0])) anchors.push(a[0]);
            }
        }

        for (i = 0; i < anchors.length; i++) {
            var block = anchors[i];
            var hrefMatch = block.match(/<a\b[^>]*>/i);
            var href = hrefMatch ? attr(hrefMatch[0], 'href') : '';

            if (!href) {
                var anyHref = block.match(/href=["'][^"']*view_video\.php[^"']*["']/i);
                if (anyHref) href = anyHref[0].replace(/^href=["']|["']$/g, '');
            }
            if (!href || !/view_video\.php/i.test(href)) continue;

            var url = abs(href, source.base);
            if (seen[url]) continue;
            seen[url] = true;

            var poster = extractImage(block);
            var title = hrefMatch ? (attr(hrefMatch[0], 'title') || attr(hrefMatch[0], 'aria-label')) : '';

            if (!title) {
                var img = (block.match(/<img\b[^>]*>/i) || [''])[0];
                title = attr(img, 'alt') || attr(img, 'title');
            }
            if (!title) {
                var titleMatch = block.match(/(?:title|videoTitle|video-title)[^>]*>([\s\S]*?)<\//i);
                if (titleMatch) title = textFromHtml(titleMatch[1]);
            }
            if (!poster) {
                var imageMatch = block.match(/https?:[^"'\s<>]+\.(?:jpg|jpeg|png|webp)(?:\?[^"'\s<>]*)?/i);
                if (imageMatch) poster = imageMatch[0];
            }

            if (isJunkCard(title, poster)) continue;

            var duration = extractDuration(block);
            var probe = (title + ' ' + block.slice(0, 600)).toLowerCase();
            var isHd = /(?:^|\W)(?:hd|1080p?|720p?|4k|uhd)(?:$|\W)/i.test(probe);

            items.push({
                id: url,
                title: textFromHtml(title || 'Видео'),
                poster: abs(poster, source.base),
                img: abs(poster, source.base),
                duration: duration,
                hd: isHd,
                source: source.id,
                sourceName: source.name,
                page: url
            });

            if (items.length >= MAX_ITEMS) break;
        }

        log('Pornhub cards:', items.length);
        return items;
    }

    function parseLenporno(html, source) { return parseTube(html, source); }
    function parseEporner(html, source) { return parseTube(html, source); }
    function parseHqporner(html, source) { return parseTube(html, source); }
    function parseTizam(html, source) { return parseTube(html, source); }

    function parseTotalPages(html, source, group) {
        var max = 1;
        var re = /[?&]page=(\d+)/gi;
        var m;

        while ((m = re.exec(html))) {
            var n = parseInt(m[1], 10);
            if (n > max && n < 10000) max = n;
        }

        var pathRe = /\/page\/(\d+)/gi;
        while ((m = pathRe.exec(html))) {
            var pn = parseInt(m[1], 10);
            if (pn > max && pn < 10000) max = pn;
        }

        if (group && group.path) {
            var safePath = group.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            var numRe = new RegExp(safePath + '(\\d+)\\/', 'g');
            while ((m = numRe.exec(html))) {
                var p = parseInt(m[1], 10);
                if (p > max && p < 10000) max = p;
            }
        }
        return max;
    }

    function pageUrl(source, group, page, search) {
        page = Math.max(1, parseInt(page, 10) || 1);

        if (search) {
            if (source.id === 'lenporno' || source.id === 'tizam') {
                return source.base + '/search/?text=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            }
            if (source.id === 'eporner') {
                return source.base + '/search/?q=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            }
            if (source.id === 'hqporner') {
                return source.base + '/?q=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            }
            return source.base + '/video/search?search=' + encodeURIComponent(search) + '&page=' + page;
        }

        if (source.id === 'lenporno' || source.id === 'eporner' || source.id === 'tizam') {
            return source.base + group.path + (page > 1 ? page + '/' : '');
        }

        return source.base + group.path + (group.path.indexOf('?') >= 0 ? '&' : '?') + 'page=' + page;
    }

    /* ------------------------------ STREAMS ------------------------------ */

    function findStreams(html, pageUrlValue) {
        var streams = [];
        var quality = {};
        var seen = {};
        var s = String(html || '').replace(/\\\//g, '/');
        var m;

        function add(raw, label) {
            var url = unescapeUrl(raw).replace(/[\\\"'<>),;]+$/g, '');
            if (url.indexOf('//') === 0) url = 'https:' + url;
            if (!/^https?:\/\//i.test(url)) return;
            if (!/\.(?:m3u8|mp4|m4v|mpd)(?:[?#]|$)/i.test(url)) return;
            if (!seen[url]) { seen[url] = true; streams.push(url); }
            if (label) quality[label] = url;
        }

        var fileRe = /(?:file|src|videoUrl|video_url|url|hls|mp4)\s*[:=]\s*["']([^"']+)["']/gi;
        while ((m = fileRe.exec(s))) add(m[1]);

        var labelFirst = /label\s*:\s*["'](\d{3,4}p)["'][^}]{0,600}?(?:file|src|videoUrl|url)\s*:\s*["']([^"']+)["']/gi;
        while ((m = labelFirst.exec(s))) add(m[2], m[1]);

        var fileFirst = /(?:file|src|videoUrl|url)\s*[:=]\s*["']([^"']+)["'][^}]{0,800}?(?:label|quality)\s*[:=]\s*["']?(\d{3,4})(?:p)?["']?/gi;
        while ((m = fileFirst.exec(s))) add(m[1], String(m[2]).replace(/p$/i, '') + 'p');

        var objectRe = /\{[^{}]{0,3000}\}/g;
        while ((m = objectRe.exec(s))) {
            var objectText = m[0];
            var objectUrl = objectText.match(/(?:file|src|videoUrl|url)\s*[:=]\s*["']([^"']+)["']/i);
            var objectQuality = objectText.match(/(?:label|quality|height)\s*[:=]\s*["']?(\d{3,4})(?:p)?["']?/i);
            if (objectUrl) add(objectUrl[1], objectQuality ? objectQuality[1] + 'p' : '');
        }

        var rawRe = /https?:\\?\/?\\?\/?[^\s"'<>\\]+?\.(?:m3u8|mp4|m4v|mpd)(?:\?[^\s"'<>\\]*)?/gi;
        while ((m = rawRe.exec(s))) add(m[0]);

        var iframe = null;
        var iframeMatch = s.match(/<iframe\b[^>]*src=["']([^"']+)["']/i);
        if (iframeMatch) iframe = abs(iframeMatch[1], pageUrlValue);

        log('streams:', streams.length, 'qualities:', Object.keys(quality).length, 'iframe:', iframe || 'нет');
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
                var qa = (a.match(/(\d{3,4})p/i) || [0, 0])[1];
                var qb = (b.match(/(\d{3,4})p/i) || [0, 0])[1];
                return parseInt(qb, 10) - parseInt(qa, 10);
            });
            return { url: found.streams[0] };
        }
        return null;
    }

    /* ------------------------------- API ------------------------------- */

    var Api = {
        category: function (params, onComplete, onError) {
            var source = getSource(params.source);
            var group = params.search
                ? { id: 'search', title: 'Поиск: ' + params.search, path: '' }
                : getGroup(source, params.group || params.url || 'new');

            var url = pageUrl(source, group, params.page || 1, params.search || '');

            requestText(url, function (html, mode) {
                var results;
                if (source.id === 'pornhub') results = parsePornhub(html, source);
                else if (source.id === 'eporner') results = parseEporner(html, source);
                else if (source.id === 'hqporner') results = parseHqporner(html, source);
                else if (source.id === 'tizam') results = parseTizam(html, source);
                else results = parseLenporno(html, source);

                if (!results.length) {
                    var message = 'HTML получен (' + html.length + ' символов), но карточки не найдены.';
                    log(source.name + ': ' + message, 'mode:', mode);
                    if (onError) onError(message);
                    return;
                }

                results.forEach(function (item) {
                    item.source = source.id;
                    item.group = group.id;
                    item.search = params.search || '';
                    item.img = item.poster || item.img;
                    item.url = item.page;
                });

                onComplete({
                    results: results,
                    total_pages: parseTotalPages(html, source, group),
                    title: group.title,
                    line_type: 'movie',
                    category: group.id,
                    source: source.id,
                    cardClass: function (elem) { return new VideoCard(elem); }
                });
            }, function (error) {
                log('category failed:', url, error);
                if (onError) onError(error);
            });
        },

        video: function (item, callback) {
            if (!item || !item.page) return callback(null);

            requestText(item.page, function (html) {
                var found = findStreams(html, item.page);
                var stream = pickStream(found);
                if (stream && stream.url) return callback(stream);

                if (found && found.iframe) {
                    requestText(found.iframe, function (html2) {
                        callback(pickStream(findStreams(html2, found.iframe)));
                    }, function () { callback(null); }, { noCache: true });
                } else callback(null);
            }, function () { callback(null); }, { noCache: true });
        }
    };

    /* ------------------------------- CARD ------------------------------- */

    function VideoCard(data) {
        this.data = data;
        this.item = null;
        this.$item = null;
        this.img = null;

        this.create = function () {
            var raw = Lampa.Template.js('dosug_card');
            this.$item = $(raw);
            this.item = this.$item[0];
            this.img = this.$item.find('.card__img')[0];

            this.$item.find('.card__title').text(data.title || 'Видео');

            var sourceBadge = this.$item.find('.dosug-badge--source');
            if (sourceBadge.length) sourceBadge.text(String(data.source || 'video').toUpperCase());

            var hdBadge = this.$item.find('.dosug-badge--hd');
            if (hdBadge.length) {
                if (data.hd) hdBadge.show();
                else hdBadge.hide();
            }

            var durationBadge = this.$item.find('.dosug-card__duration');
            if (durationBadge.length) {
                if (data.duration) durationBadge.text(data.duration).show();
                else durationBadge.hide();
            }

            var self = this;
            this.$item.on('hover:focus', function () { if (self.onFocus) self.onFocus(self.item, data); });
            this.$item.on('hover:enter', function () { if (self.onEnter) self.onEnter(self.item, data); });
            if (this.item) this.item.addEventListener('visible', this.visible.bind(this));
            this.image();
        };

        this.image = function () {
            var self = this;
            if (!this.img) return;
            this.img.onload = function () { if (self.item) self.item.classList.add('card--loaded'); };
            this.img.onerror = function () { if (self.img) self.img.src = './img/img_broken.svg'; };
        };

        this.visible = function () {
            if (this.img) this.img.src = data.poster || data.img || './img/img_broken.svg';
            if (this.onVisible) this.onVisible(this.item, data);
        };

        this.destroy = function () {
            if (this.$item) this.$item.off();
            if (this.img) {
                this.img.onload = null;
                this.img.onerror = null;
                this.img.src = '';
            }
            if (this.$item) this.$item.remove();
            this.item = null;
            this.$item = null;
            this.img = null;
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
                Lampa.Noty.show('Не удалось извлечь прямую ссылку на видео. Возможно, сайт изменил плеер.');
                return;
            }

            var data = {
                title: element.title || 'Видео',
                url: stream.url
            };

            if (stream.quality && Object.keys(stream.quality).length > 1) data.quality = stream.quality;

            log('play:', data.url);
            Lampa.Player.play(data);
        });
    }

    /* -------------------------- CATEGORY SCREEN -------------------------- */

    function component_category(object) {
        if (typeof Lampa.InteractionCategory === 'function') {
            var comp = new Lampa.InteractionCategory(object);

            comp.create = function () {
                var self = this;
                if (this.activity && this.activity.loader) this.activity.loader(true);

                Api.category(object, function (data) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    self.build(data);
                    try { self.render().find('.category-full').addClass('mapping--grid'); } catch (e) {}
                }, function (error) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    log('category error:', error);
                    if (self.empty) self.empty();
                    Lampa.Noty.show(String(error || 'Не удалось загрузить каталог').slice(0, 180));
                });
            };

            comp.nextPageReuest = function (params, resolve, reject) {
                var next = {};
                Object.keys(object).forEach(function (key) { next[key] = object[key]; });
                next.page = params.page || (object.page || 1) + 1;
                Api.category(next, resolve.bind(comp), reject.bind(comp));
            };

            comp.cardRender = function (params, element, card) {
                card.onMenu = false;
                card.onEnter = function () { playVideo(element); };
            };

            return comp;
        }

        return {
            create: function () {
                Lampa.Noty.show('Не удалось создать экран каталога: API Category недоступен.');
                return $('<div class="empty">Каталог недоступен в этой версии Lampa</div>');
            },
            render: function () { return $('<div></div>'); },
            destroy: function () {}
        };
    }

    /* ------------------------------- MENUS ------------------------------- */

    function restoreContent() {
        try { Lampa.Controller.toggle('content'); } catch (e) {}
    }

    function openSelect(title, items, onSelect) {
        Lampa.Select.show({ title: title, items: items, onSelect: onSelect, onBack: restoreContent });
    }

    function openCategory(sourceId, groupId, search, page) {
        var source = getSource(sourceId);
        var group = groupId === 'search'
            ? { id: 'search', title: 'Поиск: ' + search, path: '' }
            : getGroup(source, groupId);

        Lampa.Activity.push({
            url: group.id,
            title: 'Lampa Adult · ' + source.name + ' · ' + group.title,
            component: 'dosug_category',
            page: page || 1,
            source: source.id,
            group: group.id,
            search: search || ''
        });
    }

    function openDefaultCatalog() {
        var source = getSource();
        openCategory(source.id, source.groups[0].id, '', 1);
    }

    function showRootMenu() {
        var source = getSource();
        var mode = storageGet(STORAGE_MODE, 'auto');
        var modeTitle = {
            auto: 'Авто', direct: 'Только напрямую', cors: 'Только cors.dev',
            allorigins: 'Только AllOrigins', corsproxy: 'Только corsproxy.io'
        }[mode] || 'Авто';

        var items = [
            { title: 'Открыть каталог (' + source.name + ' · ' + source.groups[0].title + ')', action: 'catalog' },
            { title: 'Источник: ' + source.name + (source.experimental ? ' (эксп.)' : ''), action: 'source' },
            { title: 'Группы / разделы', action: 'groups' },
            { title: 'Поиск на ' + source.name, action: 'search' },
            { title: 'Режим соединения: ' + modeTitle, action: 'mode' },
            { title: 'Диагностика и проверка', action: 'diagnostics' }
        ];

        openSelect('Lampa Adult · ' + VERSION, items, function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                if (item.action === 'catalog') openDefaultCatalog();
                else if (item.action === 'source') showSourceSelect();
                else if (item.action === 'groups') showGroupSelect();
                else if (item.action === 'search') startSearch();
                else if (item.action === 'mode') showModeSelect();
                else if (item.action === 'diagnostics') runDiagnostics();
            }, 100);
        });
    }

    function showSourceSelect() {
        var items = SOURCES.map(function (source) {
            return {
                title: source.name + (source.experimental ? ' · экспериментальный' : ''),
                subtitle: source.id === 'lenporno' ? 'Основной источник' : 'Зависит от сети/зеркала',
                selected: source.id === getSource().id,
                source: source.id
            };
        });

        openSelect('Выбор источника', items, function (item) {
            storageSet(STORAGE_SOURCE, item.source);
            Lampa.Select.close();
            Lampa.Noty.show('Источник: ' + getSource(item.source).name);
            setTimeout(showGroupSelect, 120);
        });
    }

    function showGroupSelect() {
        var source = getSource();
        var items = source.groups.map(function (group) { return { title: group.title, group: group.id }; });

        openSelect(source.name + ' · разделы', items, function (item) {
            Lampa.Select.close();
            setTimeout(function () { openCategory(source.id, item.group, '', 1); }, 100);
        });
    }

    function showModeSelect() {
        var options = [
            { title: 'Авто (рекомендуется)', mode: 'auto' },
            { title: 'Только напрямую', mode: 'direct' },
            { title: 'Только cors.dev', mode: 'cors' },
            { title: 'Только AllOrigins', mode: 'allorigins' },
            { title: 'Только corsproxy.io', mode: 'corsproxy' }
        ];

        openSelect('Режим соединения', options, function (item) {
            storageSet(STORAGE_MODE, item.mode);
            Lampa.Select.close();
            Lampa.Noty.show('Режим сохранён');
            setTimeout(showRootMenu, 120);
        });
    }

    function inputDialog(title, callback) {
        if (Lampa.Input && typeof Lampa.Input.edit === 'function') {
            Lampa.Input.edit({ title: title, value: '', free: true, nosave: true }, function (value) {
                callback(String(value || '').trim());
            });
        } else if (Lampa.Input && typeof Lampa.Input.show === 'function') {
            Lampa.Input.show({
                title: title, value: '',
                onSelect: function (value) { callback(String(value || '').trim()); },
                onBack: restoreContent
            });
        } else {
            var value = window.prompt(title, '');
            callback(value === null ? '' : String(value).trim());
        }
    }

    function startSearch() {
        var source = getSource();
        inputDialog('Поиск на ' + source.name, function (query) {
            if (!query) return;
            openCategory(source.id, 'search', query, 1);
        });
    }

    /* ----------------------------- DIAGNOSTICS ----------------------------- */

    function responseSummary(body, kind, source) {
        var html = String(body || '');
        if (isChallenge(html)) return 'Ответ есть, но CAPTCHA/Cloudflare (' + html.length + ' симв.)';

        var count = 0;
        if (kind === 'lenporno') count = parseLenporno(html, source).length;
        else if (kind === 'pornhub') count = parsePornhub(html, source).length;
        else if (kind === 'eporner') count = parseEporner(html, source).length;
        else if (kind === 'hqporner') count = parseHqporner(html, source).length;
        else if (kind === 'tizam') count = parseTizam(html, source).length;
        return 'HTML: ' + html.length + ' · карточек: ' + count;
    }

    function runDiagnostics() {
        var lp = getSource('lenporno');
        var ph = getSource('pornhub');
        var ep = getSource('eporner');
        var hq = getSource('hqporner');
        var tz = getSource('tizam');

        var tests = [
            { label: 'Lenporno · direct', url: lp.base + '/new-update/', mode: 'direct', kind: 'lenporno', source: lp },
            { label: 'Lenporno · cors.dev', url: lp.base + '/new-update/', mode: 'cors', kind: 'lenporno', source: lp },
            { label: 'Lenporno · AllOrigins', url: lp.base + '/new-update/', mode: 'allorigins', kind: 'lenporno', source: lp },
            { label: 'Pornhub · direct', url: ph.base + '/video?o=mr', mode: 'direct', kind: 'pornhub', source: ph },
            { label: 'Eporner · direct', url: ep.base + '/new/', mode: 'direct', kind: 'eporner', source: ep },
            { label: 'HQPorner · direct', url: hq.base + '/new', mode: 'direct', kind: 'hqporner', source: hq },
            { label: 'Tizam · direct', url: tz.base + '/new/', mode: 'direct', kind: 'tizam', source: tz }
        ];

        var results = [];
        var finished = 0;
        var firstCard = null;

        Lampa.Loading.start();

        tests.forEach(function (test, index) {
            requestSingle(test.url, test.mode, function (body) {
                results[index] = test.label + ' — ' + responseSummary(body, test.kind, test.source);
                if (!firstCard && test.kind === 'lenporno') {
                    var cards = parseLenporno(body, test.source);
                    if (cards.length) firstCard = cards[0];
                }
                done();
            }, function (error) {
                results[index] = test.label + ' — ОШИБКА: ' + String(error || 'нет ответа').slice(0, 90);
                done();
            });
        });

        function done() {
            finished++;
            if (finished < tests.length) return;
            Lampa.Loading.stop();

            var items = results.map(function (line) { return { title: line }; });
            items.push({ title: 'Последний успешный режим: ' + storageGet(STORAGE_LAST_MODE, 'пока нет') });
            items.push({ title: 'HTTPS используется для ссылок и прокси-запросов' });

            if (firstCard) {
                items.push({ title: 'Постер: ' + String(firstCard.poster || '').slice(0, 85) });
                items.push({
                    title: 'Открыть первую найденную карточку (тест)',
                    action: 'play_first',
                    card: firstCard
                });
            }

            items.push({ title: 'Повторить диагностику', action: 'retry' });

            Lampa.Select.show({
                title: 'Диагностика · Lampa Adult ' + VERSION,
                items: items,
                onSelect: function (item) {
                    if (item.action === 'play_first' && item.card) playVideo(item.card);
                    else if (item.action === 'retry') runDiagnostics();
                },
                onBack: restoreContent
            });
        }
    }

    /* ------------------------------- STYLES ------------------------------ */

    function injectStyles() {
        if (window.dosug_styles_ready) return;
        window.dosug_styles_ready = true;

        var css = ''
            + '.category-full .dosug-card{width:20% !important;max-width:20% !important;flex:0 0 20% !important;padding:0.35em !important;box-sizing:border-box !important;}'
            + '.dosug-card .card__view{position:relative !important;width:100% !important;padding-top:56.25% !important;overflow:hidden !important;border-radius:0.45em !important;background:#1d1d1d !important;}'
            + '.dosug-card .card__img{position:absolute !important;top:0 !important;left:0 !important;width:100% !important;height:100% !important;object-fit:cover !important;}'
            + '.dosug-card .card__title{margin-top:0.25em !important;font-size:0.72em !important;line-height:1.15 !important;max-height:2.3em !important;overflow:hidden !important;}'
            + '.dosug-card__badges{position:absolute;top:0.3em;left:0.3em;display:flex;gap:0.2em;z-index:2;}'
            + '.dosug-badge{background:rgba(0,0,0,0.68);color:#fff;padding:0.08em 0.35em;border-radius:0.25em;font-size:0.52em;font-weight:700;}'
            + '.dosug-badge--hd{background:#e91e63;}'
            + '.dosug-card__duration{position:absolute;right:0.3em;bottom:0.3em;background:rgba(0,0,0,0.78);color:#fff;padding:0.08em 0.35em;border-radius:0.25em;font-size:0.56em;z-index:2;}'
            + '@media screen and (max-width:1199px){.category-full .dosug-card{width:33.333% !important;max-width:33.333% !important;flex:0 0 33.333% !important;}}'
            + '@media screen and (max-width:767px){.category-full .dosug-card{width:50% !important;max-width:50% !important;flex:0 0 50% !important;}}';

        $('head').append('<style id="dosug-grid-fix">' + css + '</style>');
    }

    /* ------------------------------ REGISTER ------------------------------ */

    function startPlugin() {
        var manifest = {
            type: 'video',
            version: VERSION,
            name: 'Lampa Adult',
            description: 'Каталоги Lenporno + Eporner / HQPorner / Tizam / Pornhub (эксп.)',
            component: 'dosug'
        };

        if (Lampa.Manifest) Lampa.Manifest.plugins = manifest;

        injectStyles();

        try {
            if (!$('meta[name="referrer"]').length) {
                $('head').append('<meta name="referrer" content="no-referrer">');
            }
        } catch (e) {}

        if (Lampa.Component && Lampa.Component.add) {
            if (!Lampa.Component.get || !Lampa.Component.get('dosug_category')) {
                Lampa.Component.add('dosug_category', component_category);
            }
        }

        Lampa.Template.add('dosug_card',
            '<div class="card selector layer--visible layer--render dosug-card">' +
            '<div class="card__view">' +
            '<img src="./img/img_load.svg" class="card__img">' +
            '<div class="dosug-card__badges">' +
            '<span class="dosug-badge dosug-badge--source"></span>' +
            '<span class="dosug-badge dosug-badge--hd" style="display:none;">HD</span>' +
            '</div>' +
            '<div class="dosug-card__duration" style="display:none;"></div>' +
            '</div>' +
            '<div class="card__title"></div>' +
            '</div>'
        );

        function addMenu() {
            var list = $('.menu .menu__list').eq(0);
            if (!list.length || list.find('.dosug-menu-item').length) return;

            var icon = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';

            var button = $('<li class="menu__item selector dosug-menu-item">' +
                '<div class="menu__ico">' + icon + '</div>' +
                '<div class="menu__text">Lampa Adult</div>' +
                '</li>');

            button.on('hover:enter', showRootMenu);
            button.on('hover:long', runDiagnostics);
            list.append(button);
        }

        if (window.appready) addMenu();
        else {
            Lampa.Listener.follow('app', function (event) {
                if (event.type === 'ready') addMenu();
            });
        }

        log('plugin loaded', VERSION);
    }

    if (window.appready) startPlugin();
    else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') startPlugin();
        });
    }
})();
