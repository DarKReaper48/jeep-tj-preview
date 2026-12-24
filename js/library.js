// Finds and loads the exported models listed in model/manifest.json, newest first.

export async function listModels() {
  const res = await fetch('model/manifest.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`model/manifest.json could not be read (${res.status}).`);
  const { models } = await res.json();
  return [...models].sort((a, b) => b.version - a.version);
}

/** Download one entry, reporting bytes as they arrive. */
export async function fetchModel(entry, onProgress = () => {}) {
  const res = await fetch(`model/${entry.file}`);
  if (!res.ok) throw new Error(`Version ${entry.version} could not be downloaded (${res.status}).`);
  const total = entry.bytes || Number(res.headers.get('content-length')) || 0;
  if (!res.body) return unpack(await res.arrayBuffer());
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(got, Math.max(total, got));
  }
  return unpack(await new Blob(parts).arrayBuffer());
}

/** Takes a GLB, plain or gzipped. */
export async function unpack(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  if (head[0] === 0x1f && head[1] === 0x8b) {
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return unpack(await new Response(stream).arrayBuffer());
  }
  if (String.fromCharCode(...head) !== 'glTF') throw new Error('That file is not a GLB model.');
  return buffer;
}
