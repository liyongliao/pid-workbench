// Only a pair of handles verified against the active source drawing may cross-select.
export function applyLinks(data,objects){
 for(const [handle,label] of Object.entries(data.labels)){
  const object=objects.get(handle);
  if(object?.sourcePipeLabel)object.linked=label.segment&&!data.geometry[label.segment].short?[label.segment]:[];
 }
 for(const [handle,ids] of Object.entries(data.segments)){
  const pipe=objects.get(handle);
  if(pipe?.family!=='pipe')continue;
  pipe.lineTags=[...new Set(ids.map(id=>data.labels[id].text))];
  pipe.label=pipe.lineTags.join(' / ');
 }
}
export function sourceSegment(data,handle){
 return data?.arrows?.[handle]?.segment||data?.labels?.[handle]?.segment||
  (data?.segments?.[handle]||data?.directionSegments?.[handle]?handle:null)
}
export function curveFor(data,segment){
 return data?.geometry?.[segment]||data?.directionSegments?.[segment]?.geometry
}
export function localPipe(handle,label,points,marks=[]){
 let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
 for(const [x,y] of points){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y)}
 const scale=10/Math.max(maxX-minX,maxY-minY),cx=(minX+maxX)/2,cy=(minY+maxY)/2;
 const project=([x,y])=>[(x-cx)*scale,1,(cy-y)*scale];
 return {handle,kind:'管线',family:'pipe',label,paths:[points.map(project)],
  directionMarks:marks.map(([id,arrow])=>({handle:id,tail:project(arrow.tail),tip:project(arrow.tip)}))}
}
export function directionText(angle){
 const cardinal=['右','右上','上','左上','左','左下','下','右下'];
 return '图面向'+cardinal[Math.round(angle/45)%8]
}
export function showLinks(host,data,item,printed,jump,retry,preview){
 const label=data?.labels?.[item.handle],ids=data?.segments?.[item.handle]||[];
 const arrow=data?.arrows?.[item.handle],segment=sourceSegment(data,item.handle),curve=curveFor(data,segment);
 const marks=data?.directionSegments?.[segment]?.arrows||[];
 if(data?.available&&item.entity==='INSERT'&&!arrow)return;
 const section=document.createElement('section');section.id='prpPipeSource';
 const title=document.createElement('div');title.className='section-title';
 title.textContent=arrow?'原图箭头':printed?'原图对应管段':'原图管线编号';section.append(title);
 const note=text=>{const p=document.createElement('p');p.className='muted';p.textContent=text;section.append(p)};
 const button=(text,click)=>{
  const b=document.createElement('button');b.type='button';b.className='details-link';b.textContent=text;b.onclick=click;section.append(b)
 };
 if(!data?.available){
  note('原始 CAD 关联暂未载入。');button('重新读取',retry)
 }else if(arrow){
  note(item.block+' · '+(arrow.source==='PFA'?'AutoFLOW PFA · ':'')+directionText(arrow.angle));
  if(segment){
   note('箭头尖端和尾端完整落在本图唯一的原始直管线上。');
   button('定位管段 '+segment,()=>jump(segment))
  }else{
   const reason={'unplaced':'箭形未完整落在同一条原始直管线上','overlap':'多条原始直线与此箭头重合',
    'handle-conflict':'源句柄与图面位置不能互证','unverified-pipe':'所在直线缺少同源工艺管段证据','no-role':'此箭形缺少原始 PFA 类型字段'}[arrow.status];
   note((reason||'源管段关联待核')+'，管段流向待核。')
  }
 }else if(printed&&label?.segment){
  note(label.text+' · AutoFLOW 双向句柄');
  button((curve?.short?'定位原图短线 ':'定位管段 ')+label.segment,()=>jump(label.segment))
 }else if(!printed&&ids.length){
  for(const id of ids)button('定位编号 '+data.labels[id].text+' · '+id,()=>jump(id))
 }else{
  note(printed?'该编号没有可核对的双向管段句柄。':'该管段没有可核对的原图管线编号。')
 }
 if(!arrow&&marks.length){
  note('本段图面流向 · PFA 箭头与原始直管线完整重合');
  for(const id of marks)button(directionText(data.arrows[id].angle)+' · 定位箭头 '+id,()=>jump(id))
 }
 if(curve?.short)note('该 CAD 图元的中心线短于原图线宽，仅可核对标注位置。');
 if(preview){
  if(!marks.length)note('当前空间装配未单独收录此管段。');
  button(marks.length?'在管段三维示意中查看流向':'查看原图管段三维示意',preview)
 }
 host.before(section)
}
