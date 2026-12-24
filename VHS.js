/* Video Home Shelf (V.H.S.) v0.0.5 */
(function () {
    'use strict';

    var VERSION = '0.0.5';
    var TITLE = 'Video Home Shelf';
    var COMP_NAME = 'vhs_shelf';
    var READY_KEY = 'plugin_vhs_v005_ready';
    if (window[READY_KEY]) return;
    window[READY_KEY] = true;

    var K_QUALITY = 'vhs_v005_quality';
    var K_CACHE_POOL = 'vhs_v005_cache_pool';
    var K_CACHE_ROWS = 'vhs_v005_cache_rows';
    var K_LOGS = 'vhs_v005_logs';

    var CACHE_TTL = 12 * 3600 * 1000;
    var HERO_COUNT = 24;
    var HERO_CYCLE_MS = 12000;
    var FOCUS_DEBOUNCE_MS = 300;
    var CULT_VOTE_MIN = 5000;
    var MAX_LOGS = 200;

    // Опционально: если у тебя в Lampa TMDB заблокирован и нужен свой прокси/зеркало
    var TMDB_PROXY_BASE = ''; // например: 'https://api.tmdb.org/3' или свой воркер

    var TIERS = {
        ultra: { heroTv: 'original', heroPhone: 'w1920', poster: 'w500', blur: 'w300', logo: 'w500' },
        high:  { heroTv: 'w1280',    heroPhone: 'w1280', poster: 'w342', blur: 'w185', logo: 'w300' },
        low:   { heroTv: 'w780',     heroPhone: 'w780',  poster: 'w185', blur: 'w92',  logo: 'w185' }
    };

    var logs = [];
    var flushTimer = null;
    var memImg = Object.create(null);

    /* ---------------------------- HELPERS & LOGS ---------------------------- */

    function sGet(k, d) {
        try {
            var v = Lampa.Storage.get(k, d);
            return (v === undefined || v === null) ? d : v;
        } catch (e) { return d; }
    }

    function sSet(k, v) {
        try { Lampa.Storage.set(k, v); } catch (e) {}
    }

    function sDel(k) {
        try { Lampa.Storage.delete(k); } catch (e) {}
    }

    function flushLogs() {
        flushTimer = null;
        sSet(K_LOGS, logs.slice(-MAX_LOGS));
    }

    function addLog(tag, data) {
        var msg = typeof data === 'string' ? data : (function () {
            try { return JSON.stringify(data); } catch (e) { return String(data); }
        })();
        logs.push({ ts: new Date().toISOString().slice(11, 23), tag: tag || 'info', data: msg.slice(0, 320) });
        if (logs.length > MAX_LOGS) logs = logs.slice(-MAX_LOGS);
        if (!flushTimer) flushTimer = setTimeout(flushLogs, 1000);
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

    function copyLogs() {
        var text = getLogs().map(function (x) { return x.ts + ' [' + x.tag + '] ' + x.data; }).join('\n');
        if (!text) return Lampa.Noty.show('Логов пока нет');
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
                Lampa.Noty.show('Логи скопированы');
            }, function () { fallbackCopy(text); });
        } else {
            fallbackCopy(text);
        }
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

    function getTier() {
        var saved = sGet(K_QUALITY, 'auto');
        return TIERS[saved] ? saved : detectTier();
    }

    function imgUrl(path, kind) {
        if (!path) return '';
        var t = TIERS[getTier()] || TIERS.high;
        return 'https://image.tmdb.org/t/p/' + t[kind] + path;
    }

    function esc(s) {
        return String(s || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function shuffle(arr) {
        return arr.slice().sort(function () { return Math.random() - 0.5; });
    }

    function uniqBy(arr, key) {
        var seen = Object.create(null);
        var out = [];
        for (var i = 0; i < arr.length; i++) {
            var it = arr[i];
            if (!it || !it[key] || seen[it[key]]) continue;
            seen[it[key]] = true;
            out.push(it);
        }
        return out;
    }

    function year(m) { return String(m.release_date || m.first_air_date || '').slice(0, 4); }
    function rate(m) { return m.vote_average ? Number(m.vote_average).toFixed(1) : '—'; }
    function votes(m) { return Number(m.vote_count || 0).toLocaleString('ru-RU'); }
    function catLabel(m) { return ({ cult: 'Классика', up: 'Скоро', now: 'В эфире' })[m._cat] || 'Каталог'; }

    /* ---------------------------- TMDB & CACHE ---------------------------- */

    function readCache(key) {
        var raw = sGet(key, null);
        if (!raw) return null;
        try {
            var obj = (typeof raw === 'string') ? JSON.parse(raw) : raw;
            if (obj && obj.t && (Date.now() - obj.t < CACHE_TTL) && obj.v && obj.v.length) return obj.v;
        } catch (e) {}
        return null;
    }

    function writeCache(key, val) {
        try { sSet(key, JSON.stringify({ t: Date.now(), v: val })); } catch (e) {}
    }

    function clearCache() {
        sDel(K_CACHE_POOL);
        sDel(K_CACHE_ROWS);
        memImg = Object.create(null);
        addLog('cache:clear', 'done');
    }

    function formatErr(err) {
        if (!err) return 'empty';
        if (typeof err === 'string') return err;
        try {
            if (err.status || err.statusText) return 'HTTP ' + (err.status || '') + ' ' + (err.statusText || '');
            return JSON.stringify(err).slice(0, 140);
        } catch (e) { return String(err); }
    }

    function tmdbGet(url) {
        return new Promise(function (resolve) {
            var tmdb = window.Lampa && Lampa.Api && Lampa.Api.sources && Lampa.Api.sources.tmdb;

            function tryReguestFallback() {
                var Req = window.Lampa && (Lampa.Reguest || Lampa.Network);
                if (!Req || !TMDB_PROXY_BASE) {
                    return resolve({});
                }
                var fullUrl = TMDB_PROXY_BASE.replace(/\/+$/, '') + '/' + url.replace(/^\/+/, '');
                try {
                    var r = new Req();
                    var fn = r.native || r.silent || r.quiet;
                    if (!fn) return resolve({});
                    fn.call(r, fullUrl, function (data) {
                        try {
                            resolve(typeof data === 'string' ? JSON.parse(data) : (data || {}));
                        } catch (e) { resolve({}); }
                    }, function (err) {
                        addLog('tmdb:proxy_err', fullUrl + ' ' + formatErr(err));
                        resolve({});
                    }, false, { dataType: 'json', timeout: 6000 });
                } catch (e) {
                    resolve({});
                }
            }

            if (!tmdb || typeof tmdb.get !== 'function') {
                addLog('tmdb:noapi', url);
                return tryReguestFallback();
            }

            // Попытка 1: как в v0.0.4
            tmdb.get(url, {}, function (json) {
                if (json && (json.results || json.backdrops || json.logos)) return resolve(json);
                // Попытка 2: объект параметров с url/path
                var cleanUrl = url.replace(/^\/+/, '');
                var parts = cleanUrl.split('?');
                var params = { url: parts[0] };
                if (parts[1]) {
                    parts[1].split('&').forEach(function (kv) {
                        var pair = kv.split('=');
                        if (pair[0]) params[decodeURIComponent(pair[0])] = decodeURIComponent(pair[1] || '');
                    });
                }
                tmdb.get(params, {}, function (json2) {
                    if (json2 && (json2.results || json2.backdrops || json2.logos)) return resolve(json2);
                    addLog('tmdb:empty', url);
                    tryReguestFallback();
                }, function (err2) {
                    addLog('tmdb:err2', url + ' ' + formatErr(err2));
                    tryReguestFallback();
                });
            }, function (err) {
                addLog('tmdb:err', url + ' ' + formatErr(err));
                tryReguestFallback();
            });
        });
    }

    function loadShelfData(noCache) {
        var poolCached = !noCache && readCache(K_CACHE_POOL);
        var rowsCached = !noCache && readCache(K_CACHE_ROWS);
        if (poolCached && rowsCached) {
            addLog('data:cache', 'pool=' + poolCached.length + ' rows=' + rowsCached.length);
            return Promise.resolve({ pool: poolCached, rows: rowsCached });
        }

        addLog('data:req', noCache ? 'fresh' : 'miss');
        return Promise.all([
            tmdbGet('movie/top_rated?page=1&language=ru-RU'),
            tmdbGet('movie/upcoming?page=1&language=ru-RU'),
            tmdbGet('movie/now_playing?page=1&language=ru-RU')
        ]).then(function (res) {
            var cult = (res[0] && res[0].results) || [];
            var up = (res[1] && res[1].results) || [];
            var now = (res[2] && res[2].results) || [];

            var cultF = cult.filter(function (m) { return (m.vote_count || 0) >= CULT_VOTE_MIN; });
            var pool = uniqBy(
                []
                    .concat(shuffle(cultF).slice(0, 10).map(function (m) { return Object.assign({}, m, { _cat: 'cult', media_type: 'movie' }); }))
                    .concat(shuffle(up).slice(0, 7).map(function (m) { return Object.assign({}, m, { _cat: 'up', media_type: 'movie' }); }))
                    .concat(shuffle(now).slice(0, 7).map(function (m) { return Object.assign({}, m, { _cat: 'now', media_type: 'movie' }); })),
                'id'
            ).slice(0, HERO_COUNT);

            var rows = [
                { title: 'Популярное сейчас', items: now, type: 'movie' },
                { title: 'Скоро', items: up, type: 'movie' }
            ].filter(function (r) { return r.items.length > 0; });

            if (pool.length) writeCache(K_CACHE_POOL, pool);
            if (rows.length) writeCache(K_CACHE_ROWS, rows);
            addLog('data:ok', 'pool=' + pool.length + ' rows=' + rows.length);
            return { pool: pool, rows: rows };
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
        addLog('open:card', type + ':' + m.id);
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

    /* ---------------------------- MENUS & DIAG ---------------------------- */

    function restoreFocus() {
        try { Lampa.Controller.toggle('content'); } catch (e) {}
    }

    function selectMenu(title, items, cb) {
        Lampa.Select.show({ title: title, items: items, onSelect: cb, onBack: restoreFocus });
    }

    function openShelf() {
        addLog('nav:open', VERSION);
        Lampa.Activity.push({
            url: '',
            title: TITLE,
            component: COMP_NAME
        });
    }

    function showLogs() {
        var list = getLogs();
        var items = [
            { title: 'Скопировать логи (' + list.length + ')', act: 'copy' },
            { title: 'Очистить логи', act: 'clear' }
        ];
        list.slice(-25).reverse().forEach(function (x) {
            items.push({ title: x.ts + ' · ' + x.tag, subtitle: x.data, act: 'copy' });
        });
        selectMenu('Логи · V.H.S. ' + VERSION, items, function (it) {
            Lampa.Select.close();
            if (it.act === 'clear') {
                clearLogs();
                Lampa.Noty.show('Логи очищены');
                setTimeout(showLogs, 80);
            } else {
                copyLogs();
            }
        });
    }

    function showQualityMenu() {
        var cur = sGet(K_QUALITY, 'auto');
        var list = [
            ['auto', 'Авто'],
            ['ultra', 'Ultra (4K)'],
            ['high', 'High (1080p)'],
            ['low', 'Low (слабое устройство)']
        ];
        selectMenu('Качество · V.H.S.', list.map(function (q) {
            return { title: (q[0] === cur ? '• ' : '') + q[1], val: q[0] };
        }), function (it) {
            sSet(K_QUALITY, it.val);
            addLog('cfg:quality', it.val);
            Lampa.Select.close();
            Lampa.Noty.show('Качество: ' + it.val);
            setTimeout(showShelfMenu, 80);
        });
    }

    function runDiag() {
        Lampa.Loading.start();
        clearCache();
        loadShelfData(true).then(function (d) {
            Lampa.Loading.stop();
            var info = 'pool=' + (d.pool ? d.pool.length : 0) + ', rows=' + (d.rows ? d.rows.length : 0);
            addLog('diag:ok', info);
            Lampa.Noty.show('V.H.S. ' + VERSION + ': ' + info);
        }, function (err) {
            Lampa.Loading.stop();
            addLog('diag:err', String(err || ''));
            Lampa.Noty.show('Ошибка диагностики');
        });
    }

    function showShelfMenu() {
        var curQ = sGet(K_QUALITY, 'auto');
        selectMenu('V.H.S. · ' + VERSION, [
            { title: 'Открыть полку', subtitle: 'Герой + подборки', act: 'open' },
            { title: 'Качество: ' + curQ, subtitle: 'Авто / Ultra / High / Low', act: 'qual' },
            { title: 'Сбросить кэш и проверить TMDB', subtitle: 'Принудительное обновление', act: 'diag' },
            { title: 'Логи (' + getLogs().length + ')', subtitle: 'Просмотр и копирование', act: 'logs' }
        ], function (it) {
            Lampa.Select.close();
            setTimeout(function () {
                if (it.act === 'open') openShelf();
                else if (it.act === 'qual') showQualityMenu();
                else if (it.act === 'diag') runDiag();
                else if (it.act === 'logs') showLogs();
            }, 80);
        });
    }

    /* ---------------------------- COMPONENT ---------------------------- */

    function VhsShelfComponent() {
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
            }, HERO_CYCLE_MS);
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
                    }, FOCUS_DEBOUNCE_MS);
                };

                card.addEventListener('click', function () { openCard(item); });
                card.addEventListener('focus', onFocus);
                card.addEventListener('mouseenter', onFocus);
                track.appendChild(card);
            });

            rowsWrap.appendChild(el);
        }

        this.create = function () {
            root.innerHTML =
                '<div class="vhs-hero"><div class="bg"></div><div class="veil"></div><div class="info">' +
                '<span class="badge"></span><div class="title"></div><div class="meta"></div><div class="btns">' +
                '<button class="vhs-btn primary selector" data-act="open">&#9654; Открыть</button>' +
                '<button class="vhs-btn selector" data-act="menu">&#9776; Меню V.H.S.</button>' +
                '</div></div></div><div class="vhs-rows"></div>';

            heroBg = root.querySelector('.bg');
            heroTitle = root.querySelector('.title');
            heroMeta = root.querySelector('.meta');
            heroBadge = root.querySelector('.badge');
            rowsWrap = root.querySelector('.vhs-rows');

            root.querySelector('[data-act="open"]').addEventListener('click', function () {
                if (current) openCard(current);
            });
            root.querySelector('[data-act="menu"]').addEventListener('click', showShelfMenu);

            loadShelfData(false).then(function (data) {
                if (destroyed) return;
                pool = data.pool || [];
                var rows = data.rows || [];
                if (pool.length) {
                    heroIdx = 0;
                    paintHero(pool[0]);
                    startCycle();
                } else {
                    rowsWrap.innerHTML = '<div class="vhs-empty">TMDB не вернул данные. Открой «Меню V.H.S.» → «Логи» и проверь, работает ли у тебя штатный TMDB в Lampa.</div>';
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
                    back: function () { Lampa.Activity.backward(); }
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

    /* ---------------------------- INIT ---------------------------- */

    function injectCss() {
        if (document.getElementById('vhs-v005-css')) return;
        var st = document.createElement('style');
        st.id = 'vhs-v005-css';
        st.textContent =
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
        document.head.appendChild(st);
    }

    function addMenu() {
        if (!window.$) return;
        var list = $('.menu .menu__list').eq(0);
        if (!list.length || list.find('.vhs-menu-item').length) return;
        var btn = $(
            '<li class="menu__item selector vhs-menu-item">' +
                '<div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"></rect><circle cx="8" cy="12" r="2"></circle><circle cx="16" cy="12" r="2"></circle></svg></div>' +
                '<div class="menu__text">V.H.S.</div>' +
            '</li>'
        );
        btn.on('hover:enter', openShelf);
        btn.on('hover:long', showShelfMenu);
        list.append(btn);
        addLog('menu:added', VERSION);
    }

    function start() {
        if (Lampa.Component && Lampa.Component.add && !(Lampa.Component.get && Lampa.Component.get(COMP_NAME))) {
            Lampa.Component.add(COMP_NAME, VhsShelfComponent);
        }
        injectCss();
        addLog('plugin:ready', VERSION);
        addMenu();
    }

    if (window.Lampa) {
        (window.appready ? start() : Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') start();
        }));
    }
})();
