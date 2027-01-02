// Local QA adapter: fixture URLs are displayed from this loopback server only.
import * as React from 'react'

export default function LocalImage(props: Record<string, unknown>) {
  const { src, fill, priority, unoptimized, quality, placeholder, blurDataURL, onLoadingComplete, ...rest } = props
  void priority; void unoptimized; void quality; void placeholder; void blurDataURL; void onLoadingComplete
  const original = typeof src === 'string' ? src : (src as { src?: string } | undefined)?.src ?? ''
  const url = original.startsWith('https://seller-preview.invalid/fixture/')
    ? '/__fixture/photo.svg' : original
  return <img {...rest as React.ImgHTMLAttributes<HTMLImageElement>} src={url}
    style={{ ...(fill ? { position: 'absolute', inset: 0, width: '100%', height: '100%' } : {}),
      ...props.style as React.CSSProperties }} />
}
