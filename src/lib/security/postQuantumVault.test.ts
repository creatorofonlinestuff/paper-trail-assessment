import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateHybridKemKeyPair,
  gf128Inv,
  gf128Mul,
  hybridDecapsulate,
  hybridEncapsulate,
  paillierAdd,
  paillierDecrypt,
  paillierEncrypt,
  paillierKeypair,
  paillierTally,
  shamirReconstruct,
  shamirSplit,
} from './postQuantumVault.ts';

function hex(value: bigint): string {
  return value.toString(16).padStart(32, '0');
}

/* Hybrid KEM */

test('ML-KEM-1024 + X25519 hybrid encapsulation round-trips', async () => {
  const recipient = await generateHybridKemKeyPair();
  const encapsulation = await hybridEncapsulate(recipient);
  assert.equal(encapsulation.mlKemCiphertext.length, 1568);
  assert.equal(encapsulation.x25519PublicKey.length, 32);
  assert.equal(encapsulation.sharedSecret.length, 32);
  const decapsulated = await hybridDecapsulate(recipient, encapsulation);
  assert.deepEqual([...decapsulated], [...encapsulation.sharedSecret]);
});

test('a different recipient or a tampered ciphertext cannot recover the secret', async () => {
  const recipient = await generateHybridKemKeyPair();
  const other = await generateHybridKemKeyPair();
  const encapsulation = await hybridEncapsulate(recipient);
  const wrongRecipient = await hybridDecapsulate(other, encapsulation);
  assert.notDeepEqual([...wrongRecipient], [...encapsulation.sharedSecret]);

  const tampered = new Uint8Array(encapsulation.mlKemCiphertext);
  tampered[0] ^= 0xff;
  const tamperedSecret = await hybridDecapsulate(recipient, { ...encapsulation, mlKemCiphertext: tampered });
  assert.notDeepEqual([...tamperedSecret], [...encapsulation.sharedSecret]);
});

/* Shamir over GF(2^128) - parity with rust-integrity */

test('GF(2^128) multiplication and inversion match the Rust constants', () => {
  assert.equal(
    hex(gf128Mul(0x0123456789abcdef0123456789abcdefn, 0xfedcba9876543210fedcba9876543210n)),
    '725cfee53719bb81d3fd5f4496b81a20',
  );
  assert.equal(hex(gf128Inv(2n)!), '80000000000000000000000000000043');
  assert.equal(gf128Inv(0n), null);
  assert.equal(gf128Mul(123456789n, gf128Inv(123456789n)!), 1n);
});

test('Shamir shares match Rust and reconstruct from any threshold subset', () => {
  const secret = 0x0badc0ffee1234567890abcdefn;
  const coefficients = [0x11112222333344445555666677778888n, 0x9999aaaabbbbccccddddeeeeffff0000n];
  const shares = shamirSplit(secret, 3, 5, coefficients);
  const expected = [
    [1n, 181483928597643233144935199029124613479n],
    [2n, 90745425268029052152390421076487233009n],
    [3n, 272223817194688426260707746528686527865n],
    [4n, 294912769809796037877716351604085877616n],
    [5n, 113434377883137953250920828066312578040n],
  ] as const;
  shares.forEach(([x, y], index) => {
    assert.equal(x, expected[index][0]);
    assert.equal(y, expected[index][1]);
  });
  assert.equal(shamirReconstruct(shares.slice(0, 3)), secret);
  assert.equal(shamirReconstruct(shares.slice(2, 5)), secret);
  assert.equal(shamirReconstruct([shares[4], shares[0], shares[2]]), secret);
  assert.notEqual(shamirReconstruct(shares.slice(0, 2)), secret);
  assert.equal(shamirReconstruct([]), null);
});

/* Paillier - parity with rust-integrity */

test('Paillier encryption matches Rust and is additively homomorphic', () => {
  const key = paillierKeypair(61n, 53n);
  assert.ok(key);
  assert.equal(key!.public.n, 3233n);
  const ciphertext = paillierEncrypt(key!.public, 3n, 7n);
  assert.equal(ciphertext, 6416329n);
  assert.equal(paillierDecrypt(key!, ciphertext), 3n);
  assert.equal(paillierTally(key!, [3n, 4n, 5n], [7n, 11n, 13n]), 12n);
  const left = paillierEncrypt(key!.public, 2n, 5n);
  const right = paillierEncrypt(key!.public, 6n, 9n);
  assert.equal(paillierDecrypt(key!, paillierAdd(key!.public, left, right)), 8n);
  assert.equal(paillierKeypair(7n, 7n), null);
});
