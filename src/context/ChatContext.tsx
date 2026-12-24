"use client"

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { readWorkspaceSelection, workspaceRequestHeader } from '@/lib/dashboardWorkspace'
import { createChatSocketScope, confirmChatWorkspace } from '@/lib/chatSocketScope'
import { io, Socket } from 'socket.io-client'
import { useAuth } from './AuthContext'
import {
    getChatRoomsPage,
    getUnreadCount,
    getAccessToken,
    type ChatRoom,
    type ChatRoomCursor,
    type ChatMessage,
    getWebSocketUrl
} from '@/lib/chatApi'


// ============================================================================
// TYPES
// ============================================================================

interface ChatContextType {
    // State
    rooms: ChatRoom[]
    unreadCount: number
    unreadStatus: "loading" | "ready" | "error"
    isConnected: boolean
    isLoading: boolean
    hasMoreRooms: boolean
    isLoadingMoreRooms: boolean
    /** User IDs of conversation partners who currently have a live connection. */
    onlineUserIds: Set<string>

    // Actions
    refreshRooms: () => Promise<void>
    loadMoreRooms: () => Promise<void>
    refreshUnreadCount: () => Promise<void>
    sendMessage: (roomId: string, content: string, clientMessageId: string) => Promise<ChatMessage>
    startTyping: (roomId: string) => void
    stopTyping: (roomId: string) => void
    joinRoom: (roomId: string) => void
    markAsRead: (roomId: string, notifyServer?: boolean) => void
    setActiveRoom: (roomId: string | null) => void
    upsertRoom: (room: ChatRoom) => void

    // Event subscriptions
    onNewMessage: (callback: (message: ChatMessage) => void) => () => void
    onTyping: (callback: (data: { roomId: string; userId: string; isTyping: boolean; serviceSide?: 'customer' | 'provider' }) => void) => () => void
    onMessagesRead: (callback: (data: { roomId: string; readBy: string; serviceReaderSide?: 'customer' | 'provider' }) => void) => () => void
    onRoomUpdated: (callback: (room: ChatRoom) => void) => () => void
}

type ChatSendAck =
    | { ok: true; message: ChatMessage; duplicate: boolean }
    | { ok: false; error: { code: string; message: string } }

function chatSendError(code: string, message: string): Error & { code: string } {
    const error = new Error(message) as Error & { code: string }
    error.code = code
    return error
}

const ChatContext = createContext<ChatContextType | undefined>(undefined)

// ============================================================================
// PROVIDER
// ============================================================================

export function ChatProvider({ children }: { children: React.ReactNode }) {
    const { user, profile, loading: authLoading } = useAuth()
    const pathname = usePathname()
    const selection = readWorkspaceSelection()
    const scopeKey = /^\/dashboard\/(user|buyer|seller)(\/|$)/.test(pathname || '') ? 'personal'
        : selection?.userId === user?.id ? selection?.id || '' : ''
    const scopeIdentity = (user?.id || '') + ':' + scopeKey
    const currentScope = useRef(scopeIdentity)
    currentScope.current = scopeIdentity
    const socketReady = useRef(false)
    const socketScopeCurrent = useRef<() => boolean>(() => false)
    const socketIdentity = useRef<string | null>(null)
    const [rooms, setRooms] = useState<ChatRoom[]>([])
    const [unreadCount, setUnreadCount] = useState(0)
    const [unreadStatus, setUnreadStatus] = useState<"loading" | "ready" | "error">("loading")
    const [isConnected, setIsConnected] = useState(false)
    const [isLoading, setIsLoading] = useState(true)
    const [hasMoreRooms, setHasMoreRooms] = useState(false)
    const [isLoadingMoreRooms, setIsLoadingMoreRooms] = useState(false)
    const [roomCursor, setRoomCursor] = useState<ChatRoomCursor | null>(null)
    const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set())

    const socketRef = useRef<Socket | null>(null)
    const messageCallbacks = useRef<Set<(message: ChatMessage) => void>>(new Set())
    const typingCallbacks = useRef<Set<(data: any) => void>>(new Set())
    const readCallbacks = useRef<Set<(data: any) => void>>(new Set())
    const roomUpdateCallbacks = useRef<Set<(room: ChatRoom) => void>>(new Set())
    const activeRoomIdRef = useRef<string | null>(null)
    const hasInitiallyLoaded = useRef(false)
    const unreadGeneration = useRef(0)
    useEffect(() => {
        unreadGeneration.current++
        setUnreadCount(0)
        setIsConnected(false)
        setOnlineUserIds(new Set())
        activeRoomIdRef.current = null
        setRooms([])
        setRoomCursor(null)
        setHasMoreRooms(false)
        setIsLoadingMoreRooms(false)
        setUnreadStatus("loading")
        hasInitiallyLoaded.current = false
        return () => { unreadGeneration.current++ }
    }, [scopeIdentity])

    // Initialize socket connection — only after profile is loaded (backend session confirmed)
    useEffect(() => {
        if (!user || !profile) {
            socketRef.current?.disconnect()
            socketRef.current = null
            setIsConnected(false)
            setOnlineUserIds(new Set())
            activeRoomIdRef.current = null
            hasInitiallyLoaded.current = false
            return
        }

        let socket: Socket | null = null
        let cancelled = false
        const probe = new AbortController()
        const probeTimeout = setTimeout(() => probe.abort(), 10000)
        let lease: ReturnType<typeof createChatSocketScope> | undefined
        const live = () => {
            const saved = readWorkspaceSelection()
            const original = selection?.userId === user.id ? selection.id : ''
            const current = saved?.userId === user.id ? saved.id : ''
            return !cancelled && currentScope.current === scopeIdentity && original === current
        }
        socketReady.current = false

        const connectSocket = async () => {
            const token = await getAccessToken()
            if (!live() || !token) {
                console.warn('No token available for WebSocket connection')
                return
            }

            lease = createChatSocketScope(user.id, workspaceRequestHeader(token)['X-Carmazium-Workspace'], live)
            lease.auth(token)
            await confirmChatWorkspace(getWebSocketUrl(), token, user.id, workspaceRequestHeader(token)['X-Carmazium-Workspace'], probe.signal)
            clearTimeout(probeTimeout)
            if (!live()) return
            socket = io(`${getWebSocketUrl()}/chat`, {
                auth: (cb) => { void getAccessToken().then(fresh => {
                    if (live()) cb(lease!.auth(fresh))
                }).catch(() => { if (live()) { lease?.close(); socket?.disconnect() } }) },
                transports: ['websocket'],
                reconnection: true,
                reconnectionAttempts: 5,
                reconnectionDelay: 1000,
            })

            socket.on('workspace:ready', (data: any) => {
                if (!lease?.confirm(data)) { lease?.close(); socketReady.current = false; setIsConnected(false); socket?.disconnect(); return }
                socketReady.current = true
                setIsConnected(true)
            })
            socket.on('connect', () => {
                if (!live()) return
                socketReady.current = lease!.ready()
                setIsConnected(socketReady.current)
            })

            socket.on('disconnect', async (reason) => {
                if (!live()) return
                socketReady.current = false
                setIsConnected(false)

                // A server-side authentication rejection uses "io server disconnect",
                // which Socket.IO does not automatically reconnect. Refresh the
                // Supabase token before explicitly reconnecting so a long-lived tab
                // can recover after its original JWT expires.
                if (reason === 'io server disconnect') {
                    const freshToken = await getAccessToken().catch(() => null)
                    if (freshToken && socket && live()) {
                        try { lease!.auth(freshToken); socket.connect() } catch { /* Account changed. */ }
                    }
                }
            })

            socket.on('message:new', (message: ChatMessage) => {
                if (!lease?.ready()) return
                messageCallbacks.current.forEach(cb => cb(message))
                const incomingFromOther = message.senderId !== user.id
                if (message.serviceSide) void refreshUnreadCount()
                const roomIsActive = activeRoomIdRef.current === message.chatRoomId

                // Messages already visible in the open conversation must not create
                // a transient/stuck unread badge.
                if (!message.serviceSide && incomingFromOther && !roomIsActive) {
                    setUnreadCount(prev => prev + 1)
                }
                // Optimistically move the affected room to the top with updated last-message preview
                setRooms(prev => {
                    const idx = prev.findIndex(r => r.id === message.chatRoomId)
                    if (idx === -1) {
                        // First message of a conversation we don't have yet (someone just
                        // started a brand-new chat with us) — a per-message patch has
                        // nothing to update, so pull the real room record instead of
                        // silently dropping the event until the next manual refresh.
                        getChatRoomsPage().then((page) => {
                            if (!lease?.ready()) return
                            setRooms(current => {
                                const byId = new Map(current.map(room => [room.id, room]))
                                for (const room of page.rooms) byId.set(room.id, room)
                                return Array.from(byId.values())
                                    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
                            })
                        }).catch(() => { })
                        return prev
                    }
                    const fromOtherSide = message.serviceSide && prev[idx].serviceViewerSide
                        ? message.serviceSide !== prev[idx].serviceViewerSide : incomingFromOther
                    const updated = {
                        ...prev[idx],
                        lastMessage: {
                            id: message.id,
                            content: message.content,
                            senderId: message.senderId,
                            serviceSide: message.serviceSide,
                            isRead: false,
                            createdAt: message.createdAt,
                        },
                        unreadCount: fromOtherSide && !roomIsActive
                            ? prev[idx].unreadCount + 1
                            : prev[idx].unreadCount,
                        updatedAt: message.createdAt,
                    }
                    const rest = prev.filter((_, i) => i !== idx)
                    return [updated, ...rest]
                })
            })

            socket.on('user:typing', (data: any) => {
                if (!lease?.ready()) return
                typingCallbacks.current.forEach(cb => cb(data))
            })

            socket.on('presence:snapshot', (data: { onlineUserIds: string[] }) => {
                if (!lease?.ready()) return
                setOnlineUserIds(new Set(data.onlineUserIds))
            })

            socket.on('presence:update', (data: { userId: string; online: boolean }) => {
                if (!lease?.ready()) return
                setOnlineUserIds(prev => {
                    const next = new Set(prev)
                    if (data.online) next.add(data.userId)
                    else next.delete(data.userId)
                    return next
                })
            })

            socket.on('messages:read', (data: any) => {
                if (!lease?.ready()) return
                readCallbacks.current.forEach(cb => cb(data))
            })

            socket.on('room:updated', (room: ChatRoom) => {
                if (!lease?.ready()) return
                setRooms(current => {
                    const index = current.findIndex(item => item.id === room.id)
                    if (index === -1) return [room, ...current]
                    const next = [...current]
                    next[index] = { ...next[index], ...room }
                    return next
                })
                roomUpdateCallbacks.current.forEach(cb => cb(room))
            })

            socket.on('error', (error: any) => {
                console.error('Chat socket error:', error)
            })

            socketScopeCurrent.current = live
      socketIdentity.current = scopeIdentity
      socketRef.current = socket
        }

        void connectSocket().catch(() => { if (live()) setIsConnected(false) })

        return () => {
            cancelled = true
            probe.abort(); clearTimeout(probeTimeout)
            lease?.close()
            socketReady.current = false
            socket?.removeAllListeners()
            socket?.disconnect()
            socketRef.current = null
        }
    }, [user?.id, profile?.id, scopeIdentity])

    // Fetch rooms and unread count
    const refreshRooms = useCallback(async () => {
        if (!user) return
        const scope = currentScope.current
        try {
            setIsLoading(true)
            const page = await getChatRoomsPage()
            if (scope !== currentScope.current) return
            setRooms(page.rooms)
            setHasMoreRooms(page.pagination.hasMore)
            setRoomCursor(page.pagination.nextCursor)
        } catch (error) {
            console.error('Failed to fetch rooms:', error)
        } finally {
            if (scope === currentScope.current) setIsLoading(false)
        }
    }, [user, scopeIdentity])

    const loadMoreRooms = useCallback(async () => {
        if (!user || !roomCursor || !hasMoreRooms || isLoadingMoreRooms) return
        const scope = currentScope.current
        try {
            setIsLoadingMoreRooms(true)
            const page = await getChatRoomsPage(roomCursor)
            if (scope !== currentScope.current) return
            setRooms(current => {
                const existing = new Set(current.map(room => room.id))
                return [...current, ...page.rooms.filter(room => !existing.has(room.id))]
            })
            setHasMoreRooms(page.pagination.hasMore)
            setRoomCursor(page.pagination.nextCursor)
        } catch (error) {
            console.error('Failed to load older chat rooms:', error)
        } finally {
            if (scope === currentScope.current) setIsLoadingMoreRooms(false)
        }
    }, [user, roomCursor, hasMoreRooms, isLoadingMoreRooms])

    const refreshUnreadCount = useCallback(async () => {
        if (!user) return
        const generation = ++unreadGeneration.current
        setUnreadStatus("loading")
        try {
            const count = await getUnreadCount()
            if (generation !== unreadGeneration.current) return
            setUnreadCount(count)
            setUnreadStatus("ready")
        } catch (error) {
            if (generation !== unreadGeneration.current) return
            setUnreadStatus("error")
            console.error('Failed to fetch unread count:', error)
        }
    }, [user, scopeIdentity])

    // Initial load only after backend session is ready (profile loaded) to avoid 401s.
    // Guard with hasInitiallyLoaded to prevent re-fetching on token refresh or socket reconnect
    // (socket events keep rooms/unread in sync after the first load).
    useEffect(() => {
        if (user && profile && !authLoading && !hasInitiallyLoaded.current) {
            hasInitiallyLoaded.current = true
            refreshRooms()
            refreshUnreadCount()
        }
    }, [user, profile, authLoading, refreshRooms, refreshUnreadCount])

    // Socket actions
    const sendMessage = useCallback((
        roomId: string,
        content: string,
        clientMessageId: string,
    ): Promise<ChatMessage> => {
        return new Promise((resolve, reject) => {
            const socket = socketRef.current
            if (!socket?.connected || !socketReady.current || !socketScopeCurrent.current() || socketIdentity.current !== currentScope.current) {
                reject(chatSendError(
                    'SOCKET_UNAVAILABLE',
                    'Live chat connection is unavailable.',
                ))
                return
            }

            const scope = currentScope.current
            socket.timeout(8000).emit(
                'message:send',
                { roomId, content, clientMessageId },
                (timeoutError: Error | null, response: ChatSendAck) => {
                    if (!socketScopeCurrent.current() || scope !== currentScope.current || socket !== socketRef.current) { reject(chatSendError('CHAT_SCOPE_CHANGED', 'The selected account changed.')); return }
                    if (timeoutError) {
                        reject(chatSendError(
                            'CHAT_ACK_TIMEOUT',
                            'Message confirmation timed out.',
                        ))
                        return
                    }

                    if (!response?.ok) {
                        reject(chatSendError(
                            response?.error?.code || 'SEND_FAILED',
                            response?.error?.message || 'Message could not be sent.',
                        ))
                        return
                    }

                    resolve(response.message)
                },
            )
        })
    }, [])

    const startTyping = useCallback((roomId: string) => {
        if (socketReady.current && socketScopeCurrent.current() && socketIdentity.current === currentScope.current) socketRef.current?.emit('typing:start', { roomId })
    }, [])

    const stopTyping = useCallback((roomId: string) => {
        if (socketReady.current && socketScopeCurrent.current() && socketIdentity.current === currentScope.current) socketRef.current?.emit('typing:stop', { roomId })
    }, [])

    const joinRoom = useCallback((roomId: string) => {
        if (socketReady.current && socketScopeCurrent.current() && socketIdentity.current === currentScope.current) socketRef.current?.emit('room:join', { roomId })
    }, [])

    const setActiveRoom = useCallback((roomId: string | null) => {
        activeRoomIdRef.current = roomId
    }, [])

    const upsertRoom = useCallback((room: ChatRoom) => {
        setRooms(prev => {
            const idx = prev.findIndex(r => r.id === room.id)
            if (idx !== -1) {
                const next = [...prev]
                next[idx] = room
                return next
            }
            return [room, ...prev]
        })
    }, [])

    const markAsRead = useCallback((roomId: string, notifyServer = true) => {
        if (notifyServer) {
            if (socketReady.current && socketScopeCurrent.current() && socketIdentity.current === currentScope.current) socketRef.current?.emit('message:read', { roomId })
        }
        // Zero out this room's badge and subtract its exact count from the global total
        setRooms(prev => {
            const idx = prev.findIndex(r => r.id === roomId)
            if (idx === -1) return prev
            const roomUnread = prev[idx].unreadCount
            if (roomUnread === 0) return prev
            setUnreadCount(c => Math.max(0, c - roomUnread))
            const next = [...prev]
            next[idx] = { ...next[idx], unreadCount: 0 }
            return next
        })
    }, [])

    // Event subscriptions
    const onNewMessage = useCallback((callback: (message: ChatMessage) => void) => {
        messageCallbacks.current.add(callback)
        return () => {
            messageCallbacks.current.delete(callback)
        }
    }, [])

    const onTyping = useCallback((callback: (data: any) => void) => {
        typingCallbacks.current.add(callback)
        return () => {
            typingCallbacks.current.delete(callback)
        }
    }, [])

    const onMessagesRead = useCallback((callback: (data: any) => void) => {
        readCallbacks.current.add(callback)
        return () => {
            readCallbacks.current.delete(callback)
        }
    }, [])

    const onRoomUpdated = useCallback((callback: (room: ChatRoom) => void) => {
        roomUpdateCallbacks.current.add(callback)
        return () => {
            roomUpdateCallbacks.current.delete(callback)
        }
    }, [])

    const value: ChatContextType = {
        rooms,
        unreadCount,
        unreadStatus,
        isConnected,
        isLoading,
        hasMoreRooms,
        isLoadingMoreRooms,
        onlineUserIds,
        refreshRooms,
        loadMoreRooms,
        refreshUnreadCount,
        sendMessage,
        startTyping,
        stopTyping,
        joinRoom,
        markAsRead,
        setActiveRoom,
        upsertRoom,
        onNewMessage,
        onTyping,
        onMessagesRead,
        onRoomUpdated,
    }

    return (
        <ChatContext.Provider value={value}>
            {children}
        </ChatContext.Provider>
    )
}

// ============================================================================
// HOOK
// ============================================================================

export function useChat() {
    const context = useContext(ChatContext)
    if (context === undefined) {
        throw new Error('useChat must be used within a ChatProvider')
    }
    return context
}
