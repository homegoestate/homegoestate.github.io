import {escape as e,floor,date,money,unit,recent,gap} from './facts.js';
import {colors,hex,ramp} from './model.js';
import {createView} from './view.js';
import {blocks,seasons,exposure,minutes,clock} from './sun.js';
import {record,saleMarks,consultation,ask,compare} from './records.js';
import {landscape,portrait} from './cards.js';
import {loadCommunity,typeLabel} from './community.js';
const $=id=>document.getElementById(id);
const root=new URL('.',import.meta.url),params=new URL(location.href).searchParams;
const requested=document.body.dataset.id||(params.has('community')?'c'+params.get('community'):params.get('door'));
const href=path=>new URL(path,root).href;
const slugs=new Map();
function link(id,n,address,use){
  const q=new URLSearchParams(id.startsWith('c')?{community:id.slice(1)}:{door:id});
  if(address)q.set('address',address);
  if(use)q.set('use',use);
  if(n)q.set('floor',n);
  return href((slugs.has(id)?slugs.get(id)+'/':'')+'?'+q);
}
const load=async path=>{
  const res=await fetch(href(path),{credentials:'omit'});
  if(!res.ok)throw Error('無法讀取門牌資料');
  return res.json();
};
const norm=s=>s.normalize('NFKC').replace(/\s/g,'').replace(/臺/g,'台').replace(/^台南[市縣]/,'')
  .replace(/([一二三四五六七八九])段/g,(_,n)=>'〇一二三四五六七八九'.indexOf(n)+'段');
function directory(){
  $('app').innerHTML=`<section class="welcome"><div class="kicker">台南房產地圖　／　樓層成交</div>
    <h1>台南 3D 看一棟</h1><p>選社區或門牌，點樓層看成交，移動時間看日照。</p>
    <label for="query">搜尋台南社區與門牌</label>
    <div class="form"><input id="query" type="search" placeholder="輸入社區名稱、路名或門牌" autocomplete="off"><button class="primary" id="find">搜尋</button></div>
    <p id="count" role="status"></p><div id="results"></div></section>
    `;
  let catalog,limit=20;
  async function search(){
    if(!$('query').value.trim()){$('results').replaceChildren();$('count').textContent='請輸入路名或門牌。';return}
    try{
      catalog??=Promise.all([load('data/search.json'),load('communities/search.json')]);const [list,communities]=await catalog;
      const q=norm($('query').value);
      const named=[];
      for(const [code,name,district,height,count,doors,full] of communities){
        const address=doors.find(x=>norm(x).includes(q));
        if(address||norm(district+name).includes(q)||norm(full).includes(q))
          named.push({url:link('c'+code,null,address),door:name+' · '+(address||district),height,count});
      }
      const matches=named.concat(list.filter(d=>norm(d.door).includes(q)));
      $('count').textContent=q?`找到 ${named.length} 個社區、${matches.length-named.length} 個獨立門牌。`:'';
      $('results').innerHTML=q?matches.slice(0,limit).map(d=>`<a href="${e(d.url||link(d.id))}">${e(d.door)}　${d.height} 層 · ${d.count} 筆 →</a>`).join('')+(matches.length>limit?'<button id="more">更多結果</button>':''):'';
      if($('more'))$('more').onclick=()=>{limit+=20;search()};
    }catch{catalog=null;$('count').textContent='暫時無法讀取門牌，請再試一次。'}
  }
  $('query').oninput=()=>{limit=20;search()};
  $('find').onclick=search;
  $('query').onkeydown=ev=>{if(ev.key==='Enter')search()};
  document.body.dataset.ready='list';
}
function workspace(b,around){
  const c=b.community;
  const mapURL=c?href('../?'+new URLSearchParams({community:c.id,view:'building',address:b.address})):href('../?'+new URLSearchParams({view:'doors',district:b.district,door:b.id}));
  const shareURL=n=>link(b.id,n,b.address,b.use);
  const top=b.uncertain?'名冊 '+c.floors+' 層':'地上 '+b.height+' 層';
  const year=b.completed?b.completed.slice(0,4)+' 年完工':'完工年待核';
  const scale=colors(b),levels=Array.from({length:b.height},(_,i)=>b.height-i);
  levels.push(...[...new Set(b.rows.filter(r=>r.level<0).map(r=>r.level))].sort((x,y)=>y-x));
  const n=Number(params.get('floor')),byFloor=new Map(levels.map(i=>[i,b.rows.filter(r=>r.level===i)]));
  const label=level=>floor(level)+' · '+byFloor.get(level).length+' 筆';
  const timeSlots=seasons(b),buildings=blocks(around);
  let view,level=levels.includes(n)?n:recent(b)?.level||1,day=timeSlots[0],sunAt,focus,prevMode,frameState;
  if(!document.body.dataset.id)document.title=(b.name||b.door)+'｜樓層成交與日照｜台南房產地圖';
  $('map').href=mapURL;
  $('app').innerHTML=`
    <div class="heading"><div><h1>${e(b.name||b.door)}</h1><p>${top}　·　${year}　·　${b.rows.length} 筆成交</p></div>
      <div class="actions"><a href="#comparison" class="btn">收藏比較 <b id="summaryCount">0</b></a><button id="share">分享這層 ↗</button></div>
      <div class="tower-plan">
        <button type="button" id="editSales" aria-controls="sales" hidden></button>
        <div><strong id="planSales" aria-live="polite"></strong><span>優惠價 2,000 元（定價 3,000）・上班日當天回覆</span></div>
        <a class="primary btn" id="towerPlan" aria-describedby="planSales" referrerpolicy="no-referrer" aria-label="預約健檢，決定前 30 分鐘健檢">預約健檢</a>
      </div>
    </div>
    ${c?`<div class="community-picker"><select id="communityDoor" aria-label="切換本社區門牌">${b.model.doors.map(d=>`<option value="${e(d.address)}" ${d.address===b.address?'selected':''}>${e(d.address)} · ${d.rows.length} 筆</option>`).join('')}</select>
    <select id="use" aria-label="切換成交用途" ${b.types.length<2?'disabled':''}>${(b.types.length?b.types:[b.use]).map(t=>`<option value="${t}" ${b.use===t?'selected':''}>${typeLabel[t]}</option>`).join('')}</select></div>`:''}
    <div class="grid">
      <section class="viewer" aria-label="大樓與街區">
        <div class="stage" id="stage">
          <canvas id="scene" tabindex="0" aria-label="拖曳旋轉，雙指縮放。方向鍵左右轉動、上下選樓層，加減鍵縮放。"></canvas>
          <div id="flat" hidden><h2>平面樓層圖</h2><p>此裝置無法顯示立體畫面，可直接選一層查看成交。</p>
           ${levels.map(i=>`<button data-level="${i}" style="border-left-color:${hex(scale.color(i))}">${label(i)}<b>${unit(scale.latest.get(i))}</b></button>`).join('')}</div>
          <div id="hud"><span id="bearing"><i id="north"></i><span id="heading"></span></span>
          <button id="orbit">暫停環繞</button><div id="tag"></div><div id="pin" hidden></div>
          ${around?'<span class="map-credit">© OpenStreetMap contributors</span>':''}
          <div class="camera"><button aria-label="向左轉" id="left">←</button><button aria-label="向右轉" id="right">→</button><button aria-label="拉近" id="plus">＋</button><button aria-label="拉遠" id="minus">−</button><button id="home">回全棟</button></div></div>
        </div>
        <label class="timebar" for="hour"><strong>看日照</strong><input type="range" id="hour" step="1" min="0" max="1440" value="840"><output id="sunclock" for="hour"></output></label>
        <div id="mobileSun"></div>
        <div class="legend">${scale.latest.size?`<span>每坪單價（不含車位）</span><b>${scale.min.toFixed(2)}</b><i style="background:linear-gradient(90deg,${(scale.max===scale.min?[ramp[1],ramp[1]]:ramp).map(hex).join(',')})"></i><b>${scale.max.toFixed(2)} 萬／坪</b>`:'<b>全棟暫無單價可參考</b>'}
        <span class="neutral">灰色不列入比較</span></div>
        <div class="caption"><span id="hint">點樓層看成交，拖曳旋轉，雙指縮放。</span>外觀為示意，戶別位置未標示。${b.uncertain?(b.observed?'本門牌樓高待核，僅畫至成交紀錄最高的 '+b.observed+' 樓。':'本門牌尚無定位成交，依社區名冊樓高示意。'):''}${c?.tier?'社區座標依官方門牌點位推估。':''}
        ${around?`${around.buildings.length?'周邊高度多為推估。':'這一帶的圖資沒有周邊建物輪廓。'}`:c&&slugs.has(b.id)?'周邊圖資暫時無法讀取。':'這一帶的周邊圖資還沒加入。'}</div>
      </section>
      <aside class="panel">
        <div class="picker"><button id="down" aria-label="下一層">−</button><select id="floor" aria-label="選擇樓層">${levels.map(i=>`<option value="${i}">${label(i)}</option>`).join('')}</select><button id="up" aria-label="上一層">＋</button>
        <button id="save">收藏這層</button></div><div id="notice" role="status"></div>
        <div id="summary" aria-live="polite"></div>
        <button id="look" class="wide">從這層看出去 →</button>
        <nav class="tabs" aria-label="查看項目"><button data-show="sales" aria-pressed="true">逐筆成交</button><button data-show="sun">日照</button><button data-show="near">周邊</button></nav>
        <div class="pane" id="sales" tabindex="0" aria-label="本層成交清單"></div>
        <div class="pane" id="sun" hidden>
          <div class="seasons">${['今天','夏至','冬至'].map((v,i)=>`<button data-day="${i}">${v}</button>`).join('')}</div>
          <label class="label" for="hour">${e(b.district)} <b id="when"></b></label>
          <div class="ends"><span id="dawn"></span><span id="dusk"></span></div>
          <p id="position"></p><strong id="sunHours"></strong><p id="sunNote"></p>
          <button id="backSales">回樓層成交</button>
          <p>依建物量體推算，實際以現場為準。假設每層 3.3 公尺，以朝西外牆中央每 5 分鐘估算，未計陽台、天氣與室內遮擋。</p>
        </div>
        <div class="pane" id="near" hidden></div>
      </aside>
    </div>
    ${c?`<details class="paper" id="unplaced"><summary>無法確定棟別或樓層的成交（${b.model.unplaced.length} 筆）</summary>
      <p>這些是全社區尚無法定位的成交，未用於本棟上色或比較。下方保留原始樓層和原因。</p><div id="unplacedRows"></div></details>`:''}
    <div class="lower">
      <section class="paper"><h2>問這一棟</h2><p>這是過去成交紀錄，不代表現在的開價。</p><p>只在這台裝置查資料，問題不會送出。</p>
      <form id="inquiry"><div class="form"><input aria-label="問這一棟" id="question" placeholder="例如，預算 900 萬能看幾樓？" maxlength="180" autocomplete="off"><button class="primary">查詢</button></div></form>
      <div id="suggest"></div><div aria-live="polite"><strong id="answer"></strong><p id="basis"></p><a id="advisor" hidden referrerpolicy="no-referrer">預約專人諮詢 ↗</a></div></section>
      <section class="paper"><h2>帶著成交再核對</h2><div id="consult"></div><p>資料截至 ${date(b.asOf)}。同門牌可能有不同戶，請核對交易標的和車位。</p></section>
    </div>
    <section class="paper" id="comparison"><h2>收藏比較</h2><p>只存在這台裝置。單價和總價取自同一筆，日照為收藏當天選定日期的朝西估算。</p><div id="saved"></div></section>
    <section class="paper"><h2>樓層怎麼上色？</h2><p>依這棟各層最近一筆可核對的住宅單價（不含車位）分成五色，藍綠較低，橘紅較高。灰色表示無成交或單價不列入比較。遇特殊交易、用途不明、備註或扣除車位後無法核對的紀錄，仍列出原始成交。</p>
    <p>${gap(b).text}</p><p>門牌由戶政標註，點位、示意外觀和實際建物可能有落差。看整棟時會優先顯示主樓，從樓層看出去時才呈現前方遮擋。以門牌、總樓層、完工日和型態核對同棟。成交截至 ${date(b.asOf)}，不代表目前售價。</p>
    ${c?`<p>社區名冊原名為「${e(c.name)}」。社區共 ${c.count} 筆，依原站門牌和用途分開顯示。</p><a href="${e(mapURL)}">回原站核對社區</a>`:`<a href="${e(b.plateUrl)}" target="_blank" rel="noopener noreferrer">臺南市 114 年門牌點位 · 第 ${b.plateRow} 列 ↗</a>`}　<a href="https://plvr.land.moi.gov.tw/DownloadOpenData" target="_blank" rel="noopener noreferrer">內政部實價登錄 ↗</a>
    ${around?`<p>街區圖資截至 ${e(date(around.asOf))}，範圍約 650 公尺。建物有高度時沿用，缺漏時依樓數或類型估高。道路、水道寬度及植栽為示意，為顯示主樓已略去重疊量體。<a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>，依 ODbL 提供。</p><a href="${href('around/'+b.id+(c?'.json.gz':'.json'))}" download>下載此區圖資</a>`:''}</section>
    <dialog id="sharing" aria-labelledby="shareTitle"><div class="spread"><h2 id="shareTitle">分享這層</h2><button id="close">關閉</button></div>
      <p id="shareText"></p><input id="url" aria-label="樓層固定網址" readonly>
      <div class="actions"><button id="copy">複製網址</button><button id="native">系統分享</button><button id="make" class="primary">製作圖卡</button></div>
      <p id="msg" role="status"></p><a id="download" download="台南樓層成交.jpg" hidden>下載圖卡</a><img id="preview" alt="成交分享圖卡" hidden>
    </dialog>`;
  const updateSaved=compare(b,link);
  if(c){
    $('communityDoor').onchange=ev=>location.assign(link(b.id,null,ev.target.value));
    $('use').onchange=ev=>location.assign(link(b.id,null,b.address,ev.target.value));
    $('unplaced').ontoggle=()=>{
      if($('unplaced').open&&!$('unplacedRows').childElementCount)$('unplacedRows').innerHTML=b.model.unplaced.map(r=>record(b,r,true)).join('');
    };
  }
  const lightText=()=>level<0?'地下層不估算日照。':`${date(day)}，若窗戶朝西，午後估計有 ${sunAt(level).afternoon} 分鐘直射。${around?'周邊高度多為推估。':'未計周邊遮蔽，僅表示無遮擋時的上限。'}實際窗向未知，請到現場確認。`;
  const clearAnswer=ask(b,around,lightText);
  const phone=matchMedia('(max-width:850px)');
  // 矮橫向把同一個預約連結移到樓層列後，保留當下的房子與樓層。
  const shortLandscape=matchMedia('(orientation:landscape) and (max-height:500px)');
  const planBar=$('towerPlan').parentElement,planHeading=planBar.parentElement;
  function placePlan(){
    if(shortLandscape.matches)$('save').parentElement.after(planBar);
    else planHeading.append(planBar);
  }
  shortLandscape.addEventListener('change',placePlan);
  if(shortLandscape.matches)placePlan();
  function placeSun(){
    if(phone.matches)$('mobileSun').append($('sun'));
    else $('near').before($('sun'));
  }
  phone.addEventListener('change',placeSun);placeSun();
  $('backSales').onclick=()=>{activate('sales');$('floor').focus()};
  function activate(name){
    for(const btn of document.querySelectorAll('[data-show]')){
      const yes=btn.dataset.show===name;btn.setAttribute('aria-pressed',yes);$(btn.dataset.show).hidden=!yes;
    }
  }
  document.querySelector('.tabs').onclick=ev=>{
    const name=ev.target.dataset.show;
    if(!name)return;
    activate(name);
    if(name==='sun'&&phone.matches){
      $('sun').querySelector('[aria-pressed=true]').focus({preventScroll:true});
      $('stage').scrollIntoView({block:'start'});
    }
  };
  function sunlight(){
    const at=clock(+$('hour').value),pos=MapSun.position(b.lat,b.lng,day,at);
    $('sunclock').textContent=at;
    $('when').textContent=date(day)+'　'+at;
    $('position').textContent=pos.elevation>0?`太陽方位 ${Math.round(pos.azimuth)}°，仰角 ${pos.elevation.toFixed(1)}°。`:'太陽在地平線下。';
    view?.sun(pos);
  }
  function sunSummary(){
    const hours=sunAt(level);
    const text=hours?hours.hours+' 小時'+(around?'':'（無遮蔽上限）'):'不適用';
    $('sunHours').textContent=floor(level)+(hours?' 朝西直射約 '+text:' 未估算日照');
    $('sunNote').textContent=lightText();
    updateSaved(level,focus,text,day);
  }
  function calendar(i){
    day=timeSlots[i];
    const sun=MapSun.day(b.lat,b.lng,day);
    sunAt=exposure(b,buildings,day);
    for(const btn of document.querySelectorAll('[data-day]'))btn.setAttribute('aria-pressed',+btn.dataset.day===i);
    const range=$('hour'),saved=+range.value||840;
    range.min=minutes(sun.sunrise);range.max=minutes(sun.sunset)+50;range.value=saved;
    $('dawn').textContent='日出 '+sun.sunrise;$('dusk').textContent='日落 '+sun.sunset;
    sunlight();sunSummary();clearAnswer();
  }
  $('hour').oninput=()=>{view?.stop();sunlight()};
  document.querySelector('.seasons').onclick=ev=>{if(ev.target.dataset.day!=null){view?.stop();calendar(+ev.target.dataset.day)}};
  const places=around?.places||[];
  $('near').innerHTML=!around?'<p>這一帶的周邊圖資還沒加入。</p>':'<p>距離從'+(c?'社區座標':'門牌')+'量到設施點位，為直線距離。點名稱看位置。</p>'+['車站','學校','醫院','市場','超市'].map(type=>{
    const matches=places.filter(p=>p.type===type);
    return `<h3>${type}</h3>`+(matches.length?matches.map(p=>`<button data-place="${places.indexOf(p)}">${e(p.name)}<b>直線 ${p.distance} 公尺</b></button>`).join(''):'<p>650 公尺圖資內未收錄</p>');
  }).join('');
  const reveal=()=>{if($('stage').getBoundingClientRect().top<0)$('stage').scrollIntoView({block:'start'})};
  $('near').onclick=ev=>{const btn=ev.target.closest('[data-place]');if(btn&&view){view.visit(places[+btn.dataset.place]);reveal()}};
  let picks=[],marks;
  $('sales').onclick=ev=>{
    const button=ev.target.closest('[data-pick]');
    if(!button)return;
    const row=byFloor.get(level)[button.dataset.pick];
    if(picks.includes(row))picks=picks.filter(r=>r!==row);
    else if(row&&picks.length<2)picks.push(row);
    refreshSales(level);
  };
  $('editSales').onclick=()=>{
    activate('sales');
    const target=$('sales').querySelector('[aria-pressed="true"]')||$('sales').querySelector('[data-pick]');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
  };
  function refreshSales(i){
    const rows=byFloor.get(i);
    for(const button of $('sales').querySelectorAll('[data-pick]')){
      const row=rows[button.dataset.pick],order=picks.indexOf(row);
      button.setAttribute('aria-pressed',order>=0);
      button.disabled=order<0&&picks.length===2;
      button.textContent=order>=0?'✓ 已選 '+(order+1):button.disabled?'已選滿':'選這筆';
      const action=order>=0?'取消第 '+(order+1)+' 筆':button.textContent;
      button.setAttribute('aria-label',[action,marks.get(row.serial),date(row.date),row.address].filter(Boolean).join('，'));
    }
    consultation(b,i,picks,marks);
    const url=updateConsultation(i);
    if(c&&!picks.length&&!url.searchParams.has('place'))$('planSales').textContent='請補充社區與樓層';
  }
  // 只組預約網址。樓層清單與選取狀態由 refreshSales 處理。
  function updateConsultation(i){
    const url=new URL($('advisor').href);
    url.searchParams.set('plan','buyer');
    url.searchParams.set('from','tower');
    if(c){
      // 只轉換名冊中可辨認的字形與分隔符號，保留畫面原名。無法辨認時由預約頁提示補充。
      const marks={'.':'．','&':'AND','+':'加','_':'－','〈':'（','〉':'）','、':'·','，':'·'};
      const name=b.name.replace(/[Ａ-Ｚａ-ｚⅠ-Ⅻⅰ-ⅻ]/gu,ch=>ch.normalize('NFKC'))
        .replace(/[.&+_〈〉、，]/gu,ch=>marks[ch]);
      const place=name+' '+floor(i);
      if(name.trim() && /^[\p{Script=Han}A-Za-z0-9０-９ ·．－（）()-]{2,60}$/u.test(place) && !place.includes('HG-ID'))
        url.searchParams.set('place',place);
    }
    $('towerPlan').href=url.href;
    return url;
  }
  function select(i){
    if(!levels.includes(i))return;
    if(i!==level)picks=[];
    level=i;
    const rows=byFloor.get(i);focus=rows.find(r=>r.unit)||rows[0];
    $('floor').value=i;$('up').disabled=i===levels[0];$('down').disabled=i===levels.at(-1);
    $('look').disabled=i<0||!view;
    $('summary').innerHTML=`<div><span>${focus?.unit?'最近每坪單價（不含車位）':rows.length?'最近成交':'本層成交'}</span>
      <strong>${focus?.unit?focus.unit.toFixed(2)+' <small>萬／坪</small>':rows.length?money(focus.gross):'尚無紀錄'}</strong></div>
      <div><span>${focus?date(focus.date):floor(i)}</span><b>${focus?.unit?'總價 '+money(focus.gross):rows.length?'單價不列入比較':'未補入其他樓層'}</b></div>`;
    marks=saleMarks(rows);
    $('sales').innerHTML='<p class="history">這是過去成交紀錄，不代表現在的開價。</p>'+(rows.length?rows.map((r,index)=>record(b,r,false,index,marks.get(r.serial))).join(''):'<p>目前收錄的成交中，這一層沒有紀錄。</p>');
    $('sales').scrollTop=0;
    $('tag').textContent=i>0?i+' F':floor(i);
    for(const btn of $('flat').querySelectorAll('button'))btn.setAttribute('aria-pressed',+btn.dataset.level===i);
    view?.select(i);refreshSales(i);sunSummary();clearAnswer();
    const url=new URL(location.href);url.searchParams.set('floor',i);history.replaceState(history.state,'',url);
  }
  // 從收藏錨點返回也可能換層。以目的網址為準，避開瀏覽器還原舊表單值的時機。
  function restoreFloor(){
    const target=Number(new URL(location.href).searchParams.get('floor'));
    if(target!==level)select(target);
    $('floor').value=level;
    if(c){$('communityDoor').value=b.address;$('use').value=b.use}
  }
  addEventListener('popstate',()=>setTimeout(restoreFloor,0));
  addEventListener('pageshow',ev=>{if(ev.persisted)restoreFloor()});
  const step=d=>select(levels[levels.indexOf(level)+d]);
  $('up').onclick=()=>step(-1);$('down').onclick=()=>step(1);$('floor').onchange=ev=>select(+ev.target.value);
  $('flat').onclick=ev=>{const btn=ev.target.closest('button');if(btn){select(+btn.dataset.level);activate('sales');$('floor').focus()}};
  function camera(state){
    frameState=state;
    const {bearing:a,marker,inside,point,spin}=state;
    $('north').style.transform=`rotate(${-a}deg)`;
    $('heading').textContent=['北','東北','東','東南','南','西南','西','西北'][Math.round(a/45)%8]+' '+a+'°';
    $('tag').hidden=!!point||inside||level<0||marker<3||marker>97;
    $('tag').style.top=marker+'%';
    const mode=[inside,point?.name,spin,level,point?.distance].join('/');
    if(prevMode===mode)return;prevMode=mode;
    $('orbit').hidden=inside||!!point;$('orbit').textContent=spin?'暫停環繞':'自動環繞';
    $('look').textContent=inside?'回到整棟外觀':'從這層看出去 →';
    $('plus').disabled=$('minus').disabled=inside;
    $('pin').hidden=!point;$('pin').textContent=point?point.name+' · 直線 '+point.distance+' 公尺':'';
    $('hint').textContent=inside?'從 '+floor(level)+' 向外看，左右拖曳換方向。':point?'正在看'+point.name+'。':level<0?'地下樓層未繪出，請看成交清單。':'點樓層看成交，拖曳旋轉，雙指縮放。';
  }
  function flat(){
    view=null;$('scene').hidden=$('hud').hidden=true;$('flat').hidden=false;$('look').hidden=true;
    $('hint').textContent='平面圖可選樓層。';
    for(const btn of document.querySelectorAll('[data-place]'))btn.disabled=true;
    document.body.dataset.ready='2d';
  }
  try{
    view=createView($('scene'),b,around,buildings,scale,i=>{
      select(i);activate('sales');
      if(phone.matches)$('stage').scrollIntoView({block:'start'});
    },camera,flat);
    $('app').addEventListener('pointerdown',ev=>{if(!ev.target.closest('#orbit,#scene'))view?.stop()},{passive:true});
    $('orbit').onclick=()=>view.orbit();$('home').onclick=()=>view.reset();
    $('look').onclick=()=>{frameState?.inside?view.reset():view.look();reveal()};
    $('left').onclick=()=>view.turn(-20);$('right').onclick=()=>view.turn(20);
    $('plus').onclick=()=>view.zoom(1.18);$('minus').onclick=()=>view.zoom(1/1.18);
    $('scene').onkeydown=ev=>{
      const controls={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down','+':'plus','=':'plus','-':'minus',Home:'home',Escape:'home'};
      if(controls[ev.key]){ev.preventDefault();view.stop();$(controls[ev.key]).click()}
    };
    addEventListener('pagehide',ev=>{if(!ev.persisted)view?.destroy()},{once:true});
  }catch(err){if(err.message!=='WebGL2')console.warn(err);flat()}
  calendar(0);select(level);
  const share=$('sharing');
  $('share').onclick=()=>{
    $('url').value=shareURL(level);$('msg').textContent='';
    $('shareText').textContent=(b.name?b.name+' · ':'')+b.door+' · '+floor(level);
    $('preview').hidden=$('download').hidden=true;
    $('native').hidden=!navigator.share;share.showModal();
  };
  $('close').onclick=()=>share.close();
  $('copy').onclick=async()=>{
    try{await navigator.clipboard.writeText($('url').value);$('msg').textContent='已複製樓層網址。'}
    catch{$('url').select();$('msg').textContent='請長按選取的網址複製。'}
  };
  $('native').onclick=async()=>{
    try{await navigator.share({title:document.title,text:$('shareText').textContent,url:$('url').value})}
    catch(err){if(err.name!=='AbortError')$('msg').textContent='這台裝置無法開啟分享，請複製網址。'}
  };
  $('make').onclick=()=>{
    const url='https://homegoestate.github.io/tainan-map/tower/'+shareURL(level).slice(root.href.length);
    const pic=portrait(b,view,level,focus,url,around);
    $('download').href=$('preview').src=pic.toDataURL('image/jpeg',.93);
    $('preview').hidden=$('download').hidden=false;
    $('msg').textContent='1080 × 1350　可下載或長按圖片儲存。';
  };
  if(view){
    view.draw();performance.mark('tower-drawn');
    requestAnimationFrame(()=>requestAnimationFrame(()=>{if(view){performance.mark('tower-visible');document.body.dataset.ready='3d'}}));
    // Offline image generator uses the live renderer, with the actual neighbourhood.
    document.addEventListener('tower-poster',()=>{
      view.stop();const image=landscape(b,view);
      let quality=b.community ? .77 : .81,jpg;
      do{jpg=image.toDataURL('image/jpeg',quality);quality-=.05}while(jpg.length>(b.community?65000:126000)&&quality>(b.community ? .21 : .39));
      $('scene').dataset.poster=jpg;
      $('scene').dataset.thumb=view.snapshot(300,300).toDataURL('image/jpeg',.78);
    },{once:true});
  }
}
async function streets(id){
  if(!slugs.has(id))return null;
  const res=await fetch(href('around/'+id+'.json.gz'),{credentials:'omit'});
  if(!res.ok)throw Error('街區資料暫時無法讀取');
  const bytes=new Uint8Array(await res.arrayBuffer());
  if(bytes[0]!==31||bytes[1]!==139)return JSON.parse(new TextDecoder().decode(bytes));
  if(typeof DecompressionStream!=='undefined'){
    const response=new Response(bytes);
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
  }
  await import('./pako_inflate.min.js');
  return JSON.parse(new TextDecoder().decode(window.pako.ungzip(bytes)));
}
async function main(){
  const [demos,named]=await Promise.all([load('examples.json'),load('published.json')]);
  for(const d of named)slugs.set(d.id,d.slug);
  for(const d of demos)slugs.set(d.id,d.slug);
  if(!requested)return directory();
  $('directoryLinks')?.remove();
  if(/^c\d+$/.test(requested)){
    const [b,around]=await Promise.all([
      loadCommunity(requested.slice(1),params.get('address')||document.body.dataset.address,params.get('use')||document.body.dataset.use),
      streets(requested).catch(()=>null)
    ]);
    return workspace(b,around);
  }
  if(!/^door-[0-9a-f]{16}$/.test(requested))throw Error('door');
  const demo=demos.some(d=>d.id===requested);
  const [data,around]=await Promise.all([load('data/'+(demo?requested:requested.slice(5,7))+'.json'),demo?load('around/'+requested+'.json').catch(()=>null):null]);
  const b=demo?data:(await import('./codec.js')).unpack(data[requested]);if(!b||b.id!==requested)throw Error('door');
  workspace(b,around);
}
main().catch(err=>{
  $('app').innerHTML=`<h1>無法開啟這棟建物</h1><p>請檢查門牌連結或重新整理。</p><a class="btn" href="${href('./')}">查看示範與搜尋</a>`;
  document.body.dataset.ready='error';if(err.message!=='door')console.warn(err);
});
