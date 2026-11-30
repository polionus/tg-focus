import bigInt from 'big-integer';
import { Api } from 'telegram';
import { bigIntMod, generateRandomBytes, modExp, readBigIntFromBuffer, readBufferFromBigInt } from 'telegram/Helpers';

const SIZE_FOR_HASH = 256;

const GOOD_PRIME = Buffer.from([
  0xc7, 0x1c, 0xae, 0xb9, 0xc6, 0xb1, 0xc9, 0x04, 0x8e, 0x6c, 0x52, 0x2f,
  0x70, 0xf1, 0x3f, 0x73, 0x98, 0x0d, 0x40, 0x23, 0x8e, 0x3e, 0x21, 0xc1,
  0x49, 0x34, 0xd0, 0x37, 0x56, 0x3d, 0x93, 0x0f, 0x48, 0x19, 0x8a, 0x0a,
  0xa7, 0xc1, 0x40, 0x58, 0x22, 0x94, 0x93, 0xd2, 0x25, 0x30, 0xf4, 0xdb,
  0xfa, 0x33, 0x6f, 0x6e, 0x0a, 0xc9, 0x25, 0x13, 0x95, 0x43, 0xae, 0xd4,
  0x4c, 0xce, 0x7c, 0x37, 0x20, 0xfd, 0x51, 0xf6, 0x94, 0x58, 0x70, 0x5a,
  0xc6, 0x8c, 0xd4, 0xfe, 0x6b, 0x6b, 0x13, 0xab, 0xdc, 0x97, 0x46, 0x51,
  0x29, 0x69, 0x32, 0x84, 0x54, 0xf1, 0x8f, 0xaf, 0x8c, 0x59, 0x5f, 0x64,
  0x24, 0x77, 0xfe, 0x96, 0xbb, 0x2a, 0x94, 0x1d, 0x5b, 0xcd, 0x1d, 0x4a,
  0xc8, 0xcc, 0x49, 0x88, 0x07, 0x08, 0xfa, 0x9b, 0x37, 0x8e, 0x3c, 0x4f,
  0x3a, 0x90, 0x60, 0xbe, 0xe6, 0x7c, 0xf9, 0xa4, 0xa4, 0xa6, 0x95, 0x81,
  0x10, 0x51, 0x90, 0x7e, 0x16, 0x27, 0x53, 0xb5, 0x6b, 0x0f, 0x6b, 0x41,
  0x0d, 0xba, 0x74, 0xd8, 0xa8, 0x4b, 0x2a, 0x14, 0xb3, 0x14, 0x4e, 0x0e,
  0xf1, 0x28, 0x47, 0x54, 0xfd, 0x17, 0xed, 0x95, 0x0d, 0x59, 0x65, 0xb4,
  0xb9, 0xdd, 0x46, 0x58, 0x2d, 0xb1, 0x17, 0x8d, 0x16, 0x9c, 0x6b, 0xc4,
  0x65, 0xb0, 0xd6, 0xff, 0x9c, 0xa3, 0x92, 0x8f, 0xef, 0x5b, 0x9a, 0xe4,
  0xe4, 0x18, 0xfc, 0x15, 0xe8, 0x3e, 0xbe, 0xa0, 0xf8, 0x7f, 0xa9, 0xff,
  0x5e, 0xed, 0x70, 0x05, 0x0d, 0xed, 0x28, 0x49, 0xf4, 0x7b, 0xf9, 0x59,
  0xd9, 0x56, 0x85, 0x0c, 0xe9, 0x29, 0x85, 0x1f, 0x0d, 0x81, 0x15, 0xf6,
  0x35, 0xb1, 0x05, 0xee, 0x2e, 0x4e, 0x15, 0xd0, 0x4b, 0x24, 0x54, 0xbf,
  0x6f, 0x4f, 0xad, 0xf0, 0x34, 0xb1, 0x04, 0x03, 0x11, 0x9c, 0xd8, 0xe3,
  0xb9, 0x2f, 0xcc, 0x5b,
]);

async function sha256(data: Buffer): Promise<Buffer> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Buffer.from(digest);
}

async function pbkdf2Sha512(
  password: Buffer,
  salt: Buffer,
  iterations: number
): Promise<Buffer> {
  const pwBytes = new Uint8Array(password.byteLength);
  pwBytes.set(password);
  const saltBytes = new Uint8Array(salt.byteLength);
  saltBytes.set(salt);

  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    pwBytes.buffer,
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-512',
      salt: saltBytes.buffer,
      iterations,
    },
    key,
    512
  );
  return Buffer.from(bits);
}

function numBytesForHash(num: Buffer): Buffer {
  if (num.length >= SIZE_FOR_HASH) return num;
  return Buffer.concat([Buffer.alloc(SIZE_FOR_HASH - num.length), num]);
}

function bigNumForHash(g: bigInt.BigInteger): Buffer {
  return readBufferFromBigInt(g, SIZE_FOR_HASH, false);
}

function xor(a: Buffer, b: Buffer): Buffer {
  const out = Buffer.alloc(Math.min(a.length, b.length));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}

function isGoodLarge(num: bigInt.BigInteger, p: bigInt.BigInteger): boolean {
  return num.greater(bigInt(0)) && p.subtract(num).greater(bigInt(0));
}

function isGoodModExpFirst(
  modexp: bigInt.BigInteger,
  prime: bigInt.BigInteger
): boolean {
  const diff = prime.subtract(modexp);
  const minDiffBitsCount = 2048 - 64;
  const maxModExpSize = 256;
  return !(
    diff.lesser(bigInt(0)) ||
    diff.bitLength().toJSNumber() < minDiffBitsCount ||
    modexp.bitLength().toJSNumber() < minDiffBitsCount ||
    Math.floor((modexp.bitLength().toJSNumber() + 7) / 8) > maxModExpSize
  );
}

/**
 * Computes Telegram 2FA InputCheckPasswordSRP using native WebCrypto
 * (runs PBKDF2-SHA512 100k iterations asynchronously in ~20ms without freezing UI).
 */
export async function computeSrpPasswordCheck(
  request: Api.account.Password,
  password: string
): Promise<Api.InputCheckPasswordSRP> {
  const algo = request.currentAlgo;
  if (
    !(
      algo instanceof
      Api.PasswordKdfAlgoSHA256SHA256PBKDF2HMACSHA512iter100000SHA256ModPow
    )
  ) {
    throw new Error('Unsupported Telegram 2FA password algorithm.');
  }

  const srpB = request.srp_B;
  const srpId = request.srpId;
  if (!srpB || !srpId) {
    throw new Error('Missing SRP challenge parameters from Telegram.');
  }

  const salt1 = Buffer.from(algo.salt1);
  const salt2 = Buffer.from(algo.salt2);
  const primeBytes = Buffer.from(algo.p);
  const srpBBytes = Buffer.from(srpB);
  const g = algo.g;

  if (!GOOD_PRIME.equals(primeBytes) || ![3, 4, 5, 7].includes(g)) {
    throw new Error('Unexpected SRP prime parameters from Telegram.');
  }

  const pwBytes = Buffer.from(password, 'utf-8');
  const hash1 = await sha256(Buffer.concat([salt1, pwBytes, salt1]));
  const hash2 = await sha256(Buffer.concat([salt2, hash1, salt2]));
  const hash3 = await pbkdf2Sha512(hash2, salt1, 100000);
  const pwHash = await sha256(Buffer.concat([salt2, hash3, salt2]));

  const p = readBigIntFromBuffer(primeBytes, false);
  const B = readBigIntFromBuffer(srpBBytes, false);
  if (!isGoodLarge(B, p)) {
    throw new Error('Invalid SRP parameter B.');
  }

  const x = readBigIntFromBuffer(pwHash, false);
  const pForHash = numBytesForHash(primeBytes);
  const gForHash = bigNumForHash(bigInt(g));
  const bForHash = numBytesForHash(srpBBytes);

  const gX = modExp(bigInt(g), x, p);
  const k = readBigIntFromBuffer(
    await sha256(Buffer.concat([pForHash, gForHash])),
    false
  );
  const kgX = bigIntMod(k.multiply(gX), p);

  let a = bigInt(0);
  let aForHash: Buffer = Buffer.alloc(0);
  let u = bigInt(0);
  for (;;) {
    const random = generateRandomBytes(256);
    a = readBigIntFromBuffer(random, false);
    const A = modExp(bigInt(g), a, p);
    if (isGoodModExpFirst(A, p)) {
      aForHash = bigNumForHash(A);
      u = readBigIntFromBuffer(
        await sha256(Buffer.concat([aForHash, bForHash])),
        false
      );
      if (u.greater(bigInt(0))) break;
    }
  }

  const gB = bigIntMod(B.subtract(kgX), p);
  if (!isGoodModExpFirst(gB, p)) {
    throw new Error('Invalid SRP gB value.');
  }

  const ux = u.multiply(x);
  const aUx = a.add(ux);
  const S = modExp(gB, aUx, p);

  const [K, pSha, gSha, salt1Sha, salt2Sha] = await Promise.all([
    sha256(bigNumForHash(S)),
    sha256(pForHash),
    sha256(gForHash),
    sha256(salt1),
    sha256(salt2),
  ]);

  const M1 = await sha256(
    Buffer.concat([xor(pSha, gSha), salt1Sha, salt2Sha, aForHash, bForHash, K])
  );

  return new Api.InputCheckPasswordSRP({
    srpId,
    A: Buffer.from(aForHash),
    M1,
  });
}
