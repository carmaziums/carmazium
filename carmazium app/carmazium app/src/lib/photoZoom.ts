/** Bounds shared by Android pinch, pan and accessible zoom controls. */
export function boundPhotoScale(value: number): number {
  'worklet';
  return Math.min(4, Math.max(1, value));
}
export function boundPhotoPan(value: number, size: number, scale: number): number {
  'worklet';
  const limit = Math.max(0, size * (scale - 1) / 2);
  return limit ? Math.max(-limit, Math.min(limit, value)) : 0;
}
export function photoPinchOffset(start: number, startFocal: number, focal: number, size: number, startScale: number, scale: number): number {
  'worklet';
  return boundPhotoPan(focal - size / 2 - (startFocal - size / 2 - start) * scale / startScale, size, scale);
}
