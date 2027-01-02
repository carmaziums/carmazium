/** UI fixture only. This module has no Supabase client, keys, requests or real upload. */
export async function uploadImage(file: File, bucket?: string, folder?: string): Promise<string> {
  window.dispatchEvent(new CustomEvent('seller-preview:fixture-upload', {
    detail: { name: file.name, bytes: file.size, mime: file.type, bucket, folder, fixture: true },
  }))
  return 'https://seller-preview.invalid/fixture/damage-photo.svg'
}
