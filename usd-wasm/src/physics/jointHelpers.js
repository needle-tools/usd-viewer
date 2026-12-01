import {createJointHelpers as createHelpers} from '@needle-tools/simready/three';
import {Box3, Matrix4, Quaternion, Vector3} from 'three';

/** Use the moving part's visible size in mechanism units, capped at the shared default. */
export function createJointHelperRadius(controller, metersPerUnit) {
 const {root}=controller;
 root.updateWorldMatrix(true,true);
 const inverseRoot=new Matrix4().copy(root.matrixWorld).invert();
 const matrix=new Matrix4(), objectMatrix=new Matrix4(), transformed=new Box3();
 const bounds=new Map(), size=new Vector3();
 const physicalRadius=.08/(metersPerUnit>0?metersPerUnit:1);
 root.traverseVisible(object=>{
  if(!object.isMesh||!object.geometry||object.userData.usdHelperFor||object.userData.usdExcludeFromBounds)return;
  objectMatrix.multiplyMatrices(inverseRoot,object.matrixWorld);
  const instanced=object.isInstancedMesh;
  for(let index=0;index<(instanced?object.count:1);index++){
   const path=controller.bodyForObject?.(object,instanced?index:undefined)?.data.path;
   if(!path)continue;
   const geometry=object.geometry;
   if(!geometry.boundingBox)geometry.computeBoundingBox();
   if(!geometry.boundingBox||geometry.boundingBox.isEmpty())continue;
   if(instanced){object.getMatrixAt(index,matrix);matrix.premultiply(objectMatrix);}
   else matrix.copy(objectMatrix);
   if(!bounds.has(path))bounds.set(path,new Box3());
   bounds.get(path).union(transformed.copy(geometry.boundingBox).applyMatrix4(matrix));
  }
 });
 const radii=new Map();
 for(const [path,box] of bounds){
  const dimensions=box.getSize(size).toArray().filter(value=>value>0&&Number.isFinite(value)).sort((a,b)=>a-b);
  const width=dimensions[Math.floor((dimensions.length-1)/2)];
  if(width)radii.set(path,Math.min(physicalRadius,width*.12));
 }
 const sizes=[...radii.values()].sort((a,b)=>a-b);
 const fallback=sizes[Math.floor((sizes.length-1)/2)]??physicalRadius;
 return joint=>radii.get(joint.child)??radii.get(joint.parent)??fallback;
}
/** Add USD viewport identity and bounds policy to the shared Three helpers. */
export function createJointHelpers(mechanism,options){
 const helpers=createHelpers(mechanism,options);
 for(const object of helpers.objects)object.traverse(child=>{
  const path=child.userData.simreadyHelperFor;
  Object.assign(child.userData,{usdPath:path,usdHelperFor:path,usdHelperKind:'joints',usdExcludeFromBounds:true,usdHelperPickable:true});
  if(child.userData.simreadyJointPath)Object.assign(child.userData,{usdJointPath:child.userData.simreadyJointPath,usdInteractBody:child.userData.simreadyInteractBody});
 });
 return helpers;
}

/** Adapt solver poses to the source stage, without creating a second mechanism. */
export function createSimulationJointHelpers(simulation, snapshot, {worldSpace=false,...options}={}){
 const {root}=simulation;
 const joints=new Map(),bodies=new Map();
 for(const data of snapshot.joints || []){
  if(data.jointEnabled===false || !simulation.joints.has(data.path) || !['fixed','revolute','prismatic'].includes(data.type))continue;
  joints.set(data.path,{data,sign:1,parent:data.body0||'',child:data.body1||data.body0||'',
   dof:data.type==='fixed'?null:0,angular:data.type==='revolute',
   lower:data.limit?.enabled?(data.limit.lower??-Infinity):-Infinity,
   upper:data.limit?.enabled?(data.limit.upper??Infinity):Infinity});
 }
 const inverseRoot=new Matrix4(),inverseRotation=new Quaternion(),position=new Vector3(),rotation=new Quaternion();
 function updateSpace(){
  root.updateWorldMatrix(true,false);
  inverseRoot.copy(root.matrixWorld).invert();
  root.getWorldQuaternion(inverseRotation).invert();
 }
 for(const [path,record] of simulation.bodies){
  const body=worldSpace?{
   translation:()=>position.copy(record.body.translation()).applyMatrix4(inverseRoot),
   rotation:()=>rotation.copy(record.body.rotation()).premultiply(inverseRotation),
   isDynamic:()=>record.body.isDynamic(),
  }:record.body;
  bodies.set(path,{data:record.data,body});
 }
 updateSpace();
 const helpers=createJointHelpers({root,bodies,joints,metersPerUnit:snapshot.metersPerUnit||1,
  isPlaying:()=>simulation.isPlaying(),
  getJointValue(path){
   const value=simulation.getJointValue(path);
   return value!==null&&worldSpace&&joints.get(path)?.data.type==='prismatic'?value/(snapshot.metersPerUnit||1):value;
  },
 },options);
 return {...helpers,update(){updateSpace();helpers.update();}};
}
