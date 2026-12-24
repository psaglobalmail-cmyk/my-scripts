/* VHS 0.0.86 — Video Home Shelf
 *
 * CHANGELOG
 * 0.0.86 — Новая главная, полки Lampa,
 *          отдельный подбор, адаптивное оформление.
 * 0.0.85 — Cinema Hero, темы, POINTS, профиль.
 * 0.0.84 — История и системное меню.
 */

(function(w,d){
'use strict';

var V='0.0.86';
var id='vhs_v0086';
var L,$;
var lock=0;
var logs=[];
var snap=[];

if(w.VHS_CORE&&w.VHS_CORE.ver===V)return;

/* ЖУРНАЛ */

function log(s){
    logs.push(new Date().toLocaleTimeString()+' '+s);

    if(logs.length>150)logs.shift();

    console.log('[VHS '+V+'] '+s);
}

/* ХРАНИЛИЩЕ */

function get(k,f){
    try{
        return L.Storage.get('vhs_v0084_'+k,f)||f;
    }catch(e){
        return f;
    }
}

function put(k,v){
    L.Storage.set('vhs_v0084_'+k,v);
}

function name(c){
    return c.title||c.name||'';
}

/* ПОЛУЧЕНИЕ УЖЕ ОТРИСОВАННЫХ КАРТОЧЕК LAMPA */

function capture(){
    var a=[];

    $('.card').each(function(){
        var c=this.card_data||
            $(this).data('card')||
            $(this).data('object');

        var i=this.querySelector('img');

        if(c&&c.id&&name(c)){
            a.push(Object.assign({},c,{
                preview:i&&(i.currentSrc||i.src)
            }));
        }
    });

    if(a.length)snap=a;

    log('DOM cards: '+a.length);
}

/* ОТКРЫТИЕ VHS */

function open(){
    if(Date.now()<lock)return;

    lock=Date.now()+800;

    capture();

    L.Activity.push({
        component:id,
        title:'Video Home Shelf',
        url:'',
        page:1
    });
}

/* ОСНОВНОЙ КОМПОНЕНТ */

function Screen(){

    var self=this;

    var r=$('<div class="vh86"></div>');

    var made=false;
    var dead=false;
    var active=false;

    var theme=get('theme','cassette');

    var themes=[
        'cassette',
        'cartridge',
        'mono'
    ];

    var p=get('profile',{
        id:'vhs_'+Date.now(),
        schema:1,
        genres:{},
        eras:{}
    });

    var votes=get('poll',{});
    var rt=get('rt',{});

    var rows={};
    var pool=[];
    var queue=[];
    var undo=[];

    var pos=0;
    var page='home';
    var last;
    var clock;
    var gen=0;
    var mins=0;
    var seen={};

    function save(){
        put('profile',p);
        put('poll',votes);
        put('rt',rt);
    }

    /* ИСТОРИЯ ПРОСМОТРА */

    function history(){

        Object.keys(localStorage).forEach(function(k){

            if(!/timecode|file_view|history|viewed|watched|times|last_time/i.test(k)){
                return;
            }

            try{
                var a=JSON.parse(localStorage.getItem(k));

                Object.keys(a).forEach(function(n){

                    var x=a[n];
                    var t=+x.duration;

                    if(
                        !seen[n]&&
                        t>0&&
                        (
                            x.percent>=85||
                            (x.time||x.position||x.last_time)/t>=.85
                        )
                    ){
                        seen[n]=1;
                        mins+=Math.round(t/60);
                    }
                });

            }catch(e){}
        });

        log('History: '+Object.keys(seen).length+
            ' / '+mins+' min');
    }

    /* СОЗДАНИЕ ЭЛЕМЕНТОВ */

    function el(tag,cl,parent,text){

        var a=$('<'+tag+'>')
            .addClass(cl)
            .appendTo(parent);

        if(text!=null)a.text(text);

        return a;
    }

    function btn(parent,t,fn,cl){

        var b=el(
            'button',
            'selector '+(cl||''),
            parent,
            t
        );

        var stamp=0;

        b.on('click hover:enter',function(e){

            e.stopPropagation();

            if(Date.now()-stamp<260)return;

            stamp=Date.now();

            fn();

        }).on('hover:focus',function(){

            last=this;

            this.scrollIntoView({
                block:'nearest',
                inline:'nearest'
            });
        });

        return b;
    }

    /* УПРАВЛЕНИЕ ПУЛЬТОМ */

    function focus(){

        if(!active||!L.Controller.collectionSet)return;

        L.Controller.collectionSet(r);

        L.Controller.collectionFocus(
            last&&r[0].contains(last)
                ?last
                :r.find('.primary')[0]||
                    r.find('button')[0],
            r
        );
    }

    function back(){

        if(page==='home'){
            L.Activity.backward();
        }else{
            draw('home');
        }
    }

    function start(){

        active=true;

        if(!L.Controller)return;

        L.Controller.add('content',{

            toggle:focus,

            back:back,

            left:function(){
                if(!w.Navigator.move('left')){
                    L.Controller.toggle('menu');
                }
            },

            right:function(){
                w.Navigator.move('right');
            },

            up:function(){
                if(!w.Navigator.move('up')){
                    L.Controller.toggle('head');
                }
            },

            down:function(){
                w.Navigator.move('down');
            }
        });

        L.Controller.toggle('content');
    }

    /* ИЗОБРАЖЕНИЯ */

    function art(box,c,wide){

        var urls=[];

        var img=el('img','',box).hide();

        var i=0;

        function add(u){

            if(
                typeof u==='string'&&
                /^(https?:|blob:|\/)/.test(u)&&
                urls.indexOf(u)<0
            ){
                urls.push(u);
            }
        }

        function path(x,s){

            if(!x)return;

            if(/^https?:|^\/\//.test(x)){
                return add(x);
            }

            try{
                add(L.TMDB.image(x,s));
            }catch(e){}

            if(/^\//.test(x)){
                add('https://image.tmdb.org/t/p/'+s+x);
            }
        }

        if(wide){
            path(c.backdrop_path,'w1280');
        }

        add(c.preview);
        add(c.img);
        add(c.poster);

        path(c.poster_path,'w500');

        function next(){

            if(i<urls.length){

                img.attr('src',urls[i++]);

            }else{

                img.remove();

                log(
                    'Нет изображения '+c.id+
                    ' · '+urls.length+' вариантов'
                );
            }
        }

        img.on('load',function(){

            img.show();

        }).on('error',next);

        next();
    }

    /* ОТКРЫТИЕ РОДНОЙ КАРТОЧКИ LAMPA */

    function full(c){

        L.Activity.push({

            component:'full',

            url:c.url||'',

            card:c,

            id:c.id,

            source:c.source||'tmdb',

            method:
                c.media_type==='tv'||c.first_air_date
                    ?'tv'
                    :'movie',

            title:name(c)
        });
    }

    function key(c){

        return (
            (c.source||'tmdb')+
            '_'+
            (c.first_air_date||c.media_type==='tv'
                ?'tv'
                :'movie')+
            '_'+c.id
        );
    }

    /* ГОРИЗОНТАЛЬНЫЕ ПОЛКИ */

    function addRow(t,a){

        if(!Array.isArray(a))return;

        var used={};

        a=a.filter(function(c){

            if(
                !c||
                !c.id||
                !name(c)||
                used[key(c)]
            ){
                return false;
            }

            return used[key(c)]=true;
        });

        if(!a.length)return;

        rows[t]=a.slice(0,32);

        log(t+' '+a.length);
    }

    /* ЗАГРУЗКА КАТАЛОГОВ */

    function load(){

        var g=++gen;

        var pending=2;

        rows={};

        pos=0;

        addRow('На экране Lampa',snap);

        ['book','like','history'].forEach(function(k,i){

            try{

                addRow(
                    ['Закладки','Нравится','История'][i],
                    L.Favorite.get({type:k})
                );

            }catch(e){

                log(k+' '+e);
            }
        });

        addRow('Каталог',L.Arrays&&L.Arrays.movies);

        function refresh(){

            var u={};

            pool=[];

            Object.keys(rows).forEach(function(t){

                rows[t].forEach(function(c){

                    if(!u[key(c)]){

                        u[key(c)]=1;

                        pool.push(c);
                    }
                });
            });

            log('Total unique cards: '+pool.length);

            if(page==='home')draw('home');
        }

        function request(url,title){

            var done=false;

            var timer=setTimeout(function(){

                end(null,'тайм-аут');

            },9000);

            function end(data,err){

                if(done||dead||g!==gen)return;

                done=true;

                clearTimeout(timer);

                pending--;

                var a=Array.isArray(data)
                    ?data
                    :data&&data.results;

                log(
                    url+' '+
                    (err||a&&a.length||'пусто')
                );

                addRow(title,a);

                if(!pending)refresh();
            }

            try{

                L.Api.list(
                    {
                        url:url,
                        source:'tmdb',
                        page:1
                    },

                    function(x){
                        end(x);
                    },

                    function(){
                        end(null,'ошибка API');
                    }
                );

            }catch(e){

                end(null,String(e));
            }
        }

        refresh();

        request(
            'movie/popular',
            'Популярные фильмы'
        );

        request(
            'tv/popular',
            'Сериалы'
        );
    }

    /* ПИКСЕЛЬНЫЙ POINTS */

    function points(){

        var n=mins+15*Object.keys(votes).length;

        Object.keys(votes).forEach(function(k){

            if(votes[k]==='yes'&&!seen[k]){
                n+=Number(rt[k])||0;
            }
        });

        var b=btn(bar,'',function(){

            L.Noty.show(
                'История ≈ '+mins+
                ' мин · оценок '+
                Object.keys(votes).length
            );

        },'score');

        el('small','',b,'POINTS');

        var canvas=el('canvas','',b)[0];

        canvas.width=32;

        canvas.height=5;

        var ctx=canvas.getContext('2d');

        ctx.fillStyle=b.css('color');

        ('00000000'+n)
            .slice(-8)
            .split('')
            .forEach(function(x,j){

                var bits=[
                    '75557',
                    '26227',
                    '71747',
                    '71717',
                    '55711',
                    '74717',
                    '74757',
                    '71111',
                    '75757',
                    '75717'
                ][x];

                for(var y=0;y<5;y++){

                    for(var z=0;z<3;z++){

                        if(bits[y]&(4>>z)){

                            ctx.fillRect(
                                j*4+z,
                                y,
                                1,
                                1
                            );
                        }
                    }
                }
            });
    }

    var bar;

    /* =====================================================
       ГЛАВНАЯ СТРАНИЦА
       ===================================================== */

    function home(){

        if(!pool.length){

            el(
                'h2',
                '',
                r,
                'Здесь появятся фильмы Lampa'
            );

            el(
                'p',
                '',
                r,
                'Загружаем каталог. Если полки пусты, проверь «Системное → Логи».'
            );

            btn(
                r,
                'Обновить',
                load,
                'primary'
            );

            return;
        }

        var h=el('section','hero86',r);

        var bg=el('div','art86',h);

        var copy=el('div','copy86',h);

        var meta=el('small','',copy);

        var title=el('h1','',copy);

        var desc=el('p','',copy);

        btn(
            copy,
            'Открыть',
            function(){
                full(pool[pos]);
            },
            'primary'
        );

        btn(copy,'Подбор',pick);

        btn(copy,'›',next);

        function show(){

            var c=pool[pos];

            bg.empty();

            art(bg,c,true);

            meta.text(

                'VHS   /   '+

                (pos+1)+

                '   ·   '+

                String(
                    c.release_date||
                    c.first_air_date||
                    ''
                ).slice(0,4)+

                (
                    Number(c.vote_average)
                        ?'   ★ '+
                            Number(c.vote_average).toFixed(1)
                        :''
                )
            );

            title.text(name(c));

            desc.text(c.overview||'');
        }

        function next(){

            pos=(pos+1)%pool.length;

            show();
        }

        show();

        clock=setInterval(function(){

            if(
                active&&
                !d.hidden&&
                !h.find('.focus,:focus').length
            ){
                next();
            }

        },12000);

        Object.keys(rows).forEach(function(t){

            el('h2','',r,t);

            var line=el('div','line86',r);

            rows[t].forEach(function(c){

                var b=btn(
                    line,
                    '',
                    function(){
                        full(c);
                    },
                    'tile86'
                );

                var box=el('div','cover86',b);

                el('span','',box,name(c));

                art(box,c,false);

                el(
                    'div',
                    'caption86',
                    b,
                    name(c)
                );
            });
        });
    }

    /* =====================================================
       ПЕРСОНАЛЬНЫЙ ПОДБОР
       ===================================================== */

    function era(c){

        var y=parseInt(
            c.release_date||c.first_air_date,
            10
        );

        return y
            ?Math.floor(y/10)*10+'s'
            :'unknown';
    }

    function weight(c){

        return (
            (p.eras[era(c)]||0)+
            (c.genre_ids||[]).reduce(function(s,k){

                return s+(p.genres[k]||0);

            },0)
        );
    }

    function pick(){

        queue=pool.filter(function(c){

            return !votes[key(c)]&&!votes[c.id];

        }).sort(function(a,b){

            return weight(b)-weight(a);
        });

        undo=[];

        draw('pick');
    }

    function discover(){

        var c=queue[0];

        var box=el('div','pick86',r);

        function vote(v){

            if(queue[0]!==c)return;

            undo.push([
                c,
                JSON.stringify(p),
                rt[key(c)]
            ]);

            queue.shift();

            votes[key(c)]=v;

            if(c.runtime){
                rt[key(c)]=c.runtime;
            }

            var a=v==='yes'?1:-.35;

            (c.genre_ids||[]).forEach(function(k){

                p.genres[k]=Math.max(
                    -6,
                    Math.min(
                        12,
                        (p.genres[k]||0)+a
                    )
                );
            });

            var k=era(c);

            p.eras[k]=Math.max(
                -4,
                Math.min(
                    8,
                    (p.eras[k]||0)+a*.7
                )
            );

            p.swipes=(p.swipes||0)+1;

            p[v+'_count']=(p[v+'_count']||0)+1;

            p.updated_at=Date.now();

            save();

            draw('pick');
        }

        if(c){

            var cover=el('div','cover86',box);

            el('span','',cover,name(c));

            art(cover,c,false);

            var x;

            cover.on('pointerdown',function(e){

                x=e.originalEvent.clientX;

                this.setPointerCapture(
                    e.originalEvent.pointerId
                );

            }).on('pointerup',function(e){

                var dx=e.originalEvent.clientX-x;

                if(Math.abs(dx)>65){

                    vote(dx>0?'yes':'no');
                }
            });

            el('h2','',box,name(c));

            btn(box,'Не моё',function(){

                vote('no');
            });

        }else{

            el(
                'h2',
                '',
                box,
                'Все карточки оценены'
            );
        }

        if(undo.length){

            btn(box,'Отмена',function(){

                var u=undo.pop();

                var k=key(u[0]);

                queue.unshift(u[0]);

                p=JSON.parse(u[1]);

                delete votes[k];

                rt[k]=u[2];

                save();

                draw('pick');
            });
        }

        if(c){

            btn(
                box,
                'Моё',
                function(){

                    vote('yes');

                },
                'primary'
            );
        }
    }

    /* =====================================================
       СИСТЕМНОЕ МЕНЮ
       ===================================================== */

    function system(){

        el(
            'h2',
            '',
            r,
            'Video Home Shelf · '+V
        );

        el(
            'p',
            '',
            r,
            '0.0.86 · Полки Lampa и отдельный подбор. 0.0.85 · Темы и POINTS.'
        );

        var a=el('textarea','',r);

        function code(){

            a.val(
                btoa(
                    unescape(
                        encodeURIComponent(
                            JSON.stringify({
                                profile:p,
                                poll:votes,
                                rt:rt,
                                v:V
                            })
                        )
                    )
                )
            );
        }

        code();

        btn(r,'Профиль',code);

        btn(r,'Логи',function(){

            a.val(logs.join('\n'));
        });

        btn(r,'Копировать',function(){

            a[0].select();

            try{

                if(d.execCommand('copy')){
                    L.Noty.show('Скопировано');
                }

            }catch(e){}
        });

        btn(r,'Импорт',function(){

            try{

                var z=JSON.parse(
                    decodeURIComponent(
                        escape(
                            atob(a.val().trim())
                        )
                    )
                );

                if(
                    !z.profile||
                    !z.profile.genres||
                    !z.profile.eras||
                    !z.poll
                ){
                    throw Error();
                }

                if(
                    !w.confirm(
                        'Заменить текущий профиль?'
                    )
                ){
                    return;
                }

                p=z.profile;

                votes=z.poll;

                rt=z.rt||{};

                save();

                draw('home');

            }catch(e){

                L.Noty.show('Проверь код профиля');
            }
        });

        btn(r,'Обновить каталог',function(){

            page='home';

            load();
        });
    }

    /* =====================================================
       ПЕРЕКЛЮЧЕНИЕ ЭКРАНОВ
       ===================================================== */

    function draw(to){

        clearInterval(clock);

        page=to;

        r.empty().attr('data-v',theme);

        r[0].scrollTop=0;

        bar=el('div','bar86',r);

        btn(
            bar,

            page==='home'
                ?[
                    'Midnight Cinema',
                    'Analog Edition',
                    'Pure OLED'
                ][themes.indexOf(theme)]
                :'‹ Главная',

            function(){

                if(page==='home'){

                    theme=themes[
                        (themes.indexOf(theme)+1)%3
                    ];

                    put('theme',theme);

                    log('Theme: '+theme);
                }

                draw('home');
            }
        );

        points();

        btn(bar,'⚙',function(){

            draw(
                page==='system'
                    ?'home'
                    :'system'
            );

        }).attr('aria-label','Системное');

        if(to==='home'){

            home();

        }else if(to==='pick'){

            discover();

        }else{

            system();
        }

        focus();
    }

    /* ЖИЗНЕННЫЙ ЦИКЛ */

    this.create=function(){

        if(!made){

            made=true;

            log('mount '+V);

            history();

            load();
        }

        return r;
    };

    this.render=function(){

        return r;
    };

    this.start=start;

    this.pause=this.stop=function(){

        active=false;
    };

    this.destroy=function(){

        dead=true;

        active=false;

        clearInterval(clock);

        r.remove();

        log('destroy '+V);
    };
}

/* =========================================================
   ЗАПУСК И ОФОРМЛЕНИЕ
   ========================================================= */

function boot(){

    L=w.Lampa;

    $=w.jQuery||w.$;

    if(
        !L||
        !L.Component||
        !$||
        !$('.menu .menu__list').length
    ){
        return setTimeout(boot,400);
    }

    L.Component.add(id,Screen);

    $('<style>').text(`

    .vh86 {
        --a: #e5c494;
        --b: #0a0c11;

        background: var(--b);
        color: white;

        height: 100%;
        overflow: auto;

        padding-bottom: 7em;
        box-sizing: border-box;

        font: inherit;
    }

    .vh86[data-v="mono"] {
        --a: white;
        --b: black;

        filter: grayscale(1);
    }

    .vh86[data-v="cartridge"] {
        --a: #ffc086;
        --b: #20150f;
    }

    .vh86[data-v="cartridge"] img {
        filter: sepia(.38);
    }

    .vh86 button {
        font: inherit;
        color: white;

        border: 0;
        border-radius: .6em;

        background: #ffffff20;

        padding: .75em 1em;
        margin: .22em;

        cursor: pointer;
    }

    .vh86 button.focus,
    .vh86 button:focus {
        outline: 2px solid var(--a);
        outline-offset: 2px;
    }

    .vh86 .primary {
        background: var(--a);
        color: #111;
        font-weight: bold;
    }

    /* ВЕРХНЯЯ ПАНЕЛЬ */

    .vh86 .bar86 {
        display: flex;
        align-items: center;

        padding: .5em 3%;

        font-size: .88em;
    }

    .vh86 .bar86 button {
        background: none;
        padding: .45em;

        color: var(--a);
    }

    .vh86 .score {
        margin-left: auto;
        text-align: left;
    }

    .vh86 small {
        letter-spacing: .18em;
        color: var(--a);

        font-size: .76em;
    }

    .vh86 canvas {
        display: block;

        width: 7em;

        image-rendering: pixelated;

        margin-top: .3em;
    }

    /* БОЛЬШАЯ КИНООБЛОЖКА */

    .vh86 .hero86 {
        position: relative;

        min-height: 46vh;

        display: flex;
        align-items: flex-end;
    }

    .vh86 .art86,
    .vh86 img,
    .vh86 .art86:after {
        position: absolute;

        inset: 0;

        width: 100%;
        height: 100%;

        object-fit: cover;

        pointer-events: none;
    }

    .vh86 .art86,
    .vh86 .cover86 {
        background:
            radial-gradient(
                ellipse at 75% 15%,
                #97694488,
                transparent 65%
            ),
            linear-gradient(
                145deg,
                #283746,
                var(--b)
            );
    }

    .vh86 .art86:after {
        content: '';

        background:
            linear-gradient(
                0deg,
                var(--b),
                transparent 90%
            ),
            linear-gradient(
                90deg,
                #0009,
                transparent
            );
    }

    .vh86 .copy86 {
        position: relative;

        padding: 3% 5%;

        max-width: 38em;

        text-shadow: 0 2px 12px #000;
    }

    .vh86 h1 {
        font-size: clamp(28px,4vw,70px);

        font-weight: 800;

        line-height: 1.04;

        margin: .25em 0;

        letter-spacing: -.04em;
    }

    .vh86 p {
        line-height: 1.4;

        margin: 1em 4%;

        opacity: .85;
    }

    .vh86 .copy86 p {
        display: -webkit-box;

        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;

        overflow: hidden;

        margin: .7em 0;

        font-size: .92em;
    }

    /* ПОЛКИ */

    .vh86 h2 {
        margin: 1em 4% .45em;

        font-size: 1.25em;
    }

    .vh86 .line86 {
        display: flex;

        overflow-x: auto;

        padding: .45em 4%;

        scrollbar-width: none;
    }

    .vh86 .tile86 {
        flex: 0 0 13vw;

        padding: 0;

        background: none;

        margin: 0 .7em 0 0;

        min-width: 0;

        text-align: left;
    }

    .vh86 .cover86 {
        position: relative;

        border-radius: .55em;

        overflow: hidden;

        aspect-ratio: 2/3;

        display: flex;

        align-items: center;

        justify-content: center;

        text-align: center;

        touch-action: pan-y;
    }

    .vh86 .caption86 {
        white-space: nowrap;

        overflow: hidden;

        text-overflow: ellipsis;

        font-size: .85em;

        margin-top: .45em;
    }

    /* ПОДБОР */

    .vh86 .pick86 {
        text-align: center;
    }

    .vh86 .pick86 .cover86 {
        width: min(60vw,33vh);

        margin: auto;
    }

    /* СИСТЕМНОЕ */

    .vh86 textarea {
        display: block;

        width: 92%;

        margin: 1em auto;

        height: 34vh;

        background: #ffffff12;

        color: white;

        padding: 1em;

        box-sizing: border-box;
    }

    /* МОБИЛЬНАЯ ВЕРСИЯ */

    @media(max-width:700px){

        .vh86 .tile86 {
            flex-basis: 31vw;
        }

        .vh86 .hero86 {
            min-height: 49vh;
        }

        .vh86 .bar86 {
            font-size: 13px;
        }

        .vh86 .copy86 {
            padding-bottom: 1em;
        }
    }

    `).appendTo('head');

    /* РОДНОЕ МЕНЮ LAMPA */

    $('<li class="menu__item selector">'+
        '<div class="menu__ico">▣</div>'+
        '<div class="menu__text">V.H.S.</div>'+
    '</li>')

    .on('hover:enter click',open)

    .appendTo(
        $('.menu .menu__list').first()
    );

    log('Component registered: '+id);

    log('Menu registered');

    log(
        'Lampa.Api: '+
        Object.keys(L.Api||{}).join(', ')
    );

    log(
        'Lampa.Favorite: '+
        Object.keys(L.Favorite||{}).join(', ')
    );

    log(
        'Lampa.TMDB: '+
        Object.keys(L.TMDB||{}).join(', ')
    );
}

w.VHS_CORE={
    ver:V,
    open:open,
    componentId:id
};

boot();

})(window,document);
