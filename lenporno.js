/**
 * Lampa плагин: Ленпорно (каталог видео с lenporno)
 * v0.1.2 — прокси по умолчанию
 *
 * УСТАНОВКА:
 * 1. Залей этот файл на любой статический хостинг (например GitHub Pages),
 *    получи прямую ссылку вида https://user.github.io/repo/lenporno.js
 * 2. Lampa → Настройки → раздел «Плагины» → добавь ссылку.
 */

(function () {
    'use strict';

    if (window.plugin_lenporno_ready) return;
    window.plugin_lenporno_ready = true;

    /* ============================ НАСТРОЙКИ ============================ */

    // Основной домен (если зеркало сменится — поменяй здесь)
    var BASE = 'https://my.lenporno.live';

    // Прокси для запросов к сайту (обход CORS/блокировок).
    // '' — напрямую; 'https://api.allorigins.win/raw?url=' — через публичный прокси.
    // Если прокси отвалится — просто впиши другой.
    var PROXY = 'https://api.allorigins.win/raw?url=';

    // Логи в консоль (удобно для отладки: F12 → Console)
    var DEBUG = true;

    // Разделы каталога (пути проверены, page 2+ = /path/N/)
    var CATEGORIES = [
        { id: 'new',     title: 'Новинки',    path: '/new-update/' },
        { id: 'popular', title: 'Популярное', path: '/most-popular/' },
        { id: 'best',    title: 'Лучшее',     path: '/the-best/' },
        { id: 'hd',      title: 'Full HD',    path: '/full-hd/' }
    ];

    /* ============================ УТИЛИТЫ ============================ */

    var network = new Lampa.Reguest();

    function log() {
        if (!DEBUG) return;
        var a = ['[lenporno]'].concat(Array.prototype.slice.call(arguments));
        console.log.apply(console, a);
    }

    function wrap(url) {
        return PROXY ? PROXY + encodeURIComponent(url) : url;
    }

    function abs(u) {
        if (!u) return u;
        u = u.replace(/^(\s|&quot;|")+/, '');
        if (u.indexOf('//') === 0) return 'https:' + u;
        if (u.charAt(0) === '/') return BASE + u;
        if (u.indexOf('http') === 0) return u;
        return BASE + '/' + u;
    }

    function decode(s) {
        return String(s || '')
            .replace(/&quot;/g, '"')
            .replace(/&#0?39;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&');
    }

    function unescUrl(s) {
        // в JS-конфигах плееров ссылки часто экранированы: https:\/\/site\/file.m3u8
        return String(s || '').replace(/\\\//g, '/').replace(/&amp;/g, '&');
    }

    /* ====================== ПАРСЕР СПИСКА ВИДЕО ====================== */

    function parseList(html, cat) {
        var items = [];
        var seen = {};

        // карточка = ссылка, внутри которой есть картинка
        var re = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]{0,4000}?)<\/a>/gi;
        var m;

        while ((m = re.exec(html))) {
            var href = decode(m[1]);
            var body = m[2];

            var imgTag = body.match(/<img\b[^>]*>/i);
            if (!imgTag) continue;
            var img = imgTag[0].match(/data-(?:src|original)=["']([^"']+)["']/i)
                   || imgTag[0].match(/src=["']([^"']+)["']/i);
            if (!img) continue;

            // фильтр мусора: пропускаем ссылки без цифр в слаге (меню, теги, страницы)
            var slug = href.split('/').filter(Boolean).pop() || '';
            if (!/\d/.test(slug)) continue;

            if (seen[href]) continue;
            seen[href] = true;

            var title = body.match(/alt=["']([^"']*)["']/i) || body.match(/title=["']([^"']*)["']/i);
            var dur = body.match(/(\d{1,3}:\d{2}(?::\d{2})?)/);

            items.push({
                id: href,
                title: decode(title ? title[1] : 'Видео').trim() || 'Видео',
                poster: abs(img[1]),
                duration: dur ? dur[1] : '',
                page: abs(href)
            });

            if (items.length >= 72) break;
        }

        log('parseList [' + cat.id + ']: ' + items.length + ' карточек');
        return items;
    }

    function parseTotalPages(html, cat) {
        var max = 1;
        var re = new RegExp(cat.path.replace(/\//g, '\\/') + '(\\d+)\\/', 'g');
        var m;
        while ((m = re.exec(html))) {
            var n = parseInt(m[1], 10);
            if (n > max && n < 100000) max = n;
        }
        return max;
    }

    /* ==================== ПАРСЕР СТРАНИЦЫ ВИДЕО ==================== */

    function findStreams(html, pageUrl) {
        var hls = [];
        var mp4 = [];
        var seen = {};
        var m, re;

        function add(list, raw) {
            var u = unescUrl(raw);
            if (!/^https?:\/\//.test(u)) return;
            if (u.indexOf('.m3u8') < 0 && u.indexOf('.mp4') < 0) return;
            if (seen[u]) return;
            seen[u] = true;
            list.push(u);
        }

        // 1) конструкции плеера: file: "...", sources: [{file: "..."}]
        re = /file\s*:\s*["']([^"']+)["']/gi;
        while ((m = re.exec(html))) { add(hls, m[1]); add(mp4, m[1]); }

        // 2) label: "720p", file: "..." / наоборот (для карты качества)
        var quality = {};
        re = /label\s*:\s*["'](\d{3,4}p)["'][^}]{0,200}?file\s*:\s*["']([^"']+)["']/gi;
        while ((m = re.exec(html))) quality[m[1]] = unescUrl(m[2]);
        re = /file\s*:\s*["']([^"']+)["'][^}]{0,200}?label\s*:\s*["'](\d{3,4}p)["']/gi;
        while ((m = re.exec(html))) quality[m[2]] = unescUrl(m[1]);

        // 3) любые прямые ссылки на m3u8/mp4 в тексте страницы (в т.ч. экранированные)
        re = /https?:(?:\\?\/?){2}[^\s"'<>\\]+?\.(?:m3u8|mp4)(?:\?[^\s"'<>\\]*)?/gi;
        while ((m = re.exec(html))) { add(hls, m[0]); add(mp4, m[0]); }

        var iframe = null;
        var fm = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
        if (fm) iframe = abs(fm[1]);

        log('findStreams [' + pageUrl + ']: hls=' + hls.length + ' mp4=' + mp4.length + ' iframe=' + (iframe || 'нет'));

        return { hls: hls, mp4: mp4, quality: quality, iframe: iframe };
    }

    function pickStream(found) {
        if (found.quality && Object.keys(found.quality).length) {
            var keys = Object.keys(found.quality);
            return { url: found.quality[keys[0]], quality: found.quality };
        }
        if (found.hls.length) return { url: found.hls[0] };
        if (found.mp4.length) return { url: found.mp4[0] };
        return null;
    }

    /* ============================== API ============================== */

    function pageUrl(cat, page) {
        return BASE + cat.path + (page > 1 ? page + '/' : '');
    }

    var Api = {
        main: function (params, oncomplite, onerror) {
            var status = new Lampa.Status(CATEGORIES.length);

            status.onComplite = function () {
                var keys = Object.keys(status.data);
                if (!keys.length) return onerror();

                var sort = CATEGORIES.map(function (c) { return c.id; });
                keys.sort(function (a, b) { return sort.indexOf(a) - sort.indexOf(b); });

                var fulldata = [];
                keys.forEach(function (key) { fulldata.push(status.data[key]); });
                oncomplite(fulldata);
            };

            CATEGORIES.forEach(function (cat) {
                network.silent(wrap(pageUrl(cat, 1)), function (str) {
                    var html = String(str);
                    var data = {
                        results: parseList(html, cat),
                        total_pages: parseTotalPages(html, cat),
                        line_type: 'movie',
                        category: cat.id,
                        title: cat.title,
                        cardClass: function (elem) { return new Card(elem); }
                    };
                    if (data.results.length) status.append(cat.id, data);
                    else {
                        log('раздел пуст, первые 300 символов:', html.replace(/\s+/g, ' ').slice(0, 300));
                        status.error();
                    }
                }, status.error.bind(status), false, { dataType: 'text' });
            });
        },

        category: function (params, oncomplite, onerror) {
            var cat = null;
            for (var i = 0; i < CATEGORIES.length; i++) {
                if (CATEGORIES[i].id === params.url) { cat = CATEGORIES[i]; break; }
            }
            if (!cat) cat = CATEGORIES[0];

            network.silent(wrap(pageUrl(cat, params.page || 1)), function (str) {
                var html = String(str);
                oncomplite({
                    results: parseList(html, cat),
                    total_pages: parseTotalPages(html, cat),
                    cardClass: function (elem) { return new Card(elem); }
                });
            }, onerror, false, { dataType: 'text' });
        },

        video: function (item, callback) {
            network.silent(wrap(item.page), function (str) {
                var found = findStreams(String(str), item.page);
                var stream = pickStream(found);

                if (stream) return callback(stream);

                // запасной вариант: плеер в iframe — лезем внутрь
                if (found.iframe) {
                    log('пробуем iframe: ' + found.iframe);
                    network.silent(wrap(found.iframe), function (str2) {
                        var stream2 = pickStream(findStreams(String(str2), found.iframe));
                        callback(stream2);
                    }, function () { callback(null); }, false, { dataType: 'text' });
                } else callback(null);
            }, function () { callback(null); }, false, { dataType: 'text' });
        },

        clear: function () { network.clear(); }
    };

    /* ============================ КАРТОЧКА ============================ */

    function Card(data) {
        this.data = data;

        this.build = function () {
            this.item = Lampa.Template.js('lenporno_card');
            this.img = this.item.find('.card__img');
            this.item.find('.card__title').text(data.title);
            this.item.addEventListener('visible', this.visible.bind(this));
        };

        this.image = function () {
            var self = this;
            this.img.onload = function () { self.item.classList.add('card--loaded'); };
            this.img.onerror = function () { self.img.src = './img/img_broken.svg'; };
        };

        this.create = function () {
            var self = this;
            this.build();
            this.item.addEventListener('hover:focus', function () {
                if (self.onFocus) self.onFocus(self.item, data);
            });
            this.item.addEventListener('hover:enter', function () {
                if (self.onEnter) self.onEnter(self.item, data);
            });
            this.image();
        };

        this.visible = function () {
            this.img.src = data.poster;
            if (this.onVisible) this.onVisible(this.item, data);
        };

        this.destroy = function () {
            this.img.onerror = function () {};
            this.img.onload = function () {};
            this.img.src = '';
            if (this.item) this.item.remove();
            this.item = null;
            this.img = null;
        };

        this.render = function (js) {
            return js ? this.item : $(this.item);
        };
    }

    /* ========================== КОМПОНЕНТЫ ========================== */

    // главный экран: строки-разделы, как на стартовой Lampa
    function component_main(object) {
        var comp = new Lampa.InteractionMain(object);

        comp.create = function () {
            var self = this;
            this.activity.loader(true);
            Api.main(object, function (data) {
                self.build(data);
            }, this.empty.bind(this));
            return this.render();
        };

        comp.onMore = function (data) {
            Lampa.Activity.push({
                url: data.category,
                title: data.title,
                component: 'lenporno_category',
                page: 1
            });
        };

        return comp;
    }

    // полная сетка раздела с пагинацией
    function component_category(object) {
        var comp = new Lampa.InteractionCategory(object);

        comp.create = function () {
            Api.category(object, this.build.bind(this), this.empty.bind(this));
        };

        comp.nextPageReuest = function (object, resolve, reject) {
            Api.category(object, resolve.bind(comp), reject.bind(comp));
        };

        comp.cardRender = function (object, element, card) {
            card.onMenu = false;
            card.onEnter = function () {
                playVideo(element);
            };
        };

        return comp;
    }

    function playVideo(element) {
        Lampa.Loading.start();

        Api.video(element, function (stream) {
            Lampa.Loading.stop();
            Lampa.Controller.toggle('content');

            if (!stream || !stream.url) {
                Lampa.Noty.show('Ссылка на видео не найдена');
                return;
            }

            var data = {
                title: element.title,
                url: stream.url
            };

            if (stream.quality && Object.keys(stream.quality).length > 1) {
                data.quality = stream.quality;
            }

            log('play:', data.url);
            Lampa.Player.play(data);
        });
    }


    /* ========================= ДИАГНОСТИКА ========================== */

    function runDiagnostics() {
        var cat = CATEGORIES[0];

        Lampa.Loading.start();

        network.silent(wrap(pageUrl(cat, 1)), function (str) {
            Lampa.Loading.stop();

            var html = String(str);
            var items = parseList(html, cat);
            var hrefs = html.match(/href="([^"]+)"/g) || [];

            var lines = [];
            lines.push('Адрес: ' + pageUrl(cat, 1));
            lines.push('HTML получено: ' + html.length + ' символов');
            lines.push('Карточек найдено: ' + items.length);
            lines.push('Всего ссылок на странице: ' + hrefs.length);
            lines.push('--- начало страницы ---');
            lines.push(html.replace(/\s+/g, ' ').slice(0, 500));
            lines.push('--- первые ссылки ---');
            hrefs.slice(0, 15).forEach(function (h) { lines.push(h); });

            var select = [];
            lines.forEach(function (t) {
                // режем длинные строки, чтобы влезали на экран
                for (var i = 0; i < t.length; i += 88) {
                    select.push({ title: t.slice(i, i + 88) });
                }
            });

            Lampa.Select.show({
                title: 'Диагностика lenporno',
                items: select,
                onBack: function () {
                    Lampa.Controller.toggle('content');
                }
            });
        }, function (a, e) {
            Lampa.Loading.stop();
            var err = 'Неизвестная ошибка';
            try { err = network.errorDecode(a, e); } catch (er) {}
            Lampa.Select.show({
                title: 'Ошибка запроса',
                items: [
                    { title: 'Сайт не отвечает или блокирует (CORS)' },
                    { title: String(err).slice(0, 88) },
                    { title: 'HTTP ' + ((a && a.status) || '?') }
                ],
                onBack: function () {
                    Lampa.Controller.toggle('content');
                }
            });
        }, false, { dataType: 'text' });
    }

    /* ========================== РЕГИСТРАЦИЯ ========================== */

    function startPlugin() {
        var manifest = {
            type: 'video',
            version: '0.1.2',
            name: 'Ленпорно',
            description: 'Каталог видео с lenporno',
            component: 'lenporno'
        };

        Lampa.Manifest.plugins = manifest;

        Lampa.Component.add('lenporno_main', component_main);
        Lampa.Component.add('lenporno_category', component_category);

        Lampa.Template.add('lenporno_card', ''
            + '<div class="card selector layer--visible layer--render">'
            +     '<div class="card__view">'
            +         '<img src="./img/img_load.svg" class="card__img">'
            +     '</div>'
            +     '<div class="card__title"></div>'
            + '</div>'
        );

        function addMenu() {
            var icon = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">'
                + '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>'
                + '</svg>';

            var button = $('<li class="menu__item selector">'
                + '<div class="menu__ico">' + icon + '</div>'
                + '<div class="menu__text">' + manifest.name + '</div>'
                + '</li>');

            button.on('hover:enter', function () {
                Lampa.Activity.push({
                    url: '',
                    title: manifest.name,
                    component: 'lenporno_main',
                    page: 1
                });
            });

            button.on('hover:long', function () {
                runDiagnostics();
            });

            $('.menu .menu__list').eq(0).append(button);
        }

        if (window.appready) addMenu();
        else {
            Lampa.Listener.follow('app', function (e) {
                if (e.type === 'ready') addMenu();
            });
        }
    }

    if (window.appready) startPlugin();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') startPlugin();
        });
    }

})();
