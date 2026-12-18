import { afterEach, describe, expect, it, vi } from 'vitest';
import bgc from '../../public/data/bgc.json?raw';
import { downloadShare, loadMap, readWithProgress } from './loadMap';

const streamed = (chunks: string[], headers: Record<string, string>) => {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(enc.encode(s));
      c.close();
    },
  });
  return new Response(body, { headers });
};

describe('readWithProgress', () => {
  it('reports the share read when the size is known', async () => {
    const seen: (number | undefined)[] = [];
    const text = await readWithProgress(streamed(['{"a":', '1}'], { 'content-length': '7' }), (done) => seen.push(done));
    expect(text).toBe('{"a":1}');
    expect(seen.at(-1)).toBe(1);
    expect(seen[0]).toBeCloseTo(5 / 7);
  });
  it('reports only bytes when the size is unknown or compressed', async () => {
    const seen: [number | undefined, number][] = [];
    await readWithProgress(streamed(['abc', 'de'], { 'content-length': '3', 'content-encoding': 'gzip' }), (done, bytes) => seen.push([done, bytes]));
    expect(seen).toEqual([
      [undefined, 3],
      [undefined, 5],
    ]);
  });
  it('reads normally without a progress callback', async () => {
    expect(await readWithProgress(streamed(['hi'], {}))).toBe('hi');
  });
});

describe('downloadShare', () => {
  it('uses the server\'s share, or the bytes against the shipped map when the download is compressed', () => {
    const size = new TextEncoder().encode(bgc).length;
    expect(downloadShare(0.3, 1)).toBe(0.3);
    expect(downloadShare(undefined, size / 2)).toBeCloseTo(0.5);
    expect(downloadShare(undefined, size * 2)).toBe(1);
  });
});

describe('loadMap', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fails when the connection does, instead of falling back to the sample', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      throw new TypeError('Failed to fetch');
    });
    await expect(loadMap()).rejects.toThrow('Failed to fetch');
    expect(asked.map((u) => u.split('/').pop())).toEqual(['bgc.json']);
  });

  it('uses the sample when the real map has not been built', async () => {
    const sample = JSON.stringify({ version: 7, roads: [] });
    vi.stubGlobal('fetch', async (url: string) => (url.endsWith('sample.json') ? new Response(sample) : new Response('<!doctype html>')));
    expect((await loadMap()).source).toBe('sample');
  });
});
