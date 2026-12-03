// PDMS branches belong to a pipe by source hierarchy. Keep sibling order.
function isBranch(label,pipe){
 const path=label.replace(/^\//,'');
 if(path.startsWith(pipe)&&/^\/B\d+[A-Z]?$/i.test(path.slice(pipe.length)))return true;
 const explicit=/^BRANCH\s+\d+\s+of\s+PIPE\s+\/(.+)$/i.exec(label);
 return explicit?.[1]===pipe
}
export function pipeOf(tree,children,nodeId){
 for(let id=nodeId;id>=0;id=tree[id][0]){
  const name=tree[id][2].replace(/^\//,'');
  if(!name||/\/B\d+[A-Z]?$/i.test(name))continue;
  if(children.get(id)?.some(child=>isBranch(tree[child][2],name)))return id
 }
 return -1
}
export function pipeBranches(tree,children,id){
 const pipe=tree[id][2].replace(/^\//,'');
 return (children.get(id)||[]).filter(child=>isBranch(tree[child][2],pipe)).map(child=>({
  node:child,name:tree[child][2],members:children.get(child)||[]
 }))
}
