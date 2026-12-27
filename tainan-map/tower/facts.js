import {interpret} from './intent.js';
export const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const date=s=>s?.startsWith('?')?'日期待核（'+s.slice(1)+'）':s?.replaceAll('-','/')||'日期未載';
export const floor=n=>n<0?'地下 '+(-n)+' 樓':n+' 樓';
const number=new Intl.NumberFormat('zh-TW',{maximumFractionDigits:4});
export const money=n=>n>0?number.format(n/10000)+' 萬':'總價未載';
export const unit=n=>n?n.toFixed(2)+' 萬／坪':'暫無單價可參考';
export const recent=b=>b.rows.find(r=>r.unit&&r.level>0)||b.rows.find(r=>r.level>0)||b.rows[0];
export function median(rows){
  const list=rows.map(r=>r.unit).sort((a,b)=>a-b),n=list.length;
  return (list[Math.floor(n/2)]+list[Math.floor((n-1)/2)])/2;
}
export function gap(b){
  const mid=b.height/2,eligible=b.rows.filter(r=>r.unit&&r.level>0);
  const low=eligible.filter(r=>r.level<=mid),high=eligible.filter(r=>r.level>mid);
  const delta=median(high)-median(low);
  const groups=`以 ${Math.floor(mid)} 樓為低樓上限，低樓 ${low.length} 筆、高樓 ${high.length} 筆。`;
  return {eligible,text:groups+(!low.length||!high.length?'高樓和低樓都要有單價可參考，才能算價差。':
    `高樓單價中位數（不含車位） ${unit(median(high))}，低樓 ${unit(median(low))}，每坪${Math.abs(delta)<.005?'相近':(delta>0?'高 ':'低 ')+Math.abs(delta).toFixed(2)+' 萬'}。成交時間和屋況也會影響價差。`)};
}
export const pairSale=r=>({id:r.serial,date:r.date,label:floor(r.floor)+(r.unitSuffix||'')});
export function booking(b,pair,picked=[]){
  const context={v:1,district:b.district,doorId:b.id,address:b.community?b.address:b.door,kind:pair?.type||'door'};
  if(pair){context.a=pairSale(pair.first);context.b=pairSale(pair.second)}
  // 自選只代表要核對的成交，不能推斷同戶轉手或不同戶。
  if(picked.length){
    context.picked=picked.length;
    context.a=picked[0];
    if(picked[1])context.b=picked[1];
  }
  return 'https://homegoestate.github.io/line-member-booking/#'+new URLSearchParams({map:JSON.stringify(context)});
}
export const prompts=['最近成交多少？','高樓和低樓差多少？','哪一層最便宜？','預算 1,000 萬成交過哪些樓層？','下午會不會西曬？','離車站多遠？','幾年的房子？','同一戶轉手差多少？'];
export function answer(b,q,light,around,today){
  const {kind,amount,choices}=interpret(q);
  if(kind==='uncertain')return {kind,text:'我不確定你想問哪一項。請選一個最接近的問題。',choices:choices.map(k=>prompts[['recent','diff','cheap','budget','sun','station','age','resale'].indexOf(k)]),evidence:''};
  const rows=b.rows,eligible=rows.filter(r=>r.unit);
  if(kind==='none')return {kind,text:'這裡沒有這項資料。可以查過去的成交、屋齡、日照試算和已收錄的車站直線距離。',unknown:true,evidence:''};
  function proof(list=rows){
    const days=list.map(r=>r.date).filter(d=>d&&!d.startsWith('?')).sort();
    return `依據 ${list.length} 筆成交${days.length?'，'+date(days[0])+(days[0]!==days.at(-1)?' 至 '+date(days.at(-1)):''):'，無已核對日期'}。資料截至 ${date(b.asOf)}。`;
  }
  const reply=(text,list)=>({kind,text,evidence:proof(list)});
  if(kind==='budget'){
    const pass=rows.filter(r=>r.gross>0&&r.gross<=amount*10000);
    const levels=[...new Set(pass.map(r=>r.level))].sort((a,b)=>a-b);
    return reply(`成交總價在 ${amount} 萬以內${pass.length?'的有 '+levels.map(floor).join('、')+'，共 '+pass.length+' 筆，含無法比較單價的成交。':'的紀錄有 0 筆。'}歷史成交不代表現在的開價。`,pass.length?pass:rows);
  }
  if(kind==='resale'){
    const pairs=b.pairs.filter(p=>p.type==='repeat').sort((a,b)=>b.second.date.localeCompare(a.second.date));
    if(!pairs.length)return reply('這個畫面沒有可核對的同戶轉手紀錄。同樓層可能有不同戶。');
    const p=pairs.find(p=>p.status==='comparable')||pairs[0],a=p.first,z=p.second,d=z.grossTwd-a.grossTwd;
    return reply(`${floor(a.floor)}${a.unitSuffix||''}，${date(a.date)} 成交 ${money(a.grossTwd)}，${date(z.date)} 成交 ${money(z.grossTwd)}，後一次總價${d===0?'相同':(d>0?'多 ':'少 ')+money(Math.abs(d))}。${p.status==='reference'?'這組僅供參考，戶別仍需核對。':''}總價差未扣成本。`,[a,z]);
  }
  if(kind==='sun')return {kind,text:'室內採光要看窗向與遮擋，請以現場為準。'+light,evidence:'依門牌或社區座標和太陽位置推算。'+proof()};
  if(kind==='station'){
    const station=around?.places.filter(p=>p.type==='車站').sort((a,b)=>a.distance-b.distance)[0];
    return reply(!around?'這一帶的周邊圖資還沒加入，無法確認距離。':station?`已收錄的車站中，${station.name} 最近，直線約 ${station.distance} 公尺。步行距離要依道路確認。圖資日期 ${date(around.asOf)}。`:'650 公尺內的圖資沒有收錄車站，無法確認最近的車站。');
  }
  if(kind==='age'){
    if(!b.completed)return reply('這個門牌的完工年無法確認，不能推算屋齡。');
    if(b.completed.length===4)return reply(`成交資料記載 ${b.completed} 年（民國 ${Number(b.completed)-1911} 年）完工，至 ${today.slice(0,4)} 年約 ${Number(today.slice(0,4))-Number(b.completed)} 年。`);
    const age=Number(today.slice(0,4))-Number(b.completed.slice(0,4))-(today.slice(5)<b.completed.slice(5)?1:0);
    return reply(`完工日 ${date(b.completed)}，截至 ${date(today)} ${age>=0?'屋齡滿 '+age+' 年。':'尚待核對。'}`);
  }
  if(kind==='diff'){const g=gap(b);return reply('以下按高低樓層分組比較。'+g.text,g.eligible.length?g.eligible:rows)}
  if(kind==='cheap'){
    const r=eligible.reduce((v,r)=>!v||r.unit<v.unit?r:v,null);
    return reply(r?`以每坪單價（不含車位）看，最低是 ${floor(r.level)}，${date(r.date)} 成交 ${unit(r.unit)}，總價 ${money(r.gross)}。`:'沒有能核對的每坪單價（不含車位），無法判定。',eligible.length?eligible:rows);
  }
  if(kind==='recent'){
    const r=rows[0];
    if(!r)return reply('這個門牌目前沒有可定位的成交。');
    if(!r.date||r.date.startsWith('?'))return reply('成交日期待核，無法確認先後。');
    const other=!r.unit&&eligible[0];
    return reply(`最新一筆在 ${date(r.date)}，${floor(r.level)}，總價 ${money(r.gross)}。車位記載為「${r.parking}」。${r.unit?'每坪單價（不含車位）'+unit(r.unit):r.reason+'，這筆不列入單價比較'}。`+
      (other?`最近一筆有單價可參考的成交在 ${date(other.date)}，${floor(other.level)}，不含車位 ${unit(other.unit)}。`:''),other?[r,other]:[r]);
  }
  throw Error('unexpected intent');
}
