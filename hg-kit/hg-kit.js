/* 宏國・易丞 試算工具共用程式 hg-kit v1（Claude／2026-12-15）
   內容：法規常數（單一來源）、格式、圖示、LINE 好友門禁、品牌評估圖卡、分享視窗、圖表、輸入暫存。
   不收集、不上傳任何輸入資料；圖卡與文字只在使用者裝置上產生。 */
(function(){
'use strict';
const HG = window.HG = window.HG || {};

/* ------------------------------------------------------------------
   1. 法規常數（改法規只改這裡）
   status：official＝已讀到政府機關原文；secondary＝僅二手整理，畫面需提示以稅單為準
------------------------------------------------------------------ */
HG.RULES = {
  version: '2026-12-15',
  estate: { // 遺產稅（萬元）。依遺產及贈與稅法第12條之1，財政部每年公告
    113:{exempt:1333,spouse:553,lineal:56,minorPerYear:56,parent:138,disabled:693,dependent:56,funeral:138,brackets:[[5000,.10,0],[10000,.15,250],[Infinity,.20,750]]},
    114:{exempt:1333,spouse:553,lineal:56,minorPerYear:56,parent:138,disabled:693,dependent:56,funeral:138,brackets:[[5621,.10,0],[11242,.15,281.05],[Infinity,.20,843.15]]},
    115:{exempt:1333,spouse:553,lineal:56,minorPerYear:56,parent:138,disabled:693,dependent:56,funeral:138,brackets:[[5621,.10,0],[11242,.15,281.05],[Infinity,.20,843.15]]},
    116:{exempt:1492,spouse:553,lineal:56,minorPerYear:56,parent:138,disabled:693,dependent:56,funeral:138,brackets:[[5621,.10,0],[11242,.15,281.05],[Infinity,.20,843.15]]},
    note:'116年起遺產稅免稅額1,492萬（財政部115/12/1公告）；扣除額、不計入遺產總額及課稅級距維持不變。',
    giftExempt:{115:244,116:273}
  },
  living: { // 每人每月最低生活費（元）。115：臺北市社會局彙整表；116：衛福部116年度一覽表
    115:{taipei:20744,newTaipei:17750,taoyuan:17186,taichung:16431,tainan:15515,kaohsiung:16970,taiwan:15515,fujian:15173},
    116:{taipei:21399,newTaipei:18500,taoyuan:18045,taichung:17252,tainan:16298,kaohsiung:17890,taiwan:16298,fujian:15510},
    labels:{tainan:'臺南市',taipei:'臺北市',newTaipei:'新北市',taoyuan:'桃園市',taichung:'臺中市',kaohsiung:'高雄市',taiwan:'臺灣省各縣市（含新竹縣市）',fujian:'金門縣、連江縣'}
  },
  landTax: { // 地價稅（元）；115年重新規定地價，起點適用115–116年
    selfRate:.002, selfAreaCity:300, selfAreaRural:700, deadline:'9月22日',
    start:{
      tainan:{label:'臺南市',v:2195000,status:'official'},
      taipei:{label:'臺北市',v:43957000,status:'secondary'},
      newTaipei:{label:'新北市',v:7878000,status:'secondary'},
      taoyuan:{label:'桃園市',v:3439000,status:'secondary'},
      taichung:{label:'臺中市',v:1741000,status:'secondary'},
      kaohsiung:{label:'高雄市',v:4032000,status:'secondary'},
      hsinchuCity:{label:'新竹市',v:5808000,status:'secondary'},
      chiayiCity:{label:'嘉義市',v:4027000,status:'official'},
      pingtung:{label:'屏東縣',v:775000,status:'official'}
    }
  },
  houseTax: { // 房屋稅2.0（114/7/1起臺南市稅率表，臺南市政府財政稅務局）
    tainan:[
      {g:'自住與公益出租',items:[['single','全國單一自住（本人、配偶、未成年子女全國僅一戶，且現值在一定金額以下）',.01],['self','自住（全國3戶以內，設籍且無出租營業）',.012],['public','公益出租人出租／社會住宅包租代管',.012]]},
      {g:'出租達一般租金標準或繼承共有',items:[['rent4','4戶以內',.015],['rent6','5～6戶',.02],['rent7','7戶以上',.024]]},
      {g:'起造人持有待銷售',items:[['b1','1年以內',.02],['b2','超過1年～2年',.022],['b3','超過2年～3年',.028],['b4','超過3年～4年',.036],['b5','超過4年～5年',.042],['b6','超過5年',.048]]},
      {g:'其他非自住住家用（囤房稅）',items:[['o2','全國2戶以內',.026],['o4','3～4戶',.038],['o6','5～6戶',.042],['o7','7戶以上',.048]]},
      {g:'非住家用',items:[['biz','營業、私人醫院、診所、事務所',.03],['npo','人民團體等非營業',.02]]}
    ],
    deadline:'3月22日'
  },
  rent: { // 租賃所得
    expenseRate:.43, withholdRate:.10, withholdMin:20000, nhiRate:.0211, nhiMin:20000,
    publicExemptMonthly:15000, socialExemptMonthly:15000, socialExpenseRate:.60
  },
  sources:[
    ['財政部：116年遺產稅免稅額調高至1,492萬元（115/12/1公告）','https://www.mof.gov.tw/'],
    ['衛福部：116年度低收入戶最低生活費一覽表','https://www.mohw.gov.tw/dl-103086-769c587d-384d-4953-ae4a-6ac8e5dbc202.html'],
    ['臺南市政府財政稅務局：房屋稅稅率（114/7/1起）','https://www.tntb.gov.tw/showpage.php?lmenuid=4&smenuid=39&tmenuid=92&pagetype=0'],
    ['財政部稅務入口網：臺南市115年累進起點地價219萬5,000元','https://www.etax.nat.gov.tw/etwmain/announcement/news/NzlVKBV']
  ]
};

/* ------------------------------------------------------------------
   2. 格式與小工具
------------------------------------------------------------------ */
const nf0 = new Intl.NumberFormat('zh-TW',{maximumFractionDigits:0});
const nf1 = new Intl.NumberFormat('zh-TW',{maximumFractionDigits:1});
const nf2 = new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2});
HG.fmt = {
  yuan:v=>Number.isFinite(v)?nf0.format(Math.round(v)):'—',
  wan:(v,d=1)=>Number.isFinite(v)?(d===2?nf2:d===0?nf0:nf1).format(v):'—',
  pct:(v,d=1)=>Number.isFinite(v)?(v*100).toFixed(d).replace(/\.0+$/,'')+'%':'—'
};
HG.num = v=>{ if(v===null||v===undefined||v==='') return null; const n=Number(String(v).replace(/,/g,'')); return Number.isFinite(n)?n:null; };
HG.val = id=>{ const el=document.getElementById(id); return el?HG.num(el.value):null; };
HG.$ = (s,r=document)=>r.querySelector(s);
HG.$$ = (s,r=document)=>Array.from(r.querySelectorAll(s));
HG.esc = s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
HG.rocYear = (d=new Date())=>d.getFullYear()-1911;
HG.isLocal = ()=>{ let forced=false; try{ forced=sessionStorage.getItem('hg_gate_test')==='1'; }catch(e){} return !forced&&(location.protocol==='file:'||/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)); };
HG.toast = msg=>{ let t=document.getElementById('hg-toast'); if(!t){t=document.createElement('div');t.id='hg-toast';t.className='hg-toast';t.setAttribute('role','status');document.body.appendChild(t);} t.textContent=msg;t.style.display='block';clearTimeout(t._h);t._h=setTimeout(()=>t.style.display='none',2600); };
HG.addDays=(iso,years)=>{ if(!iso) return null; const d=new Date(iso+'T00:00:00'); if(isNaN(d)) return null; const y=d.getFullYear()+years; const r=new Date(y,d.getMonth(),d.getDate()); if(r.getMonth()!==d.getMonth()) r.setDate(0); return r; };
HG.ymd = d=>d?`${d.getFullYear()-1911}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`:'—';
HG.ymdW = d=>d?`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`:'';

/* 細線圖示（Lucide 風格，stroke 1.75） */
const ICONS={
  calc:'<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h4"/>',
  image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  copy:'<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  send:'<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  arrow:'<path d="M5 12h14M12 5l7 7-7 7"/>',
  reset:'<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  shield:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  calendar:'<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  home:'<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  coins:'<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18M7 6h1v4M16.71 13.88l.7.71-2.82 2.82"/>',
  phone:'<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  line:'<path d="M21 11.5a8.4 8.4 0 0 1-9 8c-1 0-2-.1-2.9-.4L4 21l1.4-4A7.6 7.6 0 0 1 3 11.5 8.4 8.4 0 0 1 12 3.5a8.4 8.4 0 0 1 9 8z"/>'
};
HG.icon = name=>`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]||''}</svg>`;
HG.paintIcons = (root=document)=>HG.$$('[data-ic]',root).forEach(el=>{ if(!el.dataset.icDone){ el.insertAdjacentHTML('afterbegin',HG.icon(el.dataset.ic)); el.dataset.icDone='1'; } });

/* ------------------------------------------------------------------
   3. 輸入暫存：LINE 驗證跳轉前存下，回來後還原（只存在本機，不上傳）
------------------------------------------------------------------ */
HG.form = {
  key:()=> 'hg_form_'+location.pathname,
  save(){ try{ const data={}; HG.$$('input[id],select[id],textarea[id]').forEach(el=>{ if(el.dataset.nosave!==undefined) return; data[el.id]=el.type==='checkbox'?el.checked:el.value; }); if(HG.form.extra) data.__extra=HG.form.extra(); sessionStorage.setItem(HG.form.key(),JSON.stringify(data)); }catch(e){} },
  restore(){ try{ const raw=sessionStorage.getItem(HG.form.key()); if(!raw) return false; const data=JSON.parse(raw); sessionStorage.removeItem(HG.form.key()); Object.entries(data).forEach(([id,v])=>{ const el=document.getElementById(id); if(!el) return; if(el.type==='checkbox') el.checked=!!v; else el.value=v; }); if(data.__extra&&HG.form.applyExtra) HG.form.applyExtra(data.__extra); return true; }catch(e){ return false; } },
  extra:null, applyExtra:null
};

/* ------------------------------------------------------------------
   4. LINE 好友門禁
   mode 'hard'：進頁先驗證（與原工具相同）；'soft'：先免費試算，下載圖卡／傳 LINE 時才驗證。
   驗證服務與原工具相同（Google Apps Script），本頁不取得 LINE 個人資料。
------------------------------------------------------------------ */
HG.gate = {
  GAS:'https://script.google.com/macros/s/AKfycbwiIbmZWvNkOZW1wPBSZT1b5MKcfeeU8LtfqOiPZE0gN0VPkxJDguhKmb6rTJnSWWBnCA/exec',
  LINE:'https://line.me/R/ti/p/@604gpqef',
  mode:'hard', key:'hg_line_auth', extraKeys:[], pending:null,
  verified(){ if(HG.isLocal()) return true; try{ return [this.key,'hg_line_auth',...this.extraKeys].some(k=>localStorage.getItem(k)==='true'); }catch(e){ return false; } },
  init(opts={}){
    Object.assign(this,opts);
    const box=document.getElementById('hg-gate'); if(!box) return;
    const p=new URLSearchParams(location.search), st=p.get('nexus_auth');
    const clean=()=>{ try{ history.replaceState({},document.title,location.origin+location.pathname+location.hash); }catch(e){} };
    const restored = HG.form.restore();
    if(st==='success'){ try{ localStorage.setItem(this.key,'true'); localStorage.setItem('hg_line_auth','true'); }catch(e){} clean(); }
    else if(st){ try{ localStorage.removeItem(this.key); }catch(e){} clean();
      this.message(st==='failed_not_friend'?'系統尚未確認您已加入官方好友。請先加入官方好友（或解除封鎖），再按「LINE 驗證」。':st==='cancel'?'您取消了 LINE 授權，可再試一次。':'LINE 驗證暫時未完成，請稍後再試。'); }
    HG.$('[data-gate-line]',box)?.addEventListener('click',()=>window.open(this.LINE,'_blank','noopener'));
    HG.$('[data-gate-auth]',box)?.addEventListener('click',()=>this.redirect());
    HG.$('[data-gate-close]',box)?.addEventListener('click',()=>this.close());
    const closeBtn=HG.$('[data-gate-close]',box); if(closeBtn) closeBtn.style.display=this.mode==='soft'?'':'none';
    if(this.mode==='hard'&&!this.verified()) this.open(); else if(st&&st!=='success'&&this.mode==='soft') this.open();
    if(restored&&typeof opts.onRestore==='function') opts.onRestore();
    let resume=false; try{ resume=sessionStorage.getItem('hg_gate_resume')==='1'; sessionStorage.removeItem('hg_gate_resume'); }catch(e){}
    if(st==='success'&&resume&&typeof opts.resume==='function') setTimeout(opts.resume,300);
  },
  message(t){ const m=HG.$('#hg-gate .msg'); if(m){ m.textContent=t; m.style.display=t?'block':'none'; } },
  open(){ const b=document.getElementById('hg-gate'); if(b){ b.classList.add('open'); document.body.style.overflow='hidden'; } },
  close(){ const b=document.getElementById('hg-gate'); if(b){ b.classList.remove('open'); document.body.style.overflow=''; } },
  redirect(){ HG.form.save(); try{ if(this.pending||this.mode==='soft') sessionStorage.setItem('hg_gate_resume','1'); }catch(e){} this.message('正在前往 LINE 驗證，完成後會回到本頁，已填的數字會保留。'); location.href=`${this.GAS}?state=${encodeURIComponent(location.origin+location.pathname)}`; },
  require(fn){ if(this.verified()) return fn(); this.pending=fn; this.message('下載品牌評估圖卡、傳給專員前，請先加入官方好友並完成 LINE 驗證；試算本身免驗證。'); this.open(); }
};

/* ------------------------------------------------------------------
   5. 品牌評估圖卡（Canvas PNG，1080 寬）
   report = {kind,title,subtitle,highlights:[{label,value}],sections:[{title,rows:[[l,v]]}],lights:[{level,text}],referrer,demo,basis}
------------------------------------------------------------------ */
HG.card = async function(report){
  if(document.fonts?.ready) await Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,2000))]);
  const W=1080,pad=64,inner=W-pad*2;
  const cv=document.createElement('canvas'); cv.width=W; cv.height=10; const c=cv.getContext('2d');
  if(!c) throw new Error('此瀏覽器無法產生圖片，請改用「複製文字」。');
  const F='"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';
  const font=(s,w=400)=>{c.font=`${w} ${s}px ${F}`;};
  const wrap=(t,width,s=25,w=400)=>{font(s,w);const out=[];for(const para of String(t).split('\n')){let line='';for(const ch of Array.from(para)){if(line&&c.measureText(line+ch).width>width){out.push(line);line=ch;}else line+=ch;}out.push(line);}return out;};
  const lightsH=(report.lights||[]).reduce((s,l)=>s+wrap(l.text,inner-60,24).length*34+26,0);
  const secs=(report.sections||[]).map(s=>({title:s.title,rows:s.rows.map(([l,v])=>{const lv=wrap(v,inner-330,24,600),ll=wrap(l,300,22,400);return{ll,lv,h:Math.max(ll.length*32,lv.length*34)+22};})}));
  const head=560, secH=secs.reduce((s,x)=>s+80+x.rows.reduce((a,r)=>a+r.h,0)+18,0);
  const total=head+secH+(lightsH?lightsH+90:0)+400;
  if(total>16000) throw new Error('內容太長，請改用「複製文字」。');
  cv.height=total;
  c.fillStyle='#F8F7F4'; c.fillRect(0,0,W,total);
  // 浮水印
  c.save(); c.fillStyle='rgba(15,23,42,0.035)'; font(40,700);
  for(let y=700;y<total-380;y+=380){c.save();c.translate(90,y);c.rotate(-0.16);c.fillText('宏國地政｜易丞地政',0,0);c.fillText('宏國地政｜易丞地政',520,200);c.restore();}
  c.restore();
  // 頁首
  c.fillStyle='#0F172A'; c.fillRect(0,0,W,390);
  c.fillStyle='#B48A5A'; c.fillRect(pad,58,6,64);
  font(34,700); c.fillStyle='#E7C99F'; c.fillText('宏國地政｜易丞地政',pad+24,100);
  font(22,400); c.fillStyle='#CBD5E1'; c.fillText(report.subtitle||'不動產決策評估',pad+24,140);
  font(54,800); c.fillStyle='#FFFFFF'; c.fillText((report.demo?'【示範】':'')+report.title,pad,240);
  font(22,400); c.fillStyle='#CBD5E1'; c.fillText(report.date+'  ·  '+report.id,pad,292);
  if(report.referrer){ font(22,600); c.fillStyle='#E7C99F'; c.fillText('轉介／備註：'+report.referrer.slice(0,30),pad,336); }
  const hs=(report.highlights||[]).slice(0,3), bw=(inner-(hs.length-1)*16)/Math.max(1,hs.length);
  hs.forEach((h,i)=>{const x=pad+i*(bw+16);c.fillStyle=i===0?'#F4ECE1':'#FFFFFF';c.fillRect(x,420,bw,112);c.strokeStyle='#E7E2D8';c.strokeRect(x,420,bw,112);font(19,500);c.fillStyle='#64748B';c.fillText(h.label,x+18,454);font(30,800);c.fillStyle='#0F172A';wrap(h.value,bw-36,30,800).slice(0,2).forEach((t,j)=>c.fillText(t,x+18,496+j*32));});
  let y=head;
  for(const s of secs){
    c.fillStyle='#FFFFFF'; c.fillRect(pad,y,inner,60); c.fillStyle='#B48A5A'; c.fillRect(pad,y,5,60);
    font(27,700); c.fillStyle='#0F172A'; c.fillText(s.title,pad+22,y+40); y+=80;
    for(const r of s.rows){ font(22,400); c.fillStyle='#64748B'; r.ll.forEach((t,j)=>c.fillText(t,pad+6,y+26+j*32)); font(24,600); c.fillStyle='#0F172A'; r.lv.forEach((t,j)=>c.fillText(t,pad+320,y+26+j*34)); y+=r.h; c.strokeStyle='#E7E2D8'; c.beginPath(); c.moveTo(pad,y-8); c.lineTo(W-pad,y-8); c.stroke(); }
    y+=18;
  }
  if(lightsH){
    font(27,700); c.fillStyle='#0F172A'; c.fillText('風險提醒',pad,y+34); y+=60;
    for(const l of report.lights){ const lines=wrap(l.text,inner-60,24); const h=lines.length*34+16; const col={ok:['#ECF7EF','#15803D'],warn:['#FDF4E7','#B45309'],bad:['#FDECEC','#B91C1C']}[l.level]||['#F1F5F9','#64748B']; c.fillStyle=col[0]; c.fillRect(pad,y,inner,h); c.fillStyle=col[1]; c.beginPath(); c.arc(pad+22,y+26,8,0,Math.PI*2); c.fill(); font(24,500); c.fillStyle='#1E293B'; lines.forEach((t,j)=>c.fillText(t,pad+46,y+34+j*34)); y+=h+10; }
  }
  const b=total-360; c.fillStyle='#0F172A'; c.fillRect(0,b,W,360);
  font(31,700); c.fillStyle='#E7C99F'; c.fillText('下一步，讓專業代書陪您把條件核對清楚。',pad,b+64);
  font(24,500); c.fillStyle='#FFFFFF'; c.fillText('06-2582589  ｜  LINE @604gpqef',pad,b+118);
  font(20,400); c.fillStyle='#CBD5E1'; c.fillText('台南市北區文賢路1080巷11號',pad,b+158);
  font(18,400); c.fillStyle='#94A3B8';
  wrap(report.basis||'工具初估，實際以主管機關核定及個案文件為準。',inner-230,18).slice(0,3).forEach((t,j)=>c.fillText(t,pad,b+214+j*26));
  c.fillText('© '+new Date().getFullYear()+' 宏國地政｜易丞地政'+(report.demo?'｜示範資料':''),pad,b+316);
  const qr=new Image(); qr.src=HG.card.qrSrc||'hg-kit/hg-line-qr.png';
  try{ await qr.decode(); c.fillStyle='#FFFFFF'; c.fillRect(W-pad-176,b+130,176,176); c.drawImage(qr,W-pad-168,b+138,160,160); }catch(e){ font(20,600); c.fillStyle='#E7C99F'; c.fillText('LINE @604gpqef',W-pad-190,b+250); }
  const blob=await new Promise(r=>cv.toBlob(r,'image/png'));
  if(!blob) throw new Error('圖片產生失敗，請改用「複製文字」。');
  return blob;
};

HG.reportMeta = ()=>{ const d=new Date(); return { date:d.toLocaleString('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}), id:'HG-'+d.toLocaleDateString('en-CA',{timeZone:'Asia/Taipei'}).replace(/-/g,'')+'-'+Math.random().toString(36).slice(2,7).toUpperCase() }; };

HG.reportText = r=>{
  const L=[(r.demo?'【示範資料】':'')+'【'+r.title+'】','宏國地政｜易丞地政','評估編號：'+r.id,'產生時間：'+r.date];
  if(r.referrer) L.push('轉介／備註：'+r.referrer);
  L.push('');
  (r.highlights||[]).forEach(h=>L.push(h.label+'：'+h.value));
  L.push('');
  (r.sections||[]).forEach(s=>{L.push('【'+s.title+'】');s.rows.forEach(([a,b])=>L.push(a+'：'+b));L.push('');});
  if(r.lights?.length){L.push('【風險提醒】');r.lights.forEach(l=>L.push(({ok:'○',warn:'△',bad:'●'}[l.level]||'・')+' '+l.text));L.push('');}
  L.push('我想請宏國地政｜易丞地政協助核對上述條件。',r.basis||'本結果為工具初估，實際以主管機關核定為準。','服務專線：06-2582589｜LINE：@604gpqef');
  if(r.tag) L.push('#'+r.tag);
  return L.join('\n');
};

/* ------------------------------------------------------------------
   6. 分享視窗：圖卡預覽（可長按儲存）、下載、複製文字、傳到官方 LINE
------------------------------------------------------------------ */
HG.share = {
  build:null, url:'', blob:null,
  mount(){
    if(document.getElementById('hg-share')) return;
    document.body.insertAdjacentHTML('beforeend',`
<div class="hg-modal" id="hg-share" role="dialog" aria-modal="true" aria-labelledby="hg-share-t"><div class="box">
 <button class="x" type="button" data-close aria-label="關閉">×</button>
 <h3 id="hg-share-t">品牌評估圖卡</h3>
 <p class="hg-note">圖卡與文字只在您的手機產生，不會自動送出。LINE 內開啟時，請<b>長按圖片</b>儲存。</p>
 <label class="hg-field" style="margin-top:8px"><span class="lbl">轉介專員／備註（選填，會印在圖卡上）</span><input type="text" id="hg-ref" data-nosave maxlength="30" placeholder="例：某某房屋 王專員"></label>
 <div id="hg-share-status" class="hg-note" style="margin-top:10px">製作中…</div>
 <img class="preview" id="hg-share-img" alt="品牌評估圖卡預覽" hidden>
 <div class="hg-btns">
  <a class="hg-btn primary" id="hg-dl" download="宏國易丞_評估.png" data-ic="image">下載圖片</a>
  <button class="hg-btn" type="button" id="hg-copy" data-ic="copy">複製文字</button>
  <a class="hg-btn line" id="hg-line" target="_blank" rel="noopener" data-ic="send">傳給宏國專員</a>
 </div>
 <details class="hg-more"><summary>查看文字版</summary><div class="in"><textarea id="hg-share-text" readonly data-nosave></textarea></div></details>
</div></div>`);
    const m=document.getElementById('hg-share'); HG.paintIcons(m);
    m.addEventListener('click',e=>{ if(e.target===m||e.target.closest('[data-close]')) this.close(); });
    document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&m.classList.contains('open')) this.close(); });
    let t; document.getElementById('hg-ref').addEventListener('input',()=>{ clearTimeout(t); t=setTimeout(()=>this.render(),450); });
    document.getElementById('hg-copy').addEventListener('click',()=>this.copy());
  },
  open(build){ this.mount(); this.build=build; document.getElementById('hg-share').classList.add('open'); document.body.style.overflow='hidden'; this.render(); },
  close(){ document.getElementById('hg-share')?.classList.remove('open'); document.body.style.overflow=''; },
  async render(){
    const r=this.build({referrer:document.getElementById('hg-ref').value.trim()});
    const text=HG.reportText(r); document.getElementById('hg-share-text').value=text;
    document.getElementById('hg-line').href='https://line.me/R/oaMessage/%40604gpqef/?'+encodeURIComponent(text);
    const st=document.getElementById('hg-share-status'), img=document.getElementById('hg-share-img'), dl=document.getElementById('hg-dl');
    st.textContent='製作中…';
    try{ const blob=await HG.card(r); if(this.url) URL.revokeObjectURL(this.url); this.url=URL.createObjectURL(blob); img.src=this.url; img.hidden=false; dl.href=this.url; dl.download='宏國易丞_'+(r.fileTag||'評估')+'_'+r.id+'.png'; st.textContent='圖卡已完成。'; }
    catch(e){ img.hidden=true; st.textContent=e.message||'圖卡無法產生，請改用複製文字。'; }
  },
  async copy(){ const ta=document.getElementById('hg-share-text'); try{ await navigator.clipboard.writeText(ta.value); HG.toast('已複製，可貼到 LINE 對話。'); }catch(e){ ta.closest('details').open=true; ta.focus(); ta.select(); try{ document.execCommand('copy'); HG.toast('已複製。'); }catch(_){ HG.toast('請手動選取文字複製。'); } } }
};

/* ------------------------------------------------------------------
   7. 圖表（純 SVG，不需外部套件）
------------------------------------------------------------------ */
  const safeColor = value => /^#[0-9a-f]{3,8}$/i.test(String(value||'')) ? String(value) : '#0F172A';
  HG.chart = {
  donut(el,parts,center='',sub=''){
    const tot=parts.reduce((s,p)=>s+Math.max(0,p.value),0); const R=70,r=44,cx=90,cy=90; let a=-Math.PI/2, paths='';
    if(tot<=0){ paths=`<circle cx="${cx}" cy="${cy}" r="${(R+r)/2}" fill="none" stroke="#E7E2D8" stroke-width="${R-r}"/>`; }
    else parts.forEach(p=>{ const v=Math.max(0,p.value); if(!v) return; const color=safeColor(p.color); const ang=v/tot*Math.PI*2; if(ang>=Math.PI*2-1e-6){ paths+=`<circle cx="${cx}" cy="${cy}" r="${(R+r)/2}" fill="none" stroke="${color}" stroke-width="${R-r}"/>`; return; } const a2=a+ang, lg=ang>Math.PI?1:0; const P=(rad,t)=>[cx+rad*Math.cos(t),cy+rad*Math.sin(t)]; const [x1,y1]=P(R,a),[x2,y2]=P(R,a2),[x3,y3]=P(r,a2),[x4,y4]=P(r,a); paths+=`<path d="M${x1} ${y1}A${R} ${R} 0 ${lg} 1 ${x2} ${y2}L${x3} ${y3}A${r} ${r} 0 ${lg} 0 ${x4} ${y4}Z" fill="${color}"><title>${HG.esc(p.label)}</title></path>`; a=a2; });
    el.innerHTML=`<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><svg viewBox="0 0 180 180" style="width:160px;flex:none" role="img" aria-label="${HG.esc(center+' '+sub)}">${paths}<text x="90" y="88" text-anchor="middle" font-size="18" font-weight="800" fill="#0F172A">${HG.esc(center)}</text><text x="90" y="108" text-anchor="middle" font-size="11" fill="#64748B">${HG.esc(sub)}</text></svg><div class="hg-legend" style="flex-direction:column;flex:1;min-width:160px">${parts.map(p=>`<span><i style="background:${safeColor(p.color)}"></i>${HG.esc(p.label)}${p.note?`<b style="float:right;font-variant-numeric:tabular-nums">${HG.esc(p.note)}</b>`:''}</span>`).join('')}</div></div>`;
  },
  bars(el,items,unit=''){
    const max=Math.max(1,...items.map(i=>Math.abs(i.value)));
    el.innerHTML=`<div role="img" aria-label="比較圖" style="display:flex;flex-direction:column;gap:9px">${items.map(it=>{const w=Math.max(1,Math.abs(it.value)/max*100);return `<div><div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;color:#334155"><span>${HG.esc(it.label)}</span><b style="color:#0F172A;font-variant-numeric:tabular-nums">${HG.esc(it.text??(HG.fmt.yuan(it.value)+unit))}</b></div><div style="height:12px;border-radius:6px;background:#F1EDE5;margin-top:4px;overflow:hidden"><div style="height:100%;width:${w}%;background:${safeColor(it.color)};border-radius:6px;transition:width .45s"></div></div></div>`;}).join('')}</div>`;
  }
};

/* 數字平滑跳動（尊重「減少動態效果」設定） */
HG.animate = (el,to,format)=>{ if(!el) return; const reduce=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; const from=Number(el.dataset.v||0); el.dataset.v=to; if(reduce||!Number.isFinite(from)||!Number.isFinite(to)){ el.textContent=format(to); return; } const t0=performance.now(),d=380; cancelAnimationFrame(el._raf); const step=t=>{ const k=Math.min(1,(t-t0)/d), e=1-Math.pow(1-k,3); el.textContent=format(from+(to-from)*e); if(k<1) el._raf=requestAnimationFrame(step); }; el._raf=requestAnimationFrame(step); };

  HG.lights = (el,list)=>{ el.replaceChildren(...list.map(l=>{ const row=document.createElement('div'); row.className='hg-light '+(['ok','warn','bad'].includes(l.level)?l.level:''); const dot=document.createElement('span'); dot.className='dot'; dot.setAttribute('aria-hidden','true'); const text=document.createElement('span'); text.textContent=String(l.text??l.html??'').replace(/<[^>]*>/g,''); row.append(dot,text); return row; })); };

})();
