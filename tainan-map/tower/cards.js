import {floor,money,unit,date} from './facts.js';
function text(g,str,x,y,size,max,weight=600,color='#143c38'){
  g.fillStyle=color;
  g.font=`${weight} ${size}px "Microsoft JhengHei","PingFang TC",sans-serif`;
  g.fillText(str,x,y,max);
}
function sheet(w,h){
  const out=document.createElement('canvas');out.width=w;out.height=h;
  const g=out.getContext('2d');g.fillStyle='#f8f8f3';g.fillRect(0,0,w,h);
  return [out,g];
}
function credit(g,x,y,w){
  g.fillStyle='#10282dcc';g.fillRect(x,y-24,w,36);
  text(g,'量體示意　© OpenStreetMap contributors',x+12,y,17,w-24,500,'white');
}
export function landscape(b,view){
  const [out,g]=sheet(1200,630);
  g.drawImage(view.snapshot(716,630),484,0);
  const grad=g.createLinearGradient(484,0,648,0);grad.addColorStop(0,'#f8f8f3');grad.addColorStop(1,'#f8f8f300');
  g.fillStyle=grad;g.fillRect(484,0,164,630);
  g.fillStyle='#123a34';g.fillRect(44,49,68,68);
  text(g,'HG',51,94,37,54,800,'#b7e7cb');
  text(g,'台南房產地圖',135,96,34,390);
  text(g,'台南市 '+b.district,46,211,32,460,600,'#437869');
  text(g,b.name||b.door.slice(b.district.length),42,288,56,510,800);
  text(g,`地上 ${b.height} 層   /   ${b.rows.length} 筆成交`,46,367,35,480);
  text(g,b.community?b.address:'點選樓層，看成交與日照',46,428,28,466,500,'#477068');
  g.fillStyle='#9fbeb3';g.fillRect(46,488,432,2);
  text(g,'宏國地政｜易丞地政',46,540,26,440);
  text(g,'實價登錄截至 '+date(b.asOf),46,585,23,440,500);
  credit(g,801,604,399);
  return out;
}
export function portrait(b,view,n,row,url,around){
  const [out,g]=sheet(1080,1350);
  if(view){
    view.reset();g.drawImage(view.snapshot(1080,825),0,0);
    if(around)credit(g,664,803,416);
  }else{
    g.fillStyle='#daeae4';g.fillRect(0,0,1080,825);
    const dh=710/b.height;
    for(let i=1;i<=b.height;i++){
      g.fillStyle=i===n?'#117969':'#7e9797';g.fillRect(338,760-i*dh,404,dh-3);
    }
    text(g,'平面樓層示意',46,776,26,260);
  }
  g.fillStyle='#10282d';g.fillRect(0,825,1080,525);
  text(g,'宏國地政｜易丞地政     /     台南房產地圖',53,895,31,970,500,'#b7e7cb');
  text(g,(b.name?b.name+' · ':'')+b.door+'　'+floor(n),51,990,59,980,800,'white');
  text(g,row?money(row.gross)+'    '+(row.unit?'不含車位 '+unit(row.unit):'單價不列入比較'):'本層無收錄成交',51,1082,53,974,700,'#f3d699');
  text(g,(row?date(row.date)+' 成交　':'')+'實價登錄截至 '+date(b.asOf),53,1152,32,967,500,'#f6f7ee');
  text(g,'大樓外觀與周邊高度為示意，戶別位置未標示。',53,1216,28,974,500,'#b9cdca');
  text(g,url,53,1301,26,970,500,'#f6f7ee');
  return out;
}
