export function validWav(wav: Uint8Array) {
  if (wav.byteLength !== 6444) return false
  const b = Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength)
  return (
    b.toString('latin1', 0, 4) === 'RIFF' &&
    b.readUInt32LE(4) === 6436 &&
    b.toString('latin1', 8, 16) === 'WAVEfmt ' &&
    b.readUInt32LE(16) === 16 &&
    b.readUInt16LE(20) === 1 &&
    b.readUInt16LE(22) === 1 &&
    b.readUInt32LE(24) === 16000 &&
    b.readUInt32LE(28) === 32000 &&
    b.readUInt16LE(32) === 2 &&
    b.readUInt16LE(34) === 16 &&
    b.toString('latin1', 36, 40) === 'data' &&
    b.readUInt32LE(40) === 6400
  )
}
