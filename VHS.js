/* VHS 0.0.94 — общая лента, связи и пагинация. 0.0.93 — профили, каскад, рекомендации. 0.0.92 — цвет названия по постеру. 0.0.91 — навигация Lampa и настройка вкуса. 0.0.90 — POINTS, названия, касания. 0.0.89 — кассета, фокус, старые WebView. 0.0.88 — темы и главная. 0.0.87 — витрина и жанры. 0.0.86 — полки Lampa.
   0.0.85 — темы, POINTS, профиль. */
(function(w,d){
'use strict';
var V='0.0.94',id='vhs_home',L,$,lock=0,logs=[],snap=[],nav={};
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
 var self=this,r=$('<div class="vh94"></div>'),made=false,dead=false,active=false;
 var theme=get('theme','cassette'),themes=['cassette','cartridge','mono'];
 var related={},tried={},gallery={},lastLoad=0;
 var p=get('profile',{id:'vhs_'+Date.now(),schema:1,genres:{},eras:{}}),votes=get('poll',{}),rt=get('rt',{}),sharedHistory=get('historyOpt','on')==='on';
 if(!get('merged94',false)){
 ['mom','family'].forEach(function(prefix){
 var old=get(prefix+'_profile',{}),poll=get(prefix+'_poll',{}),times=get(prefix+'_rt',{});
 Object.keys(poll).forEach(function(k){if(!votes[k]&&/^(yes|no)$/.test(poll[k])){votes[k]=poll[k];if(times[k])rt[k]=times[k]}});
 ['genres','eras'].forEach(function(field){Object.keys(old[field]||{}).forEach(function(k){
 if(/^\d+s?$/.test(k))p[field][k]=Math.max(-6,Math.min(12,(p[field][k]||0)+Number(old[field][k]||0)));
 })});
 p.films=(p.films||[]).concat(old.films||[]).slice(0,90);
 });
 p.swipes=Object.keys(votes).length;p.yes_count=Object.keys(votes).filter(function(k){return votes[k]==='yes'}).length;p.no_count=p.swipes-p.yes_count;
 save();put('merged94','done');
 }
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
 function back(){if(page==='home')L.Activity.backward();else{var taste=page==='pick';section='';draw('home');if(taste){enrich();last=r.find('.taste91 button')[0];if(last){last.scrollIntoView({block:'center'});focus()}}}}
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
 var colors=Object.create(null),colorKeys=[],cancelColor=null;
 function dominant(data){
 var bins={},win=null;
 for(var i=0;i<data.length;i+=4){
 if(data[i+3]<128)continue;
 var r=data[i],g=data[i+1],b=data[i+2];
 var k=(r>>5)*64+(g>>5)*8+(b>>5);
 var a=bins[k]||(bins[k]=[0,0,0,0]);
 a[0]++;a[1]+=r;a[2]+=g;a[3]+=b;
 if(!win||a[0]>win[0])win=a;
 }
 return win&&win.slice(1).map(function(x){return Math.round(x/win[0])});
 }
 function luminance(rgb){
 return rgb.reduce(function(sum,x,i){
 var n=x/255;return sum+[.2126,.7152,.0722][i]*(n<=.04045?n/12.92:Math.pow((n+.055)/1.055,2.4));
 },0);
 }
 function readable(rgb){
 var out=rgb.slice();
 for(var i=1;i<=32&&luminance(out)<.32;i++){
 out=rgb.map(function(v){return Math.round(v+(255-v)*i/32)});
 }
 return 'rgb('+out.join(',')+')';
 }
 function tint(title,c){
 if(cancelColor)cancelColor();
 function apply(t){
 title.css('color',t);
 var h=title.closest('.hero86');h[0].style.setProperty('--tone',t);
 var cv=h.find('.score canvas')[0];if(cv){var ctx=cv.getContext('2d');ctx.globalCompositeOperation='source-in';ctx.fillStyle=t;ctx.fillRect(0,0,32,5);ctx.globalCompositeOperation='source-over'}
 }
 apply('#fff');
 if(theme==='mono'||get('posterTint','on')==='off')return;
 var urls=[],img=null,timer,stopped=false;
 function add(u){if(typeof u==='string'&&/^(https?:|blob:|\/)/i.test(u)&&urls.indexOf(u)<0)urls.push(u)}
 function path(x,size){
 if(!x)return;
 if(/^https?:|^\/\//i.test(x))return add(x);
 try{add(L.TMDB.image(x,size))}catch(e){}
 if(/^\//.test(x))add('https://image.tmdb.org/t/p/'+size+x);
 }
 path(c.poster_path,'w185');add(c.poster);add(c.preview);add(c.img);
 path(c.backdrop_path,'w300');
 var cacheKey=key(c)+'|'+urls[0];
 function release(){clearTimeout(timer);if(img)img.onload=img.onerror=null}
 cancelColor=function(){stopped=true;release()};
 if(colors[cacheKey]){apply(colors[cacheKey]);return}
 function next(){
 release();
 if(stopped||dead)return;
 if(!urls.length){log('Цвет недоступен: '+c.id);return}
 img=new Image();img.crossOrigin='anonymous';
 img.onerror=next;
 img.onload=function(){
 if(stopped||dead||this!==img)return;
 release();
 try{
 var canvas=d.createElement('canvas');canvas.width=48;canvas.height=64;
 var ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,48,64);
 var tone=dominant(ctx.getImageData(0,0,48,64).data);
 if(!tone)return next();
 var paint=readable(tone);
 colors[cacheKey]=paint;colorKeys.push(cacheKey);
 if(colorKeys.length>100)delete colors[colorKeys.shift()];
 apply(paint);
 }catch(e){next()}
 };
 timer=setTimeout(next,2200);img.src=urls.shift();
 }
 timer=setTimeout(next,120);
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
 lastLoad=Date.now();var g=++gen,pending=5;tried={};related={};
 rows={};pos=0;
 if(sharedHistory)addRow('На экране Lampa',snap);
 (sharedHistory?['book','like','history']:[]).forEach(function(k,i){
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
 if(!pending||(!pool.length&&a&&a.length))refresh();if(!pending)enrich();
 }
 try{L.Api.list({url:url,source:'tmdb',page:1,language:'ru-RU'},function(x){end(x)},function(){end(null,'ошибка API')})}
 catch(e){end(null,String(e))}
 }
 refresh();request('movie/popular','Популярные фильмы');request('tv/popular','Сериалы');
 request('movie/upcoming','Скоро');request('movie/now_playing','В прокате');request('movie/top_rated','Классика');
 }
 function points(parent){
 var n=(sharedHistory?mins:0)+15*Object.keys(votes).length;
 Object.keys(votes).forEach(function(k){if(votes[k]==='yes'&&!seen[k])n+=Number(rt[k])||0});
 if(!parent){el('p','',r,'POINTS · '+n+'   /   История ≈ '+(sharedHistory?mins:0)+' мин · оценок '+Object.keys(votes).length);return}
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
 function ids(c){var a=c.genre_ids||c.genres;return (Array.isArray(a)?a:[]).map(function(x){return +(x.id||x)}).filter(Boolean)}
 function voteOf(c){return votes[key(c)]||votes[c.id]}
 function route(c){return (c.first_air_date||c.media_type==='tv'?'tv/':'movie/')+c.id}
 function api(path,n,cb){
 var epoch=gen,finished=false,t=setTimeout(function(){end(null)},7500);
 function end(data){if(finished)return;finished=true;clearTimeout(t);if(!dead&&epoch===gen)cb(data)}
 try{L.Api.list({source:'tmdb',url:path,page:n,language:'ru-RU'},end,function(){end(null)})}catch(e){end(null)}
 }
 function valid(c){return c&&c.id&&name(c)&&!/^surs_/i.test(c.id)}
 function values(x){var a=Array.isArray(x)?x:x&&(x.results||x.parts);return Array.isArray(a)?a.filter(valid):[]}
 function family(c){return c.belongs_to_collection&&c.belongs_to_collection.id||c.collection_id}
 function castOf(c){
 var a=c.cast||(c.credits&&c.credits.cast)||c.actors||[];
 return Array.isArray(a)?a.filter(function(x){return x&&x.id&&x.name}).slice(0,5):[];
 }
 function signals(){
 var history=sharedHistory?list('История'):[],watched={},aff={},seeds=[],known={},actors={},collections={},pairs={};
 function seed(c,v){
 if(!valid(c)||voteOf(c)==='no'||known[key(c)])return;
 known[key(c)]=1;seeds.push(c);
 var tags=ids(c);
 tags.forEach(function(k){aff[k]=(aff[k]||0)+v;tags.forEach(function(j){if(j>k)pairs[k+'_'+j]=(pairs[k+'_'+j]||0)+v})});
 if(family(c))collections[family(c)]=name(c);
 castOf(c).forEach(function(person){actors[person.id]=(actors[person.id]||0)+v});
 }
 (p.films||[]).forEach(function(c){seed(c,1)});
 pool.forEach(function(c){if(voteOf(c)==='yes')seed(c,1)});
 if(sharedHistory){
 list('Нравится').forEach(function(c){seed(c,.9)});
 history.forEach(function(c,i){watched[key(c)]=1;seed(c,.35/(1+i/16))});
 list('Закладки').forEach(function(c){seed(c,.18)});
 }
 function taste(k){return (p.genres[k]||0)+Math.min(5,aff[k]||0)}
 function score(c){
 var tags=ids(c),s=(p.eras[era(c)]||0)+tags.reduce(function(a,k){return a+taste(k)},0)/Math.sqrt(Math.max(1,tags.length));
 var pair=0;
 tags.forEach(function(k){tags.forEach(function(j){if(j>k)pair=Math.max(pair,pairs[k+'_'+j]||0)})});
 s+=Math.min(3,pair);
 if(related[key(c)])s+=4;
 if(family(c)&&collections[family(c)])s+=6;
 s+=Math.min(4,castOf(c).reduce(function(x,a){return x+(actors[a.id]||0)*1.8},0));
 var n=Math.max(0,+c.vote_count||0);
 return s+((+c.vote_average||0)*n+300)/(n+50)*.25;
 }
 function allow(c){return valid(c)&&!watched[key(c)]&&voteOf(c)!=='no'}
 return {seeds:seeds,allow:allow,taste:taste,score:score};
 }
 function enrich(){
 var sig=signals(),anchors=sig.seeds.filter(function(c){return (!c.source||c.source==='tmdb')&&/^\d+$/.test(c.id)}).slice(0,3);
 var pending=0,dirty=false,epoch=gen;
 function ask(path,fn){
 if(tried[path])return;tried[path]=true;pending++;
 api(path,1,function(x){
 if(epoch!==gen)return;
 try{fn(x)}catch(e){log('Связи '+e)}
 if(!--pending&&dirty&&page==='home'&&!r[0].scrollTop&&!r.find('.tile86.focus,.quick .focus').length)draw('home');
 });
 }
 function receive(x,reason,castId){
 var a=values(x);log(reason+' · '+a.length);
 var exists={};pool.forEach(function(c){exists[key(c)]=1});
 a.forEach(function(c){
 if(!sig.allow(c)||anchors.some(function(v){return key(v)===key(c)}))return;
 if(castId&&castOf(c).length&&!castOf(c).some(function(v){return v.id===castId}))return;
 if(!related[key(c)])related[key(c)]=reason;
 if(!exists[key(c)]){pool.push(c);exists[key(c)]=1}
 dirty=true;
 });
 }
 anchors.forEach(function(seed,i){
 var root=route(seed);
 ask(root+'/recommendations',function(x){
 if(values(x).length)receive(x,'После «'+name(seed)+'»');
 else ask(root+'/similar',function(y){receive(y,'Похоже на «'+name(seed)+'»')});
 });
 if(family(seed))ask('collection/'+family(seed),function(x){receive(x,'Из серии «'+name(seed)+'»')});
 if(i>0)return;
 function byActor(people){
 var star=people[0];if(!star||!/^\d+$/.test(star.id))return;
 ask('discover/movie?with_cast='+star.id,function(x){receive(x,'В ролях · '+star.name,star.id)});
 }
 if(castOf(seed).length)byActor(castOf(seed));
 else ask(root+'/credits',function(x){byActor(castOf(x||{}))});
 });
 }
 function shelves(){
 var sig=signals(),score={},used={},num=0;
 var allowed=pool.filter(sig.allow);
 allowed.forEach(function(c){score[key(c)]=sig.score(c)});
 function order(a,b){return (score[key(b)]||0)-(score[key(a)]||0)}
 var ranked=allowed.slice().sort(order);
 var live=mix([list('В прокате'),list('Популярные фильмы'),list('Сериалы')]).filter(sig.allow);
 var slots=Object.keys(genres).map(function(k){
 return {k:+k,items:ranked.filter(function(c){return ids(c).indexOf(+k)>=0})}
 }).filter(function(g){return g.items.length}).sort(function(a,b){return sig.taste(b.k)-sig.taste(a.k)||b.items.length-a.items.length});
 var plans=[{t:'Для тебя',items:ranked,path:'movie/popular'},{t:'Сейчас смотрят и новинки',items:live,path:'movie/now_playing'}];
 slots.slice(0,3).forEach(function(g){plans.push({t:genres[g.k],items:g.items,k:g.k,path:'discover/movie?with_genres='+g.k})});
 ['Классика','Сериалы','Скоро'].forEach(function(t,i){if(plans.length<5)plans.push({t:t,items:list(t).filter(sig.allow),path:['movie/top_rated','tv/popular','movie/upcoming'][i]})});
 for(var i=0;i<10;i++)plans.forEach(function(plan){
 var c=plan.items.find(function(x){return !used[key(x)]});
 if(c){used[key(c)]=true;(plan.cards||(plan.cards=[])).push(c)}
 });
 plans.forEach(function(plan){
 var cards=plan.cards||[],index=num++;
 
 var header=el('div','taste91',r);el('h2','',header,plan.t);
 if(!index)btn(header,'Настроить вкус',pick).prepend(icon('M3 8H8M12 8H21M3 16H13M17 16H21M12 8A2 2 0 1 1 8 8A2 2 0 1 1 12 8M17 16A2 2 0 1 1 13 16A2 2 0 1 1 17 16'));
 
 var line=el('div','line86',r),busy=false,seenRow={},stale=0,turn=0;
 var paths=[plan.path];
 if(index===0)paths=['movie/popular','movie/top_rated','tv/popular'];
 if(index===1)paths=['movie/now_playing','movie/popular','tv/popular'];
 if(plan.k)paths.push('discover/tv?with_genres='+plan.k,'movie/popular');
 var pages=paths.map(function(path){return path.indexOf('discover/')===0?0:1});
 var backlog=[],retry=null;

 cards.forEach(function(c){seenRow[key(c)]=1});
 function tile(c){
 var b=btn(line,'',function(){full(c)},'tile86');
 var box=el('div','cover86',b);el('span','',box,name(c));art(box,c,false);
 el('div','caption86',b,name(c));
 if(related[key(c)]){b.attr('title',related[key(c)]);el('div','why94',b,related[key(c)])}
 b.on('hover:focus',function(){if(!this.nextElementSibling||!this.nextElementSibling.nextElementSibling)more()});
 }
 function append(a){
 var prev=line[0].scrollLeft;
 a.forEach(tile);
 var children=line.children();
 if(children.length>36&&prev>line[0].clientWidth){
 var trim=Math.min(children.length-24,20),first=children[0],cut=children[trim],delta=cut.offsetLeft-first.offsetLeft;
 if(prev>delta&&!children.slice(0,trim).is('.focus,:focus')){children.slice(0,trim).remove();line[0].scrollLeft=prev-delta}
 }
 if(active&&L.Controller&&L.Controller.collectionSet)L.Controller.collectionSet(r);
 }
 function more(){
 if(busy||dead||retry||!r[0].contains(line[0]))return;
 busy=true;
 function deliver(a){
 if(dead||!r[0].contains(line[0]))return;
 var fresh=a.filter(function(c){
 if(!sig.allow(c)||used[key(c)]||seenRow[key(c)]||(plan.k&&ids(c).indexOf(plan.k)<0))return false;
 used[key(c)]=1;seenRow[key(c)]=1;return true;
 });
 if(fresh.length){
 stale=0;
 if(index!==1)fresh.sort(function(a,b){return sig.score(b)-sig.score(a)});
 fresh.forEach(function(c){if(pool.length<400&&!pool.some(function(v){return key(v)===key(c)}))pool.push(c)});
 append(fresh.slice(0,8));backlog=fresh.slice(8);busy=false;setTimeout(fill,100);return;
 }
 busy=false;
 if(++stale<4){setTimeout(more,60);return}
 retry=btn(line,'Ещё фильмы',function(){retry.remove();retry=null;stale=0;more()},'retry94');
 if(active&&L.Controller&&L.Controller.collectionSet)L.Controller.collectionSet(r);
 }
 if(backlog.length){append(backlog.splice(0,8));busy=false;setTimeout(fill,100);return}
 var local=plan.items.filter(function(c){return !seenRow[key(c)]&&!used[key(c)]}).slice(0,8);
 if(local.length){deliver(local);return}
 var j=turn++%paths.length;
 if(pages[j]>=500){deliver([]);return}
 api(paths[j],++pages[j],function(x){
 if(!x)pages[j]--;
 var a=values(x);log(plan.t+' '+paths[j]+' стр. '+pages[j]+' · '+a.length);deliver(a)
 });
 }
 cards.forEach(tile);
 line.on('scroll',function(){if(this.scrollLeft+this.clientWidth>=this.scrollWidth-this.clientWidth*.55)more()});
 function fill(){if(!dead&&r[0].contains(line[0])&&line[0].clientWidth&&line[0].scrollWidth<=line[0].clientWidth&&line.children().length<12)more()}
 if(cards.length<8)setTimeout(fill,150);
 });
 }
 function icon(path){
 return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
 }
 function nativePage(kind,title){
 var names={book:['bookmarks','book','favorite','favorites'],history:['history'],like:['like','likes']}[kind];
 var items=$('.menu .menu__item').not('[data-vhs-menu]'),target;
 for(var j=0;j<names.length&&!target;j++)target=items.filter('[data-action="'+names[j]+'"]')[0];
 if(!target)target=items.filter(function(){
 var t=$(this).find('.menu__text').text().trim().toLowerCase();
 return (kind==='book'?['закладки','избранное']:kind==='history'?['история','история просмотров']:['нравится']).indexOf(t)>=0;
 })[0];
 try{
 if(target){log('Lampa menu '+kind+' '+$(target).attr('data-action'));$(target).trigger('hover:enter');return}
 if(kind==='history'&&L.Favorite&&typeof L.Favorite.historyActivity==='function'){
 log('Lampa Favorite.historyActivity');L.Favorite.historyActivity();return;
 }
 }catch(e){log('Menu error '+e)}
 log('Lampa favorite '+kind);
 L.Activity.push({component:'favorite',type:kind,page:1,url:'',title:title});
 }
 function shortcuts(){
 var strip=el('div','line86 quick',r);
 [['book','Закладки','M6 4Q6 3 7 3H17Q18 3 18 4V21L12 17L6 21Z'],
 ['history','История','M3 5V10H8M3.3 10A9 9 0 1 1 4 16M12 7V12L15.5 14'],
 ['like','Нравится','M12 21L3.8 12.5C-1 6 7 0 12 6.7C17 0 25 6 20.2 12.5Z'],
 ['new_year','Каникулы','M12 2V22M3 7L21 17M3 17L21 7M9 4L12 7L15 4M9 20L12 17L15 20'],
 ['new','Новинки','M12 2L15 9L22 12L15 15L12 22L9 15L2 12L9 9Z'],
 ['rus','Российское','M4 21V4Q8 2 12 4T20 4V15Q16 17 12 15T4 15'],
 ['kids','Детское','M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M9 10V11M15 10V11M9 15Q12 18 15 15']].forEach(function(a,i){
 var node=nav['surs_'+a[0]];
 if(i>2&&(!node||!d.documentElement.contains(node)))return;
 var b=btn(strip,a[1],function(){
 if(i<3)nativePage(a[0],a[1]);else $(node).trigger('hover:enter');
 });
 b.prepend(icon(a[2]));
 });
 }
 function home(){
 if(!pool.length){points(r);shortcuts();
 el('h2','',r,'Здесь появятся фильмы Lampa');
 el('p','',r,'Загружаем каталог. Если полки пусты, проверь «Системное → Логи».');
 btn(r,'Обновить',load,'primary');return;
 }
 
 var today=new Date().toISOString().slice(0,10);
 var deck=mix([list('В прокате'),list('Скоро').filter(function(c){return c.release_date>today}),list('Классика').filter(function(c){return +String(c.release_date).slice(0,4)<2010}),list('Популярные фильмы'),list('Сериалы')]).filter(function(c){return c.backdrop_path&&voteOf(c)!=='no'});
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
 
 [-1,1].forEach(function(n){btn(copy,'',function(){step(n)},'arrow91').attr('aria-label',n<0?'Предыдущий':'Следующий').html(icon(n<0?'M15 5L8 12L15 19':'M9 5L16 12L9 19'))});
 var meter=el('div','meter93',h).attr('aria-hidden','true'),elapsed=0,stamp=0,frame=0,shots=[],serial=0;
 function progress(){
 meter.empty();
 var start=Math.max(0,Math.min(pos-1,deck.length-3));
 deck.slice(start,start+3).forEach(function(item,i){
 var group=el('div',start+i===pos?'current':'',meter);
 el('i','',el('b','',group));
 var count=start+i===pos?shots.length:(gallery[key(item)]||[]).length||1;
 for(var j=0;j<count;j++)el('span',j===frame&&start+i===pos?'lit':'',group);
 });
 }
 function show(){
 var c=deck[pos],date=c.release_date||c.first_air_date||'',token=++serial;
 elapsed=0;frame=0;stamp=Date.now();shots=[c.backdrop_path||c.poster_path];
 bg.empty();art(bg,c,true);
 meta.text((date>today?'СКОРО':date&&+date.slice(0,4)<2010?'КЛАССИКА':'ВЫБОР VHS')+'   ·   '+date.slice(0,4)+(Number(c.vote_average)?'   ★ '+Number(c.vote_average).toFixed(1):''));
 title.text(name(c));tint(title,c);desc.text(c.overview||'');
 progress();
 function choose(x){
 if(token!==serial||!r[0].contains(h[0]))return;
 var paths=shots.slice();
 function push(m){var v=m&&(m.file_path||m.backdrop_path||m);if(typeof v==='string'&&paths.indexOf(v)<0&&paths.length<3)paths.push(v)}
 var extra=x&&(x.backdrops||x.images&&x.images.backdrops||Array.isArray(x.results)&&x.results.filter(function(m){return m&&m.file_path}));
 if(Array.isArray(extra))extra.forEach(push);
 if(c.poster_path&&paths.length===1)push(c.poster_path);
 shots=gallery[key(c)]=paths;progress();log('Кадры '+key(c)+' · '+shots.length);
 }
 if(gallery[key(c)]){shots=gallery[key(c)];progress()}
 else if(c.images&&c.images.backdrops)choose(c.images);
 else if(/^\d+$/.test(c.id)&&(!c.source||c.source==='tmdb'))api(route(c)+'/images',1,choose);
 else choose(null);
 }
 function step(n){pos=(pos+n+deck.length)%deck.length;show()}
 show();
 if(delay)clock=setInterval(function(){
 var now=Date.now(),dt=Math.min(500,now-stamp);stamp=now;
 if(!active||d.hidden||r[0].scrollTop>50||h.find('button:not(.primary).focus,button:not(.primary):focus').length)return;
 elapsed+=dt;
 var f=elapsed/(delay*1000);
 if(f>=1){step(1);return}
 meter.find('.current i').css('transform','scaleX('+f+')');
 var next=Math.floor(f*shots.length);
 if(next!==frame){
 frame=next;var src=shots[frame],ticket=serial;
 meter.find('.current span').removeClass('lit').eq(frame).addClass('lit');
 if(!src)return;
 var img=$('<img>').on('load',function(){
 if(ticket!==serial||src!==shots[frame]||!r[0].contains(h[0]))return;
 var old=bg.children('img');bg.append(img);setTimeout(function(){old.remove()},650);
 }).on('error',function(){log('Кадр недоступен '+frame)});
 try{img.attr('src',/^https?:/.test(src)?src:L.TMDB.image(src,'w1280'))}catch(e){log('Нет URL кадра')}
 }
 },160);
 shortcuts();shelves();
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
 if(v==='yes')p.films=[{id:c.id,title:name(c),source:c.source,media_type:c.media_type,first_air_date:c.first_air_date,genre_ids:ids(c),cast:castOf(c).map(function(a){return {id:a.id,name:a.name}}),collection_id:family(c)}].concat(p.films||[]).slice(0,30);
 queue.shift();votes[key(c)]=v;if(c.runtime)rt[key(c)]=c.runtime;
 var a=v==='yes'?1:-.35;
 ids(c).forEach(function(k){p.genres[k]=Math.max(-6,Math.min(12,(p.genres[k]||0)+a))});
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
 el('h2','',r,'Общая лента');
 var people=el('div','options88',r);
 btn(people,'История и избранное Lampa · '+(sharedHistory?'Вкл':'Выкл'),function(){
 sharedHistory=!sharedHistory;put('historyOpt',sharedHistory?'on':'off');draw('system');load();
 });
 el('p','',r,'На этом устройстве · '+Object.keys(votes).length+' оценок. Общий вкус учитывает оценки всех зрителей.');
 el('h2','',r,'Оформление');
 var pane=el('div','options88',r);
 themes.forEach(function(k,i){
 var b=btn(pane,(theme===k?'✓ ':'')+['Midnight Cinema','Analog Edition','Pure OLED'][i],function(){
 theme=k;put('theme',k);log('Theme '+k);draw('system');
 },theme===k?'primary':'');
 });
 btn(pane,'Цвет названия · '+(get('posterTint','on')==='on'?'По постеру':'Белый'),function(){
 put('posterTint',get('posterTint','on')==='on'?'off':'on');draw('system');
 });
 el('h2','',r,'Главная Lampa');
 var opt=el('div','options88',r);
 btn(opt,enabled()?'✓ VHS вместо главной · Вкл':'VHS вместо главной · Выкл',function(){
 var on=!enabled();put('home',on?'on':'off');log('Home '+enabled());draw('system');
 if(L.Noty)L.Noty.show(enabled()?'VHS включена. Перезапусти Lampa для проверки':'Обычная главная после перезапуска');
 });
 el('p','',r,'Меняет открытие стандартной главной в этом приложении. После переключения перезапусти Lampa.');
 el('p','',r,'0.0.94 · Общая лента. 0.0.93 · Профили, каскад, рекомендации. 0.0.92 · Цвет названия. 0.0.91 · Навигация и настройка вкуса. 0.0.90 · POINTS и касания. 0.0.89 · Кассета, полки, фокус. 0.0.88 · Оформление и выбор главной. 0.0.87 · Новая витрина. 0.0.86 · Полки Lampa. 0.0.85 · Темы и POINTS.');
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
 p=z.profile;votes=z.poll;rt=z.rt||{};save();load();draw('home');
 }catch(e){L.Noty.show('Проверь код профиля')}
 });
 btn(r,'Обновить каталог',function(){page='home';load()});
 }
 function draw(to){
 if(cancelColor)cancelColor();clearInterval(clock);page=to;r.empty().attr('data-v',theme);r[0].scrollTop=0;
 if(page!=='home'||section)btn(r,page==='pick'?'Готово':'Главная',back);
 if(to==='home')home();else if(to==='pick')discover();else system();
 focus();
 }
 this.create=function(){if(!made){made=true;log('mount '+V);history();log('History '+mins+' min');load()}return r};
 this.render=function(){return r};
 this.start=function(){start();if(page==='home'&&Date.now()-lastLoad>900000&&!r[0].scrollTop)load()};this.pause=this.stop=function(){active=false};
 this.destroy=function(){if(cancelColor)cancelColor();dead=true;active=false;clearInterval(clock);r.remove()};
}
function boot(){
 L=w.Lampa;$=w.jQuery||w.$;
 if(!L||!L.Component||!L.Activity||!L.Storage||!$)return setTimeout(boot,400);
 L.Component.add(id,Screen);log('Registered '+V);installHome();
 $('<style>').text(`
.vh94{--a:#e5c494;--b:#0a0c11;background:var(--b);color:white;height:100%;overflow:auto;padding-bottom:7em;box-sizing:border-box;font:inherit}
.vh94[data-v=mono]{--a:white;--b:black;filter:grayscale(1)}
.vh94[data-v=cartridge]{--a:#ffc086;--b:#20150f}
.vh94[data-v=cartridge] img{filter:sepia(.38)}
.vh94 button{font:inherit;color:white;border:0;border-radius:.6em;background:#ffffff20;padding:.75em 1em;margin:.22em;cursor:pointer}
.vh94 button.focus,.vh94 button:focus{outline:2px solid var(--a);outline-offset:2px}
.vh94 .primary{background:var(--a);color:#111;font-weight:bold}
.vh94 small{letter-spacing:.18em;color:var(--a);font-size:.76em}
.vh94 canvas{display:block;width:7em;image-rendering:pixelated;margin-top:.3em}
.vh94{position:relative}
.vh94 button.score{position:absolute;z-index:3;right:3%;top:.55em;background:transparent!important;color:var(--a);border:none;box-shadow:none;padding:.55em;text-align:left;font-size:.88em;text-shadow:0 1px 5px #000;filter:drop-shadow(0 1px 3px #000)}
.vh94 .hero86 .copy86{padding-top:4.7em}
.vh94 .hero86,.vh94 .cover86{cursor:pointer}
.vh94 .hero86{position:relative;min-height:46vh;display:flex;align-items:flex-end}
.vh94 .art86,.vh94 img,.vh94 .art86:after{position:absolute;top:0;left:0;right:0;bottom:0;width:100%;height:100%;object-fit:cover;pointer-events:none}
.vh94 .art86,.vh94 .cover86{background:radial-gradient(ellipse at 75% 15%,#97694488,transparent 65%),linear-gradient(145deg,#283746,var(--b))}
.vh94 .art86:after{content:'';background:linear-gradient(0deg,var(--b),transparent 90%),linear-gradient(90deg,#0009,transparent)}
.vh94 .copy86{position:relative;padding:3% 5%;max-width:38em;text-shadow:0 2px 12px #000}
.vh94 h1{transition:color .45s ease;text-shadow:0 1px 3px #000,0 0 8px #000,0 3px 22px #000;font-size:clamp(28px,4vw,70px);font-weight:700;line-height:1.04;margin:.25em 0;letter-spacing:-.025em}
.vh94 p{line-height:1.4;margin:1em 4%;opacity:.85}
.vh94 .copy86 p{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin:.7em 0;font-size:.92em}
.vh94 h2{margin:1em 4% .45em;font-size:1.25em}
.vh94 .line86{display:flex;overflow-x:auto;padding:.45em 4%;scrollbar-width:none}
.vh94 .tile86{flex:0 0 13vw;padding:0;background:none;margin:0 .7em 0 0;min-width:0;text-align:left}
.vh94 .cover86{position:relative;border-radius:.55em;overflow:hidden;display:block;height:0;padding-top:150%;box-sizing:content-box;align-items:center;justify-content:center;text-align:center;touch-action:pan-y}
.vh94 .cover86>span{position:absolute;top:44%;left:0;width:100%}.vh94 .caption86{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:.85em;margin-top:.45em}
.vh94 .pick86{text-align:center}
.vh94 .pick86 .cover86{width:60vw;max-width:33vh;margin:auto;padding-top:0;height:90vw;max-height:49.5vh}
.vh94 textarea{display:block;width:92%;margin:1em auto;height:34vh;background:#ffffff12;color:white;padding:1em;box-sizing:border-box}
.vh94 .quick button{white-space:nowrap;flex-shrink:0;font-size:.88em;border-radius:2em}
.vh94 .quick{padding-top:1em}
.vh94 .art86 img{animation:vhFade .55s ease}
@keyframes vhFade{from{opacity:0}to{opacity:1}}
.vh94 .options88{padding:0 4%;display:flex;flex-wrap:wrap;gap:.3em}.vh94 .options88 button{margin:.25em 0}
.vh94,.vh94 button,.vh94 h1,.vh94 h2{font-family:inherit;-webkit-font-smoothing:antialiased}
.vh94 .quick,.vh94 .taste91{display:flex;align-items:center;padding:0 4%;margin:.9em 0}
.vh94 .quick button,.vh94 .taste91 button,.vh94 .arrow91{display:inline-flex;align-items:center;color:inherit;background:transparent;font-weight:500;line-height:1.35;font-size:.94em;padding:.6em .2em;margin:0 1.65em 0 0;border-radius:.32em}
.vh94 .quick button:hover,.vh94 .quick button.focus,.vh94 .taste91 button{color:var(--a)}
.vh94 .taste91{justify-content:space-between;margin-bottom:0}
.vh94 .taste91 h2{margin:0}
.vh94 .taste91 button{margin:0;font-size:.86em}
.vh94 button svg{width:1.28em;height:1.28em;margin-right:.55em;pointer-events:none}
.vh94 .arrow91{margin:0 .2em;background:rgba(0,0,0,.32);padding:.65em;border-radius:50%;vertical-align:middle}
.vh94 .arrow91 svg{margin:0}
.vh94 .caption86{font-weight:500;line-height:1.35}
@media(max-width:700px){.vh94 .tile86{flex-basis:31vw}.vh94 .hero86{min-height:49vh}.vh94 .copy86{padding-bottom:1em}}
.vh94 .hero86{min-height:54vh;overflow:hidden;isolation:isolate}
.vh94 .copy86{max-width:43em;padding-bottom:4em}
.vh94 .hero86 .primary,.vh94 .hero86 .arrow91{border-radius:3em;box-shadow:inset 0 0 0 1px #ffffff30,0 6px 24px #0002}
.vh94 .hero86 .primary{padding:.86em 1.65em;background:var(--tone,var(--a));transition:background .55s}
.vh94 .arrow91{background:#24273088;backdrop-filter:blur(16px) saturate(135%);-webkit-backdrop-filter:blur(16px) saturate(135%)}
.vh94 .hero86 .score,.vh94 .hero86 small{color:var(--tone,var(--a));transition:color .45s}
.vh94 .meter93{position:absolute;bottom:1.55em;left:5%;display:flex;align-items:center;width:42%;max-width:23em;pointer-events:none}
.vh94 .meter93 div{display:flex;align-items:center;flex:1;margin-right:.65em;opacity:.62}
.vh94 .meter93 div.current{flex:1.85;opacity:1}
.vh94 .meter93 b{height:3px;background:#ffffff50;border-radius:4px;flex:1;overflow:hidden}
.vh94 .meter93 i{height:100%;display:block;transform-origin:left;transform:scaleX(0);background:var(--tone,var(--a));transition:transform .16s linear}
.vh94 .meter93 span{width:4px;height:4px;background:#ffffff70;border-radius:50%;margin-left:.32em}
.vh94 .meter93 .lit{background:var(--tone,var(--a))}
.vh94[data-v=cassette] .art86:after{background:linear-gradient(0deg,#090c14,transparent 90%),linear-gradient(90deg,#050913bd,transparent 82%)}
.vh94[data-v=mono]{filter:none}
.vh94[data-v=mono] img{filter:grayscale(1) contrast(1.13)}
.vh94[data-v=mono] .hero86{--tone:#fff!important}
.vh94[data-v=mono] .art86,.vh94[data-v=mono] .cover86{background:#111}
.vh94[data-v=mono] .art86:after{background:linear-gradient(0deg,#000,transparent 82%),linear-gradient(90deg,#000b,transparent)}
.vh94[data-v=mono] .cover86,.vh94[data-v=mono] .hero86 button{border-radius:2px;backdrop-filter:none}
.vh94[data-v=mono] h1{letter-spacing:-.055em;font-weight:800}
.vh94[data-v=mono] h2{text-transform:uppercase;font-size:1em;letter-spacing:.1em}
.vh94[data-v=cartridge]{--b:#1a110e;color:#ffeeda}
.vh94[data-v=cartridge] img{filter:sepia(.26) saturate(.84)}
.vh94[data-v=cartridge] h1,.vh94[data-v=cartridge] h2{font-family:Georgia,serif;font-weight:normal;letter-spacing:-.02em}
.vh94[data-v=cartridge] .cover86{box-shadow:0 3px 8px #0006;border-radius:.2em}
.vh94[data-v=cartridge] .art86:after{background:linear-gradient(0deg,#1a110e,transparent 87%),radial-gradient(ellipse at 68% 32%,transparent 23%,#200e05b8)}
.vh94[data-v=cartridge] .hero86 button{border-radius:.32em}
.vh94[data-v=cartridge] .meter93 b{height:2px}
@media(max-width:700px){.vh94 .meter93{width:82%}.vh94 .copy86{padding-bottom:3.5em}}
@media(prefers-reduced-motion:reduce){.vh94 *{animation:none!important;transition:none!important}}
.vh94 .why94{font-size:.72em;opacity:.76;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:.3em}
.vh94 .retry94{align-self:center;white-space:nowrap;flex-shrink:0}
`).appendTo('head');
 var cassette='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="100%" height="100%" aria-hidden="true" focusable="false" style="display:block;width:1.55em;height:1.55em;max-width:100%;max-height:100%;margin:auto;color:inherit;pointer-events:none"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><rect x="2" y="6.5" width="28" height="19" rx="2.2"/><path d="M2 11h28"/></g><path fill="currentColor" d="M6 15h4v6H6zm16 0h4v6h-4zM13 15h6v2h-6z"/></svg>';
 function menu(){
 var list=$('.menu .menu__list').first();
 if(!list.length)return;
 var item=list.children('[data-vhs-menu]').first();
 if(!item.length){
 item=$('<li class="menu__item selector" data-vhs-menu="home"><div class="menu__ico"></div><div class="menu__text">V.H.S.</div></li>');
 item.appendTo(list);
 }
 var box=item.children('.menu__ico');
 if(!box.children('svg').length||box.attr('data-icon')!==V)box.attr('data-icon',V).html(cassette);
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
