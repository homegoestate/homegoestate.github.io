// Statics only: verify the rendered source, without any crawler or outbound calls.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=new URL('../tainan-map/tower/',import.meta.url),bytes=f=>readFileSync(new URL(f,root));
const urls=JSON.parse(bytes('urls.json')),prefix=urls[0],set=new Set(urls);
assert.equal(set.size,101);assert.equal(urls.length,101);
const decode=s=>s.replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&#39;',"'");
const results={pages:0,twitter:0,jsonLd:0,buildings:0,links:0,offerTypes:0,sourceBytes:bytes('../og-image.png').length,directoryBytes:bytes('directory.jpg').length};
const imgs=new Set();
for(const [i,url] of urls.entries()){
  assert(url.startsWith(prefix)&&url.endsWith('/'));
  const path=url.slice(prefix.length),html=bytes(path+'index.html').toString();
  const field=name=>{
    const pattern=new RegExp('<meta (?:name|property)="'+name+'" content="([^"]+)"','g');
    const found=[...html.matchAll(pattern)];assert.equal(found.length,1,path+name);return decode(found[0][1]);
  };
  assert.equal(field('twitter:card'),'summary_large_image');
  for(const property of ['title','description','image','image:alt','url']){
    assert.equal(field('twitter:'+property),field('og:'+property),path+property);
  }
  assert.equal(field('twitter:title'),decode(html.match(/<title>(.*?)<\/title>/)[1]));
  assert.equal(field('twitter:description'),field('description'));
  assert.equal(field('twitter:url'),url);
  const pic=i?'og/'+path.slice(0,-1)+'.jpg':'directory.jpg';
  assert.equal(field('twitter:image'),prefix+pic);const jpeg=bytes(pic);
  assert.equal(jpeg.readUInt16BE(0),0xffd8);assert(jpeg.length<=(path.startsWith('c')?80000:200000));
  const offset=jpeg.indexOf(Buffer.from([255,192]));
  assert(offset>0&&jpeg.readUInt16BE(offset+5)===630&&jpeg.readUInt16BE(offset+7)===1200);
  imgs.add(createHash('sha256').update(jpeg).digest('hex'));results.twitter++;
  const blocks=[...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length,1);
  const schema=JSON.parse(blocks[0][1]);
  assert.equal(schema['@context'],'https://schema.org');assert.equal(schema.url,url);
  assert.equal(schema.inLanguage,'zh-Hant-TW');
  if(/"(?:offers?|price|product|aggregateoffer|realestatelisting|priceCurrency|availability|priceSpecification|lowPrice|highPrice)"/i.test(blocks[0][1]))results.offerTypes++;
  const body=html.split('<body')[1];
  const plain=decode(body.replace(/<[^>]*>/g,''));
  assert(plain.includes(schema.name));
  if(i){
    assert.equal(schema['@type'],'WebPage');assert.equal(schema.about['@type'],'Place');
    for(const text of [schema.about.name,schema.about.address,schema.description])assert(plain.includes(text),path);
    assert(body.includes('href="'+schema.citation+'"'));results.buildings++;
  }else{
    assert.equal(schema['@type'],'CollectionPage');assert.equal(schema.mainEntity['@type'],'ItemList');
    const order=[...body.matchAll(/href="((?:c\d+|t[\da-f]{8})\/)"/g)].map(m=>prefix+m[1]);
    assert.deepEqual(new Set(order),new Set(urls.slice(1)));
    assert.equal(order.length,100);assert.equal(schema.mainEntity.itemListElement.length,100);
    for(const [j,x] of schema.mainEntity.itemListElement.entries()){
      assert.equal(x['@type'],'ListItem');assert.equal(x.position,j+1);assert.equal(x.url,order[j]);results.links++;
    }
  }
  results.jsonLd++;results.pages++;
}
assert.equal(results.offerTypes,0);assert.equal(imgs.size,101);
console.log(JSON.stringify({...results,images:imgs.size}));
