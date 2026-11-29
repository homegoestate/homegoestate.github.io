"""Interpret explicit transaction-note conditions for community price samples.

The original note remains attached to every transaction. A party relationship
requires a transaction context, and a land lease must describe the site. Other
words such as the number of buyers or a tenant buying are not evidence of either.
"""
import re
import unicodedata


VERSION = 'note-review'
PRICE_NOTE = '原列明載親屬或特殊關係交易、基地權利不同、價格折讓等特殊條件，或有影響價格而待核的備註，保留成交明細並自均價樣本排除。'
FAMILY = (r'(?:[一二兩三四五六七八九十\d]+(?:親等|等親)|親屬|親戚|親友|兄弟|兄妹|兄姊|姊妹|姐妹|姐弟|姊弟|'
          r'手足|父子|母子|父女|母女|父母子女|夫妻|配偶|祖孫|叔姪|叔侄|姑侄|姑姪|翁媳|婆媳|關係企業|關係人|關係戶|關聯方)')
ACTION = r'(?:買賣|買受|交易|交昜|移轉|轉讓|讓售|出售|售予|受讓|贈與)'
RELATION = re.compile(
    r'親友、員工、共有人或其他特殊關係間之交易|'
    r'(?:親屬間及|[一二兩三四五六七八九十\d]+親等及)?共有人(?:之間|間的|間之|間持分|間|彼此)?(?:買賣|交易|承購|承買|售予)'
    r'|員工(?:關係)?(?:間之|間|之)?(?:交易|買賣)'
    r'|親友[﹝〔(（](?:母子|父子|母女|父女)[﹞〕)）]買賣|親友間持分(?:土地、房屋|房地)買賣(?:之交易)?'
    r'|親友前妻關係間之交易|'
    + FAMILY + r'(?:以[內外]|內)?(?:間|間的|間之|關係之|關係|間關係之|之間|之|的|間實際|間特殊|之間的|間之特殊)*'+ACTION+
    r'|買賣雙方(?:為|係|屬|是)'+FAMILY+
    r'|(?:母親|父親|兒子|女兒|兄長|妹妹|姊姊|弟弟|哥哥)'+ACTION+r'(?:予|給|於)?(?:母親|父親|兒子|女兒|兄長|妹妹|姊姊|弟弟|哥哥)'
    r'|(?:母女|母子|父子|父女)關係[’\'，,、 ]*有申報贈與稅'
    r'|(?:其他)?特殊關係(?:人|間)?(?:之)?交易')
NEGATED = re.compile(r'(?:並非|並無|並不是|未涉及|不屬於?|不具|沒有|不是|非屬|非|無)(?:為|任何|買賣雙方之?|買賣雙方)?$')


def text(note):
    return unicodedata.normalize('NFKC',note or '').strip()


def relationship_phrase(note):
    normalized = text(note)
    for match in RELATION.finditer(normalized):
        if not NEGATED.search(normalized[max(0,match.start()-15):match.start()]):
            return match[0]
    return ''


def car_statements(value):
    """Only affirmative clauses about a car space; motorcycle spaces are separate."""
    for clause in re.split(r'[。；;\n]',value):
        if not re.search('車位|停車空間',clause):
            continue
        if re.search(r'若|假設|倘|如需|如果|視情況|另行選購|可另購',clause):
            continue
        if re.search(r'(?:不含|未含|無|沒有|不包含|未購買|未購|不附|不包括|未附|不具|未取得)(?:任何|汽車|獨立|停車位|停車|車位|平面車位)|(?:車位|停車位)數量?為?0',clause):
            continue
        if re.search(r'車位(?:價(?:格|款)?|總價)?\s*[:：]?\s*(?:新台幣|為)?\s*(?:0+(?:\.0+)?|零)\s*(?:萬?元|$)',clause):
            continue
        # A bare motorcycle reference cannot prove a car parking space.
        if '機車' in clause and not re.search(r'(?:汽車|平面車位|機械車位|停車位編號\d+.{0,6}機車)',clause):
            continue
        yield clause


def note_reason(note, parking_mode=''):
    value = text(note)
    if not value:
        return ''
    hit = relationship_phrase(value)
    if hit:
        return '原備註明載特殊關係交易：'+hit
    car_text='。'.join(car_statements(value))
    if parking_mode=='無車位' and re.fullmatch(r'車位[。.;；\s]*',value):
        return '原備註僅提車位，是否隨同移轉及扣車價款待核'
    if parking_mode=='無車位' and re.search(r'車位價格\s*[:：]?\s*(?:[1-9]\d*|[一二三四五六七八九十百千壹貳參肆伍陸柒捌玖拾])',car_text):
        return '原備註明載含車位價款，但車位欄為零，扣車面積與單價無法核實'
    if parking_mode=='無車位' and re.search(r'(?:主建物|房屋|房地)\s*[+加與](?:停)?車位總價',car_text):
        return '原備註載房屋與車位合計總價，車位欄為零，扣車單價無法核實'
    if parking_mode=='無車位' and re.search(r'車位[一二三四五六七八九十1-9]\d*(?:個|位)|(?:一|1)筆為車位使用|協議法定停車空間平面車位|法定空地(?:停)?車位[一1](?:個|位)|協議分配車位|分管停車位編號',car_text):
        return '原備註明載停車空間或分管車位，但車位欄為零，權利範圍與價格待核'
    conditions = [
        (r'(?:基地|土地|地號)[^。；;]{0,45}(?:承租|租用|租賃使用|僅設定地上權|無所有權)|承租[^。；;]{0,25}(?:土地|基地)|地上權房屋|僅移轉租賃權',
         '原備註載基地租用或地上權，與房地所有權交易條件不同'),
        (r'(?:土地|基地|地號).{0,42}仁愛之家|仁愛之家.{0,25}(?:土地|基地|所有)',
         '基地另涉仁愛之家，交易所含土地權利範圍待核'),
        (r'仁愛之家之案件', '原備註提及仁愛之家，未載基地權利內容，待核'),
        (r'滲?漏水.{0,28}折讓|折讓.{0,28}滲?漏水','原備註明載漏水與價款折讓'),
        (r'急售|急於變現|急需變現','原備註明載急售或急於變現'),
        (r'折讓|協議原買賣價金.{0,40}更改','原備註載有成交價調整或折讓，價款條件待核'),
        (r'眷村改建.{0,12}(?:配售|零星餘戶)|受民情風俗因素影響|畸零地或有合併使用之交易','原備註載特別配售、使用或交易條件'),
        (r'單獨車位交易|僅有建物交易|僅登記建物所有權|二標的總價|未單獨分開計價','原備註載特殊移轉範圍或價款未分列'),
        (r'含未保存建物|未保存|非合法夾層|夾層|陽台外移','原備註載未保存、夾層或使用範圍，計價面積待核'),
        (r'電梯(?:故障|損壞)|水漬.{0,20}(?:漏水|買方自行負責)','原備註載屋況或修繕負擔，對價格影響待核'),
        (r'含租賃契約之交易|承租人承受','原備註載租賃或由承租人承受，成交條件待核'),
        (r'車位價(?:格)?(?:無法|不可)拆分',
         '原備註載車位價格無法拆分，須核對價款'),
        (r'含(?:精美|簡易|室內|全新)?裝[潢璜修]|含[傢家具俱]+(?:設備費)?|(?:建物)?價格內含裝修費用|附贈?(?:精美裝潢|[傢家具俱]+|家電)|包括室內裝修|隨附.{0,15}(?:熱水器|電器)|包含室內電視|冷氣2台全戶燈飾',
         '成交附帶裝修、家具或設備，房地本身價款待核'),
        (r'含(?:土地增值稅|其他稅費|仲介費|地政士服務費)|賣清|買清|補貼奢侈稅|增值稅.{0,25}(?:買方負擔|均由買方支付)|買方代賣方支付|(?:印花稅|代書費).{0,32}賣方負擔',
         '原備註載價內費用或代負稅費，價款負擔待核'),
        (r'含營業稅|由買受人自行負擔電力|另繳納土地增值稅','原備註載費用負擔，房地價款待核'),
        (r'讓渡.{0,25}(?:契約|金額)|辦公使用','原備註載權利讓渡或用途改變，交易條件待核'),
        (r'實品屋','原備註載實品屋，交付內容及價款待核'),
    ]
    for expression,reason in conditions:
        if re.search(expression,value):
            return reason
    if re.search(r'停車位.{0,10}(?:承租|租賃權|使用權)|(?:承租|租賃權|使用權).{0,10}(?:停車位|車位)|車位.{0,17}(?:抽籤|使用權)',car_text):
        return '原備註載停車權利、承租或抽籤條件，車位基礎待核'
    # A structured zero-car count with an explicit car space contradicts the
    # transaction basis. A motorcycle parking note alone doesn't establish that.
    if parking_mode=='無車位' and re.search(r'(?:含|有|附|總價含).{0,7}(?:平面|機械|法定空地|室外|室內)?(?:停車位|車位)',car_text):
        return '車位備註與結構化無車位欄位不一致，待核'
    return ''


def apply_note(transaction):
    reason = note_reason(transaction['notes'],transaction.get('parkingMode',''))
    reasons = []
    if transaction['saleTarget']=='建物':
        reasons.append('官方交易標的僅建物，非含土地的房地成交')
    elif transaction['saleTarget'] in ('車位','土地'):
        reasons.append('官方交易標的僅'+transaction['saleTarget']+'，非房地併同移轉')
    elif transaction['saleTarget'].startswith('房地') and re.match(r'^土地0建物',transaction['saleParts']):
        reasons.append('交易標的登載房地，但交易筆棟數為土地0，移轉範圍不一致待核')
    if reason: reasons.append(reason)
    if reasons:
        entries = list(filter(None,transaction['exclusionReason'].split('；')))
        for item in reasons:
            if item not in entries: entries.append(item)
        transaction['exclusionReason'] = '；'.join(entries)
        transaction['eligible'] = False
        transaction['unitWan'] = None
    return reasons
