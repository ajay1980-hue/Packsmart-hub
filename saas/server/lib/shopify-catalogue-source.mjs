import { isDeepStrictEqual } from 'node:util';
import { gzipSync, gunzipSync } from 'node:zlib';

const schema = 'runvara-shopify-catalogue-source/v1';
// Bound the decoded size of each product and its evidence.
const maxBytes = 2 * 1024 * 1024;
const maxEncodedLength = 4 * Math.ceil(maxBytes / 3);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function invalidSource() {
  return Object.assign(new Error('Catalogue source evidence is unavailable.'), {
    code: 'SHOPIFY_CATALOGUE_SOURCE_INVALID', status: 409
  });
}

function sourceMatches(product, raw, evidence) {
  const nodes = raw?.variants?.nodes;
  return raw?.id === product.id && Array.isArray(product.variants)
    && Array.isArray(nodes) && Array.isArray(evidence)
    && nodes.length === product.variants.length && evidence.length === nodes.length
    && product.variants.every((variant, index) =>
      object(variant?.catalogueEvidence?.components) && typeof variant.id === 'string'
      && nodes[index]?.id === variant.id && evidence[index]?.variantId === variant.id
      && evidence[index].productId === product.id && evidence[index].raw?.id === variant.id);
}

export function compactCatalogueProductSource(product) {
  const evidence = product.variants.map(variant => {
    const { components, ...sourceEvidence } = variant.catalogueEvidence;
    return sourceEvidence;
  });
  if (!sourceMatches(product, product.raw, evidence)) throw invalidSource();

  // Keep component status available to the dashboard and stock views.
  // Store each raw variant only once, under the original product response.
  const variants = product.variants.map(({ raw, catalogueEvidence, ...variant }, index) => {
    if (!isDeepStrictEqual(raw, product.raw.variants.nodes[index])) throw invalidSource();
    return { ...variant, catalogueEvidence: { components: catalogueEvidence.components } };
  });
  const source = Buffer.from(JSON.stringify([product.raw, evidence]));
  if (source.length > maxBytes) throw invalidSource();
  const compressed = gzipSync(source, { level: 3 });
  if (compressed.length > maxBytes) throw invalidSource();
  return { ...product, variants, raw: { schema, bytes: source.length, data: compressed.toString('base64') } };
}

export function restoreCatalogueProductSource(product) {
  const envelope = product.raw;
  if (!object(envelope) || !Object.hasOwn(envelope, 'schema')) return product;
  const { bytes, data } = envelope;
  if (envelope.schema !== schema || Object.keys(envelope).length !== 3
    || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxBytes
    || typeof data !== 'string' || data.length > maxEncodedLength) throw invalidSource();

  let capture;
  try {
    const compressed = Buffer.from(data, 'base64');
    if (compressed.toString('base64') !== data) throw invalidSource();
    const source = gunzipSync(compressed, { maxOutputLength: bytes });
    if (source.length !== bytes) throw invalidSource();
    capture = JSON.parse(source.toString('utf8'));
  } catch {
    throw invalidSource();
  }

  if (!Array.isArray(capture) || capture.length !== 2) throw invalidSource();
  const [raw, evidence] = capture;
  if (!sourceMatches(product, raw, evidence)) throw invalidSource();
  const variants = product.variants.map((variant, index) => {
    if (Object.hasOwn(variant, 'raw') || Object.hasOwn(evidence[index], 'components')
      || !Object.hasOwn(variant.catalogueEvidence, 'components') || Object.keys(variant.catalogueEvidence).length !== 1) throw invalidSource();
    return { ...variant, raw: raw.variants.nodes[index],
      catalogueEvidence: { ...evidence[index], components: variant.catalogueEvidence.components } };
  });
  return { ...product, raw, variants };
}
