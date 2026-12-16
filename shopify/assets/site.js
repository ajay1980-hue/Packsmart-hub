// Packsmart theme interactions
const recommendations={
  'Clothing|Small':{title:'Grey Mailing Bags · 230 × 300mm',handle:'grey-mailing-bags-230-x-300mm-9-x-12',note:'A compact self-seal mailer for smaller folded garments and lightweight ecommerce orders.'},
  'Clothing|Medium':{title:'Grey Mailing Bags · 250 × 350mm',handle:'grey-mailing-bags-250-x-350mm-10-x-14',note:'A practical all-round size for clothing, textiles and everyday ecommerce orders.'},
  'Clothing|Large':{title:'Grey Mailing Bags · 350 × 525mm',handle:'grey-mailing-bags-350-x-525mm-14-x-21',note:'The largest mailing-bag size currently in the Packsmart range for bulkier soft goods.'},
  'Books & media|Small':{title:'Padded Bubble Envelopes EP3 · 150 × 215mm',handle:'padded-bubble-envelopes-ep3-150-215mm',note:'A padded option for compact media, stationery and accessories that need everyday protection.'},
  'Books & media|Medium':{title:'Padded Bubble Envelopes EP4 · 180 × 265mm',handle:'bubble-envelopes-ep4-180-x-265mm',note:'A versatile A5-size padded mailer suited to books and ecommerce orders needing extra protection.'},
  'Books & media|Large':{title:'Padded Bubble Envelopes EP5 · 220 × 265mm',handle:'padded-bubble-envelopes-ep5-220-265mm',note:'A roomier padded envelope for larger books and boxed accessories.'},
  'Small accessories|Small':{title:'Self-Seal Bubble Pouches BP1 · 100 × 135mm',handle:'self-seal-bubble-pouches-bp1-100-135mm',note:'Compact bubble protection for jewellery, small components and delicate accessories.'},
  'Small accessories|Medium':{title:'Self-Seal Bubble Pouches BP3 · 180 × 235mm',handle:'self-seal-bubble-pouches-bp3-180-x-235mm',note:'A larger self-seal pouch for accessories and components needing cushioning.'},
  'Small accessories|Large':{title:'Self-Seal Bubble Pouches BP5 · 280 × 360mm',handle:'self-seal-bubble-pouches-bp5-280-360mm',note:'The largest bubble pouch currently in the range for bulkier protected items.'},
  'Delicate components|Small':{title:'Self-Seal Bubble Pouches BP1 · 100 × 135mm',handle:'self-seal-bubble-pouches-bp1-100-135mm',note:'Built-in bubble protection for small components where a plain mailing bag is not enough.'},
  'Delicate components|Medium':{title:'Self-Seal Bubble Pouches BP4 · 230 × 285mm',handle:'self-seal-bubble-pouches-bp4-230-285mm',note:'A versatile cushioned pouch for larger accessories, electronics and boxed items.'},
  'Delicate components|Large':{title:'Self-Seal Bubble Pouches BP5 · 280 × 360mm',handle:'self-seal-bubble-pouches-bp5-280-360mm',note:'The largest protective pouch currently available in the Packsmart catalogue.'}
};
function renderFinderResult(rec,orderPattern){
  const el=document.querySelector('#finderResult');if(!el)return;el.replaceChildren();
  const eyebrow=document.createElement('span');eyebrow.className='finder-result__eyebrow';eyebrow.textContent='Recommended starting point';
  const h=document.createElement('h3');h.textContent=rec.title;
  const note=document.createElement('p');note.textContent=rec.note;
  const caveat=document.createElement('p');caveat.className='finder-result__caveat';caveat.textContent='Check your packed item dimensions before ordering. Fit can vary with product thickness and cushioning.';
  const actions=document.createElement('div');actions.className='finder-result__actions';
  const product=document.createElement('a');product.className='btn primary';product.href=`/products/${rec.handle}`;product.textContent='View recommended product';
  const secondary=document.createElement('a');secondary.className='btn secondary';secondary.href=orderPattern==='Bulk / repeat'?'/pages/quick-order':'/collections/all';secondary.textContent=orderPattern==='Bulk / repeat'?'Build a Quick Order':'Compare all packaging';
  actions.append(product,secondary);el.append(eyebrow,h,note,caveat,actions);
}
function findSize(){
  const send=document.querySelector('#sendType')?.value||'Clothing';
  const size=document.querySelector('#itemSize')?.value||'Medium';
  const order=document.querySelector('#quantity')?.value||'Single / occasional';
  const rec=recommendations[`${send}|${size}`]||recommendations['Clothing|Medium'];
  renderFinderResult(rec,order);
}
function updateProductImage(button){const image=document.getElementById('ProductMainImage');if(!image)return;image.src=button.dataset.productImage;image.alt=button.dataset.productAlt||image.alt;document.querySelectorAll('.product-thumb').forEach(item=>item.classList.remove('is-active'));button.classList.add('is-active')}
function updateVariant(select){const option=select.options[select.selectedIndex];const price=document.getElementById('ProductPrice');if(!price)return;const compare=option.dataset.comparePrice||'';const current=option.dataset.price||'';const unit=option.dataset.unitLabel||'';price.replaceChildren();if(compare){const del=document.createElement('del');del.textContent=compare;price.append(del)}price.append(document.createTextNode(current));const unitEl=document.getElementById('ProductUnitPrice');if(unitEl){unitEl.textContent=unit;unitEl.hidden=!unit}}
document.addEventListener('click',event=>{const thumb=event.target.closest('[data-product-image]');if(thumb){updateProductImage(thumb);return}const finder=event.target.closest('[data-finder-submit]');if(finder){findSize();return}const chip=event.target.closest('.chip');if(chip){document.querySelectorAll('.chip').forEach(item=>item.classList.remove('active'));chip.classList.add('active');try{renderFinderResult(JSON.parse(chip.dataset.result||'{}'))}catch(error){console.warn('Unable to read packaging recommendation.',error)}}});
document.addEventListener('change',event=>{if(event.target.id==='ProductVariant')updateVariant(event.target);if(event.target.matches('[data-sort-select]')&&event.target.form)event.target.form.submit()});
document.addEventListener('DOMContentLoaded',()=>{const result=document.querySelector('#finderResult');if(result&&result.textContent.trim()==='Get the right packaging and pay the right postage.')findSize();document.querySelectorAll('.lux-mobile__panel a').forEach(link=>link.addEventListener('click',()=>{const details=link.closest('details');if(details)details.open=false}))});

// Packsmart Conversion Boost v4 — lightweight basket-building enhancements.
function packsmartInjectConversionStyles(){
  if(document.getElementById('PacksmartConversionStyles'))return;
  const style=document.createElement('style');
  style.id='PacksmartConversionStyles';
  style.textContent=`
    .product-value-tip{display:flex;gap:10px;align-items:flex-start;margin:-8px 0 18px;padding:12px 13px;border:1px solid rgba(212,163,60,.38);border-radius:7px;background:#0f1112;color:#bbb6ac;font-size:11px;line-height:1.45}.product-value-tip::before{content:'★';color:var(--gold-light);font-size:13px}.product-value-tip strong{display:block;color:var(--gold-light);font-size:11px}.product-value-tip span{display:block}.product-value-tip.is-best{border-color:rgba(118,189,115,.48);background:#0c120e}.product-value-tip.is-best::before,.product-value-tip.is-best strong{color:#bfe6bc}
    .cart-line__stockup{display:inline-flex;margin:0 0 0 10px;padding:0;border:0;background:none;color:var(--gold-light);font:inherit;font-size:11px;font-weight:850;text-decoration:underline;text-underline-offset:3px;cursor:pointer}.cart-line__stockup:hover{color:#fff0ad}
    .cart-addons{margin:18px 0 0;padding:18px;border:1px solid rgba(212,163,60,.4);border-radius:10px;background:linear-gradient(155deg,#151719,#0b0d0e)}.cart-addons__head{display:flex;align-items:flex-end;justify-content:space-between;gap:18px;margin-bottom:14px}.cart-addons__head h2{margin:0;font-size:20px}.cart-addons__head p{max-width:460px;margin:0;color:#aaa7a0;font-size:11px;line-height:1.5;text-align:right}.cart-addons__grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.cart-addon{display:flex;min-width:0;flex-direction:column;padding:11px;border:1px solid #34373a;border-radius:8px;background:#0d0f10}.cart-addon__media{display:block;aspect-ratio:1/1;margin-bottom:10px;border-radius:6px;background:#090b0c;overflow:hidden}.cart-addon__media img{width:100%;height:100%;object-fit:contain;padding:5px}.cart-addon h3{margin:0 0 9px;font-size:12px;line-height:1.35}.cart-addon h3 a{text-decoration:none}.cart-addon select{width:100%;min-height:40px;margin-top:auto;padding:8px;border:1px solid #45484b;border-radius:5px;background:#101214;color:#fff;font-size:10px}.cart-addon__add{width:100%;min-height:42px;margin-top:8px;border:1px solid var(--gold);border-radius:5px;background:linear-gradient(180deg,#edc35c,#b87415);color:#090a0b;font-size:11px;font-weight:900;cursor:pointer}.cart-addon__add:disabled{opacity:.6;cursor:wait}.cart-addon__view{display:inline-flex;align-items:center;justify-content:center;min-height:42px;margin-top:8px;border:1px solid rgba(212,163,60,.5);border-radius:5px;color:var(--gold-light);font-size:11px;font-weight:850;text-decoration:none}
    @media(max-width:720px){.cart-addons__head{display:block}.cart-addons__head p{margin-top:6px;text-align:left}.cart-addons__grid{grid-template-columns:1fr}.cart-addon{display:grid;grid-template-columns:86px minmax(0,1fr);column-gap:10px}.cart-addon__media{grid-row:1/5;margin:0}.cart-addon h3{margin-top:2px}.cart-addon select,.cart-addon__add,.cart-addon__view{grid-column:2}.cart-line__stockup{margin-left:8px}}
    @media(prefers-reduced-motion:reduce){.cart-addon__add,.cart-line__stockup{scroll-behavior:auto}}
  `;
  document.head.append(style);
}

function packsmartReadUnitPrice(option){
  const label=option?.dataset?.unitLabel||'';
  const match=label.match(/£\s*([\d,.]+)/);
  if(!match)return null;
  const value=Number(match[1].replace(/,/g,''));
  return Number.isFinite(value)?value:null;
}

function packsmartEnhanceBestValue(){
  const select=document.getElementById('ProductVariant');
  if(!select||select.dataset.conversionEnhanced==='true')return;
  const candidates=[...select.options].map(option=>({option,value:packsmartReadUnitPrice(option)})).filter(item=>item.value!==null&&!item.option.disabled);
  if(candidates.length<2)return;
  candidates.sort((a,b)=>a.value-b.value);
  const best=candidates[0];
  const bestTitle=(best.option.textContent||'').split(' — ')[0].trim();
  best.option.textContent=`${best.option.textContent} — BEST VALUE`;
  select.dataset.conversionEnhanced='true';
  const tip=document.createElement('div');
  tip.className='product-value-tip';
  tip.setAttribute('aria-live','polite');
  const render=()=>{
    const isBest=select.options[select.selectedIndex]===best.option;
    tip.classList.toggle('is-best',isBest);
    const text=document.createElement('div');
    const strong=document.createElement('strong');
    const span=document.createElement('span');
    strong.textContent=isBest?'Best value selected':'Best value tip';
    span.textContent=isBest?'This option has the lowest price per item in this range.':`Choose ${bestTitle} for the lowest price per item.`;
    text.append(strong,span);
    tip.replaceChildren(text);
  };
  select.closest('.product-form__group')?.append(tip);
  select.addEventListener('change',render);
  render();
}

function packsmartEnhanceCartLines(){
  document.querySelectorAll('.cart-line').forEach((line,index)=>{
    if(line.querySelector('.cart-line__stockup'))return;
    const quantity=line.querySelector('input[name="updates[]"]');
    const remove=line.querySelector('.cart-line__remove');
    if(!quantity||!remove)return;
    const button=document.createElement('button');
    button.type='button';
    button.className='cart-line__stockup';
    button.textContent='+ 1 more pack';
    button.setAttribute('aria-label','Add one more pack of this item');
    button.addEventListener('click',()=>{
      const current=Math.max(0,Number.parseInt(quantity.value,10)||0);
      window.location.assign(`/cart/change?line=${index+1}&quantity=${current+1}`);
    });
    remove.insertAdjacentElement('afterend',button);
  });
}

function packsmartProductHandle(href){
  try{const url=new URL(href,window.location.origin);const match=url.pathname.match(/\/products\/([^/?#]+)/);return match?match[1]:null}catch(error){return null}
}

function packsmartFormatProductJsonPrice(value){
  const amount=Number.parseFloat(String(value));
  if(!Number.isFinite(amount))return '';
  return new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(amount);
}

async function packsmartLoadCartAddons(){
  const cartLines=document.querySelector('.cart-lines');
  const actions=document.querySelector('.cart-actions');
  if(!cartLines||!actions||document.querySelector('.cart-addons'))return;
  try{
    const response=await fetch('/collections/best-sellers/products.json?limit=12',{credentials:'same-origin',headers:{Accept:'application/json'}});
    if(!response.ok)return;
    const payload=await response.json();
    const inCart=new Set([...document.querySelectorAll('.cart-line__title a')].map(link=>packsmartProductHandle(link.href)).filter(Boolean));
    const products=(payload.products||[]).filter(product=>{
      const tags=Array.isArray(product.tags)?product.tags.join(' ').toLowerCase():String(product.tags||'').toLowerCase();
      const type=String(product.product_type||product.type||'').toLowerCase();
      const available=(product.variants||[]).some(variant=>variant.available!==false);
      return available&&!inCart.has(product.handle)&&!tags.includes('quote-required')&&!tags.includes('delivery:two-metre-freight')&&!type.includes('foam');
    }).slice(0,3);
    if(!products.length)return;

    const section=document.createElement('section');
    section.className='cart-addons';
    section.setAttribute('aria-labelledby','CartAddonsTitle');
    const head=document.createElement('div');
    head.className='cart-addons__head';
    const title=document.createElement('h2');
    title.id='CartAddonsTitle';
    title.textContent='Complete your order';
    const intro=document.createElement('p');
    const progress=document.querySelector('.cart-progress__text');
    const remaining=progress?.querySelector('strong')?.textContent?.trim();
    if(progress&&progress.textContent.toLowerCase().includes('unlocked'))intro.textContent='Eligible free UK standard delivery is showing as unlocked. Add anything else you need before checkout.';
    else if(remaining)intro.textContent=`You’re ${remaining} away from eligible free UK standard delivery. One useful add-on may get you there.`;
    else intro.textContent='Add another useful size or pack now and build one complete packaging order.';
    head.append(title,intro);
    const grid=document.createElement('div');
    grid.className='cart-addons__grid';

    products.forEach(product=>{
      const card=document.createElement('article');
      card.className='cart-addon';
      const media=document.createElement('a');
      media.className='cart-addon__media';
      media.href=`/products/${product.handle}`;
      media.setAttribute('aria-label',`View ${product.title}`);
      const rawImage=product.images?.[0];
      const imageSrc=typeof rawImage==='string'?rawImage:rawImage?.src;
      if(imageSrc){const image=document.createElement('img');image.src=imageSrc;image.alt=product.title;image.loading='lazy';media.append(image)}
      const heading=document.createElement('h3');
      const productLink=document.createElement('a');
      productLink.href=media.href;
      productLink.textContent=product.title;
      heading.append(productLink);
      const variants=(product.variants||[]).filter(variant=>variant.available!==false);
      if(!variants.length)return;
      const select=document.createElement('select');
      select.setAttribute('aria-label',`Choose ${product.title} option`);
      variants.forEach(variant=>{
        const option=document.createElement('option');
        option.value=variant.id;
        const variantTitle=variant.title&&variant.title!=='Default Title'?variant.title:'One pack';
        option.textContent=`${variantTitle} — ${packsmartFormatProductJsonPrice(variant.price)}`;
        select.append(option);
      });
      const add=document.createElement('button');
      add.type='button';
      add.className='cart-addon__add';
      add.textContent='Add to basket';
      add.addEventListener('click',async()=>{
        add.disabled=true;
        add.textContent='Adding…';
        try{
          const addResponse=await fetch('/cart/add.js',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({items:[{id:Number(select.value),quantity:1}]})});
          if(!addResponse.ok)throw new Error('Unable to add item');
          window.location.reload();
        }catch(error){add.disabled=false;add.textContent='Try again';console.warn('Packsmart add-on could not be added.',error)}
      });
      card.append(media,heading,select,add);
      grid.append(card);
    });
    if(!grid.children.length)return;
    section.append(head,grid);
    actions.parentNode.insertBefore(section,actions);
  }catch(error){console.warn('Packsmart add-ons unavailable.',error)}
}

function packsmartRunConversionBoost(){
  packsmartInjectConversionStyles();
  packsmartEnhanceBestValue();
  packsmartEnhanceCartLines();
  packsmartLoadCartAddons();
}

document.addEventListener('DOMContentLoaded',packsmartRunConversionBoost);


/* Packsmart commerce upgrade: progressive pack-size cards + mobile purchase bar. */
function packsmartEnableTierPicker(){
  const select=document.getElementById('ProductVariant');
  const picker=document.querySelector('[data-tier-picker]');
  if(!select||!picker)return;
  picker.hidden=false;
  const fallback=document.querySelector('[data-variant-fallback]');
  if(fallback)fallback.hidden=true;
  const mobile=document.querySelector('[data-mobile-buy]');
  if(mobile)mobile.hidden=false;
  const label=document.getElementById('MobileVariantLabel');
  const price=document.getElementById('MobileVariantPrice');
  function sync(){
    const selected=select.options[select.selectedIndex];
    document.querySelectorAll('[data-tier-variant]').forEach(card=>card.classList.toggle('is-selected',String(card.dataset.tierVariant)===String(select.value)));
    if(label)label.textContent=(selected?.textContent||'').split(' — ')[0];
    if(price)price.textContent=selected?.dataset?.price||'';
  }
  document.querySelectorAll('[data-tier-variant]').forEach(card=>card.addEventListener('click',()=>{
    if(card.disabled)return;
    select.value=card.dataset.tierVariant;
    select.dispatchEvent(new Event('change',{bubbles:true}));
    sync();
  }));
  select.addEventListener('change',sync);
  sync();
}
document.addEventListener('DOMContentLoaded',packsmartEnableTierPicker);


/* Packsmart B2B Quick Order */
function packsmartQuickOrder(){
  const root=document.querySelector('[data-quick-order]');
  if(!root)return;
  const search=root.querySelector('[data-quick-order-search]');
  const rows=[...root.querySelectorAll('[data-quick-order-row]')];
  const add=root.querySelector('[data-quick-add]');
  const summary=root.querySelector('[data-quick-summary]');
  const status=root.querySelector('[data-quick-status]');
  const empty=root.querySelector('[data-quick-order-empty]');
  function updateSummary(){
    const selected=rows.reduce((sum,row)=>sum+Math.max(0,Number.parseInt(row.querySelector('[data-quick-qty]')?.value,10)||0),0);
    if(summary)summary.textContent=`${selected} pack${selected===1?'':'s'} selected`;
    if(add)add.disabled=selected===0;
  }
  rows.forEach(row=>{
    const select=row.querySelector('[data-quick-variant]');
    const price=row.querySelector('[data-quick-price]');
    const qty=row.querySelector('[data-quick-qty]');
    if(select&&price)select.addEventListener('change',()=>{price.textContent=select.options[select.selectedIndex]?.dataset?.price||''});
    qty?.addEventListener('input',updateSummary);
  });
  search?.addEventListener('input',()=>{
    const q=search.value.trim().toLowerCase();
    let visible=0;
    rows.forEach(row=>{const show=!q||String(row.dataset.search||'').includes(q);row.hidden=!show;if(show)visible+=1});
    if(empty)empty.hidden=visible!==0;
  });
  add?.addEventListener('click',async()=>{
    const items=rows.map(row=>{
      const qty=Math.max(0,Number.parseInt(row.querySelector('[data-quick-qty]')?.value,10)||0);
      const id=Number(row.querySelector('[data-quick-variant]')?.value);
      return qty>0&&Number.isFinite(id)?{id,quantity:qty}:null;
    }).filter(Boolean);
    if(!items.length)return;
    add.disabled=true;add.textContent='Adding…';if(status){status.textContent='';status.classList.remove('is-error')}
    try{
      const response=await fetch('/cart/add.js',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({items})});
      if(!response.ok)throw new Error('Basket update failed');
      window.location.assign('/cart');
    }catch(error){
      add.disabled=false;add.textContent='Add selected to basket';
      if(status){status.textContent='We could not add the full order. Check the selected products and try again.';status.classList.add('is-error')}
    }
  });
  const save=root.querySelector('[data-quick-save]');
  const load=root.querySelector('[data-quick-load]');
  const clear=root.querySelector('[data-quick-clear]');
  const storageKey='packsmart-quick-order-v1';
  function currentList(){
    return rows.map(row=>({id:String(row.querySelector('[data-quick-variant]')?.value||''),qty:Math.max(0,Number.parseInt(row.querySelector('[data-quick-qty]')?.value,10)||0)})).filter(item=>item.qty>0&&item.id);
  }
  save?.addEventListener('click',()=>{
    const list=currentList();
    if(!list.length){if(status)status.textContent='Add at least one product quantity before saving a list.';return}
    try{localStorage.setItem(storageKey,JSON.stringify(list));if(status)status.textContent='Purchasing list saved on this device.'}catch(e){if(status){status.textContent='This browser could not save the list.';status.classList.add('is-error')}}
  });
  load?.addEventListener('click',()=>{
    let list=[];try{list=JSON.parse(localStorage.getItem(storageKey)||'[]')}catch(e){}
    rows.forEach(row=>{const qty=row.querySelector('[data-quick-qty]');if(qty)qty.value='0'});
    list.forEach(item=>{const row=rows.find(r=>[...r.querySelectorAll('[data-quick-variant] option')].some(o=>String(o.value)===String(item.id)));if(!row)return;const select=row.querySelector('[data-quick-variant]');const qty=row.querySelector('[data-quick-qty]');if(select&&qty){select.value=String(item.id);qty.value=String(item.qty);select.dispatchEvent(new Event('change',{bubbles:true}))}});
    updateSummary();if(status)status.textContent=list.length?'Saved purchasing list loaded.':'No saved purchasing list was found on this device.';
  });
  clear?.addEventListener('click',()=>{try{localStorage.removeItem(storageKey)}catch(e){}if(status)status.textContent='Saved purchasing list cleared.'});
  updateSummary();
}
document.addEventListener('DOMContentLoaded',packsmartQuickOrder);


/* Customer-facing Packaging Assistant: catalogue-only, no Runvara admin API exposure. */
function packsmartPackagingAssistant(){
  const root=document.querySelector('[data-packaging-assistant]');if(!root)return;
  const form=root.querySelector('[data-packaging-assistant-form]');
  const input=root.querySelector('[data-packaging-assistant-input]');
  const result=root.querySelector('[data-packaging-assistant-result]');
  const products={
    mailSmall:{title:'Grey Mailing Bags · 230 × 300mm',handle:'grey-mailing-bags-230-x-300mm-9-x-12',reason:'a compact self-seal mailer for smaller soft goods and lightweight ecommerce orders'},
    mailMedium:{title:'Grey Mailing Bags · 250 × 350mm',handle:'grey-mailing-bags-250-x-350mm-10-x-14',reason:'a versatile mailing-bag size for folded clothing and everyday ecommerce orders'},
    mailLarge:{title:'Grey Mailing Bags · 350 × 525mm',handle:'grey-mailing-bags-350-x-525mm-14-x-21',reason:'the largest mailing-bag size currently in the catalogue for bulkier soft goods'},
    ep3:{title:'Padded Bubble Envelopes EP3 · 150 × 215mm',handle:'padded-bubble-envelopes-ep3-150-215mm',reason:'a compact padded mailer for media, stationery and accessories needing everyday protection'},
    ep4:{title:'Padded Bubble Envelopes EP4 · 180 × 265mm',handle:'bubble-envelopes-ep4-180-x-265mm',reason:'a versatile padded envelope for books and smaller boxed items'},
    ep5:{title:'Padded Bubble Envelopes EP5 · 220 × 265mm',handle:'padded-bubble-envelopes-ep5-220-265mm',reason:'a roomier padded envelope for larger books and accessories'},
    bp1:{title:'Self-Seal Bubble Pouches BP1 · 100 × 135mm',handle:'self-seal-bubble-pouches-bp1-100-135mm',reason:'compact cushioning for jewellery, small parts and delicate accessories'},
    bp3:{title:'Self-Seal Bubble Pouches BP3 · 180 × 235mm',handle:'self-seal-bubble-pouches-bp3-180-x-235mm',reason:'a larger cushioned pouch for accessories and components'},
    bp5:{title:'Self-Seal Bubble Pouches BP5 · 280 × 360mm',handle:'self-seal-bubble-pouches-bp5-280-360mm',reason:'the largest bubble pouch currently in the catalogue for bulkier protected items'}
  };
  function choose(value){
    const q=String(value||'').toLowerCase();
    const large=/large|big|bulky|coat|jacket|jumper|hoodie/.test(q);
    const small=/small|tiny|jewel|ring|earring|component|part|accessor/.test(q);
    if(/cloth|hoodie|shirt|t.?shirt|garment|jumper|coat|fashion|vinted/.test(q))return large?products.mailLarge:small?products.mailSmall:products.mailMedium;
    if(/book|media|dvd|game|stationery|boxed|box/.test(q))return large?products.ep5:small?products.ep3:products.ep4;
    if(/fragile|delicate|electronic|jewel|accessor|component|part/.test(q))return large?products.bp5:small?products.bp1:products.bp3;
    return null;
  }
  function render(rec){
    result.replaceChildren();
    const e=document.createElement('span');e.className='ps-assistant-result__eyebrow';e.textContent=rec?'Recommended starting point':'Need one more detail';
    const h=document.createElement('h3');h.textContent=rec?rec.title:'Tell us the type of item';
    const p=document.createElement('p');p.textContent=rec?`This is ${rec.reason}.`:'Try mentioning clothing, books, accessories or a delicate component so the recommendation can stay grounded in the current catalogue.';
    result.append(e,h,p);
    if(rec){
      const caveat=document.createElement('p');caveat.className='ps-assistant-result__caveat';caveat.textContent='Check the packed item dimensions before ordering. Product thickness and cushioning can change the required size.';
      const actions=document.createElement('div');actions.className='ps-assistant-result__actions';
      const view=document.createElement('a');view.className='btn primary';view.href=`/products/${rec.handle}`;view.textContent='View product';
      const all=document.createElement('a');all.className='btn secondary';all.href='/collections/all';all.textContent='Compare all packaging';
      actions.append(view,all);result.append(caveat,actions);
    }
  }
  form?.addEventListener('submit',event=>{event.preventDefault();render(choose(input?.value));});
  root.querySelectorAll('[data-assistant-example]').forEach(button=>button.addEventListener('click',()=>{if(input)input.value=button.dataset.assistantExample||'';render(choose(button.dataset.assistantExample));}));
}
document.addEventListener('DOMContentLoaded',packsmartPackagingAssistant);


/* Packsmart automated customer support */
function packsmartSupport(){
  const root=document.querySelector('[data-ps-assistant]');
  if(!root||root.dataset.ready==='true')return;
  root.dataset.ready='true';
  const open=root.querySelector('[data-ps-open]');
  const close=root.querySelector('[data-ps-close]');
  const panel=root.querySelector('[data-ps-panel]');
  const form=root.querySelector('[data-ps-support-form]');
  const messages=root.querySelector('[data-ps-messages]');
  const orderFields=root.querySelector('[data-ps-order-fields]');
  const message=form?.elements?.message;
  const send=form.querySelector('button[type="submit"]');
  const endpoint='https://packsmart-ops.onrender.com/api/public/support';
  let orderQuestion='';
  let activeRequest=null;

  function setOrderQuestion(value){
    orderQuestion=value;
    orderFields.reset();
    orderFields.hidden=!value;
    for(const field of orderFields.elements)field.disabled=!value;
  }

  function setOpen(value){
    panel.hidden=!value;
    open.setAttribute('aria-expanded',String(value));
    if(value){
      message.focus();
    }else{
      activeRequest?.abort();
      activeRequest=null;
      setOrderQuestion('');
      send.disabled=false;
      open.focus();
    }
  }
  function addMessage(value,who,offerContact=false){
    const p=document.createElement('p');
    p.className='ps-support__message '+(who==='user'?'is-user':'is-assistant');
    const parts=who==='user'?[value]:String(value||'').split(/(https:\/\/[^\s]+)/g);
    parts.forEach(part=>{
      if(who!=='user'&&/^https:\/\//.test(part)){
        const a=document.createElement('a');a.href=part;a.target='_blank';a.rel='noopener';a.textContent='Track order';p.append(a);
      }else p.append(document.createTextNode(part.replace(/\*\*/g,'')));
    });
    if(offerContact){
      const link=document.createElement('a');
      link.href='mailto:sales@packsmartsolutions.com';
      link.textContent='Email Packsmart';
      p.append(' ',link);
    }
    messages.append(p);
    messages.scrollTop=messages.scrollHeight;
  }
  open?.addEventListener('click',()=>setOpen(panel.hidden));
  close?.addEventListener('click',()=>setOpen(false));
  async function ask(payload){
    const request=new AbortController();
    activeRequest=request;
    setOrderQuestion('');
    send.disabled=true;
    try{
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:request.signal});
      if(!response.ok)throw new Error('Support unavailable');
      const result=await response.json();
      if(request.signal.aborted)return;
      if(typeof result?.reply!=='string'||!result.reply.trim())throw new Error('Support unavailable');
      addMessage(result.reply,'assistant',result.needsHuman===true);
      if(result.needsOrderDetails===true)setOrderQuestion(payload.message);
    }catch{
      if(!request.signal.aborted)addMessage('Instant support is temporarily unavailable. You can contact the team directly.','assistant',true);
    }finally{
      if(activeRequest===request){
        activeRequest=null;
        send.disabled=false;
        (orderQuestion?orderFields.elements.orderNumber:message).focus();
      }
    }
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const value=message.value.trim();
    if(activeRequest||!value)return;
    addMessage(value,'user');
    message.value='';
    ask({message:value});
  });
  orderFields.addEventListener('submit',event=>{
    event.preventDefault();
    if(activeRequest||!orderQuestion)return;
    const orderNumber=orderFields.elements.orderNumber.value.trim();
    const email=orderFields.elements.email.value.trim();
    if(!orderNumber||!email)return;
    ask({message:orderQuestion,orderNumber,email});
  });
}
document.addEventListener('DOMContentLoaded',packsmartSupport);
