// A source label, a routed pipe and a cross-sheet port carry different evidence.
const normalize=value=>PidLegend.normalize(value);
const directions=new Set(['FROM','TO']);

function matchedPorts(scene,pipe,refs,number){
 if(!scene||normalize(scene.numbers?.[pipe])!==number)return [];
 const known=new Map(refs.map(r=>[r.handle,r.unique]));
 return (scene.ports||[]).filter(p=>p[0]===pipe&&known.has(p[7]))
  .map(p=>({flow:p[3],ref:p[7],unique:known.get(p[7])}))
}

export function locations(target,source,handle,sheet,number){
 const sourceId=source?.numbers?.[handle]?handle:source?.aliases?.[handle];
 const from=matchedPorts(source,sourceId,target.fromRefs,number);
 const pipes=Object.entries(sheet?.numbers||{}).filter(([,value])=>normalize(value)===number).map(([id])=>id);
 const sourcePipes=Object.entries(source?.numbers||{}).filter(([,value])=>normalize(value)===number).map(([id])=>id);
 const pairedSources=sourcePipes.filter(id=>matchedPorts(source,id,target.fromRefs,number).length);
 const pairedTargets=pipes.filter(id=>matchedPorts(sheet,id,target.backRefs,number).length);
 const getEvidence=id=>{
  if(target.sameNumber)return ['同图号资料',3];
  const back=matchedPorts(sheet,id,target.backRefs,number);
  if(from.length===1&&back.length===1&&from[0].unique&&back[0].unique&&directions.has(from[0].flow)&&directions.has(back[0].flow)){
   if(pairedSources.length!==1||pairedTargets.length!==1)return ['双端同号候选 · 端点待核',1];
   if(from[0].flow!==back[0].flow)return [from[0].flow==='TO'?'本图去往 · 双端互证':'本图来自 · 双端互证',0,'本图 '+from[0].flow+' '+from[0].ref+' · 对图 '+back[0].flow+' '+back[0].ref];
   return ['两端方向待核',1]
  }
  if(from.length||back.length)return ['接口图号相符 · 接续待核',1];
  return ['同号管段 · 流向待核',2]
 };
 const sites=pipes.map(handle=>{const [role,rank,evidence]=getEvidence(handle);return {handle,role,rank,evidence,geometry:true}});
 const joined=new Set(pipes);
 for(const h of target.hits){
  if(joined.has(h.handle)||joined.has(sheet?.aliases?.[h.handle]))continue;
  sites.push({handle:h.handle,rank:target.sameNumber?3:4,role:(target.sameNumber?'同图号资料 · ':'')+
   (h.role==='attribute'?'CAD 管号属性':h.role==='mention'?'文字提及':'原图标注')})
 }
 return sites
}

export function sourceNumbers(scene,links){
 const numbers={},aliases={};
 for(const [h,label] of Object.entries(links?.labels||{})){
  if(label.segment&&!links.geometry?.[label.segment]?.short){numbers[label.segment]=label.text;aliases[h]=label.segment}
 }
 return {numbers,aliases,ports:scene?.ports||[]}
}
async function sheetSource(project,drawing,knownLinks){
 const source=Promise.resolve(project?.pipingSource?.(drawing)).catch(()=>null);
 if(drawing.platform!=='PRP')return source;
 const native=knownLinks||await fetch('/api/drawing/'+encodeURIComponent(drawing.id)+'/pipe-links')
  .then(async response=>response.ok?await response.json():null).catch(()=>null);
 return sourceNumbers(await source,native?.drawingDigest===drawing.drawingDigest?native:null)
}
export async function showLocations(host,drawing,handle,number,openLocation,knownLinks){
 const project=globalThis.PidProject;
 host.textContent='正在核对其他图纸…';
 try{
  const [response,source]=await Promise.all([
   fetch('/api/drawing/'+encodeURIComponent(drawing.id)+'/line-locations?number='+encodeURIComponent(number),{credentials:'same-origin'}),
   sheetSource(project,drawing,knownLinks)
  ]);
  if(!response.ok)throw Error();
  const data=await response.json();
  const groups=await Promise.all(data.drawings.map(async target=>{
   let scene;
   try{scene=await sheetSource(project,target)}catch{}
   const sites=locations(target,source,handle,scene,data.number).sort((a,b)=>a.rank-b.rank);
   return {target,sites}
  }));
  if(!host.isConnected)return;
  if(!groups.length){host.textContent='本平台同专业图纸中未查到此完整管号。';return}
  const fragment=document.createDocumentFragment();
  for(const {target,sites} of groups.sort((a,b)=>a.sites[0].rank-b.sites[0].rank||a.target.code.localeCompare(b.target.code))){
   const title=document.createElement('p');title.className='pipe-locations-title';title.textContent=target.code+' · '+target.title;fragment.append(title);
   if(target.sameNumber||target.versionCandidates){
    const file=document.createElement('small');file.textContent='同号资料 · '+[target.source,target.id].filter(Boolean).join(' · ');fragment.append(file)
   }
   for(const site of sites){
    const b=document.createElement('button');b.type='button';b.className='link-card';
    b.dataset.open=target.id;b.dataset.handle=site.handle;b.textContent=site.role+' · '+site.handle;
    if(site.evidence){const trace=document.createElement('small');trace.textContent=site.evidence;b.append(trace)}
    b.onclick=event=>{event.stopPropagation();openLocation(target.id,site.handle,!!site.geometry)};
    fragment.append(b)
   }
  }
  host.replaceChildren(fragment)
 }catch{
  if(host.isConnected)host.textContent='未能载入位置，请收起后重新打开。';
  throw Error('未能载入跨图管线位置')
 }
}
