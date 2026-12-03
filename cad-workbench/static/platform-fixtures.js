// Identify the diffuser inside an installed fixture. Fixture supports and the
// copied AVEVA lighting catalogue have their own nodes in the same source tree.
const fixtureTag=/^\/?(?:EL|LIG)-\d{5,6}(?:-(?:EXIT|FLUSH))?[+]?$/i;
const lensTypes=[
 [/线[型性]灯/,/^PYRAMID 2\b/i],
 [/[蓬棚]顶灯/,/^DISH 1\b/i],
 [/泛光灯|投光灯/,/^BOX 1\b/i],
 [/嵌装灯|嵌入.*灯/,/^BOX 2\b/i],
 [/出口灯/,/^BOX 1\b/i]
];
export function findFixtures(tree){
 const fixtures=[],lenses=new Set();
 for(let i=1;i<tree.length;i++){
  const row=tree[i];
  if(!fixtureTag.test(row[2]))continue;
  const family=tree[row[0]]?.[2]||'';
  if(/支架|模板|支座|support|template/i.test(family))continue;
  // The exit-sign zone also contains wall switches and sockets. The sign is
  // modelled as a single thin face, even where its tag omits the EXIT suffix.
  if(/出口灯/.test(family)&&row[1]!==i+1)continue;
  const pattern=lensTypes.find(([name])=>name.test(family))?.[1];
  if(!pattern)continue;
  for(let j=i+1;j<=row[1];j++){
   const lens=tree[j],b=lens[4];
   if(!b||!pattern.test(lens[2]))continue;
   for(let k=j;k<=lens[1];k++)lenses.add(k);
   fixtures.push({node:j,x:(b[0]+b[3])/2,y:b[1]-.045,z:(b[2]+b[5])/2});
   break
  }
 }
 return {fixtures,lenses}
}
