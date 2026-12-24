/* Video Home Shelf (V.H.S.) v0.0.65 */
(function () {
    'use strict';

    var VERSION = '0.0.65';
    var COMP = 'vhs_shelf';
    var K_LOGS = 'vhs_v0065_logs';
    var K_STYLE = 'vhs_v0065_title_style';
    var K_POLL = 'vhs_v0065_movie_poll';
    var CYCLE_MS = 12000;
    var FOCUS_MS = 260;

    if (window.vhs_v0065_ready) return;
    window.vhs_v0065_ready = true;

    var logs = [];
    var artCache = Object.create(null);
    var STYLES = ['jvc', 'vhs_ru', 'akai', 'sony', 'kodak'];
    var STYLE_NAMES = {
        jvc: 'JVC / Tape',
        vhs_ru: 'Видеокассета',
        akai: 'AKAI SQ',
        sony: 'SONY CD',
        kodak: 'Kodak E-240'
    };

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
        var s = 'jvc';
        try { s = Lampa.Storage.get(K_STYLE, 'jvc') || 'jvc'; } catch (e) {}
        return STYLES.indexOf(s) >= 0 ? s : 'jvc';
    }

    function getPollMap() {
        try {
            var m = Lampa.Storage.get(K_POLL, {});
            return (m && typeof m === 'object') ? m : {};
        } catch (e) {
            return {};
        }
    }

    function saveVote(movie, vote) {
        if (!movie || !movie.id) return;
        var map = getPollMap();
        map[String(movie.id)] = {
            vote: vote,
            card: movie,
            ts: Date.now()
        };
        try { Lampa.Storage.set(K_POLL, map); } catch (e) {}
        log('poll:vote', movie.id + '=' + vote);
    }

    function tmdbImg(path, kind) {
        if (!path) return '';
        if (/^https?:\/\//i.test(path)) return path;
        var pref = '';
        try { pref = String(Lampa.Storage.get('poster_size', '') || ''); } catch (e) {}
        if (kind === 'poster') {
            return 'https://image.tmdb.org/t/p/' + (pref.indexOf('w780') >= 0 ? 'w342' : 'w500') + path;
        }
        return 'https://image.tmdb.org/t/p/' + (pref.indexOf('w780') >= 0 ? 'w1280' : 'original') + path;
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

    function buildPollRow() {
        var map = getPollMap();
        var picked = [];
        Object.keys(map).forEach(function (k) {
            var entry = map[k];
            if (entry && entry.card && (entry.vote === 'like' || entry.vote === 'watch')) {
                picked.push(entry.card);
            }
        });
        if (!picked.length) return null;
        return { title: 'Твой выбор (опрос)', items: picked.slice(-20).reverse() };
    }

    function loadCatalog(done) {
        var pending = 3, resNow = [], resUp = [], resTop = [];
        function finish() {
            if (--pending > 0) return;
            var rows = [];
            var pollRow = buildPollRow();
            if (pollRow) rows.push(pollRow);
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
        if (document.getElementById('vhs-v0065-css')) return;
        var st = document.createElement('style');
        st.id = 'vhs-v0065-css';
        st.textContent =
            'body.vhs-active .head{background:linear-gradient(180deg,rgba(7,9,13,.55) 0%,rgba(7,9,13,0) 100%)!important;box-shadow:none!important;backdrop-filter:none!important;z-index:20!important}' +
            'body.vhs-active .head__body{background:transparent!important}' +
            'body.vhs-active .scroll__content{padding:0!important}' +

            '.vhs-wrap{position:relative;background:transparent;color:#fff;padding-bottom:3.5em;box-sizing:border-box}' +

            '.vhs-bg{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;background:#080a0e}' +
            '.vhs-bg__layer{position:absolute;inset:-3%;background-size:cover;background-position:center 18%;opacity:0;filter:blur(18px) contrast(1.08) saturate(1.14) brightness(1.06);transform:scale(1.06);transition:opacity 1.2s ease,filter 1.2s ease,transform 1.4s ease;will-change:opacity,filter,transform}' +
            '.vhs-bg__layer.is-on{opacity:1;filter:blur(0px) contrast(1.08) saturate(1.14) brightness(1.06);transform:scale(1.02)}' +
            '.vhs-bg__veil{position:absolute;inset:0;background:linear-gradient(90deg,rgba(7,9,13,.9) 0%,rgba(7,9,13,.52) 28%,rgba(7,9,13,.08) 58%,rgba(7,9,13,0) 80%),linear-gradient(0deg,rgba(8,10,14,1) 0%,rgba(8,10,14,.32) 26%,rgba(8,10,14,0) 56%)}' +

            '.vhs-hero{position:relative;z-index:2;min-height:52vh;display:flex;align-items:flex-end;padding:5.2em 5% 1.2em;box-sizing:border-box}' +
            '.vhs-hero__info{max-width:56%}' +
            '.vhs-hero__logo{max-height:118px;max-width:100%;display:block;margin-bottom:.55em;filter:drop-shadow(0 8px 24px rgba(0,0,0,.92))}' +

            '.vhs-hero__title{margin:0 0 .32em;line-height:1.04;text-transform:uppercase}' +
            '.vhs-style-jvc .vhs-hero__title{display:inline-block;font-size:2.55rem;font-weight:900;font-style:italic;letter-spacing:.03em;background:linear-gradient(105deg,#e50914 0 74%,#1b6ef3 74% 100%);color:#fff;padding:.14em .45em .14em .38em;transform:skewX(-8deg);box-shadow:0 8px 24px rgba(0,0,0,.75)}' +
            '.vhs-style-vhs_ru .vhs-hero__title{font-size:2.6rem;font-weight:900;letter-spacing:.08em;color:#f5f7fa;border-left:6px solid #46d369;padding-left:.42em;text-shadow:0 5px 20px rgba(0,0,0,.95)}' +
            '.vhs-style-vhs_ru .vhs-hero__title::before{content:"E-195 • КАССЕТА";display:block;font-size:.72rem;letter-spacing:.2em;color:#ffd24c;margin-bottom:.25em}' +
            '.vhs-style-akai .vhs-hero__title{display:inline-block;font-size:2.45rem;font-weight:900;letter-spacing:.05em;color:#fff;border:3px solid #fff;padding:.12em .38em;background:rgba(0,0,0,.55);box-shadow:6px 6px 0 #e50914}' +
            '.vhs-style-sony .vhs-hero__title{display:inline-block;font-size:2.55rem;font-weight:900;letter-spacing:.04em;color:#fff;background:#0b0d12;border-bottom:4px solid #e50914;padding:.12em .35em}' +
            '.vhs-style-kodak .vhs-hero__title{display:inline-block;font-size:2.5rem;font-weight:900;letter-spacing:.02em;color:#111;background:#ffcf00;padding:.14em .42em;box-shadow:0 6px 0 #b81d24}' +

            '.vhs-hero__meta{opacity:.95;margin-bottom:.9em;text-shadow:0 2px 10px rgba(0,0,0,.9)}.vhs-hero__meta b{color:#46d369}' +
            '.vhs-hero__btns{display:flex;gap:.65em;flex-wrap:wrap}' +
            '.vhs-btn{border:0;border-radius:4px;padding:.65em 1.25em;font-weight:700;color:#fff;background:rgba(255,255,255,.2);cursor:pointer;backdrop-filter:blur(4px)}' +
            '.vhs-btn--red{background:#e50914}.vhs-btn.focus,.vhs-btn:focus{outline:2px solid #fff}' +

            '.vhs-rows{position:relative;z-index:3;margin-top:.2em}' +
            '.vhs-row{padding:.75em 0 .25em}' +
            '.vhs-row__title{margin:0 0 .5em;padding:0 5%;font-size:1.15rem;font-weight:700;text-shadow:0 2px 8px rgba(0,0,0,.85)}' +
            '.vhs-track{display:flex;gap:.85em;overflow-x:auto;overflow-y:visible;scrollbar-width:none;padding:.55em 5% 1.1em}' +
            '.vhs-track::-webkit-scrollbar{display:none}' +

            '.vhs-card{flex:0 0 162px;cursor:pointer;background:transparent}' +
            '.vhs-card__thumb{border-radius:6px;overflow:hidden;background:rgba(21,25,34,.55);transition:transform .18s ease,box-shadow .18s ease;transform-origin:center bottom}' +
            '.vhs-card__thumb img{width:100%;aspect-ratio:2/3;object-fit:cover;display:block}' +
            '.vhs-card__cap{padding:.45em .1em 0;font-size:.82rem;line-height:1.25;color:rgba(255,255,255,.86);background:transparent;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.vhs-card.focus .vhs-card__thumb,.vhs-card:hover .vhs-card__thumb,.vhs-card:focus .vhs-card__thumb{transform:scale(1.06);box-shadow:0 0 0 2px #fff,0 12px 24px rgba(0,0,0,.65)}' +
            '.vhs-card.focus .vhs-card__cap,.vhs-card:hover .vhs-card__cap{color:#fff}';
        document.head.appendChild(st);
    }

    function ShelfComponent() {
        var root = document.createElement('div');
        root.className = 'vhs-wrap vhs-style-' + getTitleStyle();
        var pool = [], idx = 0, current = null, alive = true;
        var layers = [], activeLayer = 0, cycleTimer = null, focusTimer = null, rowsBox = null, bgBox = null;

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

        function openMoviePoll() {
            if (!current) return;
            stopCycle();
            var m = current;
            var map = getPollMap();
            var prev = (map[String(m.id)] && map[String(m.id)].vote) || 'нет';
            var title = (m.title || m.name || 'Фильм') + ' (сейчас: ' + prev + ')';
            Lampa.Select.show({
                title: title,
                items: [
                    { title: 'Зашло / Смотрел', vote: 'like' },
                    { title: 'В список (позже)', vote: 'watch' },
                    { title: 'Мимо', vote: 'skip' },
                    { title: 'Сбросить голос', vote: 'clear' }
                ],
                onSelect: function (item) {
                    if (item.vote === 'clear') {
                        var curMap = getPollMap();
                        delete curMap[String(m.id)];
                        try { Lampa.Storage.set(K_POLL, curMap); } catch (e) {}
                    } else {
                        saveVote(m, item.vote);
                    }
                    Lampa.Noty.show('Опрос сохранён');
                    Lampa.Controller.toggle('content');
                    startCycle();
                },
                onBack: function () {
                    Lampa.Controller.toggle('content');
                    startCycle();
                }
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
                card.innerHTML =
                    '<div class="vhs-card__thumb"><img loading="lazy" src="' + tmdbImg(m.poster_path || m.backdrop_path, 'poster') + '" alt=""></div>' +
                    '<div class="vhs-card__cap">' + esc(m.title || m.name || '') + '</div>';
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
            rowsBox.appendChild(row);
        }

        function syncBgVisibility(on) {
            if (!bgBox) return;
            bgBox.style.display = on ? '' : 'none';
        }

        this.create = function () {
            injectCss();
            var curStyle = getTitleStyle();
            root.innerHTML =
                '<div class="vhs-bg"><div class="vhs-bg__layer"></div><div class="vhs-bg__layer"></div><div class="vhs-bg__veil"></div></div>' +
                '<div class="vhs-hero"><div class="vhs-hero__info">' +
                '<div class="vhs-hero__head"></div><div class="vhs-hero__meta"></div><div class="vhs-hero__btns">' +
                '<button class="vhs-btn vhs-btn--red selector" data-a="open">&#9654; Открыть</button>' +
                '<button class="vhs-btn selector" data-a="tr">Трейлер</button>' +
                '<button class="vhs-btn selector" data-a="poll">Опрос</button>' +
                '<button class="vhs-btn selector" data-a="style">Стиль: ' + STYLE_NAMES[curStyle] + '</button>' +
                '<button class="vhs-btn selector" data-a="logs">Логи</button>' +
                '</div></div></div><div class="vhs-rows"></div>';

            bgBox = root.querySelector('.vhs-bg');
            layers = [].slice.call(root.querySelectorAll('.vhs-bg__layer'));
            rowsBox = root.querySelector('.vhs-rows');

            root.querySelector('[data-a="open"]').onclick = function () { if (current) openCard(current); };
            root.querySelector('[data-a="tr"]').onclick = function () { if (current) openTrailer(current); };
            root.querySelector('[data-a="poll"]').onclick = openMoviePoll;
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
            syncBgVisibility(true);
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
            syncBgVisibility(false);
            document.body.classList.remove('vhs-active');
        };
        this.stop = function () {
            stopCycle();
            syncBgVisibility(false);
            document.body.classList.remove('vhs-active');
        };
        this.render = function () { return root; };
        this.destroy = function () {
            alive = false;
            stopCycle();
            clearTimeout(focusTimer);
            syncBgVisibility(false);
            document.body.classList.remove('vhs-active');
            root.remove();
        };
    }

    function addMenu() {
        if (!window.$) return;
        var lists = $('.menu .menu__list');
        if (!lists.length) return;
        var ico =
            '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
            '<rect x="2" y="5" width="20" height="14" rx="2"/>' +
            '<circle cx="8" cy="12" r="2.2"/><circle cx="16" cy="12" r="2.2"/>' +
            '<path d="M10.2 12h3.6M6 19l2-3h8l2 3"/>' +
            '</svg>';
        lists.each(function () {
            var list = $(this);
            if (list.find('.vhs-menu').length) return;
            var li = $('<li class="menu__item selector vhs-menu"><div class="menu__ico">' + ico + '</div><div class="menu__text">V.H.S.</div></li>');
            li.on('hover:enter', function () { Lampa.Activity.push({ url: '', title: 'V.H.S.', component: COMP }); });
            list.append(li);
        });
    }

    function watchMenu() {
        addMenu();
        if (window.Lampa && Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
            Lampa.Listener.follow('menu', function () { addMenu(); });
        }
        if (typeof MutationObserver !== 'undefined' && document.body) {
            var obs = new MutationObserver(function () { addMenu(); });
            obs.observe(document.body, { childList: true, subtree: true });
        }
    }

    function init() {
        if (Lampa.Component && Lampa.Component.add && !Lampa.Component.get(COMP)) Lampa.Component.add(COMP, ShelfComponent);
        watchMenu();
        log('init', VERSION);
    }

    if (window.Lampa) (window.appready ? init() : Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); }));
})();
