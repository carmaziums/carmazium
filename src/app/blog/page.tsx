import type { Metadata } from "next"
import { PageJsonLd, SEO_SITE } from "@/components/seo/PageJsonLd"
import Link from "next/link"
import { BlogCoverImage } from "@/components/blog/BlogCoverImage"
import { notFound } from "next/navigation"
import { ArrowRight, BookOpen, Calendar, Clock, Newspaper } from "lucide-react"
import { buttonVariants } from "@/components/ui/buttonVariants"
import type { BlogPost } from "@/lib/blogApi"
import { serverBackendFetch } from "@/lib/serverBackendFetch"
import { GooglePreferredSourceButton } from "@/components/blog/GooglePreferredSourceButton"
import { SellerGuideLinks } from "@/components/blog/SellerGuideLinks"
import { BlogTopicGuides } from "@/components/blog/BlogTopicGuides"

// Canonical SEO origin. The apex domain permanently redirects to www.
const SITE_URL = "https://www.carmazium.com"
const PAGE_SIZE = 12

async function getPosts(page: number): Promise<{ data: BlogPost[]; total: number; totalPages: number; loaded: boolean }> {
    try {
        const res = await serverBackendFetch(`/blog?page=${page}&limit=${PAGE_SIZE}`, { next: { revalidate: 300 } })
        if (!res.ok) return { data: [], total: 0, totalPages: 1, loaded: false }
        const json = await res.json()
        // A malformed or partial upstream response must not turn existing
        // archives into 404 pages. Only valid pagination is authoritative.
        if (!Array.isArray(json.data) || !Number.isSafeInteger(json.pagination?.totalPages) || json.pagination.totalPages < 0) {
            return { data: [], total: 0, totalPages: 1, loaded: false }
        }
        return { data: json.data as BlogPost[], total: json.pagination?.total ?? 0, totalPages: json.pagination.totalPages, loaded: true }
    } catch {
        return { data: [], total: 0, totalPages: 1, loaded: false }
    }
}

function requestedPage(value?: string): number {
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1
}

// Google treats each paginated index as a distinct URL. Page 2+ must not
// canonicalise to page 1 or discovery of older articles becomes less reliable.
export async function generateMetadata({
    searchParams,
}: {
    searchParams: Promise<{ page?: string }>
}): Promise<Metadata> {
    const { page: value } = await searchParams
    const page = requestedPage(value)
    const canonical = page === 1 ? `${SITE_URL}/blog` : `${SITE_URL}/blog?page=${page}`

    return {
        title: page === 1
            ? "Automotive Insights, Selling Guides & Market Updates"
            : `Automotive Insights — Page ${page}`,
        description: "Car selling guides, UK market comparisons, auction advice and automotive insights published by the CarMazium marketplace.",
        alternates: {
            canonical,
            types: { "application/rss+xml": `${SITE_URL}/blog/rss.xml` },
        },
        openGraph: {
            title: page === 1 ? "CarMazium Automotive Insights" : `CarMazium Automotive Insights — Page ${page}`,
            description: "Car selling guides, UK market comparisons, auction advice and automotive insights.",
            url: canonical,
            type: "website",
            siteName: "CarMazium",
            locale: "en_GB",
        },
        twitter: {
            card: "summary_large_image",
            title: "CarMazium Automotive Insights",
            description: "Car selling guides, UK market comparisons, auction advice and automotive insights.",
        },
    }
}

function formatDate(d: string | null) {
    if (!d) return ""
    return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
}

function readTime(content: string): number {
    const text = content
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/[#>*_`~|-]/g, " ")
        .trim()
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0
    return Math.max(1, Math.ceil(words / 220))
}

function ArticleCard({ post }: { post: BlogPost }) {
    return (
        <Link href={`/blog/${post.slug}`} className="group overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] hover:border-primary/35 hover:-translate-y-1 transition-all duration-300 shadow-lg shadow-black/5">
            <div className="relative aspect-video overflow-hidden bg-[var(--bg-input)]">
                {post.coverImage ? (
                    <BlogCoverImage src={post.coverImage} alt={post.title} fill sizes="(max-width: 768px) 100vw, 33vw" className="object-cover transition-transform duration-500 group-hover:scale-[1.04]" />
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center"><Newspaper className="w-10 h-10 text-[var(--text-muted)]" /></div>
                )}
            </div>
            <div className="p-5 md:p-6">
                {post.tags?.[0] && <span className="inline-flex rounded-full bg-primary/10 border border-primary/20 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.12em] text-primary mb-3">{post.tags[0]}</span>}
                <h2 className="text-lg md:text-xl font-black font-heading leading-7 text-[var(--text-primary)] line-clamp-2 group-hover:text-primary transition-colors">{post.title}</h2>
                <p className="mt-3 text-sm leading-6 text-[var(--text-muted)] line-clamp-3">{post.excerpt}</p>
                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-[var(--text-muted)]">
                    {post.publishedAt && <span className="flex items-center gap-1.5"><Calendar size={12} /> {formatDate(post.publishedAt)}</span>}
                    <span className="flex items-center gap-1.5"><Clock size={12} /> {readTime(post.content)} min</span>
                </div>
                <span className={buttonVariants({ size: "sm", className: "mt-5" })}>Read guide <ArrowRight size={14} className="transition-transform group-hover:translate-x-1" /></span>
            </div>
        </Link>
    )
}

export default async function BlogIndexPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
    const { page: pageParam } = await searchParams
    const page = requestedPage(pageParam)
    const { data: posts, total, totalPages, loaded } = await getPosts(page)
    // A temporary Fly/API outage must not become a 200 OK "No posts yet" page.
    // Let the route error boundary handle it so crawlers can retry the real archive.
    // A genuinely empty, successfully loaded archive keeps its existing UI.
    if (!loaded) throw new Error("[blog] Archive feed temporarily unavailable")
    // Avoid creating indexable, infinite thin pages for non-existent page
    // numbers. An upstream outage is not evidence that articles are gone.
    if (loaded && page > 1 && (page > totalPages || posts.length === 0)) notFound()
    const featured = page === 1 ? posts[0] : undefined
    const gridPosts = featured ? posts.slice(1) : posts

    return (
        <div className="min-h-screen pt-24 md:pt-28 pb-24">
            {page === 1 && <PageJsonLd
                path="/blog"
                title="CarMazium Automotive Insights & Guides"
                type="CollectionPage"
                mainEntity={{
                    "@type": "Blog", "@id": SEO_SITE + "/blog#blog",
                    url: SEO_SITE + "/blog",
                    name: "CarMazium Automotive Insights & Guides",
                    publisher: { "@id": SEO_SITE + "/#organization" },
                    isPartOf: { "@id": SEO_SITE + "/#website" },
                    inLanguage: "en-GB",
                    blogPost: posts.filter(p => !p.noIndex).map(p => ({
                        "@id": SEO_SITE + "/blog/" + encodeURIComponent(p.slug) + "#article",
                    })),
                }}
            />}
            <div className="container mx-auto px-5 max-w-7xl">
                <section className="relative overflow-hidden rounded-3xl border border-[var(--border-default)] bg-gradient-to-br from-primary/10 via-[var(--bg-card)] to-[var(--bg-card)] px-6 py-10 md:px-10 md:py-14 mb-10 md:mb-14">
                    <div className="relative z-10 max-w-3xl">
                        <p className="text-primary text-[10px] font-black uppercase tracking-[0.2em] mb-3">CarMazium Automotive Insights</p>
                        <h1 className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-black font-heading tracking-tight leading-[1.05] text-[var(--text-primary)]">Make smarter decisions about buying and selling cars.</h1>
                        <p className="mt-5 max-w-2xl text-base md:text-lg leading-8 text-[var(--text-secondary)]">UK market comparisons, selling guides, auction advice and practical automotive research written to help you understand your options before you act.</p>
                        <div className="mt-7 flex flex-col sm:flex-row gap-3">
                            <Link href="/sell" className={buttonVariants()}>Sell My Car <ArrowRight size={15} /></Link>
                            <a href="#latest-guides" className={buttonVariants({ variant: "outline" })}><BookOpen size={15} /> Browse Guides</a>
                        </div>
                    </div>
                </section>

                {page === 1 && <SellerGuideLinks />}

                <p className="my-6 max-w-3xl text-base leading-7 text-[var(--text-secondary)]">
                    These guides are published by CarMazium, a commercial vehicle marketplace.
                    Read <Link href="/editorial-policy" className="text-primary underline underline-offset-4">how to use our sources, understand our commercial interests and report a correction</Link>.
                </p>

                {page === 1 && (
                    <div className="mb-10 md:mb-12">
                        <GooglePreferredSourceButton />
                    </div>
                )}

                {page === 1 && (
                    <section aria-labelledby="explore-automotive-guides" className="mb-12">
                        <div className="mb-5">
                            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-primary">Explore by goal</p>
                            <h2 id="explore-automotive-guides" className="mt-1 text-xl font-black font-heading text-[var(--text-primary)] md:text-2xl">Find the right CarMazium guide</h2>
                        </div>
                        <div className="grid gap-4 md:grid-cols-3">
                            {[
                                { href: "/search", title: "Find used cars for sale", description: "Search available retail cars from CarMazium sellers." },
                                { href: "/auctions/how-it-works", title: "Understand dealer car auctions", description: "Learn how sellers list for free and verified traders bid." },
                                { href: "/used-car-types", title: "Compare used-car body types", description: "Choose between hatchbacks, SUVs, estates and more." },
                            ].map((guide) => (
                                <Link key={guide.href} href={guide.href} className="group flex items-start justify-between gap-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                                    <span>
                                        <span className="block font-black text-[var(--text-primary)] group-hover:text-primary">{guide.title}</span>
                                        <span className="mt-2 block text-xs leading-5 text-[var(--text-secondary)]">{guide.description}</span>
                                    </span>
                                    <ArrowRight aria-hidden="true" size={17} className="mt-1 shrink-0 text-primary" />
                                </Link>
                            ))}
                        </div>
                    </section>
                )}

                {posts.length === 0 ? (
                    <div className="glass-card p-12 text-center max-w-md mx-auto">
                        <Newspaper className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-4" />
                        <h2 className="text-lg font-bold mb-2">No posts yet</h2>
                        <p className="text-sm text-[var(--text-muted)]">Check back soon for new articles.</p>
                    </div>
                ) : (
                    <>
                        {featured && (
                            <section className="mb-12" aria-labelledby="featured-guide">
                                <div className="mb-5 flex items-end justify-between gap-4">
                                    <div>
                                        <p className="text-primary text-[10px] font-black uppercase tracking-[0.16em]">Featured guide</p>
                                        <h2 id="featured-guide" className="mt-1 text-2xl md:text-3xl font-black font-heading text-[var(--text-primary)]">Start with our latest research</h2>
                                    </div>
                                    <span className="hidden sm:block text-xs text-[var(--text-muted)]">{total} published guides</span>
                                </div>
                                <Link href={`/blog/${featured.slug}`} className="group grid md:grid-cols-[1.2fr_1fr] overflow-hidden rounded-3xl border border-[var(--border-default)] bg-[var(--bg-card)] hover:border-primary/35 transition-all duration-300 shadow-xl shadow-black/10">
                                    <div className="relative aspect-video md:aspect-auto md:min-h-[390px] overflow-hidden bg-[var(--bg-input)]">
                                        {featured.coverImage ? (
                                            <BlogCoverImage src={featured.coverImage} alt={featured.title} fill sizes="(max-width: 768px) 100vw, 58vw" className="object-cover transition-transform duration-700 group-hover:scale-[1.03]" priority />
                                        ) : (
                                            <div className="absolute inset-0 flex items-center justify-center"><Newspaper className="w-14 h-14 text-[var(--text-muted)]" /></div>
                                        )}
                                    </div>
                                    <div className="p-6 md:p-9 flex flex-col justify-center">
                                        {featured.tags?.[0] && <span className="self-start rounded-full bg-primary/10 border border-primary/20 px-3 py-1.5 text-[9px] font-black uppercase tracking-[0.12em] text-primary mb-4">{featured.tags[0]}</span>}
                                        <h2 className="text-2xl md:text-3xl font-black font-heading leading-tight text-[var(--text-primary)] group-hover:text-primary transition-colors">{featured.title}</h2>
                                        <p className="mt-4 text-sm md:text-base leading-7 text-[var(--text-muted)] line-clamp-4">{featured.excerpt}</p>
                                        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--text-muted)]">
                                            {featured.publishedAt && <span className="flex items-center gap-1.5"><Calendar size={13} /> {formatDate(featured.publishedAt)}</span>}
                                            <span className="flex items-center gap-1.5"><Clock size={13} /> {readTime(featured.content)} min read</span>
                                        </div>
                                        <span className={buttonVariants({ size: "sm", className: "mt-7 self-start" })}>Read the full guide <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" /></span>
                                    </div>
                                </Link>
                            </section>
                        )}

                        <section id="latest-guides" className="scroll-mt-28" aria-labelledby="latest-guides-heading">
                            <div className="mb-6 flex items-end justify-between gap-4">
                                <div>
                                    <p className="text-primary text-[10px] font-black uppercase tracking-[0.16em]">Research library</p>
                                    <h2 id="latest-guides-heading" className="mt-1 text-2xl md:text-3xl font-black font-heading text-[var(--text-primary)]">{page === 1 ? "More automotive guides" : `Automotive guides — page ${page}`}</h2>
                                </div>
                            </div>
                            {gridPosts.length > 0 && <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 md:gap-7">{gridPosts.map((post) => <ArticleCard key={post.id} post={post} />)}</div>}
                        </section>

                        <section className="mt-14 rounded-3xl border border-primary/25 bg-primary/[0.06] p-6 md:p-8 flex flex-col md:flex-row md:items-center justify-between gap-5">
                            <div>
                                <p className="text-primary text-[10px] font-black uppercase tracking-[0.16em]">Ready when you are</p>
                                <h2 className="mt-1 text-2xl font-black font-heading text-[var(--text-primary)]">Research the market, then sell your car your way.</h2>
                                <p className="mt-2 text-sm text-[var(--text-muted)]">Auction listing £0 or retail advertising from £1.</p>
                            </div>
                            <Link href="/sell" className={buttonVariants({ className: "shrink-0" })}>Start Selling <ArrowRight size={15} /></Link>
                        </section>

                        {totalPages > 1 && (
                            <nav aria-label="Blog pagination" className="flex flex-wrap justify-center items-center gap-3 mt-14">
                                {page > 1 && <Link href={`/blog?page=${page - 1}`} className={buttonVariants({ variant: "outline" })}>Previous</Link>}
                                {Array.from({ length: totalPages }, (_, i) => i + 1)
                                    .filter(number => totalPages <= 9 || number === 1 || number === totalPages || Math.abs(number - page) <= 3)
                                    .map(number => (
                                        <Link key={number} href={number === 1 ? "/blog" : `/blog?page=${number}`} aria-label={`Page ${number}`} aria-current={number === page ? "page" : undefined} className={buttonVariants({ variant: number === page ? "default" : "outline" })}>{number}</Link>
                                    ))}
                                <span className="text-sm text-[var(--text-muted)] px-2">Page {page} of {totalPages}</span>
                                {page < totalPages && <Link href={`/blog?page=${page + 1}`} className={buttonVariants({ variant: "outline" })}>Next</Link>}
                            </nav>
                        )}
                    </>
                )}
                {page === 1 && <BlogTopicGuides />}
            </div>
        </div>
    )
}
