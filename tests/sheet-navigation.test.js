const test=require('node:test'),assert=require('node:assert/strict');
const {fromGesture,snapshot,restore,urlFor,focusView}=require('../cad-workbench/static/sheet-navigation.js');
test('locating small CAD lettering places it above a bottom sheet at a readable size',()=>{
 const canvas={left:0,right:390,top:200,bottom:520,width:390,height:320};
 const panel={left:0,right:390,top:430,bottom:850};
 const text=[1300,2100,260,36],fit=[0,0,16000,16000*320/390];
 const [x,y,width,height]=focusView(fit,text,null,text,canvas,panel);
 const units=width/canvas.width;
 assert.equal(units,36/15);
 assert.ok(Math.abs((1430-x)/units-195)<1e-6);
 assert.ok(Math.abs((2118-y)/units-115)<1e-6);
 assert.equal(height,units*canvas.height);
 assert.equal(focusView(fit,text,null,text,{...canvas,width:0},panel),null);
});
test('pinch zoom follows both the CAD anchor and finger centroid and clamps zoom',()=>{
 const v=[100,200,800,400],rect={left:10,top:20,width:400,height:200};
 const start={x:210,y:120},end={x:260,y:145};
 assert.deepEqual(fromGesture(v,rect,start,end,2,20,3200),[250,275,400,200]);
 assert.deepEqual(fromGesture(v,rect,start,end,1,20,3200),[0,150,800,400]);
 assert.equal(fromGesture(v,rect,start,end,1e4,20,3200)[2],20);
});
test('drawing navigation restores centre and magnification for a resized canvas',()=>{
 const saved=snapshot([10,20,120,60],[0,0,600,300]);
 assert.deepEqual(restore(saved,[0,0,600,900]),[10,-40,120,180]);
 assert.equal(restore({x:NaN,y:1,scale:1},[0,0,10,10]),null);
});
test('switching sheets clears the old handle and deep links retain their own selection',()=>{
 assert.equal(urlFor('http://localhost/?loc=FFF#d001','d002',null),'/#d002');
 assert.equal(urlFor('http://localhost/?loc=FFF#d001','d002','ABC'),'/?loc=ABC#d002');
 assert.equal(urlFor('http://localhost/?loc=FFF#d001','d002','ABC',true),'/?loc=ABC&entity=insert#d002');
 assert.equal(urlFor('http://localhost/?loc=FFF&entity=insert#d001','d002','ABC'),'/?loc=ABC#d002');
});
