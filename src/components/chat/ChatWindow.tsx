"use client"

import * as React from "react"
import { serviceReceiptReads } from '@/lib/chatMessageSide'
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { MessageSquare, Send, Loader2, ArrowLeft, User, Check, Zap, Paperclip, ShieldAlert, CheckCircle2, Ban, Flag, X, MoreHorizontal } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { UserDetailModal } from "@/components/dashboard/UserDetailModal"
import Image from "next/image"
import Link from "next/link"
import { buttonVariants } from "@/components/ui/buttonVariants"
import { useChat } from "@/context/ChatContext"
import { useAuth } from "@/context/AuthContext"
import { blockChatRoom, createChatAttachmentUpload, getChatMessages, sendChatAttachment, sendChatMessage, markMessagesAsRead, getChatDisplayName, getChatRoomDisplayName, isSupportUser, openVehicleDispute, reportChatMessage, unblockChatRoom, type ChatHistoryCursor, type ChatMessage, type ChatReportReason, type ChatRoom } from "@/lib/chatApi"
import { disputeEventLabel, parseChatMessageContent, parseDisputeEventContent } from "@/lib/chatMessageContent"
import { reconcileChatMessages } from "@/lib/chatMessageRecovery"
import { ChatScrollTracker } from "@/lib/chatScroll"
import { chatMessageAppearance } from "@/lib/chatMessageAppearance"
import { resolveAdminDispute } from "@/lib/adminApi"
import { supabase } from "@/lib/supabase"
import { apiClient } from "@/lib/apiClient"

interface ChatWindowProps {
    room: ChatRoom
    onBack?: () => void
}

function profileHref(userId: string) {
    return `/profile/${encodeURIComponent(userId)}`
}

/** The official support channel uses MaziuM by default; an explicit opt-out
 * or a recent human takeover pauses automated answers. */
function supportAiEnabled(room: ChatRoom): boolean {
    if (room.supportAiOptedOutAt) return false
    if (room.supportHumanTakeoverAt &&
        Date.now() - new Date(room.supportHumanTakeoverAt).getTime() < 15 * 60_000) return false
    return true
}

// Common replies for the admin fielding support conversations — inserted
// into the input for a quick edit before sending, never sent unreviewed.
const ADMIN_QUICK_REPLIES = [
    { label: "On it", text: "Thanks for reaching out — we're looking into this now." },
    { label: "Need details", text: "Could you share the listing or order this is about?" },
    { label: "Resolved", text: "This has been resolved on our end — let us know if anything's still not right!" },
    { label: "Escalated", text: "We've escalated this internally and will follow up as soon as we hear back." },
    { label: "Sign-off", text: "Happy to help — anything else I can do for you?" },
]

/**
 * Real-time chat window component
 * Displays messages and handles sending new messages
 */
export function ChatWindow({ room, onBack }: ChatWindowProps) {
    const { sendMessage, onNewMessage, onTyping, onMessagesRead, onRoomUpdated, markAsRead, setActiveRoom, joinRoom, startTyping, stopTyping, refreshRooms, isConnected, onlineUserIds } = useChat()
    const { profile, user } = useAuth()
    const isAdminViewer = profile?.role === 'ADMIN'
    const otherUserOnline = room.otherUser ? onlineUserIds.has(room.otherUser.id) : false
    const [messages, setMessages] = React.useState<ChatMessage[]>([])
    const [newMessage, setNewMessage] = React.useState("")
    const [generatingSupportDraft, setGeneratingSupportDraft] = React.useState(false)
    const [supportDraftNotice, setSupportDraftNotice] = React.useState<string | null>(null)
    const [aiEnabled, setAiEnabled] = React.useState(supportAiEnabled(room))
    const [consentBusy, setConsentBusy] = React.useState(false)
    const [showAiOptions, setShowAiOptions] = React.useState(false)
    const [showAdminQuickReplies, setShowAdminQuickReplies] = React.useState(false)
    React.useEffect(() => setShowAdminQuickReplies(false), [room.id])
    const [consentError, setConsentError] = React.useState<string | null>(null)
    const [loading, setLoading] = React.useState(true)
    const [loadingOlder, setLoadingOlder] = React.useState(false)
    const [hasMore, setHasMore] = React.useState(false)
    const [historyCursor, setHistoryCursor] = React.useState<ChatHistoryCursor | null>(null)
    const [sending, setSending] = React.useState(false)
    const [uploadingAttachment, setUploadingAttachment] = React.useState(false)
    const [attachmentError, setAttachmentError] = React.useState<string | null>(null)
    const [isTyping, setIsTyping] = React.useState(false)
    const [showDisputeForm, setShowDisputeForm] = React.useState(false)
    const [disputeReason, setDisputeReason] = React.useState("")
    const [disputeActionError, setDisputeActionError] = React.useState<string | null>(null)
    const [openingDispute, setOpeningDispute] = React.useState(false)
    const [disputeOpened, setDisputeOpened] = React.useState(false)
    const [resolvingDispute, setResolvingDispute] = React.useState(false)
    const [resolvedLocally, setResolvedLocally] = React.useState(false)
    const [chatBlocked, setChatBlocked] = React.useState(Boolean(room.chatBlocked))
    const [blockedByMe, setBlockedByMe] = React.useState(Boolean(room.blockedByMe))
    const [showBlockPanel, setShowBlockPanel] = React.useState(false)
    const [blockReasonDraft, setBlockReasonDraft] = React.useState("")
    const [blockActionError, setBlockActionError] = React.useState<string | null>(null)
    const [blocking, setBlocking] = React.useState(false)
    const [reportTarget, setReportTarget] = React.useState<ChatMessage | null>(null)
    const [reportReason, setReportReason] = React.useState<ChatReportReason | "">("")
    const [reportDetails, setReportDetails] = React.useState("")
    const [reportActionError, setReportActionError] = React.useState<string | null>(null)
    const [reporting, setReporting] = React.useState(false)
    const [reportedMessageIds, setReportedMessageIds] = React.useState<Set<string>>(new Set())
    const [selectedAdminUserId, setSelectedAdminUserId] = React.useState<string | null>(null)
    const messagesContentRef = React.useRef<HTMLDivElement>(null)
    const messagesContainerRef = React.useRef<HTMLDivElement>(null)
    const scrollTracker = React.useRef(new ChatScrollTracker())
    const inputRef = React.useRef<HTMLInputElement>(null)
    const attachmentInputRef = React.useRef<HTMLInputElement>(null)
    const typingTimeoutRef = React.useRef<NodeJS.Timeout | null>(null)
    const typingActiveRef = React.useRef(false)

    const isDispute = room.context === 'DISPUTE'
    const canDraftSupport = isAdminViewer && room.context === 'SUPPORT' && !room.supportClosedAt
    const [automationStatus, setAutomationStatus] = React.useState<string | null>(null)
    React.useEffect(() => {
        if (!canDraftSupport) return
        let cancelled = false
        apiClient<any>('/ai/admin/support-automation-status').then(result => {
            const status = result?.data ?? result
            if (!cancelled) setAutomationStatus(status.enabled && status.botReady && status.dispatcherReady && status.audience === 'all'
                ? 'Automatic support dispatcher is running. Check the conversation for delivery of acknowledgements.'
                : 'Automatic support dispatcher is not ready; please reply manually.')
        }).catch(() => { if (!cancelled) setAutomationStatus('Automatic reply status could not be checked.') })
        return () => { cancelled = true }
    }, [canDraftSupport, room.id])

    React.useEffect(() => {
        setAiEnabled(supportAiEnabled(room))
        setConsentError(null)
    }, [room.id, room.supportAiOptedOutAt, room.supportHumanTakeoverAt])

    React.useEffect(() => {
        setShowAiOptions(false)
    }, [room.id])

    const updateAiEnabled = async (enabled: boolean) => {
        if (consentBusy) return
        setConsentBusy(true)
        setConsentError(null)
        try {
            await apiClient(`/chat/rooms/${encodeURIComponent(room.id)}/support-ai-consent`, {
                method: 'PATCH',
                body: JSON.stringify({ consent: enabled }),
            })
            setAiEnabled(enabled)
            setShowAiOptions(false)
            await refreshRooms()
        } catch (error: any) {
            setConsentError(error?.message || 'Could not save AI assistance preference.')
        } finally {
            setConsentBusy(false)
        }
    }
    const disputeResolved = resolvedLocally || room.disputeCase?.status === 'RESOLVED'
    const disputeAdminJoined = !!room.disputeCase?.joinedAdminId

    React.useEffect(() => {
        setActiveRoom(room.id)
        joinRoom(room.id)
        return () => setActiveRoom(null)
    }, [room.id, setActiveRoom, joinRoom])

    React.useEffect(() => {
        const unsubscribe = onRoomUpdated((updated) => {
            if (updated.id !== room.id) return
            setChatBlocked(Boolean(updated.chatBlocked))
            setBlockedByMe(Boolean(updated.blockedByMe))
            setBlockReasonDraft(updated.blockReason || "")
            if (updated.chatBlocked) {
                setShowBlockPanel(false)
            }
        })
        return unsubscribe
    }, [room.id, onRoomUpdated])

    React.useEffect(() => {
        setShowDisputeForm(false)
        setDisputeReason("")
        setDisputeActionError(null)
        setDisputeOpened(false)
        setResolvedLocally(room.disputeCase?.status === 'RESOLVED')
        setChatBlocked(Boolean(room.chatBlocked))
        setBlockedByMe(Boolean(room.blockedByMe))
        setShowBlockPanel(false)
        setBlockReasonDraft(room.blockReason || "")
        setBlockActionError(null)
        setReportTarget(null)
        setReportReason("")
        setReportDetails("")
        setReportActionError(null)
        setReportedMessageIds(new Set())
    }, [room.id, room.disputeCase?.status, room.chatBlocked, room.blockedByMe, room.blockReason])

    const openDispute = async () => {
        if (!room.canOpenDispute || openingDispute) return

        try {
            setOpeningDispute(true)
            setDisputeActionError(null)
            const result = await openVehicleDispute(room.id, disputeReason)
            setDisputeOpened(true)
            setShowDisputeForm(false)
            setDisputeReason("")
            await refreshRooms()
            if (!result.created) {
                setDisputeActionError("A dispute already exists for this transaction. Select the Dispute conversation from your message list.")
            }
        } catch (error: any) {
            if (error?.message !== "AUTH_REDIRECT") {
                setDisputeActionError(error?.message || "Could not open dispute")
            }
        } finally {
            setOpeningDispute(false)
        }
    }

    const resolveDispute = async () => {
        if (!room.disputeCase?.id || resolvingDispute || !isAdminViewer) return

        try {
            setResolvingDispute(true)
            setDisputeActionError(null)
            await resolveAdminDispute(room.disputeCase.id)
            setResolvedLocally(true)
            await refreshRooms()
        } catch (error: any) {
            if (error?.message !== "AUTH_REDIRECT") {
                setDisputeActionError(error?.message || "Could not resolve dispute")
            }
        } finally {
            setResolvingDispute(false)
        }
    }

    const blockConversation = async () => {
        if (blocking) return
        try {
            setBlocking(true)
            setBlockActionError(null)
            const updated = await blockChatRoom(room.id, blockReasonDraft)
            setChatBlocked(Boolean(updated.chatBlocked))
            setBlockedByMe(Boolean(updated.blockedByMe))
            setShowBlockPanel(false)
            setBlockReasonDraft(updated.blockReason || "")
            await refreshRooms()
        } catch (error: any) {
            if (error?.message !== "AUTH_REDIRECT") {
                setBlockActionError(error?.message || "Could not block this conversation")
            }
        } finally {
            setBlocking(false)
        }
    }

    const unblockConversation = async () => {
        if (blocking) return
        try {
            setBlocking(true)
            setBlockActionError(null)
            const updated = await unblockChatRoom(room.id)
            setChatBlocked(Boolean(updated.chatBlocked))
            setBlockedByMe(Boolean(updated.blockedByMe))
            setBlockReasonDraft("")
            setShowBlockPanel(false)
            await refreshRooms()
        } catch (error: any) {
            if (error?.message !== "AUTH_REDIRECT") {
                setBlockActionError(error?.message || "Could not unblock this conversation")
            }
        } finally {
            setBlocking(false)
        }
    }

    const openReport = (message: ChatMessage) => {
        setReportTarget(message)
        setReportReason("")
        setReportDetails("")
        setReportActionError(null)
    }

    const closeReport = () => {
        if (reporting) return
        setReportTarget(null)
        setReportReason("")
        setReportDetails("")
        setReportActionError(null)
    }

    const submitReport = async () => {
        if (!reportTarget || !reportReason || reporting) return
        try {
            setReporting(true)
            setReportActionError(null)
            await reportChatMessage(reportTarget.id, reportReason, reportDetails)
            setReportedMessageIds(prev => {
                const next = new Set(prev)
                next.add(reportTarget.id)
                return next
            })
            closeReport()
        } catch (error: any) {
            if (error?.message !== "AUTH_REDIRECT") {
                setReportActionError(error?.message || "Could not submit this report")
            }
        } finally {
            setReporting(false)
        }
    }

    // Fetch the newest page first. Older history is loaded with a stable
    // message cursor so incoming realtime messages cannot shift page offsets.
    React.useEffect(() => {
        setHistoryCursor(null)
        setHasMore(false)

        async function fetchMessages() {
            try {
                setLoading(true)
                const response = await getChatMessages(room.id)
                setMessages(response.data)
                setHasMore(Boolean(response.pagination.hasMore))
                setHistoryCursor(
                    response.pagination.nextCursor ??
                    (response.data[0]
                        ? { createdAt: response.data[0].createdAt, id: response.data[0].id }
                        : null)
                )
                // REST is authoritative on initial load and now broadcasts the
                // read receipt server-side. Clear the local badge without sending
                // a duplicate Socket.IO read event.
                await markMessagesAsRead(room.id)
                markAsRead(room.id, false)
            } catch (error) {
                console.error("Failed to fetch messages:", error)
            } finally {
                setLoading(false)
            }
        }
        fetchMessages()
    }, [room.id, markAsRead])

    // A persisted support answer can outlive a missed socket event or reconnect.
    // Recover the newest page while this conversation is visible; never replace
    // loaded history or optimistic sends, overlap requests, or update another room.
    React.useEffect(() => {
        if (room.context !== 'SUPPORT' || loading) return
        let cancelled = false
        let inFlight = false
        const recover = async () => {
            if (cancelled || inFlight || document.visibilityState === 'hidden') return
            inFlight = true
            try {
                const response = await getChatMessages(room.id)
                if (cancelled) return
                setMessages(previous => reconcileChatMessages(previous, response.data, room.id))
                if (response.data.some(message => message.senderId !== user?.id && !message.isRead)) {
                    await markMessagesAsRead(room.id)
                    if (!cancelled) markAsRead(room.id, false)
                }
            } catch {
                // Leave the visible conversation intact and retry on the next tick.
            } finally {
                inFlight = false
            }
        }
        const timer = window.setInterval(recover, 5000)
        window.addEventListener('focus', recover)
        window.addEventListener('online', recover)
        document.addEventListener('visibilitychange', recover)
        void recover()
        return () => {
            cancelled = true
            window.clearInterval(timer)
            window.removeEventListener('focus', recover)
            window.removeEventListener('online', recover)
            document.removeEventListener('visibilitychange', recover)
        }
    }, [room.id, room.context, loading, user?.id, isConnected, markAsRead])

    // Measure intent on scroll, before a long reply increases scrollHeight.
    // Own sends and new AI answers always reveal the latest message. History
    // prepends, polling duplicates and read receipts retain the reading position.
    React.useLayoutEffect(() => {
        const container = messagesContainerRef.current
        if (loading || !container) return
        if (scrollTracker.current.update(room.id, messages.at(-1), user?.id, room.context === 'SUPPORT')) {
            container.scrollTop = container.scrollHeight
        }
    }, [messages, loading, room.id, room.context, user?.id])

    // Images and viewport/composer resizing can change height after the commit.
    // Only move the chat scroller, never the surrounding dashboard/page.
    React.useEffect(() => {
        const container = messagesContainerRef.current
        const content = messagesContentRef.current
        if (loading || !container || !content) return
        const observer = new ResizeObserver(() => {
            if (scrollTracker.current.following) container.scrollTop = container.scrollHeight
        })
        observer.observe(content)
        observer.observe(container)
        return () => observer.disconnect()
    }, [loading, room.id])

    // Subscribe to new messages. Server IDs dedupe normal broadcasts while
    // clientMessageId replaces the exact optimistic/retrying bubble.
    React.useEffect(() => {
        const unsubscribe = onNewMessage((message) => {
            if (message.chatRoomId === room.id) {
                setMessages(prev => {
                    if (prev.some(m => m.id === message.id)) return prev

                    if (message.clientMessageId) {
                        const optimisticIndex = prev.findIndex(
                            m => m.clientMessageId === message.clientMessageId
                        )
                        if (optimisticIndex !== -1) {
                            const next = [...prev]
                            next[optimisticIndex] = message
                            return next
                        }
                    }

                    return [...prev, message]
                })
                if (message.senderId !== user?.id) {
                    markAsRead(room.id)
                }
            }
        })
        return unsubscribe
    }, [room.id, user?.id, onNewMessage, markAsRead])

    // Keep sender-side delivery ticks current when the other member reads.
    React.useEffect(() => {
        const unsubscribe = onMessagesRead((data) => {
            if (
                isDispute ||
                data.roomId !== room.id ||
                (!data.serviceReaderSide && data.readBy === user?.id)
            ) return

            setMessages(prev => prev.map(message =>
                (data.serviceReaderSide ? serviceReceiptReads(message, user?.id, room.serviceViewerSide, data.serviceReaderSide) : message.senderId === user?.id) && !message.isRead
                    ? { ...message, isRead: true }
                    : message
            ))
        })
        return unsubscribe
    }, [room.id, room.serviceViewerSide, user?.id, isDispute, onMessagesRead])

    // Subscribe to typing indicators
    React.useEffect(() => {
        const unsubscribe = onTyping((data) => {
            const fromOtherParticipant = data.serviceSide && room.serviceViewerSide ? data.serviceSide !== room.serviceViewerSide : isDispute
                ? data.userId !== user?.id
                : data.userId === room.otherUser?.id
            if (data.roomId === room.id && fromOtherParticipant) {
                setIsTyping(data.isTyping)
            }
        })
        return unsubscribe
    }, [room.id, room.otherUser?.id, room.serviceViewerSide, isDispute, user?.id, onTyping])

    const loadOlderMessages = async () => {
        if (!historyCursor || !hasMore || loadingOlder) return

        scrollTracker.current.following = false

        const container = messagesContainerRef.current
        const previousScrollHeight = container?.scrollHeight ?? 0
        const previousScrollTop = container?.scrollTop ?? 0

        try {
            setLoadingOlder(true)
            const response = await getChatMessages(room.id, 1, 50, historyCursor)
            setMessages(prev => {
                const existingIds = new Set(prev.map(message => message.id))
                const older = response.data.filter(message => !existingIds.has(message.id))
                return [...older, ...prev]
            })
            setHasMore(Boolean(response.pagination.hasMore))
            setHistoryCursor(
                response.pagination.nextCursor ??
                (response.data[0]
                    ? { createdAt: response.data[0].createdAt, id: response.data[0].id }
                    : null)
            )

            // Prepending history must not make the viewport jump away from the
            // message the user was reading.
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    if (!container) return
                    container.scrollTop =
                        container.scrollHeight - previousScrollHeight + previousScrollTop
                })
            })
        } catch (error) {
            console.error("Failed to load earlier messages:", error)
        } finally {
            setLoadingOlder(false)
        }
    }

    const insertQuickReply = (text: string) => {
        setNewMessage(prev => (prev.trim() ? `${prev.trim()} ${text}` : text))
        inputRef.current?.focus()
    }

    const deliverMessage = async (
        content: string,
        clientMessageId: string,
    ): Promise<ChatMessage> => {
        if (isConnected) {
            try {
                return await sendMessage(room.id, content, clientMessageId)
            } catch (error) {
                const code = (error as { code?: string })?.code
                if (code !== 'CHAT_ACK_TIMEOUT' && code !== 'SOCKET_UNAVAILABLE') {
                    throw error
                }
                // The server may have persisted the message even if the ack was
                // lost. HTTP retries with the same clientMessageId are safe.
            }
        }

        return sendChatMessage(room.id, content, clientMessageId)
    }

    const confirmLocalMessage = (
        clientMessageId: string,
        confirmed: ChatMessage,
    ) => {
        setMessages(prev => {
            const index = prev.findIndex(
                message =>
                    message.id === confirmed.id ||
                    message.clientMessageId === clientMessageId
            )
            if (index === -1) {
                return [...prev, confirmed]
            }

            const next = [...prev]
            next[index] = confirmed
            return next
        })
    }

    const stopLocalTyping = () => {
        if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current)
            typingTimeoutRef.current = null
        }
        if (typingActiveRef.current) {
            stopTyping(room.id)
            typingActiveRef.current = false
        }
    }

    const handleMessageInput = (value: string) => {
        setNewMessage(value)

        if (!isConnected || !value.trim()) {
            if (!value.trim()) stopLocalTyping()
            return
        }

        if (!typingActiveRef.current) {
            startTyping(room.id)
            typingActiveRef.current = true
        }

        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
        typingTimeoutRef.current = setTimeout(() => {
            stopTyping(room.id)
            typingActiveRef.current = false
            typingTimeoutRef.current = null
        }, 1500)
    }

    React.useEffect(() => {
        return () => {
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
            if (typingActiveRef.current) stopTyping(room.id)
            typingActiveRef.current = false
        }
    }, [room.id, stopTyping])

    const prepareSupportDraft = async () => {
        if (!canDraftSupport || generatingSupportDraft) return
        setGeneratingSupportDraft(true)
        setSupportDraftNotice(null)
        try {
            const response = await apiClient<{ success: boolean; data: {
                status: 'DRAFT' | 'HUMAN_REVIEW';
                text?: string;
                reason?: string;
                careful?: boolean;
            } }>(`/ai/admin/support-draft/${encodeURIComponent(room.id)}`, {
                method: 'POST',
            })
            if (response.data.status === 'DRAFT' && response.data.text) {
                // Explicit human review: insert into composer, never auto-send.
                setNewMessage(response.data.text)
                setSupportDraftNotice(response.data.careful
                    ? 'MaziuM draft added. This needs a human decision or careful review: check every fact before sending.'
                    : 'MaziuM draft added. Check facts and edit before sending.')
                inputRef.current?.focus()
            } else {
                setSupportDraftNotice(response.data.reason === 'CONVERSATION_CHANGED'
                    ? 'A new message arrived. Tap Suggest MaziuM reply again.'
                    : 'MaziuM could not prepare a reply this time. Please write one yourself.')
            }
        } catch (error: any) {
            setSupportDraftNotice(error?.message || 'Could not prepare a support draft.')
        } finally {
            setGeneratingSupportDraft(false)
        }
    }

    const handleSend = async () => {
        if (!newMessage.trim() || sending) return

        const content = newMessage.trim()
        setNewMessage("")
        const sent = await sendText(content)
        if (sent && room.context === 'SUPPORT') {
            // The backend distinguishes the first offer of help from a confirmed
            // handoff. Refresh its decision instead of guessing from user wording.
            await refreshRooms()
        }
    }

    const sendText = async (content: string): Promise<boolean> => {
        stopLocalTyping()
        const clientMessageId = crypto.randomUUID()
        const tempId = `temp-${clientMessageId}`
        const now = new Date().toISOString()

        const tempMsg: ChatMessage = {
            id: tempId,
            chatRoomId: room.id,
            senderId: 'optimistic',
            clientMessageId,
            content,
            isRead: false,
            createdAt: now,
            updatedAt: now,
            sender: {
                id: 'optimistic',
                firstName: 'Me',
                lastName: '',
                profileImage: null,
            },
            deliveryStatus: 'sending',
        }

        setNewMessage("")
        setSending(true)
        setMessages(prev => [...prev, tempMsg])

        try {
            const confirmed = await deliverMessage(content, clientMessageId)
            confirmLocalMessage(clientMessageId, confirmed)
            return true
        } catch (error) {
            console.error("Failed to send message:", error)
            setMessages(prev => prev.map(message =>
                message.clientMessageId === clientMessageId
                    ? { ...message, deliveryStatus: 'failed' }
                    : message
            ))
            return false
        } finally {
            setSending(false)
        }
    }

    const handleRetry = async (message: ChatMessage) => {
        if (!message.clientMessageId || message.deliveryStatus !== 'failed') return

        const clientMessageId = message.clientMessageId
        setMessages(prev => prev.map(item =>
            item.clientMessageId === clientMessageId
                ? { ...item, deliveryStatus: 'sending' }
                : item
        ))

        try {
            const confirmed = await deliverMessage(message.content, clientMessageId)
            confirmLocalMessage(clientMessageId, confirmed)
        } catch (error) {
            console.error("Failed to retry message:", error)
            setMessages(prev => prev.map(item =>
                item.clientMessageId === clientMessageId
                    ? { ...item, deliveryStatus: 'failed' }
                    : item
            ))
        }
    }

    const handlePhotoFile = async (file?: File) => {
        if (!file || uploadingAttachment) return

        const allowed = ['image/jpeg', 'image/png', 'image/webp']
        if (!allowed.includes(file.type)) {
            setAttachmentError('Only JPEG, PNG or WebP photos can be sent.')
            return
        }
        if (file.size < 1 || file.size > 10 * 1024 * 1024) {
            setAttachmentError('Photos must be 10 MB or smaller.')
            return
        }

        const caption = newMessage.trim()
        const clientMessageId = crypto.randomUUID()

        try {
            setUploadingAttachment(true)
            setAttachmentError(null)

            const ticket = await createChatAttachmentUpload(room.id, file)
            const { error } = await supabase.storage
                .from(ticket.bucket)
                .uploadToSignedUrl(ticket.path, ticket.token, file, {
                    contentType: file.type,
                })

            if (error) throw error

            const confirmed = await sendChatAttachment(room.id, {
                path: ticket.path,
                name: file.name,
                mime: file.type,
                size: file.size,
                caption: caption || undefined,
                clientMessageId,
            })

            if (caption) setNewMessage("")
            confirmLocalMessage(clientMessageId, confirmed)
        } catch (error: any) {
            console.error('Failed to send photo:', error)
            setAttachmentError(error?.message || 'Photo could not be sent.')
        } finally {
            setUploadingAttachment(false)
            if (attachmentInputRef.current) attachmentInputRef.current.value = ''
        }
    }

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault()
            handleSend()
        }
    }

    const formatTime = (date: string) => {
        return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }

    const formatDate = (date: string) => {
        const d = new Date(date)
        const today = new Date()
        if (d.toDateString() === today.toDateString()) return "Today"
        const yesterday = new Date(today)
        yesterday.setDate(yesterday.getDate() - 1)
        if (d.toDateString() === yesterday.toDateString()) return "Yesterday"
        return d.toLocaleDateString()
    }

    // Group messages by date
    const groupedMessages = React.useMemo(() => {
        const groups: { date: string; messages: ChatMessage[] }[] = []
        let currentDate = ""

        messages.forEach(msg => {
            const date = formatDate(msg.createdAt)
            if (date !== currentDate) {
                currentDate = date
                groups.push({ date, messages: [msg] })
            } else {
                groups[groups.length - 1].messages.push(msg)
            }
        })

        return groups
    }, [messages])

    return (
        <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] lg:rounded-none lg:border-0">
            {/* Header */}
            <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border-default)] px-3 py-2.5 lg:px-5">
                {onBack && (
                    <button onClick={onBack} className="shrink-0 text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] lg:hidden">
                        <ArrowLeft size={20} />
                    </button>
                )}
                <div className="relative shrink-0">
                    {isSupportUser(room.otherUser) ? (
                        <div className="w-10 h-10 rounded-full flex items-center justify-center overflow-hidden relative bg-[var(--bg-card)] ring-1 ring-primary/30">
                            <Image src="/assets/images/logo.webp" alt="" fill sizes="40px" className="object-contain p-2" />
                        </div>
                    ) : isAdminViewer ? (
                        <button
                            type="button"
                            onClick={() => setSelectedAdminUserId(room.otherUser.id)}
                            aria-label={`Open ${getChatRoomDisplayName(room)} user details`}
                            className="block w-10 h-10 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            title="Open user details"
                        >
                            <div className="w-10 h-10 rounded-full flex items-center justify-center overflow-hidden relative bg-[var(--bg-card)] transition-opacity hover:opacity-85">
                                {room.otherUser?.profileImage ? (
                                    <Image src={room.otherUser.profileImage} alt="" fill sizes="40px" className="object-cover" />
                                ) : (
                                    <User size={20} className="text-[var(--text-muted)]" />
                                )}
                            </div>
                        </button>
                    ) : (
                        <Link
                            href={profileHref(room.otherUser.id)}
                            aria-label={`View ${getChatRoomDisplayName(room)} profile`}
                            className="block w-10 h-10 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            title="View profile"
                        >
                            <div className="w-10 h-10 rounded-full flex items-center justify-center overflow-hidden relative bg-[var(--bg-card)] transition-opacity hover:opacity-85">
                                {room.otherUser?.profileImage ? (
                                    <Image src={room.otherUser.profileImage} alt="" fill sizes="40px" className="object-cover" />
                                ) : (
                                    <User size={20} className="text-[var(--text-muted)]" />
                                )}
                            </div>
                        </Link>
                    )}
                    {isSupportUser(room.otherUser) && (
                        <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-primary ring-2 ring-[var(--bg-input)] flex items-center justify-center">
                            <Check size={8} strokeWidth={3.5} className="text-white" />
                        </span>
                    )}
                </div>
                <div className="flex-1 min-w-0">
                    {isSupportUser(room.otherUser) ? (
                        <h3 className="font-bold truncate">{getChatRoomDisplayName(room)}</h3>
                    ) : isAdminViewer ? (
                        <button
                            type="button"
                            onClick={() => setSelectedAdminUserId(room.otherUser.id)}
                            className="inline-block max-w-full text-left font-bold hover:text-primary hover:underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                            title="Open user details"
                        >
                            <span className="block truncate">{getChatRoomDisplayName(room)}</span>
                        </button>
                    ) : (
                        <Link
                            href={profileHref(room.otherUser.id)}
                            className="inline-block max-w-full font-bold hover:text-primary hover:underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                            title="View profile"
                        >
                            <span className="block truncate">{getChatRoomDisplayName(room)}</span>
                        </Link>
                    )}
                    {room.listing ? (
                        <p className="text-xs text-[var(--text-muted)] truncate">
                            Re: {room.listing.title}
                        </p>
                    ) : room.context === 'SERVICE_JOB' && room.serviceJob ? (
                        <p className="text-xs text-[var(--text-muted)] truncate">
                            Job: {room.serviceJob.title}
                        </p>
                    ) : room.context === 'SUPPORT' && !isAdminViewer ? (
                        <p className="text-xs text-[var(--text-muted)] truncate">
                            {!aiEnabled && room.supportHumanTakeoverAt
                                ? 'Human support requested'
                                : aiEnabled ? 'MaziuM AI' : 'MaziuM AI paused'}
                        </p>
                    ) : (
                        <div className="flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${otherUserOnline ? 'bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.8)]' : 'bg-[var(--text-muted)]'}`} />
                            <span className={`text-xs ${otherUserOnline ? 'text-emerald-400' : 'text-[var(--text-muted)]'}`}>
                                {otherUserOnline ? 'Online' : 'Offline'}
                            </span>
                        </div>
                    )}
                </div>
                {!isAdminViewer && room.context === 'SUPPORT' && !room.supportClosedAt && (
                    <div className="relative shrink-0">
                        <button
                            type="button"
                            aria-label="MaziuM support menu"
                            aria-expanded={showAiOptions}
                            aria-haspopup="menu"
                            onClick={() => setShowAiOptions(open => !open)}
                            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-card)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                        >
                            <MoreHorizontal size={20} aria-hidden="true" />
                        </button>
                        {showAiOptions && (
                            <div role="menu" aria-label="MaziuM support settings"
                                className="absolute right-0 top-full z-40 mt-1 w-44 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-1.5 text-sm shadow-xl">
                                <button type="button" role="menuitem"
                                    onClick={() => void updateAiEnabled(!aiEnabled)}
                                    disabled={consentBusy}
                                    className="block w-full rounded-lg px-3 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-input)] disabled:opacity-50">
                                    {consentBusy ? 'Saving…' : aiEnabled ? 'Pause AI replies' : 'Resume AI replies'}
                                </button>
                                <Link role="menuitem" href="/privacy-policy"
                                    onClick={() => setShowAiOptions(false)}
                                    className="block rounded-lg px-3 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-input)]">
                                    Privacy information
                                </Link>
                                {consentError && <p role="alert" className="px-3 py-1 text-xs text-red-500">{consentError}</p>}
                            </div>
                        )}
                    </div>
                )}
                {/* My own connection state — only worth surfacing when it's degraded */}
                {!isConnected && (
                    <span className="text-xs text-yellow-500 flex items-center gap-1.5 shrink-0" title="Reconnecting — messages will send once you're back online">
                        <span className="w-1.5 h-1.5 rounded-full bg-yellow-500 animate-pulse" />
                        Reconnecting
                    </span>
                )}
                {!isAdminViewer &&
                    (room.context === 'RETAIL' || room.context === 'AUCTION') && (
                        <>
                            {chatBlocked && !blockedByMe ? (
                                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-red-500/25 bg-red-500/10 px-2.5 py-1.5 text-[10px] font-black text-red-400">
                                    <Ban size={12} /> Messaging blocked
                                </span>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (blockedByMe) {
                                            void unblockConversation()
                                        } else {
                                            setShowBlockPanel(true)
                                            setBlockActionError(null)
                                        }
                                    }}
                                    disabled={blocking}
                                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-black transition-colors disabled:opacity-50 ${blockedByMe
                                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                                        : 'border-red-500/25 bg-red-500/10 text-red-400'
                                    }`}
                                    title={blockedByMe ? "Unblock this conversation" : "Block this conversation"}
                                >
                                    {blocking ? <Loader2 size={13} className="animate-spin" /> : <Ban size={13} />}
                                    {blockedByMe ? "Unblock" : "Block"}
                                </button>
                            )}
                        </>
                    )}
            </div>

            {(isDispute || room.canOpenDispute || room.sourceDispute || disputeOpened) && (
                <div className="border-b border-[var(--border-default)] bg-[var(--bg-card)] px-4 py-3">
                    {isDispute ? (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-black uppercase ${disputeResolved
                                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                                        : "border-amber-500/30 bg-amber-500/10 text-amber-400"
                                    }`}>
                                        <ShieldAlert size={11} />
                                        {disputeResolved ? "Resolved dispute" : "Open dispute"}
                                    </span>
                                    <span className="text-xs text-[var(--text-muted)]">
                                        {disputeAdminJoined ? "CarMazium has joined this case" : "Awaiting CarMazium review"}
                                    </span>
                                </div>
                                {isAdminViewer && room.disputeCase?.buyer && room.disputeCase?.seller && (
                                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                                        Buyer:{' '}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedAdminUserId(room.disputeCase!.buyer!.id)}
                                            className="font-semibold text-[var(--text-secondary)] hover:text-primary hover:underline underline-offset-2"
                                        >
                                            {getChatDisplayName(room.disputeCase.buyer)}
                                        </button>
                                        {' '}· Seller:{' '}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedAdminUserId(room.disputeCase!.seller!.id)}
                                            className="font-semibold text-[var(--text-secondary)] hover:text-primary hover:underline underline-offset-2"
                                        >
                                            {getChatDisplayName(room.disputeCase.seller)}
                                        </button>
                                    </p>
                                )}
                                {room.disputeCase?.reason && (
                                    <p className="mt-2 line-clamp-2 text-xs text-[var(--text-secondary)]">
                                        Reason: {room.disputeCase.reason}
                                    </p>
                                )}
                            </div>

                            {isAdminViewer &&
                                !disputeResolved &&
                                room.disputeCase?.joinedAdminId === user?.id && (
                                    <button
                                        type="button"
                                        onClick={resolveDispute}
                                        disabled={resolvingDispute}
                                        className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-black text-emerald-400 disabled:opacity-50"
                                    >
                                        {resolvingDispute ? (
                                            <Loader2 size={14} className="animate-spin" />
                                        ) : (
                                            <CheckCircle2 size={14} />
                                        )}
                                        Resolve dispute
                                    </button>
                                )}
                        </div>
                    ) : room.sourceDispute || disputeOpened ? (
                        <div className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                            <ShieldAlert size={16} className="shrink-0 text-amber-400" />
                            A separate dispute conversation exists for this transaction. Select the Dispute conversation from your message list.
                        </div>
                    ) : room.canOpenDispute ? (
                        <div>
                            {!showDisputeForm ? (
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                        <p className="text-sm font-bold text-[var(--text-primary)]">Need CarMazium to review this transaction?</p>
                                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                                            Opening a dispute creates a separate buyer, seller and CarMazium case. Your private vehicle chat remains private.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setShowDisputeForm(true)}
                                        className="inline-flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-black text-amber-400"
                                    >
                                        <ShieldAlert size={14} />
                                        Open dispute
                                    </button>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    <textarea
                                        value={disputeReason}
                                        onChange={(event) => setDisputeReason(event.target.value)}
                                        maxLength={1000}
                                        rows={3}
                                        placeholder="Briefly explain what CarMazium needs to review (optional)"
                                        className="w-full resize-y rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                                    />
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-[11px] text-[var(--text-muted)]">{disputeReason.length}/1000</span>
                                        <div className="flex gap-2">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowDisputeForm(false)
                                                    setDisputeReason("")
                                                }}
                                                disabled={openingDispute}
                                                className="rounded-xl border border-[var(--border-default)] px-3 py-2 text-xs font-bold"
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                type="button"
                                                onClick={openDispute}
                                                disabled={openingDispute}
                                                className="inline-flex items-center gap-2 rounded-xl bg-primary px-3 py-2 text-xs font-black text-white disabled:opacity-50"
                                            >
                                                {openingDispute ? <Loader2 size={14} className="animate-spin" /> : <ShieldAlert size={14} />}
                                                {openingDispute ? "Opening…" : "Create dispute case"}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : null}

                    {disputeActionError && (
                        <p className="mt-2 text-xs text-red-400">{disputeActionError}</p>
                    )}
                </div>
            )}

            {/* Messages */}
            <div ref={messagesContainerRef} data-testid="chat-message-scroll" onScroll={(event) => {
                const container = event.currentTarget
                scrollTracker.current.onScroll(container.scrollTop, container.scrollHeight, container.clientHeight)
            }} className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain p-3 sm:p-4 lg:p-5">
              <div ref={messagesContentRef} className="space-y-4">
                {loading ? (
                    <div className="flex justify-center py-8">
                        <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    </div>
                ) : messages.length === 0 ? (
                    <div className="text-center text-[var(--text-muted)] py-8">
                        <MessageSquare className="w-12 h-12 mx-auto mb-3 opacity-40" strokeWidth={1.5} />
                        <p className="font-semibold text-[var(--text-secondary)]">
                            {isSupportUser(room.otherUser) ? (aiEnabled ? "Hi, I'm MaziuM. How can I help?" : 'How can we help?') : 'No messages yet'}
                        </p>
                        <p className="text-sm mt-0.5 max-w-xs mx-auto">
                            {isSupportUser(room.otherUser) ? '' : 'Send a message to start the conversation'}
                        </p>
                    </div>
                ) : (
                    <>
                        {hasMore && (
                            <div className="flex justify-center pb-2">
                                <button
                                    type="button"
                                    onClick={loadOlderMessages}
                                    disabled={loadingOlder}
                                    className="rounded-full border border-[var(--border-default)] bg-[var(--bg-card)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-60"
                                >
                                    {loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}
                                </button>
                            </div>
                        )}
                        {groupedMessages.map((group, gi) => (
                        <div key={gi}>
                            <div className="flex justify-center my-4">
                                <span className="text-xs text-[var(--text-muted)] bg-[var(--bg-card)] px-3 py-1 rounded-full">
                                    {group.date}
                                </span>
                            </div>
                            {group.messages.map((msg) => {
                                const disputeEvent = isDispute
                                    ? parseDisputeEventContent(msg.content)
                                    : null

                                if (disputeEvent) {
                                    return (
                                        <div key={msg.id} className="my-3 flex justify-center">
                                            <div className="max-w-[90%] rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-center">
                                                <p className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-400">
                                                    <ShieldAlert size={13} />
                                                    {disputeEventLabel(disputeEvent)}
                                                </p>
                                                <p className="mt-1 text-[10px] text-[var(--text-muted)]">{formatTime(msg.createdAt)}</p>
                                            </div>
                                        </div>
                                    )
                                }

                                const isOwn = !!msg.deliveryStatus || msg.senderId === user?.id
                                const appearance = chatMessageAppearance(msg, isAdminViewer)
                                // The media envelope is an internal admin format. A normal
                                // member typing the same prefix must never make arbitrary
                                // text render as trusted CarMazium media.
                                const trustedAdminSide = isAdminViewer
                                    ? isOwn
                                    : isSupportUser(room.otherUser) && !isOwn
                                const parsed = trustedAdminSide
                                    ? parseChatMessageContent(msg.content)
                                    : { text: msg.content, media: null }
                                return (
                                    <div
                                        key={msg.id}
                                        className={`flex ${isOwn ? 'justify-end' : 'justify-start'} mb-2`}
                                    >
                                        <div
                                            data-message-author={appearance.kind}
                                            className={`max-w-[88%] sm:max-w-[78%] lg:max-w-[min(78%,860px)] px-3 py-2.5 rounded-2xl shadow-sm ${appearance.bubble} ${isOwn ? 'rounded-br-sm' : 'rounded-bl-sm'} ${msg.deliveryStatus === 'failed' ? 'ring-2 ring-red-400/70' : ''}`}
                                        >
                                            {msg.aiGenerated && room.context === 'SUPPORT' && (
                                                <p className="mb-1 text-[10px] font-bold" aria-label="Automated support message">
                                                    MaziuM · Automated response
                                                </p>
                                            )}
                                            {appearance.kind === 'admin' && room.context === 'SUPPORT' && (
                                                <p className="mb-1 text-[10px] font-bold">CarMazium · Support team</p>
                                            )}
                                            {!isOwn && isDispute && msg.sender && (
                                                isSupportUser(msg.sender) ? (
                                                    <p className="mb-1 px-1 text-[10px] font-bold text-[var(--text-muted)]">
                                                        {getChatDisplayName(msg.sender)}
                                                    </p>
                                                ) : isAdminViewer ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedAdminUserId(msg.sender.id)}
                                                        className="mb-1 inline-block px-1 text-left text-[10px] font-bold text-[var(--text-secondary)] hover:text-primary hover:underline underline-offset-2"
                                                        title="Open user details"
                                                    >
                                                        {getChatDisplayName(msg.sender)}
                                                    </button>
                                                ) : (
                                                    <Link
                                                        href={profileHref(msg.sender.id)}
                                                        className="mb-1 inline-block px-1 text-[10px] font-bold text-[var(--text-secondary)] hover:text-primary hover:underline underline-offset-2"
                                                        title="View profile"
                                                    >
                                                        {getChatDisplayName(msg.sender)}
                                                    </Link>
                                                )
                                            )}
                                            {msg.attachmentPath && (
                                                <div className="mb-2 overflow-hidden rounded-xl bg-black/10">
                                                    {msg.attachmentUrl ? (
                                                        // eslint-disable-next-line @next/next/no-img-element
                                                        <img
                                                            src={msg.attachmentUrl}
                                                            alt={msg.attachmentName || 'Private chat photo'}
                                                            className="block max-h-[420px] w-auto max-w-full object-contain"
                                                            loading="lazy"
                                                        />
                                                    ) : (
                                                        <div className="px-4 py-8 text-center text-xs opacity-75">
                                                            Private photo unavailable. Reopen the conversation to refresh access.
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            {parsed.media && (
                                                <div className="mb-2 overflow-hidden rounded-xl bg-black/10">
                                                    {parsed.media.kind === 'IMAGE' ? (
                                                        // eslint-disable-next-line @next/next/no-img-element
                                                        <img
                                                            src={parsed.media.url}
                                                            alt={parsed.media.name || 'Photo from CarMazium'}
                                                            className="block max-h-[420px] w-auto max-w-full object-contain"
                                                            loading="lazy"
                                                        />
                                                    ) : (
                                                        <video
                                                            src={parsed.media.url}
                                                            controls
                                                            preload="metadata"
                                                            playsInline
                                                            className="block max-h-[420px] w-full bg-black"
                                                        />
                                                    )}
                                                </div>
                                            )}
                                            {parsed.text && msg.aiGenerated && room.context === 'SUPPORT' ? (
                                                <div className="text-sm break-words [overflow-wrap:anywhere] px-1 lg:text-[15px] lg:leading-[1.55] [&_p]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:my-1">
                                                    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]}
                                                        allowedElements={['p', 'strong', 'em', 'ol', 'ul', 'li', 'br', 'a', 'code']}
                                                        unwrapDisallowed
                                                        components={{ a: ({ href, children }) => <a href={href} className="font-medium underline underline-offset-2">{children}</a> }}>
                                                        {parsed.text}
                                                    </ReactMarkdown>
                                                </div>
                                            ) : parsed.text && (
                                                <p className="text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere] px-1 lg:text-[15px] lg:leading-[1.55]">{parsed.text}</p>
                                            )}
                                            <div className="flex items-center gap-1.5 text-[10px] mt-1 px-1 text-inherit">
                                                <span>{formatTime(msg.createdAt)}</span>
                                                {isOwn && msg.deliveryStatus === 'sending' && (
                                                    <span>Sending…</span>
                                                )}
                                                {isOwn && msg.deliveryStatus === 'failed' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRetry(msg)}
                                                        className="font-semibold text-inherit underline underline-offset-2"
                                                    >
                                                        Not sent · Retry
                                                    </button>
                                                )}
                                                {isOwn && !isDispute && !msg.deliveryStatus && (
                                                    <svg width="13" height="9" viewBox="0 0 16 11" fill="none" className={msg.isRead ? 'text-current' : 'text-current opacity-75'}>
                                                        <path d="M1 5.5L4.5 9L11 1.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                                                        <path d="M5.5 5.5L9 9L15.5 1.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                                                    </svg>
                                                )}
                                                {!isOwn &&
                                                    !isAdminViewer &&
                                                    room.context !== 'SUPPORT' &&
                                                    msg.sender?.role !== 'ADMIN' && (
                                                        reportedMessageIds.has(msg.id) ? (
                                                            <span className="font-semibold text-emerald-400">Reported</span>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => openReport(msg)}
                                                                className="font-semibold underline underline-offset-2 hover:text-red-400"
                                                            >
                                                                Report
                                                            </button>
                                                        )
                                                    )}
                                            </div>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                        ))}
                    </>
                )}

                {isTyping && (
                    <div className="flex justify-start">
                        <div className="bg-[var(--bg-card)] text-[var(--text-muted)] px-4 py-2 rounded-2xl rounded-bl-sm">
                            <span className="flex gap-1">
                                <span className="animate-bounce">.</span>
                                <span className="animate-bounce" style={{ animationDelay: '0.1s' }}>.</span>
                                <span className="animate-bounce" style={{ animationDelay: '0.2s' }}>.</span>
                            </span>
                        </div>
                    </div>
                )}

              </div>
            </div>

            {/* Input */}
            <div className="relative z-20 shrink-0 border-t border-[var(--border-default)] bg-[var(--bg-card)]">
                {chatBlocked ? (
                    <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-4 text-center text-sm text-[var(--text-muted)]">
                        <Ban size={16} className="text-red-400" />
                        <span>
                            {blockedByMe
                                ? "You blocked this conversation. Messaging is paused, but the transcript remains available."
                                : "Messaging is unavailable in this conversation. The transcript remains available."}
                        </span>
                        {blockedByMe && (
                            <button
                                type="button"
                                onClick={() => void unblockConversation()}
                                disabled={blocking}
                                className={buttonVariants({ variant: "outline", size: "sm", className: "shrink-0" })}
                            >
                                Unblock
                            </button>
                        )}
                    </div>
                ) : isDispute && disputeResolved ? (
                    <div className="flex items-center justify-center gap-2 px-4 py-4 text-sm text-[var(--text-muted)]">
                        <CheckCircle2 size={16} className="text-emerald-400" />
                        This dispute is resolved. The transcript is read-only.
                    </div>
                ) : (
                <>
                {isAdminViewer && (
                    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-default)] px-3 py-1.5 lg:px-4">
                        <button type="button" onClick={() => setShowAdminQuickReplies(open => !open)}
                            aria-expanded={showAdminQuickReplies} aria-controls={showAdminQuickReplies ? "admin-chat-quick-replies" : undefined}
                            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)]">
                            <Zap size={13} aria-hidden="true" /> Quick replies {showAdminQuickReplies ? "−" : "+"}
                        </button>
                        {canDraftSupport && (
                            <button type="button" onClick={() => void prepareSupportDraft()}
                                disabled={generatingSupportDraft || sending}
                                className="rounded-md px-2 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
                                title="Review the suggested draft before sending">
                                {generatingSupportDraft ? "Preparing MaziuM draft…" : "Suggest MaziuM reply"}
                            </button>
                        )}
                        {canDraftSupport && automationStatus && (
                            <span role="status" title={automationStatus} className="ml-auto hidden max-w-[260px] truncate text-[11px] text-[var(--text-muted)] xl:block">
                                {automationStatus.includes("is running") ? "MaziuM automation active" : automationStatus}
                            </span>
                        )}
                    </div>
                )}
                {isAdminViewer && showAdminQuickReplies && (
                    <div id="admin-chat-quick-replies" className="flex shrink-0 gap-1.5 overflow-x-auto px-3 py-2 [scrollbar-width:thin] lg:px-4">
                        {ADMIN_QUICK_REPLIES.map(qr => (
                            <button key={qr.label} type="button" onClick={() => { insertQuickReply(qr.text); setShowAdminQuickReplies(false) }}
                                className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:border-primary/40 hover:text-primary">
                                {qr.label}
                            </button>
                        ))}
                    </div>
                )}
                {supportDraftNotice && canDraftSupport && (
                    <div role="status" className="px-4 pt-2 text-xs text-[var(--text-muted)]">{supportDraftNotice}</div>
                )}
                {attachmentError && (
                    <div className="px-4 pt-3 text-xs text-red-400">{attachmentError}</div>
                )}
                <div className="flex shrink-0 items-end gap-2 px-3 py-2.5 sm:px-4 sm:py-3">
                    <input
                        ref={attachmentInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(event) => handlePhotoFile(event.target.files?.[0])}
                    />
                    <Button
                        type="button"
                        onClick={() => attachmentInputRef.current?.click()}
                        disabled={sending || uploadingAttachment}
                        shape="pill"
                        size="icon"
                        className="h-[46px] w-[46px] shrink-0"
                        title="Send photo"
                    >
                        {uploadingAttachment ? (
                            <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                            <Paperclip className="h-4 w-4" />
                        )}
                    </Button>
                    <input
                        ref={inputRef}
                        type="text"
                        value={newMessage}
                        onChange={(e) => handleMessageInput(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder={room.context === 'SUPPORT' ? "Ask MaziuM or request a person..." : "Type a message..."}
                        className="min-w-0 flex-1 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl px-4 py-3 text-base placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-primary/50"
                        disabled={sending || uploadingAttachment}
                    />
                    <Button
                        onClick={handleSend}
                        disabled={!newMessage.trim() || sending || uploadingAttachment}
                        shape="pill"
                        size="icon"
                        className="h-[46px] w-[46px] shrink-0"
                        title="Send"
                    >
                        {sending ? (
                            <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                            <Send className="h-4 w-4" />
                        )}
                    </Button>
                </div>
                </>
                )}
            </div>

            {showBlockPanel && !chatBlocked && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
                    <div className="w-full max-w-md rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 shadow-2xl">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h4 className="text-lg font-black text-[var(--text-primary)]">Block this conversation?</h4>
                                <p className="mt-1 text-sm text-[var(--text-muted)]">
                                    Messaging will stop for both sides. Existing messages stay as evidence, and any eligible dispute route remains available.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowBlockPanel(false)}
                                disabled={blocking}
                                className="rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                title="Close"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <textarea
                            value={blockReasonDraft}
                            onChange={(event) => setBlockReasonDraft(event.target.value)}
                            maxLength={500}
                            rows={3}
                            placeholder="Optional private reason for your own record"
                            className="mt-4 w-full resize-y rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                        />
                        {blockActionError && (
                            <p className="mt-2 text-xs text-red-400">{blockActionError}</p>
                        )}
                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setShowBlockPanel(false)}
                                disabled={blocking}
                                className="rounded-xl border border-[var(--border-default)] px-4 py-2 text-sm font-bold"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => void blockConversation()}
                                disabled={blocking}
                                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-black text-white disabled:opacity-50"
                            >
                                {blocking ? <Loader2 size={15} className="animate-spin" /> : <Ban size={15} />}
                                Block messaging
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {reportTarget && (
                <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
                    <div className="w-full max-w-lg rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 shadow-2xl">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <div className="mb-1 flex items-center gap-2 text-xs font-black uppercase tracking-wide text-red-400">
                                    <Flag size={13} /> Report message
                                </div>
                                <h4 className="text-lg font-black text-[var(--text-primary)]">Send this message to CarMazium moderation</h4>
                                <p className="mt-1 text-sm text-[var(--text-muted)]">
                                    Only this reported message and its attachment will be shared with moderators, not the surrounding private conversation.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={closeReport}
                                disabled={reporting}
                                className="rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                title="Close"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="mt-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3">
                            <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">
                                {reportTarget.content || (reportTarget.attachmentPath ? "Photo message" : "Empty message")}
                            </p>
                            {reportTarget.attachmentPath && (
                                <p className="mt-2 text-xs font-bold text-[var(--text-muted)]">
                                    Attachment: {reportTarget.attachmentName || "Private photo"}
                                </p>
                            )}
                        </div>

                        <label className="mt-4 block text-xs font-black uppercase tracking-wide text-[var(--text-muted)]">
                            Reason
                            <select
                                value={reportReason}
                                onChange={(event) => setReportReason(event.target.value as ChatReportReason | "")}
                                className="mt-1 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2.5 text-sm font-normal normal-case tracking-normal text-[var(--text-primary)]"
                            >
                                <option value="">Choose a reason</option>
                                <option value="HARASSMENT">Harassment</option>
                                <option value="SCAM_FRAUD">Scam or fraud</option>
                                <option value="SPAM">Spam</option>
                                <option value="INAPPROPRIATE_CONTENT">Inappropriate content</option>
                                <option value="OTHER">Other</option>
                            </select>
                        </label>

                        <label className="mt-3 block text-xs font-black uppercase tracking-wide text-[var(--text-muted)]">
                            Details (optional)
                            <textarea
                                value={reportDetails}
                                onChange={(event) => setReportDetails(event.target.value)}
                                maxLength={1000}
                                rows={3}
                                placeholder="Add any useful context for the moderator"
                                className="mt-1 w-full resize-y rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2 text-sm font-normal normal-case tracking-normal text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-primary/30"
                            />
                        </label>

                        {reportActionError && (
                            <p className="mt-2 text-xs text-red-400">{reportActionError}</p>
                        )}

                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={closeReport}
                                disabled={reporting}
                                className="rounded-xl border border-[var(--border-default)] px-4 py-2 text-sm font-bold"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => void submitReport()}
                                disabled={!reportReason || reporting}
                                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-black text-white disabled:opacity-50"
                            >
                                {reporting ? <Loader2 size={15} className="animate-spin" /> : <Flag size={15} />}
                                Submit report
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {isAdminViewer && (
                <UserDetailModal
                    userId={selectedAdminUserId}
                    onClose={() => setSelectedAdminUserId(null)}
                    conversationListing={room.listing}
                    conversationContext={room.context}
                />
            )}
        </div>
    )
}
