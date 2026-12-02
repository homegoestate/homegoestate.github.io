(() => {
  'use strict';

  const topics = {
    samples:'社區建築腳下的小燈', pairs:'門牌的成交比較標籤', registry:'全市色階與社區群組',
    doors:'門牌圖釘與金色外框', building:'立體樓層的小綠點', population:'人口地圖的深淺',
    life:'地方生活圖示', ground:'斷層色帶、下陷線與測站', environment:'液化、紅黃單與日照', market:'市況表的樣本數'
  };
  const fmt = n => Number(n).toLocaleString('zh-TW');
  const rawData = 'https://plvr.land.moi.gov.tw/DownloadOpenData';
  const auditReport = 'https://github.com/homegoestate/homegoestate.github.io/blob/main/docs/TAINAN_MAP_BUYER_CHECK.md';
  const node = (tag,text,cls) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent=text;
    if (cls) el.className=cls;
    return el;
  };
  function source(text,url) {
    if (!url) return document.createTextNode('');
    const target = new URL(url,location.href);
    if (!['https:',location.protocol].includes(target.protocol)) return document.createTextNode('');
    const a=node('a',text+' ↗');a.href=target.href;a.target='_blank';a.rel='noopener noreferrer';a.dataset.legendSource='';
    return a;
  }
  function trigger(topic,label='怎麼判定？') {
    const button=node('button',label,'buyer-legend-link');
    button.type='button';button.dataset.buyerLegend=topic;button.setAttribute('aria-haspopup','dialog');
    return button;
  }
  let dialog,body,chooser,opener,contextProvider;
  function ensureDialog() {
    if (dialog) return;
    dialog=node('dialog');dialog.id='buyerLegendDialog';dialog.setAttribute('aria-labelledby','buyerLegendTitle');
    const header=node('header'),title=node('h2','小燈怎麼判定？'),close=node('button','關閉');
    title.id='buyerLegendTitle';close.type='button';close.dataset.legendClose='';close.onclick=()=>dialog.close();
    header.append(title,close);
    const scroll=node('div',null,'buyer-legend-scroll'),label=node('label','我想了解的圖例');
    chooser=node('select');chooser.id='buyerLegendTopic';label.htmlFor=chooser.id;
    for (const [value,text] of Object.entries(topics)) chooser.add(new Option(text,value));
    chooser.onchange=()=>{render(chooser.value);scroll.scrollTop=0;};
    body=node('section');body.id='buyerLegendBody';
    scroll.append(label,chooser,body);dialog.append(header,scroll);document.body.append(dialog);
    dialog.addEventListener('close',()=>{if(opener?.isConnected) opener.focus({preventScroll:true});});
  }
  function heading(text) {body.append(node('h3',text));}
  function paragraph(text) {body.append(node('p',text));}
  function line(label,text,swatch) {
    const block=node('div',null,'buyer-legend-line'),title=node('strong',label);
    if(swatch){const mark=node('i');mark.style.backgroundColor=swatch;mark.setAttribute('aria-hidden','true');title.prepend(mark);}
    block.append(title,node('p',text));body.append(block);
  }
  function links(...anchors) {
    const nav=node('div',null,'buyer-legend-sources');nav.append(...anchors);body.append(nav);
  }
  function renderSamples(meta,ctx) {
    heading('小燈看的是有幾筆成交能算均價');
    line('青綠點｜5 筆以上','有足夠筆數顯示這段期間的平均單價。每筆權重相同。','#087f82');
    line('灰綠點｜1–4 筆，或 0 筆','1–4 筆另列「少量成交均價」。0 筆或均價缺值時顯示資料不足。點進社區可分清楚。','#8caaa8');
    if (ctx) {
      const section=node('section',null,'buyer-legend-context');section.dataset.legendSampleContext='';
      section.append(node('h4',ctx.name+' · '+ctx.category),node('p','目前選擇'+ctx.period+'，'+ctx.start+' 至 '+ctx.end+'。'));
      for (const description of ctx.summary) section.append(node('p',description));
      if (ctx.showRows) {
        const show=node('button','核對本社區逐筆明細');show.type='button';show.dataset.legendTransactions='';
        show.onclick=()=>{dialog.close();ctx.showRows();};section.append(show);
      }
      body.append(section);
    }
    heading('哪些成交算得進去？');
    paragraph('先核對社區門牌、成交類型與日期。「匹配」是找到的成交，「可比」才算進均價。明載親屬買賣、只移轉建物、基地為租用、漏水折價、車位無法拆算，或交易早於可確認完工日時，都保留原始成交並寫明排除理由。');
    paragraph('買賣有兩位權利人，單憑人數無法認定是親屬。若備註寫含車、原欄卻登記零車位，價格先列待核。');
    for (const [key,label] of [['12m','近 12 個月'],['36m','近 36 個月'],['all','歷史']]) {
      const period=meta.periods?.[key];
      if (period) line(label,period.start+' 至 '+period.end+'。');
    }
    paragraph('期間從資料快照往前算。歷史均價涵蓋不同市況。要查某一樓的成交，請看門牌明細內兩筆的日期、面積、車位與原始登錄。');
    heading('準確性可以驗到哪裡？');
    paragraph('可以重算成交筆數、每筆扣車單價和算術平均，再核對燈色。本站沒有用獨立樣本校準估價誤差或預測命中率。5 筆門檻只決定怎麼顯示，沒有對應的準確率。');
    const audit = window.BuyerSampleAudit;
    if (audit && audit.catalogSha256 === window.CATALOG_MANIFEST?.summary.sha256) {
      line('這一版已核對什麼？',audit.asOf+' 快照共收錄 '+fmt(audit.transactions)+' 筆社區成交。逐筆對照 '+fmt(audit.sourceFiles)+' 份內政部原檔的交易編號、移轉標的與備註，其中 '+fmt(audit.priced)+' 筆另以原始價款和面積重算每坪單價。');
      paragraph('全市 '+fmt(audit.communities)+' 個展示社區，按成交類型和期間核算 '+fmt(audit.periodCategories)+' 組筆數與均價。可在社區明細查看哪些成交納入計價，以及其餘成交的排除原因。');
      links(source('讀本期查核結果',auditReport),source('原檔及正負對照核查程式','https://github.com/homegoestate/homegoestate.github.io/blob/main/scripts/check-map-community-sample-sources.py'),source('社區統計與燈號核算程式','https://github.com/homegoestate/homegoestate.github.io/blob/main/scripts/check-map-community-samples.cjs'));
    }
    links(source('內政部實價登錄查詢','https://lvr.land.moi.gov.tw/'),source('內政部成交原檔',rawData));
  }
  function renderPairs() {
    heading('先看這兩筆能回答什麼');
    paragraph('只要有一組達標，門牌就標「可逐筆比較」。即使全部都是同一戶先後兩次成交，這個門牌也會亮綠標。要問高一層差多少，請看「相鄰樓層」達標幾組，再看選到的那兩筆。');
    const card=opener?.closest('.buyer-comparison');
    if (card) {
      const p=card.querySelector('.buyer-kind'),inventory=card.querySelector('.buyer-inventory p');
      const selected=p?.firstChild?.textContent;
      if (inventory) line('目前門牌',inventory.textContent+(selected ? ' 選到「'+selected+'」。' : ''));
    }
    line('綠標｜可逐筆比較','相鄰樓要能確認門牌及棟別、戶尾相同、兩筆都在二樓以上、90 天內、扣車後面積差不超過 1%。另一種是同樓同戶歷次成交，日期不同、扣車後面積差不超過 0.1%，觀察兩次成交之間的變化。','#e2efde');
    line('黃標｜僅供參考','相鄰樓放寬到 365 天、扣車後面積差不超過 5%，戶尾須相同或兩筆都未載。若只有文字門牌或棟別待核，也只列參考。同層不同戶須兩個戶尾都有登錄、90 天內且面積差不超過 5%，只能看同層單價。','#f7edd4');
    line('灰標｜無法配對','點「本門牌的成交篩選紀錄」看筆數及排除原因。例如透天整棟、移轉多棟或缺少可拆算車位。門牌的歷次成交可供核對移轉範圍。','#e9eded');
    heading('兩筆都要過的條件');
    paragraph('交易標的為房地且只有一棟建物，明載住家用途、地上單一樓層、完工後成交、原備註空白。兩筆的格局、隔間、車位數與類型皆相同。先從總價及面積扣掉車位，再核對官方單價。');
    paragraph('點成交日期下方「第幾列」可開原檔，依交易編號對照。即使兩筆同日、同戶尾，也無法從空白備註確認買賣雙方獨立、棟向或裝潢相同。這一組的差額只描述這兩筆。');
    links(source('內政部買賣原檔',rawData),source('讀本期查核結果',auditReport));
    const examples=node('p'),link=node('a','看各行政區實際成交與不足原因 →');
    link.href='?view=examples';link.target='_blank';link.rel='noopener';link.dataset.legendExamples='';
    examples.append(link);body.append(examples);
  }
  function render(topic) {
    const meta=window.PILOT_DATA?.meta || {},pop=window.AtlasPopulation,life=window.LIFE_DATA;
    body.replaceChildren();body.dataset.topic=topic;chooser.value=topic;
    if (topic==='samples') return renderSamples(meta,contextProvider?.(opener));
    if (topic==='pairs') return renderPairs();
    if (topic==='registry') {
      heading('色階和立體柱高看本區收錄的社區數');
      paragraph('每區按名冊筆數分為 0、1–14、15–59、60–149、150–299、300 筆以上。平面圖用深淺，立體圖用色帶與高低。這是社區數量，沒有用面積換算密度。');
      line('放大後的數字','附近幾個社區擠在一起時，大數字是社區數，小字「有樣本」合計有 1 筆以上可比且能顯示均價的社區。可從群組點進每一個社區。');
      line('各種建築外形','名冊 1–5 樓、6–14 樓、15 樓以上畫成不同建築，缺樓層另用中性圖示。窗格是示意，金色外框用來辨識目前選取項目。');
      paragraph('使用臺南市工務局公寓大廈管理組織清冊，檔名所載截至 '+(meta.registrySnapshot?.fileAsOf||'日期待核')+'。圖台或門牌是位置依據，採主號或鄰近門牌推估的社區會標明。');
      links(source('工務局管理組織清冊',meta.sources?.find(s=>s.label.includes('工務局')&&s.label.includes('清冊'))?.url),source('內政部行政區界','https://data.gov.tw/dataset/7441'));
    } else if (topic==='doors') {
      heading('門牌圖只在位置能核對時畫圖釘');
      line('綠色圖釘','一個已核對位置的門牌。點下去才會看到是否有適合比較的成交。','#266345');
      line('褐色數字與金框','數字是畫面上相近的門牌數。金框是目前定位或指到的項目。','#85481d');
      paragraph('只核到官方成交文字門牌的資料列在行政區清單，保留「無獨立圖釘」。可用路名和號碼搜尋。要查位置依據，核對 114 年市府門牌表與內政部成交原列。');
      links(source('臺南市 114 年門牌資料',meta.unitDoorplateSource?.url),source('內政部成交原檔',rawData));
    } else if (topic==='building') {
      heading('這層亮綠點，表示有登錄過成交');
      line('綠點','依目前載入的門牌與成交條件，該層至少有一筆可辨識的成交紀錄。即使該筆單價被排除，仍可能有點。','#aeedce');
      line('金色樓板','目前選取的樓層。下方明細可核對日期、筆數與逐筆金額。','#ffcc78');
      paragraph('立體量體採等樓高示意。缺少可靠總層數時僅列已揭露樓層。旁邊的太陽圖示依日期、時間與位置推算方位。採光仍受窗向、陽台和鄰棟遮蔽影響。');
      links(source('內政部成交原檔',rawData),source('臺南市府 3D 建物圖台','https://landmap.tainan.gov.tw/gis/?fun=3ds'));
    } else if (topic==='population') {
      heading('顏色分的是戶籍人口數');
      paragraph('按各區總人口分為未滿 1 萬、1 萬至未滿 3 萬、3 萬至未滿 5 萬、5 萬至未滿 10 萬及 10 萬以上。占比用本區人數除以全市戶籍人口。它反映戶籍登記，無法量出白天人流或購屋需求。');
      if(pop) line(pop.periodLabel,Object.keys(pop.districts).length+' 區合計 '+fmt(pop.total)+' 人。可按圖上的區名核對官方該月人數。');
      links(source('臺南市民政局各區人口原表',pop?.source?.url));
    } else if (topic==='life') {
      heading('生活小圖示是在選主題');
      paragraph('日常、風景、人文、歷史、名產及活動各有圖示。收錄數計算本站整理的內容，不代表附近設施密度或生活機能評分。');
      if(life?.meta) line('收錄範圍',life.meta.assembledAt+' 彙整，'+fmt(life.meta.counts.content)+' 則地方內容，另有 '+fmt(life.meta.counts.directories)+' 個查詢入口。每張卡各自列出資料來源與查核日，活動以主辦公告的日期為準。');
      const example=life?.items?.find(item=>item.sourceUrl);
      if(example) links(source('來源卡示例｜'+example.title,example.sourceUrl));
    } else if (topic==='ground') {
      const faults=window.MapFaults,sub=window.MapSubsidence;
      heading('地質圖要先看圖形，再看圖資期別');
      line('橘色帶｜斷層敏感區','依地質調查及礦業管理中心的公告邊界繪製。'+(faults?'本圖收錄 '+faults.outlines.length+' 處，圖資核對日 '+faults.source.checked+'。':'')+'請按圖層選名稱，再用地號查公告範圍。','#ff9477');
      for(const [kind,title,meaning,color] of [['cumulative','黃線｜累積下陷量','等值線上的值以公分表示。','#ffe181'],['rate','青線｜年平均速率','等值線上的值以公分／年表示。','#8ff1fe'],['station','紫點｜固定測站','點位記錄測站當日高程。','#f1c5ff']]) {
        const rows=(sub?.features||[]).filter(f=>f.properties.kind===kind),periods=[...new Set(rows.map(f=>f.properties.period))];
        line('全市'+title,periods.join('、')+'。'+meaning,color);
      }
      paragraph('社區地質小圖的黃點代表社區參考位置，線條按圖例看數值。兩條等值線之間沒有推算個別門牌的下陷量，離線近也不能換算成大樓沉陷。');
      links(source('地質敏感區原圖',faults?.source?.officialUrl),source('累積等值線',sub?.source?.cumulative),source('速率等值線',sub?.source?.rate),source('GNSS 測站',sub?.source?.station));
    } else if (topic==='market') {
      heading('市況用一個月份、地區、類型的成交看中位數');
      paragraph('打開「近期市況」並選區及住宅類型。表內「樣本」是該格符合條件的成交筆數。住宅用、無交易備註、面積與金額為正；含車位時須有可分拆的價款與面積。至少 5 筆才顯示中位單價。');
      paragraph('實價買賣 A、預售 B 依契約月分開計，各區買賣移轉棟數依登記月，住宅價格指數則採市府全市公告。各欄期間與原表可在「統計方法與原始資料」核對。');
      links(source('內政部實價原檔',rawData),source('臺南市地政局住宅價格公告','https://land.tainan.gov.tw/News.aspx?n=38356&sms=25743'));
    } else if (topic==='environment') {
      heading('環境項目各有判讀單位');
      line('液化潛勢','市府調查區分高、中、低潛勢。社區參考點若在未公開、圖層外、邊界或圖資不一致處，地圖會另列狀態。個別基地需核對地質鑽探及基礎資料。');
      line('災後紅黃單','查的是 2016 年 0206 地震後列管紀錄。年度公安申報、耐震評估及後續複查各有自己的文件。未見列管紀錄仍需查現況。');
      line('日照比例','依所選日期、社區位置、窗向與遮蔽仰角估算直曬時間占白晝的比例。此值是晴天模型，實際遮蔽、雲量與窗面實測須另外核對。');
      line('海埔與舊海岸','地景沿革要對照歷史圖、地籍與工程文件。本圖未提供逐地號海埔地認定。');
      links(source('市府土壤液化圖資','https://data.gov.tw/dataset/122721'),source('市府災後紅黃單','https://www.tainan.gov.tw/News_Content.aspx?n=44024&s=8725655'),source('氣象署日出日沒','https://www.cwa.gov.tw/V8/C/K/astronomy_day.html'),source('國土測繪圖台','https://maps.nlsc.gov.tw/T09/mapshow.action?In_type=web'));
    }
  }
  function open(topic='samples',button=document.activeElement) {
    ensureDialog();opener=button;render(Object.hasOwn(topics,topic)?topic:'samples');
    dialog.querySelector('.buyer-legend-scroll').scrollTop=0;
    if (!dialog.open) dialog.showModal();
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest?.('[data-buyer-legend]');
    if (button) open(button.dataset.buyerLegend,button);
  });
  window.BuyerLegend={trigger,open,setSampleContext(fn){contextProvider=fn;}};
})();
