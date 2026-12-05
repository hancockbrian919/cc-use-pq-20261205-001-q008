import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { canonical, hash, object, requireThat } from './input.mjs';

function decode(value, length) {
  requireThat(typeof value === 'string' && value.length === Math.ceil(length * 4 / 3) &&
    /^[a-zA-Z0-9_-]+$/.test(value), 'encoding', '签名材料编码不合规');
  const data = Buffer.from(value, 'base64url');
  requireThat(data.length === length && data.toString('base64url') === value, 'encoding', '签名材料长度不合规');
  return data;
}

export function publicKey(value) {
  const der = decode(value, 44);
  let key;
  try {
    key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch {
    requireThat(false, 'key', '不能解析公钥');
  }
  requireThat(key.asymmetricKeyType === 'ed25519' && key.export({ format: 'der', type: 'spki' }).equals(der),
    'key', '需要规范的 Ed25519 公钥');
  return key;
}

export function keyDigest(value) {
  publicKey(value);
  return hash({ format: 'spki-ed25519', value });
}

export function signedMessage(purpose, material) {
  return Buffer.from(canonical({ protocol: 'county-disclosure/1', purpose, material }), 'utf8');
}

export function verifyProof(raw, purpose, expected, key) {
  object(raw, ['material', 'signature']);
  requireThat(canonical(raw.material) === canonical(expected), 'proof_fields', '签名材料不属于本次办理');
  requireThat(verify(null, signedMessage(purpose, expected), publicKey(key), decode(raw.signature, 64)),
    'signature', '签名没有通过验证');
  return hash(raw);
}

export function nonce() {
  return randomBytes(24).toString('base64url');
}
