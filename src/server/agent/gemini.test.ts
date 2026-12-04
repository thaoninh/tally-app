import { describe, expect, it } from 'vitest';
import { collectParts, readSse } from './gemini';

const streamOf = (text: string, size = 5) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      const bytes = new TextEncoder().encode(text);
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  });

describe('Gemini stream', () => {
  it('reads each data line as a chunk, however the bytes are split', async () => {
    const chunks: unknown[] = [];
    const sse =
      'data: {"candidates":[{"content":{"parts":[{"text":"Your inve"}]}}]}\r\n\r\n' +
      'data: {"candidates":[{"content":{"parts":[{"text":"stments – up"}]}}]}\n\n' +
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"investments","args":{}},"thoughtSignature":"sig"}]},"finishReason":"STOP"}]}';
    await readSse(streamOf(sse), (c) => chunks.push(c));
    expect(chunks).toHaveLength(3);
  });

  it('joins neighbouring text but keeps calls and signatures as sent', () => {
    expect(
      collectParts([{ text: 'a' }, { text: 'b' }, { functionCall: { name: 'x' }, thoughtSignature: 's' }, { text: 'c' }, { text: 'd', thought: true }]),
    ).toEqual([{ text: 'ab' }, { functionCall: { name: 'x' }, thoughtSignature: 's' }, { text: 'c' }, { text: 'd', thought: true }]);
  });
});
