import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { createChatSocketScope, confirmChatWorkspace } from '../lib/chatSocketScope';
import { useNativeWorkspace } from '../lib/useNativeWorkspace';
import { workspaceHeaders, getWorkspaceSnapshot } from '../lib/tradeWorkspaceAdapter';
import { io, Socket } from 'socket.io-client';
import { useAuthStore } from '../store/authStore';
import {
  getChatRooms,
  getUnreadCount,
  type ChatRoom,
  type ChatMessage,
} from '../lib/chatApi';
import { getAccessToken } from '../lib/supabase';


const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://carmazium-hjoh9w.fly.dev';

interface ChatContextType {
  rooms: ChatRoom[];
  unreadCount: number;
  isConnected: boolean;
  isLoading: boolean;
  /** Ids of conversation partners currently online. The gateway broadcasts
   *  this and web has always consumed it; mobile listened for neither
   *  presence event, so it could never show who was reachable (DASH-023). */
  onlineUserIds: Set<string>;

  refreshRooms: () => Promise<void>;
  refreshUnreadCount: () => Promise<void>;
  sendMessage: (roomId: string, content: string, clientMessageId: string) => Promise<ChatMessage>;
  startTyping: (roomId: string) => void;
  stopTyping: (roomId: string) => void;
  markAsRead: (roomId: string) => void;

  onNewMessage: (callback: (message: ChatMessage) => void) => () => void;
  onTyping: (callback: (data: { roomId: string; userId: string; isTyping: boolean; serviceSide?: 'customer' | 'provider' }) => void) => () => void;
  onMessagesRead: (callback: (data: { roomId: string; readBy: string; serviceReaderSide?: 'customer' | 'provider' }) => void) => () => void;
}

type ChatSendAck =
  | { ok: true; message: ChatMessage; duplicate: boolean }
  | { ok: false; error: { code: string; message: string } };

const createSendError = (code: string, message: string): Error & { code: string } => {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  return error;
};

const ChatContext = createContext<ChatContextType | undefined>(undefined);

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const workspace = useNativeWorkspace();
  const actor = useAuthStore(s => s.user?.id);
  // Remount all private chat state and subscriptions on scope change, even
  // outside App.tsx. Ordinary auth loading changes do not remount navigation.
  const scopeKey = JSON.stringify([actor, workspace.version]);
  return <ScopedChatProvider key={scopeKey}>{children}</ScopedChatProvider>;
};

const ScopedChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Selectors, not `const { ... } = useAuthStore()`. The destructured form
  // subscribes this provider to EVERY field in the auth store, so any
  // unrelated write re-rendered it — and since ChatProvider wraps
  // RootNavigator, and its context value is consumed across the app, that
  // re-render propagated widely. CLAUDE.md calls this out as the app's worst
  // perf bug twice over; this was another instance of it.
  const user = useAuthStore((s) => s.user);
  const workspace = useNativeWorkspace();
  const scopeIdentity = (user?.id || '') + ':' + workspace.version;
  const currentScope = useRef(scopeIdentity);
  currentScope.current = scopeIdentity;
  const socketReady = useRef(false);
    const socketScopeCurrent = useRef<() => boolean>(() => false);
    const socketIdentity = useRef<string | null>(null);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authLoading = useAuthStore((s) => s.isLoading);
  const authRecovery = useAuthStore((s) => s.authRecovery);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const scopeLive = useCallback(() => {
    const current = getWorkspaceSnapshot();
    const auth = useAuthStore.getState();
    return mounted.current && isAuthenticated && !authLoading && !authRecovery && !!user
      && auth.isAuthenticated && !auth.isLoading && !auth.authRecovery && auth.user?.id === user.id
      && current.userId === user.id && current.version === workspace.version;
  }, [isAuthenticated, authLoading, authRecovery, user?.id, workspace.version]);
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isConnected, setIsConnected] = useState(false);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);

  const socketRef = useRef<Socket | null>(null);
  const messageCallbacks = useRef<Set<(message: ChatMessage) => void>>(new Set());
  const typingCallbacks = useRef<Set<(data: any) => void>>(new Set());
  const readCallbacks = useRef<Set<(data: any) => void>>(new Set());
  const hasInitiallyLoaded = useRef(false);

  useEffect(() => {
    setRooms([]); setUnreadCount(0); setOnlineUserIds(new Set());
    setIsConnected(false); hasInitiallyLoaded.current = false;
  }, [scopeIdentity]);

  // Initialize socket connection
  useEffect(() => {
    if (!scopeLive() || !user) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setIsConnected(false);
      hasInitiallyLoaded.current = false;
      return;
    }

    let socket: Socket | null = null;
    let cancelled = false;
        const probe = new AbortController();
        const probeTimeout = setTimeout(() => probe.abort(), 10000);
    let lease: ReturnType<typeof createChatSocketScope> | undefined;
    const live = () => !cancelled && scopeLive() && currentScope.current === scopeIdentity
      && getWorkspaceSnapshot().version === workspace.version && getWorkspaceSnapshot().userId === user.id;
    socketReady.current = false;

    const connectSocket = async () => {
      const token = await getAccessToken();
      if (!live() || !token) {
        console.warn('No token available for WebSocket connection');
        return;
      }

      lease = createChatSocketScope(user.id, workspaceHeaders(token, workspace)['X-Carmazium-Workspace'], live);
      lease.auth(token);
            await confirmChatWorkspace(API_URL, token, user.id, workspaceHeaders(token, workspace)['X-Carmazium-Workspace'], probe.signal);
            clearTimeout(probeTimeout);
            if (!live()) return;
      // Socket.io namespaces (/chat)
      socket = io(`${API_URL}/chat`, {
        // Function form so socket.io-client re-fetches a fresh token on every
        // (re)connection attempt instead of freezing the one captured here —
        // a plain object is never re-evaluated, so a reconnect after Supabase's
        // silent background token refresh would otherwise auth with a stale token.
        auth: (cb) => {
          socketReady.current = false;
          void getAccessToken().then((t) => {
            if (!live()) { socket?.disconnect(); return; }
            cb(lease!.auth(t));
          }).catch(() => { lease?.close(); socket?.disconnect(); });
        },
        transports: ['websocket'],
        reconnection: true,
        reconnectionAttempts: 5,
        reconnectionDelay: 1000,
      });

      socket.on('workspace:ready', (data: any) => {
        if (!live()) return;
        if (!lease?.confirm(data)) { lease?.close(); socketReady.current = false; setIsConnected(false); socket?.disconnect(); return; }
        socketReady.current = true; setIsConnected(true);
      });
      socket.on('connect', () => {
        if (!live()) return;
        // Connection lifecycle noise — useful while developing the realtime
        // chat layer, not something end users' devices need logging on every
        // reconnect in production. Gated behind __DEV__ (also auto-stripped
        // from prod bundles by the babel transform-remove-console config).
        if (__DEV__) console.log('Mobile chat socket connected');
        socketReady.current = lease!.ready();
        setIsConnected(socketReady.current);
      });

      socket.on('disconnect', () => {
        if (!live()) return;
        socketReady.current = false;
        if (__DEV__) console.log('Mobile chat socket disconnected');
        setIsConnected(false);
        // Our own socket is down, so we no longer know who is online. Holding
        // the last known set would show stale green dots for as long as the
        // disconnection lasts — worse than showing nobody.
        setOnlineUserIds((prev) => (prev.size === 0 ? prev : new Set()));
      });

      socket.on('message:new', (message: ChatMessage) => {
        if (!socketReady.current || !lease?.ready()) return;
        messageCallbacks.current.forEach((cb) => cb(message));
        // Hydrate or refresh unread count / rooms list on new message
        if (message.serviceSide) void refreshUnreadCount();
        else if (message.senderId !== user.id) {
          setUnreadCount((prev) => prev + 1);
        }
        // Update rooms list locally
        refreshRoomsSilently();
      });

      // Who is already online at the moment we connect. Without this every
      // partner reads as offline until their next connect/disconnect — which
      // is exactly why the gateway sends it (`chat.gateway.ts:116-124`).
      socket.on('presence:snapshot', (data: { onlineUserIds?: string[] }) => {
        if (!socketReady.current || !lease?.ready()) return;
        const incoming = data?.onlineUserIds ?? [];
        setOnlineUserIds((prev) => {
          if (prev.size === incoming.length && incoming.every((id) => prev.has(id))) return prev;
          return new Set(incoming);
        });
      });

      // Incremental changes from then on (`chat.gateway.ts:110-113,162-166`).
      socket.on('presence:update', (data: { userId?: string; online?: boolean }) => {
        if (!socketReady.current || !lease?.ready()) return;
        if (!data?.userId) return;
        setOnlineUserIds((prev) => {
          // Return the SAME Set when the event tells us nothing new. A fresh
          // Set on every event changes the context value's identity, which
          // re-renders every consumer — including MessagesScreen's memoised
          // row list — for a presence state that did not actually change.
          const has = prev.has(data.userId!);
          if (data.online === has) return prev;
          const next = new Set(prev);
          if (data.online) next.add(data.userId!);
          else next.delete(data.userId!);
          return next;
        });
      });

      socket.on('user:typing', (data: any) => {
        if (!socketReady.current || !lease?.ready()) return;
        typingCallbacks.current.forEach((cb) => cb(data));
      });

      socket.on('messages:read', (data: any) => {
        if (!socketReady.current || !lease?.ready()) return;
        readCallbacks.current.forEach((cb) => cb(data));
      });

      socket.on('error', (error: any) => {
        console.error('Mobile chat socket error:', error);
      });

      socketScopeCurrent.current = live;
      socketIdentity.current = scopeIdentity;
      socketRef.current = socket;
    };

    void connectSocket().catch(() => { clearTimeout(probeTimeout); lease?.close(); if (live()) setIsConnected(false); });

    return () => {
      cancelled = true; probe.abort(); clearTimeout(probeTimeout); lease?.close(); socketReady.current = false;
      socket?.removeAllListeners(); socket?.disconnect();
      socketRef.current = null;
    };
  }, [user?.id, isAuthenticated, authLoading, authRecovery, scopeIdentity, scopeLive]);

  const refreshRooms = useCallback(async () => {
    if (!scopeLive()) return;
    const scope = currentScope.current;
    try {
      setIsLoading(true);
      const data = await getChatRooms();
      if (!scopeLive() || scope !== currentScope.current) return;
      setRooms(data);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      // NO_SESSION = user is on VerifyEmail screen, no real Supabase session yet
      // AUTH_REDIRECT = session expired/invalid — both are expected, not bugs
      // OFFLINE = no connectivity; the app-wide banner already says so, and a
      // chat error on top of it would be noise (CROSS-015).
      if (msg !== 'NO_SESSION' && msg !== 'AUTH_REDIRECT' && msg !== 'REQUEST_TIMEOUT' && msg !== 'OFFLINE') {
        console.error('Failed to fetch rooms:', error);
      }
    } finally {
      if (scopeLive() && scope === currentScope.current) setIsLoading(false);
    }
  }, [user, scopeIdentity, scopeLive]);

  const refreshRoomsSilently = useCallback(async () => {
    if (!scopeLive()) return;
    const scope = currentScope.current;
    try {
      const data = await getChatRooms();
      if (!scopeLive() || scope !== currentScope.current) return;
      setRooms(data);
    } catch (error) {
      console.warn('Failed to refresh rooms silently:', error);
    }
  }, [user, scopeIdentity, scopeLive]);

  const refreshUnreadCount = useCallback(async () => {
    if (!scopeLive()) return;
    const scope = currentScope.current;
    try {
      const count = await getUnreadCount();
      if (!scopeLive() || scope !== currentScope.current) return;
      setUnreadCount(count);
    } catch (error) {
      console.error('Failed to fetch unread count:', error);
    }
  }, [user, scopeIdentity, scopeLive]);

  // Initial load
  useEffect(() => {
    if (scopeLive() && !hasInitiallyLoaded.current) {
      hasInitiallyLoaded.current = true;
      refreshRooms();
      refreshUnreadCount();
    }
  }, [scopeLive, refreshRooms, refreshUnreadCount]);

  // Socket Actions
  const sendMessage = useCallback((
    roomId: string,
    content: string,
    clientMessageId: string,
  ): Promise<ChatMessage> => {
    return new Promise((resolve, reject) => {
      const socket = socketRef.current;
      if (!socket?.connected || !socketReady.current || !socketScopeCurrent.current() || socketIdentity.current !== currentScope.current) {
        reject(createSendError(
          'SOCKET_UNAVAILABLE',
          'Live chat connection is unavailable.',
        ));
        return;
      }

      const scope = currentScope.current;
      socket.timeout(8000).emit(
        'message:send',
        { roomId, content, clientMessageId },
        (timeoutError: Error | null, response: ChatSendAck) => {
          if (!socketScopeCurrent.current() || scope !== currentScope.current || socket !== socketRef.current) { reject(createSendError('CHAT_SCOPE_CHANGED', 'The selected account changed.')); return; }
          if (timeoutError) {
            reject(createSendError(
              'CHAT_ACK_TIMEOUT',
              'Message confirmation timed out.',
            ));
            return;
          }

          if (!response?.ok) {
            reject(createSendError(
              response?.error?.code || 'SEND_FAILED',
              response?.error?.message || 'Message could not be sent.',
            ));
            return;
          }

          resolve(response.message);
        },
      );
    });
  }, []);

  const startTyping = useCallback((roomId: string) => {
    if (socketRef.current?.connected && socketReady.current && socketScopeCurrent.current() && socketIdentity.current === currentScope.current) socketRef.current.emit('typing:start', { roomId });
  }, []);

  const stopTyping = useCallback((roomId: string) => {
    if (socketRef.current?.connected && socketReady.current && socketScopeCurrent.current() && socketIdentity.current === currentScope.current) socketRef.current.emit('typing:stop', { roomId });
  }, []);

  const markAsRead = useCallback((roomId: string) => {
    if (!socketRef.current?.connected || !socketReady.current || !socketScopeCurrent.current() || socketIdentity.current !== currentScope.current) return;
    socketRef.current.emit('message:read', { roomId });
    // Optimistically decrement count
    setUnreadCount((prev) => Math.max(0, prev - 1));
  }, []);

  // Event Subscriptions
  const onNewMessage = useCallback((callback: (message: ChatMessage) => void) => {
    messageCallbacks.current.add(callback);
    return () => {
      messageCallbacks.current.delete(callback);
    };
  }, []);

  const onTyping = useCallback((callback: (data: any) => void) => {
    typingCallbacks.current.add(callback);
    return () => {
      typingCallbacks.current.delete(callback);
    };
  }, []);

  const onMessagesRead = useCallback((callback: (data: any) => void) => {
    readCallbacks.current.add(callback);
    return () => {
      readCallbacks.current.delete(callback);
    };
  }, []);

  // Memoised. Without this the object identity changed on EVERY provider
  // render, so every useChat() consumer re-rendered whenever anything in here
  // moved — a new message, an unread count tick, a silent rooms refresh — and
  // ChatProvider wraps RootNavigator. All nine functions below are already
  // useCallback'd, so the only things that legitimately change identity are
  // the five state values.
  const visible = scopeLive();
  const value = useMemo<ChatContextType>(() => ({
    rooms: visible ? rooms : [],
    unreadCount: visible ? unreadCount : 0,
    onlineUserIds: visible ? onlineUserIds : new Set<string>(),
    isConnected: visible && isConnected,
    isLoading: visible && isLoading,
    refreshRooms,
    refreshUnreadCount,
    sendMessage,
    startTyping,
    stopTyping,
    markAsRead,
    onNewMessage,
    onTyping,
    onMessagesRead,
  }), [
    visible, rooms, unreadCount, onlineUserIds, isConnected, isLoading,
    refreshRooms, refreshUnreadCount, sendMessage, startTyping, stopTyping,
    markAsRead, onNewMessage, onTyping, onMessagesRead,
  ]);

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
};

export const useChat = () => {
  const context = useContext(ChatContext);
  if (context === undefined) {
    throw new Error('useChat must be used within a ChatProvider');
  }
  return context;
};
