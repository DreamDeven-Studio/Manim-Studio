const {StringDecoder}=require('node:string_decoder');
// Pipe data events are byte chunks, not messages. Keep stdout/stderr separate.
exports.createProtocolReader=()=>{
 const streams=new Map(),limit=1024*1024;
 return {push(chunk,stream='stdout'){
  let state=streams.get(stream);if(!state){state={decoder:new StringDecoder('utf8'),tail:'',dropping:false};streams.set(stream,state);}
  let text=state.decoder.write(Buffer.isBuffer(chunk)?chunk:Buffer.from(String(chunk)));
  if(state.dropping){const end=text.search(/[\r\n]/);if(end<0)return '';text=text.slice(end+1);state.dropping=false;}
  text=state.tail+text;
  const lines=text.split(/[\r\n]/);state.tail=lines.pop();
  if(state.tail.length>limit){state.tail='';state.dropping=true;}
  return lines.filter(line=>line.length<=limit&&line.includes('MANIM_STUDIO_')).join('\n');
 }};
};
