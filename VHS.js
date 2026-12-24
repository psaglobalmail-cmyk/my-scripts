/* VHS 0.0.90 — POINTS, названия, касания. 0.0.89 — кассета, фокус, старые WebView. 0.0.88 — темы и главная. 0.0.87 — витрина и жанры. 0.0.86 — полки Lampa.
   0.0.85 — темы, POINTS, профиль. */
(function(w,d){
'use strict';
var V='0.0.90',id='vhs_home',L,$,lock=0,logs=[],snap=[],nav={};
if(w.VHS_CORE&&w.VHS_CORE.ver===V)return;
function log(s){logs.push(new Date().toLocaleTimeString()+' '+s);if(logs.length>150)logs.shift()}
function get(k,f){try{var v=L.Storage.get('vhs_v0084_'+k,f);return v===0?0:v||f}catch(e){return f}}
function put(k,v){L.Storage.set('vhs_v0084_'+k,v)}
function ru(t){return /[а-яё]/i.test(t)}
function name(c){
 var names=[c.vhsRu,c.title_ru,c.name_ru,c.nameRu,c.ru_title,c.title,c.name,c.original_title,c.original_name].filter(function(t){return typeof t==='string'&&t.trim()});
 return names.filter(ru)[0]||names[0]||'';
}
function capture(){
 var a=[];nav={};
 $('.card').each(function(){
 var c=this.card_data||$(this).data('card')||$(this).data('object');
 var i=this.querySelector('img');
 if(c&&/^surs_/.test(c.id)){nav[c.id]=this;return}
 if(c&&c.id&&name(c))a.push(Object.assign({},c,{vhsRu:$(this).find('.card__title').first().text().trim(),preview:i&&(i.currentSrc||i.src)}));
 });
 if(a.length)snap=a;
}
function enabled(){return String(get('home','off'))==='on'}
function homeTarget(a){return a&&(a.component==='main'||a.component==='surs'||a.component==='surs_main')&&!a.url&&!a.id&&!a.query}
function installHome(){
 var A=L.Activity;
 ['push','replace'].forEach(function(k){
 var original=A[k];if(typeof original!=='function')return;
 A[k]=function(a){
 if(homeTarget(a)&&enabled()){
 log('Home '+k+' '+a.component);
 arguments[0]=Object.assign({},a,{component:id,title:'Video Home Shelf',url:'',page:1});
 }
 return original.apply(this,arguments);
 };
 });
 function current(){
 if(!enabled()||!A.active||Date.now()<lock)return;
 try{var a=A.active();if(homeTarget(a)){
 capture();
 if(typeof A.replace==='function'){lock=Date.now()+800;A.replace({component:id,title:'Video Home Shelf',url:'',page:1})}
 else open();
 }}catch(e){log('Home: '+e)}
 }
 if(L.Listener&&L.Listener.follow)L.Listener.follow('app',function(e){if(e.type==='ready')setTimeout(current,200)});
 setTimeout(current,450);
}
function open(){
 if(Date.now()<lock)return;
 lock=Date.now()+800;
 capture();
 L.Activity.push({component:id,title:'Video Home Shelf',url:'',page:1});
}
function Screen(){
 var self=this,r=$('<div class="vh90"></div>'),made=false,dead=false,active=false;
 var theme=get('theme','cassette'),themes=['cassette','cartridge','mono'];
 var p=get('profile',{id:'vhs_'+Date.now(),schema:1,genres:{},eras:{}}),votes=get('poll',{}),rt=get('rt',{});
 var rows={},pool=[],queue=[],undo=[],pos=0,page='home',last,clock,gen=0,mins=0,seen={};
 function save(){put('profile',p);put('poll',votes);put('rt',rt)}
 function history(){
 Object.keys(localStorage).forEach(function(k){
 if(!/timecode|file_view|history|viewed|watched|times|last_time/i.test(k))return;
 try{var a=JSON.parse(localStorage.getItem(k));
 Object.keys(a).forEach(function(n){
 var x=a[n],t=+x.duration;
 if(!seen[n]&&t>0&&(x.percent>=85||(x.time||x.position||x.last_time)/t>=.85)){
 seen[n]=1;mins+=Math.round(t/60)}
 })}catch(e){}
 });
 }
 function el(tag,cl,parent,text){
 var a=$('<'+tag+'>').addClass(cl).appendTo(parent);
 if(text!=null)a.text(text);return a;
 }
 function btn(parent,t,fn,cl){
 var b=el('button','selector '+(cl||''),parent,t),stamp=0;
 b.on('click hover:enter',function(e){
 e.stopPropagation();if(Date.now()-stamp<260)return;stamp=Date.now();fn();
 }).on('hover:focus',function(){last=this;this.scrollIntoView({block:'nearest',inline:'nearest'})});
 return b;
 }
 function focus(){
 if(!active||!L.Controller||!L.Controller.collectionSet||!L.Controller.collectionFocus)return;
 L.Controller.collectionSet(r);
 L.Controller.collectionFocus(last&&r[0].contains(last)?last:(page==='system'&&r.find('button').toArray().filter(function(b){return /VHS вместо главной/.test(b.textContent)&&last&&/VHS вместо главной/.test(last.textContent)})[0])||r.find('.primary')[0]||r.find('button')[0],r);
 }
 function back(){if(page==='home'&&!section)L.Activity.backward();else{section='';draw('home')}}
 function start(){
 active=true;
 if(!L.Controller)return;
 L.Controller.add('content',{
 toggle:focus,back:back,
 left:function(){if(!w.Navigator.move('left'))L.Controller.toggle('menu')},
 right:function(){w.Navigator.move('right')},
 up:function(){if(!w.Navigator.move('up'))L.Controller.toggle('head')},
 down:function(){w.Navigator.move('down')}
 });
 L.Controller.toggle('content');
 }
 function art(box,c,wide){
 var urls=[],img=el('img','',box).attr('loading',wide?'eager':'lazy').hide(),i=0;
 function add(u){if(typeof u==='string'&&/^(https?:|blob:|\/)/.test(u)&&urls.indexOf(u)<0)urls.push(u)}
 function path(x,s){
 if(!x)return;
 if(/^https?:|^\/\//.test(x))return add(x);
 try{add(L.TMDB.image(x,s))}catch(e){}
 if(/^\//.test(x))add('https://image.tmdb.org/t/p/'+s+x);
 }
 if(wide)path(c.backdrop_path,'w1280');
 add(c.preview);add(c.img);add(c.poster);path(c.poster_path,'w500');
 function next(){
 if(i<urls.length)img.attr('src',urls[i++]);
 else{img.remove();log('Нет изображения '+c.id+' · '+urls.length+' вариантов')}
 }
 img.on('load',function(){img.show()}).on('error',next);next();
 }
 var openedAt=0,openedKey='';
 function full(c){
 if(openedKey===key(c)&&Date.now()-openedAt<450)return;
 openedKey=key(c);openedAt=Date.now();
 L.Activity.push({component:'full',url:c.url||'',card:c,id:c.id,
 source:c.source||'tmdb',method:c.media_type==='tv'||c.first_air_date?'tv':'movie',title:name(c)});
 }
 function key(c){return (c.source||'tmdb')+'_'+(c.first_air_date||c.media_type==='tv'?'tv':'movie')+'_'+c.id}
 function addRow(t,a){
 if(!Array.isArray(a))return;
 var used={};
 a=a.filter(function(c){if(!c||!c.id||/^surs_/i.test(c.id)||!name(c)||used[key(c)])return false;return used[key(c)]=true});
 if(!a.length)return;
 rows[t]=a.slice(0,60);log(t+' '+a.length);
 }
 function load(){
 var g=++gen,pending=5;
 rows={};pos=0;
 addRow('На экране Lampa',snap);
 ['book','like','history'].forEach(function(k,i){
 try{addRow(['Закладки','Нравится','История'][i],L.Favorite.get({type:k}))}catch(e){log(k+' '+e)}
 });
 addRow('Каталог',L.Arrays&&L.Arrays.movies);
 function refresh(){
 var u={},local={};pool=[];
 Object.keys(rows).forEach(function(t){rows[t].forEach(function(c){var n=name(c);if(ru(n))local[key(c)]=n})});
 Object.keys(rows).forEach(function(t){rows[t]=rows[t].map(function(c){
 var n=local[key(c)];if(!n)return c;
 var a=Object.assign({},c,{vhsRu:n});a[c.first_air_date||c.media_type==='tv'?'name':'title']=n;return a;
 })});
 Object.keys(rows).forEach(function(t){rows[t].forEach(function(c){
 if(!u[key(c)]){u[key(c)]=1;pool.push(c)}
 })});
 if(page==='home'&&!section&&(!r.find('.hero86').length||(!r[0].scrollTop&&!r.find('.tile86.focus,.quick .focus').length)))draw('home');
 }
 function request(url,title){
 var done=false,timer=setTimeout(function(){end(null,'тайм-аут')},9000);
 function end(data,err){
 if(done||dead||g!==gen)return;done=true;clearTimeout(timer);pending--;
 var a=Array.isArray(data)?data:data&&data.results;
 log(url+' '+(err||a&&a.length||'пусто'));
 addRow(title,a);
 if(!pending||(!pool.length&&a&&a.length))refresh();
 }
 try{L.Api.list({url:url,source:'tmdb',page:1,language:'ru-RU'},function(x){end(x)},function(){end(null,'ошибка API')})}
 catch(e){end(null,String(e))}
 }
 refresh();request('movie/popular','Популярные фильмы');request('tv/popular','Сериалы');
 request('movie/upcoming','Скоро');request('movie/now_playing','В прокате');request('movie/top_rated','Классика');
 }
 function points(parent){
 var n=mins+15*Object.keys(votes).length;
 Object.keys(votes).forEach(function(k){if(votes[k]==='yes'&&!seen[k])n+=Number(rt[k])||0});
 if(!parent){el('p','',r,'POINTS · '+n+'   /   История ≈ '+mins+' мин · оценок '+Object.keys(votes).length);return}
 var b=btn(parent,'',function(){draw('system')},'score').attr('aria-label','Системное').attr('title','Настройки VHS · '+V);
 el('small','',b,'POINTS');
 var canvas=el('canvas','',b)[0];canvas.width=32;canvas.height=5;
 var ctx=canvas.getContext('2d');ctx.fillStyle=b.css('color');
 ('00000000'+n).slice(-8).split('').forEach(function(x,j){
 var bits=['75557','26227','71747','71717','55711','74717','74757','71111','75757','75717'][x];
 for(var y=0;y<5;y++)for(var z=0;z<3;z++)if(bits[y]&(4>>z))ctx.fillRect(j*4+z,y,1,1);
 });
 }
 var bar,section='',delay=+get('delay',25);
 var genres={28:'Боевики',12:'Приключения',16:'Анимация',35:'Комедии',80:'Криминал',99:'Документальное',18:'Драмы',10751:'Семейное',14:'Фэнтези',36:'История кино',27:'Ужасы',10402:'Музыка',9648:'Детективы',10749:'Мелодрамы',878:'Фантастика',53:'Триллеры',10752:'Военные',37:'Вестерны',10765:'Фантастика и фэнтези'};
 function list(t){return rows[t]||[]}
 function mix(groups){
 var a=[],u={};
 for(var i=0;i<60;i++)groups.forEach(function(g){var c=g[i];if(c&&!u[key(c)]){u[key(c)]=1;a.push(c)}});
 return a;
 }
 function shelves(){
 var used={},count=0;
 function row(t,a){
 if(count>=5)return;
 var cards=a.filter(function(c){return !used[key(c)]}).slice(0,12);
 if(!cards.length)return;
 count++;
 el('h2','',r,t);var line=el('div','line86',r);
 cards.forEach(function(c){
 used[key(c)]=1;
 var b=btn(line,'',function(){full(c)},'tile86');
 var box=el('div','cover86',b);el('span','',box,name(c));art(box,c,false);
 el('div','caption86',b,name(c));
 });
 }
 if(section){var a=list(section);if(!a.length)el('p','',r,'Раздел пуст');for(var i=0;i<a.length;i+=12)row(section,a.slice(i,i+12));return}
 var watched={};list('История').forEach(function(c){watched[key(c)]=1});
 var live=mix([list('В прокате'),list('Популярные фильмы'),list('Сериалы')]);
 var ok=pool.filter(function(c){return !watched[key(c)]&&(votes[key(c)]||votes[c.id])!=='no'});
 var ranked=ok.slice().sort(function(a,b){return weight(b)-weight(a)});
 row(p.swipes?'Для тебя':'Для тебя · первый выбор',ranked.slice(0,Math.min(10,Math.ceil(ok.length/3))));
 row('Сейчас смотрят и новинки',live.filter(function(c){return (votes[key(c)]||votes[c.id])!=='no'}));
 Object.keys(genres).sort(function(a,b){return (p.genres[b]||0)-(p.genres[a]||0)}).forEach(function(k){
 if(p.genres[k]>0)row(genres[k],ranked.filter(function(c){return (c.genre_ids||[]).indexOf(+k)>=0}));
 });
 }
 function shortcuts(){
 var strip=el('div','line86 quick',r);
 [['main','⌂ Главная'],['bookmarks','▱ Закладки','Закладки'],['history','◷ История','История'],['new_year','❄ Каникулы'],['new','✦ Новинки','В прокате'],['rus','RU'],['kids','☀ Детское'],['like','♡ Нравится','Нравится']].forEach(function(a){
 var node=nav['surs_'+a[0]];
 if(!node&&!a[2]&&a[0]!=='main')return;
 btn(strip,a[1],function(){
 if(a[0]==='main'||a[2]){section=a[2]||'';draw('home')}
 else $(node).trigger('hover:enter');
 });
 });
 }
 function home(){
 if(!pool.length){points(r);
 el('h2','',r,'Здесь появятся фильмы Lampa');
 el('p','',r,'Загружаем каталог. Если полки пусты, проверь «Системное → Логи».');
 btn(r,'Обновить',load,'primary');return;
 }
 if(section){points(r);shortcuts();shelves();return}
 var today=new Date().toISOString().slice(0,10);
 var deck=mix([list('В прокате'),list('Скоро').filter(function(c){return c.release_date>today}),list('Классика').filter(function(c){return +String(c.release_date).slice(0,4)<2010}),list('Популярные фильмы'),list('Сериалы')]).filter(function(c){return c.backdrop_path});
 if(!deck.length)deck=pool.filter(function(c){return c.backdrop_path||c.poster_path||c.preview||c.img});
 if(!deck.length)deck=pool;
 var localized=deck.filter(function(c){return ru(name(c))});
 if(localized.length)deck=localized;
 log('Hero '+deck.length+' / '+deck[0].id);
 pos%=deck.length;
 var h=el('section','hero86',r),bg=el('div','art86',h),copy=el('div','copy86',h);
 points(h);
 h.on('click',function(e){if(!$(e.target).closest('button').length)full(deck[pos])});
 var meta=el('small','',copy),title=el('h1','',copy),desc=el('p','',copy);
 btn(copy,'Открыть',function(){full(deck[pos])},'primary');
 btn(copy,'Подбор',pick);
 btn(copy,'‹',function(){step(-1)});btn(copy,'›',function(){step(1)});
 function show(){
 var c=deck[pos],date=c.release_date||c.first_air_date||'';
 bg.empty();art(bg,c,true);
 meta.text((date>today?'СКОРО':date&&+date.slice(0,4)<2010?'КЛАССИКА':'ВЫБОР VHS')+'   ·   '+date.slice(0,4)+(Number(c.vote_average)?'   ★ '+Number(c.vote_average).toFixed(1):''));
 title.text(name(c));desc.text(c.overview||'');
 }
 function step(n){pos=(pos+n+deck.length)%deck.length;show();reset()}
 function reset(){clearInterval(clock);if(delay&&deck.length>1)clock=setInterval(function(){if(active&&!d.hidden&&r[0].scrollTop<50&&!h.find('button:not(.primary).focus,button:not(.primary):focus').length)step(1)},delay*1000)}
 show();reset();shortcuts();shelves();
 }
 function era(c){return parseInt(c.release_date||c.first_air_date,10)?Math.floor(parseInt(c.release_date||c.first_air_date,10)/10)*10+'s':'unknown'}
 function weight(c){return (p.eras[era(c)]||0)+(c.genre_ids||[]).reduce(function(s,k){return s+(p.genres[k]||0)},0)}
 function pick(){
 queue=pool.filter(function(c){return !votes[key(c)]&&!votes[c.id]}).sort(function(a,b){return weight(b)-weight(a)});
 undo=[];draw('pick');
 }
 function discover(){
 var c=queue[0],box=el('div','pick86',r);
 function vote(v){
 if(queue[0]!==c)return;
 undo.push([c,JSON.stringify(p),rt[key(c)]]);
 queue.shift();votes[key(c)]=v;if(c.runtime)rt[key(c)]=c.runtime;
 var a=v==='yes'?1:-.35;
 (c.genre_ids||[]).forEach(function(k){p.genres[k]=Math.max(-6,Math.min(12,(p.genres[k]||0)+a))});
 var k=era(c);p.eras[k]=Math.max(-4,Math.min(8,(p.eras[k]||0)+a*.7));
 p.swipes=(p.swipes||0)+1;p[v+'_count']=(p[v+'_count']||0)+1;p.updated_at=Date.now();
 save();draw('pick');
 }
 if(c){
 var cover=el('div','cover86',box);el('span','',cover,name(c));art(cover,c,false);
 var touch=null,skip=0;
 cover.on('pointerdown',function(e){
 var q=e.originalEvent;touch=[q.clientX,q.clientY,q.pointerId];
 if(this.setPointerCapture)try{this.setPointerCapture(q.pointerId)}catch(err){}
 }).on('pointercancel',function(){touch=null;skip=Date.now()+500})
 .on('pointerup',function(e){
 var q=e.originalEvent;if(!touch||touch[2]!==q.pointerId)return;
 var dx=q.clientX-touch[0],dy=q.clientY-touch[1];touch=null;
 skip=Date.now()+500;
 if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy))vote(dx>0?'yes':'no');
 else if(Math.abs(dx)<12&&Math.abs(dy)<12)full(c);
 }).on('click',function(){if(Date.now()>skip)full(c)});
 el('h2','',box,name(c));btn(box,'Не моё',function(){vote('no')});
 }else el('h2','',box,'Все карточки оценены');
 if(undo.length)btn(box,'Отмена',function(){
 var u=undo.pop(),k=key(u[0]);queue.unshift(u[0]);p=JSON.parse(u[1]);delete votes[k];rt[k]=u[2];save();draw('pick');
 });
 if(c)btn(box,'Моё',function(){vote('yes')},'primary');
 }
 function system(){
 el('h2','',r,'Video Home Shelf · '+V);
 el('h2','',r,'Оформление');
 var pane=el('div','options88',r);
 themes.forEach(function(k,i){
 var b=btn(pane,(theme===k?'✓ ':'')+['Midnight Cinema','Analog Edition','Pure OLED'][i],function(){
 theme=k;put('theme',k);log('Theme '+k);draw('system');
 },theme===k?'primary':'');
 });
 el('h2','',r,'Главная Lampa');
 var opt=el('div','options88',r);
 btn(opt,enabled()?'✓ VHS вместо главной · Вкл':'VHS вместо главной · Выкл',function(){
 var on=!enabled();put('home',on?'on':'off');log('Home '+enabled());draw('system');
 if(L.Noty)L.Noty.show(enabled()?'VHS включена. Перезапусти Lampa для проверки':'Обычная главная после перезапуска');
 });
 el('p','',r,'Меняет открытие стандартной главной в этом приложении. После переключения перезапусти Lampa.');
 el('p','',r,'0.0.90 · POINTS и касания. 0.0.89 · Кассета, полки, фокус. 0.0.88 · Оформление и выбор главной. 0.0.87 · Новая витрина. 0.0.86 · Полки Lampa. 0.0.85 · Темы и POINTS.');
 points();
 btn(r,'Смена обложки · '+(delay?delay+' с':'вручную'),function(){var opts=[15,25,40,60,0];delay=opts[(opts.indexOf(delay)+1)%5];put('delay',String(delay));draw('system')});
 var a=el('textarea','',r);
 function code(){a.val(btoa(unescape(encodeURIComponent(JSON.stringify({profile:p,poll:votes,rt:rt,v:V})))))}
 code();btn(r,'Профиль',code);
 btn(r,'Логи',function(){a.val(logs.join('\n'))});
 btn(r,'Копировать',function(){a[0].select();try{if(d.execCommand('copy'))L.Noty.show('Скопировано')}catch(e){}});
 btn(r,'Импорт',function(){
 try{var z=JSON.parse(decodeURIComponent(escape(atob(a.val().trim()))));
 if(!z.profile||!z.profile.genres||!z.profile.eras||!z.poll)throw Error();
 if(!w.confirm('Заменить текущий профиль?'))return;
 p=z.profile;votes=z.poll;rt=z.rt||{};save();draw('home');
 }catch(e){L.Noty.show('Проверь код профиля')}
 });
 btn(r,'Обновить каталог',function(){page='home';load()});
 }
 function draw(to){
 clearInterval(clock);page=to;r.empty().attr('data-v',theme);r[0].scrollTop=0;
 if(page!=='home'||section)btn(r,'‹ Главная',function(){section='';draw('home')});
 if(to==='home')home();else if(to==='pick')discover();else system();
 focus();
 }
 this.create=function(){if(!made){made=true;log('mount '+V);history();log('History '+mins+' min');load()}return r};
 this.render=function(){return r};
 this.start=start;this.pause=this.stop=function(){active=false};
 this.destroy=function(){dead=true;active=false;clearInterval(clock);r.remove()};
}
function boot(){
 L=w.Lampa;$=w.jQuery||w.$;
 if(!L||!L.Component||!L.Activity||!L.Storage||!$)return setTimeout(boot,400);
 L.Component.add(id,Screen);log('Registered '+V);installHome();
 $('<style>').text(`
.vh90{--a:#e5c494;--b:#0a0c11;background:var(--b);color:white;height:100%;overflow:auto;padding-bottom:7em;box-sizing:border-box;font:inherit}
.vh90[data-v=mono]{--a:white;--b:black;filter:grayscale(1)}
.vh90[data-v=cartridge]{--a:#ffc086;--b:#20150f}
.vh90[data-v=cartridge] img{filter:sepia(.38)}
.vh90 button{font:inherit;color:white;border:0;border-radius:.6em;background:#ffffff20;padding:.75em 1em;margin:.22em;cursor:pointer}
.vh90 button.focus,.vh90 button:focus{outline:2px solid var(--a);outline-offset:2px}
.vh90 .primary{background:var(--a);color:#111;font-weight:bold}
.vh90 small{letter-spacing:.18em;color:var(--a);font-size:.76em}
.vh90 canvas{display:block;width:7em;image-rendering:pixelated;margin-top:.3em}
.vh90{position:relative}
.vh90 button.score{position:absolute;z-index:3;right:3%;top:.55em;background:transparent!important;color:var(--a);border:none;box-shadow:none;padding:.55em;text-align:left;font-size:.88em;text-shadow:0 1px 5px #000;filter:drop-shadow(0 1px 3px #000)}
.vh90 .hero86 .copy86{padding-top:4.7em}
.vh90 .hero86,.vh90 .cover86{cursor:pointer}
.vh90 .hero86{position:relative;min-height:46vh;display:flex;align-items:flex-end}
.vh90 .art86,.vh90 img,.vh90 .art86:after{position:absolute;top:0;left:0;right:0;bottom:0;width:100%;height:100%;object-fit:cover;pointer-events:none}
.vh90 .art86,.vh90 .cover86{background:radial-gradient(ellipse at 75% 15%,#97694488,transparent 65%),linear-gradient(145deg,#283746,var(--b))}
.vh90 .art86:after{content:'';background:linear-gradient(0deg,var(--b),transparent 90%),linear-gradient(90deg,#0009,transparent)}
.vh90 .copy86{position:relative;padding:3% 5%;max-width:38em;text-shadow:0 2px 12px #000}
.vh90 h1{font-size:clamp(28px,4vw,70px);font-weight:800;line-height:1.04;margin:.25em 0;letter-spacing:-.04em}
.vh90 p{line-height:1.4;margin:1em 4%;opacity:.85}
.vh90 .copy86 p{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin:.7em 0;font-size:.92em}
.vh90 h2{margin:1em 4% .45em;font-size:1.25em}
.vh90 .line86{display:flex;overflow-x:auto;padding:.45em 4%;scrollbar-width:none}
.vh90 .tile86{flex:0 0 13vw;padding:0;background:none;margin:0 .7em 0 0;min-width:0;text-align:left}
.vh90 .cover86{position:relative;border-radius:.55em;overflow:hidden;display:block;height:0;padding-top:150%;box-sizing:content-box;align-items:center;justify-content:center;text-align:center;touch-action:pan-y}
.vh90 .cover86>span{position:absolute;top:44%;left:0;width:100%}.vh90 .caption86{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:.85em;margin-top:.45em}
.vh90 .pick86{text-align:center}
.vh90 .pick86 .cover86{width:60vw;max-width:33vh;margin:auto;padding-top:0;height:90vw;max-height:49.5vh}
.vh90 textarea{display:block;width:92%;margin:1em auto;height:34vh;background:#ffffff12;color:white;padding:1em;box-sizing:border-box}
.vh90 .quick button{white-space:nowrap;flex-shrink:0;font-size:.88em;border-radius:2em}
.vh90 .quick{padding-top:1em}
.vh90 .art86 img{animation:vhFade .55s ease}
@keyframes vhFade{from{opacity:0}to{opacity:1}}
.vh90 .options88{padding:0 4%;display:flex;flex-wrap:wrap;gap:.3em}.vh90 .options88 button{margin:.25em 0}
@media(max-width:700px){.vh90 .tile86{flex-basis:31vw}.vh90 .hero86{min-height:49vh}.vh90 .copy86{padding-bottom:1em}}
`).appendTo('head');
 var cassette='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="100%" height="100%" aria-hidden="true" focusable="false" style="display:block;width:1.55em;height:1.55em;max-width:100%;max-height:100%;margin:auto;color:inherit;pointer-events:none"><g fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="6" width="28.4" height="20" rx="2.5"/><rect x="5.2" y="9.5" width="21.6" height="9.4" rx="4.7" fill="currentColor" fill-opacity=".09" stroke-width="1.35"/><circle cx="10" cy="14.2" r="2.05"/><circle cx="22" cy="14.2" r="2.05"/><path d="M14.7 14.2h2.6M6.5 25.7l1.9-4h15.2l1.9 4" stroke-width="1.6"/></g></svg>';
 function menu(){
 var list=$('.menu .menu__list').first();
 if(!list.length)return;
 var item=list.children('[data-vhs-menu]').first();
 if(!item.length){
 item=$('<li class="menu__item selector" data-vhs-menu="home"><div class="menu__ico"></div><div class="menu__text">V.H.S.</div></li>');
 item.appendTo(list);
 }
 var box=item.children('.menu__ico');
 if(!box.children('svg').length)box.html(cassette);
 item.off('.vhsHome').on('hover:enter.vhsHome click.vhsHome',open);
 }
 menu();
 if(w.MutationObserver){
 var scheduled=false;
 new MutationObserver(function(events){
 if(scheduled)return;
 var changed=events.some(function(ev){
 return $(ev.target).is('.menu__list,[data-vhs-menu], [data-vhs-menu] .menu__ico')||Array.prototype.some.call(ev.addedNodes,function(n){return n.nodeType===1&&(n.matches('.menu,.menu__list')||n.querySelector('.menu__list'))});
 });
 if(changed){scheduled=true;setTimeout(function(){scheduled=false;menu()},50)}
 }).observe(d.body||d.documentElement,{childList:true,subtree:true});
 }else setInterval(menu,3000);

}
w.VHS_CORE={ver:V,open:open,componentId:id};boot();
})(window,document);
