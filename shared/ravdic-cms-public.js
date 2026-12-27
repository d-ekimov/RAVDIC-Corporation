/* Public CMS read adapter. Candidate gate: do not activate until the SQL/API/RLS is verified. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory;
  else if(!root.RAVDICNews)root.RAVDICNews=factory(root);
})(typeof globalThis!=='undefined'?globalThis:this,function createNews(env){
  'use strict';
  const sites=new Set(['corporation','games','robotics','apps','web']);
  const cols='article_id,revision,title_ru,title_en,body_ru,body_en,sites,media_key,publish_at';
  const mediaKey=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(v);
  async function safeImage(blob,key){if(!mediaKey(key)||!blob||blob.size<12||blob.size>5242880||typeof blob.slice!=='function')return false;
    const b=new Uint8Array(await blob.slice(0,12).arrayBuffer()),ext=key.split('.').at(-1);
    if(ext==='png')return blob.type==='image/png'&&b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71&&b[4]===13&&b[5]===10&&b[6]===26&&b[7]===10;
    if(ext==='jpg')return blob.type==='image/jpeg'&&b[0]===255&&b[1]===216&&b[2]===255;
    return blob.type==='image/webp'&&String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP';
  }
  function valid(row,site,cutoff){
    if(!row||typeof row.article_id!=='string'||!Array.isArray(row.sites)||!row.sites.includes(site)||row.sites.some(x=>!sites.has(x))||row.media_key!==null&&!mediaKey(row.media_key))return false;
    const time=Date.parse(row.publish_at);
    if(!Number.isFinite(time)||time>cutoff)return false;
    return ['title_ru','title_en','body_ru','body_en'].every(k=>typeof row[k]==='string'&&row[k].length>0&&row[k].length<=50000);
  }
  async function loadPublished(client,site,now=Date.now()){
    if(!sites.has(site)||!Number.isFinite(now))throw Error('Invalid public CMS scope');
    const result=await client.from('ravdic_cms_publications').select(cols).contains('sites',[site])
      .lte('publish_at',new Date(now).toISOString()).order('publish_at',{ascending:false}).limit(20);
    if(result?.error||!Array.isArray(result?.data)||result.data.length>20)throw Error('Published news unavailable');
    return result.data.filter(row=>valid(row,site,now));
  }
  function renderPublished(host,rows,lang,doc){
    host.replaceChildren();
    if(!rows.length){
      const p=doc.createElement('p');p.textContent=lang==='en'?'No published news yet.':'Опубликованных новостей пока нет.';host.append(p);return;
    }
    for(const row of rows){
      const article=doc.createElement('article');article.className='ravdic-cms-article';
      const title=doc.createElement('h3');title.textContent=lang==='en'?row.title_en:row.title_ru;
      const body=doc.createElement('p');body.style.whiteSpace='pre-wrap';body.style.overflowWrap='anywhere';body.textContent=lang==='en'?row.body_en:row.body_ru;
      const date=doc.createElement('time');date.dateTime=row.publish_at;date.textContent=new Date(row.publish_at).toLocaleDateString(lang==='en'?'en':'ru');
      article.append(title,date,body);host.append(article);
    }
  }
  function scope(rootUrl,loc){
    try{
      const root=new URL(rootUrl), current=new URL(loc.href);
      if(root.origin!==current.origin||!current.pathname.startsWith(root.pathname))return null;
      const tail=current.pathname.slice(root.pathname.length);
      if(tail===''||tail==='index.html')return 'corporation';
      const target=tail.replace(/\/?index\.html$/,'').replace(/\/$/,'');
      return sites.has(target)&&target!=='corporation'?target:null;
    }catch{return null;}
  }
  async function mountPublicNews(api,rootUrl){
    if(!api?.config?.liveEnabled||api.config?.cmsEnabled!==true)return;
    const doc=env.document,site=scope(rootUrl,env.location);
    if(!doc||!site)return;
    let rev=0;const imageUrls=new Set();function releaseImages(){for(const url of imageUrls)env.URL?.revokeObjectURL(url);imageUrls.clear()}
    async function refresh(){
      const tag=++rev;releaseImages();
      const target=site==='corporation'?doc.getElementById('news'):env.location.hash==='#news'?doc.getElementById('main'):null;
      if(!target)return;
      for(const placeholder of target.querySelectorAll('[data-ravdic-cms-placeholder]'))placeholder.hidden=true;
      let host=target.querySelector('[data-ravdic-cms-public]');
      if(!host){host=doc.createElement('div');host.dataset.ravdicCmsPublic='1';host.setAttribute('aria-live','polite');target.append(host);}
      try{
        const client=await api.getClient(),rows=await loadPublished(client,site);
        if(tag!==rev||!host.isConnected)return;
        renderPublished(host,rows,doc.documentElement.lang,doc);
        if(api.config?.cmsMediaEnabled===true&&env.URL?.createObjectURL&&client?.storage){
          await Promise.all(rows.map(async(row,index)=>{
            if(!mediaKey(row.media_key))return;const article=host.children[index];if(!article)return;
            try{const r=await client.storage.from('ravdic-cms-media').download(row.media_key);
              if(tag!==rev||!article.isConnected||r?.error||!await safeImage(r?.data,row.media_key)||tag!==rev||!article.isConnected)return;
              const url=env.URL.createObjectURL(r.data);imageUrls.add(url);
              const img=doc.createElement('img');img.alt=doc.documentElement.lang==='en'?row.title_en:row.title_ru;img.style.maxWidth='100%';img.style.maxHeight='420px';img.style.objectFit='contain';img.style.display='block';img.style.margin='0.8rem 0';img.src=url;article.append(img);
            }catch{/* Published text remains available if image download fails. */}
          }));
        }
      }catch{
        if(tag!==rev||!host.isConnected)return;
        host.textContent=doc.documentElement.lang==='en'?'Published news is currently unavailable.':'Новости временно недоступны.';
      }
    }
    env.addEventListener('pagehide',()=>{rev++;releaseImages()});
    env.addEventListener('hashchange',()=>{setTimeout(refresh,0);});
    new env.MutationObserver(()=>{void refresh();}).observe(doc.documentElement,{attributes:true,attributeFilter:['lang']});
    await refresh();
  }
  return Object.freeze({loadPublished,renderPublished,scope,mountPublicNews,mediaKey,safeImage});
});
