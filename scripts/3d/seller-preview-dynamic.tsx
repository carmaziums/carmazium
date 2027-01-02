// Local QA adapter for Next's client-only dynamic component loader.
import * as React from 'react'

export default function dynamic<Props extends object>(
  load: () => Promise<React.ComponentType<Props> | { default: React.ComponentType<Props> }>,
  options?: { ssr?: boolean; loading?: React.ComponentType },
) {
  const Lazy = React.lazy(async () => {
    const loaded = await load()
    return { default: typeof loaded === 'object' && 'default' in loaded ? loaded.default : loaded }
  })
  return function LocalClientComponent(props: Props) {
    const Loading = options?.loading
    return <React.Suspense fallback={Loading ? <Loading /> : null}>
      <Lazy {...props} />
    </React.Suspense>
  }
}
