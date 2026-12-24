/*
 * V.H.S. v0.0.84 — CHANGELOG (только актуальное)
 * [CURRENT 0.0.84] Фикс фона оболочки поверх .activity__body/.scroll__body; защита от старых CSS-слоёв.
 * [FIX     0.0.83] Возвращены фон, красные и прозрачные кнопки; полное название везде кроме меню; метаданные в «Системном».
 * [FIX     0.0.82] Вкладка «Системное» (код, логи, релиз); догрузка каталога для постеров и свайпов.
 * [FIX     0.0.81] HUD: один счётчик POINTS справа вверху; фильтр пустых Script error.
 */
(function () {
    'use strict';

    var VER = '0.0.84';
    var MENU_LABEL = 'V.H.S.';
    var FULL_TITLE = 'Видеокассеты и Архив';
    var COMP_ID = 'vhs_v0084';
    var MENU_FLAG = '__vhs_menu_added_v0084';
    var LOG_KEY = 'vhs_v0084_logs';
    var MAX_LOGS = 200;

    var RELEASE_NOTES = [
        { ver: '0.0.84', tag: 'CURRENT', text: FULL_TITLE + ' — фон закреплён на контейнере активности, чистка старых CSS-слоёв' },
        { ver: '0.0.83', tag: 'FIX',     text: 'Возвращены фон, красные и прозрачные кнопки; метаданные в «Системном»' },
        { ver: '0.0.82', tag: 'FIX',     text: 'Вкладка «Системное» (профиль/код, логи, релиз); подгрузка постеров' },
        { ver: '0.0.81', tag: 'FIX',     text: 'Счётчик POINTS справа вверху, фильтр пустых Script error' }
    ];

    var CALIB_IDS = [693134, 872585, 346698, 533535, 496243, 157336, 603692, 569094, 603, 694];
    var THEMES = ['cassette', 'cartridge', 'mono'];

    var KEYS = {
        profile: 'vhs_v0084_profile',
        poll: 'vhs_v0084_poll',
        rt: 'vhs_v0084_rt',
        theme: 'vhs_v0084_theme'
    };

    var registry = [];
    var logs = [];
    var menuTimer = null;

    var shared = {
        watchedIds: {},
        lampaMinutes: 0,
        lampaCount: 0,
        profile: null,
        poll: null,
        rtCache: null,
        theme: 'cassette',
        refreshHud: null,
        catalogCache: []
    };

    function nowTime() {
        var d = new Date();
        var p = function (n) { return ('0' + n).slice(-2); };
        return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    }

    function safeStr(v) {
        try {
            if (typeof v === 'string') return v.slice(0, 300);
            return JSON.stringify(v).slice(0, 300);
        } catch (e) {
            return String(v);
        }
    }

    function pushLog(level, block, msg, meta) {
        var entry = {
            t: nowTime(),
            lvl: level || 'INFO',
            blk: block || 'core',
            msg: String(msg || ''),
            meta: meta === undefined ? '' : safeStr(meta)
        };
        logs.push(entry);
        if (logs.length > MAX_LOGS) logs = logs.slice(-MAX_LOGS);
        try { localStorage.setItem(LOG_KEY, JSON.stringify(logs)); } catch (e) {}

        var line = '[VHS ' + VER + '][' + entry.t + '][' + entry.lvl + '][' + entry.blk + '] ' + entry.msg;
        if (level === 'ERR') console.error(line, meta || '');
        else if (level === 'WARN') console.warn(line, meta || '');
        else console.log(line, meta || '');
    }

    function storageGet(key, fallback) {
        try {
            if (window.Lampa && Lampa.Storage && typeof Lampa.Storage.get === 'function') {
                var val = Lampa.Storage.get(key);
                if (val !== undefined && val !== null) return val;
            }
            var raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function storageSet(key, val) {
        try {
            if (window.Lampa && Lampa.Storage && typeof Lampa.Storage.set === 'function') {
                Lampa.Storage.set(key, val);
            }
            localStorage.setItem(key, JSON.stringify(val));
        } catch (e) {}
    }

    function pad8(n) {
        var v = Math.max(0, Math.floor(Number(n) || 0));
        return ('00000000' + v).slice(-8);
    }

    function copyTextSafe(text, onDone) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(
                function () { if (onDone) onDone(true); },
                function () { fallbackCopy(text, onDone); }
            );
        } else {
            fallbackCopy(text, onDone);
        }
    }

    function fallbackCopy(text, onDone) {
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;opacity:0;left:-9999px;';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            if (onDone) onDone(true);
        } catch (e) {
            if (onDone) onDone(false);
        }
    }

    function getEra(card) {
        var y = parseInt(((card && (card.release_date || card.first_air_date)) || '').slice(0, 4), 10);
        if (!y) return 'unknown';
        return (Math.floor(y / 10) * 10) + 's';
    }

    function createProfile() {
        return {
            schema: 1,
            id: 'vhs_' + Math.random().toString(36).slice(2, 10),
            updated_at: Date.now(),
            swipes: 0,
            yes_count: 0,
            no_count: 0,
            genres: {},
            eras: {}
        };
    }

    function exportCode(profile, poll) {
        var raw = JSON.stringify({ v: VER, profile: profile, poll: poll });
        return btoa(unescape(encodeURIComponent(raw)));
    }

    function importCode(code) {
        var raw = decodeURIComponent(escape(atob(code.trim())));
        var parsed = JSON.parse(raw);
        if (!parsed || !parsed.profile) throw new Error('Invalid profile code');
        return {
            profile: Object.assign(createProfile(), parsed.profile),
            poll: parsed.poll && typeof parsed.poll === 'object' ? parsed.poll : {}
        };
    }

    function updateVector(profile, card, vote) {
        var delta = vote === 'yes' ? 1 : -0.35;
        profile.genres = profile.genres || {};
        profile.eras = profile.eras || {};

        (card.genre_ids || []).forEach(function (g) {
            profile.genres[g] = Math.max(-6, Math.min(12, (profile.genres[g] || 0) + delta));
        });

        var era = getEra(card);
        profile.eras[era] = Math.max(-4, Math.min(8, (profile.eras[era] || 0) + delta * 0.7));
        profile.swipes = (profile.swipes || 0) + 1;
        if (vote === 'yes') profile.yes_count = (profile.yes_count || 0) + 1;
        else profile.no_count = (profile.no_count || 0) + 1;
        profile.updated_at = Date.now();
    }

    function rankCandidates(items, profile, poll, watchedIds) {
        var seen = poll || {};
        var watched = watchedIds || {};
        return (items || [])
            .filter(function (c) { return c && c.id && !seen[c.id] && !watched[String(c.id)]; })
            .map(function (c) {
                var score = 0;
                (c.genre_ids || []).forEach(function (g) {
                    score += (profile.genres && profile.genres[g]) || 0;
                });
                score += (profile.eras && profile.eras[getEra(c)]) || 0;
                score += (Number(c.vote_average) || 0) * 0.15;
                score += (Math.random() - 0.5) * 0.6;
                return { card: c, score: score };
            })
            .sort(function (a, b) { return b.score - a.score; })
            .map(function (x) { return x.card; });
    }

    function fetchCatalogPool(cb) {
        if (Array.isArray(window.__vhs_catalog_pool) && window.__vhs_catalog_pool.length) {
            shared.catalogCache = window.__vhs_catalog_pool;
            return cb(shared.catalogCache);
        }
        if (shared.catalogCache.length) return cb(shared.catalogCache);

        try {
            if (window.Lampa && Lampa.Arrays && Array.isArray(Lampa.Arrays.movies) && Lampa.Arrays.movies.length) {
                shared.catalogCache = Lampa.Arrays.movies;
                return cb(shared.catalogCache);
            }
        } catch (e) {}

        try {
            if (window.Lampa && Lampa.Api && typeof Lampa.Api.trending === 'function') {
                Lampa.Api.trending({ page: 1 }, function (res) {
                    var list = (res && res.results) || [];
                    if (list.length) {
                        shared.catalogCache = list;
                        pushLog('INFO', 'catalog', 'loaded trending: ' + list.length);
                        cb(list);
                    } else {
                        cb([]);
                    }
                }, function () {
                    pushLog('WARN', 'catalog', 'trending fetch failed');
                    cb([]);
                });
                return;
            }
        } catch (e) {}

        cb([]);
    }

    function registerBlock(name, mountFn) {
        registry.push({ name: name, mount: mountFn, destroy: null });
        pushLog('INFO', 'registry', 'registered: ' + name);
    }

    function injectStyles() {
        ['vhs-v0082-css', 'vhs-v0083-css'].forEach(function (id) {
            var old = document.getElementById(id);
            if (old) old.remove();
        });
        if (document.getElementById('vhs-v0084-css')) return;

        var st = document.createElement('style');
        st.id = 'vhs-v0084-css';
        st.textContent = [
            '.vhs-root[data-vhs-theme="cassette"]{--vhs-bg:radial-gradient(circle at 20% 0%,#2a1018 0%,#0d1016 55%,#07090d 100%);--vhs-panel:rgba(20,24,36,.82);--vhs-fg:#f4f7fb;--vhs-accent:#e11d38;--vhs-accent-hover:#ff2a48;--vhs-hud:#ffe600;--vhs-border:rgba(255,42,60,.65);}',
            '.vhs-root[data-vhs-theme="cartridge"]{--vhs-bg:radial-gradient(circle at 50% 0%,#3a3112 0%,#181611 65%,#0d0c09 100%);--vhs-panel:rgba(244,208,63,.92);--vhs-fg:#141519;--vhs-accent:#c81e32;--vhs-accent-hover:#e11d38;--vhs-hud:#141519;--vhs-border:#141519;}',
            '.vhs-root[data-vhs-theme="mono"]{--vhs-bg:radial-gradient(circle at 50% 0%,#262a30 0%,#101215 70%,#090a0c 100%);--vhs-panel:rgba(28,30,36,.82);--vhs-fg:#e6e8ec;--vhs-accent:#9aa5b1;--vhs-accent-hover:#b6c0cc;--vhs-hud:#e6e8ec;--vhs-border:rgba(154,165,177,.55);}',
            '.activity__body:has(.vhs-root),.scroll__body:has(.vhs-root){background:transparent !important;}',
            '.vhs-root{position:relative;z-index:1;background:var(--vhs-bg) !important;color:var(--vhs-fg) !important;min-height:100vh !important;padding:18px !important;box-sizing:border-box !important;background-image:var(--vhs-bg),repeating-linear-gradient(0deg,rgba(255,255,255,.025) 0,rgba(255,255,255,.025) 1px,transparent 1px,transparent 3px) !important;}',
            '.vhs-top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;}',
            '.vhs-top__left{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
            '.vhs-top__right{margin-left:auto;display:flex;align-items:center;gap:10px;}',
            '.vhs-btn{background:rgba(255,255,255,.06) !important;color:var(--vhs-fg) !important;border:1.5px solid rgba(255,255,255,.28) !important;padding:8px 13px !important;border-radius:4px !important;cursor:pointer !important;font-weight:700 !important;backdrop-filter:blur(6px);transition:background .15s ease,border-color .15s ease,transform .1s ease;}',
            '.vhs-btn:hover{background:rgba(255,255,255,.14) !important;border-color:var(--vhs-border) !important;}',
            '.vhs-btn--red{background:linear-gradient(180deg,var(--vhs-accent-hover),var(--vhs-accent)) !important;color:#fff !important;border:1.5px solid rgba(255,255,255,.22) !important;box-shadow:0 4px 14px rgba(225,29,56,.35) !important;}',
            '.vhs-btn--red:hover{filter:brightness(1.08);}',
            '.vhs-hud{display:flex;gap:10px;padding:7px 12px;background:var(--vhs-panel) !important;border:1.5px solid var(--vhs-border) !important;border-radius:4px !important;box-shadow:3px 3px 0 rgba(0,0,0,.75);cursor:pointer;}',
            '.vhs-hud__col{display:flex;flex-direction:column;gap:2px;}',
            '.vhs-hud__lbl{font-size:9px;opacity:.85;letter-spacing:1px;}',
            '.vhs-hud__num{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;letter-spacing:1.5px;font-size:12px;color:var(--vhs-hud) !important;}',
            '.vhs-box{background:var(--vhs-panel) !important;color:var(--vhs-fg) !important;border:1.5px solid var(--vhs-border) !important;border-radius:6px !important;padding:14px;margin-top:12px;backdrop-filter:blur(6px);}',
            '.vhs-swipe-card{max-width:380px;margin:12px auto;background:var(--vhs-panel) !important;color:var(--vhs-fg) !important;border:2px solid var(--vhs-border) !important;border-radius:8px !important;padding:14px;box-shadow:0 12px 30px rgba(0,0,0,.65),4px 4px 0 rgba(0,0,0,.85);transition:transform .18s ease;user-select:none;}',
            '.vhs-swipe-card[data-hint="yes"]{outline:3px solid #22c55e;}',
            '.vhs-swipe-card[data-hint="no"]{outline:3px solid #ef4444;}',
            '.vhs-poster{width:100%;height:340px;object-fit:cover;display:block;border-radius:4px;margin:8px 0;background:#0b0d12;}',
            '.vhs-poster--empty{display:flex;align-items:center;justify-content:center;color:#9aa5b1;font-size:13px;border:1px dashed rgba(255,255,255,.25);}',
            '.vhs-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;}',
            '.vhs-log{margin-top:12px;border:1px solid rgba(255,255,255,.2);border-radius:6px;background:rgba(10,12,18,.9);color:#d7dde8;padding:10px;font-family:ui-monospace,Menlo,monospace;font-size:12px;}'
        ].join('');
        document.head.appendChild(st);
    }

    registerBlock('sync_bridge', function () {
        var mins = 0;
        var cnt = 0;
        var watched = {};
        var rx = /timecode|file_view|history|viewed|watched|times|last_time|online_watched_last/i;

        try {
            Object.keys(localStorage || {}).forEach(function (k) {
                if (!rx.test(k)) return;
                var raw = localStorage.getItem(k);
                if (!raw || raw.length > 250000) return;
                var data = JSON.parse(raw);
                if (!data || typeof data !== 'object') return;
                Object.keys(data).forEach(function (id) {
                    var e = data[id];
                    if (!e || watched[String(id)]) return;
                    var sec = Number(e.time || e.position || e.last_time || 0);
                    var dur = Number(e.duration || 0);
                    if (dur > 0 && (e.percent >= 85 || sec / dur >= 0.85)) {
                        mins += Math.round(dur / 60);
                        cnt++;
                        watched[String(id)] = true;
                    }
                });
            });
        } catch (err) {
            pushLog('WARN', 'sync_bridge', 'storage scan skipped', err.message || err);
        }

        shared.watchedIds = watched;
        shared.lampaMinutes = mins;
        shared.lampaCount = cnt;
        pushLog('INFO', 'sync_bridge', 'watched loaded: ' + cnt + ' (' + mins + ' min)');
        return {};
    });

    registerBlock('theme_hud', function (slot, meta) {
        var root = meta && meta.root ? meta.root : slot.parentNode;
        var hudTarget = (meta && meta.hudSlot) || slot;
        var savedTheme = storageGet(KEYS.theme, 'cassette');
        shared.theme = THEMES.indexOf(savedTheme) !== -1 ? savedTheme : 'cassette';
        if (root && root.setAttribute) root.setAttribute('data-vhs-theme', shared.theme);

        var detailHost = document.createElement('div');
        var hudEl = document.createElement('div');
        hudEl.className = 'vhs-hud';

        function calcStats() {
            var swipeMin = 0;
            var swipeCnt = 0;
            var poll = shared.poll || {};
            var rt = shared.rtCache || {};
            Object.keys(poll).forEach(function (id) {
                if (poll[id] === 'yes' && !shared.watchedIds[String(id)] && rt[id]) {
                    swipeMin += Number(rt[id]) || 0;
                    swipeCnt++;
                }
            });
            var totalMin = shared.lampaMinutes + swipeMin;
            var pts = totalMin + Object.keys(poll).length * 15;
            return { totalMin: totalMin, swipeMin: swipeMin, swipeCnt: swipeCnt, pts: pts };
        }

        function paint() {
            var s = calcStats();
            hudEl.innerHTML =
                '<div class="vhs-hud__col"><span class="vhs-hud__lbl">POINTS</span><span class="vhs-hud__num">' + pad8(s.pts) + '</span></div>';
        }

        hudEl.onclick = function () {
            var s = calcStats();
            detailHost.innerHTML = detailHost.firstChild ? '' :
                '<div class="vhs-box">Минуты Lampa: ' + shared.lampaMinutes + ' (' + shared.lampaCount + ') · ' +
                'Свайпы YES: ' + s.swipeMin + ' мин (' + s.swipeCnt + ') · Итого: ' + s.pts + ' PTS</div>';
        };

        var themeBtn = document.createElement('button');
        themeBtn.type = 'button';
        themeBtn.className = 'vhs-btn';
        themeBtn.textContent = 'Стиль: ' + shared.theme;
        themeBtn.onclick = function () {
            var next = THEMES[(THEMES.indexOf(shared.theme) + 1) % THEMES.length];
            shared.theme = next;
            if (root && root.setAttribute) root.setAttribute('data-vhs-theme', next);
            storageSet(KEYS.theme, next);
            themeBtn.textContent = 'Стиль: ' + next;
            pushLog('INFO', 'theme_hud', 'theme -> ' + next);
        };

        slot.appendChild(themeBtn);
        hudTarget.insertBefore(hudEl, hudTarget.firstChild || null);
        if (meta && meta.detailSlot) meta.detailSlot.appendChild(detailHost);
        else slot.appendChild(detailHost);

        shared.refreshHud = paint;
        paint();

        return { destroy: function () { shared.refreshHud = null; } };
    });

    registerBlock('swipe_picker', function (slot, meta) {
        shared.profile = Object.assign(createProfile(), storageGet(KEYS.profile, {}));
        shared.poll = storageGet(KEYS.poll, {});
        shared.rtCache = storageGet(KEYS.rt, {});

        var history = [];
        var batch = [];
        var idx = 0;
        var batchNum = 0;
        var trained = false;
        var mode = 'swipe';
        var loadingCatalog = false;
        var statusMsg = '';

        var host = document.createElement('div');
        slot.appendChild(host);

        function saveAll() {
            storageSet(KEYS.profile, shared.profile);
            storageSet(KEYS.poll, shared.poll);
            storageSet(KEYS.rt, shared.rtCache);
            if (typeof shared.refreshHud === 'function') shared.refreshHud();
        }

        function buildBatch(pool) {
            if (!trained) return [{ _training: true }];
            var list = pool || shared.catalogCache || [];
            if (batchNum === 0 && list.length) {
                var byId = {};
                list.forEach(function (c) { if (c && c.id) byId[c.id] = c; });
                var calib = CALIB_IDS.map(function (id) { return byId[id]; }).filter(Boolean);
                if (calib.length >= 3) return calib;
            }
            return rankCandidates(list, shared.profile, shared.poll, shared.watchedIds).slice(0, 10);
        }

        function ensureCatalogAndStart() {
            if (loadingCatalog) return;
            loadingCatalog = true;
            statusMsg = 'Загрузка карточек...';
            render();
            fetchCatalogPool(function (pool) {
                loadingCatalog = false;
                statusMsg = pool.length ? '' : 'Каталог пуст — проверь сеть или API';
                batch = buildBatch(pool);
                idx = 0;
                render();
            });
        }

        function bindSwipe(el, onVote) {
            if (!el) return;
            var startX = 0, dx = 0, active = false;
            el.style.touchAction = 'pan-y';
            el.addEventListener('pointerdown', function (e) {
                if (e.target && e.target.closest('button')) return;
                active = true;
                startX = e.clientX;
                dx = 0;
                el.style.transition = 'none';
            });
            el.addEventListener('pointermove', function (e) {
                if (!active) return;
                dx = e.clientX - startX;
                var rot = Math.max(-14, Math.min(14, dx * 0.08));
                el.style.transform = 'translateX(' + dx + 'px) rotate(' + rot + 'deg)';
                el.setAttribute('data-hint', dx > 35 ? 'yes' : (dx < -35 ? 'no' : ''));
            });
            function end() {
                if (!active) return;
                active = false;
                el.style.transition = 'transform .18s ease';
                if (dx >= 90) {
                    el.style.transform = 'translateX(240px) rotate(12deg)';
                    setTimeout(function () { onVote('yes'); }, 120);
                } else if (dx <= -90) {
                    el.style.transform = 'translateX(-240px) rotate(-12deg)';
                    setTimeout(function () { onVote('no'); }, 120);
                } else {
                    el.style.transform = '';
                    el.removeAttribute('data-hint');
                }
            }
            el.addEventListener('pointerup', end);
            el.addEventListener('pointercancel', end);
        }

        function render() {
            host.innerHTML = '';

            if (statusMsg) {
                var st = document.createElement('div');
                st.className = 'vhs-box';
                st.textContent = statusMsg;
                host.appendChild(st);
            }

            if (mode !== 'swipe') return;

            if (!batch.length && trained && !loadingCatalog) {
                var emptyBox = document.createElement('div');
                emptyBox.className = 'vhs-box';
                emptyBox.innerHTML = '<div>Карточек для свайпа не найдено.</div>' +
                    '<div class="vhs-row"><button type="button" class="vhs-btn vhs-btn--red" id="vhs-retry">Обновить каталог</button></div>';
                emptyBox.querySelector('#vhs-retry').onclick = ensureCatalogAndStart;
                host.appendChild(emptyBox);
                return;
            }

            if (idx >= batch.length) {
                batchNum++;
                var endCard = document.createElement('div');
                endCard.className = 'vhs-swipe-card';
                endCard.innerHTML =
                    '<h3>Пачка #' + batchNum + ' завершена</h3>' +
                    '<p>Продолжить подбор с учётом профиля?</p>' +
                    '<div class="vhs-row">' +
                    '<button type="button" class="vhs-btn vhs-btn--red" id="e-more">Продолжить →</button>' +
                    '</div>';
                endCard.querySelector('#e-more').onclick = ensureCatalogAndStart;
                host.appendChild(endCard);
                return;
            }

            var card = batch[idx];
            var el = document.createElement('div');
            el.className = 'vhs-swipe-card';

            if (card._training) {
                el.innerHTML =
                    '<h3>Карточка 0 — Проверка</h3>' +
                    '<p>Свайпни влево/вправо или нажми кнопку. В профиль не пишется.</p>' +
                    '<div class="vhs-row">' +
                    '<button type="button" class="vhs-btn" id="t-no">← Нет</button>' +
                    '<button type="button" class="vhs-btn vhs-btn--red" id="t-yes">Да →</button>' +
                    '</div>';
                var finishTrain = function () {
                    trained = true;
                    ensureCatalogAndStart();
                };
                el.querySelector('#t-no').onclick = finishTrain;
                el.querySelector('#t-yes').onclick = finishTrain;
                bindSwipe(el, finishTrain);
                host.appendChild(el);
                return;
            }

            var poster = card.poster_path
                ? (card.poster_path.indexOf('http') === 0 ? card.poster_path : 'https://image.tmdb.org/t/p/w342' + card.poster_path)
                : '';

            el.innerHTML =
                '<div style="font-size:12px;opacity:.8;">' + (idx + 1) + ' / ' + batch.length + '</div>' +
                (poster
                    ? '<img class="vhs-poster" src="' + poster + '" alt="">'
                    : '<div class="vhs-poster vhs-poster--empty">Нет постера</div>') +
                '<h3 style="margin:4px 0;">' + (card.title || card.name || '') + '</h3>' +
                '<div class="vhs-row">' +
                '<button type="button" class="vhs-btn" id="s-no">← Нет</button>' +
                '<button type="button" class="vhs-btn" id="s-back">Назад</button>' +
                '<button type="button" class="vhs-btn vhs-btn--red" id="s-yes">Да →</button>' +
                '</div>';

            var vote = function (dir) {
                var prev = shared.poll[card.id];
                history.push({ card: card, prev: prev });
                shared.poll[card.id] = dir;
                if (card.runtime) shared.rtCache[card.id] = card.runtime;
                updateVector(shared.profile, card, dir);
                saveAll();
                idx++;
                render();
            };

            el.querySelector('#s-no').onclick = function () { vote('no'); };
            el.querySelector('#s-yes').onclick = function () { vote('yes'); };
            el.querySelector('#s-back').onclick = function () {
                var last = history.pop();
                if (!last) return;
                if (last.prev) shared.poll[last.card.id] = last.prev;
                else delete shared.poll[last.card.id];
                saveAll();
                if (idx > 0) idx--;
                render();
            };
            bindSwipe(el, vote);
            host.appendChild(el);
        }

        if (meta && meta.setTabHandler) {
            meta.setTabHandler(function (tab) {
                mode = tab;
                render();
            });
        }

        batch = buildBatch([]);
        render();
        return {};
    });

    function renderLogs(host, filterLvl) {
        var list = logs.filter(function (x) {
            return !filterLvl || filterLvl === 'ALL' || x.lvl === filterLvl;
        });
        var text = list.map(function (x) {
            return x.t + ' [' + x.lvl + '] [' + x.blk + '] ' + x.msg + (x.meta ? ' | ' + x.meta : '');
        }).join('\n');

        var box = document.createElement('div');
        box.className = 'vhs-log';
        box.innerHTML =
            '<div class="vhs-row" style="margin-top:0;margin-bottom:8px;">' +
            '<button type="button" class="vhs-btn" data-f="ALL">ALL (' + logs.length + ')</button>' +
            '<button type="button" class="vhs-btn" data-f="WARN">WARN</button>' +
            '<button type="button" class="vhs-btn" data-f="ERR">ERR</button>' +
            '<button type="button" class="vhs-btn" data-act="copy">Копировать</button>' +
            '<button type="button" class="vhs-btn vhs-btn--red" data-act="clear">Очистить</button>' +
            '</div>' +
            '<pre style="max-height:220px;overflow:auto;margin:0;white-space:pre-wrap;word-break:break-word;">' + (text || 'Логов пока нет') + '</pre>';

        box.querySelectorAll('[data-f]').forEach(function (b) {
            b.onclick = function () {
                host.innerHTML = '';
                renderLogs(host, b.getAttribute('data-f'));
            };
        });
        box.querySelector('[data-act="copy"]').onclick = function () {
            copyTextSafe(text, function () { pushLog('INFO', 'logs', 'copied ' + list.length); });
        };
        box.querySelector('[data-act="clear"]').onclick = function () {
            logs = [];
            try { localStorage.removeItem(LOG_KEY); } catch (e) {}
            host.innerHTML = '';
            renderLogs(host, filterLvl || 'ALL');
        };
        host.appendChild(box);
    }

    function renderSystemTab(host) {
        host.innerHTML = '';
        var wrap = document.createElement('div');
        wrap.className = 'vhs-box';

        var subBar = document.createElement('div');
        subBar.className = 'vhs-row';
        subBar.style.marginTop = '0';
        subBar.innerHTML =
            '<button type="button" class="vhs-btn" data-sub="profile">Профиль / Код</button>' +
            '<button type="button" class="vhs-btn" data-sub="notes">О релизе</button>' +
            '<button type="button" class="vhs-btn" data-sub="logs">Логи</button>';

        var subContent = document.createElement('div');
        wrap.appendChild(subBar);
        wrap.appendChild(subContent);
        host.appendChild(wrap);

        function showSub(name) {
            subContent.innerHTML = '';
            subBar.querySelectorAll('[data-sub]').forEach(function (b) {
                b.classList.toggle('vhs-btn--red', b.getAttribute('data-sub') === name);
            });

            if (name === 'notes') {
                subContent.innerHTML = '<div class="vhs-box">' +
                    '<div style="margin-bottom:8px;"><b>' + FULL_TITLE + '</b> · версия ' + VER + '</div>' +
                    RELEASE_NOTES.map(function (r) {
                        return '<div><b>[' + r.tag + ' ' + r.ver + ']</b> ' + r.text + '</div>';
                    }).join('') + '</div>';
                return;
            }

            if (name === 'logs') {
                renderLogs(subContent, 'ALL');
                return;
            }

            var prof = shared.profile || createProfile();
            var poll = shared.poll || {};
            var code = exportCode(prof, poll);
            var box = document.createElement('div');
            box.className = 'vhs-box';
            box.innerHTML =
                '<div>Профиль: <b>' + prof.id + '</b> · Свайпов: ' + (prof.swipes || 0) + '</div>' +
                '<textarea id="vhs-code" rows="4" style="width:100%;margin-top:8px;box-sizing:border-box;">' + code + '</textarea>' +
                '<div class="vhs-row">' +
                '<button type="button" class="vhs-btn" id="vhs-copy">Копировать</button>' +
                '<button type="button" class="vhs-btn vhs-btn--red" id="vhs-apply">Импортировать</button>' +
                '</div><div id="vhs-imp-msg" style="margin-top:8px;"></div>';

            box.querySelector('#vhs-copy').onclick = function () {
                copyTextSafe(box.querySelector('#vhs-code').value, function (ok) {
                    box.querySelector('#vhs-imp-msg').textContent = ok ? 'Код скопирован' : 'Выдели код вручную';
                });
            };
            box.querySelector('#vhs-apply').onclick = function () {
                try {
                    var imp = importCode(box.querySelector('#vhs-code').value);
                    shared.profile = imp.profile;
                    shared.poll = imp.poll;
                    storageSet(KEYS.profile, shared.profile);
                    storageSet(KEYS.poll, shared.poll);
                    if (typeof shared.refreshHud === 'function') shared.refreshHud();
                    box.querySelector('#vhs-imp-msg').textContent = 'Профиль импортирован';
                } catch (err) {
                    box.querySelector('#vhs-imp-msg').textContent = 'Некорректный код профиля';
                }
            };
            subContent.appendChild(box);
        }

        subBar.querySelectorAll('[data-sub]').forEach(function (b) {
            b.onclick = function () { showSub(b.getAttribute('data-sub')); };
        });

        showSub('notes');
    }

    function mountCore(container) {
        if (container.getAttribute('data-vhs-mounted') === VER) {
            return { destroy: function () {} };
        }
        container.setAttribute('data-vhs-mounted', VER);

        injectStyles();
        container.innerHTML = '';
        container.classList.add('vhs-root');

        var top = document.createElement('div');
        top.className = 'vhs-top';

        var topLeft = document.createElement('div');
        topLeft.className = 'vhs-top__left';

        var topRight = document.createElement('div');
        topRight.className = 'vhs-top__right';

        var detailSlot = document.createElement('div');
        var swipeWrap = document.createElement('div');
        var systemWrap = document.createElement('div');
        systemWrap.style.display = 'none';

        var tabHandler = null;

        var sysBtn = document.createElement('button');
        sysBtn.type = 'button';
        sysBtn.className = 'vhs-btn';
        sysBtn.textContent = 'Системное';
        sysBtn.onclick = function () {
            var isSys = systemWrap.style.display !== 'none';
            if (isSys) {
                systemWrap.style.display = 'none';
                swipeWrap.style.display = '';
                sysBtn.classList.remove('vhs-btn--red');
                if (tabHandler) tabHandler('swipe');
            } else {
                swipeWrap.style.display = 'none';
                systemWrap.style.display = '';
                sysBtn.classList.add('vhs-btn--red');
                renderSystemTab(systemWrap);
                if (tabHandler) tabHandler('system');
            }
        };

        top.appendChild(topLeft);
        top.appendChild(topRight);
        topRight.appendChild(sysBtn);

        container.appendChild(top);
        container.appendChild(detailSlot);
        container.appendChild(swipeWrap);
        container.appendChild(systemWrap);

        registry.forEach(function (blk) {
            var slot = document.createElement('div');
            var target = blk.name === 'theme_hud' ? topLeft : swipeWrap;
            target.appendChild(slot);
            try {
                var api = blk.mount(slot, {
                    root: container,
                    hudSlot: topRight,
                    detailSlot: detailSlot,
                    setTabHandler: function (fn) { tabHandler = fn; }
                });
                blk.destroy = api && typeof api.destroy === 'function' ? api.destroy : null;
                pushLog('INFO', blk.name, 'mounted');
            } catch (err) {
                pushLog('ERR', blk.name, 'mount failed', err && (err.stack || err.message || err));
                slot.innerHTML = '<div class="vhs-box">Блок "' + blk.name + '" отключён (см. Системное → Логи)</div>';
            }
        });

        return {
            destroy: function () {
                container.removeAttribute('data-vhs-mounted');
                registry.forEach(function (blk) {
                    if (!blk.destroy) return;
                    try { blk.destroy(); } catch (err) { pushLog('WARN', blk.name, 'destroy failed', err.message || err); }
                });
            }
        };
    }

    function openVhsActivity() {
        try {
            if (window.Lampa && Lampa.Activity && typeof Lampa.Activity.push === 'function') {
                Lampa.Activity.push({
                    url: '',
                    title: FULL_TITLE,
                    component: COMP_ID,
                    page: 1
                });
                return;
            }
        } catch (err) {
            pushLog('ERR', 'menu', 'activity push failed', err.message || err);
        }
    }

    function registerComponentOnce() {
        try {
            if (!window.Lampa || !Lampa.Component || typeof Lampa.Component.add !== 'function') return false;
            if (!Lampa.Component.get || !Lampa.Component.get(COMP_ID)) {
                Lampa.Component.add(COMP_ID, function () {
                    var root = document.createElement('div');
                    var inst = null;
                    this.create = function () { inst = mountCore(root); return root; };
                    this.render = function () { return root; };
                    this.start = function () {};
                    this.pause = function () {};
                    this.stop = function () {};
                    this.destroy = function () { if (inst && inst.destroy) inst.destroy(); root.innerHTML = ''; };
                });
                pushLog('INFO', 'core', 'component registered: ' + COMP_ID);
            }
            return true;
        } catch (err) {
            pushLog('ERR', 'core', 'component register failed', err.message || err);
            return false;
        }
    }

    function hasMenuItem() {
        try {
            if (document.querySelector('[data-vhs-menu-item="' + COMP_ID + '"]')) return true;
            var items = document.querySelectorAll('.menu .menu__item');
            for (var i = 0; i < items.length; i++) {
                if ((items[i].textContent || '').trim() === MENU_LABEL) return true;
            }
        } catch (e) {}
        return false;
    }

    function insertMenuDomFallback() {
        var list = document.querySelector('.menu .menu__list');
        if (!list) return false;
        if (hasMenuItem()) return true;

        var li = document.createElement('li');
        li.className = 'menu__item selector';
        li.setAttribute('data-vhs-menu-item', COMP_ID);
        li.innerHTML =
            '<div class="menu__ico"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="12" r="2"/></svg></div>' +
            '<div class="menu__text">' + MENU_LABEL + '</div>';

        li.addEventListener('click', openVhsActivity);
        li.addEventListener('hover:enter', openVhsActivity);

        var settingsItem = list.querySelector('[data-action="settings"]');
        if (settingsItem && settingsItem.parentNode === list) {
            list.insertBefore(li, settingsItem);
        } else {
            list.appendChild(li);
        }

        pushLog('INFO', 'menu', 'inserted into DOM menu list');
        return true;
    }

    function registerMenuOnce() {
        if (hasMenuItem()) {
            window[MENU_FLAG] = true;
            return true;
        }

        var L = window.Lampa;
        if (L && L.Menu && typeof Lampa.Menu.add === 'function' && !window[MENU_FLAG]) {
            try {
                window[MENU_FLAG] = true;
                Lampa.Menu.add({
                    title: MENU_LABEL,
                    component: COMP_ID,
                    icon: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="12" r="2"/></svg>',
                    onSelect: openVhsActivity
                });
                pushLog('INFO', 'menu', 'added via Lampa.Menu.add');
                return true;
            } catch (err) {
                window[MENU_FLAG] = false;
                pushLog('WARN', 'menu', 'Lampa.Menu.add failed, trying DOM', err.message || err);
            }
        }

        if (insertMenuDomFallback()) {
            window[MENU_FLAG] = true;
            return true;
        }
        return false;
    }

    function bootstrap() {
        registerComponentOnce();
        registerMenuOnce();

        try {
            if (window.Lampa && Lampa.Menu && typeof Lampa.Menu.ready === 'function') {
                Lampa.Menu.ready(function () {
                    registerMenuOnce();
                });
            }
        } catch (e) {}

        if (menuTimer) clearInterval(menuTimer);
        var ticks = 0;
        menuTimer = setInterval(function () {
            ticks++;
            registerComponentOnce();
            if (registerMenuOnce() || ticks >= 30) {
                clearInterval(menuTimer);
                menuTimer = null;
            }
        }, 400);
    }

    window.addEventListener('error', function (e) {
        if (!e || !e.filename || !e.lineno) return;
        if (e.filename.indexOf('vhs') === -1) return;
        pushLog('ERR', 'window', e.message || 'error', e.filename + ':' + e.lineno);
    });

    window.VHS_CORE = {
        ver: VER,
        componentId: COMP_ID,
        registerBlock: registerBlock,
        log: pushLog,
        mount: mountCore,
        open: openVhsActivity
    };

    if (window.appready) {
        bootstrap();
    } else if (window.Lampa && Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
        Lampa.Listener.follow('app', function (ev) {
            if (ev && ev.type === 'ready') bootstrap();
        });
        setTimeout(bootstrap, 1200);
    } else {
        setTimeout(bootstrap, 500);
    }
})();
