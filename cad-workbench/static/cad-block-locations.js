// CAD block names identify model-space INSERTs. Preserve the spelling and handle of each placement.
async function showCadBlocks(name,drawing=null){
 const query=new URLSearchParams({kind:'cadBlock',q:name,platform:'PRP'});
 if(drawing)query.set('drawing',drawing.id);
 modal('同名 CAD 块 · '+name,'<div class="cad-block-locations" aria-live="polite">正在查找原图实例…</div>');
 const host=$('#dialogBody .cad-block-locations');
 try{
  const {drawings}=await api('/api/search?'+query+'&limit=2');
  if(!host.isConnected)return;
  const total=drawings.reduce((n,r)=>n+r.markTotal,0);
  const others=drawing?.marks?.filter(m=>m.entity!=='INSERT')||[];
  host.innerHTML='<p class="legend-count">'+drawings.length+' 张 PRP 图纸 · '+total+' 处 CAD 块实例</p>'+
   (others.length?'<h3>图内标注</h3>'+markLinks(drawing.id,others):'');
  const sheets=drawings.sort((a,b)=>Number(b.id===S.drawing?.id)-Number(a.id===S.drawing?.id)||a.code.localeCompare(b.code));
  for(const sheet of sheets){
   const section=document.createElement('details');
   section.className='legend-sheet';
   section.innerHTML='<summary>'+esc(sheet.code)+' · '+esc(sheet.title)+' <small>'+sheet.markTotal+' 处</small></summary>'+
    '<div class="mark-locations"></div><button type="button" class="details-link">查看更多实例</button>';
   const body=section.querySelector('.mark-locations'),more=section.querySelector('button');
   let offset=sheet.marks.length;
   body.innerHTML=markLinks(sheet.id,sheet.marks);more.hidden=offset>=sheet.markTotal;
   async function next(){
    if(more.hidden||more.disabled||!host.isConnected)return;
    more.disabled=true;
    const q=new URLSearchParams(query);q.set('drawing',sheet.id);q.set('offset',offset);q.set('limit',80);
    try{
     const page=(await api('/api/search?'+q)).drawings[0];
     if(!section.isConnected)return;
     if(!page||page.blockVersion!==sheet.blockVersion||!page.marks.length)throw Error('图纸库已更新，请重新查找');
     body.insertAdjacentHTML('beforeend',markLinks(sheet.id,page.marks));
     offset+=page.marks.length;more.hidden=offset>=page.markTotal;more.textContent='查看更多实例';
    }catch(error){more.textContent='重试 · '+error.message}
    finally{more.disabled=false}
   }
   more.onclick=next;
   section.ontoggle=()=>{if(section.open&&offset===sheet.marks.length)next()};
   host.append(section);
   if(drawing||sheet.id===S.drawing?.id)section.open=true;
  }
 }catch(error){
  if(host.isConnected)host.textContent='读取失败 · '+error.message;
 }
}
