const maxResponseBytes = 2 * 1024 * 1024;

async function speechWav(upstream) {
  if (!upstream.ok || !upstream.body || !/^text\/event-stream\b/i.test(upstream.headers.get('content-type') || '')) {
    await upstream.body?.cancel();
    throw new Error('TTS stream unavailable');
  }
  const decoder = new TextDecoder();
  const chunks = [];
  let buffer = '';
  let size = 0;
  let sampleRate;
  let finished = false;

  function accept(line) {
    if (!line.startsWith('data:') || finished) return;
    const value = line.slice(5).trim();
    if (value === '[DONE]') { finished = true; return; }
    const event = JSON.parse(value);
    if (event.error) throw new Error('TTS stream error');
    const choice = event.choices?.[0];
    const rate = choice?.delta?.return_sample_rate;
    if (rate !== undefined) {
      if (!Number.isInteger(rate) || rate < 8000 || rate > 48000 || (sampleRate && sampleRate !== rate)) throw new Error('Invalid TTS sample rate');
      sampleRate = rate;
    }
    const content = choice?.delta?.content;
    if (content) {
      if (typeof content !== 'string' || content.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) throw new Error('Invalid TTS audio');
      chunks.push(Buffer.from(content, 'base64'));
    }
    if (choice?.finish_reason === 'stop') finished = true;
    else if (choice?.finish_reason) throw new Error('Incomplete TTS audio');
  }

  for await (const chunk of upstream.body) {
    size += chunk.byteLength;
    if (size > maxResponseBytes) throw new Error('TTS stream too large');
    const lines = (buffer + decoder.decode(chunk, { stream: true })).split('\n');
    buffer = lines.pop();
    for (const line of lines) accept(line);
    if (finished) break;
  }
  if (!finished) accept(buffer + decoder.decode());
  const pcm = Buffer.concat(chunks);
  if (!finished || !sampleRate || !pcm.length || pcm.length % 2) throw new Error('Incomplete TTS audio');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(pcm.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

module.exports = { speechWav };
