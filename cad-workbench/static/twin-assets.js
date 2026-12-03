import {pipeOf,pipeBranches} from './model-process.js';

export function twinAssets({model,tree,children,info,request,pickNode,isolateNode}){
 let kind='',query='',offset=0;
 const byNode=new Map(),searchBase='/api/nwd/assets?',counts=info.assetCounts||{};
 const el=(tag,text)=>{const element=document.createElement(tag);if(text!=null)element.textContent=text;return element};
 const button=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=fn;return b};
 const url=(base,args)=>base+new URLSearchParams({model,...args});
 function detail(nodeId){
  if(!byNode.has(nodeId)){
   const result=request(url(searchBase,{node:nodeId})).then(d=>d.rows[0]).catch(e=>{byNode.delete(nodeId);throw e});
   byNode.set(nodeId,result);if(byNode.size>80)byNode.delete(byNode.keys().next().value)
  }
  return byNode.get(nodeId)
 }
 function pipeList(host,id){
  const pipe=pipeOf(tree,children,id);if(pipe<0)return;
  const box=el('details'),branches=pipeBranches(tree,children,pipe);
  box.className='pipe-members';box.append(el('summary','所属管线 · '+tree[pipe][2].replace(/^\//,'')));
  box.append(button('查看整条管线',()=>isolateNode(pipe)),el('small','按源模型层级列出分支和构件。'));
  for(const branch of branches){
   const part=el('details');part.append(el('summary',branch.name+' · '+branch.members.length+' 个直接子项'));
   part.ontoggle=()=>{
    if(!part.open||part.childElementCount>1)return;
    part.append(button('定位分支',()=>isolateNode(branch.node)));
    for(const member of branch.members)part.append(button(tree[member][2],()=>pickNode(member)))
   };box.append(part)
  }host.append(box)
 }
 function card(host,id){
  const group=el('section');group.className='asset-properties';host.append(group);
  pipeList(group,id);
  if(!Object.keys(counts).length)return;
  detail(id).then(item=>{
   if(!item||!group.isConnected)return;
   const dl=el('dl');
   function add(k,v){if(v!==null&&v!==undefined&&v!=='')dl.append(el('dt',k),el('dd',v))}
   add('源资产',item.name);add('类别',item.kind);if(item.tag!==item.name)add('位号',item.tag);
   for(const [key,value] of Object.entries(item.parameters||{}))add(key,value);
   if(item.dimensions?.length===3)add('模型包络 X × Y × Z（'+(item.units==='m'?'米':'模型单位')+'）',item.dimensions.map(n=>Number(n).toFixed(3)).join(' × '));
   const link=el('a','下载源几何 GLB');link.href=url('/api/nwd/asset.glb?',{node:item.node});link.download=[info.name,item.tag||item.name,item.node].join('-').replace(/[<>:"/\\|?*]/g,'_').slice(0,160)+'.glb';
   if(item.kind==='管线'&&!group.querySelector('.pipe-members'))group.append(el('small','源模型在此节点记录整条管线，未细分支路。'));
   group.append(dl,link)
  }).catch(e=>{if(group.isConnected)group.append(el('small','资产信息读取失败 · '+e.message))})
 }
 function panel(host){
  const category=el('select'),input=el('input'),results=el('div');let token=0,timer;
  category.setAttribute('aria-label','模型资产类别');category.add(new Option('全部资产类别',''));
  for(const [k,n] of Object.entries(counts))category.add(new Option(k+' · '+n,k));
  category.value=kind;input.type='search';input.value=query;input.placeholder='查找资产名称或位号';input.setAttribute('aria-label',input.placeholder);
  results.className='asset-results';host.append(category,input,results);
  async function load(){
   const seq=++token;results.textContent='正在查询资产…';
   try{
    const page=await request(url(searchBase,{q:query,kind,offset}));
    if(seq!==token||!results.isConnected)return;
    results.replaceChildren(el('p','匹配 '+page.total+' 项'));
    for(const item of page.rows){
     const b=button(item.name,()=>pickNode(item.node));b.prepend(el('small',item.kind+' '));results.append(b)
    }
    const nav=el('nav');if(offset)nav.append(button('上一页',()=>{offset=Math.max(0,offset-(page.limit||50));load()}));
    if(page.more)nav.append(button('下一页',()=>{offset+=page.rows.length;load()}));results.append(nav)
   }catch(e){if(seq===token&&results.isConnected)results.textContent=e.message}
  }
  category.onchange=()=>{clearTimeout(timer);kind=category.value;offset=0;load()};
  input.oninput=()=>{++token;query=input.value;offset=0;clearTimeout(timer);timer=setTimeout(load,160)};
  load()
 }
 return {card,panel}
}
