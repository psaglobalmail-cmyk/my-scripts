(function () {
    'use strict';

    var VHS = {
        ver: '0.0.73',
        componentName: 'vhs_v0073',
        calibIds: [693134, 872585, 346698, 533535, 496243, 157336, 603692, 569094, 603, 694],
        themes: ['cassette', 'cartridge', 'mono'],
        keys: {
            profile: 'vhs_v0073_profile',
            poll: 'vhs_v0073_poll',
            rt: 'vhs_v0073_rt',
            theme: 'vhs_v0073_theme'
        }
    };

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

    function getEra(card) {
        var y = parseInt(((card && (card.release_date || card.first_air_date)) || '').slice(0, 4), 10);
        if (!y) return 'unknown';
        return (Math.floor(y / 10) * 10) + 's';
    }

    function createProfile() {
        return {
            id: 'vhs_' + Math.random().toString(36).slice(2, 10),
            created_at: Date.now(),
            swipes: 0,
            yes_count: 0,
            no_count: 0,
            genres: {},
            eras: {}
        };
    }

    function exportProfile(profile, poll) {
        var payload = JSON.stringify({ v: VHS.ver, profile: profile, poll: poll });
        return btoa(unescape(encodeURIComponent(payload)));
    }

    function importProfile(code) {
        var json = decodeURIComponent(escape(atob(code.trim())));
        var parsed = JSON.parse(json);
        if (!parsed || !parsed.profile) throw new Error('Invalid profile');
        return {
            profile: Object.assign(createProfile(), parsed.profile),
            poll: parsed.poll || {}
        };
    }

    function updateTasteVector(profile, card, vote) {
        var isYes = vote === 'yes';
        var delta = isYes ? 1 : -0.35;
        profile.genres = profile.genres || {};
        profile.eras = profile.eras || {};

        (card.genre_ids || []).forEach(function (g) {
            profile.genres[g] = Math.max(-6, Math.min(12, (profile.genres[g] || 0) + delta));
        });

        var era = getEra(card);
        profile.eras[era] = Math.max(-4, Math.min(8, (profile.eras[era] || 0) + delta * 0.7));
        profile.swipes = (profile.swipes || 0) + 1;
        if (isYes) profile.yes_count = (profile.yes_count || 0) + 1;
        else profile.no_count = (profile.no_count || 0) + 1;

        return profile;
    }

    function rankCandidates(profile, items, seenIds) {
        var seen = seenIds || {};
        return (items || [])
            .filter(function (c) { return c && c.id && !seen[c.id]; })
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

    function collectLampaMinutesExtended(poll, rtCache) {
        var lampaMinutes = 0;
        var lampaCount = 0;
        var seenMovieIds = {};
        var keyRx = /timecode|file_view|history|viewed|watched|times|last_time|online_watched_last/i;

        try {
            Object.keys(localStorage || {}).forEach(function (k) {
                if (!keyRx.test(k)) return;
                var raw = localStorage.getItem(k);
                if (!raw || raw.length > 250000) return;
                var data = JSON.parse(raw);
                if (!data || typeof data !== 'object') return;
                Object.keys(data).forEach(function (id) {
                    var entry = data[id];
                    if (!entry || seenMovieIds[String(id)]) return;
                    var sec = Number(entry.time || entry.position || entry.last_time || 0);
                    var dur = Number(entry.duration || 0);
                    var done = entry.percent >= 85 || (dur > 0 && sec / dur >= 0.85);
                    if (done && dur > 0) {
                        lampaMinutes += Math.round(dur / 60);
                        lampaCount++;
                        seenMovieIds[String(id)] = true;
                    }
                });
            });
        } catch (e) {}

        var swipeMinutes = 0;
        var swipeCount = 0;
        Object.keys(poll || {}).forEach(function (id) {
            if (poll[id] === 'yes' && !seenMovieIds[String(id)]) {
                var rt = Number((rtCache && rtCache[id]) || 0);
                if (rt > 0) {
                    swipeMinutes += rt;
                    swipeCount++;
                }
            }
        });

        var totalMinutes = lampaMinutes + swipeMinutes;
        return {
            totalMinutes: totalMinutes,
            lampaMinutes: lampaMinutes,
            swipeMinutes: swipeMinutes,
            lampaCount: lampaCount,
            swipeCount: swipeCount,
            pts: totalMinutes + Object.keys(poll || {}).length * 15
        };
    }

    function ensureDendyFont(enabled) {
        var id = 'vhs-dendy-font-css';
        var el = document.getElementById(id);
        if (!enabled) {
            if (el) el.remove();
            return;
        }
        if (el) return;
        try {
            var link = document.createElement('link');
            link.id = id;
            link.rel = 'stylesheet';
            link.href = 'https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap';
            document.head.appendChild(link);
        } catch (e) {}
    }

    function injectStyles() {
        if (document.getElementById('vhs-v0073-style')) return;
        var style = document.createElement('style');
        style.id = 'vhs-v0073-style';
        style.textContent = [
            '.vhs-root[data-vhs-theme="cassette"]{--vhs-bg:#0d1016;--vhs-panel:#161b26;--vhs-fg:#f2f5f8;--vhs-accent:#ff2a3c;--vhs-hud-fg:#ffe600;--vhs-border:#ff2a3c;}',
            '.vhs-root[data-vhs-theme="cartridge"]{--vhs-bg:#1a1915;--vhs-panel:#f4d03f;--vhs-fg:#141519;--vhs-accent:#141519;--vhs-hud-fg:#141519;--vhs-border:#141519;}',
            '.vhs-root[data-vhs-theme="mono"]{--vhs-bg:#111;--vhs-panel:#1c1c1c;--vhs-fg:#e6e6e6;--vhs-accent:#9aa5b1;--vhs-hud-fg:#e6e6e6;--vhs-border:#666;}',
            '.vhs-root{background:var(--vhs-bg);color:var(--vhs-fg);min-height:100%;padding:16px;position:relative;}',
            '.vhs-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px;}',
            '.vhs-btn{background:var(--vhs-panel);color:var(--vhs-fg);border:2px solid var(--vhs-border);padding:6px 10px;cursor:pointer;font-weight:700;}',
            '.vhs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;}',
            '.vhs-card{background:var(--vhs-panel);border:2px solid var(--vhs-border);overflow:hidden;position:relative;}',
            '.vhs-card img{width:100%;aspect-ratio:2/3;object-fit:cover;display:block;}',
            '.vhs-hud{position:fixed;top:64px;right:18px;z-index:50;display:flex;gap:12px;padding:7px 11px;background:var(--vhs-panel);border:2px solid var(--vhs-border);box-shadow:3px 3px 0 rgba(0,0,0,.85);cursor:pointer;}',
            '.vhs-hud__col{display:flex;flex-direction:column;gap:2px;}',
            '.vhs-hud__lbl{font-size:9px;opacity:.8;}',
            '.vhs-hud__num{font-family:"Press Start 2P",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;text-transform:uppercase;letter-spacing:1.5px;font-size:11px;line-height:1.2;color:var(--vhs-hud-fg);}',
            '.vhs-modal{position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.82);display:flex;align-items:center;justify-content:center;padding:16px;}',
            '.vhs-swipe-box{width:min(380px,100%);background:var(--vhs-panel);color:var(--vhs-fg);border:3px solid var(--vhs-border);padding:14px;box-shadow:6px 6px 0 #000;transition:transform .18s ease;}',
            '.vhs-swipe-box[data-swipe-hint="yes"]{outline:3px solid #22c55e;}',
            '.vhs-swipe-box[data-swipe-hint="no"]{outline:3px solid #ef4444;}',
            '.vhs-swipe-actions{display:flex;justify-content:space-between;gap:10px;margin-top:12px;}'
        ].join('');
        document.head.appendChild(style);
    }

    function bindCardSwipe(cardEl, onVote) {
        if (!cardEl) return;
        var startX = 0;
        var currentX = 0;
        var dragging = false;
        var threshold = 90;

        cardEl.style.touchAction = 'pan-y';

        cardEl.addEventListener('pointerdown', function (e) {
            if (e.target && e.target.closest('button')) return;
            dragging = true;
            startX = e.clientX;
            currentX = 0;
            cardEl.style.transition = 'none';
            if (cardEl.setPointerCapture) {
                try { cardEl.setPointerCapture(e.pointerId); } catch (err) {}
            }
        });

        cardEl.addEventListener('pointermove', function (e) {
            if (!dragging) return;
            currentX = e.clientX - startX;
            var rot = Math.max(-14, Math.min(14, currentX * 0.08));
            cardEl.style.transform = 'translateX(' + currentX + 'px) rotate(' + rot + 'deg)';
            cardEl.dataset.swipeHint = currentX > 35 ? 'yes' : (currentX < -35 ? 'no' : '');
        });

        function finishDrag() {
            if (!dragging) return;
            dragging = false;
            cardEl.style.transition = 'transform .18s ease';
            if (currentX >= threshold) {
                cardEl.style.transform = 'translateX(260px) rotate(14deg)';
                setTimeout(function () { onVote('yes'); }, 120);
            } else if (currentX <= -threshold) {
                cardEl.style.transform = 'translateX(-260px) rotate(-14deg)';
                setTimeout(function () { onVote('no'); }, 120);
            } else {
                cardEl.style.transform = '';
                delete cardEl.dataset.swipeHint;
            }
        }

        cardEl.addEventListener('pointerup', finishDrag);
        cardEl.addEventListener('pointercancel', finishDrag);
    }

    function getCatalogPool() {
        var pool = window.__vhs_catalog_pool;
        if (Array.isArray(pool) && pool.length) return pool;
        try {
            if (window.Lampa && Lampa.Arrays && Array.isArray(Lampa.Arrays.movies)) {
                return Lampa.Arrays.movies;
            }
        } catch (e) {}
        return [];
    }

    function mountController(container, catalogProvider) {
        injectStyles();

        var profile = Object.assign(createProfile(), storageGet(VHS.keys.profile, {}));
        var poll = storageGet(VHS.keys.poll, {});
        var rtCache = storageGet(VHS.keys.rt, {});
        var theme = storageGet(VHS.keys.theme, 'cassette');
        if (VHS.themes.indexOf(theme) === -1) theme = 'cassette';

        var historyStack = [];
        var batchIndex = 0;
        var batchCount = 0;
        var trainingDone = false;
        var activeModal = null;

        container.classList.add('vhs-root');
        container.setAttribute('data-vhs-theme', theme);
        ensureDendyFont(true);

        var hud = document.createElement('div');
        hud.className = 'vhs-hud';
        container.appendChild(hud);

        function renderHud() {
            var stats = collectLampaMinutesExtended(poll, rtCache);
            hud.innerHTML =
                '<div class="vhs-hud__col"><span class="vhs-hud__lbl">MIN</span><span class="vhs-hud__num">' + pad8(stats.totalMinutes) + '</span></div>' +
                '<div class="vhs-hud__col"><span class="vhs-hud__lbl">PTS</span><span class="vhs-hud__num">' + pad8(stats.pts) + '</span></div>';
            hud.onclick = function () {
                alert(
                    'Lampa метки: ' + stats.lampaMinutes + ' мин (' + stats.lampaCount + ')\n' +
                    'Свайпы YES (кэш runtime): ' + stats.swipeMinutes + ' мин (' + stats.swipeCount + ')\n' +
                    'Очки: ' + stats.pts
                );
            };
        }

        function setTheme(next) {
            theme = next;
            container.setAttribute('data-vhs-theme', theme);
            storageSet(VHS.keys.theme, theme);
        }

        function buildBatch() {
            if (!trainingDone) return [{ _training: true, title: 'ТРЕНИРОВКА: ← НЕТ | ДА →' }];
            var all = (typeof catalogProvider === 'function' ? catalogProvider() : getCatalogPool()) || [];
            if (batchCount === 0) {
                var byId = {};
                all.forEach(function (c) { if (c && c.id) byId[c.id] = c; });
                return VHS.calibIds.map(function (id) {
                    return byId[id] || { id: id, title: 'TMDB #' + id, genre_ids: [] };
                });
            }
            return rankCandidates(profile, all, poll).slice(0, 10);
        }

        function closeModal() {
            if (!activeModal) return;
            if (typeof activeModal._cleanup === 'function') activeModal._cleanup();
            activeModal.remove();
            activeModal = null;
        }

        function openSwipeModal() {
            closeModal();
            var batch = buildBatch();
            batchIndex = 0;

            var backdrop = document.createElement('div');
            backdrop.className = 'vhs-modal';
            activeModal = backdrop;

            function undoLast() {
                var last = historyStack.pop();
                if (!last) return false;
                if (last.prevVote) poll[last.card.id] = last.prevVote;
                else delete poll[last.card.id];
                storageSet(VHS.keys.poll, poll);
                renderHud();
                return true;
            }

            function renderStep() {
                if (batchIndex >= batch.length) {
                    batchCount++;
                    backdrop.innerHTML =
                        '<div class="vhs-swipe-box">' +
                        '<h3>Пачка #' + batchCount + ' завершена</h3>' +
                        '<p>Продолжить свайп с учётом профиля?</p>' +
                        '<div class="vhs-swipe-actions">' +
                        '<button class="vhs-btn" id="vhs-stop">← Завершить</button>' +
                        '<button class="vhs-btn" id="vhs-back">Откат</button>' +
                        '<button class="vhs-btn" id="vhs-more">Продолжить →</button>' +
                        '</div></div>';
                    backdrop.querySelector('#vhs-stop').onclick = closeModal;
                    backdrop.querySelector('#vhs-back').onclick = function () {
                        undoLast();
                        batchIndex = Math.max(0, batch.length - 1);
                        renderStep();
                    };
                    backdrop.querySelector('#vhs-more').onclick = function () {
                        batch = buildBatch();
                        batchIndex = 0;
                        renderStep();
                    };
                    return;
                }

                var card = batch[batchIndex];
                if (card._training) {
                    backdrop.innerHTML =
                        '<div class="vhs-swipe-box">' +
                        '<h3>Карточка 0 — Проверка</h3>' +
                        '<p>Свайпни влево/вправо или нажми кнопку. В профиль не пишется.</p>' +
                        '<div class="vhs-swipe-actions">' +
                        '<button class="vhs-btn" id="t-no">← Нет</button>' +
                        '<button class="vhs-btn" id="t-yes">Да →</button>' +
                        '</div></div>';
                    var finishTrain = function () {
                        trainingDone = true;
                        batch = buildBatch();
                        batchIndex = 0;
                        renderStep();
                    };
                    backdrop.querySelector('#t-no').onclick = finishTrain;
                    backdrop.querySelector('#t-yes').onclick = finishTrain;
                    bindCardSwipe(backdrop.querySelector('.vhs-swipe-box'), function () { finishTrain(); });
                    return;
                }

                var poster = card.poster_path ? ('https://image.tmdb.org/t/p/w342' + card.poster_path) : '';
                backdrop.innerHTML =
                    '<div class="vhs-swipe-box">' +
                    '<div style="font-size:12px;opacity:.8;">' + (batchIndex + 1) + ' / ' + batch.length + '</div>' +
                    (poster ? '<img src="' + poster + '" style="width:100%;max-height:320px;object-fit:cover;margin:8px 0;">' : '') +
                    '<h3 style="margin:4px 0;">' + (card.title || card.name || '') + '</h3>' +
                    '<div class="vhs-swipe-actions">' +
                    '<button class="vhs-btn" id="s-no">← Нет</button>' +
                    '<button class="vhs-btn" id="s-back">Назад</button>' +
                    '<button class="vhs-btn" id="s-yes">Да →</button>' +
                    '</div></div>';

                var vote = function (dir) {
                    var prevVote = poll[card.id];
                    historyStack.push({ card: card, prevVote: prevVote });
                    poll[card.id] = dir;
                    if (card.runtime) rtCache[card.id] = card.runtime;
                    updateTasteVector(profile, card, dir);
                    storageSet(VHS.keys.poll, poll);
                    storageSet(VHS.keys.profile, profile);
                    storageSet(VHS.keys.rt, rtCache);
                    renderHud();
                    batchIndex++;
                    renderStep();
                };

                backdrop.querySelector('#s-no').onclick = function () { vote('no'); };
                backdrop.querySelector('#s-yes').onclick = function () { vote('yes'); };
                backdrop.querySelector('#s-back').onclick = function () {
                    if (undoLast() && batchIndex > 0) batchIndex--;
                    renderStep();
                };
                bindCardSwipe(backdrop.querySelector('.vhs-swipe-box'), vote);
            }

            function onKey(e) {
                if (e.key === 'ArrowLeft') {
                    var noBtn = backdrop.querySelector('#s-no, #t-no');
                    if (noBtn) noBtn.click();
                } else if (e.key === 'ArrowRight') {
                    var yesBtn = backdrop.querySelector('#s-yes, #t-yes');
                    if (yesBtn) yesBtn.click();
                } else if (e.key === 'Escape') {
                    closeModal();
                }
            }

            document.addEventListener('keydown', onKey);
            backdrop._cleanup = function () { document.removeEventListener('keydown', onKey); };
            document.body.appendChild(backdrop);
            renderStep();
        }

        var bar = document.createElement('div');
        bar.className = 'vhs-bar';
        bar.innerHTML =
            '<button class="vhs-btn" id="vhs-open-swipe">Свайп-опрос</button>' +
            '<button class="vhs-btn" id="vhs-theme-btn">Стиль: ' + theme + '</button>' +
            '<button class="vhs-btn" id="vhs-export">Экспорт</button>' +
            '<button class="vhs-btn" id="vhs-import">Импорт</button>';
        container.insertBefore(bar, hud);

        bar.querySelector('#vhs-open-swipe').onclick = openSwipeModal;
        bar.querySelector('#vhs-theme-btn').onclick = function () {
            var next = VHS.themes[(VHS.themes.indexOf(theme) + 1) % VHS.themes.length];
            setTheme(next);
            this.textContent = 'Стиль: ' + next;
        };
        bar.querySelector('#vhs-export').onclick = function () {
            prompt('Скопируй код профиля:', exportProfile(profile, poll));
        };
        bar.querySelector('#vhs-import').onclick = function () {
            var code = prompt('Вставь код профиля:');
            if (!code) return;
            try {
                var imported = importProfile(code);
                profile = imported.profile;
                poll = imported.poll;
                storageSet(VHS.keys.profile, profile);
                storageSet(VHS.keys.poll, poll);
                renderHud();
            } catch (e) {
                alert('Некорректный код профиля');
            }
        };

        renderHud();

        return {
            destroy: function () {
                closeModal();
                if (hud && hud.parentNode) hud.remove();
            }
        };
    }

    function registerVhsComponent() {
        if (!window.Lampa || !Lampa.Component || typeof Lampa.Component.add !== 'function') return;
        if (Lampa.Component.get && Lampa.Component.get(VHS.componentName)) return;

        function VhsComponent() {
            var root = document.createElement('div');
            var ctrl = null;

            this.create = function () {
                ctrl = mountController(root, getCatalogPool);
                return root;
            };
            this.start = function () {};
            this.pause = function () {};
            this.stop = function () {};
            this.render = function () { return root; };
            this.destroy = function () {
                if (ctrl && typeof ctrl.destroy === 'function') ctrl.destroy();
                root.innerHTML = '';
            };
        }

        Lampa.Component.add(VHS.componentName, VhsComponent);
    }

    function registerVhsMenu() {
        if (!window.Lampa || !Lampa.Menu || typeof Lampa.Menu.add !== 'function') return;
        if (window.__vhs_menu_added_v0073) return;
        window.__vhs_menu_added_v0073 = true;

        try {
            Lampa.Menu.add({
                title: 'V.H.S.',
                component: VHS.componentName,
                icon: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><rect x="2" y="5" width="20" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="12" r="2"/></svg>'
            });
        } catch (e) {
            window.__vhs_menu_added_v0073 = false;
        }
    }

    function init() {
        registerVhsComponent();
        registerVhsMenu();
    }

    window.VHS_V0073 = { mount: mountController, ver: VHS.ver };

    if (window.appready) {
        init();
    } else if (window.Lampa && Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
        Lampa.Listener.follow('app', function (e) {
            if (e && e.type === 'ready') init();
        });
    } else {
        setTimeout(init, 500);
    }
})();
