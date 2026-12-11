export const MAX_CLIP_BYTES = 10 * 1024 * 1024

export function clipMimeType(contentType) {
  const mime = contentType?.split(';', 1)[0].trim().toLowerCase()
  return mime === 'video/webm' || mime === 'video/mp4' ? mime : null
}

const MAX_CONTAINER_ELEMENTS = 256

function readEbmlInteger(buffer, offset, end, keepMarker) {
  const first = buffer[offset]
  if (!first || offset >= end) return null

  let marker = 0x80
  let width = 1
  while (!(first & marker)) {
    marker >>= 1
    width += 1
  }
  if (offset + width > end || (keepMarker && width > 4)) return null

  let value = keepMarker ? first : first & (marker - 1)
  let unknownSize = !keepMarker && value === marker - 1
  for (let i = 1; i < width; i += 1) {
    const byte = buffer[offset + i]
    value = value * 256 + byte
    unknownSize &&= byte === 255
  }
  if (!unknownSize && !Number.isSafeInteger(value)) return null
  return { value: unknownSize ? null : value, next: offset + width }
}

function ebmlElements(buffer, start, end) {
  const elements = []
  for (let offset = start; offset < end;) {
    if (elements.length >= MAX_CONTAINER_ELEMENTS) return null
    const id = readEbmlInteger(buffer, offset, end, true)
    const size = id && readEbmlInteger(buffer, id.next, end, false)
    if (!size) return null
    // MediaRecorder commonly uses an unknown-size Segment or Cluster.
    if (size.value === null && id.value !== 0x18538067 && id.value !== 0x1f43b675) return null
    const next = size.value === null ? end : size.next + size.value
    if (next > end) return null
    elements.push({ id: id.value, start: size.next, end: next })
    offset = next
  }
  return elements
}

function containsWebmVideo(buffer) {
  const top = ebmlElements(buffer, 0, buffer.length)
  if (top?.[0]?.id !== 0x1a45dfa3) return false
  const header = ebmlElements(buffer, top[0].start, top[0].end)
  const docType = header?.find(({ id }) => id === 0x4282)
  if (!docType || buffer.toString('ascii', docType.start, docType.end) !== 'webm') return false

  const segment = top.find(({ id }) => id === 0x18538067)
  if (!segment) return false
  const children = ebmlElements(buffer, segment.start, segment.end)
  const tracks = children?.find(({ id }) => id === 0x1654ae6b)
  if (!tracks || !children.some(({ id, start, end }) => id === 0x1f43b675 && end > start)) return false

  return ebmlElements(buffer, tracks.start, tracks.end)?.some(({ id, start, end }) => {
    if (id !== 0xae) return false
    return ebmlElements(buffer, start, end)?.some((element) =>
      element.id === 0x83 && element.end - element.start === 1 && buffer[element.start] === 1)
  }) ?? false
}

function mp4Boxes(buffer, start, end) {
  const boxes = []
  for (let offset = start; offset < end;) {
    if (boxes.length >= MAX_CONTAINER_ELEMENTS || end - offset < 8) return null
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    let size = buffer.readUInt32BE(offset)
    let header = 8
    if (size === 0) size = end - offset
    else if (size === 1) {
      if (end - offset < 16) return null
      size = Number(buffer.readBigUInt64BE(offset + 8))
      header = 16
    }
    if (size < header || size > end - offset) return null
    const next = offset + size
    boxes.push({ type, start: offset + header, end: next })
    offset = next
  }
  return boxes
}

function containsMp4Video(buffer) {
  const top = mp4Boxes(buffer, 0, buffer.length)
  if (top?.[0]?.type !== 'ftyp' || top[0].end - top[0].start < 8) return false
  const movie = top.find(({ type }) => type === 'moov')
  if (!movie || !top.some(({ type, start, end }) => type === 'mdat' && end > start)) return false

  return mp4Boxes(buffer, movie.start, movie.end)?.some((track) => {
    if (track.type !== 'trak') return false
    const media = mp4Boxes(buffer, track.start, track.end)?.find(({ type }) => type === 'mdia')
    if (!media) return false
    return mp4Boxes(buffer, media.start, media.end)?.some(({ type, start, end }) =>
      type === 'hdlr' && end - start >= 12 && buffer.toString('ascii', start + 8, start + 12) === 'vide')
  }) ?? false
}

// Confirm basic container structure, video-track metadata, and media data.
// Gemini performs the actual codec decoding.
export function isVideoContainer(bytes, mime) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return false
  if (mime === 'video/webm') return containsWebmVideo(bytes)
  if (mime === 'video/mp4') return containsMp4Video(bytes)
  return false
}
