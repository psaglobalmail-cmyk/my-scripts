/**
 * Lampa plugin: «Lampa Adult»
 * Version: 0.3.2
 *
 * Основной источник: Lenporno
 * Экспериментальный: Pornhub
 *
 * Прокси используются только для HTML/метаданных.
 * Видеопотоки передаются напрямую в Lampa.Player.
 */
(function () {
    'use strict';

    if (window.plugin_dosug_ready) return;
    window.plugin_dosug_ready = true;

    var VERSION = '0.3.2';
    var DEBUG = true;
    var CACHE_TTL = 3 * 60 * 1000;
    var MAX_ITEMS = 72;
    var REQUEST_TIMEOUT = 14000;

    var STORAGE_SOURCE = 'dosug_v031_source';
    var STORAGE_MODE = 'dosug_v031_network_mode';
    var STORAGE_LAST_MODE = 'dosug_v031_last_success_mode';

    var PROXY_CORS = 'https://proxy.cors.dev/';
    var PROXY_ALLORIGINS = 'https://api.allorigins.win/raw?url=';
    var PROXY_CORSPROXY = 'https://corsproxy.io/?';

    var cache = {};
    var RequestClass = (window.Lampa && (Lampa.Reguest || Lampa.Network)) || null;

    var SOURCES = [
        {
            id: 'lenporno',
            name: 'Lenporno',
            base: 'https://my.lenporno.live',
            experimental: false,
            groups: [
                { id: 'new', title: 'Новинки', path: '/new-update/' },
                { id: 'popular', title: 'Популярное', path: '/most-popular/' },
                { id: 'best', title: 'Лучшее', path: '/the-best/' },
                { id: 'hd', title: 'Full HD', path: '/full-hd/' }
            ]
        },
        {
            id: 'pornhub',
            name: 'Pornhub',
            base: 'https://www.pornhub.com',
            experimental: true,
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
        } catch (e) {
            return fallback;
        }
    }

    function storageSet(key, value) {
        try { Lampa.Storage.set(key, value); } catch (e) {}
    }

    function getSource(id) {
        var key = id || storageGet(STORAGE_SOURCE, 'lenporno');
        for (var i = 0; i < SOURCES.length; i++) {
            if (SOURCES[i].id === key) return SOURCES[i];
        }
        return SOURCES[0];
    }

    function getGroup(source, id) {
        for (var i = 0; i < source.groups.length; i++) {
            if (source.groups[i].id === id) return source.groups[i];
        }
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
            .replace(/&#(\d+);/g, function (_, n) {
                return String.fromCharCode(parseInt(n, 10));
            })
            .replace(/&#x([0-9a-f]+);/gi, function (_, n) {
                return String.fromCharCode(parseInt(n, 16));
            });
    }

    function unescapeUrl(value) {
        return decode(String(value || '')
            .replace(/\\\//g, '/')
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
        if (Date.now() - item.ts > CACHE_TTL) {
            delete cache[key];
            return null;
        }
        return item.data;
    }

    function cacheSet(key, data) {
        cache[key] = { ts: Date.now(), data: data };
    }

    function requestSingle(url, mode, onSuccess, onError) {
        var finalUrl = buildRequestUrl(url, mode);

        if (!RequestClass) {
            if (onError) onError('В этой версии Lampa нет Reguest/Network');
            return;
        }

        var req = new RequestClass();
        var method = req.native || req.quiet || req.silent;

        if (!method) {
            if (onError) onError('В Lampa не найден сетевой метод');
            return;
        }

        method.call(req, finalUrl, function (data) {
            onSuccess(String(data === undefined || data === null ? '' : data));
        }, function (xhr, exception) {
            var message = 'Сетевая ошибка';
            try {
                message = req.errorDecode ? req.errorDecode(xhr, exception) : message;
            } catch (e) {
                if (xhr && xhr.status) message += ' HTTP ' + xhr.status;
            }
            if (onError) onError(message);
        }, false, {
            dataType: 'text',
            timeout: REQUEST_TIMEOUT
        });
    }

    function requestText(url, onSuccess, onError, options) {
        options = options || {};
        var cached = options.noCache ? null : cacheGet(url);
        if (cached !== null) {
            onSuccess(cached, 'cache');
            return;
        }

        var modes = networkModes();
        var last = storageGet(STORAGE_LAST_MODE, '');
        if (last && modes.indexOf(last) > 0) {
            modes = [last].concat(modes.filter(function (m) { return m !== last; }));
        }

        var lastError = 'Нет ответа';

        function attempt(index) {
            if (index >= modes.length) {
                if (onError) onError(lastError);
                return;
            }

            var mode = modes[index];
            requestSingle(url, mode, function (html) {
                if (html.length < 40 || isChallenge(html)) {
                    lastError = html.length < 40
                        ? 'Слишком короткий ответ (' + html.length + ')'
                        : 'Страница проверки / блокировки';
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
                attr(tags[i], 'src');
            if (value && !/img_load|blank\.(gif|png)|placeholder|spinner|loading/i.test(value)) {
                return value;
            }
        }
        return '';
    }

    function extractDuration(block) {
        var s = String(block || '');
        var m = s.match(/(?:duration|time)[^>]*>\s*([^<]{2,12})</i) ||
            s.match(/\b(\d{1,3}:\d{2}(?::\d{2})?)\b/);
        return m ? textFromHtml(m[1]) : '';
    }

    function parseLenporno(html, source) {
        var items = [];
        var seen = {};
        var re = /<a\b[^>]*>[\s\S]{0,6000}?<\/a>/gi;
        var m;

        while ((m = re.exec(html))) {
            var block = m[0];
            var open = block.match(/^<a\b[^>]*>/i);
            if (!open) continue;

            var href = attr(open[0], 'href');
            var poster = extractImage(block);
            if (!href || !poster || href === '#' || /^javascript:/i.test(href)) continue;

            var slug = href.split('?')[0].split('/').filter(Boolean).pop() || '';
            if (!slug || /^(new-update|most-popular|the-best|full-hd|search|tag|category|page)$/i.test(slug)) continue;

            var url = abs(href, source.base);
            if (seen[url]) continue;
            seen[url] = true;

            var title = attr(open[0], 'title') || attr(open[0], 'aria-label');
            if (!title) {
                var img = (block.match(/<img\b[^>]*>/i) || [''])[0];
                title = attr(img, 'alt') || attr(img, 'title');
            }
            if (!title) {
                var titleMatch = block.match(/(?:card__title|preview_title|video-title|title)[^>]*>([\s\S]*?)<\//i);
                if (titleMatch) title = textFromHtml(titleMatch[1]);
            }

            items.push({
                id: url,
                title: textFromHtml(title || 'Видео'),
                poster: abs(poster, source.base),
                img: abs(poster, source.base),
                duration: extractDuration(block),
                page: url,
                source: source.id
            });

            if (items.length >= MAX_ITEMS) break;
        }

        log('Lenporno cards:', items.length);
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
            var re = /<a\b[^>]*>[\s\S]{0,6000}?<\/a>/gi;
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

            items.push({
                id: url,
                title: textFromHtml(title || 'Видео'),
                poster: abs(poster, source.base),
                img: abs(poster, source.base),
                duration: extractDuration(block),
                page: url,
                source: source.id
            });

            if (items.length >= MAX_ITEMS) break;
        }

        log('Pornhub cards:', items.length);
        return items;
    }

    function parseTotalPages(html, source, group) {
        var max = 1;
        var re = /[?&]page=(\d+)/gi;
        var m;

        while ((m = re.exec(html))) {
            var n = parseInt(m[1], 10);
            if (n > max && n < 10000) max = n;
        }

        if (source.id === 'lenporno' && group && group.path) {
            var safePath = group.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            var pathRe = new RegExp(safePath + '(\\d+)\\/', 'g');
            while ((m = pathRe.exec(html))) {
                var p = parseInt(m[1], 10);
                if (p > max && p < 10000) max = p;
            }
        }
        return max;
    }

    function pageUrl(source, group, page, search) {
        page = Math.max(1, parseInt(page, 10) || 1);

        if (search) {
            if (source.id === 'lenporno') {
                return source.base + '/search/?text=' + encodeURIComponent(search) + (page > 1 ? '&page=' + page : '');
            }
            return source.base + '/video/search?search=' + encodeURIComponent(search) + '&page=' + page;
        }

        if (source.id === 'lenporno') {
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
            if (!/^https?:\/\//i.test(url)) return;
            if (!/\.(?:m3u8|mp4|m4v|mpd)(?:[?#]|$)/i.test(url)) return;
            if (!seen[url]) {
                seen[url] = true;
                streams.push(url);
            }
            if (label) quality[label] = url;
        }

        var fileRe = /(?:file|src|videoUrl|video_url|url)\s*[:=]\s*["']([^"']+)["']/gi;
        while ((m = fileRe.exec(s))) add(m[1]);

        var labelFirst = /label\s*:\s*["'](\d{3,4}p)["'][^}]{0,600}?(?:file|src|videoUrl)\s*:\s*["']([^"']+)["']/gi;
        while ((m = labelFirst.exec(s))) add(m[2], m[1]);

        var fileFirst = /(?:file|src|videoUrl)\s*[:=]\s*["']([^"']+)["'][^}]{0,800}?(?:label|quality)\s*[:=]\s*["']?(\d{3,4})(?:p)?["']?/gi;
        while ((m = fileFirst.exec(s))) add(m[1], String(m[2]).replace(/p$/i, '') + 'p');

        var objectRe = /\{[^{}]{0,3000}\}/g;
        while ((m = objectRe.exec(s))) {
            var objectText = m[0];
            var objectUrl = objectText.match(/(?:file|src|videoUrl|url)\s*[:=]\s*["']([^"']+)["']/i);
            var objectQuality = objectText.match(/(?:label|quality|height)\s*[:=]\s*["']?(\d{3,4})(?:p)?["']?/i);
            if (objectUrl) add(objectUrl[1], objectQuality ? objectQuality[1] + 'p' : '');
        }

        var rawRe = /https?:\\?\/?\\?\/?[^\\s"'<>\\]+?\.(?:m3u8|mp4|m4v|mpd)(?:\?[^\s"'<>\\]*)?/gi;
        while ((m = rawRe.exec(s))) add(m[0]);

        var iframe = null;
        var iframeMatch = s.match(/<iframe\b[^>]*src=["']([^"']+)["']/i);
        if (iframeMatch) iframe = abs(iframeMatch[1], pageUrlValue);

        log('streams:', streams.length, 'qualities:', Object.keys(quality).length, 'iframe:', iframe || 'нет');
        return { streams: streams, quality: quality, iframe: iframe };
    }

    function pickStream(found) {
        var keys = Object.keys(found.quality || {});
        if (keys.length) {
            keys.sort(function (a, b) {
                return parseInt(b, 10) - parseInt(a, 10);
            });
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
                : getGroup(source, params.group || params.url);

            var url = pageUrl(source, group, params.page || 1, params.search || '');

            requestText(url, function (html, mode) {
                var results = source.id === 'pornhub'
                    ? parsePornhub(html, source)
                    : parseLenporno(html, source);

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
            requestText(item.page, function (html) {
                var found = findStreams(html, item.page);
                var stream = pickStream(found);
                if (stream) return callback(stream);

                if (found.iframe) {
                    requestText(found.iframe, function (html2) {
                        callback(pickStream(findStreams(html2, found.iframe)));
                    }, function () {
                        callback(null);
                    }, { noCache: true });
                } else {
                    callback(null);
                }
            }, function () {
                callback(null);
            }, { noCache: true });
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

            var self = this;
            this.$item.on('hover:focus', function () {
                if (self.onFocus) self.onFocus(self.item, data);
            });
            this.$item.on('hover:enter', function () {
                if (self.onEnter) self.onEnter(self.item, data);
            });
            if (this.item) this.item.addEventListener('visible', this.visible.bind(this));
            this.image();
        };

        this.image = function () {
            var self = this;
            if (!this.img) return;
            this.img.onload = function () {
                if (self.item) self.item.classList.add('card--loaded');
            };
            this.img.onerror = function () {
                if (self.img) self.img.src = './img/img_broken.svg';
            };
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

        this.render = function (js) {
            return js ? this.item : this.$item;
        };
    }

    function playVideo(element) {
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

            if (stream.quality && Object.keys(stream.quality).length > 1) {
                data.quality = stream.quality;
            }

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
                }, function (error) {
                    if (self.activity && self.activity.loader) self.activity.loader(false);
                    log('category error:', error);
                    self.empty();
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

        if (Lampa.Maker && typeof Lampa.Maker.make === 'function') {
            var modern = Lampa.Maker.make('Category', object);
            if (modern && typeof modern.use === 'function') {
                modern.nextPageReuest = function (params, resolve, reject) {
                    var next = {};
                    Object.keys(object).forEach(function (key) { next[key] = object[key]; });
                    next.page = params.page || (object.page || 1) + 1;
                    Api.category(next, function (data) {
                        data.results.forEach(function (item) {
                            item.img = item.poster || item.img;
                            item.url = item.page;
                        });
                        resolve(data);
                    }, reject);
                };

                modern.use({
                    onCreate: function () {
                        var self = this;
                        Api.category(object, function (data) {
                            data.results.forEach(function (item) {
                                item.img = item.poster || item.img;
                                item.url = item.page;
                            });
                            self.build(data);
                        }, function (error) {
                            if (self.empty) self.empty();
                            Lampa.Noty.show(String(error || 'Не удалось загрузить каталог').slice(0, 180));
                        });
                    },
                    onInstance: function (card, data) {
                        if (card && typeof card.use === 'function') {
                            card.use({
                                onlyEnter: function () { playVideo(data); }
                            });
                        }
                    }
                });
                return modern;
            }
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
        Lampa.Select.show({
            title: title,
            items: items,
            onSelect: onSelect,
            onBack: restoreContent
        });
    }

    function showRootMenu() {
        var source = getSource();
        var mode = storageGet(STORAGE_MODE, 'auto');
        var modeTitle = {
            auto: 'Авто',
            direct: 'Только напрямую',
            cors: 'Только cors.dev',
            allorigins: 'Только AllOrigins',
            corsproxy: 'Только corsproxy.io'
        }[mode] || 'Авто';

        var items = [
            { title: 'Источник: ' + source.name + (source.experimental ? ' (эксп.)' : ''), action: 'source' },
            { title: 'Группы / разделы', action: 'groups' },
            { title: 'Поиск на ' + source.name, action: 'search' },
            { title: 'Режим соединения: ' + modeTitle, action: 'mode' },
            { title: 'Диагностика и проверка', action: 'diagnostics' }
        ];

        openSelect('Lampa Adult · ' + VERSION, items, function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                if (item.action === 'source') showSourceSelect();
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
                subtitle: source.id === 'lenporno' ? 'Основной источник' : 'Может часто не работать',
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
        var items = source.groups.map(function (group) {
            return { title: group.title, group: group.id };
        });

        openSelect(source.name + ' · разделы', items, function (item) {
            Lampa.Select.close();
            setTimeout(function () {
                openCategory(source.id, item.group, '', 1);
            }, 100);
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
            Lampa.Input.edit({
                title: title,
                value: '',
                free: true,
                nosave: true
            }, function (value) {
                callback(String(value || '').trim());
            });
        } else if (Lampa.Input && typeof Lampa.Input.show === 'function') {
            Lampa.Input.show({
                title: title,
                value: '',
                onSelect: function (value) {
                    callback(String(value || '').trim());
                },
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

    /* ----------------------------- DIAGNOSTICS ----------------------------- */

    function responseSummary(body, kind, source) {
        var html = String(body || '');
        if (isChallenge(html)) return 'Ответ есть, но CAPTCHA/Cloudflare (' + html.length + ' симв.)';

        if (kind === 'lenporno') {
            var count = parseLenporno(html, source).length;
            return 'HTML: ' + html.length + ' · карточек: ' + count;
        }
        if (kind === 'pornhub') {
            var phCount = parsePornhub(html, source).length;
            return 'HTML: ' + html.length + ' · карточек: ' + phCount;
        }
        return 'Ответ: ' + html.length + ' символов';
    }

    function runDiagnostics() {
        var lp = getSource('lenporno');
        var ph = getSource('pornhub');

        var tests = [
            { label: 'Lenporno · direct', url: lp.base + '/new-update/', mode: 'direct', kind: 'lenporno', source: lp },
            { label: 'Lenporno · cors.dev', url: lp.base + '/new-update/', mode: 'cors', kind: 'lenporno', source: lp },
            { label: 'Lenporno · AllOrigins', url: lp.base + '/new-update/', mode: 'allorigins', kind: 'lenporno', source: lp },
            { label: 'Pornhub · direct', url: ph.base + '/video/search?search=test&page=1', mode: 'direct', kind: 'pornhub', source: ph },
            { label: 'Pornhub · cors.dev', url: ph.base + '/video/search?search=test&page=1', mode: 'cors', kind: 'pornhub', source: ph }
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

            var items = results.map(function (line) {
                return { title: line };
            });

            items.push({ title: 'Последний успешный режим: ' + storageGet(STORAGE_LAST_MODE, 'пока нет') });
            items.push({ title: 'Видеопотоки открываются напрямую, без CORS-прокси' });

            if (firstCard) {
                items.push({
                    title: '▶ Открыть первую найденную карточку (тест)',
                    action: 'play_first',
                    card: firstCard
                });
            }

            items.push({ title: '↻ Повторить диагностику', action: 'retry' });

            Lampa.Select.show({
                title: 'Диагностика · Lampa Adult ' + VERSION,
                items: items,
                onSelect: function (item) {
                    if (item.action === 'play_first' && item.card) {
                        playVideo(item.card);
                    } else if (item.action === 'retry') {
                        runDiagnostics();
                    }
                },
                onBack: restoreContent
            });
        }
    }

    /* ------------------------------ REGISTER ------------------------------ */

    function startPlugin() {
        var manifest = {
            type: 'video',
            version: VERSION,
            name: 'Lampa Adult',
            description: 'Каталоги Lenporno + экспериментальный Pornhub',
            component: 'dosug'
        };

        if (Lampa.Manifest) Lampa.Manifest.plugins = manifest;

        if (Lampa.Component && Lampa.Component.add) {
            if (!Lampa.Component.get || !Lampa.Component.get('dosug_category')) {
                Lampa.Component.add('dosug_category', component_category);
            }
        }

        Lampa.Template.add('dosug_card',
            '<div class="card selector layer--visible layer--render">' +
            '<div class="card__view"><img src="./img/img_load.svg" class="card__img"></div>' +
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
