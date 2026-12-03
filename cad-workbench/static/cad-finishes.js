const horizontalPanel=255;
// Visual finishes for imported CAD geometry. Descendants inherit the nearest
// recognizable assembly. Source properties and geometry stay available for review.
export function cadFinishFamilies(tree){
 const kinds=new Uint8Array(tree.length);
 for(let i=0;i<tree.length;i++){
  const [parent,,name,,bounds]=tree[i];
  let kind=parent<0?0:kinds[parent];
  if(/^(?:GASKET|密封垫)\b/i.test(name))kind=18;
  else if(/^(?:VALVE|FLANGE|ELBOW|TEE|BEND|TUBE|REDUCER|BRANCH)\b|^\/PIPE[-_]/i.test(name))kind=3;
  else if(/^PANEL\b.*(?:飞机甲板|直升机甲板|DECK|甲板)|^\/?(?:HELI[-_ ]?DECK|PLATED[-_ ]?DECK)$/i.test(name))kind=1;
  else if(/^\/?(?:INST[-_]|WHP[A-Z]-(?:P[IT]|T[IT]|L[IT]|F[IT])[-\d])/i.test(name))kind=20;
  else if(/^\/?WHP[A-Z]-(?:P|V|E|F|K)-\d/i.test(name))kind=5;
  else if(/^PANEL\b/i.test(name)&&bounds&&bounds[4]-bounds[1]<.12*Math.min(bounds[3]-bounds[0],bounds[5]-bounds[2]))kind=horizontalPanel;
  else if(/^(?:SCTN|FRAMEWORK|HANDRAIL|PANEL)\b|^\/(?:STEEL|STRUCT)[-_]/i.test(name))kind=2;
  kinds[i]=kind
 }
 return kinds
}

export function cadVertexFinishes(families,runs,indices,color,alpha){
 const finish=new Uint8Array(color.length/3);
 for(let start=0,i=0;i<runs.length;i+=2){
  const end=runs[i],base=indices[start]*3;
  let kind=families[runs[i+1]];
  const r=color[base],g=color[base+1],b=color[base+2];
  // Chromatic CAD pipe and equipment colours represent a coated surface.
  if(alpha<.65)kind=19;
  else if((kind===3||kind===5||kind===20)&&Math.max(r,g,b)-Math.min(r,g,b)>24)kind=6;
  else if(kind===horizontalPanel)kind=g>r*1.12&&g>b*1.12?1:2;
  for(let j=start;j<end;j++)finish[indices[j]]=kind;
  start=end
 }
 return finish
}
