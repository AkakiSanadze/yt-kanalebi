(async()=>{
  const out=document.getElementById('out');
  const u='https://i.ytimg.com/vi/UB_C4pfsoUw/mqdefault.jpg';
  try{
    const r=await fetch(u); const blob=await r.blob();
    out.textContent=`status=${r.status} type=${r.headers.get('content-type')} bytes=${blob.size}`;
  }catch(e){ out.textContent='ERR '+e.message; }
  const img=new Image(); img.src=u; document.body.append(img);
  await new Promise(res=>setTimeout(res,2000));
  out.textContent+=' nw='+img.naturalWidth;
})();
