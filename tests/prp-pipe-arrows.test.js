import assert from 'node:assert/strict';
import test from 'node:test';
import {curveFor,directionText,localPipe,sourceSegment} from '../cad-workbench/static/prp-pipe-links.js';

test('source arrow and local CAD preview share the same axis and pipe handle',()=>{
 const mark={segment:'P',angle:90,tip:[4,5],tail:[4,1]};
 const curve={points:[[4,0],[4,9],[7,9]]};
 const data={arrows:{A:mark,B:{status:'unplaced'}},labels:{L:{segment:'P'}},directionSegments:{P:{arrows:['A'],geometry:curve}}};
 for(const id of ['A','P','L'])assert.equal(sourceSegment(data,id),'P');
 assert.equal(sourceSegment(data,'B'),null);assert.equal(curveFor(data,'P'),curve);
 const pipe=localPipe('P','管段',curve.points,[['A',mark]]),arrow=pipe.directionMarks[0];
 assert.equal(arrow.handle,'A');assert.equal(arrow.tip[0],pipe.paths[0][0][0]);
 assert.ok(arrow.tip[2]<arrow.tail[2]);assert.equal(directionText(90),'图面向上');
});
