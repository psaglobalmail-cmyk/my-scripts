/* Video Home Shelf (V.H.S.) v0.0.62 */
(function () {
    'use strict';

    var VERSION = '0.0.62';
    var COMP = 'vhs_shelf';
    var K_LOGS = 'vhs_v0062_logs';
    var K_STYLE = 'vhs_v0062_title_style';
    var CYCLE_MS = 12000;
    var FOCUS_MS = 260;

    if (window.vhs_v0062_ready) return;
    window.vhs_v0062_ready = true;

    var logs = [];
    var artCache = Object.create(null);
    var STYLES = ['poster', 'vhs', 'minimal'];
    var STYLE_NAMES = { poster: 'Poster', vhs: 'VHS', minimal: 'Minimal' };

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

    function getTitleStyle() {
        var s = 'poster';
        try { s = Lampa.Storage.get(K_STYLE, 'poster') || 'poster'; } catch (e) {}
        return STYLES.indexOf(s) >= 0 ? s : 'poster';
    }

    function tmdbImg(path, kind) {
        if (!path) return '';
        if (/^https?:\/\//i.test(path)) return path;
        var pref = '';
        try { pref = String(Lampa.Storage.get('poster_size', '') || ''); } catch (e) {}
        var size;
        if (kind === 'poster') {
            size = pref.indexOf('w780') >= 0 ? 'w342' : 'w500';
        } else {
            size = pref.indexOf('w780') >= 0 ? 'w1280' : 'original';
        }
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
        var pending = 3, resNow = [], resUp = [], resTop = [];
        function finish() {
            if (--pending > 0) return;
            var rows = [];
            if (resNow.length) rows.push({ title: 'Популярное сейчас', items: resNow });
            if (resUp.length) rows.push({ title: 'Скоро', items: resUp });
            if (resTop.length) rows.push({ title: 'Высокий рейтинг', items: resTop });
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
        tmdbCall('movie/top_rated', { page: 1 }, function (d) { resTop = (d && d.results) || []; finish(); });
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
        if (document.getElementById('vhs-v0062-css')) return;
        var st = document.createElement('style');
        st.id = 'vhs-v0062-css';
        st.textContent =
            /* Прозрачный верх Lampa только внутри V.H.S. */
            'body.vhs-active .head{background:linear-gradient(180deg,rgba(7,9,13,.62) 0%,rgba(7,9,13,0) 100%)!important;box-shadow:none!important;backdrop-filter:none!important}' +
            'body.vhs-active .head__body{background:transparent!important}' +
            'body.vhs-active .scroll__content{padding:0!important}' +

            '.vhs-wrap{position:relative;background:#080a0e;color:#fff;height:100vh;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;padding-bottom:4em;box-sizing:border-box}' +
            '.vhs-wrap::-webkit-scrollbar{width:6px}.vhs-wrap::-webkit-scrollbar-thumb{background:rgba(255,255,255,.22);border-radius:3px}' +

            '.vhs-hero{position:relative;height:78vh;min-height:420px;overflow:hidden;background:#080a0e}' +
            '.vhs-hero__layer{position:absolute;inset:-2%;background-size:cover;background-position:center 18%;opacity:0;filter:blur(18px) contrast(1.08) saturate(1.14) brightness(1.06);transform:scale(1.06);transition:opacity 1.2s ease,filter 1.2s ease,transform 1.4s ease;will-change:opacity,filter,transform}' +
            '.vhs-hero__layer.is-on{opacity:1;filter:blur(0px) contrast(1.08) saturate(1.14) brightness(1.06);transform:scale(1.02)}' +
            '.vhs-hero__veil{position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg,rgba(7,9,13,.92) 0%,rgba(7,9,13,.56) 26%,rgba(7,9,13,.08) 56%,rgba(7,9,13,0) 78%),linear-gradient(0deg,rgba(8,10,14,1) 0%,rgba(8,10,14,.28) 22%,rgba(8,10,14,0) 48%)}' +

            '.vhs-hero__info{position:relative;z-index:2;max-width:50%;padding:22vh 5% 0}' +
            '.vhs-hero__logo{max-height:126px;max-width:100%;display:block;margin-bottom:.65em;filter:drop-shadow(0 8px 24px rgba(0,0,0,.9))}' +

            /* 3 варианта стиля заголовка */
            '.vhs-hero__title{margin:0 0 .35em;line-height:1.05}' +
            '.vhs-style-poster .vhs-hero__title{font-size:2.9rem;font-weight:900;text-transform:uppercase;letter-spacing:-.02em;text-shadow:0 6px 24px rgba(0,0,0,.95);display:inline-block}' +
            '.vhs-style-poster .vhs-hero__title::after{content:"";display:block;width:64px;height:4px;background:#e50914;margin-top:.22em;border-radius:2px}' +
            '.vhs-style-vhs .vhs-hero__title{font-size:2.6rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase;border-left:5px solid #e50914;padding-left:.45em;text-shadow:0 4px 18px rgba(0,0,0,.92)}' +
            '.vhs-style-minimal .vhs-hero__title{font-size:2.7rem;font-weight:700;letter-spacing:-.01em;background:linear-gradient(180deg,#ffffff 0%,#b8c0cc 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent;filter:drop-shadow(0 4px 16px rgba(0,0,0,.85))}' +

            '.vhs-hero__meta{opacity:.95;margin-bottom:1.15em;text-shadow:0 2px 10px rgba(0,0,0,.9)}.vhs-hero__meta b{color:#46d369}' +
            '.vhs-hero__btns{display:flex;gap:.65em;flex-wrap:wrap}' +
            '.vhs-btn{border:0;border-radius:4px;padding:.68em 1.35em;font-weight:700;color:#fff;background:rgba(255,255,255,.2);cursor:pointer;backdrop-filter:blur(4px)}' +
            '.vhs-btn--red{background:#e50914}.vhs-btn.focus,.vhs-btn:focus{outline:2px solid #fff}' +

            '.vhs-rows{position:relative;z-index:3;margin-top:-1.8em}' +
            '.vhs-row{padding:1.15em 5% 0}.vhs-row__title{margin:0 0 .6em;font-size:1.2rem;font-weight:700}' +
            '.vhs-track{display:flex;gap:.75em;overflow-x:auto;overflow-y:hidden;touch-action:pan-x pan-y;scrollbar-width:none;padding:.3em 0 .6em}.vhs-track::-webkit-scrollbar{display:none}' +
            '.vhs-card{flex:0 0 165px;border-radius:6px;overflow:hidden;background:#151922;cursor:pointer;transition:transform .16s ease}' +
            '.vhs-card img{width:100%;aspect-ratio:2/3;object-fit:cover;display:block}' +
            '.vhs-card__cap{padding:.4em .5em;font-size:.82rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.vhs-card.focus,.vhs-card:focus{outline:2px solid #fff;transform:scale(1.05)}';
        document.head.appendChild(st);
    }

    function ShelfComponent() {
        var root = document.createElement('div');
        root.className = 'vhs-wrap vhs-style-' + getTitleStyle();
        var pool = [], idx = 0, current = null, alive = true;
        var layers = [], activeLayer = 0, cycleTimer = null, focusTimer = null, rowsBox = null;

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

            var baseBg = tmdbImg(m.backdrop_path || m.poster_path, 'hero');
            if (baseBg) swapBg(baseBg);

            if (!m.id || m.source) return;
            var cached = artCache[m.id];
            function applyArt(im) {
                if (!alive || current !== m || !im) return;
                var bds = (im.backdrops || []).filter(function (b) { return b.width >= 1280; }).sort(function (a, b) { return b.width - a.width; });
                if (bds[0] && bds[0].file_path) swapBg(tmdbImg(bds[0].file_path, 'hero'));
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
                card.addEventListener('focus', function () {
                    onPick();
                    try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' }); } catch (e) {}
                });
                card.addEventListener('mouseenter', onPick);
                card.addEventListener('click', function () { openCard(m); });
                track.appendChild(card);
            });
            rowsBox.appendChild(row);
        }

        this.create = function () {
            injectCss();
            var curStyle = getTitleStyle();
            root.innerHTML =
                '<div class="vhs-hero">' +
                '<div class="vhs-hero__layer"></div><div class="vhs-hero__layer"></div>' +
                '<div class="vhs-hero__veil"></div><div class="vhs-hero__info">' +
                '<div class="vhs-hero__head"></div><div class="vhs-hero__meta"></div><div class="vhs-hero__btns">' +
                '<button class="vhs-btn vhs-btn--red selector" data-a="open">&#9654; Открыть</button>' +
                '<button class="vhs-btn selector" data-a="tr">Трейлер</button>' +
                '<button class="vhs-btn selector" data-a="style">Стиль: ' + STYLE_NAMES[curStyle] + '</button>' +
                '<button class="vhs-btn selector" data-a="logs">Логи</button>' +
                '</div></div></div><div class="vhs-rows"></div>';

            layers = [].slice.call(root.querySelectorAll('.vhs-hero__layer'));
            rowsBox = root.querySelector('.vhs-rows');

            root.querySelector('[data-a="open"]').onclick = function () { if (current) openCard(current); };
            root.querySelector('[data-a="tr"]').onclick = function () { if (current) openTrailer(current); };
            root.querySelector('[data-a="style"]').onclick = function () {
                var c = getTitleStyle();
                var next = STYLES[(STYLES.indexOf(c) + 1) % STYLES.length];
                try { Lampa.Storage.set(K_STYLE, next); } catch (e) {}
                root.className = 'vhs-wrap vhs-style-' + next;
                this.textContent = 'Стиль: ' + STYLE_NAMES[next];
            };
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
            document.body.classList.add('vhs-active');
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
        this.pause = function () {
            stopCycle();
            document.body.classList.remove('vhs-active');
        };
        this.stop = function () {
            stopCycle();
            document.body.classList.remove('vhs-active');
        };
        this.render = function () { return root; };
        this.destroy = function () {
            alive = false;
            stopCycle();
            clearTimeout(focusTimer);
            document.body.classList.remove('vhs-active');
            root.remove();
        };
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
