/** Some browsers give an empty `file.type`. Fall back to the extension. Only formats Amazon Transcribe accepts. */
const BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};

export function guessContentType(file: File): string | undefined {
  if (/^(video\/(mp4|webm)|audio\/(mpeg|mp4|wav|x-wav|webm|ogg|flac))$/.test(file.type)) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return BY_EXTENSION[ext];
}

export function isAudio(file: File): boolean {
  return (guessContentType(file) ?? '').startsWith('audio/');
}
