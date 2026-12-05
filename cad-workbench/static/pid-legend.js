// Decode each field against the matching project's legend, preserving the CAD value.
const PidLegend = (() => {
 const sizeToken = '(?:\\d+(?: \\d+\\/\\d+|\\/\\d+)?"|(?:DN)?\\d+)';
 const valve = new RegExp('^('+sizeToken+')?\\s*([A-Z]\\d+[A-Z]?)\\s*-\\s*(\\d+)([A-Z])([A-NP-Z]*)(?:O([A-Z]))?$');
 const pipe = new RegExp('^('+sizeToken+')\\s*(?:-\\s*|\\s+)([A-Z][A-Z0-9]*)-(\\d+)-(\\d+)-([A-Z]\\d+)(?:-([A-Z0-9]+))?$');
 const modern = new RegExp('^('+sizeToken+')\\s*-\\s*([A-Z][A-Z0-9]*)-(\\d{2})\\s*(\\d{3})-([A-K]\\d[A-Z][A-Z]\\d[A-Z]|[A-KMOP]\\d[A-Z][A-Z])(?:-([A-Z0-9]+))?$');
 const sizeText = size => size.endsWith('"') ? '公称管径 '+size.slice(0,-1)+' 英寸' : '公称直径 DN'+size.replace(/^DN/,'');
 const inch='(\\d+(?: \\d+\\/\\d+|\\/\\d+)?)"';
 const singleSize=new RegExp('^'+inch+'$'),endSizes=new RegExp('^'+inch+'\\s*[X×]\\s*'+inch+'$');
 const stateMarks=/^(?:FB|RB|LO|LC|FO|FC|FL|NO|NC|CSO|CSC|AC|AO)(?: (?:FB|RB|LO|LC|FO|FC|FL|NO|NC|CSO|CSC|AC|AO))*$/;
 const unknown = '图例未列此代码，请核对原图';
 // Use integer arithmetic for decimal inches, including non-dyadic values such as 0.3.
 const amount=String.raw`(?:[0-9]+ [0-9]+/[0-9]+|[0-9]+/[0-9]+|[0-9]*\.[0-9]+|[0-9]+)`;
 const inchInput=new RegExp('^('+amount+')"(?:\\s*([A-Z][A-Z0-9]*(?:-[0-9]+[A-Z]+)?)|\\s*[X×]\\s*('+amount+')")?$');
 function exactInches(value){
  if(value.length>80)return '';
  let n,d;
  if(value.includes('/')){
   const [left,den]=value.split('/'),parts=left.split(' ');
   d=BigInt(den);n=BigInt(parts.at(-1))+(parts.length===2?BigInt(parts[0])*d:0n);
  }else{
   const [whole,fraction='']=value.split('.');
   d=10n**BigInt(fraction.length);n=BigInt(whole+fraction);
  }
  if(!d)return '';
  let a=n,b=d;
  while(b){[a,b]=[b,a%b]}
  n/=a;d/=a;
  const whole=n/d,rem=n%d;
  return (rem?(whole?whole+' ':'')+rem+'/'+d:String(whole))+'"';
 }
 function inchExpression(text){
  const m=inchInput.exec(text);
  if(!m)return text;
  const first=exactInches(m[1]),second=m[3]&&exactInches(m[3]);
  if(!first||(m[3]&&!second))return text;
  return first+(second?'X'+second:m[2]||'');
 }
 function normalize(raw){
  const text=String(raw??'').trim().replace(/[″＂“”]/g,'"').replace(/([0-9０-９])([¼½¾⅐-⅞])/g,'$1 $2')
   .normalize('NFKC').toUpperCase().replace(/[⁄∕]/g,'/').replace(/[‐‑‒–—−]/g,'-')
   .replace(/(\d)\s*(?:['′’]{2}(?!['′’])|英寸|吋|寸|INCH(?:ES)?\b\.?|IN\b\.?)/g,'$1"')
   .replace(/(\d)\s*[- ]\s*(\d+\s*\/\s*\d+)(?=\s*")/g,'$1 $2')
   .replace(/\s*\/\s*/g,'/').replace(/(\d)\s+"/g,'$1"').replace(/\s*-\s*/g,'-').replace(/\s+/g,' ');
  if(text.startsWith('SIZE:')||/^SIZE\s+:/.test(text)){
   return text.replace(/^(SIZE\s*:\s*)(.+?)(?=\s+SP\s*:|$)/,(_,label,sizes)=>label+inchExpression(sizes));
  }
  return inchExpression(text);
 }
 function invalidInches(text){
  const match=inchInput.exec(text);
  return !!match&&(!exactInches(match[1])||(match[3]&&!exactInches(match[3])));
 }
 function sizeSpecs(raw,book){
  const match=/^(\d+(?: \d+\/\d+|\/\d+)?)"\s*([A-Z][A-Z0-9]*)?$/.exec(normalize(raw));
  if(!match)return null;
  const size=match[1]+'"',prefix=match[2]||'';
  if(book?.compact?.[prefix])return null;
  return Object.entries(book?.compact||{}).filter(([code,entry])=>code.startsWith(prefix)&&entry.sizes?.[size])
   .map(([code,entry])=>({label:size+code,code,types:entry.types,count:entry.sizes[size].count}))
   .sort((a,b)=>a.code.localeCompare(b.code,'en',{numeric:true}))
 }
 function symbolMatch(choice,book){
  if(!book||!choice?.symbol)return null;
  const block=String(choice.block||'').toUpperCase(),keys=[];
  let note='',comparison=false;
  if(choice.symbol==='眼镜盲板'&&block==='SPEB1-C'){
   keys.push('Open spectacle blind','Closed spectacle blind');
   comparison=true;note='原图为带实心与空心两片的眼镜盲板，本构件的工作位置待核对'
  }else if(choice.symbol==='三通阀'&&block==='BSTW-C'){
   keys.push('Three way valve');note='原图有三个共顶点的三角阀口'
  }else if(choice.symbol==='角阀'&&block==='BCVB-C'){
   keys.push('Angle valve');note='原块内两条连接轴线成 90°，两只阀口各连一个 PORT'
  }else if(block==='BHCV1-C'&&['阀门','手动阀','手动阀（型式待核）'].includes(choice.symbol)){
   return {symbols:[],comparison:true,note:'原块有两个对置阀口和 T 形手柄，未找到足以确认具体阀型的图形特征'}
  }else if(choice.symbol==='安全阀'&&/^APSV(?:1|2)?-C$/.test(block)){
   keys.push('Pressure safety valve (spring operated)');note='原图阀体有弹簧和侧向出口'
  }else if(choice.symbol==='压力控制阀'&&/^APCV[123]-C$/.test(block)){
   keys.push('Pressure regulator (self contained)');note='原图膜头与管路之间有自力反馈线'
  }else if(choice.symbol==='控制阀'&&/^ACOV[13]-C$/.test(block)){
   keys.push('Pneumatically operated diaphragm control valve');note='原图调节阀带膜头，图例列为气动薄膜调节阀'
  }else if(choice.symbol==='开关阀'&&/^ASDV(?:2|22)?-C$/.test(block)){
   keys.push('Single acting (spring opposed) cylinder operated valve','Double acting cylinder operated valve');
   comparison=true;note='阀体上方可见气缸。仅凭此 CAD 块无法区分单作用与双作用，需核对外接气路'
  }else{
   for(const [en,zh] of Object.entries(book.symbols||{}))if(zh===choice.symbol||en===choice.symbol)keys.push(en)
  }
  const symbols=keys.filter(key=>book.symbols?.[key]);
  return symbols.length?{symbols,comparison,note}:null
 }
 const parameterNames={HH:'高高标记',H:'高标记',LL:'低低标记',L:'低标记',ON:'ON 条件',OFF:'OFF 条件',REF:'参考值'};
 function instrumentParameter(raw){
  if(!/[:：]/.test(raw))return null;
  const literal=String(raw).trim(),display=literal.replace(/\\M\+5A1E3|%%D|\\U\+00B0/gi,'°');
  const m=/^(HH|LL|H|L|ON|OFF|REF)\s*:\s*(?:(HOLD(?:\s*\d+)?)|([+-]?\d+(?:\.\d+)?)\s*((?:KPA|MPA|BAR)(?:G|\s*\(\s*G\s*\))?|MM|°C))?$/.exec(normalize(display));
  if(!m)return null;
  const unit=(m[4]||'').replace(/\s/g,'').replace('(G)','G');
  const key=m[1]+':'+(m[2]?m[2].replace(/\s/g,''):(m[3]||'')+unit);
  const meaning=m[2]?'原图待定项':!unit?'原图未填写':unit==='MM'?'长度，单位为毫米':
   unit==='°C'?'温度，单位为摄氏度':unit.endsWith('G')?'原图明确标为表压':'原图压力单位未标注表压或绝压';
  const fields=[{name:'图纸字段',code:m[1],meaning:parameterNames[m[1]]},
   {name:'原图值',code:display.slice(display.search(/[:：]/)+1).trim(),meaning}];
  return {title:'仪表参数标注',source:'drawing',markKind:'仪表参数',key,fields,
   note:literal!==display?'原文中的 CAD 字符编码在读数中显示为度符号。':null};
 }
 function engineeringNote(raw,value=normalize(raw)){
  const fields=[],add=(name,code,meaning)=>fields.push({name,code,meaning});
  const combined=/^(SIZE\s*:\s*.+?)\s+(SP\s*:\s*.+?)\s+(\([A-Z ]+\))$/.exec(value);
  if(combined){
   const parts=combined.slice(1).map(part=>engineeringNote(part,part));
   if(parts.every(Boolean))return {title:'原图参数与工况',source:'drawing',fields:parts.flatMap(part=>part.fields)}
  }
  const sizeField=value.replace(/^SIZE\s*:\s*/,'');
  if(sizeField!==value&&singleSize.test(sizeField)){
   add('公称尺寸',sizeField,sizeText(sizeField));return {title:'原图尺寸标注',source:'drawing',fields}
  }
  const dimensions=endSizes.exec(sizeField);
  if(dimensions){
   for(const [i,size] of dimensions.slice(1).entries())add(i?'第二个尺寸':'第一个尺寸',size+'"',sizeText(size+'"'));
   return {title:'原图双尺寸标注',source:'drawing',fields}
  }
  const rating=/^(\d+(?:\.\d+)?)\s*LB$/.exec(value);
  if(rating){add('原图等级',String(raw).trim(),'磅级标注，保留原图单位');return {title:'压力等级标注',source:'drawing',fields}}
  const pressure=/^SP\s*:\s*([+-]?\d+(?:\.\d+)?)\s*(KPA|MPA|BAR)\s*(G|\(\s*G\s*\))?$/.exec(value);
  if(pressure){
   add('设定值',pressure[1]+' '+({KPA:'kPa',MPA:'MPa',BAR:'bar'}[pressure[2]])+(pressure[3]?'G':''),pressure[3]?'原图标为表压':'原图给出的压力');
   return {title:'原图设定值',source:'drawing',fields}
  }
  const quantity=/^SP\s*:\s*([+-]?\d+(?:\.\d+)?)\s*(°C|MM)$/.exec(value);
  if(quantity){
   const temperature=quantity[2]==='°C';
   add('设定值',quantity[1]+(temperature?' °C':' mm'),temperature?'原图给出的温度':'原图给出的长度');
   return {title:'原图设定值',source:'drawing',fields}
  }
  const hold=/^(?:(SIZE|SP)\s*:\s*)?HOLD(?:\s*(\d+))?$/.exec(value);
  if(hold&&(hold[1]||hold[2])){
   const field=hold[1]==='SIZE'?'尺寸':hold[1]==='SP'?'设定值':'';
   add(field||'原图保留项',hold[2]?'HOLD '+hold[2]:'HOLD',hold[2]?(field||'原图')+'待定，保留项 '+hold[2]:field+'待定，原图未列保留项编号');
   return {title:'原图待定标注',source:'drawing',fields}
  }
  const conditions={'(FIRE)':'火灾工况','(TUBE RUPTURE)':'管束破裂工况','(BLOCKAGE)':'堵塞工况'};
  if(conditions[value]){add('工况',String(raw).trim(),conditions[value]);return {title:'原图工况说明',source:'drawing',fields}}
  return null
 }
 function decode(raw,c,platform,standard) {
  const selected=standard??(platform==='PRP'?'prp':platform?'old':null);
  const data=decodeFields(raw,c,selected==='prp'?'PRP':'');
  if(!selected||!data||data.source===selected||data.source==='drawing'||(selected==='prp'&&data.source==='valve-number'))return data;
  if(isPlainSize(raw))return {...data,source:'drawing',fields:data.fields.slice(0,1)};
  return null;
 }
 function isPlainSize(raw){return singleSize.test(normalize(raw))}
 // The numbering table uses different letters from the stamped drawing legend.
 const connectionTerms={
  RF:'突面法兰（RF）', FF:'平面法兰（FF）', RTJ:'环连接面法兰（RTJ）',
  BW:'对焊（BW）', SW:'承插焊（SW）', '螺纹 NPT':'美制管螺纹连接（NPT）',
  'BW×NPT':'对焊 × 美制管螺纹（BW × NPT）',
  'RTJ×NPT':'环连接面法兰 × 美制管螺纹（RTJ × NPT）',
  '加长系列':'加长系列连接', '整体':'整体连接', 'IX槽':'IX 槽连接',
  '锥形-lok公的':'锥形 Lok 公接头', '熔点（原表写法）':'熔点连接（原表用语）'
 };
 function connectionMeaning(value){
  return connectionTerms[value]||value;
 }
 function decodeFields(raw,c,platform) {
  const value=normalize(raw);
  if(invalidInches(value))return null;
  const prp=platform==='PRP',project=prp?c.platforms?.PRP:null;
  if(prp){const field=instrumentParameter(raw);if(field)return field}
  if(prp&&!project)return null;
  const numbered=project||c;
  const fields=[];
  const add=(name,code,meaning)=>fields.push({name,code,meaning:meaning||unknown});
  const compact=prp&&project.compact;
  function compactEntry(code,size){
   if(size)add('公称尺寸',size,sizeText(size));
   const columns=project.valveNumberFields;
   const m=columns&&/^([A-Z])([A-Z])(\d{1,2})([A-Z])([A-Z])([A-Z0-9]*)$/.exec(code);
   add('原图代号',code,m?'海油阀门命名编号对照表':'图例未列出该代号的逐位含义');
   if(m){
    ['阀门类型','压力','阀体材料','内件','连接方式'].forEach((name,i)=>{
     const fieldCode=m[i+1],meaning=columns[name]?.[fieldCode];
     add(name,fieldCode,name==='连接方式'?connectionMeaning(meaning):meaning);
    });
    for(const ch of m[6])add('特征',ch,columns['特征']?.[ch]);
   }
   const found=compact?.[code];
   if(found?.types?.length)add('同号图形',code,found.types.join('、'));
   const exact=size&&found?.sizes?.[size],group=size&&found?.sizes?(exact||{count:0}):found;
   const scope=exact?size+' 同规格原图示例':size&&found?.sizes?size+' 当前无此规格原图示例':'同号原图示例 · 全部尺寸';
   return {title:'阀门规格标注',source:m?'valve-number':'prp',page:1,fields,examples:group?.examples,count:group?.count,scope,observedTypes:found?.types||[],typeExample:found?.typeExample};
  }
  const sample=project?.sampleConnection;
  if(sample&&(value===sample.code||sample.labels.includes(value))){
   add('图例缩写',sample.code,sample.english+' · '+sample.meaning);
   if(value!==sample.code)add('原图数字后缀',value.slice(sample.code.length),sample.suffixNote);
   return {title:'取样接口标注',source:'prp',page:sample.pages[0],pages:sample.pages,
    markKind:value===sample.code?'标注系列':'标注',note:sample.detail,fields};
  }
  if(compact?.[value]||(project?.valveNumberFields&&/^[BGLCNFTPD][A-Z]\d{1,2}[A-Z]{2}[A-Z0-9]*$/.test(value)))return compactEntry(value);
  if(prp){const note=engineeringNote(raw,value);if(note)return note}
  let m=valve.exec(value);
  if(m){
   const [,size,grade,type,end,special,opposite]=m;
   if(size)add('公称尺寸',size,sizeText(size));
   add('管道等级',grade,numbered.classes?.[grade]);add('阀门型式',type,numbered.valves?.[type]);add('端部连接',end,numbered.ends?.[end]);
   for(const code of special)add('特殊型式',code,numbered.special?.[code]);
   if(opposite)add('另一端连接','O'+opposite,numbered.ends?.[opposite]);
   return {title:numbered.valves?.[type]||'阀门编号',source:prp?'prp':'old',page:1,fields};
  }
  m=pipe.exec(value);
  if(m){
   const [,size,service,system,sequence,grade,insulation]=m;
   add('公称尺寸',size,sizeText(size));add('介质',service,numbered.service?.[service]);add('系统号',system,numbered.systems?.[system]);
   add('管线顺序号',sequence,'系统内的管线顺序号');add('管道等级',grade,numbered.classes?.[grade]);
   if(insulation)add('绝热代号',insulation,numbered.insulation?.[insulation]);
   return {title:'管线编号',source:prp?'prp':'old',page:1,fields};
  }
  if(prp){
   // These published line numbers use a single serial field and a four-character class.
   // Keep the serial intact: the stamped legend does not define its internal split.
   const line=/^((?:\d+(?: \d+\/\d+|\/\d+)?|X)")-([A-Z][A-Z0-9]{0,3})-(\d+(?:-\d+)?)-([A-Z]\d[A-Z0-9]*)((?:-[A-Z][A-Z0-9]*)*)$/.exec(value);
   if(line){
    add('公称尺寸',line[1],line[1]==='X"'?'原图尺寸待定':sizeText(line[1]));
    add('介质代号',line[2],project.service?.[line[2]]||'原图介质代号，释义待核');
    add('管线编号段',line[3],'原图编号，保留前导零');
    add('管道等级',line[4],project.classes?.[line[4]]||'原图完整等级代号，材料及压力等级待核');
    for(const suffix of line[5].split('-').filter(Boolean))add('附加代号',suffix,project.insulation?.[suffix]);
    return {title:'管线编号',source:'drawing',markKind:'原文',fields};
   }
  }
  m=!prp&&modern.exec(value);
  if(m){
   const [,size,service,system,sequence,grade,insulation]=m;
   const manual=grade.length===4;
   add('公称尺寸',size,sizeText(size));add('介质',service,(manual?c.manualService:c.newService)[service]);
   add('系统号',system,(manual?c.manualSystems:c.newSystems)[system]);add('管线顺序号',sequence,'系统内的管线顺序号');
   add('压力等级',grade[0],(manual?c.manualRatings:c.ratings)[grade[0]]);
   if(manual){
    add('材料及明细',grade.slice(1,3),c.manualMaterials[grade.slice(1,3)]);
    add('特殊要求',grade[3],c.manualRequirements[grade[3]]);
   }else{
    add('等级细分',grade[1],grade[1]==='0'?'完整压力等级':'细分等级 '+grade[1]);
    add('材料',grade.slice(2,4),c.materials[grade.slice(2,4)]);add('腐蚀／冲蚀／机械裕量',grade[4],c.allowance[grade[4]]);
    add('特殊要求',grade[5],c.requirements[grade[5]]);
   }
   if(insulation){
    const match=/^([HTSPC]+)(\d{2})?$/.exec(insulation);
    if(match){for(const ch of match[1])add('绝热／伴热',ch,c.newInsulation[ch]);if(match[2])add('维持温度',match[2],Number(match[2])+' ℃')}
    else add('绝热代号',insulation);
   }
   return {title:'管线编号',source:manual?'manual':'new',page:1,fields};
  }
  m=/^(\d+(?: \d+\/\d+|\/\d+)?)"\s*([A-Z]{1,3}\d[A-Z0-9]{1,8})?$/.exec(value);
  if(m){
   if(prp&&m[2])return compactEntry(m[2],m[1]+'"');
   add('公称尺寸',m[1]+'"',sizeText(m[1]+'"'));
   if(m[2])add('原图代号',m[2],'项目图例未核实该串的分段含义');
   return {title:'阀门规格标注',source:prp?'prp':'manual',page:1,fields,...(prp&&!m[2]?{markKind:'尺寸'}:{})};
  }
  if(prp){
   if(project.marks?.[value]){add('原图标注',value,project.marks[value]);return {title:'图纸标注',source:'prp',page:1,fields}}
   if(stateMarks.test(value)){
    for(const code of value.split(' '))add('原图标注',code,project.marks?.[code]);return {title:'图纸标注',source:'prp',page:1,fields};
   }
   const functionTag=/^(?:([A-Z][A-Z0-9]*)-)?([A-Z]{2,5})[- ]?(\d+[A-Z]{0,2}(?:\/[A-Z])?)$/.exec(value);
   if(functionTag&&(value.includes('-')||project.functions?.[functionTag[2]])){
    const [,prefix,code,seq]=functionTag;if(prefix)add('位号前缀',prefix,'原图标注的区域或平台前缀');
    add('功能代号',code,project.functions?.[code]||project.marks?.[code]);add('编号',seq,'原图功能位号编号');
    return {title:'功能位号',source:'prp',page:1,fields};
   }
   return null;
  }
  if(value==='FB'){
   add('缩写',value,'FULL BORE · 全通径');
   return {title:'阀门标注',source:'manual',page:1,fields};
  }
  m=/^(?:([A-Z][A-Z0-9]*)-)?(SDV|BDV|PSV)[- ]?(\d+[A-Z]?)$/.exec(value);
  if(m){
   if(m[1])add('位号前缀',m[1],'原图标注的区域或平台前缀');
   add('功能代号',m[2],c.functions[m[2]]);add('编号',m[3],'原图功能位号编号');
   return {title:c.functions[m[2]],source:'new',page:3,fields};
  }
  return null;
 }
 function selection(item,object,record,clicked,platform){
  const distinct=values=>[...new Set(values.filter(Boolean))];
  const attrs=Object.fromEntries((item.attributes||[]).map(a=>[a.key,String(a.value||'').trim()]).filter(([,v])=>v&&v!=='-'));
  const line=attrs.LN_TAG||attrs['LINE-TAG']||attrs.LINE_NO;
  const labels=record?.labels||[];
  const isValve=record?.kind==='阀门'||object?.kind==='阀门'||attrs.VA_TAG||attrs.VTAG||attrs.PSV_TAG;
  const markedSymbol=record?.kind==='CAD 符号'&&labels.some(l=>l.sourceRole==='XVT');
  if(markedSymbol&&platform==='PRP'){
   const marks=labels.filter(l=>l.sourceRole==='XVT'&&l.association==='CAD 双向句柄'&&isSampleLabel(l.text,platform));
   if(marks.length&&marks.length===labels.length){
    return {tags:distinct(marks.map(l=>l.text)),marks:[],kind:'取样接口',block:item.block,
     focus:marks.find(l=>l.handle===clicked)?.text,
     attribution:new Map(marks.map(l=>[l.text,new Set([l.association])])),
     sourceRoles:new Map(marks.map(l=>[l.text,new Set([l.sourceRole])]))}
   }
  }
  if(isValve||record?.kind==='保护元件'||record?.kind==='管件'||markedSymbol){
   const splitTag=record?.tag||[attrs.PSV_TAG,attrs.PSV_NUM].filter(Boolean).join('-');
   const explicit=distinct([splitTag,attrs.VA_TAG,attrs.VTAG]);
   if(!explicit.length&&item.tag)explicit.push(item.tag);
   const rawLabels=labels.filter(l=>!['function','loop','suffix'].includes(l.role)).map(l=>l.text);
   const tags=explicit.length?explicit:distinct(labels.filter(l=>(!l.role||l.role==='spec')&&/\d/.test(l.text)).map(l=>l.text));
   const marks=distinct([...rawLabels,attrs.VSIZE,attrs.VSTATUS,attrs.VA_POST]).filter(v=>!tags.includes(v));
   const picked=labels.find(l=>l.handle===clicked);
   const noteKey=l=>['function','loop','suffix'].includes(l.role)?splitTag:l.text;
   const attribution=new Map(),sourceRoles=new Map();
   for(const l of labels){
    const key=noteKey(l);if(!key)continue;
    if(l.sourceRole){if(!sourceRoles.has(key))sourceRoles.set(key,new Set());sourceRoles.get(key).add(l.sourceRole)}
    if(!l.association)continue;
    if(!attribution.has(key))attribution.set(key,new Set());attribution.get(key).add(l.association);
   }
   return {tags,marks,kind:record?.title||'阀门',symbol:record?.title||'',evidence:record?.evidence,block:item.block,focus:picked&&noteKey(picked),attribution,sourceRoles};
  }
  if(record?.kind==='原图标注'||record?.kind==='仪表参数标注'){
   const choice={tags:[record.title],kind:record.kind,evidence:record.evidence};
   if(record.sourceRole)choice.sourceRoles=new Map([[record.title,new Set([record.sourceRole])]]);
   return choice
  }
  if(line)return {tags:[line],kind:'管线'};
  if(record?.kind==='仪表'){
   // Older indexes keep the tag assembled inside the instrument ring in its title.
   const tag=record.tag||(/^[A-Z]{1,8}-\d{2,6}[A-Z]{0,2}(?:\/[A-Z])?$/i.test(record.title||'')?record.title:'');
   const fields=labels.filter(l=>l.role==='instrumentParameter'&&l.association==='CAD 双向句柄');
   if(fields.length){
    const attribution=new Map(),sourceRoles=new Map();
    for(const field of fields){
     attribution.set(field.text,new Set([field.association]));
     if(!sourceRoles.has(field.text))sourceRoles.set(field.text,new Set());
     if(field.sourceRole)sourceRoles.get(field.text).add(field.sourceRole);
    }
    return {tags:tag?[tag]:[],marks:distinct(fields.map(f=>f.text)),kind:'仪表',
     focus:fields.find(f=>f.handle===clicked)?.text,attribution,sourceRoles};
   }
   if(tag)return {tags:[tag],kind:record.title||'仪表'};
  }
  if(record?.kind==='管线标注')return {tags:[record.title],kind:'管线标注'};
  if(object?.kind==='管线')return {tags:distinct(object.lineTags||[]),kind:'管线'};
  if(object?.kind==='管线标注')return {tags:distinct([item.tag||object.label]),kind:object.kind};
  if((item.entity==='TEXT'||item.entity==='MTEXT')&&item.texts?.length===1){
   const raw=item.texts[0].trim();
   if(platform==='PRP'&&instrumentParameter(raw))return {tags:[raw],kind:'仪表参数标注'};
   // A standalone note retains its own CAD identity, including ambiguous associations.
   if(isAnnotation(raw,platform))return {tags:[raw],kind:'原图标注'};
  }
  return null;
 }
 function isSampleLabel(raw,platform){
  return platform==='PRP'&&/^SC[12]$/.test(normalize(raw));
 }
 function isAnnotation(raw,platform){
  const text=normalize(raw);
  if(invalidInches(text))return false;
  return isSampleLabel(text,platform)||valve.test(text)||pipe.test(text)||modern.test(text)||stateMarks.test(text)||!!engineeringNote(raw,text)||/^(?:\d+(?: \d+\/\d+|\/\d+)?)"(?:\s*[A-Z]{1,3}\d[A-Z0-9]{1,8})?$/.test(text)
 }
 return {decode,selection,isSize:raw=>singleSize.test(normalize(raw))&&!invalidInches(normalize(raw)),isAnnotation,isSampleLabel,normalize,sizeSpecs,symbolMatch,instrumentParameter,connectionMeaning};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=PidLegend;
