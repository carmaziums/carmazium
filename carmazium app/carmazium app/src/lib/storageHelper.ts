import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import { decode } from 'base64-arraybuffer';
import { supabase } from './supabase';
import { captureWorkspace, workspaceChangedError, workspaceIsCurrent } from '../store/workspaceStore';

const MAX_BYTES = 1.2 * 1024 * 1024; // 1.2 MB conservative target (actual cap is 1.5 MB)
const MAX_ITERATIONS = 6;

/**
 * Convert a local image URI to JPEG and compress it until it is under 1.2 MB.
 * Returns the URI of the converted/compressed file.
 *
 * Uses manipulateAsync (not the class-based API) for stability on Expo SDK 54.
 */
export async function convertAndCompress(uri: string): Promise<string> {
  const snapshot = captureWorkspace();
  let quality = 0.85;
  let currentUri = uri;

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const result = await ImageManipulator.manipulateAsync(
      currentUri,
      [], // no resize — preserve original dimensions
      {
        compress: quality,
        format: ImageManipulator.SaveFormat.JPEG,
      },
    );

    // FileSystem.getInfoAsync returns { exists, uri, size?, ... }
    // We cast to any because the type definition omits the size field
    const info = await FileSystem.getInfoAsync(result.uri);
    if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
    const size: number = (info as any).size ?? 0;

    if (size <= MAX_BYTES || i === MAX_ITERATIONS - 1) {
      return result.uri;
    }

    // Reduce quality by 15% each iteration, minimum 0.3
    quality = Math.max(0.3, quality - 0.15);
    currentUri = result.uri;
  }

  return currentUri;
}

/**
 * Upload a local file to Supabase Storage using the ArrayBuffer method.
 * This is the production-correct approach for React Native — the fetch→blob
 * pattern silently produces 0-byte files on Android.
 *
 * Returns the public URL of the uploaded file.
 *
 * @param localUri   - file:// URI from ImagePicker or ImageManipulator
 * @param bucket     - Supabase Storage bucket name. Listing/KYC/handover media
 *                     currently share the public 'listings' bucket; callers must
 *                     keep the authenticated user ID as the first path segment.
 * @param path       - destination path within bucket (e.g. 'userId/category/filename.jpg')
 * @param contentType - MIME type (default: 'image/jpeg')
 */
export async function uploadToStorage(
  localUri: string,
  bucket: string,
  path: string,
  contentType: string = 'image/jpeg',
): Promise<string> {
  const snapshot = captureWorkspace();
  if (process.env.EXPO_PUBLIC_QA_READ_ONLY === '1') {
    throw new Error('QA_READ_ONLY: Photo uploads/deletions are disabled in this visual review build.');
  }
  // 1. Read file as Base64
  const base64 = await FileSystem.readAsStringAsync(localUri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();

  // 2. Convert Base64 to ArrayBuffer
  const arrayBuffer = decode(base64);

  // 3. Upload to Supabase Storage
  const { data, error } = await supabase.storage
    .from(bucket)
    .upload(path, arrayBuffer, {
      contentType,
      // Paths are timestamped/unique. Avoid upsert so client uploads never
      // require UPDATE permission on Storage objects.
      upsert: false,
    });

  if (error) throw error;
  if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();

  // 4. Get public URL — getPublicUrl is synchronous (no error field)
  const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(data.path);
  return urlData.publicUrl;
}


/**
 * Upload a local file through a short-lived Supabase signed upload token.
 * Unlike uploadToStorage(), this does not expose or return a public URL.
 */
export async function uploadToSignedStorage(
  localUri: string,
  bucket: string,
  path: string,
  token: string,
  contentType: string = 'image/jpeg',
): Promise<void> {
  const snapshot = captureWorkspace();
  if (process.env.EXPO_PUBLIC_QA_READ_ONLY === '1') {
    throw new Error('QA_READ_ONLY: Photo uploads/deletions are disabled in this visual review build.');
  }
  const base64 = await FileSystem.readAsStringAsync(localUri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
  const arrayBuffer = decode(base64);

  const { error } = await supabase.storage
    .from(bucket)
    .uploadToSignedUrl(path, token, arrayBuffer, {
      contentType,
    });

  if (error) throw error;
  if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
}


/**
 * Delete an owner-scoped vehicle photo by its public Storage URL.
 * Presentation/category metadata lives in the URL fragment and is stripped
 * before resolving the underlying object path.
 */
export async function deletePublicStorageObject(
  publicUrl: string,
  bucket: string = 'listings',
): Promise<void> {
  const snapshot = captureWorkspace();
  if (process.env.EXPO_PUBLIC_QA_READ_ONLY === '1') {
    throw new Error('QA_READ_ONLY: Photo uploads/deletions are disabled in this visual review build.');
  }
  const cleanUrl = publicUrl.split('#')[0];
  const marker = `/storage/v1/object/public/${bucket}/`;
  const markerIndex = cleanUrl.indexOf(marker);

  if (markerIndex < 0) {
    throw new Error('This photo is not a valid CarMazium storage URL.');
  }

  const objectPath = decodeURIComponent(cleanUrl.slice(markerIndex + marker.length));
  const [ownerSegment, categorySegment] = objectPath.split('/');
  const allowedFolders = new Set(['vehicle', 'exterior', 'interior', 'damage']);

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
  if (authError || !authData.user?.id) {
    throw new Error('Please sign in before deleting vehicle photos.');
  }

  if (
    ownerSegment !== authData.user.id
    || !categorySegment
    || !allowedFolders.has(categorySegment)
  ) {
    throw new Error('Only your own vehicle photos can be deleted from this device.');
  }

  const { error } = await supabase.storage.from(bucket).remove([objectPath]);
  if (error) throw error;
  if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
}
