// Query-only auditions: never persist a provisional choice as the site default.
(async()=>{
 const selected=new URLSearchParams(location.search).get('cnFont');
 if(!selected||!document.body.dataset.project)return;
 const base=new URL('.',document.currentScript.src);
 const choices=await fetch(new URL('choices.json',base)).then(r=>r.json());
 const current=choices.find(c=>c.id===selected);if(!current)return;
 document.body.dataset.chineseTypePreview='true';
 const rule=document.createElement('style');rule.textContent=`body[data-project] .detail [lang="zh-CN"],body[data-project] .detail [lang="zh-CN"] :is(p,h2,h3,span){font-family:'${current.family}',sans-serif!important;font-weight:${current.weight}!important;}`;document.head.append(rule);
 const bar=document.createElement('aside');bar.className='cn-font-preview';bar.lang='zh-CN';
 const label=document.createElement('label');label.textContent='中文字体预览 ';const select=document.createElement('select');select.setAttribute('aria-label','选择预览中文字体');
 choices.forEach((c,i)=>{const option=document.createElement('option');option.value=c.id;option.textContent=String(i+1).padStart(2,'0')+' · '+c.label;option.selected=c.id===selected;select.append(option)});
 label.append(select);bar.append(label);
 const all=document.createElement('a');all.href=new URL('../../chinese-type-studio.html',base).href;all.textContent='查看 12 种对照';bar.append(all);
 const exit=document.createElement('a');const reset=new URL(location.href);reset.searchParams.delete('cnFont');exit.href=reset.href;exit.textContent='退出预览';bar.append(exit);
 select.addEventListener('change',()=>{const url=new URL(location.href);url.searchParams.set('cnFont',select.value);location.href=url.href});
 document.querySelector('main').prepend(bar);
 const translation=document.querySelector('[data-translation-toggle]');
 if(translation?.getAttribute('aria-expanded')==='false')translation.click();
})();
