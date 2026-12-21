// Find the dark section headers on an InBody 570 sheet, even if tilted.
function reportBars(img){
  const c=document.createElement('canvas'),w=c.width=640,h=c.height=Math.round(w*img.height/img.width);
  const ctx=c.getContext('2d');ctx.drawImage(img,0,0,w,h);
  const p=ctx.getImageData(0,0,w,h).data;
  const dark=new Uint8Array(w*h),bars=[];
  for(let i=0;i<dark.length;i++)dark[i]=p[4*i+1]<120;
  for(let i=2;i<dark.length-2;i++)if(dark[i-1]&&(dark[i+1]||dark[i+2]))dark[i]=1;
  for(let i=0;i<dark.length;i++){
    if(!dark[i])continue;
    const todo=[i];dark[i]=0;
    let l=w,r=0,t=h,b=0,n=0,x=0,y=0,xx=0,xy=0;
    while(todo.length){
      const j=todo.pop(),a=j%w,d=Math.floor(j/w);
      l=Math.min(l,a);r=Math.max(r,a);t=Math.min(t,d);b=Math.max(b,d);
      n++;x+=a;y+=d;xx+=a*a;xy+=a*d;
      for(const k of [j-1,j+1,j-w,j+w])if(dark[k]){dark[k]=0;todo.push(k)}
    }
    if(r-l<150||b-t>(r-l)*.19||n<(r-l)*2)continue;
    const slope=(xy-x*y/n)/(xx-x*x/n);
    bars.push([l,Math.round(y/n+slope*(l-x/n)),r-l,+slope.toFixed(4)]);
  }
  return bars.sort((a,b)=>a[1]-b[1]);
}
async function readInBody(file,fields){
 const img=await createImageBitmap(file);
 try{
 if(img.height>img.width*2.8)throw Error("Снимите только лист InBody.");
 const bars=reportBars(img);
 const start=bars.findIndex(([x,y,w],i)=>w>210&&[.36,.68,.93,1.44].every((gap,j)=>{
   const next=bars[i+j+1];return next&&Math.abs((next[1]-y)/w-gap)<.06&&Math.abs(next[2]/w-1)<.1
 }));
 if(start<0)throw Error('Не вижу таблицы InBody 570. Снимите весь лист прямо сверху при хорошем свете.');
 // Each crop is relative to its header, in units of 1/285 of the header width.
 const rows=[
 ['date',0,209,-31,73,12],['water',0,64,11,34,10],['protein',0,65,30,33,9],
 ['minerals',0,64,47,34,9],['fatKg',0,65,63,33,10],['weight',0,249,41,35,11],
 ['score',0,333,26,38,23],
 ['weight',1,64,18,215,12],['muscle',1,64,38,215,10],['fatKg',1,64,58,215,10],
 ['fatPct',2,64,37,215,10],
 ['bmr',4,363,-28,23,11],['visceral',4,367,-15,22,10]
 ];
 for(const [i,key] of ['armR','armL','trunk','legR','legL'].entries()){
   rows.push([key+'Kg',3,65,17+i*22.5,180,8],[key,3,65,24+i*22.5,180,8],
    [key+'Fat',3,343,26+i*11,21,10]);
 }
 const c=document.createElement('canvas');c.width=1100;c.height=rows.length*100;
 const ctx=c.getContext('2d',{willReadFrequently:true});
 ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
 rows.forEach(([key,index,left,top,width,height],i)=>{
   const [x,y,w,m]=bars[start+index],s=w/285,f=img.width/640;
   const z=5,cy=i*100+50;
   ctx.save();
   ctx.beginPath();ctx.rect(25,cy-height*z/2,width*z,height*z);ctx.clip();
   ctx.setTransform(z/s/f,-m*z/s/f,0,z/s/f,25-z*(x/s+left),cy-z*((y-m*x)/s+top));
   
   ctx.drawImage(img,0,0);ctx.restore();ctx.resetTransform();
   const a=ctx.getImageData(25,cy-height*z/2,width*z,height*z);
   ctx.fillRect(0,cy-50,c.width,100);
   for(let j=0;j<a.data.length;j+=4){
     const v=(a.data[j+1]-150)*3+128;
     a.data[j]=a.data[j+1]=a.data[j+2]=v;
   }
   let first=0,last=a.width;
   if(width>=180){
     // Ignore the solid graph to the left of the printed value.
     let run=0;
     for(let col=0;col<a.width;col++){
       let count=0;
       for(let row=0;row<a.height;row++)if(a.data[(row*a.width+col)*4]<80)count++;
       run=count>a.height*.21?run+1:0;
       if(run>17)first=col+6;
     }
     last=first+(height===8?124:145);
     if(first<40)return;
   }
   ctx.putImageData(a,25-first,cy-height*z/2,first,0,last-first,a.height)
 });

 if(!window.Tesseract)await new Promise((ok,fail)=>{
   const script=document.createElement('script');script.src='ocr/tesseract.min.js';script.onload=ok;script.onerror=fail;document.head.append(script)
 });
 const url=new URL('ocr/',location.href).href;
 const worker=await Tesseract.createWorker('eng',1,{workerPath:url+'worker.min.js',corePath:url+'tesseract-core-lstm.wasm.js',langPath:url,workerBlobURL:false});
 try{
 async function scan(mode){
 await worker.setParameters({tessedit_char_whitelist:'0123456789.,/',tessedit_pageseg_mode:mode});
 const {data}=await worker.recognize(c,{}, {tsv:true});
 const found=rows.map(()=>'');
 for(const line of data.tsv.split('\n')){
   const a=line.split('\t');if(a[0]==='5')found[Math.floor((+a[7]+a[9]/2)/100)]+=a[11];
 }
 return found;
 }
 const sparse=await scan('11'),block=await scan('6');
 return extractReport(fields,rows,sparse,block);
 }finally{await worker.terminate()}
 }finally{img.close()}
}

function extractReport(fields,rows,...passes){
 const options={};
 rows.forEach(([key],i)=>{
   const list=options[key]??=[];
   for(const pass of passes){
     const v=pass[i].replace(/,/g,'.').replace(/[./]+$/,'');
     if(key==='date'){
       const m=v.match(/^(\d\d)\.(\d\d)\.(20\d\d)(?:\d{4})?$/);
       if(m)list.push(m[3]+'-'+m[2]+'-'+m[1]);
       continue
     }
     const integer=['score','bmr','visceral'].includes(key);
     if(!(integer?/^\d+$/:/^\d{1,3}\.\d{1,2}$/).test(v))continue;
     if((key.endsWith('Fat')||['weight','muscle','fatKg','fatPct'].includes(key))&&v.split('.')[1].length!==1)continue;
     const limits={water:[5,100],protein:[3,30],minerals:[1,12],bmr:[500,5000],trunkKg:[5,65],trunk:[30,200]};
     const [lo,hi]=limits[key]||fields.find(f=>f[0]===key)?.slice(2)||[0,60];
     if(+v>=lo&&+v<=hi)list.push(+v)
   }
 });
 const out={};
 for(const [key,values] of Object.entries(options)){
   if(!values.length)continue;
   if(new Set(values).size===1)out[key]=values[0];
 }
 // Weight and fat mass are printed twice. Use only an unambiguous triple.
 const unique=k=>{
   const values=options[k],choices=[...new Set(values)];
   const majority=choices.find(x=>values.filter(v=>v===x).length>values.length/2);
   return majority==null?choices:[majority];
 };
 if(options.weight.length&&options.fatKg.length&&options.fatPct.length){
   const matches=[];
   for(const weight of [...new Set(options.weight)])for(const fatKg of unique('fatKg'))for(const fatPct of unique('fatPct')){
     if(Math.abs(weight*fatPct/100-fatKg)<.16)matches.push({weight,fatKg,fatPct});
   }
   const preferred=matches.filter(m=>unique("weight").includes(m.weight));
   if(preferred.length===1)Object.assign(out,preferred[0]);
   else if(matches.length===1)Object.assign(out,matches[0]);
   else if(!matches.length){delete out.fatKg;delete out.fatPct}
 }
 return out
}
