/* Video Home Shelf (V.H.S.) v0.0.3 */
(function () {
    'use strict';

    var PLUGIN_NAME = 'vhs';
    var PLUGIN_TITLE = 'Video Home Shelf';
    var PLUGIN_VERSION = '0.0.3';

    var CFG = {
        hero_count: 24,
        hero_cycle_ms: 12000,
        focus_debounce_ms: 300,
        cache_ttl_ms: 12 * 3600 * 1000,
        cult_vote_min: 5000,
        FORCE_TIER: null
    };

    var TIERS = {
        ultra: { heroTv: 'original', heroPhone: 'w1920', poster: 'w500', blur: 'w300', logo: 'w500' },
        high:  { heroTv: 'w1280',    heroPhone: 'w1280', poster: 'w342', blur: 'w185', logo: 'w300' },
        low:   { heroTv: 'w780',     heroPhone: 'w780',  poster: 'w185', blur: 'w92',  logo: 'w185' }
    };

    var memImg = {};

    function safeLog() {
        try {
            if (window.console && console.log) {
                console.log.apply(console, ['[V.H.S.]'].concat([].slice.call(arguments)));
            }
        } catch (e) {}
    }

    function isTV() {
        return /webos|tizen|smarttv|bravia|android.?tv|googletv|crkey|dlna/i.test(navigator.userAgent || '');
    }

    function detectTier() {
        var dpr = window.devicePixelRatio || 1;
        var w = (window.innerWidth || 1280) * dpr;
        if (isTV()) return w >= 2560 ? 'ultra' : 'high';
        return (dpr >= 2 && w >= 1080) ? 'ultra' : 'high';
    }

    function storageGet(key, defVal) {
        try {
            if (window.Lampa && Lampa.Storage && Lampa.Storage.get) {
                var v = Lampa.Storage.get(key);
                return (v === undefined || v === null) ? defVal : v;
            }
        } catch (e) {}
        return defVal;
    }

    function storageSet(key, val) {
        try {
            if (window.Lampa && Lampa.Storage && Lampa.Storage.set) {
                Lampa.Storage.set(key, val);
            }
        } catch (e) {}
    }

    function getTier() {
        if (CFG.FORCE_TIER && TIERS[CFG.FORCE_TIER]) return CFG.FORCE_TIER;
        var saved = storageGet('vhs.quality', 'auto');
        return (saved && TIERS[saved]) ? saved : detectTier();
    }

    function imgUrl(path, kind) {
        if (!path) return '';
        var t = TIERS[getTier()] || TIERS.high;
        return 'https://image.tmdb.org/t/p/' + t[kind] + path;
    }

    var Cache = {
        get: function (k) {
            var raw = storageGet('vhs.c.' + k, null);
            if (!raw) return null;
            try {
                var o = (typeof raw === 'string') ? JSON.parse(raw) : raw;
                if (o && o.t && (Date.now() - o.t < CFG.cache_ttl_ms)) return o.v;
            } catch (e) {}
            return null;
        },
        set: function (k, v) {
            try {
                storageSet('vhs.c.' + k, JSON.stringify({ t: Date.now(), v: v }));
            } catch (e) {}
        },
        clear: function () {
            storageSet('vhs.c.pool', null);
            storageSet('vhs.c.rows', null);
        }
    };

    function tmdbGet(url) {
        return new Promise(function (resolve) {
            try {
                if (window.Lampa && Lampa.Api && Lampa.Api.sources && Lampa.Api.sources.tmdb && Lampa.Api.sources.tmdb.get) {
                    Lampa.Api.sources.tmdb.get(url, {}, function (json) {
                        resolve(json || {});
                    }, function () {
                        resolve({});
                    });
                    return;
                }
            } catch (e) {}
            resolve({});
        });
    }

    function shuffle(arr) {
        return arr.slice().sort(function () { return Math.random() - 0.5; });
    }

    function uniqBy(arr, key) {
        var seen = {};
        var out = [];
        for (var i = 0; i < arr.length; i++) {
            var item = arr[i];
            if (!item || !item[key] || seen[item[key]]) continue;
            seen[item[key]] = true;
            out.push(item);
        }
        return out;
    }

    function esc(s) {
        return String(s || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function year(m) {
        return String(m.release_date || m.first_air_date || '').slice(0, 4);
    }

    function rate(m) {
        return m.vote_average ? Number(m.vote_average).toFixed(1) : '—';
    }

    function votes(m) {
        return Number(m.vote_count || 0).toLocaleString('ru-RU');
    }

    function catLabel(m) {
        var labels = { cult: 'Классика', up: 'Скоро', now: 'В эфире' };
        return labels[m._cat] || 'Каталог';
    }

    function injectCss() {
        if (document.getElementById('vhs-style')) return;
        var s = document.createElement('style');
        s.id = 'vhs-style';
        s.textContent =
            '.vhs-root{position:relative;min-height:100vh;background:#0a0c10;color:#fff;padding-bottom:4em;overflow-x:hidden}' +
            '.vhs-hero{position:relative;height:78vh;min-height:420px;overflow:hidden;background:#0a0c10}' +
            '.vhs-hero .bg{position:absolute;inset:0;background-size:cover;background-position:center 20%;transition:opacity .5s ease;opacity:0}' +
            '.vhs-hero .bg.on{opacity:1}' +
            '.vhs-hero .veil{position:absolute;inset:0;background:linear-gradient(90deg,rgba(8,10,14,.95) 0%,rgba(8,10,14,.76) 28%,rgba(8,10,14,.15) 55%,rgba(8,10,14,0) 72%),linear-gradient(0deg,rgba(8,10,14,.98) 0%,rgba(8,10,14,.4) 22%,rgba(8,10,14,0) 48%)}' +
            '.vhs-hero .info{position:absolute;left:5%;bottom:12%;max-width:48%;z-index:2}' +
            '.vhs-hero .badge{display:inline-block;font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;padding:.3em .8em;border:1px solid rgba(255,255,255,.4);border-radius:2px;background:rgba(0,0,0,.45);margin-bottom:.7em}' +
            '.vhs-hero .title{margin:0 0 .35em;line-height:1}' +
            '.vhs-hero .title img.logo{max-height:140px;width:auto;max-width:100%;filter:drop-shadow(0 8px 26px rgba(0,0,0,.85))}' +
            '.vhs-hero .title span.txt{font-size:2.5rem;font-weight:800;text-shadow:0 2px 16px rgba(0,0,0,.75)}' +
            '.vhs-hero .meta{opacity:.92;font-size:1rem;margin-bottom:1.1em;letter-spacing:.02em}' +
            '.vhs-hero .meta b{color:#46d369}' +
            '.vhs-hero .btns{display:flex;gap:.8em;flex-wrap:wrap}' +
            '.vhs-btn{cursor:pointer;border:0;border-radius:4px;padding:.75em 1.8em;font-size:1rem;font-weight:700;color:#fff;background:rgba(255,255,255,.18);box-shadow:0 6px 20px rgba(0,0,0,.45);transition:transform .12s}' +
            '.vhs-btn.primary{background:#e50914;box-shadow:0 8px 26px rgba(229,9,20,.5)}' +
            '.vhs-btn.focus,.vhs-btn:focus,.vhs-btn:hover{transform:scale(1.05);outline:2px solid #fff;outline-offset:2px}' +
            '.vhs-rows{position:relative;z-index:3;margin-top:-2.2em}' +
            '.vhs-row{margin:1.5em 0 0;padding:0 5%}' +
            '.vhs-row h2{font-size:1.25rem;margin:0 0 .7em;font-weight:600}' +
            '.vhs-row .track{display:flex;gap:.8em;overflow-x:auto;scrollbar-width:none;padding:.4em 0 .8em}' +
            '.vhs-row .track::-webkit-scrollbar{display:none}' +
            '.vhs-card{flex:0 0 auto;width:175px;cursor:pointer;border-radius:6px;overflow:hidden;background:#15181e;transition:transform .15s;box-shadow:0 4px 14px rgba(0,0,0,.5)}' +
            '.vhs-card img{width:100%;aspect-ratio:2/3;object-fit:cover;display:block;background:#1c2027}' +
            '.vhs-card.focus,.vhs-card:focus,.vhs-card:hover{transform:scale(1.07);outline:2px solid #fff;outline-offset:2px;z-index:4}' +
            '.vhs-card .cap{font-size:.8rem;padding:.45em .55em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.vhs-empty{padding:4em 5%;opacity:.8;font-size:1.1rem}';
        (document.head || document.documentElement).appendChild(s);
    }

    function buildPool() {
        var cached = Cache.get('pool');
        if (cached && cached.length) return Promise.resolve(cached);

        return Promise.all([
            tmdbGet('movie/top_rated?page=1&language=ru-RU'),
            tmdbGet('movie/upcoming?page=1&language=ru-RU'),
            tmdbGet('movie/now_playing?page=1&language=ru-RU')
        ]).then(function (res) {
            var cult = (res[0] && res[0].results) || [];
            var up = (res[1] && res[1].results) || [];
            var now = (res[2] && res[2].results) || [];

            var cultF = cult.filter(function (m) { return (m.vote_count || 0) >= CFG.cult_vote_min; });
            var merged = []
                .concat(shuffle(cultF).slice(0, 10).map(function (m) { return Object.assign({}, m, { _cat: 'cult', media_type: 'movie' }); }))
                .concat(shuffle(up).slice(0, 7).map(function (m) { return Object.assign({}, m, { _cat: 'up', media_type: 'movie' }); }))
                .concat(shuffle(now).slice(0, 7).map(function (m) { return Object.assign({}, m, { _cat: 'now', media_type: 'movie' }); }));

            var pool = uniqBy(merged, 'id').slice(0, CFG.hero_count);
            if (pool.length) Cache.set('pool', pool);
            return pool;
        });
    }

    function loadRows() {
        var cached = Cache.get('rows');
        if (cached && cached.length) return Promise.resolve(cached);

        return Promise.all([
            tmdbGet('movie/now_playing?page=1&language=ru-RU'),
            tmdbGet('movie/upcoming?page=1&language=ru-RU')
        ]).then(function (res) {
            var rows = [
                { title: 'Популярное сейчас', items: (res[0] && res[0].results) || [], type: 'movie' },
                { title: 'Скоро', items: (res[1] && res[1].results) || [], type: 'movie' }
            ].filter(function (r) { return r.items.length > 0; });
            if (rows.length) Cache.set('rows', rows);
            return rows;
        });
    }

    function fetchHeroArt(m) {
        var id = m.id;
        var t = m.media_type || (m.title ? 'movie' : 'tv');
        var p = memImg[id] ? Promise.resolve(memImg[id]) : tmdbGet(t + '/' + id + '/images?include_image_language=ru,en,null').then(function (im) {
            memImg[id] = im || {};
            return memImg[id];
        });
        return p.then(function (im) {
            var bd = (im.backdrops || []).filter(function (b) { return b.width >= 1280; });
            bd.sort(function (a, b) { return (b.width * b.height) - (a.width * a.height); });
            var logos = im.logos || [];
            var logo = logos.filter(function (l) { return l.iso_639_1 === 'ru'; })[0] || logos[0];
            return {
                path: (bd[0] && bd[0].file_path) || m.backdrop_path || '',
                logo: (logo && logo.file_path) || ''
            };
        });
    }

    function openCard(m) {
        var type = m.media_type || (m.title ? 'movie' : 'tv');
        Lampa.Activity.push({
            url: '',
            title: m.title || m.name || '',
            component: 'full',
            id: m.id,
            method: type,
            card: m,
            source: 'tmdb'
        });
    }

    function openShelf() {
        Lampa.Activity.push({
            url: '',
            title: PLUGIN_TITLE,
            component: PLUGIN_NAME
        });
    }

    function VhsComponent() {
        var root = document.createElement('div');
        root.className = 'vhs-root';

        var pool = [];
        var heroIdx = 0;
        var heroTimer = null;
        var dbTimer = null;
        var current = null;
        var destroyed = false;
        var heroBg, heroTitle, heroMeta, heroBadge, rowsWrap;

        function stopCycle() {
            if (heroTimer) { clearInterval(heroTimer); heroTimer = null; }
        }

        function startCycle() {
            stopCycle();
            if (destroyed || pool.length < 2) return;
            heroTimer = setInterval(function () {
                heroIdx = (heroIdx + 1) % pool.length;
                paintHero(pool[heroIdx]);
            }, CFG.hero_cycle_ms);
        }

        function paintHero(m) {
            if (!m || destroyed) return;
            current = m;
            fetchHeroArt(m).then(function (art) {
                if (destroyed || current !== m) return;
                if (art.path) {
                    var blur = imgUrl(art.path, 'blur');
                    var big = imgUrl(art.path, isTV() ? 'heroTv' : 'heroPhone');
                    heroBg.style.backgroundImage = 'url(' + blur + ')';
                    heroBg.classList.add('on');
                    var hi = new Image();
                    hi.onload = function () {
                        if (!destroyed && current === m) heroBg.style.backgroundImage = 'url(' + big + ')';
                    };
                    hi.src = big;
                }
                heroBadge.textContent = catLabel(m);
                heroTitle.innerHTML = art.logo
                    ? '<img class="logo" src="' + imgUrl(art.logo, 'logo') + '" alt="">'
                    : '<span class="txt">' + esc(m.title || m.name || '') + '</span>';
                heroMeta.innerHTML = year(m) + ' &nbsp;&bull;&nbsp; <b>&#9733; ' + rate(m) + '</b> &nbsp;&bull;&nbsp; ' + votes(m) + ' голосов';
            });
        }

        function buildRow(row) {
            var el = document.createElement('div');
            el.className = 'vhs-row';
            el.innerHTML = '<h2>' + esc(row.title) + '</h2><div class="track"></div>';
            var track = el.querySelector('.track');

            row.items.slice(0, 20).forEach(function (m) {
                var item = Object.assign({}, m, { media_type: m.media_type || row.type });
                var card = document.createElement('div');
                card.className = 'vhs-card selector';
                card.tabIndex = 0;
                card.innerHTML = '<img loading="lazy" src="' + imgUrl(item.poster_path, 'poster') + '" alt=""><div class="cap">' + esc(item.title || item.name || '') + '</div>';

                var onFocus = function () {
                    clearTimeout(dbTimer);
                    stopCycle();
                    dbTimer = setTimeout(function () {
                        paintHero(item);
                        startCycle();
                    }, CFG.focus_debounce_ms);
                };

                card.addEventListener('click', function () { openCard(item); });
                card.addEventListener('focus', onFocus);
                card.addEventListener('mouseenter', onFocus);
                track.appendChild(card);
            });

            rowsWrap.appendChild(el);
        }

        this.create = function () {
            injectCss();
            root.innerHTML =
                '<div class="vhs-hero"><div class="bg"></div><div class="veil"></div><div class="info">' +
                '<span class="badge"></span><div class="title"></div><div class="meta"></div><div class="btns">' +
                '<button class="vhs-btn primary selector" data-act="open">&#9654; Открыть</button>' +
                '<button class="vhs-btn selector" data-act="refresh">&#8635; Обновить</button>' +
                '</div></div></div><div class="vhs-rows"></div>';

            heroBg = root.querySelector('.bg');
            heroTitle = root.querySelector('.title');
            heroMeta = root.querySelector('.meta');
            heroBadge = root.querySelector('.badge');
            rowsWrap = root.querySelector('.vhs-rows');

            root.querySelector('[data-act="open"]').addEventListener('click', function () {
                if (current) openCard(current);
            });
            root.querySelector('[data-act="refresh"]').addEventListener('click', function () {
                Cache.clear();
                if (Lampa.Activity && Lampa.Activity.replace) {
                    Lampa.Activity.replace({ component: PLUGIN_NAME, title: PLUGIN_TITLE });
                } else {
                    openShelf();
                }
            });

            Promise.all([buildPool(), loadRows()]).then(function (res) {
                if (destroyed) return;
                pool = res[0] || [];
                var rows = res[1] || [];
                if (pool.length) {
                    heroIdx = 0;
                    paintHero(pool[0]);
                    startCycle();
                } else {
                    rowsWrap.innerHTML = '<div class="vhs-empty">Не удалось загрузить подборку TMDB. Проверь сеть или источник TMDB в Lampa.</div>';
                }
                rows.forEach(buildRow);
            });

            return root;
        };

        this.start = function () {
            if (Lampa.Controller && Lampa.Controller.add) {
                Lampa.Controller.add('content', {
                    toggle: function () {
                        Lampa.Controller.collectionSet(root);
                        Lampa.Controller.collectionFocus(root.querySelector('.selector') || false, root);
                    },
                    left: function () {
                        if (window.Navigator && Navigator.canmove('left')) Navigator.move('left');
                        else Lampa.Controller.toggle('menu');
                    },
                    right: function () {
                        if (window.Navigator && Navigator.canmove('right')) Navigator.move('right');
                    },
                    up: function () {
                        if (window.Navigator && Navigator.canmove('up')) Navigator.move('up');
                        else Lampa.Controller.toggle('head');
                    },
                    down: function () {
                        if (window.Navigator && Navigator.canmove('down')) Navigator.move('down');
                    },
                    back: function () {
                        Lampa.Activity.backward();
                    }
                });
                Lampa.Controller.toggle('content');
            }
            startCycle();
        };

        this.pause = stopCycle;
        this.stop = stopCycle;
        this.render = function () { return root; };
        this.destroy = function () {
            destroyed = true;
            stopCycle();
            clearTimeout(dbTimer);
            if (root.parentNode) root.parentNode.removeChild(root);
        };
    }

    function ensureMenuItem() {
        try {
            if (!window.$) return;
            var list = $('.menu .menu__list').eq(0);
            if (!list.length || list.find('[data-action="' + PLUGIN_NAME + '"]').length) return;
            var item = $(
                '<li class="menu__item selector" data-action="' + PLUGIN_NAME + '">' +
                    '<div class="menu__ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="24" height="24"><rect x="2" y="5" width="20" height="14" rx="2"></rect><circle cx="8" cy="12" r="2"></circle><circle cx="16" cy="12" r="2"></circle></svg></div>' +
                    '<div class="menu__text">V.H.S.</div>' +
                '</li>'
            );
            item.on('hover:enter click', openShelf);
            list.append(item);
        } catch (e) {}
    }

    function initPlugin() {
        if (window.VHS_INITIALIZED) return;
        window.VHS_INITIALIZED = true;

        try {
            if (window.Lampa && Lampa.Manifest && Lampa.Manifest.plugins) {
                Lampa.Manifest.plugins[PLUGIN_NAME] = {
                    name: PLUGIN_TITLE,
                    version: PLUGIN_VERSION,
                    description: 'Видео-полка с динамическим героем'
                };
            }
            if (window.Lampa && Lampa.Component && Lampa.Component.add) {
                Lampa.Component.add(PLUGIN_NAME, VhsComponent);
            }
            if (window.Lampa && Lampa.SettingsApi && Lampa.SettingsApi.addParam) {
                Lampa.SettingsApi.addParam({
                    component: 'interface',
                    param: {
                        name: 'vhs.quality',
                        type: 'select',
                        values: { auto: 'Авто', ultra: 'Ultra (4K)', high: 'High (1080p)', low: 'Low' },
                        default: 'auto'
                    },
                    field: {
                        name: PLUGIN_TITLE + ' — качество',
                        description: 'Версия v' + PLUGIN_VERSION
                    }
                });
                Lampa.SettingsApi.addParam({
                    component: 'interface',
                    param: { name: 'vhs.open', type: 'button' },
                    field: { name: 'Открыть ' + PLUGIN_TITLE, description: 'Запустить V.H.S. v' + PLUGIN_VERSION },
                    onChange: openShelf
                });
            }
            ensureMenuItem();
            if (window.Lampa && Lampa.Listener && Lampa.Listener.follow) {
                Lampa.Listener.follow('menu', function (e) {
                    if (e && e.type === 'ready') ensureMenuItem();
                });
            }
            safeLog(PLUGIN_TITLE + ' v' + PLUGIN_VERSION + ' загружен.');
        } catch (e) {
            safeLog('Ошибка инициализации:', e);
        }
    }

    if (window.appready && window.Lampa) {
        initPlugin();
    } else if (window.Lampa && Lampa.Listener && Lampa.Listener.follow) {
        Lampa.Listener.follow('app', function (e) {
            if (e && e.type === 'ready') initPlugin();
        });
    } else {
        window.addEventListener('load', function () { setTimeout(initPlugin, 500); });
    }
})();
