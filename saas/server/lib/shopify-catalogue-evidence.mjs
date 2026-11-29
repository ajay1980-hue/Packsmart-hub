import { isDeepStrictEqual } from 'node:util';

// Structured source capture only. No retail policy, transport, or stored attestation.
export const CATALOGUE_SHOP_ID='gid://shopify/Shop/105939173710';
export const CATALOGUE_EVIDENCE_LIMITS=Object.freeze({variantsPerBatch:50,componentsPerVariant:4,optionsPerVariant:3,maxAgeMs:86400000});
export const CATALOGUE_COMPONENT_QUERY=`query RunvaraCatalogueComponents($ids: [ID!]!) {
  shop { id myshopifyDomain currencyCode }
  nodes(ids: $ids) { ... on ProductVariant {
    id sku updatedAt price requiresComponents selectedOptions { name value }
    product { id status onlineStoreUrl updatedAt }
    productVariantComponents(first: 4) {
      pageInfo { hasNextPage hasPreviousPage }
      nodes { id quantity productVariant { id } }
    }
  } }
}`;
export const CATALOGUE_PRODUCT_BUNDLE_QUERY=`query RunvaraCatalogueProductBundles($ids: [ID!]!) {
  shop { id myshopifyDomain currencyCode }
  nodes(ids: $ids) { ... on Product {
    id updatedAt
    bundleComponents(first: 30) {
      pageInfo { hasNextPage hasPreviousPage }
      nodes { componentProduct { id } }
    }
  } }
}`;
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const rejectionReasons = new WeakMap();
// Callers supply fixed labels. Keep them out of the error payload and message.
export function catalogueEvidenceError(reason) {
  const error = Object.assign(new Error('Catalogue structured evidence is incomplete or changed'), {
    code: 'SHOPIFY_CATALOGUE_EVIDENCE_INVALID', status: 502
  });
  rejectionReasons.set(error, reason);
  return error;
}
export const catalogueEvidenceRejectionReason = error => rejectionReasons.get(error);
const fail=reason=>{throw catalogueEvidenceError(reason);};
const id=(x,type)=>typeof x==='string'&&new RegExp('^gid://shopify/'+type+'/[0-9]{1,30}$').test(x);
const time=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x.replace(/(?<!\.\d{3})Z$/,'.000Z');
const keys=(x,allowed)=>plain(x)&&Object.keys(x).every(k=>allowed.includes(k));
const scoped=(x,context)=>['workspaceId','workspace_id','tenantId','tenant_id'].every(k=>x[k]===undefined||x[k]===context.workspaceId)&&[x.connectionId].every(v=>v===undefined||v===context.connectionId);
export function validateCatalogueEvidenceContext(context,capturedAt,now=Date.now()){
  if(!plain(context)||context.workspaceId!=='packsmart-solutions'||typeof context.connectionId!=='string'||!context.connectionId.trim()||context.connectionId.length>200
    ||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(context.revision||''))fail('capture_binding_invalid');
  if(!time(capturedAt)||!Number.isFinite(now)||Date.parse(capturedAt)>now||now-Date.parse(capturedAt)>CATALOGUE_EVIDENCE_LIMITS.maxAgeMs)fail('capture_time_invalid');
}
export function captureSelectedOptions(value){
  if(!Array.isArray(value)||value.length>CATALOGUE_EVIDENCE_LIMITS.optionsPerVariant)fail('selected_options_collection_invalid');
  const seen=new Set();
  for(const option of value){
    if(!keys(option,['name','value'])||typeof option.name!=='string'||!option.name||option.name.length>100||option.name!==option.name.trim()
      ||typeof option.value!=='string'||!option.value||option.value.length>200)fail('selected_option_invalid');
    if(seen.has(option.name.toLowerCase()))fail('selected_option_name_duplicate');
    seen.add(option.name.toLowerCase());
  }
  const pack=value.find(x=>x.name==='Pack Size'),match=pack&&/^Pack of ([1-9][0-9]*)$/.exec(pack.value);
  const n=match?Number(match[1]):null,quantity=Number.isSafeInteger(n)&&n>=25&&n<=250&&n%25===0?n:null;
  return {selectedOptions:structuredClone(value),soldPackQuantity:quantity,packOptionStatus:!pack?'not_observed':quantity===null?'unrecognized':'source_option_observed',
    packOption:pack?structuredClone(pack):null,quantityBasis:quantity===null?null:'selectedOptions:Pack Size'};
}
export function inspectCatalogueSourceFields(product,capturedAt){
  if(!time(capturedAt)||!time(product.updatedAt)||Date.parse(product.updatedAt)>Date.parse(capturedAt))fail('product_update_time_invalid');
  if(!Object.hasOwn(product,'onlineStoreUrl'))fail('online_store_url_missing');
  if(product.onlineStoreUrl!==null){
    if(typeof product.onlineStoreUrl!=='string'||product.onlineStoreUrl.length>2048)fail('online_store_url_invalid');
    let url;try{url=new URL(product.onlineStoreUrl);}catch{fail('online_store_url_invalid');}
    if(url.protocol!=='https:'||url.username||url.password||url.hash||!['packsmartsolutions.com','www.packsmartsolutions.com','wavtzm-vy.myshopify.com'].includes(url.hostname))fail('online_store_url_outside_policy');
  }
  for(const v of product.variants.nodes){
    if(!time(v.updatedAt)||Date.parse(v.updatedAt)>Date.parse(capturedAt))fail('variant_update_time_invalid');
    captureSelectedOptions(v.selectedOptions);
  }
}
function hasCatalogueProductBundleComponents(product,node) {
  if(!keys(node,['id','updatedAt','bundleComponents'])||node.id!==product.id||node.updatedAt!==product.updatedAt)fail('product_bundle_parent_mismatch');
  const connection=node.bundleComponents;
  if(!keys(connection,['nodes','pageInfo'])||!keys(connection.pageInfo,['hasNextPage','hasPreviousPage'])
    ||connection.pageInfo.hasNextPage!==false||connection.pageInfo.hasPreviousPage!==false
    ||!Array.isArray(connection.nodes)||connection.nodes.length>30)fail('product_bundle_response_incomplete');
  for(const entry of connection.nodes){
    if(!keys(entry,['componentProduct'])||!keys(entry.componentProduct,['id'])
      ||!id(entry.componentProduct.id,'Product')||entry.componentProduct.id===product.id)fail('product_bundle_component_invalid');
  }
  return connection.nodes.length>0;
}

export function captureCatalogueVariantEvidence(product,variant,node,{context,shop,capturedAt,now=Date.now(),productBundle}={}){
  validateCatalogueEvidenceContext(context,capturedAt,now);
  if(!keys(shop,['id','myshopifyDomain','currencyCode'])||shop.id!==CATALOGUE_SHOP_ID||shop.myshopifyDomain!=='wavtzm-vy.myshopify.com'||!/^[A-Z]{3}$/.test(shop.currencyCode))fail('evidence_shop_invalid');
  if(!plain(product)||!plain(variant)||!keys(node,['id','sku','updatedAt','price','requiresComponents','selectedOptions','product','productVariantComponents'])
    ||!id(product.id,'Product')||!id(variant.id,'ProductVariant')||node.id!==variant.id)fail('evidence_variant_invalid');
  if(!plain(product.source)||!plain(variant.source)||![product,variant,product.source,variant.source].every(x=>scoped(x,context)))fail('evidence_source_binding_invalid');
  if(product.source.accountId!==shop.id||variant.source.accountId!==shop.id||product.source.domain!==shop.myshopifyDomain||variant.source.domain!==shop.myshopifyDomain)fail('evidence_source_account_mismatch');
  if(product.currency!==shop.currencyCode||variant.currency!==shop.currencyCode)fail('evidence_currency_mismatch');
  if(!keys(node.product,['id','status','onlineStoreUrl','updatedAt'])||node.product.id!==product.id)fail('evidence_parent_invalid');
  if(node.product.status!==product.raw.status||node.product.updatedAt!==product.updatedAt||node.product.onlineStoreUrl!==product.onlineStoreUrl)fail('evidence_parent_changed');
  if(node.sku!==variant.sku)fail('evidence_sku_changed');
  if(node.price!==variant.priceDecimal)fail('evidence_price_changed');
  if(node.updatedAt!==variant.updatedAt)fail('evidence_variant_update_time_changed');
  if(node.requiresComponents!==variant.requiresComponents)fail('evidence_component_requirement_changed');
  if(!time(node.updatedAt)||Date.parse(node.updatedAt)>Date.parse(capturedAt)||!time(node.product.updatedAt)||Date.parse(node.product.updatedAt)>Date.parse(capturedAt))fail('evidence_update_time_invalid');
  const options=captureSelectedOptions(node.selectedOptions);
  validateCatalogueEvidenceContext(context,product.source.capturedAt,now);validateCatalogueEvidenceContext(context,variant.source.capturedAt,now);
  if(!isDeepStrictEqual(node.selectedOptions,variant.selectedOptions))fail('evidence_selected_options_changed');
  const c=node.productVariantComponents;
  if(!keys(c,['nodes','pageInfo'])||!keys(c.pageInfo,['hasNextPage','hasPreviousPage']))fail('component_connection_invalid');
  if(c.pageInfo.hasNextPage!==false||c.pageInfo.hasPreviousPage!==false)fail('component_pagination_incomplete');
  if(!Array.isArray(c.nodes)||c.nodes.length>CATALOGUE_EVIDENCE_LIMITS.componentsPerVariant)fail('component_collection_invalid');
  const relations=new Set(),variants=new Set();
  const components=Array.from(c.nodes,x=>{
    if(!keys(x,['id','quantity','productVariant'])||typeof x.id!=='string'||!x.id||x.id.length>256||x.id!==x.id.trim()||/[\s\x00-\x1f]/.test(x.id))fail('component_relation_invalid');
    if(relations.has(x.id))fail('component_relation_duplicate');
    if(!keys(x.productVariant,['id'])||!id(x.productVariant.id,'ProductVariant')||x.productVariant.id===variant.id)fail('component_variant_invalid');
    if(variants.has(x.productVariant.id))fail('component_variant_duplicate');
    if(!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>1000000)fail('component_quantity_invalid');
    relations.add(x.id);variants.add(x.productVariant.id);return {relationId:x.id,componentVariantId:x.productVariant.id,consumedQuantity:x.quantity};
  });
  let componentEvidence={complete:true,entries:components};
  if(node.requiresComponents&&!components.length){
    if(productBundle===undefined)fail('required_components_missing');
    const hasParentComponents=hasCatalogueProductBundleComponents(product,productBundle);
    // An explicit empty result from both levels confirms catalogue identity only.
    componentEvidence={complete:false,entries:[],source:hasParentComponents?'shopify_product_bundle':'shopify_bundle_components_missing'};
  }
  return {schema:'runvara-catalogue-structured-source/v1',workspaceId:context.workspaceId,connectionId:context.connectionId,revisionAtCapture:context.revision,
    sourceAccountId:shop.id,sourceDomain:shop.myshopifyDomain,productId:product.id,variantId:variant.id,capturedAt,
    productUpdatedAt:node.product.updatedAt,variantUpdatedAt:node.updatedAt,priceDecimal:node.price,currency:shop.currencyCode,
    ...options,components:componentEvidence,
    onlineStorePublicationObserved:node.product.status==='ACTIVE'&&node.product.onlineStoreUrl!==null,
    retailPolicyStatus:'unverified',componentRolePolicyStatus:'unverified',raw:structuredClone(node)};
}
