// Positional form is limited to the non-demo shards. The 24 standalone files
// and every row read by the viewer use the same named fields as before.
const columns=['date','level','address','unit','rawUnit','gross','parking','reason','source','record','serial'];
export function packRows(rows){
  return rows.map(row=>{
    if(Object.keys(row).length!==columns.length||columns.some(c=>row[c]===undefined))throw Error('sale columns');
    return columns.map(c=>row[c]);
  });
}
export function unpack(building){
  if(!building||!Array.isArray(building.rows[0]))return building;
  building.rows=building.rows.map(values=>{
    if(values.length!==columns.length)throw Error('sale columns');
    return Object.fromEntries(columns.map((key,i)=>[key,values[i]]));
  });
  return building;
}
