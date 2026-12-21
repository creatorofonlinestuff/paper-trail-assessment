import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ProductQuantizer,
  findNearDuplicates,
  hammingDistance64,
  hyperplaneMatrix,
  simHash64,
  simHashHex,
  simHashSimilarity,
} from './semanticHash';
import { createPcg64 } from './pcg64';

function embeddings(count: number, dimensions: number, seed: string): number[][] {
  const generator = createPcg64(seed);
  return Array.from({ length: count }, () =>
    Array.from({ length: dimensions }, () => Number((generator.next() * 2 - 1).toFixed(4))),
  );
}

function perturb(vector: number[], amount: number, seed: string): number[] {
  const generator = createPcg64(seed);
  return vector.map((value) => value + (generator.next() * 2 - 1) * amount);
}

test('SimHash is deterministic and identical inputs collide exactly', () => {
  const vector = embeddings(1, 32, 'sim')[0];
  assert.equal(simHash64(vector), simHash64(vector));
  assert.equal(simHashHex(vector), simHashHex(vector));
  assert.equal(hammingDistance64(simHash64(vector), simHash64(vector)), 0);
  assert.equal(simHashSimilarity(simHash64(vector), simHash64(vector)), 1);
  assert.match(simHashHex(vector), /^[0-9a-f]{16}$/);
  assert.notEqual(simHashHex(vector, 'a'), simHashHex(vector, 'b'));
});

test('SimHash near-duplicates are close, unrelated vectors are far', () => {
  const base = embeddings(1, 64, 'base')[0];
  const near = perturb(base, 0.01, 'near');
  const other = embeddings(1, 64, 'other')[0];
  const nearDistance = hammingDistance64(simHash64(base), simHash64(near));
  const otherDistance = hammingDistance64(simHash64(base), simHash64(other));
  assert.ok(nearDistance < 8, `near distance ${nearDistance}`);
  assert.ok(otherDistance > 16, `unrelated distance ${otherDistance}`);
  assert.ok(simHashSimilarity(simHash64(base), simHash64(near)) > simHashSimilarity(simHash64(base), simHash64(other)));
});

test('hyperplane matrix is stable and cache-friendly', () => {
  const first = hyperplaneMatrix(64, 16, 'planes');
  const second = hyperplaneMatrix(64, 16, 'planes');
  assert.equal(first, second);
  assert.equal(first.length, 64);
  assert.equal(first[0].length, 16);
});

test('Product Quantization compresses embeddings by over 90%', () => {
  const vectors = embeddings(300, 32, 'pq-train');
  const quantizer = new ProductQuantizer({ subspaces: 8, centroids: 16, seed: 'pq' }).train(vectors);
  assert.equal(quantizer.trained, true);
  const code = quantizer.encode(vectors[0]);
  assert.equal(code.length, 8);
  assert.equal(quantizer.compressionRatio(), Number((1 - 8 / 128).toFixed(4)));

  const errorOf = (trained: ProductQuantizer) => {
    const reconstructed = trained.decode(trained.encode(vectors[0]));
    assert.equal(reconstructed.length, 32);
    return Math.sqrt(reconstructed.reduce((sum, value, index) => sum + (value - vectors[0][index]) ** 2, 0));
  };
  const coarse = new ProductQuantizer({ subspaces: 8, centroids: 4, seed: 'pq' }).train(vectors);
  const fine = new ProductQuantizer({ subspaces: 8, centroids: 32, seed: 'pq' }).train(vectors);
  assert.ok(errorOf(fine) < errorOf(coarse), 'more centroids must reduce reconstruction error');
  assert.ok(errorOf(quantizer) < 2.5, `reconstruction error ${errorOf(quantizer)}`);

  const again = new ProductQuantizer({ subspaces: 8, centroids: 16, seed: 'pq' }).train(vectors);
  assert.deepEqual([...again.encode(vectors[0])], [...code]);
});

test('Product Quantization codebooks serialize and validate input', () => {
  const vectors = embeddings(120, 16, 'pq-wire');
  const quantizer = new ProductQuantizer({ subspaces: 4, centroids: 8, seed: 9 }).train(vectors);
  const wire = quantizer.serialize();
  const restored = ProductQuantizer.deserialize(wire);
  assert.deepEqual([...restored.encode(vectors[3])], [...quantizer.encode(vectors[3])]);
  assert.equal(restored.compressionRatio(), quantizer.compressionRatio());
  assert.throws(() => ProductQuantizer.deserialize('{}'), /PQ payload/);
  assert.throws(() => new ProductQuantizer().train([]), /training vectors/);
  assert.throws(() => new ProductQuantizer().train([[1], [1, 2]]), /one dimension/);
  assert.throws(() => new ProductQuantizer().encode([1, 2]), /Train/);
  assert.throws(() => quantizer.encode([1, 2]), /Expected 16 dimensions/);
  assert.throws(() => quantizer.decode([0, 0]), /wrong number/);
});

test('near-duplicate detection ranks the closest pair first', () => {
  const original = embeddings(1, 48, 'dupe-base')[0];
  const copy = perturb(original, 0.005, 'dupe-copy');
  const unrelated = embeddings(1, 48, 'dupe-other')[0];
  const items = [
    { id: 'original', vector: original },
    { id: 'unrelated', vector: unrelated },
    { id: 'copy', vector: copy },
  ];
  const matches = findNearDuplicates(items, (item) => item.vector, { threshold: 0.85 });
  assert.ok(matches.length >= 1);
  const pair = matches[0].item;
  assert.deepEqual(new Set([pair.left.id, pair.right.id]), new Set(['original', 'copy']));
  assert.ok(matches[0].similarity >= 0.85);
});
