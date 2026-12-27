/* Reads barcodes from camera frames, off the main thread. */
importScripts('zxing.js');
ZXingWASM.prepareZXingModule({overrides:{locateFile:(p,b)=>p.endsWith('.wasm')?new URL('zxing.wasm',self.location).href:b+p}});
const LIN=['Code128','Code39','Code93','Codabar','EAN13','EAN8','UPCA','UPCE','ITF'];
onmessage=async e=>{
  const {id,img,qr}=e.data;
  try{
    const r=await ZXingWASM.readBarcodes(img,{formats:qr?LIN.concat('QRCode','DataMatrix'):LIN,tryHarder:true,tryRotate:true,tryInvert:false,tryDownscale:true,maxNumberOfSymbols:6,minLineCount:2});
    postMessage({id,codes:r.filter(x=>x.isValid&&x.text).map(x=>{const p=x.position,c=[p.topLeft,p.topRight,p.bottomLeft,p.bottomRight];
      return {code:x.text,fmt:x.format,x:c.reduce((a,b)=>a+b.x,0)/4/img.width,y:c.reduce((a,b)=>a+b.y,0)/4/img.height}})});
  }catch(err){postMessage({id,err:String(err&&err.message||err),codes:[]})}
};
