(function () {
    'use strict';

    var VHS = {
        ver: '0.0.71',
        calibIds: [693134, 872585, 346698, 533535, 496243, 157336, 603692, 569094, 603, 694],
        themes: ['cassette', 'cartridge', 'mono'],
        keys: {
            profile: 'vhs_v0071_profile',
            poll: 'vhs_v0071_poll',
            rt: 'vhs_v0071_rt',
            theme: 'vhs_v0071_theme'
        }
    };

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

    function createCatalogProvider(fallbackPool, fetchDiscoverPage) {
        var cache = (fallbackPool || []).slice();
        var loading = false;
        var page = 1;

        return function getPool() {
            if (cache.length < 40 && typeof fetchDiscoverPage === 'function' && !loading) {
                loading = true;
                fetchDiscoverPage(page++, function (items) {
                    loading = false;
                    if (Array.isArray(items) && items.length) {
                        var map = {};
                        cache.forEach(function (x) { if (x && x.id) map[x.id] = 1; });
                        items.forEach(function (x) {
                            if (x && x.id && !map[x.id]) {
                                cache.push(x);
                                map[x.id] = 1;
                            }
                        });
                    }
                });
            }
            return cache;
        };
    }

    window.VHS_V0071_PATCH = {
        ver: VHS.ver,
        calibIds: VHS.calibIds,
        keys: VHS.keys,
        bindCardSwipe: bindCardSwipe,
        collectLampaMinutesExtended: collectLampaMinutesExtended,
        createCatalogProvider: createCatalogProvider
    };
})();
