// Domain vocabulary only. Collapse equivalent forms before scoring any topic.
const chars=new Map('这這 栋棟 门門 个個 几幾 卖賣 买買 万萬 价價 层層 楼樓 总總 顶頂 远遠 车車 铁鐵 过過 里裡 后後 现現 说說 预預 赚賺 阳陽 头頭 晒曬 处處 龄齡 旧舊 满滿 间間 时時 问問 转轉 贷貸 数數 银銀 费費 进進 录錄 实實 盖蓋 离離 户戶 涨漲 张張 线線 长長 么麼 会會 对對 还還 吗嗎 无無 没沒 坏壞 卫衛 让讓 愿願 补補 润潤 听聽 讲講 点點 资資 贴貼 议議 历歷 计計 迟遲 临臨 凯凱 骑騎 办辦 顺順 种種 觅覓 积積 纪紀 记記 网網 约約 产產 伙夥 购購 财財 备備 条條 风風 帮幫 样樣 开開 难難 运運 医醫 较較 带帶 飞飛 机機 优優 设設 响響 们們 电電 关關 险險 额額 够夠 干乾 货貨 欢歡 变變 报報 块塊 换換 净淨 并並 质質 询詢 结結 刚剛 担擔 冲沖 装裝 选選 凉涼 尽盡 断斷 图圖 库庫 验驗 谁誰 湿濕 经經 业業 续續 为為 钱錢 锁鎖 别別 从從 应應 毕畢 发發 传傳 紧緊 认認 适適 轻輕 轨軌 争爭 证證 组組 当當 两兩 闭閉 脱脫 脏髒 马馬 挡擋 压壓 税稅 单單 脚腳 温溫 边邊 号號 盘盤 抢搶 赶趕 忧憂 挤擠 语語 简簡 怀懷 减減 亲親 仅僅 载載 规規 绿綠 跃躍 属屬 讯訊'.split(' ').map(s=>[...s]));
const words={
  latest:'最新',last:'最近',recent:'最近',newest:'最新',deal:'成交',deals:'成交',sales:'成交',sale:'成交',transactionprice:'成交價',cheaper:'比較便宜',recently:'最近',dealtime:'成交日',solar:'日照',distance:'距離',sunset:'夕陽',metro:'捷運',railway:'鐵路',resell:'轉手',sold:'成交',transaction:'成交',
  price:'價',min:'最低',minimum:'最低',cheapest:'最便宜',lowest:'最低',max:'最高',budget:'預算',diff:'價差',difference:'價差',gap:'價差',
  floor:'樓',floors:'樓',f:'樓',high:'高',low:'低',p:'坪',ping:'坪',w:'萬',per:'每',flip:'轉手',resale:'轉手',
  age:'屋齡',yr:'年',yrs:'年',years:'年',old:'老',year:'年',built:'完工',sun:'日照',sunlight:'日照',sunshine:'日照',west:'西',light:'採光',
  station:'車站',train:'火車',mrt:'捷運',thsr:'高鐵',km:'公里',m:'公尺',minutes:'分鐘',mins:'分鐘',loan:'貸款',rent:'租金',roi:'投報率'
};
const speech=[
  [/[程承成陳城誠層沉][交教膠較郊焦跤]/g,'成交'],[/最[進近晉]/g,'最近'],[/實[架假價]登[入陸錄]|時價登[錄陸]/g,'實價登錄'],
  [/[玉欲遇育預]算/g,'預算'],[/(?:單|總|房)[架假駕]/g,s=>s[0]+'價'],[/價[擦叉]/g,'價差'],[/車[胃味衛]/g,'車位'],
  [/[屋烏物五][林靈鈴令玲零齡寧]/g,'屋齡'],[/完[公功工]/g,'完工'],[/樓[成曾]/g,'樓層'],[/[大高低]嘍/g,s=>s[0]+'樓'],
  [/[一每][平瓶評]/g,s=>s[0]+'坪'],[/便[誼宜怡疑移一]/g,'便宜'],[/[專轉賺][手守收首]/g,'轉手'],[/[西溪細夕吸希稀][曬晒賽塞嗮篩]/g,'西曬'],
  [/直[設射]/g,'直射'],[/[車徹扯][站戰佔]/g,'車站'],[/[開火騎]徹/g,s=>s[0]+'車'],[/鐵[戰佔]/g,'鐵站'],[/分[中種鍾鐘]/g,'分鐘'],
  [/[管館][理裡里]費/g,'管理費'],[/清[結潔]費/g,'清潔費'],[/[塞賽]車/g,'塞車'],[/[戴帶貸][款到幾得]/g,s=>'貸'+s[1]],
  [/(?<=[\d十百千一二三四五六七八九零兩])(?:腕|碗|晚|玩)/g,'萬'],[/([十百千一二三四五六七八九零兩\d])摳/g,'$1元']
];
export function normalize(input){
  let q=Array.from(String(input).normalize('NFKC').toLowerCase(),c=>chars.get(c)||c).join('')
    .replace(/[a-z]+/g,w=>words[w]||w).replace(/(\d)[,，](?=\d{3})/g,'$1')
    .replace(/[ㄅ-ㄩˊˋ˙ˇ]/g,c=>c==='ㄅ'?'不':'').replace(/[^\p{L}\p{N}.]/gu,'');
  for(const [pattern,sub] of speech)q=q.replace(pattern,sub);
  return q.replace(/臺/g,'台').replace(/劃算/g,'划算').replace(/產權年齡|屋年齡/g,'屋齡').replace(/房[零林靈齡]/g,'房齡').replace(/站[排牌]/g,'站牌');
}
const digits='零一二三四五六七八九';
function numeric(raw){
  if(/^\d+(?:\.\d+)?$/.test(raw))return Number(raw);
  let total=0,n=0,place=1,zero=false;
  for(const ch of raw.replace(/兩/g,'二').replace(/〇/g,'零')){
    if(digits.includes(ch)){n=n*10+digits.indexOf(ch);if(ch==='零')zero=true}
    else{
      place={千:1000,百:100,十:10}[ch];total+=(n||1)*place;n=0;zero=false;
    }
  }
  return total+(place>10&&!zero&&n<10?n*place/10:n);
}
const funds=/預算|預[計備]|手[頭上邊裡]|口袋|資金|存款|身上|湊|能出|最多出|有個|抓個|抓[在約]|只有|上限|不超過|能買|能看|可以買|買得[到起]|買到|買[哪幾]|拿得出|夠不夠|內可|以下|以內|左[右又]|上下|內有|內能/;
function amountOf(q){
  for(const m of q.matchAll(/(\d+(?:\.\d+)?|[一二兩三四五六七八九十百千零〇]+)/g)){
    const next=q.slice(m.index+m[0].length),n=numeric(m[0]);
    if(m.index&&/[幾數]/.test(q[m.index-1]))continue;
    if(!n||/^(?:年|歲|樓|層|月|筆|坪|次|分鐘|米|公尺|公里|成)/.test(next))continue;
    if(/^萬/.test(next)||n>=50&&(funds.test(q)||/哪幾[樓層]|幾[樓層]|成交過|看[哪幾]/.test(q)))return n;
  }
}
const unsupported=[
  /漏[水雨]|滲[水漏]|壁癌|發[霉黴]|潮[濕溼]|海砂|氯離子|淹水|積水|管線|屋況|裂縫|結構|耐震|地震|輻射|修繕|違建|漏不漏|會漏|水管|電線|管路|防水|瑕疵|凶宅|兇宅|命案|事故|意外|出.{0,3}事|跳樓|鬧鬼|死過|過世|輕生|自殺|不乾淨|阿飄|治安|刑案|嫌惡|風水/,
  /裝[璜潢修]|翻修|翻新|整修|改建|傢?[具俱]電|家具|傢俱|家電|管理[費員]|管[委理]會|物業|清潔費|垃圾|回收車|代收|顧門|保全|包裹|寵物|養[狗貓]|公設比|公設維護|車位費|電梯|很吵|吵|噪[聲音]|聲音|安靜|隔音|臭味|空污|蚊子|漏電/,
  /急.{0,2}(?:賣|售|脫手|讓)|拋售|(?:屋主|賣方|房東).{0,10}(?:願|想賣|要賣|肯|讓|談|急|底|缺錢|缺現|降|開價|出售|接受|同意)|開價|開多少|能殺|好談|議不議|底價|可售|求售|在售|現在.{0,5}賣[幾多]|(?:目前|現在|正在|還有|有沒有|還|誰|哪戶|幾戶|有)[^。]{0,4}在賣|肯賣|出售中|有[無沒].{0,3}要賣|賣不賣|賣得掉|讓價|可[否以]談|談[不的得下到]|[砍殺議喊出還降]價|[砍殺議]多少|斡旋|仲介費|能談|打折|便宜賣|折扣|行情預測|待售|願意賣|議空間|有沒有房|可不可以賣/,
  /明年|後年|過幾年|幾年後|漲|跌|增值|升值|保值|套牢|崩盤|投報|投資(?!客)|預測|貸|頭期|自備款|自備金|利率|銀行|融資|幾成|成數|月付|寬限期|每月還|分期|租[金屋客約賃給出多幾]|能租|房租|包租|好租|開發|重劃|都更|空地|建案規劃|要蓋|會蓋|(?:以後|將來|未來|之後).{0,15}(?:蓋|擋|建|遮|日照|行情|房價|多少錢|價格)|新建.{0,8}(?:擋|遮)|遮住|蓋.{0,8}(?:擋|遮)|會不會擋|會不會遮|擋光|施工|稅金|稅費|服務費|稅率|房地合一/,
];
function missing(q,amount){
  const topic=q.replace(/(?:不必|不要|不用|不需|不問|不看|不算)(?:算|查|看|考慮|估)?(?:步行|走路|行走|騎車|開車|車程)(?:路線|時間|距離)?/g,'');
  if(unsupported.some(re=>re.test(topic)))return true;
  // Distance is known. Mode, route and journey time are not. Merely mentioning a commute is context.
  if(/塞車|塞不塞|[會不]塞|路況|接駁|直達|公車班|幾站|轉乘|車程|交通時間|路線|紅綠燈|尖峰/.test(topic))return true;
  if(/(?:車|騎|路|站|交通|步行|開到|開去|走到|通勤|搭乘|到達|捷運|高鐵)/.test(topic)&&
    /分鐘|幾分|多久|小時|多快|多久到|要走|怎麼[走搭去]|時間|開車|騎[機車到去過]|步行|走路|徒步|幾站|要幾分|多長時間/.test(topic))return true;
  if(/(現在|目前|今天).{0,6}(?:能不能買到|買得到嗎|買得到嘛)/.test(q)&&!/曾經|以前|過去|成交過/.test(q))return true;
  if(!amount&&/買得[到起]|買不買得[到起]|能不能買到/.test(q))return true;
  return false;
}
// Each cue contributes once. Specific combinations outweigh general transaction words.
const topics={
  recent:[[7,/最新|最後一|上[一次回筆]|剛[成交賣售]|新成交|最近(?!的?(?:[火高]?車站|捷運|高鐵))/],[4,/成交|實登|實價|交易|登錄|賣掉/],[3,/賣(?:了)?(?:多少|幾萬)|[一每]坪(?:多少|幾萬)|總價|單價|成交價/],[3,/近期|近[一半幾三六12]+[年月]|上個月|前陣子|啥時|哪時|成交日/]],
  diff:[[9,/高.{0,10}低|低.{0,10}高|頂[樓層].{0,12}[樓層]|[樓層].{0,12}頂[樓層]|樓上.*樓下|樓下.*樓上|上下樓|最上面|高一點.*樓下|卡高.*樓下/],[6,/價差|差價|差額|落差|差距|相差|差[多幾]|差足|差很|差不多遠/],[5,/[樓層].{0,14}[樓層].{0,12}(?:比|差|貴|多|少)|高[層樓].*貴|[高低]樓.*比較|爬一層|每[高差上]一[樓層]/],[3,/相比|比起來|一起比|差多少|較貴|差幾萬|比.+貴/]],
  cheap:[[11,/最[俗省低便划]|便宜|[較卡尚]俗|俗擱|低價在|便價|低點|低單價|墊底|倒數|最後一名|特別低|最少|最划算/],[4,/最低價|划算|便[宜誼]|最低|最俗|哪[一個]?樓.{0,5}低|最省/],[3,/哪[一個]?[樓層]|幾樓|史上|歷來/]],
  budget:[[3,funds],[4,/成交過|曾經|過去|以前|歷史|買得到|買到|看得起|找得到|有賣過|有沒有賣過/],[4,/哪.{0,4}[樓層]|幾[樓層]|能買|哪些|買[得不]|符合/]],
  sun:[[11,/西曬|日照|陽光|太陽|採光|采光|曬|光線|直射|日頭|夕陽|日落|日出|陽台.*光/],[6,/朝[東西南北]|西向|向西|西斜|照進|西邊|曝曬|窗向/],[4,/下午|上午|下晝|早上|西面|白天|怕熱|夏天|冬天|幾點/]],
  station:[[10,/車站|捷運|火車|高鐵|台鐵|臺鐵|鐵路站|客運站|站牌|轉運站|最近的站/],[6,/直線|公里|公尺|距離|多遠|遠不遠|離.{0,9}站|距.{0,9}站/],[3,/搭車|坐車|到站|離站|車程|附近|遠|近不近/]],
  age:[[11,/屋齡|房齡|蓋好|完工|竣工|落成|建築年|建物完成|屋幾年|屋多老|何時蓋|哪年蓋|什麼時候蓋|幾年.*蓋|蓋[了多久幾]|哪年建/],[7,/幾歲|幾年[了啦老的屋房樓]|幾年$|多老|多久的房|有多舊|幾年屋|幾冬|幾年歷史|新古屋/],[4,/民國|哪一年|年份|老舊|中古屋|幾年/]],
  resale:[[12,/轉[手售賣讓]|換手|易手|同[一個]*[戶間套房]|又賣|再賣|買進.*賣|前後.*賣|賣[過了掉]*[二兩2好幾多]次|重複[交易成交]|二次交易|前手|上手|再次成交|再度成交|同一門牌|買.{0,5}後.{0,4}賣/],[7,/前後|[二兩2]次|賺[了幾多]|差價賺|賺多少|買賣兩|轉售/],[3,/賺|賠|轉了|獲利|賣掉|加價/]]
};
export function interpret(input){
  const q=normalize(input),amount=amountOf(q);
  if(missing(q,amount))return {kind:'none'};
  const points={};
  for(const [name,signals] of Object.entries(topics)){
    points[name]=signals.reduce((n,[weight,pat])=>n+(pat.test(q)?weight:0),0);
  }
  if(amount)points.budget+=amount>=50?10:4;
  else points.budget=Math.min(5,points.budget);
  if(/最近.{0,3}(?:站|車站|火車站|高鐵)/.test(q))points.recent=Math.min(4,points.recent);
  if(!/車站|捷運|火車|高鐵|台鐵|臺鐵|站|鐵路/.test(q))points.station=Math.min(4,points.station);
  if(!/樓|層|高低|頂|樓上|價差|差價/.test(q))points.diff=Math.min(4,points.diff);
  if(/前後|轉手|同[一個]*[戶間]|買.{0,5}又賣/.test(q))points.resale+=4;
  const sorted=Object.keys(points).sort((a,b)=>points[b]-points[a]);
  const [top,runner]=sorted;
  if(points[top]<6||points[top]-points[runner]<3||(top==='budget'&&!amount))
    return {kind:'uncertain',choices:sorted.slice(0,points[sorted[2]]>0?3:2)};
  return {kind:top,...(top==='budget'?{amount}:{})};
}
