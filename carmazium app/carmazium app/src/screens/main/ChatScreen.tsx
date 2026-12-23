import { serviceReceiptReads } from '../../lib/chatMessageSide';
import { createNativeWorkspaceScope, bindNativeWorkspaceOperations, bindNativeWorkspaceAlert } from '../../lib/nativeWorkspaceScope';
import { nativeContentTarget } from '../../lib/nativeContentLinks';
import React, { useState, useRef, useEffect, useContext, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Alert,
  StatusBar,
  ActivityIndicator,
  Animated,
  Dimensions,
  Modal,
  Linking,
} from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Ionicons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CommonActions, useRoute, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import { useReduceMotionPreference } from '../../hooks/useReduceMotionPreference';
import { useChat } from '../../context/ChatContext';
import { useAuthStore } from '../../store/authStore';
import {
  blockChatRoom,
  createChatAttachmentUpload,
  getChatMessages,
  markMessagesAsRead,
  reportChatMessage,
  sendChatAttachment,
  sendChatMessage,
  setSupportAiEnabled,
  unblockChatRoom,
  type ChatHistoryCursor,
  type ChatMessage,
  type ChatReportReason,
  type ChatRoom,
  type ChatUser,
} from '../../lib/chatApi';
import { getListingById } from '../../lib/listingsApi';
import { ChatFollowTracker, chatAppearance, supportTextParts } from '../../lib/chatPresentation';
import { Colors, themeMode, themeStatusBarStyle } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { Radius } from '../../constants/spacing';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { GlobalToastContext } from '../../components/GlobalToastProvider';
import { convertAndCompress, uploadToSignedStorage } from '../../lib/storageHelper';

import { IconButton } from '../../components/IconButton';
type NavProp = NativeStackNavigationProp<MainStackParamList>;

// Message bubbles cap their width off this instead of a percentage string —
// see the note on the `bubble` style below for why.
const MAX_BUBBLE_WIDTH = Dimensions.get('window').width * 0.82;

const REPORT_REASONS: Array<{ value: ChatReportReason; label: string }> = [
  { value: 'HARASSMENT', label: 'Harassment or threats' },
  { value: 'SCAM_FRAUD', label: 'Scam or fraud' },
  { value: 'SPAM', label: 'Spam' },
  { value: 'INAPPROPRIATE_CONTENT', label: 'Inappropriate content' },
  { value: 'OTHER', label: 'Other' },
];

const createClientMessageId = (): string => {
  const bytes = new Uint8Array(16);
  const cryptoApi = (globalThis as any).crypto;
  if (cryptoApi?.getRandomValues) {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const parseSpecialMessage = (content: string) => {
  const counterMatch = content.match(/Counter-offer:\s*£([\d,]+)/i);
  if (counterMatch) {
    const amount = parseInt(counterMatch[1].replace(/,/g, ''), 10);
    return { type: 'counter' as const, amount };
  }
  const offerMatch = content.match(/Offer:\s*£([\d,]+)/i);
  if (offerMatch) {
    const amount = parseInt(offerMatch[1].replace(/,/g, ''), 10);
    return { type: 'offer' as const, amount };
  }
  return null;
};

const formatMessageTime = (dateStr: string) => {
  try {
    const date = new Date(dateStr);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch (e) {
    return '';
  }
};

const getAvatarBg = (val: string) => {
  if (val === 'KM') return Colors.darkBlue_2a3047;
  if (val === 'MA') return Colors.darkTeal;
  if (val === 'GS') return Colors.darkPurple;
  return Colors.darkRed_3b2424;
};

// ─── Animated typing indicator (Instagram/WhatsApp-style bouncing dots) ──────
const TypingDots: React.FC = () => {
  const dots = useRef([new Animated.Value(0), new Animated.Value(0), new Animated.Value(0)]).current;
  const reduceMotion = useReduceMotionPreference();

  useEffect(() => {
    if (reduceMotion) {
      dots.forEach((dot) => dot.setValue(0));
      return;
    }

    const loops = dots.map((dot, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 140),
          Animated.timing(dot, { toValue: 1, duration: 320, useNativeDriver: true }),
          Animated.timing(dot, { toValue: 0, duration: 320, useNativeDriver: true }),
          Animated.delay((2 - i) * 140),
        ])
      )
    );
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
  }, [dots, reduceMotion]);

  return (
    <View style={styles.typingDotsRow}>
      {dots.map((dot, i) => (
        <Animated.View
          key={i}
          style={[
            styles.typingDot,
            {
              opacity: dot.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
              transform: [{ translateY: dot.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) }],
            },
          ]}
        />
      ))}
    </View>
  );
};

// ─── Message bubble — hoisted to module scope + memoized so FlatList only
// re-renders the row whose own props actually changed (mobile-audit.md P2). ──
interface MessageBubbleProps {
  msg: ChatMessage;
  isOwn: boolean;
  isLastOwnMessage: boolean;
  initials: string;
  onRetry: (message: ChatMessage) => void;
  fallbackRole?: string;
  onOpenLink: (url: string) => void;
}

const MessageBubble: React.FC<MessageBubbleProps> = React.memo(({
  msg,
  isOwn,
  isLastOwnMessage,
  initials,
  onRetry,
  fallbackRole,
  onOpenLink,
}) => {
  const appearance = chatAppearance(msg, themeMode === 'dark', fallbackRole);
  const parsedSpecial = parseSpecialMessage(msg.content);
  const showSeenIndicator = isOwn && !msg.deliveryStatus && msg.isRead && isLastOwnMessage;

  const deliveryState = isOwn && msg.deliveryStatus ? (
    <TouchableOpacity
      disabled={msg.deliveryStatus !== 'failed'}
      onPress={() => onRetry(msg)}
      activeOpacity={0.7}
      style={styles.deliveryStateRow}
      accessibilityRole="button"
      accessibilityLabel={msg.deliveryStatus === 'failed' ? 'Message not sent. Retry message' : 'Message sending'}
      accessibilityState={{ disabled: msg.deliveryStatus !== 'failed', busy: msg.deliveryStatus !== 'failed' }}
    >
      <Text
        style={[
          styles.deliveryStateText,
          msg.deliveryStatus === 'failed' && styles.deliveryStateFailed,
        ]}
      >
        {msg.deliveryStatus === 'failed' ? 'Not sent · Tap to retry' : 'Sending…'}
      </Text>
    </TouchableOpacity>
  ) : null;

  if (msg.attachmentPath) {
    return (
      <View style={isOwn ? styles.userBubbleWrapper : styles.dealerBubbleWrapper}>
        <View style={isOwn ? styles.bubbleStackRight : styles.bubbleStackLeft}>
          <View
            style={[
              styles.photoMessageBubble,
              isOwn ? styles.bubbleUser : styles.bubbleDealer,
            { backgroundColor: appearance.background, borderColor: appearance.background },
              msg.deliveryStatus === 'failed' && styles.bubbleFailed,
            ]}
          >
            {msg.attachmentUrl ? (
              <Image
                source={{ uri: msg.attachmentUrl }}
                style={styles.chatPhoto}
                contentFit="cover"
                transition={150}
              />
            ) : (
              <View style={styles.chatPhotoUnavailable}>
                <Ionicons name="image-outline" size={28} color={Colors.textMuted} />
                <Text style={styles.chatPhotoUnavailableText}>
                  Private photo unavailable. Reopen the conversation to refresh access.
                </Text>
              </View>
            )}
            {!!msg.content && <Text style={[styles.bubbleText, styles.photoCaption, { color: appearance.foreground }]}>{msg.content}</Text>}
            <View style={[styles.msgFooter, isOwn ? styles.msgFooterRight : styles.msgFooterLeft]}>
              <Text style={[isOwn ? styles.timeTextRightInline : styles.timeTextLeftInline, { color: appearance.secondary }]}>
                {formatMessageTime(msg.createdAt)}
              </Text>
              {isOwn && !msg.deliveryStatus && (
                <Ionicons
                  name={msg.isRead ? 'checkmark-done' : 'checkmark'}
                  size={14}
                  color={appearance.secondary}
                  style={styles.readTick}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                />
              )}
            </View>
          </View>
          {deliveryState}
          {showSeenIndicator && (
            <View style={styles.seenRow} accessible accessibilityLabel="Message seen">
              <View style={[styles.seenAvatar, { backgroundColor: getAvatarBg(initials) }]}>
                <Text style={styles.seenAvatarText}>{initials.slice(0, 1)}</Text>
              </View>
              <Text style={styles.seenText}>Seen {formatMessageTime(msg.updatedAt)}</Text>
            </View>
          )}
        </View>
      </View>
    );
  }

  // Offers are not shown as offer cards in chat (owner decision, matches the
  // website): a legacy "Offer:" / "Counter-offer:" text message renders as an
  // ordinary message. Real offers live on the Offers screens.

  return (
    <View style={isOwn ? styles.userBubbleWrapper : styles.dealerBubbleWrapper}>
      <View style={isOwn ? styles.bubbleStackRight : styles.bubbleStackLeft}>
        <View
          style={[
            styles.bubble,
            isOwn ? styles.bubbleUser : styles.bubbleDealer,
            { backgroundColor: appearance.background, borderColor: appearance.background },
            msg.deliveryStatus === 'failed' && styles.bubbleFailed,
          ]}
        >
          {msg.aiGenerated && (
            <Text style={[styles.aiLabel, { color: appearance.foreground }]} accessibilityLabel="Automated support message">
              MaziuM · Automated response
            </Text>
          )}
          {appearance.kind === 'admin' && <Text style={[styles.aiLabel, { color: appearance.foreground }]}>CarMazium team</Text>}
          <Text style={[styles.bubbleText, { color: appearance.foreground }]}>
            {msg.aiGenerated ? supportTextParts(msg.content).map((part, index) => part.url ? (
              <Text key={index} accessibilityRole="link" style={{ textDecorationLine: 'underline', fontWeight: '600' }}
                onPress={() => onOpenLink(part.url!)}>{part.text}</Text>
            ) : <Text key={index} style={part.bold ? { fontWeight: '700' } : undefined}>{part.text}</Text>) : msg.content}
          </Text>
          <View style={[styles.msgFooter, isOwn ? styles.msgFooterRight : styles.msgFooterLeft]}>
            <Text style={[isOwn ? styles.timeTextRightInline : styles.timeTextLeftInline, { color: appearance.secondary }]}>
              {formatMessageTime(msg.createdAt)}
            </Text>
            {isOwn && !msg.deliveryStatus && (
              <Ionicons
                name={msg.isRead ? 'checkmark-done' : 'checkmark'}
                size={14}
                color={appearance.secondary}
                style={styles.readTick}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
            )}
          </View>
        </View>

        {deliveryState}

        {showSeenIndicator && (
          <View style={styles.seenRow} accessible accessibilityLabel="Message seen">
            <View style={[styles.seenAvatar, { backgroundColor: getAvatarBg(initials) }]}>
              <Text style={styles.seenAvatarText}>{initials.slice(0, 1)}</Text>
            </View>
            <Text style={styles.seenText}>Seen {formatMessageTime(msg.updatedAt)}</Text>
          </View>
        )}
      </View>
    </View>
  );
});

const CHATSCREEN_WORKSPACE_OPERATIONS = { convertAndCompress, uploadToSignedStorage, createChatAttachmentUpload, sendChatAttachment, sendChatMessage, getChatMessages, markMessagesAsRead, setSupportAiEnabled, blockChatRoom, unblockChatRoom, reportChatMessage };
const CHATSCREEN_NATIVE_ALERT = Alert;

export const ChatScreen: React.FC = () => {
  const workspaceScope = useRef(createNativeWorkspaceScope()).current;
  const Alert = useMemo(() => bindNativeWorkspaceAlert(workspaceScope, CHATSCREEN_NATIVE_ALERT), [workspaceScope]);
  const { convertAndCompress, uploadToSignedStorage, createChatAttachmentUpload, sendChatAttachment, sendChatMessage, getChatMessages, markMessagesAsRead, setSupportAiEnabled, blockChatRoom, unblockChatRoom, reportChatMessage } = useMemo(() =>
    bindNativeWorkspaceOperations(workspaceScope, CHATSCREEN_WORKSPACE_OPERATIONS), [workspaceScope]);
  const insets = useSafeAreaInsets();
  // See useKeyboardHeight.ts — Android-only; iOS keeps the native
  // KeyboardAvoidingView path below, which already works reliably there.
  const androidKeyboardHeight = useKeyboardHeight();
  const route = useRoute<any>();
  const navigation = useNavigation<NavProp>();
  const { threadId } = route.params;
  const { showToast } = useContext(GlobalToastContext);

  const { 
    rooms,
    isConnected,
    onlineUserIds,
    sendMessage: emitSendMessage,
    startTyping,
    stopTyping,
    markAsRead,
    onNewMessage,
    onTyping,
    onMessagesRead,
    refreshRooms,
  } = useChat();

  const { user, accountRole } = useAuthStore();
  const room = rooms.find((r) => r.id === threadId);
  const roomRefreshAttemptRef = useRef<string | null>(null);

  // A room can be created immediately before navigation (service jobs,
  // notification taps, support) while ChatContext still has its previous room
  // snapshot. Hydrate once for this thread before treating room metadata as
  // unavailable.
  useEffect(() => {
    if (room) {
      roomRefreshAttemptRef.current = null;
      return;
    }
    if (!threadId || roomRefreshAttemptRef.current === threadId) return;

    roomRefreshAttemptRef.current = threadId;
    refreshRooms().catch(() => {});
  }, [room, threadId, refreshRooms]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const followTracker = useRef(new ChatFollowTracker());
  const followLatest = useRef(true);
  const nearLatest = useRef(true);
  const revealLatest = useCallback(() => {
    if (followLatest.current) listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<ChatHistoryCursor | null>(null);
  const [inputVal, setInputVal] = useState('');
  const [aiPreferenceBusy, setAiPreferenceBusy] = useState(false);
  const [localAiOptOut, setLocalAiOptOut] = useState<boolean | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [otherUserTyping, setOtherUserTyping] = useState(false);
  // Must live here, not after the `if (!room) return` guard below — a hook
  // called only on some renders (e.g. once `loading`/`room` resolve) violates
  // the Rules of Hooks and crashes the screen to blank on the next render.
  const [openingListing, setOpeningListing] = useState(false);
  const [reportTarget, setReportTarget] = useState<ChatMessage | null>(null);
  const [reportReason, setReportReason] = useState<ChatReportReason | null>(null);
  const [reportDetails, setReportDetails] = useState('');
  const [reporting, setReporting] = useState(false);
  const [reportedMessageIds, setReportedMessageIds] = useState<Set<string>>(new Set());
  const [changingBlock, setChangingBlock] = useState(false);

  const isSupportCustomer = room?.context === 'SUPPORT' && room.otherUser?.role === 'ADMIN';
  const humanTakeoverRecent = Boolean(room?.supportHumanTakeoverAt &&
    Date.now() - new Date(room.supportHumanTakeoverAt).getTime() < 15 * 60_000);
  const aiPaused = (localAiOptOut ?? Boolean(room?.supportAiOptedOutAt)) || humanTakeoverRecent;

  useEffect(() => {
    setLocalAiOptOut(null);
  }, [threadId]);

  const toggleSupportAi = async () => {
    if (!room || aiPreferenceBusy) return;
    setAiPreferenceBusy(true);
    try {
      const enabled = aiPaused;
      await setSupportAiEnabled(room.id, enabled);
      setLocalAiOptOut(!enabled);
      await refreshRooms();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not update AI replies.', 'info');
    } finally {
      setAiPreferenceBusy(false);
    }
  };

  const openSupportAiMenu = () => {
    // The server distinguishes a queued handoff from a staff member actively
    // replying. Let customers request resume; retain its authoritative refusal.
    Alert.alert('MaziuM AI', undefined, [
      { text: aiPaused ? 'Resume AI replies' : 'Pause AI replies', onPress: () => { void toggleSupportAi(); } },
      { text: 'Privacy', onPress: () => { navigation.navigate('PrivacyPolicy'); } },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Fetch newest messages first. Older history uses a stable cursor so new
  // realtime messages cannot shift page offsets while the user is scrolling.
  useEffect(() => {
    setHistoryCursor(null);
    setHasMore(false);

    async function loadMessages() {
      try {
        setLoading(true);
        const res = await getChatMessages(threadId);
        setMessages(res.data);
        setHasMore(Boolean(res.pagination.hasMore));
        setHistoryCursor(
          res.pagination.nextCursor ??
          (res.data[0]
            ? { createdAt: res.data[0].createdAt, id: res.data[0].id }
            : null)
        );
        await markMessagesAsRead(threadId);
        markAsRead(threadId);
      } catch (error) {
        console.error('Failed to load chat messages:', error);
      } finally {
        setLoading(false);
      }
    }
    loadMessages();
  }, [threadId]);

  // Subscribe to real-time events. clientMessageId identifies the exact
  // optimistic bubble and avoids content-based matching when two messages are equal.
  useEffect(() => {
    const unsubscribe = onNewMessage((message) => {
      if (!workspaceScope.isCurrent()) return;
      if (message.chatRoomId === threadId) {
        setMessages((prev) => {
          if (!workspaceScope.isCurrent()) return prev;
          if (prev.some((m) => m.id === message.id)) return prev;

          if (message.clientMessageId) {
            const optimisticIndex = prev.findIndex(
              (m) => m.clientMessageId === message.clientMessageId
            );
            if (optimisticIndex !== -1) {
              const next = [...prev];
              next[optimisticIndex] = message;
              return next;
            }
          }

          return [...prev, message];
        });
        markAsRead(threadId);
        markMessagesAsRead(threadId).catch(() => {});
      }
    });
    return unsubscribe;
  }, [threadId, onNewMessage, markAsRead]);

  useEffect(() => {
    if (!room) return;
    const unsubscribe = onTyping((data) => {
      if (!workspaceScope.isCurrent()) return;
      if (data.roomId === threadId && (data.serviceSide && room.serviceViewerSide ? data.serviceSide !== room.serviceViewerSide : data.userId === room.otherUser.id)) {
        setOtherUserTyping(data.isTyping);
      }
    });
    return unsubscribe;
  }, [threadId, room?.otherUser.id, room?.serviceViewerSide, onTyping]);

  useEffect(() => {
    if (!room) return;
    const unsubscribe = onMessagesRead((data) => {
      if (!workspaceScope.isCurrent()) return;
      if (data.roomId === threadId && (data.serviceReaderSide || data.readBy === room.otherUser.id)) {
        const readAt = new Date().toISOString();
        setMessages((prev) =>
          !workspaceScope.isCurrent() ? prev : prev.map((msg) =>
            (data.serviceReaderSide ? serviceReceiptReads(msg, user?.id, room.serviceViewerSide, data.serviceReaderSide) : msg.senderId === user?.id) && !msg.isRead
              ? { ...msg, isRead: true, updatedAt: readAt }
              : msg
          )
        );
      }
    });
    return unsubscribe;
  }, [threadId, room?.otherUser.id, room?.serviceViewerSide, onMessagesRead, user?.id]);

  // Clean up typing timeouts
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      stopTyping(threadId);
    };
  }, [threadId]);

  const deliverMessage = useCallback(async (
    content: string,
    clientMessageId: string,
  ): Promise<ChatMessage> => {
    if (isConnected) {
      try {
        return await emitSendMessage(threadId, content, clientMessageId);
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code !== 'CHAT_ACK_TIMEOUT' && code !== 'SOCKET_UNAVAILABLE') {
          throw error;
        }
      }
    }

    return sendChatMessage(threadId, content, clientMessageId);
  }, [isConnected, emitSendMessage, threadId]);

  const confirmLocalMessage = useCallback((
    clientMessageId: string,
    confirmed: ChatMessage,
  ) => {
    setMessages((prev) => {
      const index = prev.findIndex(
        (message) =>
          message.id === confirmed.id ||
          message.clientMessageId === clientMessageId
      );
      if (index === -1) return [...prev, confirmed];

      const next = [...prev];
      next[index] = confirmed;
      return next;
    });
  }, []);

  const queueMessage = useCallback(async (content: string): Promise<boolean> => {
    const clientMessageId = createClientMessageId();
    const now = new Date().toISOString();
    const optimistic: ChatMessage = {
      id: `opt-${clientMessageId}`,
      chatRoomId: threadId,
      senderId: user?.id ?? '',
      clientMessageId,
      content,
      createdAt: now,
      updatedAt: now,
      isRead: false,
      sender: {
        id: user?.id ?? '',
        firstName: user?.firstName ?? null,
        lastName: user?.lastName ?? null,
        profileImage: user?.profileImage ?? null,
      },
      deliveryStatus: 'sending',
    };

    setMessages((prev) => [...prev, optimistic]);

    try {
      const confirmed = await deliverMessage(content, clientMessageId);
      confirmLocalMessage(clientMessageId, confirmed);
      refreshRooms().catch(() => {});
      return true;
    } catch (error) {
      console.error('Failed to send chat message:', error);
      setMessages((prev) => prev.map((message) =>
        message.clientMessageId === clientMessageId
          ? { ...message, deliveryStatus: 'failed' }
          : message
      ));
      return false;
    }
  }, [
    threadId,
    user?.id,
    user?.firstName,
    user?.lastName,
    user?.profileImage,
    deliverMessage,
    confirmLocalMessage,
    refreshRooms,
  ]);

  const handleRetry = useCallback(async (message: ChatMessage) => {
    if (!message.clientMessageId || message.deliveryStatus !== 'failed') return;

    const clientMessageId = message.clientMessageId;
    setMessages((prev) => prev.map((item) =>
      item.clientMessageId === clientMessageId
        ? { ...item, deliveryStatus: 'sending' }
        : item
    ));

    try {
      const confirmed = await deliverMessage(message.content, clientMessageId);
      confirmLocalMessage(clientMessageId, confirmed);
      refreshRooms().catch(() => {});
    } catch (error) {
      console.error('Failed to retry chat message:', error);
      setMessages((prev) => prev.map((item) =>
        item.clientMessageId === clientMessageId
          ? { ...item, deliveryStatus: 'failed' }
          : item
      ));
    }
  }, [deliverMessage, confirmLocalMessage, refreshRooms]);

  const loadOlderMessages = useCallback(async () => {
    if (!historyCursor || !hasMore || loadingOlder) return;

    try {
      followLatest.current = false;
      setLoadingOlder(true);
      const res = await getChatMessages(threadId, 1, 50, historyCursor);
      setMessages((prev) => {
        const existingIds = new Set(prev.map((message) => message.id));
        const older = res.data.filter((message) => !existingIds.has(message.id));
        return [...older, ...prev];
      });
      setHasMore(Boolean(res.pagination.hasMore));
      setHistoryCursor(
        res.pagination.nextCursor ??
        (res.data[0]
          ? { createdAt: res.data[0].createdAt, id: res.data[0].id }
          : null)
      );
    } catch (error) {
      console.error('Failed to load earlier chat messages:', error);
    } finally {
      setLoadingOlder(false);
    }
  }, [threadId, historyCursor, hasMore, loadingOlder]);

  // Derived values used by the message list — computed before the early returns
  // below so these hooks always run in the same order (Rules of Hooks).
  const displayNameForBubbles = room?.otherUser.firstName
    ? `${room.otherUser.firstName} ${room.otherUser.lastName || ''}`.trim()
    : 'Anonymous User';
  const initialsForBubbles = displayNameForBubbles
    .split(' ')
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  // Single backward pass instead of a `.slice(idx + 1).some(...)` per message
  // (that was O(n²) over the whole thread on every render — mobile-audit.md P2).
  const lastOwnMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].senderId === user?.id) return messages[i].id;
    }
    return null;
  }, [messages, user?.id]);

  // Inverted lists use offset zero for the newest message. Preserve history
  // position, but explicitly reveal sent messages and support/AI replies after layout.
  const reversedMessages = useMemo(() => [...messages].reverse(), [messages]);
  const newestMessage = messages[messages.length - 1];
  useEffect(() => {
    if (!newestMessage) return;
    if (followTracker.current.update(threadId, newestMessage, user?.id,
      room?.context === 'SUPPORT', nearLatest.current)) {
      followLatest.current = true;
      const frame = requestAnimationFrame(revealLatest);
      return () => cancelAnimationFrame(frame);
    }
  }, [threadId, newestMessage, user?.id, room?.context, revealLatest]);

  const openSupportLink = useCallback((url: string) => {
    try {
      const target = nativeContentTarget(url);
      if (target) { navigation.dispatch(CommonActions.navigate(target.name, target.params)); return; }
      const parsed = new URL(url);
      if (['carmazium.com', 'www.carmazium.com'].includes(parsed.hostname)) {
        showToast('Open your Dashboard to find this tool, or ask support for help.', 'info'); return;
      }
      if (['https:', 'mailto:', 'tel:'].includes(parsed.protocol)) {
        Linking.openURL(url).catch(() => showToast('Could not open this link. Please try again.', 'info'));
      }
    } catch { showToast('Could not open this link. Please try again.', 'info'); }
  }, [navigation, showToast]);


  const openReport = useCallback((message: ChatMessage) => {
    if (message.senderId === user?.id || message.deliveryStatus) return;
    setReportTarget(message);
    setReportReason(null);
    setReportDetails('');
  }, [user?.id]);

  const closeReport = useCallback(() => {
    if (reporting) return;
    setReportTarget(null);
    setReportReason(null);
    setReportDetails('');
  }, [reporting]);

  const submitReport = useCallback(async () => {
    if (!reportTarget || !reportReason || reporting) return;

    try {
      setReporting(true);
      await reportChatMessage(
        reportTarget.id,
        reportReason,
        reportDetails.trim() || undefined,
      );
      setReportedMessageIds((prev) => {
        const next = new Set(prev);
        next.add(reportTarget.id);
        return next;
      });
      setReportTarget(null);
      setReportReason(null);
      setReportDetails('');
      showToast('Report sent to CarMazium moderation.', 'success');
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Could not submit this report.',
        'info',
      );
    } finally {
      setReporting(false);
    }
  }, [reportTarget, reportReason, reporting, reportDetails, showToast]);

  const renderMessageItem = useCallback(({ item }: { item: ChatMessage }) => (
    <View>
      <MessageBubble
        msg={item}
        isOwn={item.senderId === user?.id}
        isLastOwnMessage={item.id === lastOwnMessageId}
        initials={initialsForBubbles}
        onRetry={handleRetry}
        fallbackRole={item.senderId === user?.id ? accountRole : room?.otherUser.role}
        onOpenLink={openSupportLink}
      />
      {item.senderId !== user?.id &&
        !item.deliveryStatus &&
        room?.context !== 'SUPPORT' &&
        item.sender.role !== 'ADMIN' && (
          <View style={styles.messageSafetyRow}>
            {reportedMessageIds.has(item.id) ? (
              <Text style={styles.messageReportedText}>Reported</Text>
            ) : (
              <TouchableOpacity
                onPress={() => openReport(item)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Report this message"
              >
                <Text style={styles.messageReportText}>Report</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
    </View>
  ), [
    user?.id,
    lastOwnMessageId,
    initialsForBubbles,
    handleRetry,
    accountRole,
    openSupportLink,
    room?.otherUser.role,
    room?.context,
    reportedMessageIds,
    openReport,
  ]);

  if (loading) {
    return (
      <View style={styles.errorContainer}>
        <ActivityIndicator size="large" color={Colors.accent} accessibilityLabel="Loading conversation" />
        <Text style={[styles.errorText, { marginTop: 12 }]} accessibilityLiveRegion="polite">Loading conversation...</Text>
      </View>
    );
  }

  if (!room) {
    return (
      <View style={styles.errorContainer}>
        <Text style={styles.errorText}>Conversation not found</Text>
        <TouchableOpacity
          style={styles.backBtnText}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Text style={{ color: Colors.accent }}>Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const displayName = room.otherUser.firstName
    ? `${room.otherUser.firstName} ${room.otherUser.lastName || ''}`.trim()
    : 'Anonymous User';

  const initials = displayName
    .split(' ')
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const isAuction = room.listing?.type === 'AUCTION';
  const isWinner = room.listing?.auction?.winnerId === user?.id;
  const depositPaid = room.listing?.auction?.buyerFeePaid === true;
  const shouldBlockChat = isAuction && isWinner && !depositPaid;

  // Listing banner used to be alert-only ("Redirecting to listing details for...")
  // with no real navigation (mobile-ui-ux-audit.md §C13). VehicleDetail needs a
  // full CarListing, and the chat room only carries a partial ChatListing, so
  // fetch the real listing before navigating rather than faking the missing fields.
  // (openingListing/setOpeningListing declared above, before the loading/room
  // early returns — see comment there.)
  const handleOpenListing = async () => {
    if (!room?.listing?.id || openingListing) return;
    if (room.listing.type === 'AUCTION' && room.listing.auction?.id) {
      navigation.navigate('AuctionDeepLink', { auctionId: room.listing.auction.id });
      return;
    }
    setOpeningListing(true);
    try {
      const listing = await getListingById(room.listing.id);
      if (listing) navigation.navigate('VehicleDetail', { listing });
      else showToast('This listing is not currently available.', 'info');
    } catch {
      showToast('Could not open vehicle details. Please try again.', 'info');
    } finally {
      setOpeningListing(false);
    }
  };

  const handlePickPhoto = async () => {
    if (uploadingPhoto) return;

    try {
      setUploadingPhoto(true);

      // launchImageLibraryAsync uses the system picker. Do not request broad
      // photo-library access first: CarMazium only needs the specific image(s)
      // the member chooses for this message.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        allowsMultipleSelection: false,
        quality: 1,
      });

      if (!workspaceScope.isCurrent() || result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      const compressedUri = await convertAndCompress(asset.uri);
      const info = await FileSystem.getInfoAsync(compressedUri);
      const size = Number((info as any).size ?? 0);
      if (!size || size > 10 * 1024 * 1024) {
        throw new Error('Photo must be 10 MB or smaller.');
      }

      const name = `chat-photo-${Date.now()}.jpg`;
      const mime = 'image/jpeg';
      const clientMessageId = createClientMessageId();
      const caption = inputVal.trim();

      const ticket = await createChatAttachmentUpload(threadId, {
        name,
        type: mime,
        size,
      });

      await uploadToSignedStorage(
        compressedUri,
        ticket.bucket,
        ticket.path,
        ticket.token,
        mime,
      );

      const confirmed = await sendChatAttachment(threadId, {
        path: ticket.path,
        name,
        mime,
        size,
        caption: caption || undefined,
        clientMessageId,
      });

      if (caption) setInputVal('');
      confirmLocalMessage(clientMessageId, confirmed);
      refreshRooms().catch(() => {});
    } catch (error) {
      console.error('Failed to send private chat photo:', error);
      showToast(
        error instanceof Error ? error.message : 'Photo could not be sent.',
        'info',
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSend = () => {
    if (!inputVal.trim()) return;
    const textToSend = inputVal.trim();
    setInputVal('');

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    stopTyping(threadId);

    void queueMessage(textToSend);
  };

  const handleTextChange = (text: string) => {
    setInputVal(text);
    startTyping(threadId);

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      stopTyping(threadId);
    }, 2000);
  };


  const handlePayDeposit = () => {
    if (!room.listing) return;
    navigation.navigate('PurchaseFlow', {
      listingId: room.listing.id,
      salePrice: 0,
      buyerFee: 125,
      listingTitle: room.listing.title,
      listingImage: room.listing.images?.[0],
      sellerName: displayName,
      paymentType: 'COMMISSION',
      auctionId: room.listing.auction?.id,
    });
  };

  const handleRefreshStatus = async () => {
    try {
      setLoading(true);
      await refreshRooms();
      showToast('Status checked!', 'info');
    } catch (e) {
      console.warn('Failed to refresh status:', e);
    } finally {
      setLoading(false);
    }
  };


  const performBlockChange = async (shouldBlock: boolean) => {
    if (changingBlock) return;
    try {
      setChangingBlock(true);
      if (shouldBlock) {
        await blockChatRoom(room.id);
        showToast('Conversation blocked. Messaging is paused for both sides.', 'success');
      } else {
        await unblockChatRoom(room.id);
        showToast('Conversation unblocked.', 'success');
      }
      await refreshRooms();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Could not update this conversation.',
        'info',
      );
    } finally {
      setChangingBlock(false);
    }
  };

  const handleBlockToggle = () => {
    const unblocking = Boolean(room.blockedByMe);
    Alert.alert(
      unblocking ? 'Unblock conversation?' : 'Block conversation?',
      unblocking
        ? 'Messaging will be available again if the other participant has not also blocked the conversation.'
        : 'Messaging will stop for both sides. Existing messages stay available as evidence and can still be reported.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: unblocking ? 'Unblock' : 'Block',
          style: unblocking ? 'default' : 'destructive',
          onPress: () => void performBlockChange(!unblocking),
        },
      ],
    );
  };

  const carPrice = room.listing?.price ? parseFloat(String(room.listing.price)) : 0;


  // iOS keeps the native KeyboardAvoidingView path, which already works
  // reliably there. Android drives its shift from androidKeyboardHeight
  // (see useKeyboardHeight.ts) instead — same component reference every
  // render since Platform.OS never changes at runtime.
  const ScreenWrapper = Platform.OS === 'ios' ? KeyboardAvoidingView : View;
  const screenWrapperProps = Platform.OS === 'ios'
    ? { style: styles.container, behavior: 'padding' as const }
    : { style: [styles.container, { marginBottom: androidKeyboardHeight }] };

  return (
    <ScreenWrapper {...screenWrapperProps}>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />

      {/* Top Header */}
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton style={styles.backBtn} icon={<Ionicons name="chevron-back" size={20} color={Colors.white} />} onPress={() => navigation.goBack()} accessibilityLabel="Go back" />

        {/* Avatar */}
        <View style={[styles.avatar, { backgroundColor: getAvatarBg(initials) }]}>
          <Text style={styles.avatarText}>{initials}</Text>
        </View>

        {/* Dealer name and status */}
        <View style={styles.headerInfo}>
          <View style={styles.nameRow}>
            <Text style={styles.dealerName} numberOfLines={1}>{displayName}</Text>
          </View>
          {isSupportCustomer ? (
            <Text style={styles.onlineStatus}>
              {aiPaused ? 'MaziuM AI paused' : 'MaziuM AI'}
            </Text>
          ) : otherUserTyping ? (
            <Text style={[styles.onlineStatus, { color: Colors.accent }]}>typing…</Text>
          ) : (
            <Text style={styles.onlineStatus}>
              {onlineUserIds.has(room.otherUser.id) ? '● Online' : 'Conversation'}
            </Text>
          )}
        </View>

        {isSupportCustomer && (
          <IconButton
            style={styles.safetyHeaderButton}
            icon={<Ionicons name="ellipsis-horizontal" size={20} color={Colors.textSecondary} />}
            onPress={openSupportAiMenu}
            disabled={aiPreferenceBusy}
            accessibilityLabel="MaziuM support menu"
          />
        )}
        {(room.canBlockChat || room.canUnblockChat) && (
          <IconButton
            style={styles.safetyHeaderButton}
            icon={
              changingBlock
                ? <ActivityIndicator size="small" color={Colors.white} />
                : <Ionicons
                    name={room.blockedByMe ? 'lock-open-outline' : 'ban-outline'}
                    size={19}
                    color={room.blockedByMe ? Colors.success : Colors.textSecondary}
                  />
            }
            onPress={handleBlockToggle}
            disabled={changingBlock}
            accessibilityLabel={room.blockedByMe ? 'Unblock conversation' : 'Block conversation'}
          />
        )}

      </View>

      {/* Listing context banner */}
      {room.listing && (
        <TouchableOpacity
          style={styles.listingBanner}
          activeOpacity={0.8}
          onPress={handleOpenListing}
          disabled={openingListing}
          accessibilityRole="button"
          accessibilityLabel={`Open listing: ${room.listing.title}`}
          accessibilityState={{ disabled: openingListing, busy: openingListing }}
        >
          {room.listing.images?.[0]
            ? <Image source={{ uri: room.listing.images[0] }} style={styles.carImg} contentFit="cover" transition={200} cachePolicy="memory-disk" />
            : <View style={[styles.carImg, styles.carImageMissing]}><Ionicons name="car-outline" size={21} color={Colors.textSecondary} /></View>}
          <View style={styles.carMeta}>
            <Text style={styles.carTitle} numberOfLines={1}>{room.listing.title}</Text>
            <Text style={styles.carPrice}>
              {isAuction && room.listing.auction?.winningBidAmount 
                ? `Winning Bid: £${parseFloat(String(room.listing.auction.winningBidAmount)).toLocaleString('en-GB')}`
                : `Price: £${carPrice.toLocaleString('en-GB')}`}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
        </TouchableOpacity>
      )}

      {room.chatBlocked && !shouldBlockChat && (
        <View style={styles.chatBlockedBanner}>
          <Ionicons name="ban-outline" size={16} color={Colors.warning} />
          <View style={styles.chatBlockedCopy}>
            <Text style={styles.chatBlockedTitle}>Messaging blocked</Text>
            <Text style={styles.chatBlockedText}>
              {room.blockedByMe
                ? 'You blocked this conversation. The transcript remains available and messages can still be reported.'
                : 'Messaging is paused because this conversation has been blocked. The transcript remains available.'}
            </Text>
          </View>
          {room.blockedByMe && (
            <TouchableOpacity
              onPress={handleBlockToggle}
              disabled={changingBlock}
              style={styles.unblockInlineButton}
              activeOpacity={0.75}
            >
              <Text style={styles.unblockInlineText}>Unblock</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Main chat body with conditional overlay blocking */}
      <View style={{ flex: 1, position: 'relative' }}>
        {/* Newest-first virtualized history. Layout callbacks keep new support
            replies visible when text wraps or the keyboard changes the viewport. */}
        <FlatList
          ref={listRef}
          onContentSizeChange={revealLatest}
          onLayout={revealLatest}
          onScrollBeginDrag={() => { followLatest.current = false; }}
          onScroll={(event) => { nearLatest.current = event.nativeEvent.contentOffset.y < 80; }}
          scrollEventThrottle={100}
          style={styles.chatArea}
          contentContainerStyle={styles.chatScroll}
          showsVerticalScrollIndicator={false}
          inverted
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
          data={reversedMessages}
          keyExtractor={(item) => item.id}
          renderItem={renderMessageItem}
          ListHeaderComponent={
            otherUserTyping ? (
              <View style={styles.dealerBubbleWrapper}>
                <View style={[styles.bubble, styles.bubbleDealer, styles.typingBubble]}>
                  <TypingDots />
                </View>
              </View>
            ) : null
          }
          ListFooterComponent={
            <View>
              {hasMore && (
                <TouchableOpacity
                  style={styles.loadEarlierButton}
                  onPress={loadOlderMessages}
                  disabled={loadingOlder}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel="Load earlier messages"
                  accessibilityState={{ disabled: loadingOlder, busy: loadingOlder }}
                >
                  {loadingOlder ? (
                    <ActivityIndicator size="small" color={Colors.textSecondary} />
                  ) : (
                    <Text style={styles.loadEarlierText}>Load earlier messages</Text>
                  )}
                </TouchableOpacity>
              )}
              <Text style={styles.dateSeparator}>
                {messages.length === 0 ? 'No messages yet' : 'LIVE CHAT LOGS'}
              </Text>
            </View>
          }
        />

        {/* Blocking Overlay for deposit check */}
        {shouldBlockChat && (
          <View style={styles.blockingOverlay}>
            <View style={styles.blockingCard}>
              <View style={styles.trophyIconWrap}>
                <Ionicons name="trophy" size={40} color={Colors.warning} />
              </View>
              <Text style={styles.blockingTitle}>£125 Buyer Fee Due</Text>
              <Text style={styles.blockingDesc}>
                You won this auction! To unlock chat with the seller and secure the vehicle, you must pay the £125 buyer fee.
              </Text>
              <Text style={styles.blockingSubDesc}>
                • £100 is released to the seller as a completion bonus.{"\n"}
                • £25 covers the Carmazium platform fee.{"\n"}
                • The buyer fee is non-refundable; the agreed hammer price is settled directly with the seller at handover.
              </Text>

              <TouchableOpacity
                style={styles.payOverlayBtn}
                onPress={handlePayDeposit}
                activeOpacity={0.8}
              >
                <Ionicons name="card" size={18} color={Colors.bgPrimary} style={{ marginRight: 8 }} />
                <Text style={styles.payOverlayBtnText}>PAY £125 VIA STRIPE</Text>
              </TouchableOpacity>

              <TouchableOpacity 
                style={styles.refreshOverlayBtn} 
                onPress={handleRefreshStatus}
                activeOpacity={0.7}
              >
                <Ionicons name="refresh" size={16} color={Colors.textSecondary} style={{ marginRight: 6 }} />
                <Text style={styles.refreshOverlayBtnText}>I've paid, refresh chat</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>

      {/* No Counter / Accept buttons in chat: they only posted chat text that
          looked like an offer, sat next to the composer and were easy to tap by
          mistake. Offers are made and answered on the Offers screens, as on
          the website. */}
      {/* Bottom Text bar (hide if blocked) */}
      {!shouldBlockChat && !room.chatBlocked && (
        <View style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <IconButton
            style={styles.attachBtn}
            icon={
              uploadingPhoto
                ? <ActivityIndicator size="small" color={Colors.white} />
                : <Ionicons name="image-outline" size={18} color={Colors.white} />
            }
            onPress={handlePickPhoto}
            disabled={uploadingPhoto}
            accessibilityLabel="Send photo"
          />
          <TextInput
            style={styles.textInput}
            value={inputVal}
            onChangeText={handleTextChange}
            placeholder={isSupportCustomer ? "Ask MaziuM or request a person..." : "Type a message..."}
            placeholderTextColor={Colors.textMuted}
            multiline
            accessibilityLabel="Message"
            accessibilityHint="Type a message to send in this conversation"
          />

          <IconButton style={[styles.sendBtn, (!inputVal.trim() || uploadingPhoto) && styles.sendBtnDisabled]} icon={<Ionicons name="send" size={15} color={Colors.onAccent} />} onPress={handleSend} disabled={!inputVal.trim() || uploadingPhoto} accessibilityLabel="Send message" />
        </View>
      )}

      <Modal
        visible={Boolean(reportTarget)}
        transparent
        animationType="fade"
        onRequestClose={closeReport}
      >
        <View style={styles.reportModalBackdrop}>
          <View style={styles.reportModalCard}>
            <View style={styles.reportModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.reportModalEyebrow}>Safety</Text>
                <Text style={styles.reportModalTitle}>Report message</Text>
              </View>
              <IconButton
                style={styles.reportModalClose}
                icon={<Ionicons name="close" size={20} color={Colors.white} />}
                onPress={closeReport}
                disabled={reporting}
                accessibilityLabel="Close report"
              />
            </View>

            <Text style={styles.reportModalHelp}>
              CarMazium moderators receive only the reported message and its attachment evidence, not your surrounding private conversation.
            </Text>

            {reportTarget && (
              <View style={styles.reportPreview}>
                <Text style={styles.reportPreviewText} numberOfLines={4}>
                  {reportTarget.content || (reportTarget.attachmentPath ? 'Photo message' : 'Message')}
                </Text>
              </View>
            )}

            <Text style={styles.reportSectionLabel}>Reason</Text>
            <View style={styles.reportReasonWrap}>
              {REPORT_REASONS.map((reason) => {
                const selected = reportReason === reason.value;
                return (
                  <TouchableOpacity
                    key={reason.value}
                    style={[
                      styles.reportReasonChip,
                      selected && styles.reportReasonChipSelected,
                    ]}
                    onPress={() => setReportReason(reason.value)}
                    activeOpacity={0.75}
                    accessibilityRole="radio"
                    accessibilityLabel={reason.label}
                    accessibilityState={{ checked: selected }}
                  >
                    <Text
                      style={[
                        styles.reportReasonText,
                        selected && styles.reportReasonTextSelected,
                      ]}
                    >
                      {reason.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.reportSectionLabel}>Additional details (optional)</Text>
            <TextInput
              style={styles.reportDetailsInput}
              value={reportDetails}
              onChangeText={(value) => setReportDetails(value.slice(0, 1000))}
              placeholder="Tell the moderator what happened"
              placeholderTextColor={Colors.textMuted}
              multiline
              maxLength={1000}
            />

            <View style={styles.reportModalActions}>
              <TouchableOpacity
                style={styles.reportCancelButton}
                onPress={closeReport}
                disabled={reporting}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Cancel message report"
                accessibilityState={{ disabled: reporting }}
              >
                <Text style={styles.reportCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.reportSubmitButton,
                  (!reportReason || reporting) && styles.reportSubmitDisabled,
                ]}
                onPress={() => void submitReport()}
                disabled={!reportReason || reporting}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Submit message report"
                accessibilityState={{ disabled: !reportReason || reporting, busy: reporting }}
              >
                {reporting ? (
                  <ActivityIndicator size="small" color={Colors.onAccent} />
                ) : (
                  <Ionicons name="flag-outline" size={16} color={Colors.onAccent} />
                )}
                <Text style={styles.reportSubmitText}>Submit report</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScreenWrapper>
  );
};

const styles = StyleSheet.create({
  aiLabel: {
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 4,
    opacity: 0.8,
    color: Colors.textMuted,
  },
  container: {
    flex: 1,
    backgroundColor: Colors.bgPrimary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.whiteAlpha05,
    backgroundColor: Colors.deepBlue_0d0d12,
  },
  backBtn: {
    padding: 6,
    marginRight: 6,
    marginLeft: -6,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  avatarText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.onAccent,
  },
  headerInfo: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dealerName: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.white,
  },
  onlineStatus: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.success,
    marginTop: 1,
  },
  safetyHeaderButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.whiteAlpha06,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    marginLeft: 8,
  },
  messageSafetyRow: {
    alignSelf: 'flex-start',
    marginLeft: 54,
    marginTop: -2,
    marginBottom: 6,
  },
  messageReportText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
  },
  messageReportedText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.success,
  },
  chatBlockedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: Colors.warningAlpha05,
    borderBottomWidth: 1,
    borderBottomColor: Colors.warningAlpha20,
  },
  chatBlockedCopy: {
    flex: 1,
  },
  chatBlockedTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.warning,
  },
  chatBlockedText: {
    marginTop: 2,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size10,
    lineHeight: 15,
    color: Colors.textSecondary,
  },
  unblockInlineButton: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.warningAlpha25,
  },
  unblockInlineText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.warning,
  },
  // Listing Context banner
  listingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.bgCardSolid,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  carImg: {
    width: 56,
    height: 52,
    borderRadius: 10,
    backgroundColor: Colors.bgSecondary,
    marginRight: 12,
  },
  carImageMissing: { alignItems: 'center', justifyContent: 'center' },
  carMeta: {
    flex: 1,
  },
  carTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.white,
    marginBottom: 2,
  },
  carPrice: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs + 1,
    color: Colors.textSecondary,
  },
  // Chat logs view
  chatArea: {
    flex: 1,
  },
  chatScroll: {
    padding: 18,
    paddingBottom: 26,
  },
  loadEarlierButton: {
    alignSelf: 'center',
    minWidth: 170,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    backgroundColor: Colors.bgSecondary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    marginBottom: 4,
    paddingHorizontal: 16,
  },
  loadEarlierText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
  },
  dateSeparator: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs - 2,
    color: Colors.textMuted,
    textAlign: 'center',
    marginVertical: 16,
    letterSpacing: 1,
  },
  dealerBubbleWrapper: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-start',
    marginBottom: 12,
  },
  userBubbleWrapper: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: 12,
  },
  // maxWidth as an absolute px value (MAX_BUBBLE_WIDTH), not a '82%' string —
  // this View sits 3 levels deep (row > column(alignItems) > this), and a
  // percentage maxWidth has to be resolved back through that whole chain
  // before Yoga knows the real number. On Android that resolution can lag
  // behind the Text's own line-break measurement pass, so the text wraps
  // against a too-small guessed width and never re-flows once the container's
  // real (correct, much wider) size resolves — a single unbreakable word then
  // has nowhere to go but mid-word, and even "Hn kya scene hai?" wrapped after
  // just two words instead of using anywhere near the real available width.
  // A plain number needs no such resolution — it's known on the first pass.
  bubble: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    maxWidth: MAX_BUBBLE_WIDTH,
    flexShrink: 1,
  },
  bubbleDealer: {
    backgroundColor: Colors.bgCardSolid,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomRightRadius: 16,
    borderBottomLeftRadius: 4,
  },
  bubbleUser: {
    backgroundColor: Colors.accent,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 4,
  },
  bubbleFailed: {
    borderWidth: 1,
    borderColor: Colors.warning,
  },
  bubbleText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size14,
    color: Colors.white,
    lineHeight: 20,
  },
  timeTextLeft: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
    marginTop: 4,
    alignSelf: 'flex-start',
  },
  timeTextRight: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size9,
    color: Colors.whiteAlpha50,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  // Bubble stack (bubble + Instagram-style "Seen" row underneath)
  // No flexShrink here — `bubble` below already caps itself at maxWidth 82%
  // and owns the shrink. Stacking a second flexShrink:1 on this wrapper (as
  // it had before) double-applies Yoga's shrink pass with no flexBasis to
  // anchor it: single unbreakable "words" (no space to naturally wrap on)
  // got measured against an under-computed intermediate width and force-broke
  // mid-word, while a real conversation whose most common short messages are
  // more than one word masked it. offerMessageBubble/counterMessageCard below
  // never had this second wrapper and never showed the bug.
  bubbleStackRight: {
    alignItems: 'flex-end',
  },
  bubbleStackLeft: {
    alignItems: 'flex-start',
  },
  msgFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  msgFooterRight: {
    justifyContent: 'flex-end',
  },
  msgFooterLeft: {
    justifyContent: 'flex-start',
  },
  timeTextRightInline: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size9,
    color: Colors.onAccentMuted,
  },
  timeTextLeftInline: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
  },
  readTick: {
    marginLeft: 4,
  },
  deliveryStateRow: {
    marginTop: 5,
    paddingHorizontal: 2,
  },
  deliveryStateText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
  },
  deliveryStateFailed: {
    color: Colors.warning,
    textDecorationLine: 'underline',
  },
  // "Seen" indicator (Instagram-style: tiny avatar + label under last read bubble)
  seenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 5,
    paddingRight: 2,
  },
  seenAvatar: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seenAvatarText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size8,
    color: Colors.onAccent,
  },
  seenText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
  },
  // Custom Offer messaging bubble
  offerMessageBubble: {
    backgroundColor: Colors.accent,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 4,
    padding: 16,
    maxWidth: MAX_BUBBLE_WIDTH,
    flexShrink: 1,
  },
  offerTagHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.15)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  offerTagTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.white,
    marginLeft: 6,
    flex: 1,
    letterSpacing: 0.8,
  },
  offerTagAmount: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.white,
  },
  offerText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size14,
    color: Colors.onAccent,
    lineHeight: 20,
  },
  // Custom Counter Card
  counterMessageCard: {
    backgroundColor: Colors.bgSecondary,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha05,
    borderRadius: Radius.inline,
    paddingHorizontal: 16,
    paddingVertical: 12,
    width: MAX_BUBBLE_WIDTH,
  },
  counterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  counterTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textSecondary,
    marginLeft: 6,
    flex: 1,
    letterSpacing: 0.8,
  },
  counterAmount: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.white,
  },
  // Typing state details
  typingBubble: {
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  typingText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.md,
    color: Colors.textFaint,
  },
  typingDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  typingDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: Colors.textFaint,
  },
  // Sticky action CTA bar
  actionsBar: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: Colors.deepBlue_0d0d12,
    borderTopWidth: 1,
    borderTopColor: Colors.whiteAlpha05,
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 38,
    borderRadius: 10,
  },
  actionBtnOutlineRed: {
    borderWidth: 1,
    borderColor: Colors.accent,
    backgroundColor: 'transparent',
  },
  actionBtnOutlineDark: {
    borderWidth: 1,
    borderColor: Colors.whiteAlpha15,
    backgroundColor: 'transparent',
  },
  actionBtnGreen: {
    backgroundColor: Colors.accentGreen,
  },
  actionLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.onAccent,
  },
  photoMessageBubble: {
    padding: 8,
    borderRadius: 16,
    maxWidth: MAX_BUBBLE_WIDTH,
    overflow: 'hidden',
  },
  chatPhoto: {
    width: Math.min(MAX_BUBBLE_WIDTH - 16, 300),
    height: 220,
    borderRadius: 12,
    backgroundColor: Colors.deepBlue_16161c,
  },
  chatPhotoUnavailable: {
    width: Math.min(MAX_BUBBLE_WIDTH - 16, 300),
    minHeight: 150,
    borderRadius: 12,
    backgroundColor: Colors.deepBlue_16161c,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  chatPhotoUnavailableText: {
    marginTop: 8,
    textAlign: 'center',
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
    lineHeight: 15,
  },
  photoCaption: {
    marginTop: 8,
    paddingHorizontal: 4,
  },
  // Input row
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.deepBlue_0d0d12,
    borderTopWidth: 1,
    borderTopColor: Colors.whiteAlpha05,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  // minHeight + explicit lineHeight matter here: with only a maxHeight cap,
  // a short first message ("Hi") has this multiline Android EditText grow
  // from an unset/near-zero initial measurement, and its wrap width isn't
  // always settled by the time those first few characters paint — they
  // render stacked instead of side-by-side. A longer message forces a real
  // multi-line wrap, which triggers a full relayout against the correct
  // (by-then-settled) width and self-corrects. Giving it a fixed floor
  // height from the very first frame means there's no "grow into it" step
  // for short text to race against.
  textInput: {
    flex: 1,
    minHeight: 40,
    backgroundColor: Colors.deepBlue_16161c,
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    paddingHorizontal: 16,
    paddingVertical: 8,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size14,
    lineHeight: 20,
    color: Colors.white,
    maxHeight: 80,
  },
  attachBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.deepBlue_1e1e24,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  sendBtnDisabled: {
    backgroundColor: Colors.deepBlue_1e1e24,
    opacity: 0.6,
  },
  reportModalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  reportModalCard: {
    width: '100%',
    maxHeight: '88%',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    backgroundColor: Colors.deepBlue_16161c,
    padding: 20,
  },
  reportModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reportModalEyebrow: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.accent,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  reportModalTitle: {
    marginTop: 2,
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xl,
    color: Colors.white,
  },
  reportModalClose: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.whiteAlpha06,
  },
  reportModalHelp: {
    marginTop: 12,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size12,
    lineHeight: 18,
    color: Colors.textSecondary,
  },
  reportPreview: {
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    backgroundColor: Colors.bgSecondary,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha05,
  },
  reportPreviewText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    lineHeight: 18,
    color: Colors.white,
  },
  reportSectionLabel: {
    marginTop: 16,
    marginBottom: 8,
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  reportReasonWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  reportReasonChip: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    backgroundColor: Colors.bgSecondary,
  },
  reportReasonChipSelected: {
    borderColor: Colors.accent,
    backgroundColor: Colors.darkRed_3b2424,
  },
  reportReasonText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.textSecondary,
  },
  reportReasonTextSelected: {
    color: Colors.white,
  },
  reportDetailsInput: {
    minHeight: 88,
    maxHeight: 130,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    backgroundColor: Colors.bgSecondary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size12,
    lineHeight: 18,
    color: Colors.white,
    textAlignVertical: 'top',
  },
  reportModalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  reportCancelButton: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
  },
  reportCancelText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.textSecondary,
  },
  reportSubmitButton: {
    flex: 1.4,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 12,
    backgroundColor: Colors.accent,
  },
  reportSubmitDisabled: {
    opacity: 0.45,
  },
  reportSubmitText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.onAccent,
  },
  // General Errors
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.bgPrimary,
  },
  errorText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.md,
    color: Colors.white,
    marginBottom: 10,
  },
  backBtnText: {
    padding: 10,
  },
  // Blocking Overlay
  blockingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: Colors.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    zIndex: 100,
  },
  blockingCard: {
    backgroundColor: Colors.deepBlue_16161c,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: Colors.warningAlpha20,
    padding: 24,
    width: '100%',
    alignItems: 'center',
    shadowColor: Colors.warning,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 8,
  },
  trophyIconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: Colors.warningAlpha10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    borderWidth: 1,
    borderColor: Colors.warningAlpha25,
  },
  blockingTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xl,
    color: Colors.white,
    marginBottom: 12,
    textAlign: 'center',
  },
  blockingDesc: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size14,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
  },
  blockingSubDesc: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.warning,
    lineHeight: 18,
    marginBottom: 24,
    width: '100%',
    backgroundColor: Colors.warningAlpha05,
    padding: 16,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.warningAlpha10,
  },
  payOverlayBtn: {
    backgroundColor: Colors.warning,
    height: 50,
    borderRadius: Radius.inline,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    marginBottom: 12,
  },
  payOverlayBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    // Dark text on the amber pay button in both themes.
    color: Colors.black,
    letterSpacing: 1,
  },
  refreshOverlayBtn: {
    height: 44,
    borderRadius: Radius.inline,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
  },
  refreshOverlayBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
  },
});
