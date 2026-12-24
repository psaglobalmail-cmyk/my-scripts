/* Video Home Shelf (V.H.S.) v0.0.6 */
(function () {
    'use strict';

    var VERSION = '0.0.6';
    var COMP = 'vhs_shelf';
    var K_LOGS = 'vhs_v006_logs';
    var CYCLE_MS = 12000;
    var FOCUS_MS = 260;

    if (window.vhs_v006_ready) return;
    window.vhs_v006_ready = true;

    var logs = [];
    var artCache = Object.create(null);

    function log(tag, msg) {
        logs.push(new Date().toISOString().slice(11, 23) + ' [' + tag + '] ' + String(msg || '').slice(0, 220));
        if (logs.length > 140) logs.shift();
        try { Lampa.Storage.set(K_LOGS, logs); } catch (e) {}
    }

    function esc(s) {
        return String(s || '').replace(/[&<>]/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c];
        });
    }

    function tmdbImg(path, kind) {
        if (!path) return '';
        if (/^https?:\/\//i.test(path)) return path;
        var pref = '';
        try { pref = String(Lampa.Storage.get('poster_size', '') || ''); } catch (e) {}
        var size = kind === 'poster'
            ? (pref.indexOf('w780') >= 0 ? 'w342' : 'w500')
            : (pref.indexOf('original') >= 0 ? 'original' : (pref.indexOf('w780') >= 0 ? 'w780' : 'w1280'));
        return 'https://image.tmdb.org/t/p/' + size + path;
    }

    function errCode(err) {
        if (!err) return 'empty';
        if (typeof err === 'string') return err;
        return err.status ? 'HTTP ' + err.status : (err.statusText || err.message || 'err');
    }

    function tmdbCall(path, params, done) {
        var tmdb = window.Lampa && Lampa.Api && Lampa.Api.sources && Lampa.Api.sources.tmdb;
        if (!tmdb || typeof tmdb.get !== 'function') {
            log('tmdb:noapi', path);
            return done(null, 'no_tmdb');
        }
        var p = Object.assign({ language: 'ru-RU', page: 1 }, params || {});
        tmdb.get(path, p, function (res) {
            if (res && (res.results || res.backdrops || res.logos || res.parts)) return done(res);
            var clean = path.replace(/^\/+/, '');
            var q = Object.keys(p).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(p[k]); }).join('&');
            tmdb.get(clean + (q ? (clean.indexOf('?') >= 0 ? '&' : '?') + q : ''), {}, function (res2) {
                if (res2 && (res2.results || res2.backdrops || res2.logos || res2.parts)) return done(res2);
                log('tmdb:empty', path);
                done(null, 'empty');
            }, function (e2) {
                log('tmdb:err2', path + ' ' + errCode(e2));
                done(null, errCode(e2));
            });
        }, function (e1) {
            log('tmdb:err', path + ' ' + errCode(e1));
            done(null, errCode(e1));
        });
    }

    function readLampaFallbackRows() {
        var out = [];
        try {
            var keys = ['activity', 'home', 'lampa_main_cache'];
            for (var i = 0; i < keys.length; i++) {
                var v = Lampa.Storage.get(keys[i], null);
                if (!v) continue;
                var list = Array.isArray(v) ? v : (v.results || v.parts || []);
                if (list && list.length) {
                    out.push({ title: 'Из кэша Lampa', items: list.filter(function (x) { return x && (x.backdrop_path || x.poster_path); }) });
                    break;
                }
            }
        } catch (e) {}
        if (!out.length && window.Lampa && Lampa.Activity && typeof Lampa.Activity.active === 'function') {
            try {
                var act = Lampa.Activity.active();
                var cards = (act && act.activity && act.activity.data && act.activity.data.results) || [];
                if (cards.length) out.push({ title: 'Текущая лента', items: cards });
            } catch (e) {}
        }
        return out;
    }

    function loadCatalog(done) {
        var pending = 2, resNow = [], resUp = [];
        function finish() {
            if (--pending > 0) return;
            var rows = [];
            if (resNow.length) rows.push({ title: 'Популярное сейчас', items: resNow });
            if (resUp.length) rows.push({ title: 'Скоро', items: resUp });
            if (!rows.length) {
                rows = readLampaFallbackRows();
                if (rows.length) log('cat:fallback', rows[0].items.length);
            }
            var pool = [];
            rows.forEach(function (r) {
                (r.items || []).forEach(function (m) {
                    if (m && (m.backdrop_path || m.poster_path) && pool.length < 24) pool.push(m);
                });
            });
            log('cat:ok', 'pool=' + pool.length + ' rows=' + rows.length);
            done(pool, rows);
        }
        tmdbCall('movie/now_playing', { page: 1 }, function (d) { resNow = (d && d.results) || []; finish(); });
        tmdbCall('movie/upcoming', { page: 1 }, function (d) { resUp = (d && d.results) || []; finish(); });
    }

    function openCard(m) {
        Lampa.Activity.push({
            url: '',
            title: m.title || m.name || '',
            component: 'full',
            id: m.id,
            method: m.media_type || (m.title ? 'movie' : 'tv'),
            card: m,
            source: m.source || 'tmdb'
        });
    }

    function openTrailer(m) {
        var type = m.media_type || (m.title ? 'movie' : 'tv');
        tmdbCall(type + '/' + m.id + '/videos', { language: 'ru-RU' }, function (d) {
            var list = (d && d.results) || [];
            var v = list.filter(function (x) { return x.site === 'YouTube' && /trailer|teaser/i.test(x.type || ''); })[0] || list[0];
            if (!v || !v.key) return Lampa.Noty.show('Трейлер не найден');
            if (Lampa.Player && Lampa.Player.play) {
                Lampa.Player.play({ title: (m.title || m.name) + ' — Трейлер', url: 'https://www.youtube.com/watch?v=' + v.key });
            } else {
                Lampa.Noty.show('YouTube ID: ' + v.key);
            }
        });
    }

    function injectCss() {
        if (document.getElementById('vhs-v006-css')) return;
        var st = document.createElement('style');
        st.id = 'vhs-v006-css';
        st.textContent =
            '.vhs-wrap{background:#0a0c10;color:#fff;min-height:100vh;padding-bottom:3em}' +
            '.vhs-hero{position:relative;height:74vh;min-height:380px;overflow:hidden;background:#0d1017}' +
            '.vhs-hero__layer{position:absolute;inset:0;background-size:cover;background-position:center 20%;opacity:0;transition:opacity .7s ease}' +
            '.vhs-hero__layer.is-on{opacity:1}' +
            '.vhs-hero__veil{position:absolute;inset:0;background:linear-gradient(90deg,rgba(8,10,14,.95) 0%,rgba(8,10,14,.72) 34%,rgba(8,10,14,0) 72%),linear-gradient(0deg,rgba(8,10,14,.98) 0%,transparent 45%)}' +
            '.vhs-hero__info{position:relative;z-index:2;max-width:48%;padding:16vh 5% 0}' +
            '.vhs-hero__logo{max-height:120px;max-width:100%;display:block;margin-bottom:.6em;filter:drop-shadow(0 6px 20px #000)}' +
            '.vhs-hero__title{font-size:2.4rem;font-weight:800;margin:0 0 .35em;text-shadow:0 2px 14px #000}' +
            '.vhs-hero__meta{opacity:.9;margin-bottom:1.1em}.vhs-hero__meta b{color:#46d369}' +
            '.vhs-hero__btns{display:flex;gap:.7em;flex-wrap:wrap}' +
            '.vhs-btn{border:0;border-radius:4px;padding:.7em 1.5em;font-weight:700;color:#fff;background:rgba(255,255,255,.18);cursor:pointer}' +
            '.vhs-btn--red{background:#e50914}.vhs-btn.focus,.vhs-btn:focus{outline:2px solid #fff}' +
            '.vhs-row{padding:1.2em 5% 0}.vhs-row__title{margin:0 0 .6em;font-size:1.2rem}' +
            '.vhs-track{display:flex;gap:.75em;overflow-x:auto;scrollbar-width:none}.vhs-track::-webkit-scrollbar{display:none}' +
            '.vhs-card{flex:0 0 165px;border-radius:6px;overflow:hidden;background:#151922;cursor:pointer}' +
            '.vhs-card img{width:100%;aspect-ratio:2/3;object-fit:cover;display:block}' +
            '.vhs-card__cap{padding:.4em .5em;font-size:.82rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.vhs-card.focus,.vhs-card:focus{outline:2px solid #fff;transform:scale(1.04)}';
        document.head.appendChild(st);
    }

    function ShelfComponent() {
        var root = document.createElement('div');
        root.className = 'vhs-wrap';
        var pool = [], idx = 0, current = null, alive = true;
        var layers = [], activeLayer = 0, cycleTimer = null, focusTimer = null;

        function stopCycle() {
            if (cycleTimer) { clearInterval(cycleTimer); cycleTimer = null; }
        }

        function startCycle() {
            stopCycle();
            if (!alive || pool.length < 2) return;
            cycleTimer = setInterval(function () {
                idx = (idx + 1) % pool.length;
                paintHero(pool[idx]);
            }, CYCLE_MS);
        }

        function swapBg(url) {
            if (!url || !layers.length) return;
            var next = layers[1 - activeLayer];
            var prev = layers[activeLayer];
            var img = new Image();
            img.onload = function () {
                if (!alive) return;
                next.style.backgroundImage = 'url(' + url + ')';
                next.classList.add('is-on');
                prev.classList.remove('is-on');
                activeLayer = 1 - activeLayer;
            };
            img.src = url;
        }

        function paintHero(m) {
            if (!m || !alive) return;
            current = m;
            var head = root.querySelector('.vhs-hero__head');
            var meta = root.querySelector('.vhs-hero__meta');
            var yr = (m.release_date || m.first_air_date || '').slice(0, 4);
            var rt = m.vote_average ? Number(m.vote_average).toFixed(1) : '—';

            head.innerHTML = '<div class="vhs-hero__title">' + esc(m.title || m.name || '') + '</div>';
            meta.innerHTML = yr + ' &bull; <b>&#9733; ' + rt + '</b> &bull; ' + (m.vote_count || 0) + ' голосов';

            var baseBg = tmdbImg(m.backdrop_path || m.poster_path, 'backdrop');
            if (baseBg) {
                layers[activeLayer].style.backgroundImage = 'url(' + baseBg + ')';
                layers[activeLayer].classList.add('is-on');
            }

            if (!m.id || m.source) return;
            var cached = artCache[m.id];
            function applyArt(im) {
                if (!alive || current !== m || !im) return;
                var bds = (im.backdrops || []).filter(function (b) { return b.width >= 1280; }).sort(function (a, b) { return b.width - a.width; });
                if (bds[0] && bds[0].file_path) swapBg(tmdbImg(bds[0].file_path, 'backdrop'));
                var logos = im.logos || [];
                var lg = logos.filter(function (l) { return l.iso_639_1 === 'ru'; })[0] || logos[0];
                if (lg && lg.file_path) head.innerHTML = '<img class="vhs-hero__logo" src="' + tmdbImg(lg.file_path, 'poster') + '" alt="">';
            }
            if (cached) return applyArt(cached);
            tmdbCall('movie/' + m.id + '/images', { include_image_language: 'ru,en,null' }, function (im) {
                if (im) artCache[m.id] = im;
                applyArt(im);
            });
        }

        function addRow(title, list) {
            if (!list || !list.length) return;
            var row = document.createElement('div');
            row.className = 'vhs-row';
            row.innerHTML = '<h2 class="vhs-row__title">' + esc(title) + '</h2><div class="vhs-track"></div>';
            var track = row.querySelector('.vhs-track');
            list.slice(0, 20).forEach(function (m) {
                var card = document.createElement('div');
                card.className = 'vhs-card selector';
                card.innerHTML = '<img loading="lazy" src="' + tmdbImg(m.poster_path || m.backdrop_path, 'poster') + '" alt=""><div class="vhs-card__cap">' + esc(m.title || m.name || '') + '</div>';
                var onPick = function () {
                    clearTimeout(focusTimer);
                    stopCycle();
                    focusTimer = setTimeout(function () {
                        paintHero(m);
                        startCycle();
                    }, FOCUS_MS);
                };
                card.addEventListener('focus', onPick);
                card.addEventListener('mouseenter', onPick);
                card.addEventListener('click', function () { openCard(m); });
                track.appendChild(card);
            });
            root.appendChild(row);
        }

        this.create = function () {
            injectCss();
            root.innerHTML =
                '<div class="vhs-hero">' +
                '<div class="vhs-hero__layer"></div><div class="vhs-hero__layer"></div>' +
                '<div class="vhs-hero__veil"></div><div class="vhs-hero__info">' +
                '<div class="vhs-hero__head"></div><div class="vhs-hero__meta"></div><div class="vhs-hero__btns">' +
                '<button class="vhs-btn vhs-btn--red selector" data-a="open">&#9654; Открыть</button>' +
                '<button class="vhs-btn selector" data-a="tr">Трейлер</button>' +
                '<button class="vhs-btn selector" data-a="logs">Логи</button>' +
                '</div></div></div>';

            layers = [].slice.call(root.querySelectorAll('.vhs-hero__layer'));
            root.querySelector('[data-a="open"]').onclick = function () { if (current) openCard(current); };
            root.querySelector('[data-a="tr"]').onclick = function () { if (current) openTrailer(current); };
            root.querySelector('[data-a="logs"]').onclick = function () {
                var cur = Lampa.Storage.get(K_LOGS, logs) || [];
                Lampa.Select.show({
                    title: 'Логи V.H.S. ' + VERSION,
                    items: cur.slice(-20).reverse().map(function (x) { return { title: x }; }),
                    onBack: function () { Lampa.Controller.toggle('content'); }
                });
            };

            loadCatalog(function (p, rows) {
                if (!alive) return;
                pool = p;
                if (pool.length) {
                    paintHero(pool[0]);
                    startCycle();
                } else {
                    root.querySelector('.vhs-hero__head').innerHTML = '<div class="vhs-hero__title">Каталог пуст — см. Логи</div>';
                }
                rows.forEach(function (r) { addRow(r.title, r.items); });
            });
            return root;
        };

        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: function () { Lampa.Controller.collectionSet(root); Lampa.Controller.collectionFocus(root.querySelector('.selector') || false, root); },
                left: function () { Navigator.canmove('left') ? Navigator.move('left') : Lampa.Controller.toggle('menu'); },
                right: function () { if (Navigator.canmove('right')) Navigator.move('right'); },
                up: function () { Navigator.canmove('up') ? Navigator.move('up') : Lampa.Controller.toggle('head'); },
                down: function () { if (Navigator.canmove('down')) Navigator.move('down'); },
                back: function () { Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('content');
            startCycle();
        };
        this.pause = stopCycle;
        this.stop = stopCycle;
        this.render = function () { return root; };
        this.destroy = function () { alive = false; stopCycle(); clearTimeout(focusTimer); root.remove(); };
    }

    function addMenu() {
        if (!window.$) return;
        var list = $('.menu .menu__list').eq(0);
        if (!list.length || list.find('.vhs-menu').length) return;
        var li = $('<li class="menu__item selector vhs-menu"><div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/></svg></div><div class="menu__text">V.H.S.</div></li>');
        li.on('hover:enter', function () { Lampa.Activity.push({ url: '', title: 'V.H.S.', component: COMP }); });
        list.append(li);
    }

    function init() {
        if (Lampa.Component && Lampa.Component.add && !Lampa.Component.get(COMP)) Lampa.Component.add(COMP, ShelfComponent);
        addMenu();
        log('init', VERSION);
    }

    if (window.Lampa) (window.appready ? init() : Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); }));
})();
