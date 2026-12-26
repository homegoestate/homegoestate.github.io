import {escape as e,date,unit,money,floor,booking,prompts,answer} from './facts.js';
const $=id=>document.getElementById(id);
export function record(b,r,unplaced=false){
  const s=b.sources[r.source],rotating=new URL(s.url).pathname==='/Download';
  return `<article class="sale" data-source="${e(r.source)}">
    <div><time>${e(date(r.date))}</time><b>${unplaced?e(r.rawFloor||'樓層未載'):floor(r.level)}</b></div>
    <strong>${e(r.address)}</strong>
    <div><span>成交總價</span><b class="gross">${money(r.gross)}</b></div>
    <div><span>每坪單價（不含車位）</span><b class="unit">${unit(r.unit)}</b></div>
    <p>車位　${e(r.parking)}</p>
    ${r.unit?'':`<p class="excluded">${e(r.reason)}，未列入比較。${r.rawUnit?'原列單價 '+unit(r.rawUnit)+'。':b.community?'':'原列單價未載。'}</p>`}
    <a class="source" target="_blank" rel="noopener noreferrer" href="${e(s.url)}" title="台南買賣檔 d_lvr_land_a.csv，第 ${r.record} 列">${e(s.label)} · 原檔第 ${r.record} 列 ↗</a>
    ${rotating?`<p>當期檔會換期，請依交易編號 ${e(r.serial)} 核對。<a href="https://plvr.land.moi.gov.tw/DownloadOpenData" target="_blank" rel="noopener noreferrer">按公告日查歷史資料 ↗</a></p>`:''}
  </article>`;
}
export function consultation(b,level){
  if(b.community){
    const url='https://homegoestate.github.io/line-member-booking/';
    $('consult').innerHTML=`<p>預約時請提供社區名稱、門牌與樓層。</p><a href="${url}" class="primary btn" referrerpolicy="no-referrer">預約專人諮詢 ↗</a><a class="btn" href="https://homegoestate.github.io/anxin-city/?start=first-home">算算買這間每月剩多少？ ↗</a>`;
    $('advisor').href=url;return;
  }
  const pair=b.pairs.find(p=>p.first.floor===level||p.second.floor===level);
  const link=booking(b,pair);
  $('consult').innerHTML=`${pair?`<p>帶入原站${pair.status==='reference'?'僅供參考的':''}成交組　${[pair.first,pair.second].map(s=>floor(s.floor)+(e(s.unitSuffix)||'')+'（'+date(s.date)+'）').join('、')}</p>`:'<p>這層沒有可帶入的成交組，預約時會帶入門牌。</p>'}
    <a class="primary btn" data-buyer-booking href="${e(link)}" referrerpolicy="no-referrer">${pair?'帶這兩筆成交預約付費諮詢':'帶此門牌預約付費諮詢'} ↗</a>
    <a class="btn" data-anxin-funnel="comparison" href="https://homegoestate.github.io/anxin-city/?start=first-home">算算買這間每月剩多少？ ↗</a>`;
  $('advisor').href=link;
}
export function ask(b,around,light){
  const question=$('question');
  function showQuestions(choices){
    const box=$('suggest');
    if(!choices&&box.previousElementSibling===$('inquiry')&&box.childElementCount===prompts.length)return;
    if(choices)$('answer').after(box);else $('inquiry').after(box);
    box.innerHTML=(choices||prompts).map(p=>`<button type="button">${e(p)}</button>`).join('');
  }
  showQuestions();
  $('suggest').onclick=event=>{
    if(!event.target.matches('button'))return;
    question.value=event.target.textContent;
    respond();
  };
  function respond(){
    const a=answer(b,question.value,light(),around,MapSun.today());
    showQuestions(a.choices);
    $('answer').dataset.intent=a.kind;
    $('answer').textContent=a.text;
    $('basis').textContent=a.evidence;
    $('advisor').hidden=!a.unknown;
    if($('answer').getBoundingClientRect().bottom>innerHeight)$('answer').scrollIntoView({block:'center'});
  }
  $('inquiry').onsubmit=event=>{event.preventDefault();respond()};
  return ()=>{ showQuestions();$('answer').textContent='';$('basis').textContent='';$('advisor').hidden=true };
}
const store='hg-tower-favorites-v1';
export function compare(building,permalink){
  let saved=[];
  try{
    const data=JSON.parse(localStorage.getItem(store)||'[]');
    if(Array.isArray(data))saved=data.filter(x=>x&&/^(?:door-[a-f0-9]{16}|c\d{1,7})$/.test(x.id)&&Number.isInteger(x.level)&&typeof x.door==='string'&&typeof x.sun==='string'&&typeof x.day==='string'&&typeof x.asOf==='string'&&(!x.row||typeof x.row.date==='string'&&(!x.row.unit||Number.isFinite(x.row.unit)))).slice(0,3);
  }catch{}
  let current;
  const key=x=>[x.id,x.address,x.use,x.level].join('/');
  function render(){
    $('summaryCount').textContent=saved.length;
    $('save').textContent=saved.some(x=>key(x)===key(current))?'更新收藏':'收藏這層';
    $('saved').innerHTML=saved.map(({id,door,address,use,level,row,sun,day,asOf},i)=>`<article>
      <a href="${e(permalink(id,level,address,use))}">${e(door)}</a><h3>${floor(level)}</h3>
      <span>每坪單價（不含車位）</span><b>${row?.unit?unit(row.unit):'不列入比較'}</b>
      <span>成交總價</span><b>${row?money(row.gross):'未收錄'}</b>
      <span>成交日</span><b>${row?e(date(row.date)):'—'}</b>
      <span>朝西日照</span><b>${e(sun)}</b><span>${e(date(day))}</span>
      <p>資料截至<br>${e(date(asOf))}</p><button data-remove="${i}" aria-label="移除${e(door)}${floor(level)}">移除</button></article>`).join('')||'<p>選好樓層後按「收藏這層」，可以並排看最多三筆。</p>';
  }
  function commit(message){
    try{localStorage.setItem(store,JSON.stringify(saved));$('notice').textContent=message}
    catch{$('notice').textContent='此瀏覽器無法儲存，離開這頁後收藏會消失。'}
    render();
  }
  $('save').onclick=()=>{
    const index=saved.findIndex(x=>key(x)===key(current));
    if(index>=0)saved[index]=current;
    else if(saved.length===3){$('notice').textContent='已收藏三筆，請先到收藏比較移除一筆。';return}
    else saved.push(current);
    commit(floor(current.level)+(index>=0?'已更新':'已收藏')+'，共 '+saved.length+' 筆。');
  };
  $('saved').onclick=event=>{
    const i=event.target.dataset.remove;if(i===undefined)return;
    saved.splice(Number(i),1);commit('已移除，共 '+saved.length+' 筆。');
  };
  return (level,row,sun,day)=>{
    const {id,door,asOf}=building;
    current={id,door,address:building.address,use:building.use,level,row:row?{date:row.date,unit:row.unit,gross:row.gross}:null,sun,day,asOf};
    $('notice').textContent='';render();
  };
}
