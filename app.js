const $=id=>document.getElementById(id);
let db,book,ch=0,pos=0,speaking=false,run=0,size=+localStorage.size||19;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const store=m=>db.transaction('b',m).objectStore('b');
const html=s=>new DOMParser().parseFromString(s,'text/html');

async function epub(file){
  const zip=await JSZip.loadAsync(file);
  const xml=async p=>new DOMParser().parseFromString(await zip.file(p).async('string'),'application/xml');
  const root=(await xml('META-INF/container.xml')).querySelector('rootfile').getAttribute('full-path');
  const opf=await xml(root), base=new URL(root,'http://x/'), items={};
  opf.querySelectorAll('manifest > item').forEach(i=>items[i.getAttribute('id')]=i.getAttribute('href'));
  const chapters=[];
  for(const r of opf.querySelectorAll('spine > itemref')){
    const path=decodeURIComponent(new URL(items[r.getAttribute('idref')],base).pathname.slice(1));
    const d=html(await zip.file(path).async('string'));
    let ps=[...d.body.querySelectorAll('p,h1,h2,h3,h4,li')].map(e=>e.textContent.trim()).filter(Boolean);
    if(!ps.length) ps=d.body.textContent.split(/\n+/).map(s=>s.trim()).filter(Boolean);
    if(ps.length) chapters.push({name:ps[0].slice(0,60),ps});
  }
  return chapters;
}
function txt(s){
  const ps=s.split(/\n+/).map(x=>x.trim()).filter(Boolean),out=[];
  for(const p of ps){
    const head=/^(chương|hồi|chapter)\s+\d+/i.test(p);
    if(!out.length||head||out.at(-1).ps.length>=200) out.push({name:head?p.slice(0,60):'Phần '+(out.length+1),ps:[]});
    out.at(-1).ps.push(p);
  }
  return out;
}
async function library(){
  const all=await req(store('readonly').getAll());
  $('list').replaceChildren(...all.map(b=>{
    const li=document.createElement('li'),o=document.createElement('button'),x=document.createElement('button');
    o.textContent=b.title;o.onclick=()=>open(b);x.textContent='Xóa';
    x.onclick=async()=>{if(confirm('Xóa “'+b.title+'”?')){await req(store('readwrite').delete(b.id));library()}};
    li.append(o,x);return li;
  }));
}
function view(reading){$('lib').hidden=reading;$('read').hidden=$('bar').hidden=!reading}
function open(b){
  book=b;ch=b.ch||0;pos=b.pos||0;
  $('toc').replaceChildren(...b.chapters.map((c,i)=>new Option(c.name,i)));
  view(true);render();
}
function render(){
  const c=book.chapters[ch];
  $('toc').value=ch;$('title').textContent=c.name;
  $('text').replaceChildren(...c.ps.map((t,i)=>{const p=document.createElement('p');p.textContent=t;p.onclick=()=>{const was=speaking;stop();pos=i;save();if(was)play()};return p}));
  $('text').children[pos]?.scrollIntoView();
}
function save(){Object.assign(book,{ch,pos});req(store('readwrite').put(book))}
function go(n){if(n<0||n>=book.chapters.length)return;const was=speaking;stop();ch=n;pos=0;save();render();scrollTo(0,0);if(was)play()}
function stop(){run++;speaking=false;lock?.release();lock=null;speechSynthesis.cancel();$('speak').textContent='Nghe'}
function play(){speaking=true;navigator.wakeLock?.request('screen').then(l=>speaking?lock=l:l.release()).catch(()=>{});$('speak').textContent='Dừng';say(++run)}
function say(id){
  if(id!==run)return;
  const ps=$('text').children;
  if(pos>=ps.length){if(ch+1<book.chapters.length){ch++;pos=0;save();render();say(id)}else stop();return}
  [...ps].forEach((p,i)=>p.classList.toggle('on',i===pos));
  ps[pos].scrollIntoView({block:'center'});save();
  const u=new SpeechSynthesisUtterance(ps[pos].textContent);u.lang='vi-VN';
  u.voice=speechSynthesis.getVoices().find(v=>v.lang.startsWith('vi'))||null;
  u.onend=()=>{if(id===run){pos++;say(id)}};
  speechSynthesis.speak(u);
}
$('file').onchange=async e=>{
  const f=e.target.files[0];if(!f)return;
  $('msg').textContent='Đang thêm sách…';
  try{
    const chapters=await load(f);
    if(!chapters.length)throw Error('không tìm thấy chữ');
    await req(store('readwrite').add({title:f.name.replace(/\.\w+$/,''),chapters}));
    $('msg').textContent='';library();
  }catch(err){$('msg').textContent='Không thêm được sách: '+err.message}
  e.target.value='';
};
$('back').onclick=()=>{stop();view(false);library()};
$('toc').onchange=e=>go(+e.target.value);
$('prev').onclick=()=>go(ch-1);$('next').onclick=()=>go(ch+1);
$('speak').onclick=()=>speaking?stop():play();
function font(d){size=Math.min(30,Math.max(15,size+d));localStorage.size=size;document.documentElement.style.setProperty('--size',size+'px')}
$('small').onclick=()=>font(-2);$('big').onclick=()=>font(2);font(0);
const o=indexedDB.open('trangsach',1);
o.onupgradeneeded=()=>o.result.createObjectStore('b',{keyPath:'id',autoIncrement:true});
req(o).then(d=>{db=d;library()});
navigator.serviceWorker?.register('sw.js');

var lock=null,hit='';
const paged=ps=>txt(ps.join('\n'));
async function load(f){
  const ext=f.name.split('.').pop().toLowerCase();
  if(ext==='epub')return epub(f);
  if(ext==='docx'){
    const z=await JSZip.loadAsync(f);
    const d=new DOMParser().parseFromString(await z.file('word/document.xml').async('string'),'application/xml');
    return paged([...d.getElementsByTagName('w:p')].map(p=>[...p.getElementsByTagName('w:t')].map(t=>t.textContent).join('')));
  }
  if(ext==='fb2'){
    const buf=await f.arrayBuffer(),head=new TextDecoder().decode(buf.slice(0,200));
    const enc=head.match(/encoding=["']([\w-]+)/)?.[1]||'utf-8';
    const d=new DOMParser().parseFromString(new TextDecoder(enc).decode(buf),'application/xml');
    return paged([...d.querySelectorAll('body p')].map(p=>p.textContent));
  }
  if(ext==='pdf'){
    pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const pdf=await pdfjsLib.getDocument({data:await f.arrayBuffer(),isEvalSupported:false}).promise,out=[];
    for(let n=1;n<=pdf.numPages;n++){
      const t=await (await pdf.getPage(n)).getTextContent();
      const s=t.items.map(i=>i.str+(i.hasEOL?'\n':'')).join('');
      const ps=s.split(/(?<=[.!?…:”"])\s*\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
      if(ps.length)out.push({name:'Trang '+n,ps});
    }
    return out;
  }
  return txt(await f.text());
}
$('find').onclick=()=>{
  const q=prompt('Tìm trong sách',hit)?.toLowerCase();if(!q)return;hit=q;
  const all=book.chapters.flatMap((c,i)=>c.ps.map((p,j)=>({i,j,p})));
  const after=x=>x.i>ch||(x.i===ch&&x.j>pos),found=all.filter(x=>x.p.toLowerCase().includes(q));
  const r=found.find(after)||found[0];
  if(!r)return alert('Không tìm thấy “'+q+'”');
  stop();ch=r.i;pos=r.j;save();render();
};
$('backup').onclick=async()=>{
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(await req(store('readonly').getAll()))],{type:'application/json'}));
  a.download='trangsach-backup.json';a.click();
};
$('restore').onchange=async e=>{
  try{
    const list=JSON.parse(await e.target.files[0].text());
    const have=new Set((await req(store('readonly').getAll())).map(b=>b.title));
    for(const {id,...b} of list)if(b.title&&b.chapters&&!have.has(b.title))await req(store('readwrite').add(b));
    $('msg').textContent='Đã khôi phục.';library();
  }catch{$('msg').textContent='File sao lưu không hợp lệ.'}
  e.target.value='';
};
