const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
// Recompute the community pin's matched counts, eligible counts and displayed unit averages.
// node scripts/check-map-community-samples.cjs [optional-report.json] [verified-originals-report.json]
const base=path.join(__dirname,'../tainan-map');
const load=file=>JSON.parse(fs.readFileSync(path.join(base,file),'utf8'));
const manifest=load('data-manifest.json'),catalog=load(manifest.summary.json);
const hidden=new Set(['community-registry-57','community-registry-63','community-registry-713','community-registry-1026','community-registry-1061','community-registry-3425']);
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(base,manifest.summary.json))).digest('hex'),manifest.summary.sha256);
const stats={catalogSha256:manifest.summary.sha256,asOf:manifest.asOf,communities:0,periodCategories:0,sourceDistricts:0,maxMeanDifference:0,problems:0,firstProblems:[]};
const periods=catalog.meta.periods;
// Disclosed transactions retained in the map can never count toward an ordinary
// price sample when this original evidence is present. No network is needed.
const exclusions=new Map([
  ['moi-season-102S2.csv:7042','親屬間買賣'],
  ['moi-season-104S2.csv:5384','二親等間關係之交易'],
  ['moi-season-103S3.csv:231','二親等買賣'],
  ['moi-season-107S3.csv:4597','二親等買賣'],
  ['moi-season-108S4.csv:600','價格折讓'],
  ['moi-season-101S4.csv:1023',''],
  ['RPUNMLMJJILGFHD38DA','車位價格:120萬元'],
  ['moi-season-108S2.csv:6148','車位3個'],
  ['moi-season-113S3.csv:4144','法定空地停車位一位'],
  ['moi-season-102S2.csv:3495','其中一筆為車位使用'],
]);
stats.checkedExclusionControls=0;
for(const [district,entry] of Object.entries(manifest.districts)){
  const bytes=fs.readFileSync(path.join(base,entry.json));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),entry.sha256);
  const byCommunity=JSON.parse(bytes);stats.sourceDistricts++;
  for(const c of catalog.communities.filter(c=>c.district===district&&!hidden.has(c.id))){
    stats.communities++;
    for(const t of byCommunity[c.id]){
      // The dated file and row number change when a quarter closes.
      const ref=exclusions.has(t.transactionId) ? t.transactionId : t.sourceRow?.split(/[\\/]/).at(-1);
      if(!exclusions.has(ref) && t.saleTarget!=='建物')continue;
      if(exclusions.has(ref)) {
        assert((t.notes || '').includes(exclusions.get(ref)),ref+' changed original note');
        stats.checkedExclusionControls++;
      }
      assert.equal(t.eligible,false,ref+' excluded condition counted');
      assert.equal(t.unitWan,null,ref+' excluded price retained');
      assert(t.exclusionReason?.trim(),ref+' missing reason');
    }
    for(const {id} of catalog.meta.categories)for(const [key,p] of Object.entries(periods)){
      const rows=byCommunity[c.id].filter(t=>t.date>=p.start&&t.date<=p.end&&(id==='all'?t.propertyUse==='residential':t.category===id));
      const eligible=rows.filter(t=>t.eligible===true&&Number.isFinite(t.unitWan));
      const s=c.statsByCategory?.[id]?.[key] || {count:0,eligibleCount:0};
      const mean=eligible.length?eligible.reduce((n,r)=>n+r.unitWan,0)/eligible.length:null;
      stats.periodCategories++;
      const field=eligible.length>=5?s.mean:s.sampleMean;
      const diff=mean==null ? (field==null?0:Infinity) : (Number.isFinite(field)?Math.abs(mean-field):Infinity);
      stats.maxMeanDifference=Math.max(stats.maxMeanDifference,diff);
      if(s.count!==rows.length || s.eligibleCount!==eligible.length || diff>1e-7){
        stats.problems++;if(stats.firstProblems.length<12)stats.firstProblems.push({district,id:c.id,category:id,key,counts:[rows.length,s.count],eligible:[eligible.length,s.eligibleCount],diff});
      }
    }
  }
}
stats.withoutTransactionShard=catalog.communities.filter(c=>!hidden.has(c.id)&&!manifest.districts[c.district]).length;
if(process.argv[2]) fs.writeFileSync(process.argv[2],JSON.stringify(stats,null,2));
console.log(stats);
assert.equal(stats.problems,0);
assert.equal(stats.withoutTransactionShard,0);
if (process.argv[3]) {
  const raw = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  assert.equal(raw.catalogSha256, manifest.summary.sha256);
  assert.equal(raw.asOf, manifest.asOf);
  assert.equal(raw.problems, 0);
  assert.equal(raw.counts.linkedCommunityRows, manifest.transactionCount);
  assert(raw.files > 0 && raw.counts.pricedRows <= manifest.transactionCount);
  const summary = {catalogSha256:raw.catalogSha256, asOf:raw.asOf, sourceFiles:raw.files,
    transactions:raw.counts.linkedCommunityRows, priced:raw.counts.pricedRows,
    communities:stats.communities, periodCategories:stats.periodCategories};
  fs.writeFileSync(path.join(base, 'buyer-sample-audit.js'),
    'window.BuyerSampleAudit = '+JSON.stringify(summary)+';\n');
}
