// The Excel exporter preserves the Wingdings black circle as a lowercase "l".
const CauseMatrix = (() => {
  const isAction = (mark,meaning) => meaning ? /^(?:执行动作|无延时执行|延时 .+执行)$/.test(meaning) : ['l','●','•','.'].includes(String(mark ?? '').trim());
  const labels = {HH:'高高',LL:'低低',H:'高',L:'低'};
  function shortTag(tag) {
    return String(tag || '').trim().toUpperCase().replace(/^(?:CEPD?|WHP[A-Z]|WP[A-Z]|PRP)-/,'');
  }
  function alarm(tag) {
    const match = /^([A-Z]+)([SA])(HH|LL|H|L)-?(\d+[A-Z]?)$/.exec(shortTag(tag));
    return match && {quantity:match[1],function:match[2],limit:match[3],loop:match[4]};
  }
  function signalName(cause) {
    const signal = alarm(cause.tag);
    return signal ? labels[signal.limit] + ' ' + signal.limit + ' · ' + cause.tag : cause.tag || cause.name;
  }
  function read(raw) {
    const counts = new Map();
    let actionCount = 0;
    for (const a of raw.actions) {
      if (!isAction(a.mark,a.meaning)) continue;
      counts.set(a.cause,(counts.get(a.cause) || 0) + 1);
      actionCount++;
    }
    return {...raw, actionCount, causes:raw.causes.map(c => ({...c,count:counts.get(c.id) || 0}))};
  }
  function sheetPosition(cell){
    const match = /^(.*?)!\$?[A-Z]+\$?(\d+)(?:[:\s]|$)/i.exec(cell||'');
    return match && {sheet:match[1],row:Number(match[2])};
  }
  function pairedLocation(a,b){
    const from=sheetPosition(a.cell),to=sheetPosition(b.cell);
    if(from&&to&&from.sheet!==to.sheet)return false;
    if(a.drawing&&b.drawing)return a.drawing===b.drawing;
    // Imported table IDs are hashes. Use the original Excel row to identify neighbors.
    return from&&to&&Math.abs(from.row-to.row)===1;
  }
  function sameLoop(row,anchor){
    if(row.platform!==anchor.platform||(row.signalPlatform||row.platform)!==(anchor.signalPlatform||anchor.platform)||
       row.system!==anchor.system||row.source!==anchor.source||!pairedLocation(row,anchor))return false;
    const a=alarm(anchor.tag),b=alarm(row.tag);
    return a&&b&&a.quantity===b.quantity&&a.function===b.function&&a.loop===b.loop;
  }
  function signals(rows,anchor){
    return rows.filter(row=>row.id===anchor.id||sameLoop(row,anchor));
  }
  function related(rows,direct,tag,platform){
    // An exact transmitter mention anchors a valid sibling in the original matrix.
    const ids=new Set(direct.map(c=>c.id));
    const transmitter=/^([A-Z]+?)I?T-?(\d+[A-Z]?)$/.exec(shortTag(tag));
    if(transmitter){
      const anchors=rows.filter(row=>{
        if(!ids.has(row.id)||(row.signalPlatform||row.platform)!==platform)return false;
        const signal=alarm(row.tag);
        return signal?.quantity===transmitter[1]&&signal.loop===transmitter[2];
      });
      for(const row of rows){
        if(anchors.some(anchor=>sameLoop(row,anchor)))ids.add(row.id);
      }
    }
    return rows.filter(row=>ids.has(row.id));
  }
  function limitName(row){
    return labels[alarm(row.tag)?.limit]||'';
  }
  function missingLimit(row,group){
    const limit=alarm(row.tag)?.limit;
    const counterpart={HH:'LL',LL:'HH',H:'L',L:'H'}[limit];
    return counterpart&&!group.some(other=>alarm(other.tag)?.limit===counterpart)?labels[counterpart]:'';
  }
  return {read,related,signals,signalName,limitName,missingLimit,isAction};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CauseMatrix;
