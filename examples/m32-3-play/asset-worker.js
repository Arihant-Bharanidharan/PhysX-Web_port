// Parse generated benchmark assets off the main thread. The verified input is
// transferred, not modified or quantized; the complete vertex array is returned.
self.onmessage=event=>{
  try {
    const {kind,bytes}=event.data;
    if(!(bytes instanceof ArrayBuffer)) throw Error('asset bytes required');
    if(kind==='geometry') {
      if(bytes.byteLength%36) throw Error('invalid triangle geometry');
      const values=new Float32Array(bytes);
      for(const value of values) if(!Number.isFinite(value)) throw Error('nonfinite vertex');
      const normals=new Float32Array(values.length);
      for(let i=1;i<normals.length;i+=3) normals[i]=1;
      self.postMessage({kind,bytes,normals:normals.buffer,vertices:values.length/3},[bytes,normals.buffer]);
    } else if(kind==='audio') {
      const view=new DataView(bytes), text=new TextDecoder();
      if(text.decode(new Uint8Array(bytes,0,4))!=='RIFF'||text.decode(new Uint8Array(bytes,8,4))!=='WAVE'||
        view.getUint32(4,true)!==bytes.byteLength-8) throw Error('invalid PCM WAV');
      self.postMessage({kind,bytes,samples:(bytes.byteLength-44)/2},[bytes]);
    } else if(kind==='animation') {
      const parsed=JSON.parse(new TextDecoder().decode(bytes));
      if(parsed.format!=='physx-benchmark-keyframes-v1'||!Array.isArray(parsed.keys)) throw Error('invalid keyframes');
      self.postMessage({kind,bytes,keyframes:parsed.keys.length},[bytes]);
    } else throw Error('unknown asset kind');
  } catch(error) { self.postMessage({error:String(error)}); }
};
